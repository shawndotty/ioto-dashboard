import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { buildBackupBundle, parseBundle, planImport } = await load(
	'../../src/dashboard/bundle.ts',
);
const { DashboardRepository } = await load(
	'../../src/dashboard/repository.ts',
);
const { DASHBOARD_STORE_KEY } = await load('../../src/dashboard/types.ts');
const { createDefaultFilterState } = await load(
	'../../src/data/saved-query-adapter.ts',
);

const ROOTS = {
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

function makeHost(initial = {}) {
	const data = structuredClone(initial);
	const host = {
		data,
		writes: 0,
		readData: async () => structuredClone(data),
		updateData: async (mutate) => {
			host.writes++;
			mutate(data);
		},
	};
	return host;
}

test('backup roundtrip restores queries, saved snapshots and customFilters', async () => {
	const settingsA = {
		roots: { ...ROOTS },
		customFilters: [{ name: 'status', type: 'text', target: 'all' }],
		savedQueries: [
			{
				id: 'sq1',
				name: 'Saved notes',
				category: 'Input',
				tab: 'Notes',
				filters: { custom: { status: 'done' } },
			},
		],
	};
	const storeA = {
		schemaVersion: 7,
		dashboards: [
			{
				id: 'dashboard:1',
				name: 'Main',
				pages: [
					{
						id: 'page:1',
						name: 'Page 1',
						components: [
							{
								id: 'component:saved',
								type: 'note-list',
								queryId: 'saved:sq1',
							},
							{
								id: 'component:user',
								type: 'note-list',
								queryId: 'user:q1',
							},
						],
					},
				],
			},
		],
		queries: [
			{
				id: 'user:q1',
				name: 'Mine',
				target: 'note',
				scope: { folders: ['1-输入'], includeSubfolders: true },
				filters: createDefaultFilterState({ custom: { status: 'done' } }),
			},
		],
		activeDashboardId: 'dashboard:1',
	};

	const exported = buildBackupBundle({
		store: storeA,
		settings: settingsA,
		pluginVersion: '2.8.10',
		now: 1,
	});
	const parsed = parseBundle(exported.json);
	assert.equal(parsed.ok, true);

	const settingsB = {
		roots: { ...ROOTS },
		customFilters: [],
		savedQueries: [],
	};
	const plan = planImport(parsed.envelope, {
		store: { schemaVersion: 7, dashboards: [], queries: [] },
		settings: settingsB,
	});
	assert.equal(
		plan.warnings.filter((item) => item.code === 'component.query-missing')
			.length,
		0,
	);

	const host = makeHost({
		[DASHBOARD_STORE_KEY]: {
			schemaVersion: 7,
			dashboards: [
				{
					id: 'dashboard:old',
					name: 'Old',
					pages: [{ id: 'page:old', name: 'Old', components: [] }],
				},
			],
			queries: [
				{
					id: 'user:old',
					name: 'Old query',
					target: 'task',
					scope: { folders: [], includeSubfolders: true },
					filters: {},
				},
			],
		},
		customFilters: [],
	});
	const repo = new DashboardRepository(host);
	const result = await repo.applyImport(plan);

	assert.equal(host.writes, 1);
	const ids = result.store.queries.map((item) => item.id).sort();
	assert.deepEqual(ids, ['user:q1', 'user:sq1']);
	const components = result.store.dashboards[0].pages[0].components;
	for (const component of components) {
		assert.ok(
			result.store.queries.some((query) => query.id === component.queryId),
			`component ${component.id} should resolve its query`,
		);
	}
	assert.deepEqual(host.data.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
	]);
});

const { buildDashboardBundle } = await load('../../src/dashboard/bundle.ts');

test('backup and dashboard bundles preserve dashboard and page themes', async () => {
	const theme = {
		accentColor: '#112233',
		backgroundColor: 'var(--background-secondary)',
		cardBackground: '#445566',
		cardBorderColor: '#778899',
		cardBorderWidth: 2,
		cardRadius: 10,
		cardPadding: 14,
	};
	const pageTheme = {
		accentColor: '#abcdef',
		cardRadius: 4,
	};
	const storeA = {
		schemaVersion: 7,
		dashboards: [
			{
				id: 'dashboard:1',
				name: 'Main',
				theme,
				pages: [
					{
						id: 'page:1',
						name: 'Page 1',
						theme: pageTheme,
						components: [],
					},
				],
			},
		],
		queries: [],
		activeDashboardId: 'dashboard:1',
		activePageId: 'page:1',
	};
	const settings = {
		roots: { ...ROOTS },
		customFilters: [],
		savedQueries: [],
	};
	const targets = [{ schemaVersion: 7, dashboards: [], queries: [] }];

	for (const result of [
		buildBackupBundle({
			store: storeA,
			settings,
			pluginVersion: '2.9.2',
			now: 1,
		}),
		buildDashboardBundle(
			{
				store: storeA,
				settings,
				pluginVersion: '2.9.2',
				now: 1,
			},
			'dashboard:1',
		),
	]) {
		const parsed = parseBundle(result.json);
		assert.equal(parsed.ok, true);
		const plan = planImport(parsed.envelope, {
			store: targets[0],
			settings: { ...settings, roots: { ...ROOTS } },
		});
		const repo = new DashboardRepository(makeHost());
		const applied = await repo.applyImport(plan);
		const imported = applied.store.dashboards.find(
			(item) => item.name === 'Main',
		);
		assert.ok(imported, 'imported dashboard missing');
		assert.deepEqual(imported.theme, theme);
		assert.deepEqual(imported.pages[0].theme, pageTheme);
	}
});

test('old bundles without themes import without adding theme fields', async () => {
	const storeA = {
		schemaVersion: 7,
		dashboards: [
			{
				id: 'dashboard:1',
				name: 'Main',
				pages: [{ id: 'page:1', name: 'Page 1', components: [] }],
			},
		],
		queries: [],
		activeDashboardId: 'dashboard:1',
	};
	const exported = buildBackupBundle({
		store: storeA,
		settings: { roots: { ...ROOTS }, customFilters: [], savedQueries: [] },
		pluginVersion: '2.9.2',
		now: 1,
	});
	const parsed = parseBundle(exported.json);
	assert.equal(parsed.ok, true);
	const plan = planImport(parsed.envelope, {
		store: { schemaVersion: 7, dashboards: [], queries: [] },
		settings: { roots: { ...ROOTS }, customFilters: [], savedQueries: [] },
	});
	const repo = new DashboardRepository(makeHost());
	const applied = await repo.applyImport(plan);
	const imported = applied.store.dashboards.find((item) => item.name === 'Main');
	assert.ok(imported, 'imported dashboard missing');
	assert.equal(imported.theme, undefined);
	assert.equal('theme' in imported, false);
	assert.equal(imported.pages[0].theme, undefined);
	assert.equal('theme' in imported.pages[0], false);
});
