import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { createDefaultFilterState } = await load(
	'../../src/data/saved-query-adapter.ts',
);
const { toQuery } = await load('../../src/dashboard/query-normalize.ts');
const { planImport, buildQueryBundle } = await load(
	'../../src/dashboard/bundle.ts',
);
const { DashboardRepository } = await load(
	'../../src/dashboard/repository.ts',
);
const { DASHBOARD_STORE_KEY } = await load('../../src/dashboard/types.ts');
const { queryFilterSummary } = await load('../../src/ui/query-labels.ts');
const { savedQueryToDefinition } = await load(
	'../../src/query/repository.ts',
);
const { QueryRepository } = await load('../../src/query/repository.ts');

const ROOTS = {
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

function makeHost(initial = {}) {
	const data = structuredClone(initial);
	return {
		data,
		readData: async () => structuredClone(data),
		updateData: async (mutate) => {
			mutate(data);
		},
	};
}

test('repository.load fills default filter state for missing or empty filters', async () => {
	const host = makeHost({
		[DASHBOARD_STORE_KEY]: {
			schemaVersion: 7,
			dashboards: [],
			queries: [
				{
					id: 'user:empty',
					name: 'Empty',
					target: 'task',
					scope: { folders: [], includeSubfolders: true },
					filters: {},
				},
				{
					id: 'user:missing',
					name: 'Missing',
					target: 'note',
					scope: { folders: [], includeSubfolders: true },
				},
			],
		},
	});
	const repo = new DashboardRepository(host);
	const { store } = await repo.load();
	assert.equal(store.queries.length, 2);
	for (const query of store.queries) {
		assert.deepEqual(query.filters, createDefaultFilterState());
	}
});

test('import normalizes filters, scope and drops structurally invalid queries', () => {
	const store = { schemaVersion: 7, dashboards: [], queries: [] };
	const ctx = {
		store,
		settings: { roots: ROOTS, customFilters: [], savedQueries: [] },
	};
	const source = {
		store,
		settings: ctx.settings,
		pluginVersion: '2.8.10',
	};
	const exported = buildQueryBundle(source, 'user:ok');
	assert.equal(exported, null);
	assert.equal(toQuery({ name: 'no id', target: 'task' }), null);
	assert.equal(toQuery({ id: 'user:1', name: 'bad target', target: 'nope' }), null);

	const envelope = {
		kind: 'ioto-dashboard-query',
		formatVersion: 1,
		pluginVersion: '2.8.10',
		storeSchemaVersion: 7,
		exportedAt: new Date(0).toISOString(),
		source: { roots: ROOTS },
		payload: {
			queries: [
				{
					id: 'user:bad-filters',
					name: 'Bad filters',
					target: 'task',
					scope: { folders: '3-任务', includeSubfolders: 'yes' },
					filters: {
						name: 42,
						status: 'nope',
						dateType: 'weird',
						datePreset: 'weird',
						taskType: 'x',
						custom: 'not-object',
					},
				},
				{ id: 'user:no-target', name: 'Dropped' },
				'not-a-query',
			],
			customFilters: [],
		},
		warnings: [],
	};
	const plan = planImport(envelope, {
		store,
		settings: ctx.settings,
		now: 1000,
	});
	assert.equal(plan.queries.length, 1);
	const query = plan.queries[0];
	assert.deepEqual(query.filters, createDefaultFilterState());
	assert.deepEqual(query.scope, { folders: [], includeSubfolders: true });
});

test('scope keeps legal optional fields and filters invalid entries', () => {
	const query = toQuery({
		id: 'user:1',
		name: 'Scope',
		target: 'task',
		scope: {
			folders: [' 3-任务 ', 42, '', '3-任务'],
			includeSubfolders: false,
			ioTypes: ['Input', 'Bogus', 7],
			sections: ['task', 'nope'],
			extensions: ['md', 5, ''],
		},
		filters: {},
	});
	assert.ok(query);
	assert.deepEqual(query.scope, {
		folders: ['3-任务'],
		includeSubfolders: false,
		ioTypes: ['Input'],
		sections: ['task'],
		extensions: ['md'],
	});
	assert.equal(query.filters.datePreset, 'all');
});

test('normalized minimal query is safe for queryFilterSummary and savedQueryToDefinition', () => {
	const query = toQuery({
		id: 'user:1',
		name: 'Minimal',
		target: 'task',
		filters: {},
	});
	assert.ok(query);
	assert.doesNotThrow(() => queryFilterSummary(query));
	assert.equal(queryFilterSummary(query), 'Status: All');

	// Defensive: malformed runtime shapes never throw either.
	assert.doesNotThrow(() =>
		queryFilterSummary({
			id: 'user:raw',
			name: 'Raw',
			target: 'task',
			scope: { folders: [], includeSubfolders: true },
			filters: undefined,
		}),
	);
	assert.doesNotThrow(() =>
		queryFilterSummary({
			id: 'user:raw',
			name: 'Raw',
			target: 'note',
			scope: { folders: [], includeSubfolders: true },
			filters: { name: 42, project: null, subject: undefined },
		}),
	);
});

test('savedQueryToDefinition tolerates missing filters and bad category/tab', () => {
	const definition = savedQueryToDefinition(
		{
			id: 'sq1',
			name: 'Saved',
			category: 'Bogus',
			tab: 'Bogus',
		},
		ROOTS,
	);
	assert.equal(definition.id, 'saved:sq1');
	assert.equal(definition.target, 'note');
	assert.deepEqual(definition.scope.folders, []);
	assert.deepEqual(definition.filters, createDefaultFilterState());

	const repo = new QueryRepository('not-an-array', null, ROOTS);
	assert.ok(Array.isArray(repo.list()));
	assert.doesNotThrow(() => repo.get('saved:missing'));
});
