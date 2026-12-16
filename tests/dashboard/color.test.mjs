import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { isSafeColor, swatchHexOf, contrastOn, COLOR_PRESETS } = await load(
	'../../src/dashboard/color.ts',
);

test('isSafeColor accepts safe hex forms and controlled CSS variables', () => {
	for (const value of [
		'#abc',
		'#ABC',
		'#a1b2c3',
		'#A1B2C3D4',
		'var(--text-normal)',
		'var(--background-secondary-alt)',
	]) {
		assert.equal(isSafeColor(value), true, value);
	}
});

test('isSafeColor rejects names, functions and malformed values', () => {
	for (const value of [
		'red',
		'rgb(1, 2, 3)',
		'hsl(0, 0%, 0%)',
		'#abcd',
		'#12345',
		'var(--bad value)',
		'var(--bad;color:red)',
		'var()',
		'url(https://example.com)',
		'  #ffffff',
		'',
		undefined,
		null,
		42,
	]) {
		assert.equal(isSafeColor(value), false, String(value));
	}
});

test('swatchHexOf expands short hex and drops alpha for the color input', () => {
	assert.equal(swatchHexOf('#abc'), '#aabbcc');
	assert.equal(swatchHexOf('#A1B2C3'), '#a1b2c3');
	assert.equal(swatchHexOf('#a1b2c3d4'), '#a1b2c3');
	assert.equal(swatchHexOf('var(--text-accent)'), null);
	assert.equal(swatchHexOf('red'), null);
	assert.equal(swatchHexOf(undefined), null);
});

test('contrastOn supports 3/6/8-digit hex and falls back to white', () => {
	assert.equal(contrastOn('#fff'), '#000000');
	assert.equal(contrastOn('#000'), '#ffffff');
	assert.equal(contrastOn('#ffffff'), '#000000');
	assert.equal(contrastOn('#000000'), '#ffffff');
	assert.equal(contrastOn('#ffff00'), '#000000');
	assert.equal(contrastOn('#1e3a8a'), '#ffffff');
	assert.equal(contrastOn('#ffffff80'), '#000000');
	assert.equal(contrastOn('var(--text-normal)'), '#ffffff');
	assert.equal(contrastOn('not-a-color'), '#ffffff');
});

test('COLOR_PRESETS offers only controlled theme variables', () => {
	assert.deepEqual([...COLOR_PRESETS], [
		'var(--text-normal)',
		'var(--text-muted)',
		'var(--text-accent)',
		'var(--background-primary)',
		'var(--background-secondary)',
		'var(--interactive-accent)',
	]);
	for (const value of COLOR_PRESETS) {
		assert.equal(isSafeColor(value), true, value);
	}
});
