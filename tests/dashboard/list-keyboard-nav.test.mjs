import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	computeListScrollTop,
	nextNavigableIndex,
	resolveListArrow,
	resolveRovingIndex,
} = await load('../../src/ui/list-keyboard-nav.ts');

test('resolveListArrow maps ArrowUp/ArrowDown to delta ±1', () => {
	assert.deepEqual(resolveListArrow({ key: 'ArrowDown' }), {
		delta: 1,
		jump: false,
	});
	assert.deepEqual(resolveListArrow({ key: 'ArrowUp' }), {
		delta: -1,
		jump: false,
	});
});

test('resolveListArrow ignores other keys and modifier combinations', () => {
	assert.equal(resolveListArrow({ key: 'Enter' }), null);
	assert.equal(resolveListArrow({ key: 'a' }), null);
	assert.equal(resolveListArrow({ key: 'ArrowDown', shiftKey: true }), null);
	assert.equal(resolveListArrow({ key: 'ArrowUp', altKey: true }), null);
	assert.equal(resolveListArrow({ key: 'ArrowDown', isComposing: true }), null);
});

test('resolveListArrow marks Meta/Ctrl as jump', () => {
	assert.deepEqual(resolveListArrow({ key: 'ArrowDown', metaKey: true }), {
		delta: 1,
		jump: true,
	});
	assert.deepEqual(resolveListArrow({ key: 'ArrowUp', ctrlKey: true }), {
		delta: -1,
		jump: true,
	});
});

test('nextNavigableIndex steps within bounds without wrapping', () => {
	assert.equal(nextNavigableIndex(1, 4, 1, false), 2);
	assert.equal(nextNavigableIndex(1, 4, -1, false), 0);
	assert.equal(nextNavigableIndex(0, 4, -1, false), null);
	assert.equal(nextNavigableIndex(3, 4, 1, false), null);
});

test('nextNavigableIndex jumps to first/last and returns null when already there', () => {
	assert.equal(nextNavigableIndex(1, 4, 1, true), 3);
	assert.equal(nextNavigableIndex(1, 4, -1, true), 0);
	assert.equal(nextNavigableIndex(3, 4, 1, true), null);
	assert.equal(nextNavigableIndex(0, 4, -1, true), null);
});

test('nextNavigableIndex handles empty lists and missing anchors', () => {
	assert.equal(nextNavigableIndex(0, 0, 1, false), null);
	assert.equal(nextNavigableIndex(0, 0, 1, true), null);
	assert.equal(nextNavigableIndex(-1, 3, 1, false), 0);
	assert.equal(nextNavigableIndex(-1, 3, -1, false), 0);
});

test('resolveRovingIndex prefers the active index and falls back to 0', () => {
	assert.equal(resolveRovingIndex(2, 4), 2);
	assert.equal(resolveRovingIndex(-1, 4), 0);
	assert.equal(resolveRovingIndex(0, 0), -1);
	assert.equal(resolveRovingIndex(-1, 0), -1);
});

test('computeListScrollTop keeps visible items untouched', () => {
	assert.equal(computeListScrollTop(0, 100, 20, 30, 60), 20);
	assert.equal(computeListScrollTop(0, 100, 0, 0, 100), 0);
});

test('computeListScrollTop aligns items above and below the viewport', () => {
	assert.equal(computeListScrollTop(100, 300, 50, 60, 90), 10);
	assert.equal(computeListScrollTop(100, 300, 50, 310, 340), 90);
});
