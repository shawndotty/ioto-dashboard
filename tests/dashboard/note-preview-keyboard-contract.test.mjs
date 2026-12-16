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
const folder = source('src/ui/folder-contents-modal.ts');
const tasks = source('src/ui/project-tasks-modal.ts');
const css = source('styles.css').replace(/\s+/g, ' ');

test('all three aggregation modals consume the shared keyboard nav module', () => {
	for (const [name, text] of [
		['chart-bucket-modal', chart],
		['folder-contents-modal', folder],
		['project-tasks-modal', tasks],
	]) {
		assert.match(
			text,
			/from "\.\/list-keyboard-nav"/,
			`${name} should import list-keyboard-nav`,
		);
		assert.match(text, /resolveListArrow\(/, `${name} should use resolveListArrow`);
		assert.match(
			text,
			/nextNavigableIndex\(/,
			`${name} should use nextNavigableIndex`,
		);
		assert.match(
			text,
			/computeListScrollTop\(/,
			`${name} should use computeListScrollTop`,
		);
		assert.doesNotMatch(
			text,
			/scrollIntoView\(/,
			`${name} must not introduce scrollIntoView`,
		);
	}
});

test('NotePreviewPane exposes onCollapse only for active collapses and prefetches markdown', () => {
	assert.match(pane, /onCollapse\?: \(\) => void;/);
	assert.match(
		pane,
		/if \(wasActive\) this\.notifyChange\(\);\s*if \(wasActive\) this\.options\.onCollapse\?\.\(\);/,
	);
	assert.match(pane, /prefetchMarkdown\(paths: readonly string\[\]\): void/);
	assert.match(pane, /PREVIEW_PREFETCH_CONCURRENCY = 8/);
	assert.match(pane, /if \(!path \|\| !isMarkdownPath\(path\)\) continue;/);
	assert.match(pane, /this\.bodyCache\.has\(path\) \|\| this\.prefetchInFlight\.has\(path\)/);
	assert.match(pane, /this\.prefetchInFlight\.add\(path\)/);
	assert.match(pane, /this\.bodyCache\.set\(next\.path, raw\)/);
	assert.match(pane, /this\.prefetchInFlight\.delete\(next\.path\)/);
});

test('ChartBucketModal wires arrow navigation, roving tabindex and focus return', () => {
	assert.match(chart, /private navigableRows: HTMLElement\[\] = \[\];/);
	assert.match(chart, /this\.navigableRows\.push\(row\)/);
	assert.match(chart, /row\.setAttr\("aria-current", "true"\)/);
	assert.match(chart, /private applyRovingTabindex\(/);
	assert.match(chart, /private stepByArrow\(/);
	assert.match(chart, /private selectRow\(/);
	assert.match(chart, /private focusNavigableFromSearch\(/);
	assert.match(chart, /onCollapse: \(\) => this\.handlePreviewCollapse\(\)/);
	assert.match(chart, /this\.pane\?\.prefetchMarkdown\(/);
	assert.match(
		chart,
		/event\.key === "ArrowDown"[\s\S]*?this\.focusNavigableFromSearch\(\);/,
	);
	assert.match(
		chart,
		/private focusNavigableFromSearch\(\)[\s\S]*?this\.applyRovingTabindex\(row\);\s*row\.focus\(\{ preventScroll: true \}\);\s*this\.scrollListToRow\(row\);\s*\}/,
	);
	assert.doesNotMatch(
		chart.slice(
			chart.indexOf('private focusNavigableFromSearch('),
			chart.indexOf('private handlePreviewCollapse('),
		),
		/pane\?\.open/,
	);
	assert.match(
		chart,
		/targetEl !== row &&[\s\S]*?closest\([\s\S]*?button, input, textarea, select, a, \[contenteditable="true"\]'[\s\S]*?\)[\s\S]*?return;/,
	);
});

test('FolderContentsModal navigates files only and suppresses collapse focus on navigate', () => {
	assert.match(folder, /private fileRows: HTMLElement\[\] = \[\];/);
	assert.match(folder, /this\.fileRows\.push\(row\)/);
	assert.match(folder, /if \(!isFolder\) \{[\s\S]*?resolveListArrow\(event\)[\s\S]*?this\.stepByArrow\(row, arrow\);/);
	assert.match(
		folder,
		/tabindex: isFolder \? "0" : "-1"/,
		'folder rows keep tabindex 0 while file rows use roving -1',
	);
	assert.match(
		folder,
		/this\.suppressCollapseFocus = true;\s*try \{\s*this\.pane\?\.collapse\(\);\s*\} finally \{\s*this\.suppressCollapseFocus = false;\s*\}[\s\S]*?this\.render\(\);[\s\S]*?\.focus\(\{ preventScroll: true \}\);/,
	);
	assert.match(folder, /private firstRowEl: HTMLElement \| null = null;/);
	assert.match(folder, /private lastPreviewPath = "";/);
	assert.match(folder, /onCollapse: \(\) => \{[\s\S]*?if \(!this\.suppressCollapseFocus\) this\.handlePreviewCollapse\(\);/);
	assert.match(folder, /this\.pane\?\.prefetchMarkdown\(/);
	assert.match(folder, /setAttr\("aria-current", "true"\)/);
	assert.match(folder, /private handlePreviewCollapse\(\)/);
});

test('ProjectTasksModal navigates note groups and keeps task row Enter semantics', () => {
	assert.match(tasks, /private noteGroupEntries: NoteGroupEntry\[\] = \[\];/);
	assert.match(tasks, /this\.noteGroupEntries\.push\(\{/);
	assert.match(
		tasks,
		/link\.addEventListener\("keydown", \(event\) => \{[\s\S]*?resolveListArrow\(event\)[\s\S]*?this\.stepGroupByArrow\(note\.path, arrow\);/,
	);
	assert.match(
		tasks,
		/row\.addEventListener\("keydown", \(event: KeyboardEvent\) => \{[\s\S]*?if \(event\.isComposing\) return;[\s\S]*?if \(onLink\(event\.target\)\) return;[\s\S]*?resolveListArrow\(event\)[\s\S]*?this\.stepGroupByArrow\(item\.path, arrow\);\s*return;[\s\S]*?if \(event\.key === "Enter" \|\| event\.key === " "\)/,
	);
	assert.match(tasks, /entry\.link\.setAttr\("aria-current", "true"\)/);
	assert.match(tasks, /entry\.link\.tabIndex = index === rovingIndex \? 0 : -1;/);
	assert.match(tasks, /onCollapse: \(\) => this\.handlePreviewCollapse\(\)/);
	assert.match(tasks, /this\.pane\?\.prefetchMarkdown\(/);
	assert.match(tasks, /private handlePreviewCollapse\(\)/);
});

test('styles add a scoped focus ring for every navigable row', () => {
	assert.match(
		css,
		/\.ioto-dashboard-modal--chart-bucket \.ioto-chart-bucket-row:focus-visible,/,
	);
	assert.match(
		css,
		/\.ioto-dashboard-modal--folder-contents \.ioto-folder-contents-row:focus-visible,/,
	);
	assert.match(
		css,
		/\.ioto-dashboard-modal--project-tasks \.ioto-project-tasks-note-link:focus-visible,/,
	);
	assert.match(
		css,
		/\.ioto-dashboard-modal--project-tasks \.ioto-project-tasks-item:focus-visible \{ outline: 2px solid var\(--interactive-accent\); outline-offset: -2px; \}/,
	);
});

test('every locale hint mentions arrow-key preview switching', () => {
	for (const locale of ['en', 'zh-cn', 'zh-tw']) {
		const dict = source(`src/lang/locale/${locale}.ts`);
		const open = /NOTE_PREVIEW_HINT_PREVIEW_OPEN:\s*(?:"([^"]*)"|"([^"]*)"\s*\n\s*"([^"]*)")/.exec(
			dict,
		);
		assert.ok(open, `${locale} preview-open hint missing`);
		const noteLink = /NOTE_PREVIEW_HINT_NOTE_LINK:\s*"([^"]*(?:"\s*\n\s*"[^"]*)*)"/.exec(
			dict,
		);
		assert.ok(noteLink, `${locale} note-link hint missing`);
		assert.match(
			open[0],
			/↑\/↓/,
			`${locale} preview-open hint should mention ↑/↓`,
		);
		assert.match(
			noteLink[0],
			/↑\/↓/,
			`${locale} note-link hint should mention ↑/↓`,
		);
	}
});
