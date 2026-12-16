import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	BUNDLE_FORMAT_VERSION,
	buildPageBundle,
	buildDashboardBundle,
	buildQueryBundle,
	buildBackupBundle,
	serializeBundle,
	applyDescription,
	parseBundle,
	planImport,
	hasImportErrors,
	mergeCustomFilters,
} = await load('../../src/dashboard/bundle.ts');

const ROOTS = {
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

function component(overrides = {}) {
	return {
		id: 'component:1',
		type: 'task-list',
		queryId: 'builtin:tasks-all',
		basis: 'file',
		w: 6,
		h: 4,
		...overrides,
	};
}

function page(overrides = {}) {
	return { id: 'page:1', name: 'Page 1', components: [], ...overrides };
}

function store(overrides = {}) {
	return {
		schemaVersion: 7,
		dashboards: [
			{
				id: 'dashboard:1',
				name: 'Main',
				pages: [page({ components: [component()] })],
			},
		],
		queries: [],
		activeDashboardId: 'dashboard:1',
		activePageId: 'page:1',
		...overrides,
	};
}

function context(overrides = {}) {
	return {
		store: store(),
		settings: {
			roots: { ...ROOTS },
			customFilters: [{ name: 'status', type: 'text', target: 'all' }],
			savedQueries: [
				{
					id: 'sq1',
					name: 'Saved notes',
					category: 'Input',
					tab: 'Notes',
					filters: {},
				},
			],
		},
		pluginVersion: '9.9.9',
		now: 1000,
		...overrides,
	};
}

function userQuery(overrides = {}) {
	return {
		id: 'user:1',
		name: 'My task query',
		target: 'task',
		scope: { folders: ['3-任务/x'], includeSubfolders: true },
		filters: {},
		...overrides,
	};
}

function roundtrip(result) {
	const parsed = parseBundle(result.json);
	assert.equal(parsed.ok, true);
	return parsed.envelope;
}

test('buildPageBundle returns null for unknown page', () => {
	assert.equal(buildPageBundle(context(), 'dashboard:1', 'page:missing'), null);
});

test('buildPageBundle includes descendants and stamps the envelope', () => {
	const child = page({
		id: 'page:2',
		name: 'Child',
		parentId: 'page:1',
		components: [component({ id: 'component:2' })],
	});
	const ctx = context();
	ctx.store.dashboards[0].pages.push(child);

	const result = buildPageBundle(ctx, 'dashboard:1', 'page:1');
	assert.ok(result);
	const envelope = result.envelope;
	assert.equal(envelope.kind, 'ioto-dashboard-page');
	assert.equal(envelope.formatVersion, BUNDLE_FORMAT_VERSION);
	assert.equal(envelope.pluginVersion, '9.9.9');
	assert.deepEqual(
		envelope.payload.pages.map((item) => item.id),
		['page:1', 'page:2'],
	);
	assert.deepEqual(envelope.source.roots, ROOTS);
	assert.equal(envelope.exportedAt, new Date(1000).toISOString());
});

test('buildPageBundle materialises a saved query as a user snapshot', () => {
	const ctx = context();
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'saved:sq1' }),
	];

	const envelope = buildPageBundle(ctx, 'dashboard:1', 'page:1').envelope;
	assert.equal(envelope.payload.queries.length, 1);
	const snapshot = envelope.payload.queries[0];
	assert.equal(snapshot.id, 'user:sq1');
	assert.ok(snapshot.name.includes('Saved notes'));
	assert.deepEqual(snapshot.scope.folders, ['1-输入']);
});

test('buildPageBundle collects custom filters used by its queries', () => {
	const ctx = context();
	ctx.store.queries = [
		userQuery({ filters: { custom: { status: 'done' } } }),
	];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];

	const envelope = buildPageBundle(ctx, 'dashboard:1', 'page:1').envelope;
	assert.deepEqual(envelope.payload.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
	]);
});

