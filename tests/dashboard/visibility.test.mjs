import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	forEachVisibleComponent,
	isComponentHiddenInMode,
	isComponentOmittedFromDom,
	isHiddenInMode,
	isHiddenOnNarrow,
	narrowHiddenComponentIds,
	visibleComponentIdsInMode,
} = await load('../../src/dashboard/visibility.ts');

function config(id, options, children) {
	return children ? { id, options, children } : { id, options };
}

test('isHiddenInMode evaluates the view/edit truth table', () => {
	assert.equal(isHiddenInMode({}, false), false);
	assert.equal(isHiddenInMode({}, true), false);
	assert.equal(isHiddenInMode({ options: undefined }, false), false);
	assert.equal(isHiddenInMode({ options: {} }, false), false);
	assert.equal(isHiddenInMode({ options: { hideInView: true } }, false), true);
	assert.equal(isHiddenInMode({ options: { hideInView: true } }, true), false);
	assert.equal(isHiddenInMode({ options: { hideInEdit: true } }, false), false);
	assert.equal(isHiddenInMode({ options: { hideInEdit: true } }, true), true);
	assert.equal(
		isHiddenInMode(
			{ options: { hideInView: true, hideInEdit: true } },
			false,
		),
		true,
	);
	assert.equal(
		isHiddenInMode(
			{ options: { hideInView: true, hideInEdit: true } },
			true,
		),
		true,
	);
	assert.equal(
		isHiddenInMode({ options: { hideInView: 'true' } }, false),
		false,
	);
});

test('isHiddenOnNarrow only reacts to the boolean hideOnNarrow option', () => {
	assert.equal(isHiddenOnNarrow({}), false);
	assert.equal(isHiddenOnNarrow({ options: {} }), false);
	assert.equal(isHiddenOnNarrow({ options: { hideOnNarrow: false } }), false);
	assert.equal(isHiddenOnNarrow({ options: { hideOnNarrow: 'true' } }), false);
	assert.equal(isHiddenOnNarrow({ options: { hideOnNarrow: true } }), true);
});

test('parent chain cascades hidden state by mode', () => {
	const parent = config('parent', { hideInView: true });
	const child = config('child', {});
	assert.equal(isComponentHiddenInMode(child, [parent], false), true);
	assert.equal(isComponentHiddenInMode(child, [parent], true), false);
	const editParent = config('edit-parent', { hideInEdit: true });
	assert.equal(isComponentHiddenInMode(child, [editParent], true), true);
	assert.equal(isComponentHiddenInMode(child, [editParent], false), false);
	assert.equal(isComponentHiddenInMode(parent, [], false), true);
});

test('forEachVisibleComponent skips hidden subtrees for the active mode', () => {
	const components = [
		config('view-hidden', { hideInView: true }, [
			config('view-child', {}),
		]),
		config('edit-hidden', { hideInEdit: true }, [config('edit-child', {})]),
		config('container', {}, [config('inside', { hideOnNarrow: true })]),
		config('narrow', { hideOnNarrow: true }),
	];
	const viewIds = [];
	forEachVisibleComponent(components, false, (item) => viewIds.push(item.id));
	assert.deepEqual(viewIds, [
		'edit-hidden',
		'edit-child',
		'container',
		'inside',
		'narrow',
	]);
	const editIds = [];
	forEachVisibleComponent(components, true, (item) => editIds.push(item.id));
	assert.deepEqual(editIds, [
		'view-hidden',
		'view-child',
		'container',
		'inside',
		'narrow',
	]);
});

test('visibleComponentIdsInMode mirrors the tree walk', () => {
	const components = [
		config('a', {}),
		config('b', { hideInView: true }, [config('b1', {})]),
		config('c', { hideInEdit: true }),
	];
	assert.deepEqual(
		[...visibleComponentIdsInMode(components, false)],
		['a', 'c'],
	);
	assert.deepEqual(
		[...visibleComponentIdsInMode(components, true)],
		['a', 'b', 'b1'],
	);
});

test('narrowHiddenComponentIds walks nested containers', () => {
	const components = [
		config('a', { hideOnNarrow: true }),
		config('shell', {}, [
			config('b', { hideOnNarrow: true }),
			config('c', {}),
		]),
	];
	assert.deepEqual([...narrowHiddenComponentIds(components)], ['a', 'b']);
});

test('isComponentOmittedFromDom tracks mode-hidden ancestors', () => {
	const components = [
		config('a', { hideInView: true }, [config('a1', {})]),
		config('b', { hideInEdit: true }, [config('b1', {})]),
	];
	assert.equal(isComponentOmittedFromDom(components, 'a', false), true);
	assert.equal(isComponentOmittedFromDom(components, 'a1', false), true);
	assert.equal(isComponentOmittedFromDom(components, 'a', true), false);
	assert.equal(isComponentOmittedFromDom(components, 'b', true), false);
	assert.equal(isComponentOmittedFromDom(components, 'b1', true), false);
	assert.equal(isComponentOmittedFromDom(components, 'b', false), false);
});
