import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { EXCALIDRAW_PLUGIN_ID, isExcalidrawFrontmatter, isExcalidrawFile } =
	await load('../../src/ui/excalidraw-target.ts');

test('EXCALIDRAW_PLUGIN_ID matches the plugin id contract', () => {
	assert.equal(EXCALIDRAW_PLUGIN_ID, 'obsidian-excalidraw-plugin');
});

test('isExcalidrawFrontmatter detects the excalidraw-plugin key', () => {
	assert.equal(isExcalidrawFrontmatter({ 'excalidraw-plugin': true }), true);
	assert.equal(isExcalidrawFrontmatter({ 'excalidraw-plugin': 'parsed' }), true);
	assert.equal(isExcalidrawFrontmatter({ 'excalidraw-plugin': false }), false);
	assert.equal(isExcalidrawFrontmatter({ 'excalidraw-plugin': '' }), false);
	assert.equal(isExcalidrawFrontmatter({}), false);
	assert.equal(isExcalidrawFrontmatter(undefined), false);
});

test('isExcalidrawFile matches the excalidraw extension or frontmatter', () => {
	assert.equal(isExcalidrawFile({ extension: 'excalidraw' }), true);
	assert.equal(isExcalidrawFile({ extension: 'EXCALIDRAW' }), true);
	assert.equal(
		isExcalidrawFile({
			extension: 'md',
			frontmatter: { 'excalidraw-plugin': 'parsed' },
		}),
		true,
	);
	assert.equal(isExcalidrawFile({ extension: 'md' }), false);
	assert.equal(isExcalidrawFile({ extension: 'md', frontmatter: {} }), false);
	assert.equal(isExcalidrawFile({ extension: 'png' }), false);
});
