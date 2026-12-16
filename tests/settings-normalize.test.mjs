import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createJiti } from 'jiti';

const here = path.dirname(fileURLToPath(import.meta.url));
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: path.join(here, 'stubs/obsidian.mjs'),
		'ui/': path.join(here, '../src/ui') + path.sep,
	},
});

const { moment } = await jiti.import('obsidian');
moment.locale('en');
const { normalizeSettings, indexConfigFingerprint } = await jiti.import(
	'../src/settings-normalize.ts',
);
const { DEFAULT_SETTINGS } = await jiti.import('../src/settings.ts');

const FULL_FILTERS = {
	name: '',
	project: '',
	subject: '',
	dateType: 'created',
	dateStart: '',
	dateEnd: '',
	datePreset: 'all',
	status: 'all',
	fileStatus: '',
	taskType: [],
	noteType: [],
	custom: {},
};

test('legal settings pass through unchanged with an empty repaired list', () => {
	const raw = {
		inputFolder: '1-输入',
		outputFolder: '2-输出',
		taskFolder: '3-任务',
		outcomeFolder: '4-成果',
		pageSize: 150,
		useFirstAliasAsNoteName: false,
		savedQueries: [
			{
				id: 'sq1',
				name: 'Saved',
				category: 'Tasks',
				tab: 'Tasks',
				type: 'all',
				sortOption: 'name',
				sortOrder: 'asc',
				groupOption: 'project',
				filters: FULL_FILTERS,
			},
		],
		customFilters: [{ name: 'status', type: 'text', target: 'all' }],
		modalLayout: 'card',
		inspectorHost: 'inline',
	};
	const { settings, repaired } = normalizeSettings(raw);
	assert.deepEqual(repaired, []);
	assert.equal(settings.inputFolder, '1-输入');
	assert.equal(settings.pageSize, 150);
	assert.equal(settings.useFirstAliasAsNoteName, false);
	assert.deepEqual(settings.savedQueries, raw.savedQueries);
	assert.deepEqual(settings.customFilters, raw.customFilters);
	assert.equal(settings.modalLayout, 'card');
	assert.equal(settings.inspectorHost, 'inline');
});

test('bad folder, pageSize, boolean and enum values fall back to legal defaults', () => {
	const { settings, repaired } = normalizeSettings({
		inputFolder: '   ',
		outputFolder: 42,
		taskFolder: '  3-任务  ',
		pageSize: 'abc',
		useFirstAliasAsNoteName: 'false',
		savedQueries: 'x',
		customFilters: { bad: true },
		modalLayout: 'bogus',
		inspectorHost: 'bogus',
	});
	assert.equal(settings.inputFolder, DEFAULT_SETTINGS.inputFolder);
	assert.equal(settings.outputFolder, DEFAULT_SETTINGS.outputFolder);
	assert.equal(settings.taskFolder, '3-任务');
	assert.equal(settings.outcomeFolder, DEFAULT_SETTINGS.outcomeFolder);
	assert.equal(settings.pageSize, 100);
	assert.equal(settings.useFirstAliasAsNoteName, true);
	assert.deepEqual(settings.savedQueries, []);
	assert.deepEqual(settings.customFilters, []);
	assert.equal(settings.modalLayout, 'list');
	assert.equal(settings.inspectorHost, 'auto');
	assert.deepEqual([...repaired].sort(), [
		'customFilters',
		'inputFolder',
		'inspectorHost',
		'modalLayout',
		'outputFolder',
		'pageSize',
		'savedQueries',
		'taskFolder',
		'useFirstAliasAsNoteName',
	]);
});

test('pageSize coercion clamps and rounds into 20-300', () => {
	const cases = [
		[0, 20, true],
		[-1, 20, true],
		[Number.NaN, 100, true],
		['abc', 100, true],
		[999, 300, true],
		['200', 200, true],
		['55.6', 56, true],
		[20, 20, false],
		[300, 300, false],
	];
	for (const [input, expected, wasRepaired] of cases) {
		const { settings, repaired } = normalizeSettings({ pageSize: input });
		assert.equal(settings.pageSize, expected, `pageSize ${String(input)}`);
		assert.equal(
			repaired.includes('pageSize'),
			wasRepaired,
			`pageSize ${String(input)} repaired flag`,
		);
	}
});

