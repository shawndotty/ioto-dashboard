import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const pane = source('src/ui/note-preview-pane.ts');
const chart = source('src/ui/chart-bucket-modal.ts');
const css = source('styles.css').replace(/\s+/g, ' ');

function slice(text, startMarker, endMarker) {
	const start = text.indexOf(startMarker);
	assert.ok(start >= 0, `missing marker: ${startMarker}`);
	const end = endMarker ? text.indexOf(endMarker, start) : text.length;
	assert.ok(end > start, `missing end marker: ${endMarker}`);
	return text.slice(start, end);
}

test('NotePreviewPane imports preview-search and highlights synchronously after render', () => {
	assert.match(pane, /from "\.\/preview-search"/);
	const paint = slice(pane, 'private paintMarkdown(', 'private renderEmbed(');
	const renderIndex = paint.indexOf('MarkdownRenderer.render(');
	const refreshIndex = paint.indexOf(
		'this.refreshSearchHits({ resetIndex: true, locate: false });',
	);
	assert.ok(renderIndex >= 0, 'paintMarkdown should call MarkdownRenderer.render');
	assert.ok(
		refreshIndex > renderIndex,
		'refreshSearchHits must run after MarkdownRenderer.render',
	);
	// 同步调用位于 `.then(...)` / `.catch(...)` 链之外。
	const thenStart = paint.indexOf('.then(() => {', renderIndex);
	assert.ok(refreshIndex > paint.indexOf('});', thenStart));
});

test('scrollHitIntoView computes scrollTop by hand and never calls scrollIntoView', () => {
	const body = slice(
		pane,
		'private scrollHitIntoView(',
		'private handleLinkClick(',
	);
	assert.doesNotMatch(body, /scrollIntoView\(/);
	assert.match(body, /this\.bodyEl\.scrollTop\s*=/);
	assert.match(body, /getBoundingClientRect\(\)/);
});

test('NotePreviewPane exposes the search-hit API and resets on every lifecycle path', () => {
	assert.match(pane, /setSearchQuery\(query: PreviewSearchQuery\): void/);
	assert.match(pane, /stepHit\(delta: -1 \| 1\): void/);
	assert.match(pane, /hitState\(\): \{ index: number; total: number \}/);
	assert.match(pane, /resolveCurrentHitLine\(\): number \| null/);
	assert.match(pane, /applyPreviewSearchHighlight\(/);
	assert.match(pane, /collectPreviewSearchHits\(/);

	const collapse = slice(pane, 'collapse(): boolean {', 'setNotice(');
	assert.match(collapse, /this\.resetSearchHits\(\);/);

	const destroy = slice(pane, 'destroy(): void {', 'private notifyChange(');
	assert.match(destroy, /this\.resetSearchHits\(\);/);

	const render = slice(pane, 'private render(): void {', 'private renderMarkdown(');
	assert.match(render, /this\.resetSearchHits\(\);/);

	const renderMarkdown = slice(pane, 'private renderMarkdown(', 'private paintMarkdown(');
	assert.match(renderMarkdown, /NOTE_PREVIEW_LOADING[\s\S]*?this\.resetSearchHits\(\);/);
});

test('applyTargetPosition prefers search hits over task-line scrolling', () => {
	const body = slice(
		pane,
		'private applyTargetPosition(',
		'private findAnchor(',
	);
	const subpathIndex = body.indexOf('parseSubpath(');
	const hitIndex = body.indexOf('if (this.hitIndex >= 0)');
	const taskIndex = body.indexOf('target.kind === "task"');
	const topIndex = body.indexOf('this.bodyEl.scrollTop = 0;');
	assert.ok(subpathIndex >= 0 && hitIndex > subpathIndex);
	assert.ok(taskIndex > hitIndex);
	assert.ok(topIndex > taskIndex);
	assert.match(body, /this\.scrollHitIntoView\(hit\);/);
});

test('ChartBucketModal threads the query into the preview pane and wires Enter/Shift+Enter', () => {
	assert.match(chart, /this\.pane\.setSearchQuery\(this\.query\);/);
	assert.match(
		chart,
		/private applyQuery\(raw: string\): void \{[\s\S]*?this\.pane\?\.setSearchQuery\(this\.query\);[\s\S]*?this\.renderList\(\);/,
	);
	const keydown = slice(
		chart,
		'input.addEventListener("keydown", (event) => {',
		'const clear = row.createEl("button"',
	);
	const composingIndex = keydown.indexOf('if (event.isComposing) return;');
	const enterIndex = keydown.indexOf('event.key === "Enter"');
	assert.ok(composingIndex >= 0 && enterIndex > composingIndex);
	assert.match(keydown, /this\.pane\.stepHit\(event\.shiftKey \? -1 : 1\);/);
	assert.match(keydown, /event\.key === "ArrowDown"/);
	assert.match(keydown, /event\.key !== "Escape"/);
});

test('ChartBucketModal resolves the hit line before closing the modal', () => {
	const openEntry = slice(
		chart,
		'openEntry: (target) => {',
		'resolveLink: (linktext, sourcePath) =>',
	);
	const resolveIndex = openEntry.indexOf('this.pane?.resolveCurrentHitLine()');
	const closeIndex = openEntry.indexOf('this.close();');
	assert.ok(resolveIndex >= 0, 'openEntry should call resolveCurrentHitLine');
	assert.ok(closeIndex > resolveIndex, 'resolveCurrentHitLine must run before close()');
	assert.match(
		openEntry,
		/hitLine \?\? \(isTask \? target\.line : undefined\)/,
	);
	assert.match(openEntry, /!isTask/);
});

test('styles define readable search-hit colors without --text-highlight-bg', () => {
	assert.match(css, /\.ioto-note-preview-search-hit \{/);
	assert.match(css, /\.ioto-note-preview-search-hit\.is-current \{/);
	assert.match(css, /\.ioto-note-preview-hits \{/);
	assert.match(css, /\.ioto-note-preview-hits\.is-hidden \{/);
	const hitRule = /\.ioto-note-preview-search-hit \{([^}]*)\}/.exec(css);
	const currentRule = /\.ioto-note-preview-search-hit\.is-current \{([^}]*)\}/.exec(css);
	assert.ok(hitRule && currentRule);
	assert.doesNotMatch(hitRule[1], /--text-highlight-bg/);
	assert.doesNotMatch(currentRule[1], /--text-highlight-bg/);
	assert.match(hitRule[1], /#ffd54f/);
	assert.match(currentRule[1], /#ff9f1a/);
});

test('all locales declare the four preview match keys', () => {
	for (const locale of ['en', 'zh-cn', 'zh-tw']) {
		const dict = source(`src/lang/locale/${locale}.ts`);
		for (const key of [
			'NOTE_PREVIEW_MATCH_PREV',
			'NOTE_PREVIEW_MATCH_NEXT',
			'NOTE_PREVIEW_MATCH_COUNT',
			'NOTE_PREVIEW_MATCH_COUNT_LABEL',
		]) {
			assert.match(dict, new RegExp(`${key}:`), `${locale} missing ${key}`);
		}
	}
});
