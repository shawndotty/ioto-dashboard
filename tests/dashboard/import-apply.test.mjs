import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { DashboardRepository, ImportApplyError } = await load(
	'../../src/dashboard/repository.ts',
);
const { DASHBOARD_STORE_KEY } = await load('../../src/dashboard/types.ts');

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

function storeData(overrides = {}) {
	return {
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
		activePageId: 'page:1',
		...overrides,
	};
}

function plan(overrides = {}) {
	return {
		kind: 'ioto-dashboard-page',
		mode: 'append',
		targetDashboardId: 'dashboard:1',
		pages: [
			{
				id: 'page:import-1',
				name: 'Imported',
				components: [
					{
						id: 'component:import-1',
						type: 'task-list',
						queryId: 'user:import-1',
					},
				],
			},
		],
		dashboards: [],
		queries: [],
		customFilters: [],
		pageIdMap: {},
		queryIdMap: {},
		createdPageIds: ['page:import-1'],
		warnings: [],
		...overrides,
	};
}

test('applyImport appends pages and queries in a single write', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: storeData() });
	const repo = new DashboardRepository(host);
	let notified = 0;
	repo.onChange(() => {
		notified++;
	});

	const result = await repo.applyImport(
		plan({
			queries: [
				{
					id: 'user:import-1',
					name: 'Imported query',
					target: 'task',
					scope: { folders: [], includeSubfolders: true },
					filters: {},
				},
			],
		}),
	);

	assert.equal(host.writes, 1);
	assert.equal(notified, 1);
	const dashboards = result.store.dashboards;
	assert.equal(dashboards[0].pages.length, 2);
	assert.equal(dashboards[0].pages[1].name, 'Imported');
	assert.equal(result.store.queries[0].id, 'user:import-1');
	assert.equal(result.customFilters, undefined);
});

test('applyImport merges new custom filters into data', async () => {
	const host = makeHost({
		[DASHBOARD_STORE_KEY]: storeData(),
		customFilters: [{ name: 'status', type: 'text', target: 'all' }],
	});
	const repo = new DashboardRepository(host);

	const result = await repo.applyImport(
		plan({
			customFilters: [
				{ name: 'status', type: 'number', target: 'all' },
				{ name: 'owner', type: 'text', target: 'note' },
			],
		}),
	);

	assert.deepEqual(result.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
		{ name: 'owner', type: 'text', target: 'note' },
	]);
	assert.deepEqual(host.data.customFilters, result.customFilters);
	assert.equal(host.writes, 1);
});

test('applyImport replace mode swaps dashboards and picks the first one', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: storeData() });
	const repo = new DashboardRepository(host);

	const result = await repo.applyImport({
		...plan(),
		kind: 'ioto-dashboard-backup',
		mode: 'replace',
		pages: [],
		targetDashboardId: undefined,
		dashboards: [
			{
				id: 'dashboard:backup',
				name: 'Backup',
				pages: [{ id: 'page:backup', name: 'Backup page', components: [] }],
			},
		],
	});

	assert.equal(result.store.dashboards.length, 1);
	assert.equal(result.store.dashboards[0].id, 'dashboard:backup');
	assert.equal(result.store.activeDashboardId, 'dashboard:backup');
});

test('applyImport rejects an empty backup', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: storeData() });
	const repo = new DashboardRepository(host);

	await assert.rejects(
		() =>
			repo.applyImport({
				...plan(),
				kind: 'ioto-dashboard-backup',
				mode: 'replace',
				dashboards: [],
			}),
		(error) =>
			error instanceof ImportApplyError && error.code === 'empty-backup',
	);
	assert.equal(host.writes, 0);
});

test('applyImport never writes when the stored data is damaged', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: 'not-a-store' });
	const repo = new DashboardRepository(host);

	await assert.rejects(
		() => repo.applyImport(plan()),
		(error) =>
			error instanceof ImportApplyError && error.code === 'damaged',
	);
	assert.equal(host.writes, 0);
});

test('applyImport rejects when the target dashboard disappeared', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: storeData() });
	const repo = new DashboardRepository(host);

	await assert.rejects(
		() => repo.applyImport(plan({ targetDashboardId: 'dashboard:missing' })),
		(error) =>
			error instanceof ImportApplyError && error.code === 'missing-target',
	);
	assert.equal(host.writes, 0);
});

test('applyImport replace mode restores queries and merges customFilters by name', async () => {
	const host = makeHost({
		[DASHBOARD_STORE_KEY]: storeData({
			queries: [
				{
					id: 'user:old',
					name: 'Old query',
					target: 'task',
					scope: { folders: [], includeSubfolders: true },
					filters: {},
				},
			],
		}),
		customFilters: [{ name: 'status', type: 'text', target: 'all' }],
	});
	const repo = new DashboardRepository(host);

	const result = await repo.applyImport({
		...plan(),
		kind: 'ioto-dashboard-backup',
		mode: 'replace',
		pages: [],
		targetDashboardId: undefined,
		dashboards: [
			{
				id: 'dashboard:backup',
				name: 'Backup',
				pages: [
					{
						id: 'page:backup',
						name: 'Backup page',
						components: [
							{
								id: 'component:backup',
								type: 'task-list',
								queryId: 'user:backup',
							},
						],
					},
				],
			},
		],
		queries: [
			{
				id: 'user:backup',
				name: 'Backup query',
				target: 'task',
				scope: { folders: [], includeSubfolders: true },
				filters: {},
			},
		],
		customFilters: [
			{ name: 'status', type: 'number', target: 'all' },
			{ name: 'owner', type: 'text', target: 'note' },
		],
	});

	assert.equal(host.writes, 1);
	assert.deepEqual(result.store.queries.map((item) => item.id), [
		'user:backup',
	]);
	assert.deepEqual(
		result.store.dashboards[0].pages[0].components[0].queryId,
		'user:backup',
	);
	assert.deepEqual(host.data.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
		{ name: 'owner', type: 'text', target: 'note' },
	]);
});

