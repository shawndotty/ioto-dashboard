import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { DashboardRepository, HISTORY_LIMIT, MERGE_WINDOW_MS } = await load(
	'../../src/dashboard/repository.ts',
);
const { DASHBOARD_STORE_KEY } = await load('../../src/dashboard/types.ts');

function component(overrides = {}) {
	return {
		id: 'component:1',
		type: 'kpi',
		queryId: 'user:1',
		basis: 'file',
		w: 3,
		h: 2,
		title: 'Original',
		...overrides,
	};
}

function query(overrides = {}) {
	return {
		id: 'user:1',
		name: 'My query',
		target: 'task',
		scope: { folders: [], includeSubfolders: true },
		filters: {},
		...overrides,
	};
}

function page(overrides = {}) {
	return {
		id: 'page:1',
		name: 'Page 1',
		components: [component()],
		...overrides,
	};
}

function dashboard(overrides = {}) {
	return {
		id: 'dashboard:1',
		name: 'Dash 1',
		lastPageId: 'page:1',
		pages: [page()],
		...overrides,
	};
}

function store(overrides = {}) {
	const first = dashboard();
	return {
		schemaVersion: 7,
		dashboards: [first],
		activeDashboardId: first.id,
		queries: [query()],
		...overrides,
	};
}

function makeHost(initial = store()) {
	const data = structuredClone({
		[DASHBOARD_STORE_KEY]: initial,
	});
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

function makeRepo(initial, clock = { now: 0 }) {
	const host = makeHost(initial);
	const repo = new DashboardRepository(host, {
		now: () => clock.now,
	});
	return { host, repo, clock };
}

test('undo/redo constants match the plan bounds', () => {
	assert.equal(HISTORY_LIMIT, 25);
	assert.equal(MERGE_WINDOW_MS, 500);
});

test('single edit can be undone and redone with persistence and notify', async () => {
	const { host, repo } = makeRepo();
	const events = [];
	repo.onChange((next) => events.push(structuredClone(next)));

	await repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
	assert.equal(repo.canUndo(), true);
	assert.equal(repo.canRedo(), false);
	assert.equal(host.writes, 1);

	const undone = await repo.undo();
	assert.equal(undone.dashboards[0].pages[0].components[0].title, 'Original');
	assert.equal(host.data[DASHBOARD_STORE_KEY].dashboards[0].pages[0].components[0].title, 'Original');
	assert.equal(repo.canUndo(), false);
	assert.equal(repo.canRedo(), true);
	assert.equal(events.at(-1).dashboards[0].pages[0].components[0].title, 'Original');

	const redone = await repo.redo();
	assert.equal(redone.dashboards[0].pages[0].components[0].title, 'Changed');
	assert.equal(host.data[DASHBOARD_STORE_KEY].dashboards[0].pages[0].components[0].title, 'Changed');
	assert.equal(repo.canUndo(), true);
	assert.equal(repo.canRedo(), false);
	assert.equal(events.at(-1).dashboards[0].pages[0].components[0].title, 'Changed');
});

test('multiple edits undo and redo in order', async () => {
	const { repo } = makeRepo();
	await repo.addComponent('page:1', component({ id: 'component:2', title: 'Two' }));
	await repo.updateComponent('page:1', 'component:2', { title: 'Two edited' });
	await repo.updatePageLayout('page:1', 24, 80, 20);

	const titles = (value) => value.dashboards[0].pages[0].components.map((item) => item.title);
	const layout = (value) => ({
		columns: value.dashboards[0].pages[0].columns,
		rowHeight: value.dashboards[0].pages[0].rowHeight,
		gap: value.dashboards[0].pages[0].gap,
	});

	assert.deepEqual(layout(await repo.undo()), {
		columns: undefined,
		rowHeight: undefined,
		gap: undefined,
	});
	assert.deepEqual(titles(await repo.undo()), ['Original', 'Two']);
	const oldest = await repo.undo();
	assert.deepEqual(titles(oldest), ['Original']);
	assert.equal(oldest.dashboards[0].pages[0].components.length, 1);
	assert.equal(repo.canUndo(), false);

	await repo.redo();
	const applied = await repo.redo();
	assert.deepEqual(titles(applied), ['Original', 'Two edited']);
	assert.deepEqual(layout(await repo.redo()), {
		columns: 24,
		rowHeight: 80,
		gap: 20,
	});
});

test('a new edit after undo clears the redo stack', async () => {
	const { repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'A' });
	await repo.undo();
	assert.equal(repo.canRedo(), true);
	await repo.updateComponent('page:1', 'component:1', { title: 'B' });
	assert.equal(repo.canRedo(), false);
	const restored = await repo.undo();
	assert.equal(restored.dashboards[0].pages[0].components[0].title, 'Original');
});