test('buildDashboardBundle / buildQueryBundle / buildBackupBundle kinds', () => {
	const ctx = context();
	ctx.store.queries = [userQuery()];

	assert.equal(
		buildDashboardBundle(ctx, 'dashboard:1').envelope.kind,
		'ioto-dashboard',
	);
	assert.equal(
		buildDashboardBundle(ctx, 'dashboard:missing'),
		null,
	);
	assert.equal(
		buildQueryBundle(ctx, 'user:1').envelope.kind,
		'ioto-dashboard-query',
	);
	assert.equal(buildQueryBundle(ctx, 'user:missing'), null);
	const backup = buildBackupBundle(ctx).envelope;
	assert.equal(backup.kind, 'ioto-dashboard-backup');
	assert.equal(backup.payload.dashboards.length, 1);
	assert.equal(backup.payload.queries.length, 1);
});

test('parseBundle rejects malformed input with stable codes', () => {
	assert.equal(parseBundle('not json').error.code, 'invalid-json');
	assert.equal(parseBundle('[]').error.code, 'invalid-json');
	assert.equal(
		parseBundle(JSON.stringify({ kind: 'nope', formatVersion: 1 })).error
			.code,
		'unknown-kind',
	);
	assert.equal(
		parseBundle(
			JSON.stringify({ kind: 'ioto-dashboard-page', formatVersion: 2 }),
		).error.code,
		'unsupported-version',
	);
	assert.equal(
		parseBundle(
			JSON.stringify({
				kind: 'ioto-dashboard-page',
				formatVersion: 1,
				payload: null,
			}),
		).error.code,
		'invalid-payload',
	);
});

test('serializeBundle round-trips through parseBundle', () => {
	const ctx = context();
	const parsed = parseBundle(serializeBundle(buildBackupBundle(ctx).envelope));
	assert.equal(parsed.ok, true);
	assert.equal(parsed.envelope.kind, 'ioto-dashboard-backup');
});

test('applyDescription writes source.description and re-serializes; parseBundle passes it through', () => {
	const ctx = context();
	const result = buildPageBundle(ctx, 'dashboard:1', 'page:1');
	// source exists (dashboardName/pageNames/roots); description is added alongside.
	const json = applyDescription(result.envelope, '一段模板介绍');
	const parsed = parseBundle(json);
	assert.equal(parsed.ok, true);
	assert.equal(parsed.envelope.source.description, '一段模板介绍');
	assert.equal(parsed.envelope.source.dashboardName, 'Main');
	assert.deepEqual(parsed.envelope.source.roots, ROOTS);
	// formatVersion stays 1 and the payload is untouched.
	assert.equal(parsed.envelope.formatVersion, BUNDLE_FORMAT_VERSION);
	assert.deepEqual(
		parsed.envelope.payload.pages.map((item) => item.id),
		['page:1'],
	);
	// Re-applying with an empty string is allowed (UI clears the field).
	const cleared = parseBundle(applyDescription(result.envelope, ''));
	assert.equal(cleared.ok, true);
	assert.equal(cleared.envelope.source.description, '');
});

test('applyDescription builds source when the envelope has none', () => {
	// A bundle without `source` (e.g. a hand-built envelope) still gets a source object.
	const json = applyDescription(
		{
			kind: 'ioto-dashboard-page',
			formatVersion: 1,
			pluginVersion: '',
			storeSchemaVersion: 7,
			exportedAt: '2026-01-01T00:00:00.000Z',
			payload: { queries: [] },
			warnings: [],
		},
		'介绍',
	);
	assert.equal(parseBundle(json).envelope.source.description, '介绍');
});

