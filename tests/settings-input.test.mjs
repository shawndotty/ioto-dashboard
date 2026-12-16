import assert from 'node:assert/strict';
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

const {
	PAGE_SIZE_MAX,
	PAGE_SIZE_MIN,
	folderOverlapWarnings,
	normalizeFilterName,
	parsePageSizeDraft,
	validateFilterName,
} = await jiti.import('../src/settings-input.ts');

test('parsePageSizeDraft rejects empty and non-numeric input', () => {
	for (const raw of ['', '   ', 'abc', '12px']) {
		const result = parsePageSizeDraft(raw, 100);
		assert.equal(result.invalid, true, raw);
		assert.equal(result.value, 100);
		assert.equal(result.changed, false);
		assert.equal(result.clamped, false);
	}
});

test('parsePageSizeDraft clamps below min and above max', () => {
	const low = parsePageSizeDraft('5', 100);
	assert.deepEqual(low, {
		value: PAGE_SIZE_MIN,
		changed: true,
		invalid: false,
		clamped: true,
	});
	const high = parsePageSizeDraft('500', 100);
	assert.deepEqual(high, {
		value: PAGE_SIZE_MAX,
		changed: true,
		invalid: false,
		clamped: true,
	});
	const unchangedClamp = parsePageSizeDraft('500', 300);
	assert.equal(unchangedClamp.value, 300);
	assert.equal(unchangedClamp.changed, false);
	assert.equal(unchangedClamp.clamped, true);
});

test('parsePageSizeDraft accepts in-range values', () => {
	const same = parsePageSizeDraft('100', 100);
	assert.equal(same.value, 100);
	assert.equal(same.changed, false);
	assert.equal(same.invalid, false);
	assert.equal(same.clamped, false);

	const changed = parsePageSizeDraft(' 120 ', 100);
	assert.equal(changed.value, 120);
	assert.equal(changed.changed, true);
	assert.equal(changed.clamped, false);
});

test('normalizeFilterName trims surrounding whitespace', () => {
	assert.equal(normalizeFilterName('  status  '), 'status');
});

test('validateFilterName detects empty and case-insensitive duplicates', () => {
	const existing = [{ name: 'Status' }, { name: 'project' }];
	assert.equal(validateFilterName('   ', existing), 'empty');
	assert.equal(validateFilterName('  STATUS ', existing), 'duplicate');
	assert.equal(validateFilterName('Project', existing), 'duplicate');
	assert.equal(validateFilterName('owner', existing), 'ok');
});

test('validateFilterName ignores the edited entry itself', () => {
	const existing = [{ name: 'Status' }, { name: 'owner' }];
	assert.equal(validateFilterName('status', existing, 0), 'ok');
	assert.equal(validateFilterName('owner', existing, 0), 'duplicate');
});

test('folderOverlapWarnings reports identical roots for both keys', () => {
	const warnings = folderOverlapWarnings({
		inputFolder: '1-输入',
		outputFolder: '1-输入',
		taskFolder: '3-任务',
		outcomeFolder: '4-成果',
	});
	assert.equal(warnings.length, 2);
	assert.deepEqual(
		warnings.map((item) => [item.key, item.otherKey, item.kind]),
		[
			['inputFolder', 'outputFolder', 'same'],
			['outputFolder', 'inputFolder', 'same'],
		],
	);
});

test('folderOverlapWarnings detects parent/child paths', () => {
	const warnings = folderOverlapWarnings({
		inputFolder: '1-输入',
		outputFolder: '1-输入/子目录',
		taskFolder: '3-任务',
		outcomeFolder: '4-成果',
	});
	assert.deepEqual(
		warnings.map((item) => [item.key, item.otherKey, item.kind]),
		[
			['inputFolder', 'outputFolder', 'contains'],
			['outputFolder', 'inputFolder', 'contained'],
		],
	);
});

test('folderOverlapWarnings does not confuse 1-输入 with 1-输入2', () => {
	const warnings = folderOverlapWarnings({
		inputFolder: '1-输入',
		outputFolder: '1-输入2',
		taskFolder: '3-任务',
		outcomeFolder: '4-成果',
	});
	assert.deepEqual(warnings, []);
});

test('folderOverlapWarnings normalizes slashes and ignores blank paths', () => {
	const warnings = folderOverlapWarnings({
		inputFolder: ' /1-输入/ ',
		outputFolder: '1-输入\\\\',
		taskFolder: '',
		outcomeFolder: '   ',
	});
	assert.equal(warnings.length, 2);
	assert.ok(warnings.every((item) => item.kind === 'same'));
});