test('no-op writes create no history and do not persist', async () => {
	const { host, repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'Original' });
	assert.equal(repo.canUndo(), false);
	assert.equal(host.writes, 0);
	await repo.renamePage('page:1', 'Page 1');
	assert.equal(repo.canUndo(), false);
	assert.equal(host.writes, 0);
});

test('same merge key within the window collapses into one undo step', async () => {
	const { clock, repo } = makeRepo();
	clock.now = 0;
	await repo.updatePageLayout('page:1', 12, 80, 16);
	clock.now = 100;
	await repo.updatePageLayout('page:1', 12, 90, 16);
	clock.now = 400;
	await repo.updatePageLayout('page:1', 12, 100, 16);

	const undone = await repo.undo();
	const target = undone.dashboards[0].pages[0];
	assert.equal(target.rowHeight, undefined);
	assert.equal(repo.canUndo(), false);
});

test('merge window expiry or a different merge key starts a new step', async () => {
	const { clock, repo } = makeRepo();
	clock.now = 0;
	await repo.renamePage('page:1', 'A');
	clock.now = 600;
	await repo.renamePage('page:1', 'B');
	clock.now = 650;
	await repo.renameDashboard('dashboard:1', 'Dash A');

	await repo.undo();
	await repo.undo();
	const restored = await repo.undo();
	assert.equal(restored.dashboards[0].pages[0].name, 'Page 1');
	assert.equal(repo.canUndo(), false);
});

test('different keys in consecutive theme updates do not merge', async () => {
	const { clock, repo } = makeRepo();
	clock.now = 0;
	await repo.updateDashboardTheme('dashboard:1', { accentColor: '#112233' });
	clock.now = 50;
	await repo.updateDashboardTheme('dashboard:1', {
		accentColor: '#112233',
		cardRadius: 8,
	});
	await repo.undo();
	const afterOneUndo = await repo.load();
	assert.equal(afterOneUndo.store.dashboards[0].theme.cardRadius, undefined);
	assert.equal(afterOneUndo.store.dashboards[0].theme.accentColor, '#112233');
	await repo.undo();
	const afterTwoUndo = await repo.load();
	assert.equal(afterTwoUndo.store.dashboards[0].theme, undefined);
});

test('history is capped at HISTORY_LIMIT and drops the oldest entries', async () => {
	const { clock, repo } = makeRepo();
	for (let index = 0; index < HISTORY_LIMIT + 3; index += 1) {
		clock.now = index * 1000;
		await repo.updateComponent('page:1', 'component:1', {
			title: `Title ${index}`,
		});
	}
	let undone = null;
	for (let index = 0; index < HISTORY_LIMIT; index += 1) {
		assert.equal(repo.canUndo(), true);
		undone = await repo.undo();
	}
	assert.equal(repo.canUndo(), false);
	assert.equal(undone.dashboards[0].pages[0].components[0].title, 'Title 2');
});

