import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { unusedUserQueries } = await load('../../src/query/manager.ts');

function query(id, overrides = {}) {
	return {
		id,
		name: id,
		target: 'task',
		scope: { folders: [], includeSubfolders: true },
		filters: {},
		...overrides,
	};
}

test('unusedUserQueries excludes builtin and saved queries', () => {
	const queries = [
		query('builtin:tasks-all'),
		query('saved:sq1'),
		query('user:1'),
		query('user:2'),
	];
	const result = unusedUserQueries(queries, () => 0);
	assert.deepEqual(
		result.map((item) => item.id),
		['user:1', 'user:2'],
	);
});

test('unusedUserQueries drops referenced queries and keeps the rest', () => {
	const queries = [
		query('user:used'),
		query('user:unused-a'),
		query('user:used-twice'),
		query('user:unused-b'),
	];
	const refs = {
		'user:used': 1,
		'user:used-twice': 2,
	};
	const result = unusedUserQueries(queries, (id) => refs[id] ?? 0);
	assert.deepEqual(
		result.map((item) => item.id),
		['user:unused-a', 'user:unused-b'],
	);
});
