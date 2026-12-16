import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const pane = source('src/ui/note-preview-pane.ts');

function methodBody(signature) {
	const start = pane.indexOf(signature);
	assert.ok(start >= 0, `${signature} not found`);
	const rest = pane.slice(start);
	const next = rest.slice(1).search(/\n\t\S/);
	return next >= 0 ? rest.slice(0, next + 1) : rest;
}

test('updateBackButton always shows the back arrow label', () => {
	const body = methodBody('private updateBackButton(');
	assert.match(body, /const label = t\("NOTE_PREVIEW_BACK"\);/);
	assert.match(body, /setIcon\(this\.backEl, "arrow-left"\);/);
	assert.match(body, /this\.backEl\.setAttribute\("aria-label", label\);/);
	assert.match(body, /this\.backEl\.setAttribute\("title", label\);/);
	assert.doesNotMatch(body, /NOTE_PREVIEW_CLOSE/);
	assert.doesNotMatch(body, /canGoBack/);
	assert.doesNotMatch(body, /"x"/);
});

test('back() keeps pop-then-collapse semantics', () => {
	const body = methodBody('back(): boolean');
	assert.match(body, /if \(this\.stack\.length > 1\)[\s\S]*?popTarget\(this\.stack\)/);
	assert.match(body, /if \(this\.stack\.length === 1\)[\s\S]*?this\.collapse\(\)/);
});

test('aggregation modals still mount the shared preview pane', () => {
	for (const file of [
		'src/ui/chart-bucket-modal.ts',
		'src/ui/folder-contents-modal.ts',
		'src/ui/project-tasks-modal.ts',
	]) {
		assert.match(
			source(file),
			/new NotePreviewPane\(/,
			`${file} should instantiate NotePreviewPane`,
		);
	}
});

test('NOTE_PREVIEW_CLOSE is removed from every locale and BACK is kept', () => {
	for (const locale of ['en', 'zh-cn', 'zh-tw']) {
		const dict = source(`src/lang/locale/${locale}.ts`);
		assert.doesNotMatch(dict, /NOTE_PREVIEW_CLOSE/);
		assert.match(dict, /NOTE_PREVIEW_BACK:/);
	}
});