test('savedQueries keeps legal items, repairs fields and drops malformed entries', () => {
	const legal = {
		id: 'sq1',
		name: 'Saved',
		category: 'Tasks',
		tab: 'Tasks',
		type: 'all',
		sortOption: 'name',
		sortOrder: 'asc',
		groupOption: 'project',
		filters: FULL_FILTERS,
	};
	const { settings, repaired } = normalizeSettings({
		savedQueries: [
			legal,
			{
				id: 'sq2',
				name: 'Broken',
				category: 'Bogus',
				tab: 'Bogus',
				sortOption: 'bogus',
				sortOrder: 'sideways',
				groupOption: 'bogus',
				filters: {
					name: 42,
					status: 'nope',
					taskType: 'x',
					datePreset: 'weird',
				},
			},
			{ name: 'missing id' },
			null,
			'not-an-object',
		],
	});
	assert.equal(repaired.includes('savedQueries'), true);
	assert.equal(settings.savedQueries.length, 2);
	assert.deepEqual(settings.savedQueries[0], legal);
	const broken = settings.savedQueries[1];
	assert.equal(broken.category, 'Notes');
	assert.equal(broken.tab, 'Notes');
	assert.equal(broken.sortOption, 'modified');
	assert.equal(broken.sortOrder, 'desc');
	assert.equal(broken.groupOption, 'none');
	assert.equal(broken.filters.name, '');
	assert.equal(broken.filters.status, 'all');
	assert.equal(broken.filters.datePreset, 'all');
	assert.deepEqual(broken.filters.taskType, []);
});

test('customFilters trims names, whitelists type/target and dedupes by name', () => {
	const { settings, repaired } = normalizeSettings({
		customFilters: [
			{ name: ' status ', type: 'text', target: 'note' },
			{ name: 'status', type: 'number', target: 'all' },
			{ name: '   ', type: 'text', target: 'all' },
			{ name: 'bad', type: 'nope', target: 'all' },
			{ name: 'owner', type: 'list', target: 'bogus' },
		],
	});
	assert.equal(repaired.includes('customFilters'), true);
	assert.deepEqual(settings.customFilters, [
		{ name: 'status', type: 'text', target: 'note' },
		{ name: 'owner', type: 'list', target: 'all' },
	]);
});

test('normalizeSettings handles non-object input with defaults', () => {
	const { settings, repaired } = normalizeSettings(null);
	assert.deepEqual(repaired, []);
	assert.equal(settings.pageSize, DEFAULT_SETTINGS.pageSize);
	assert.deepEqual(settings.savedQueries, []);
	assert.deepEqual(settings.customFilters, []);
});

test('indexConfigFingerprint only reacts to the four folder paths', () => {
	const baseSettings = {
		...DEFAULT_SETTINGS,
		inputFolder: 'a',
		outputFolder: 'b',
		taskFolder: 'c',
		outcomeFolder: 'd',
	};
	const base = indexConfigFingerprint(baseSettings);
	for (const key of [
		'inputFolder',
		'outputFolder',
		'taskFolder',
		'outcomeFolder',
	]) {
		assert.notEqual(
			indexConfigFingerprint({ ...baseSettings, [key]: 'changed' }),
			base,
			`${key} should change the fingerprint`,
		);
	}
	const displayOnly = {
		...baseSettings,
		pageSize: 250,
		useFirstAliasAsNoteName: false,
		savedQueries: [{ id: 'x' }],
		customFilters: [],
		modalLayout: 'card',
		inspectorHost: 'inline',
	};
	assert.equal(indexConfigFingerprint(displayOnly), base);
});

test('main.ts cleans up indexRebuildTimer and refreshes on inspectorHost change', () => {
	const mainSource = fs.readFileSync(
		path.join(here, '../src/main.ts'),
		'utf8',
	);
	const unload = mainSource.slice(
		mainSource.indexOf('onunload()'),
		mainSource.indexOf('getDashboardStore()'),
	);
	assert.ok(unload.includes('clearTimeout(this.indexRebuildTimer)'));
	const save = mainSource.slice(
		mainSource.indexOf('async saveSettings()'),
		mainSource.indexOf('async updateData('),
	);
	assert.ok(save.includes('indexConfigFingerprint'));

	const settingsSource = fs.readFileSync(
		path.join(here, '../src/settings.ts'),
		'utf8',
	);
	const inspectorBlock = settingsSource.slice(
		settingsSource.indexOf('INSPECTOR_HOST_LABEL'),
		settingsSource.indexOf('SETTINGS_BACKUP_NAME'),
	);
	assert.ok(inspectorBlock.includes('refreshDisplayDependentViews'));
});