test('planImport appends a page with fresh ids and deduped names', () => {
	const ctx = context();
	ctx.store.queries = [userQuery()];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];
	const envelope = roundtrip(buildPageBundle(ctx, 'dashboard:1', 'page:1'));

	const plan = planImport(envelope, {
		store: ctx.store,
		settings: ctx.settings,
		now: 5000,
	});
	assert.equal(plan.mode, 'append');
	assert.equal(plan.targetDashboardId, 'dashboard:1');
	assert.equal(plan.pages.length, 1);
	const imported = plan.pages[0];
	assert.notEqual(imported.id, 'page:1');
	assert.equal(imported.name, 'Page 1 (import)');
	assert.notEqual(imported.components[0].id, 'component:1');

	assert.equal(plan.queries.length, 1);
	const newQueryId = plan.queries[0].id;
	assert.ok(newQueryId.startsWith('user:import-5000-'));
	assert.equal(imported.components[0].queryId, newQueryId);
	assert.equal(plan.queryIdMap['user:1'], newQueryId);
	assert.deepEqual(plan.createdPageIds, [imported.id]);
	assert.equal(hasImportErrors(plan), false);
});

test('planImport rewrites folders between source and target roots', () => {
	const ctx = context();
	ctx.store.queries = [userQuery()];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];
	const envelope = roundtrip(buildPageBundle(ctx, 'dashboard:1', 'page:1'));

	const plan = planImport(envelope, {
		store: ctx.store,
		settings: {
			...ctx.settings,
			roots: { ...ROOTS, taskFolder: 'X-Tasks' },
		},
		now: 5000,
	});
	assert.deepEqual(plan.queries[0].scope.folders, ['X-Tasks/x']);
	assert.ok(
		plan.warnings.some((item) => item.code === 'path.rewritten'),
	);
});

test('planImport rewrites button targets and reparents orphan pages', () => {
	const ctx = context();
	const root = page({
		id: 'page:1',
		name: 'Root',
		components: [
			component({
				id: 'component:1',
				type: 'button',
				queryId: '',
				options: { actionType: 'page', pageId: 'page:2' },
			}),
		],
	});
	const child = page({
		id: 'page:2',
		name: 'Child',
		parentId: 'page:1',
	});
	const orphan = page({ id: 'page:3', name: 'Orphan', parentId: 'page:outside' });
	const envelope = parseBundle(
		serializeBundle({
			kind: 'ioto-dashboard-page',
			formatVersion: 1,
			pluginVersion: '',
			storeSchemaVersion: 7,
			exportedAt: new Date(0).toISOString(),
			payload: { pages: [root, child, orphan], queries: [] },
			warnings: [],
		}),
	).envelope;

	const plan = planImport(envelope, {
		store: store({
			dashboards: [
				{
					id: 'dashboard:1',
					name: 'Dest',
					pages: [{ id: 'page:dest', name: 'Dest page', components: [] }],
				},
			],
		}),
		settings: ctx.settings,
		now: 5000,
	});
	const byName = Object.fromEntries(plan.pages.map((item) => [item.name, item]));
	assert.equal(
		byName.Root.components[0].options.pageId,
		byName.Child.id,
	);
	assert.equal(byName.Child.parentId, byName.Root.id);
	assert.equal(byName.Orphan.parentId, undefined);
	assert.ok(
		plan.warnings.some((item) => item.code === 'page.parent-outside'),
	);
});

test('planImport reports an error when the target dashboard is gone', () => {
	const envelope = roundtrip(
		buildPageBundle(context(), 'dashboard:1', 'page:1'),
	);
	const plan = planImport(envelope, {
		store: store(),
		settings: context().settings,
		targetDashboardId: 'dashboard:missing',
	});
	assert.equal(plan.pages.length, 0);
	assert.equal(hasImportErrors(plan), true);
	assert.equal(
		plan.warnings.find((item) => item.level === 'error').code,
		'page.target-missing',
	);
});

test('planImport adds a dashboard copy with its own id', () => {
	const envelope = roundtrip(
		buildDashboardBundle(context(), 'dashboard:1'),
	);
	const plan = planImport(envelope, {
		store: store(),
		settings: context().settings,
		now: 5000,
	});
	assert.equal(plan.dashboards.length, 1);
	assert.notEqual(plan.dashboards[0].id, 'dashboard:1');
	assert.equal(plan.dashboards[0].name, 'Main (import)');
	assert.equal(plan.dashboards[0].pages.length, 1);
});

