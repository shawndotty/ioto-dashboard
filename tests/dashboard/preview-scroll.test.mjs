import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { computePreviewScrollTop } = await load('../../src/ui/preview-scroll.ts');

const base = {
	containerTop: 100,
	containerHeight: 400,
	containerScrollTop: 200,
	containerScrollHeight: 2000,
	itemTop: 180,
	itemHeight: 40,
};

test('align start places the item top at the container top', () => {
	// offset = itemTop - containerTop = 80
	assert.equal(computePreviewScrollTop(base, 'start'), 280);
});

test('align center vertically centers the item in the container', () => {
	// offset = 80 - (400 - 40) / 2 = -100
	assert.equal(computePreviewScrollTop(base, 'center'), 100);
});

test('results are clamped to [0, max]', () => {
	const above = { ...base, containerScrollTop: 0, itemTop: 50 };
	assert.equal(computePreviewScrollTop(above, 'start'), 0);
	assert.equal(computePreviewScrollTop(above, 'center'), 0);
	const below = { ...base, containerScrollTop: 1500, itemTop: 1700 };
	assert.equal(computePreviewScrollTop(below, 'start'), 1600);
	assert.equal(computePreviewScrollTop(below, 'center'), 1600);
});

test('returns 0 when the container has no scroll range', () => {
	const short = {
		...base,
		containerScrollHeight: 300,
		containerHeight: 400,
	};
	assert.equal(computePreviewScrollTop(short, 'start'), 0);
	assert.equal(computePreviewScrollTop(short, 'center'), 0);
});

test('items taller than the container still produce a valid clamped scrollTop', () => {
	const tall = {
		containerTop: 100,
		containerHeight: 100,
		containerScrollTop: 0,
		containerScrollHeight: 2000,
		itemTop: 500,
		itemHeight: 300,
	};
	// center offset = 400 - (100 - 300) / 2 = 500
	assert.equal(computePreviewScrollTop(tall, 'center'), 500);
	assert.equal(
		computePreviewScrollTop({ ...tall, containerScrollTop: 1800 }, 'center'),
		1900,
	);
});

test('computePreviewScrollTop is pure and does not mutate its input', () => {
	const frozen = Object.freeze({ ...base });
	const snapshot = { ...frozen };
	assert.equal(computePreviewScrollTop(frozen, 'start'), 280);
	assert.equal(computePreviewScrollTop(frozen, 'center'), 100);
	assert.deepEqual(frozen, snapshot);
});
