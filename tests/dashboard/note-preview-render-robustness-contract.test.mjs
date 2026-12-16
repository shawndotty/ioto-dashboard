import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const pane = source('src/ui/note-preview-pane.ts');
const css = source('styles.css').replace(/\s+/g, ' ');

function slice(text, startMarker, endMarker) {
	const start = text.indexOf(startMarker);
	assert.ok(start >= 0, `missing marker: ${startMarker}`);
	const end = endMarker ? text.indexOf(endMarker, start) : text.length;
	assert.ok(end > start, `missing end marker: ${endMarker}`);
	return text.slice(start, end);
}

test('NotePreviewPane imports the three new pure preview modules', () => {
	assert.match(pane, /from "\.\/preview-theme-vars"/);
	assert.match(pane, /from "\.\/preview-scroll"/);
	assert.match(pane, /from "\.\/excalidraw-target"/);
});

test('paintMarkdown syncs heading colors before render and locates synchronously', () => {
	const paint = slice(pane, 'private paintMarkdown(', 'private renderEmbed(');
	const syncIndex = paint.indexOf('syncHeadingColorVars(this.bodyEl);');
	const renderIndex = paint.indexOf('MarkdownRenderer.render(');
	const refreshIndex = paint.indexOf(
		'this.refreshSearchHits({ resetIndex: true, locate: false });',
	);
	const renderedIndex = paint.indexOf('this.renderedPath = sourcePath;');
	const positionIndex = paint.indexOf('this.applyTargetPosition(target);');
	assert.ok(syncIndex >= 0, 'paintMarkdown should sync heading colors');
	assert.ok(renderIndex >= 0, 'paintMarkdown should call MarkdownRenderer.render');
	assert.ok(syncIndex < renderIndex, 'heading color sync must precede render');
	assert.doesNotMatch(paint, /\.then\(\(\) => \{/);
	assert.ok(renderedIndex > renderIndex, 'renderedPath is set after render call');
	assert.ok(
		refreshIndex > renderIndex,
		'refreshSearchHits stays after MarkdownRenderer.render',
	);
	assert.ok(
		positionIndex > renderIndex,
		'applyTargetPosition runs synchronously after render call',
	);
});

test('NotePreviewPane never calls scrollIntoView and flashHit scrolls the body only', () => {
	assert.doesNotMatch(pane, /scrollIntoView\(/);
	const flash = slice(pane, 'private flashHit(', 'private clearHighlight(');
	assert.match(flash, /computePreviewScrollTop\(/);
	assert.match(flash, /bodyEl\.scrollTo|bodyEl\.scrollTop/);
	assert.match(flash, /prefers-reduced-motion/);
	const scrollHit = slice(
		pane,
		'private scrollHitIntoView(',
		'private handleLinkClick(',
	);
	assert.match(scrollHit, /getBoundingClientRect\(\)/);
	assert.match(scrollHit, /this\.bodyEl\.scrollTop\s*=/);
	assert.match(scrollHit, /computePreviewScrollTop\(/);
});

test('NotePreviewPane captures .file-embed clicks and removes the listener on destroy', () => {
	assert.match(
		pane,
		/options\.containerEl\.addEventListener\("click", this\.embedClickDelegate, true\);/,
	);
	const destroy = slice(pane, 'destroy(): void {', 'private notifyChange(');
	assert.match(
		destroy,
		/this\.options\.containerEl\.removeEventListener\("click", this\.embedClickDelegate, true\);/,
	);
	const embedClick = slice(pane, 'private handleEmbedClick(');
	assert.match(embedClick, /is-embed-preview/);
	assert.match(embedClick, /\.file-embed/);
	assert.match(embedClick, /this\.bodyEl\.contains\(/);
	assert.match(embedClick, /preventDefault\(\)/);
	assert.match(embedClick, /stopPropagation\(\)/);
	assert.match(embedClick, /openEntry\(/);
});

test('Excalidraw drawings route through the embed branch with a state class', () => {
	const stateClasses = slice(pane, 'const BODY_STATE_CLASSES', ']');
	assert.match(stateClasses, /is-excalidraw-preview/);
	const render = slice(pane, 'private render(): void {', 'private renderMarkdown(');
	assert.match(render, /isExcalidrawPreviewTarget\(/);
	assert.match(render, /addClass\("is-excalidraw-preview"\)/);
	const targetCheck = slice(
		pane,
		'private isExcalidrawPreviewTarget(',
		'private flashHit(',
	);
	assert.match(targetCheck, /EXCALIDRAW_PLUGIN_ID/);
	assert.match(targetCheck, /isExcalidrawFile\(/);
	assert.match(css, /\.ioto-note-preview-body\.is-excalidraw-preview/);
	assert.match(css, /\.ioto-note-preview-body \.file-embed \{/);
});
