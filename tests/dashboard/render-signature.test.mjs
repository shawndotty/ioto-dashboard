import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { dashboardRenderSignature } = await load(
	'../../src/dashboard/render-signature.ts',
);

function store(overrides = {}) {
	return {
		schemaVersion: 7,
		dashboards: [
			{
				id: 'dashboard:1',
				name: 'Main',
				lastPageId: 'page:1',
				pages: [
					{
						id: 'page:1',
						name: 'Page 1',
						columns: 12,
						rowHeight: 72,
						gap: 12,
						components: [
							{
								id: 'component:1',
								type: 'kpi',
								queryId: 'user:1',
								title: 'Tasks',
								limit: 10,
								w: 3,
								h: 2,
								x: 0,
								y: 0,
								options: { accent: 'red', compact: true },
							},
						],
					},
				],
			},
		],
		queries: [
			{
				id: 'user:1',
				name: 'Mine',
				target: 'task',
				scope: { folders: ['3-任务'], includeSubfolders: true },
				filters: { name: '', status: 'all' },
			},
		],
		activeDashboardId: 'dashboard:1',
		...overrides,
	};
}

test('signature is stable for equal content and empty for null', () => {
	assert.equal(dashboardRenderSignature(null), '');
	assert.equal(
		dashboardRenderSignature(store()),
		dashboardRenderSignature(store()),
	);
	const clone = structuredClone(store());
	assert.equal(dashboardRenderSignature(store()), dashboardRenderSignature(clone));
});

test('component config changes alter the signature', () => {
	const base = dashboardRenderSignature(store());
	const patches = [
		{ title: 'Renamed' },
		{ options: { accent: 'blue', compact: true } },
		{ queryId: 'user:2' },
		{ w: 6 },
		{ h: 4 },
		{ x: 1 },
		{ y: 2 },
		{ limit: 20 },
		{ view: 'list' },
	];
	for (const patch of patches) {
		const next = store();
		Object.assign(next.dashboards[0].pages[0].components[0], patch);
		assert.notEqual(
			dashboardRenderSignature(next),
			base,
			`patch ${JSON.stringify(patch)} should change the signature`,
		);
	}
});

test('global queries and lastPageId changes alter the signature', () => {
	const base = dashboardRenderSignature(store());
	const withQuery = store();
	withQuery.queries.push({
		id: 'user:2',
		name: 'Second',
		target: 'note',
		scope: { folders: [], includeSubfolders: true },
		filters: {},
	});
	assert.notEqual(dashboardRenderSignature(withQuery), base);

	const renamedQuery = store();
	renamedQuery.queries[0].name = 'Renamed';
	assert.notEqual(dashboardRenderSignature(renamedQuery), base);

	const switchedPage = store();
	switchedPage.dashboards[0].lastPageId = 'page:2';
	assert.notEqual(dashboardRenderSignature(switchedPage), base);
});

test('nested container children changes alter the signature', () => {
	const withChild = store();
	withChild.dashboards[0].pages[0].components.push({
		id: 'component:shell',
		type: 'container',
		queryId: '',
		options: { columns: 4 },
		children: [
			{
				id: 'component:inner',
				type: 'kpi',
				queryId: 'user:1',
				title: 'Inner',
			},
		],
	});
	const base = dashboardRenderSignature(withChild);
	const renamed = structuredClone(withChild);
	renamed.dashboards[0].pages[0].components[1].children[0].title = 'Changed';
	assert.notEqual(dashboardRenderSignature(renamed), base);
});
