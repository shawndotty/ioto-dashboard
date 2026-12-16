import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const main = source('src/main.ts');
const view = source('src/views/CustomDashboardView.ts');
const repository = source('src/dashboard/repository.ts');

test('main.ts registers undo/redo commands gated by view edit state', () => {
	for (const [id, can, run] of [
		['undo-ioto-canvas-edit', 'canUndoEdit', 'undoEdit'],
		['redo-ioto-canvas-edit', 'canRedoEdit', 'redoEdit'],
	]) {
		const start = main.indexOf(`id: "${id}"`);
		assert.ok(start >= 0, `${id} not registered`);
		const body = main.slice(start, start + 420);
		assert.match(body, /checkCallback/);
		assert.match(body, new RegExp(`view\\??\\.${can}\\(\\)`));
		assert.match(body, new RegExp(`view\\.${run}\\(\\)`));
		assert.match(body, /if \(!checking\)/);
	}
});

test('view exposes edit history actions with input focus guard', () => {
	assert.match(view, /canUndoEdit\(\): boolean/);
	assert.match(view, /canRedoEdit\(\): boolean/);
	assert.match(view, /undoEdit\(\): void/);
	assert.match(view, /redoEdit\(\): void/);
	assert.match(view, /isTextInputFocused\(\)/);
	assert.match(
		view,
		/input, textarea, select, \[contenteditable='true'\]/,
	);
	const start = view.indexOf('undoEdit(): void');
	const body = view.slice(start, start + 380);
	assert.match(body, /isTextInputFocused\(\)/);
	assert.match(body, /dashboardRepository\.undo\(\)/);
});

test('toolbar shows undo/redo buttons only in edit mode and syncs disabled state', () => {
	assert.match(view, /"undo-2"/);
	assert.match(view, /"redo-2"/);
	assert.match(view, /DASHBOARD_UNDO_EDIT/);
	assert.match(view, /DASHBOARD_REDO_EDIT/);
	assert.match(view, /ioto-dashboard-history-undo/);
	assert.match(view, /ioto-dashboard-history-redo/);
	assert.match(view, /syncHistoryToolbarButtons\(\)/);
	assert.match(view, /this\.undoButtonEl\.disabled\s*=\s*!canUndo/);
	assert.match(view, /this\.redoButtonEl\.disabled\s*=\s*!canRedo/);
});

test('repository defines history limits and merge window', () => {
	assert.match(repository, /export const HISTORY_LIMIT = 25;/);
	assert.match(repository, /export const MERGE_WINDOW_MS = 500;/);
	assert.match(repository, /canUndo\(\): boolean/);
	assert.match(repository, /canRedo\(\): boolean/);
	assert.match(repository, /async undo\(\)/);
	assert.match(repository, /async redo\(\)/);
	assert.match(repository, /clearHistory\(\): void/);
	assert.match(repository, /structuredClone/);
});

test('destructive repository methods clear history and navigation does not', () => {
	function methodBody(marker) {
		const start = repository.indexOf(marker);
		assert.ok(start >= 0, `${marker} not found`);
		const rest = repository.slice(start + marker.length);
		const next = rest.search(/\n\t(?:async |private |referenceCount|exportJson|importJson|current)/);
		return repository.slice(start, next >= 0 ? start + marker.length + next : undefined);
	}

	assert.ok(
		(repository.match(/clearHistory: true/g) ?? []).length >= 8,
		'expected destructive mutations to opt into clearHistory',
	);
	for (const method of [
		'async applyImport(',
		'async addDashboard(',
		'async removeDashboard(',
		'async duplicateDashboard(',
		'async removePage(',
		'async deleteQuery(',
		'async deleteQueries(',
	]) {
		const body = methodBody(method);
		assert.match(
			body,
			method === 'async applyImport(' ? /this\.clearHistory\(\)/ : /clearHistory: true/,
			`${method} clears history`,
		);
	}
	for (const method of ['async setActiveDashboard(', 'async setLastPage(']) {
		const body = methodBody(method);
		assert.match(body, /undoable: false/);
		assert.equal(body.includes('clearHistory: true'), false);
	}
});