test('planImport turns a backup into a replace plan that keeps ids', () => {
	const ctx = context();
	ctx.store.queries = [userQuery()];
	const envelope = roundtrip(buildBackupBundle(ctx));

	const plan = planImport(envelope, {
		store: store({ dashboards: [] }),
		settings: ctx.settings,
	});
	assert.equal(plan.kind, 'ioto-dashboard-backup');
	assert.equal(plan.mode, 'replace');
	assert.equal(plan.dashboards[0].id, 'dashboard:1');
	assert.equal(plan.queries[0].id, 'user:1');
	assert.equal(plan.customFilters.length, 0);
});

test('mergeCustomFilters keeps existing definitions', () => {
	const plan = {
		customFilters: [
			{ name: 'status', type: 'number', target: 'all' },
			{ name: 'owner', type: 'text', target: 'note' },
		],
	};
	const merged = mergeCustomFilters(plan, [
		{ name: 'status', type: 'text', target: 'all' },
	]);
	assert.deepEqual(merged, [
		{ name: 'status', type: 'text', target: 'all' },
		{ name: 'owner', type: 'text', target: 'note' },
	]);
});

test('buildBackupBundle materialises saved references and customFilters', () => {
	const ctx = context();
	ctx.settings.customFilters = [
		{ name: 'status', type: 'text', target: 'all' },
	];
	ctx.settings.savedQueries = [
		{
			id: 'sq1',
			name: 'Saved notes',
			category: 'Input',
			tab: 'Notes',
			filters: { custom: { status: 'done' } },
		},
	];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'saved:sq1' }),
	];

	const envelope = buildBackupBundle(ctx).envelope;
	const snapshot = envelope.payload.queries.find(
		(item) => item.id === 'user:sq1',
	);
	assert.ok(snapshot);
	assert.ok(snapshot.name.includes('Saved notes'));
	assert.equal(
		envelope.payload.dashboards[0].pages[0].components[0].queryId,
		'user:sq1',
	);
	assert.deepEqual(envelope.payload.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
	]);
});

test('buildBackupBundle picks a fresh snapshot id when user:sq1 already exists', () => {
	const ctx = context();
	ctx.store.queries = [userQuery({ id: 'user:sq1', name: 'Existing' })];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'saved:sq1' }),
	];

	const envelope = buildBackupBundle(ctx).envelope;
	const existing = envelope.payload.queries.find(
		(item) => item.id === 'user:sq1',
	);
	assert.equal(existing.name, 'Existing');
	const snapshot = envelope.payload.queries.find((item) =>
		item.name.includes('Saved notes'),
	);
	assert.ok(snapshot);
	assert.notEqual(snapshot.id, 'user:sq1');
	assert.equal(
		envelope.payload.dashboards[0].pages[0].components[0].queryId,
		snapshot.id,
	);
});

test('planImport keeps queries and customFilters of a backup envelope', () => {
	const ctx = context();
	ctx.settings.customFilters = [
		{ name: 'status', type: 'text', target: 'all' },
	];
	ctx.settings.savedQueries = [
		{
			id: 'sq1',
			name: 'Saved notes',
			category: 'Input',
			tab: 'Notes',
			filters: { custom: { status: 'done' } },
		},
	];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'saved:sq1' }),
	];
	const envelope = roundtrip(buildBackupBundle(ctx));

	const plan = planImport(envelope, {
		store: store({ dashboards: [] }),
		settings: ctx.settings,
	});
	assert.equal(plan.mode, 'replace');
	assert.ok(plan.queries.some((item) => item.id === 'user:sq1'));
	assert.deepEqual(plan.customFilters, [
		{ name: 'status', type: 'text', target: 'all' },
	]);
});