test('destructive operations clear the history stack', async () => {
	const seed = async () => {
		const context = makeRepo();
		await context.repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
		assert.equal(context.repo.canUndo(), true);
		return context;
	};

	{
		const { repo } = await seed();
		await repo.applyImport({
			kind: 'ioto-dashboard-page',
			mode: 'append',
			targetDashboardId: 'dashboard:1',
			pages: [{ id: 'page:import', name: 'Imported', components: [] }],
			dashboards: [],
			queries: [],
			customFilters: [],
			pageIdMap: {},
			queryIdMap: {},
			createdPageIds: ['page:import'],
			warnings: [],
		});
		assert.equal(repo.canUndo(), false);
		assert.equal(repo.canRedo(), false);
	}
	{
		const { repo } = await seed();
		await repo.addDashboard({
			id: 'dashboard:2',
			name: 'Second',
			pages: [{ id: 'page:2', name: 'Page 2', components: [] }],
		});
		assert.equal(repo.canUndo(), false);
	}
	{
		const data = store({
			dashboards: [
				dashboard(),
				dashboard({ id: 'dashboard:2', name: 'Second' }),
			],
		});
		const { repo } = await (async () => {
			const context = makeRepo(data);
			await context.repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
			return context;
		})();
		await repo.removeDashboard('dashboard:2');
		assert.equal(repo.canUndo(), false);
	}
	{
		const { repo } = await seed();
		await repo.duplicateDashboard('dashboard:1', 'Copy');
		assert.equal(repo.canUndo(), false);
	}
	{
		const data = store({
			dashboards: [
				dashboard({
					pages: [
						page(),
						page({ id: 'page:2', name: 'Page 2', components: [] }),
					],
				}),
			],
		});
		const { repo } = await (async () => {
			const context = makeRepo(data);
			await context.repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
			return context;
		})();
		await repo.removePage('page:2');
		assert.equal(repo.canUndo(), false);
	}
	{
		const { repo } = await seed();
		await repo.deleteQuery('user:1');
		assert.equal(repo.canUndo(), false);
	}
});

test('navigation writes neither record nor clear history', async () => {
	const data = store({
		dashboards: [
			dashboard({
				pages: [
					page(),
					page({ id: 'page:2', name: 'Page 2', components: [] }),
				],
			}),
			dashboard({ id: 'dashboard:2', name: 'Second' }),
		],
	});
	const { repo } = makeRepo(data);
	await repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
	await repo.setActiveDashboard('dashboard:2');
	await repo.setLastPage('dashboard:1', 'page:2');
	assert.equal(repo.canUndo(), true);
	const restored = await repo.undo();
	assert.equal(restored.dashboards[0].pages[0].components[0].title, 'Original');
});

test('history snapshots stay independent from later store mutations', async () => {
	const { host, repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
	await repo.undo();
	host.data[DASHBOARD_STORE_KEY].dashboards[0].pages[0].components[0].title = 'External';
	const redone = await repo.redo();
	assert.equal(redone.dashboards[0].pages[0].components[0].title, 'Changed');
});

test('clearHistory empties both stacks and a fresh repository starts empty', async () => {
	const { repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
	await repo.undo();
	assert.equal(repo.canRedo(), true);
	repo.clearHistory();
	assert.equal(repo.canUndo(), false);
	assert.equal(repo.canRedo(), false);

	const fresh = new DashboardRepository(makeHost());
	assert.equal(fresh.canUndo(), false);
	assert.equal(fresh.canRedo(), false);
});

test('undo and redo themselves never add to the undo stack', async () => {
	const { repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'A' });
	await repo.undo();
	await repo.redo();
	assert.equal(repo.canUndo(), true);
	const undone = await repo.undo();
	assert.equal(undone.dashboards[0].pages[0].components[0].title, 'Original');
	assert.equal(repo.canUndo(), false);
	assert.equal(repo.canRedo(), true);
});

test('no available history returns the current store without writing', async () => {
	const { host, repo } = makeRepo();
	const current = await repo.undo();
	assert.equal(host.writes, 0);
	assert.equal(current.dashboards[0].pages[0].components[0].title, 'Original');
});

test('failed writes leave the history stacks intact', async () => {
	const { host, repo } = makeRepo();
	await repo.updateComponent('page:1', 'component:1', { title: 'Changed' });
	const originalUpdateData = host.updateData;
	host.updateData = async () => {
		throw new Error('disk full');
	};
	await assert.rejects(() => repo.undo(), /disk full/);
	assert.equal(repo.canUndo(), true);
	assert.equal(repo.canRedo(), false);
	host.updateData = originalUpdateData;
	const restored = await repo.undo();
	assert.equal(restored.dashboards[0].pages[0].components[0].title, 'Original');
});
