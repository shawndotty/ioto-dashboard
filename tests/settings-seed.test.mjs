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

const { FOLDER_SETTING_KEYS, seedFoldersFromIotoSettings } = await jiti.import(
	'../src/settings-seed.ts',
);
const { DEFAULT_SETTINGS } = await jiti.import('../src/settings.ts');

const IOTO_PATHS = {
	extraFolder: '0-辅助',
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

test('first seed copies all four paths when extraFolder exists', () => {
	const seeded = seedFoldersFromIotoSettings(IOTO_PATHS, {
		overwrite: false,
		presentKeys: [],
	});
	assert.deepEqual(seeded, {
		inputFolder: '1-输入',
		outputFolder: '2-输出',
		taskFolder: '3-任务',
		outcomeFolder: '4-成果',
	});
});

test('seed returns {} for null, missing or blank extraFolder', () => {
	for (const ioto of [
		null,
		undefined,
		{},
		{ ...IOTO_PATHS, extraFolder: '' },
		{ ...IOTO_PATHS, extraFolder: '   ' },
	]) {
		assert.deepEqual(
			seedFoldersFromIotoSettings(ioto, { overwrite: true }),
			{},
		);
	}
});

test('blank or non-string paths fall back to DEFAULT_SETTINGS', () => {
	const seeded = seedFoldersFromIotoSettings(
		{
			...IOTO_PATHS,
			inputFolder: '',
			outputFolder: 42,
			taskFolder: '   ',
			outcomeFolder: '  custom/outcome  ',
		},
		{ overwrite: true },
	);
	for (const key of FOLDER_SETTING_KEYS) {
		if (key === 'outcomeFolder') {
			assert.equal(seeded[key], 'custom/outcome');
		} else {
			assert.equal(seeded[key], DEFAULT_SETTINGS[key]);
		}
	}
});

test('initial seeding trims values from ioto-settings', () => {
	const seeded = seedFoldersFromIotoSettings(
		{
			extraFolder: '0-辅助',
			inputFolder: '  1-输入  ',
			outputFolder: '2-输出 / nested ',
			taskFolder: '3-任务',
			outcomeFolder: '4-成果',
		},
		{ overwrite: false },
	);
	assert.equal(seeded.inputFolder, '1-输入');
	assert.equal(seeded.outputFolder, '2-输出 / nested');
});

test('overwrite true replaces existing paths', () => {
	const seeded = seedFoldersFromIotoSettings(
		{ ...IOTO_PATHS, inputFolder: 'Inbox' },
		{ overwrite: true },
	);
	assert.equal(seeded.inputFolder, 'Inbox');
	assert.equal(seeded.outputFolder, '2-输出');
});

test('overwrite false skips keys explicitly present in data.json', () => {
	const seeded = seedFoldersFromIotoSettings(IOTO_PATHS, {
		overwrite: false,
		presentKeys: ['inputFolder', 'outcomeFolder'],
	});
	assert.deepEqual(seeded, {
		outputFolder: '2-输出',
		taskFolder: '3-任务',
	});
});

test('loadSettings no longer reads IotoSettingsService directly', () => {
	const source = fs.readFileSync(
		path.join(here, '../src/main.ts'),
		'utf8',
	);
	const start = source.indexOf('async loadSettings(');
	const end = source.indexOf('private async seedFoldersFromIotoSettings');
	assert.ok(start >= 0 && end > start);
	const loadSettingsBody = source.slice(start, end);
	assert.ok(!loadSettingsBody.includes('IotoSettingsService'));
	assert.ok(loadSettingsBody.includes('pendingSeedFolders = true'));

	// Seeding runs from the onLayoutReady callback instead.
	const layoutStart = source.indexOf('onLayoutReady(() =>');
	assert.ok(layoutStart >= 0);
	const layoutBody = source.slice(layoutStart, layoutStart + 800);
	assert.ok(layoutBody.includes('this.seedFoldersFromIotoSettings()'));
});
