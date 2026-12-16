import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { collectPageRequests } = await load(
	'../../src/dashboard/request-plan.ts',
);

const definitions = new Map([
	[
		'kpi',
		{
			toMetricRequest: (config) => ({
				kind: 'task-count',
				queryId: config.queryId,
			}),
		},
	],
	[
		'list',
		{
			toDatasetRequest: (config) => ({
				object: 'note',
				measure: 'count',
				queryId: config.queryId,
			}),
		},
	],
	[
		'both',
		{
			toMetricRequest: (config) => ({
				kind: 'note-count',
				queryId: config.queryId,
			}),
			toDatasetRequest: (config) => ({
				object: 'note',
				measure: 'count',
				queryId: config.queryId,
			}),
		},
	],
	['plain', {}],
]);

const registry = {
	get: (type) => definitions.get(type),
};

const queries = {
	get: (id) => (id ? { id, name: id, target: 'note', scope: {}, filters: {} } : undefined),
};

function component(id, type, queryId = 'q1', extra = {}) {
	return { id, type, queryId, ...extra };
}

function page(id, components) {
	return { id, name: id, components };
}

test('collects only the given page, including nested container children', () => {
	const plan = collectPageRequests(
		page('p1', [
			component('a', 'kpi', 'q1'),
			component('shell', 'container', '', {
				children: [component('inner', 'list', 'q2')],
			}),
		]),
		registry,
		queries,
	);

	assert.equal(plan.metricRequests.length, 1);
	assert.equal(plan.metricRequests[0].queryId, 'q1');
	assert.equal(plan.datasetRequests.length, 1);
	assert.equal(plan.datasetRequests[0].queryId, 'q2');
	assert.deepEqual([...plan.queryIds].sort(), ['q1', 'q2']);
});

test('deduplicates equivalent metric and dataset requests and skips unsupported types', () => {
	const plan = collectPageRequests(
		page('p1', [
			component('a', 'kpi', 'q1'),
			component('b', 'kpi', 'q1'),
			component('c', 'list', 'q2'),
			component('d', 'list', 'q2'),
			component('e', 'plain', 'q3'),
			component('f', 'unknown', 'q4'),
		]),
		registry,
		queries,
	);

	assert.equal(plan.metricRequests.length, 1);
	assert.equal(plan.datasetRequests.length, 1);
	assert.deepEqual([...plan.queryIds].sort(), ['q1', 'q2']);
});

test('empty or missing pages produce an empty plan', () => {
	for (const target of [undefined, page('empty', [])]) {
		const plan = collectPageRequests(target, registry, queries);
		assert.deepEqual(plan.metricRequests, []);
		assert.deepEqual(plan.datasetRequests, []);
		assert.equal(plan.queryIds.size, 0);
	}
});

test('collects query ids from both metric and dataset requests', () => {
	const plan = collectPageRequests(
		page('p1', [
			component('a', 'both', 'user:metric'),
			component('b', 'list', 'user:dataset'),
		]),
		registry,
		queries,
	);

	assert.deepEqual([...plan.queryIds].sort(), [
		'user:dataset',
		'user:metric',
	]);
});

test('request order is stable regardless of component order', () => {
	const first = collectPageRequests(
		page('p1', [
			component('a', 'kpi', 'q2'),
			component('b', 'kpi', 'q1'),
			component('c', 'list', 'q2'),
			component('d', 'list', 'q1'),
		]),
		registry,
		queries,
	);
	const second = collectPageRequests(
		page('p1', [
			component('d', 'list', 'q1'),
			component('b', 'kpi', 'q1'),
			component('c', 'list', 'q2'),
			component('a', 'kpi', 'q2'),
		]),
		registry,
		queries,
	);

	assert.deepEqual(first.metricRequests, second.metricRequests);
	assert.deepEqual(first.datasetRequests, second.datasetRequests);
});