test('applyImport append fills a default page for a dashboard with no pages', async () => {
	const host = makeHost({ [DASHBOARD_STORE_KEY]: storeData() });
	const repo = new DashboardRepository(host, {
		defaultPageName: () => '页面 1',
	});

	const result = await repo.applyImport(
		plan({
			pages: [],
			targetDashboardId: undefined,
			dashboards: [
				{ id: 'dashboard:empty', name: 'Empty', pages: [] },
			],
		}),
	);

	const added = result.store.dashboards.find(
		(item) => item.id === 'dashboard:empty',
	);
	assert.ok(added);
	assert.equal(added.pages.length, 1);
	assert.ok(added.pages[0].id.startsWith('page:default-'));
	assert.equal(added.pages[0].name, '页面 1');
	assert.ok(result.store.dashboards.every((item) => item.pages.length > 0));
});

const { buildBackupBundle, parseBundle, planImport } = await load(
	'../../src/dashboard/bundle.ts',
);

const ROOTS = {
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

test('applyImport keeps themes on dashboard, page and backup imports', async () => {
	const dashboardTheme = { accentColor: '#112233', cardRadius: 12 };
	const pageTheme = { backgroundColor: '#445566', cardPadding: 8 };
	const repo = new DashboardRepository(
		makeHost({ [DASHBOARD_STORE_KEY]: storeData() }),
	);

	const dashboardImport = await repo.applyImport({
		...plan(),
		kind: 'ioto-dashboard',
		pages: [],
		dashboards: [
			{
				id: 'dashboard:imported',
				name: 'Imported',
				theme: dashboardTheme,
				pages: [
					{
						id: 'page:imported',
						name: 'Imported page',
						theme: pageTheme,
						components: [],
					},
				],
			},
		],
	});
	const importedDashboard = dashboardImport.store.dashboards.find(
		(item) => item.id === 'dashboard:imported',
	);
	assert.deepEqual(importedDashboard.theme, dashboardTheme);
	assert.deepEqual(importedDashboard.pages[0].theme, pageTheme);

	const pageImport = await repo.applyImport({
		...plan(),
		kind: 'ioto-dashboard-page',
		pages: [
			{
				id: 'page:theme-only',
				name: 'Theme page',
				theme: pageTheme,
				components: [],
			},
		],
		createdPageIds: ['page:theme-only'],
	});
	const target = pageImport.store.dashboards.find(
		(item) => item.id === 'dashboard:1',
	);
	const importedPage = target.pages.find((item) => item.id === 'page:theme-only');
	assert.deepEqual(importedPage.theme, pageTheme);

	const backupPlan = {
		...plan(),
		kind: 'ioto-dashboard-backup',
		mode: 'replace',
		pages: [],
		targetDashboardId: undefined,
		dashboards: [
			{
				id: 'dashboard:backup',
				name: 'Backup',
				theme: dashboardTheme,
				pages: [
					{
						id: 'page:backup',
						name: 'Backup page',
						theme: pageTheme,
						components: [],
					},
				],
			},
		],
	};
	const backupImport = await repo.applyImport(backupPlan);
	assert.deepEqual(backupImport.store.dashboards[0].theme, dashboardTheme);
	assert.deepEqual(backupImport.store.dashboards[0].pages[0].theme, pageTheme);
});

test('backup import normalizes invalid and out-of-range theme values', async () => {
	const exported = buildBackupBundle({
		store: {
			schemaVersion: 7,
			dashboards: [
				{
					id: 'dashboard:1',
					name: 'Dirty',
					theme: {
						accentColor: 'red',
						backgroundColor: '#abc',
						cardRadius: 99,
						cardPadding: -4,
						bogus: '#ffffff',
					},
					pages: [
						{
							id: 'page:1',
							name: 'Dirty page',
							theme: {
								cardBorderColor: 'var(--text-accent)',
								cardBorderWidth: 8.4,
								cardBackground: 'rgb(1,2,3)',
							},
							components: [],
						},
					],
				},
			],
			queries: [],
			activeDashboardId: 'dashboard:1',
		},
		settings: {
			roots: { ...ROOTS },
			customFilters: [],
			savedQueries: [],
		},
		pluginVersion: '2.9.2',
		now: 1,
	});
	const parsed = parseBundle(exported.json);
	assert.equal(parsed.ok, true);
	const backupPlan = planImport(parsed.envelope, {
		store: { schemaVersion: 7, dashboards: [], queries: [] },
		settings: {
			roots: { ...ROOTS },
			customFilters: [],
			savedQueries: [],
		},
	});
	const repo = new DashboardRepository(makeHost());
	const applied = await repo.applyImport(backupPlan);
	assert.deepEqual(applied.store.dashboards[0].theme, {
		backgroundColor: '#abc',
		cardRadius: 24,
		cardPadding: 0,
	});
	assert.deepEqual(applied.store.dashboards[0].pages[0].theme, {
		cardBorderColor: 'var(--text-accent)',
		cardBorderWidth: 4,
	});
});
