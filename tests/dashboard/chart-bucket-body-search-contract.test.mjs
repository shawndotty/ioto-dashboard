import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

function slice(text, startMarker, endMarker) {
	const start = text.indexOf(startMarker);
	assert.ok(start >= 0, `missing marker: ${startMarker}`);
	assert.ok(endMarker, 'endMarker is required');
	const end = text.indexOf(endMarker, start);
	assert.ok(end > start, `missing end marker: ${endMarker}`);
	return text.slice(start, end);
}

const search = source('src/ui/chart-bucket-search.ts');
const chart = source('src/ui/chart-bucket-modal.ts');

test('chart-bucket-search reuses preview-search and stripFrontmatter for body matching', () => {
	assert.match(search, /import \{ findPreviewMatchRanges \} from "\.\/preview-search";/);
	assert.match(search, /import \{ stripFrontmatter \} from "\.\/preview-target";/);
	assert.match(search, /export function matchBucketRef\([\s\S]*?body\?: string,?\s*\): boolean/);
	const body = slice(search, 'export function matchBucketRef(', 'export function splitHighlight(');
	assert.match(body, /if \(!needle\) return true;/);
	assert.match(body, /if \(body === undefined\) return false;/);
	assert.match(body, /const stripped = stripFrontmatter\(body\);/);
	assert.match(body, /findPreviewMatchRanges\(stripped, query\)\.length > 0/);
});

test('ChartBucketModal declares the session body cache fields and constants', () => {
	assert.match(chart, /const BODY_READ_CONCURRENCY = 8;/);
	assert.match(chart, /const BODY_REFRESH_DELAY_MS = 30;/);
	assert.match(chart, /private readonly bodies = new Map<string, string>\(\);/);
	assert.match(chart, /private readonly bodyLoading = new Set<string>\(\);/);
	assert.match(chart, /private bodyToken = 0;/);
	assert.match(chart, /private bodyRefreshTimer: number \| null = null;/);
});

test('renderList loads bodies before filtering and passes cached bodies into matchBucketRef', () => {
	const body = slice(chart, 'private renderList(): void {', 'private renderFilters(');
	const ensureIndex = body.indexOf('if (query) this.ensureBodiesLoaded();');
	const filterIndex = body.indexOf('const matched = query');
	const matchIndex = body.indexOf('matchBucketRef(ref, query, this.bodies.get(ref.path))');
	assert.ok(ensureIndex >= 0, 'renderList should call ensureBodiesLoaded when query is non-empty');
	assert.ok(filterIndex > ensureIndex, 'ensureBodiesLoaded must run before filtering');
	assert.ok(matchIndex > filterIndex, 'matchBucketRef should receive the cached body');
	assert.match(body, /text: loading\s*\?\s*t\("CHART_BUCKET_SEARCH_LOADING"\)/);
	assert.match(body, /query\.length > 0 && this\.hasPendingBaseBody\(base\)/);
});

test('ensureBodiesLoaded reads markdown only through a bounded worker pool with failure placeholders', () => {
	const body = slice(chart, 'private ensureBodiesLoaded(): void {', 'private scheduleBodyRefresh(): void {');
	assert.match(body, /isMarkdownPath\(path\)/);
	assert.match(body, /this\.bodyLoading\.add\(path\)/);
	assert.match(body, /const token = this\.bodyToken;/);
	assert.match(body, /file instanceof TFile/);
	assert.match(body, /this\.app\.vault\s*\.cachedRead\(file\)/);
	assert.match(body, /settle\(next, ""\)/);
	assert.ok((body.match(/settle\(next, ""\)/g) ?? []).length >= 2, 'both missing TFile and read rejection write ""');
	assert.match(body, /Math\.min\(BODY_READ_CONCURRENCY, queue\.length\)/);
	assert.match(body, /token !== this\.bodyToken/);
});

test('scheduleBodyRefresh coalesces refreshes behind a timer', () => {
	const body = slice(chart, 'private scheduleBodyRefresh(): void {', 'private hasPendingBaseBody(');
	assert.match(body, /if \(!this\.listEl\) return;/);
	assert.match(body, /if \(!normalizeQuery\(this\.query\)\) return;/);
	assert.match(body, /if \(this\.bodyRefreshTimer !== null\) return;/);
	assert.match(body, /window\.setTimeout\([\s\S]*?BODY_REFRESH_DELAY_MS/);
	assert.match(body, /this\.renderList\(\);/);
});

test('render and onClose reset body session state and timer', () => {
	assert.match(chart, /onClose\(\): void \{[\s\S]*?this\.resetBodyState\(\);[\s\S]*?this\.contentEl\.empty\(\);/);
	const render = slice(chart, 'private render(): void {', 'private renderSearch(');
	const resetIndex = render.indexOf('this.resetBodyState();');
	assert.ok(resetIndex >= 0 && resetIndex < render.indexOf('this.pane = new NotePreviewPane('));

	const reset = slice(chart, 'private resetBodyState(): void {', 'private ensureBodiesLoaded(): void {');
	assert.match(reset, /this\.bodyToken \+= 1;/);
	assert.match(reset, /this\.bodies\.clear\(\);/);
	assert.match(reset, /this\.bodyLoading\.clear\(\);/);
	assert.match(reset, /window\.clearTimeout\(this\.bodyRefreshTimer\)/);
	assert.match(reset, /this\.bodyRefreshTimer = null;/);
});

test('syncFilteredNotice suppresses the filtered-out notice while the body is loading', () => {
	const body = slice(chart, 'private syncFilteredNotice(): void {', 'private filterByMarker(');
	assert.match(body, /pendingBody/);
	assert.match(body, /normalizeQuery\(this\.query\)\.length > 0/);
	assert.match(body, /isMarkdownPath\(current\.path\)/);
	assert.match(body, /this\.bodyLoading\.has\(current\.path\)/);
	assert.match(body, /present \|\| pendingBody \? null : t\("NOTE_PREVIEW_FILTERED_OUT"\)/);
});

test('applyQuery keeps setSearchQuery before renderList', () => {
	assert.match(
		chart,
		/private applyQuery\(raw: string\): void \{[\s\S]*?this\.pane\?\.setSearchQuery\(this\.query\);[\s\S]*?this\.renderList\(\);/,
	);
});

test('all locales declare a non-empty CHART_BUCKET_SEARCH_LOADING key', () => {
	const values = new Map();
	for (const locale of ['en', 'zh-cn', 'zh-tw']) {
		const dict = source(`src/lang/locale/${locale}.ts`);
		const match = /CHART_BUCKET_SEARCH_LOADING:\s*"([^"]+)"/.exec(dict);
		assert.ok(match, `${locale} missing CHART_BUCKET_SEARCH_LOADING`);
		assert.ok(match[1].trim().length > 0, `${locale} has an empty value`);
		values.set(locale, match[1]);
	}
	assert.equal(values.get('zh-cn'), '正在搜索笔记正文…');
	assert.equal(values.get('zh-tw'), '正在搜尋筆記正文…');
});
