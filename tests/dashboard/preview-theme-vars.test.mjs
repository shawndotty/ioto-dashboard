import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { HEADING_COLOR_VARS, readHeadingColorVars, syncHeadingColorVars } =
	await load('../../src/ui/preview-theme-vars.ts');

function makeReader(values, calls = []) {
	return {
		getPropertyValue(name) {
			calls.push(name);
			return values[name] ?? '';
		},
	};
}

function makeTarget(ownerDocument) {
	const calls = [];
	return {
		target: {
			ownerDocument,
			setCssProps(props) {
				calls.push(props);
			},
		},
		calls,
	};
}

test('readHeadingColorVars reads all six heading color vars and trims them', () => {
	const calls = [];
	const values = Object.fromEntries(
		HEADING_COLOR_VARS.map((name, index) => [name, ` #00000${index} `]),
	);
	const out = readHeadingColorVars(makeReader(values, calls));
	assert.deepEqual(calls, [...HEADING_COLOR_VARS]);
	assert.equal(Object.keys(out).length, 6);
	for (let index = 0; index < HEADING_COLOR_VARS.length; index += 1) {
		const name = HEADING_COLOR_VARS[index];
		assert.equal(out[name], `#00000${index}`);
	}
});

test('readHeadingColorVars returns empty strings for missing or blank vars', () => {
	const out = readHeadingColorVars(
		makeReader({ '--h1-color': '   ', '--h2-color': '' }),
	);
	for (const name of HEADING_COLOR_VARS) {
		assert.equal(out[name], '');
	}
});

test('syncHeadingColorVars copies computed heading colors from .app-container', () => {
	const scope = { id: 'app-scope' };
	const reader = makeReader({
		'--h1-color': ' rgb(1, 2, 3) ',
		'--h6-color': 'rgb(4, 5, 6)',
	});
	let styled = null;
	let queried = null;
	const doc = {
		body: { id: 'doc-body' },
		querySelector(selector) {
			queried = selector;
			return scope;
		},
		defaultView: {
			getComputedStyle(target) {
				styled = target;
				return reader;
			},
		},
	};
	const { target, calls } = makeTarget(doc);
	syncHeadingColorVars(target);
	assert.equal(queried, '.app-container');
	assert.equal(styled, scope);
	assert.equal(calls.length, 1);
	assert.equal(calls[0]['--h1-color'], 'rgb(1, 2, 3)');
	assert.equal(calls[0]['--h2-color'], '');
	assert.equal(calls[0]['--h6-color'], 'rgb(4, 5, 6)');
});

test('syncHeadingColorVars falls back to doc.body when .app-container is absent', () => {
	const body = { id: 'doc-body' };
	let styled = null;
	const doc = {
		body,
		querySelector() {
			return null;
		},
		defaultView: {
			getComputedStyle(target) {
				styled = target;
				return makeReader({});
			},
		},
	};
	const { target, calls } = makeTarget(doc);
	syncHeadingColorVars(target);
	assert.equal(styled, body);
	assert.equal(calls.length, 1);
});

test('syncHeadingColorVars skips silently when defaultView is null', () => {
	const doc = {
		body: {},
		querySelector() {
			return {};
		},
		defaultView: null,
	};
	const { target, calls } = makeTarget(doc);
	assert.doesNotThrow(() => syncHeadingColorVars(target));
	assert.equal(calls.length, 0);
});

test('syncHeadingColorVars uses target.ownerDocument instead of global document', () => {
	const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
	const reader = makeReader({ '--h1-color': 'rgb(9, 9, 9)' });
	const doc = {
		body: {},
		querySelector() {
			return {};
		},
		defaultView: {
			getComputedStyle() {
				return reader;
			},
		},
	};
	Object.defineProperty(globalThis, 'document', {
		configurable: true,
		value: {
			querySelector() {
				throw new Error('global document must not be used');
			},
			body: {},
			defaultView: null,
		},
	});
	try {
		const { target, calls } = makeTarget(doc);
		syncHeadingColorVars(target);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]['--h1-color'], 'rgb(9, 9, 9)');
	} finally {
		if (previous) {
			Object.defineProperty(globalThis, 'document', previous);
		} else {
			delete globalThis.document;
		}
	}
});