test('planImport warns on equivalent existing query but still writes a copy', () => {
	const ctx = context();
	ctx.store.queries = [userQuery()];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];
	const envelope = buildPageBundle(ctx, 'dashboard:1', 'page:1').envelope;
	const target = store({
		queries: [
			userQuery({
				id: 'user:existing',
				name: 'Existing query',
			}),
		],
	});

	const plan = planImport(envelope, {
		store: target,
		settings: context().settings,
	});
	const duplicate = plan.warnings.find(
		(item) => item.code === 'query.duplicate',
	);
	assert.ok(duplicate);
	assert.equal(duplicate.level, 'warn');
	assert.ok(duplicate.message.includes('My task query'));
	assert.ok(duplicate.message.includes('Existing query'));
	assert.equal(plan.queries.length, 1);
	assert.notEqual(plan.queries[0].id, 'user:existing');
	assert.ok(plan.queries[0].id.startsWith('user:import-'));
});

test('planImport warns on same query name even when filters differ', () => {
	const ctx = context();
	ctx.store.queries = [userQuery({ filters: { project: 'A' } })];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];
	const envelope = buildPageBundle(ctx, 'dashboard:1', 'page:1').envelope;
	const target = store({
		queries: [
			userQuery({
				id: 'user:existing',
				name: 'My task query',
				filters: { project: 'B' },
			}),
		],
	});

	const plan = planImport(envelope, {
		store: target,
		settings: context().settings,
	});
	const duplicate = plan.warnings.find(
		(item) => item.code === 'query.duplicate',
	);
	assert.ok(duplicate);
	assert.ok(duplicate.message.includes('My task query'));
	assert.equal(plan.queries.length, 1);
});

test('planImport has no duplicate warning for unrelated query', () => {
	const ctx = context();
	ctx.store.queries = [userQuery({ filters: { project: 'A' } })];
	ctx.store.dashboards[0].pages[0].components = [
		component({ queryId: 'user:1' }),
	];
	const envelope = buildPageBundle(ctx, 'dashboard:1', 'page:1').envelope;
	const target = store({
		queries: [
			userQuery({
				id: 'user:existing',
				name: 'Unrelated',
				filters: { project: 'B' },
			}),
		],
	});

	const plan = planImport(envelope, {
		store: target,
		settings: context().settings,
	});
	assert.equal(
		plan.warnings.filter((item) => item.code === 'query.duplicate').length,
		0,
	);
});

test('planImport warns when two queries inside the package are equivalent', () => {
	const ctx = context();
	const envelope = buildPageBundle(
		ctx,
		'dashboard:1',
		'page:1',
	).envelope;
	envelope.payload.queries = [
		userQuery({ id: 'user:1', name: 'First' }),
		userQuery({ id: 'user:2', name: 'Second' }),
	];

	const plan = planImport(envelope, {
		store: store(),
		settings: ctx.settings,
	});
	const duplicates = plan.warnings.filter(
		(item) => item.code === 'query.duplicate',
	);
	assert.equal(duplicates.length, 1);
	assert.ok(duplicates[0].message.includes('Second'));
	assert.ok(duplicates[0].message.includes('First'));
	assert.equal(plan.queries.length, 2);
});

test('planImport fills a default page for a dashboard bundle with no pages', () => {
	const ctx = context();
	const envelope = buildDashboardBundle(ctx, 'dashboard:1').envelope;
	envelope.payload.dashboard.pages = [];

	const plan = planImport(envelope, {
		store: store({ dashboards: [] }),
		settings: ctx.settings,
	});
	assert.equal(plan.dashboards.length, 1);
	const dashboard = plan.dashboards[0];
	assert.equal(dashboard.pages.length, 1);
	assert.ok(dashboard.pages[0].id.startsWith('page:default-'));
	assert.equal(dashboard.pages[0].name, 'Page 1');
	const warning = plan.warnings.find(
		(item) => item.code === 'dashboard.pages-empty',
	);
	assert.ok(warning);
	assert.equal(warning.level, 'info');
	assert.ok(warning.message.includes('Main'));
});
