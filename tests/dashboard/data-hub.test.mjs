import assert from 'node:assert/strict';
import test from 'node:test';
import '../stubs/obsidian.mjs';
import { load } from '../data/helpers.mjs';

const { DataHub } = await load('../../src/dashboard/data-hub.ts');
const { datasetKey } = await load('../../src/dashboard/dataset/types.ts');
const { createDefaultFilterState } = await load(
	'../../src/data/saved-query-adapter.ts',
);

function query(target = 'note', folders = []) {
	return {
		id: 'q1',
		name: 'Q',
		target,
		scope: { folders, includeSubfolders: true },
		filters: createDefaultFilterState(),
	};
}

function emptySnapshot(marker = 'snapshot') {
	return { notes: [], tasks: [], projects: [], marker };
}

function makeHub({
	fail = null,
	folders = [],
	display,
	extraQueries = [],
	cacheLimits,
	now = 0,
	config = {},
} = {}) {
	const state = {
		fail,
		snapshot: emptySnapshot(),
		query: query('note', folders),
		extraQueries,
		calls: [],
		revision: 0,
		customFilters: [],
		now,
		display,
		config: {
			inputFolder: '1-输入',
			outputFolder: '2-输出',
			taskFolder: '3-任务',
			outcomeFolder: '4-成果',
			headings: {},
			...config,
		},
	};
	const allQueries = () => [state.query, ...state.extraQueries];
	const hub = new DataHub({
		index: {
			getSnapshot: async (options = {}) => {
				state.calls.push(options);
				if (state.fail) throw new Error(state.fail);
				return state.snapshot;
			},
			getRevision: () => state.revision,
		},
		getQueries: () => ({
			get: (id) => allQueries().find((item) => item.id === id),
			list: () => allQueries(),
		}),
		getIndexConfig: () => state.config,
		getCustomFilters: () => state.customFilters,
		getDisplayOptions: () => state.display,
		now: () => state.now,
		retryDelaysMs: [],
		cacheLimits,
	});
	return { hub, state };
}

function delay(ms = 10) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitIdle(hub) {
	return new Promise((resolve) => {
		const unsubscribe = hub.subscribe(() => {
			if (hub.isLoading()) return;
			unsubscribe();
			resolve();
		});
	});
}

const NOTE_COUNT = { object: 'note', measure: 'count', queryId: 'q1' };

test('failed refresh always leaves loading and records the error', async () => {
	const { hub } = makeHub({ fail: 'boom' });
	await hub.refresh();

	assert.equal(hub.isLoading(), false);
	assert.equal(hub.getLastError(), 'boom');
});

test('refreshNow clears failure records and recovers', async () => {
	const { hub, state } = makeHub({ fail: 'boom' });
	const key = datasetKey(NOTE_COUNT);

	let idle = waitIdle(hub);
	hub.setDatasetRequests([NOTE_COUNT]);
	await idle;
	assert.equal(hub.isLoading(), false);
	assert.ok(hub.getLastError());
	assert.ok(hub.getDatasetError(key));

	state.fail = null;
	idle = waitIdle(hub);
	hub.refreshNow();
	await idle;

	assert.equal(hub.getLastError(), null);
	assert.equal(hub.getDatasetError(key), undefined);
	assert.ok(hub.getDataset(key));
});

test('getDisplayOptions reaches the adapter and swaps the note label', async () => {
	const { hub, state } = makeHub({
		display: { useFirstAliasAsNoteName: true },
	});
	state.snapshot = {
		notes: [
			{
				path: '1-输入/a.md',
				basename: 'a',
				folder: '1-输入',
				ioType: 'Input',
				ctime: 1,
				mtime: 2,
				size: 10,
				fileTaskCount: 0,
				fileCompletedCount: 0,
				sectionTaskCount: 0,
				sectionCompletedCount: 0,
				frontmatter: { aliases: ['别名A'] },
			},
		],
		tasks: [],
		projects: [],
	};

	const idle = waitIdle(hub);
	hub.setDatasetRequests([NOTE_COUNT]);
	await idle;

	const dataset = hub.getDataset(datasetKey(NOTE_COUNT));
	assert.equal(dataset.rows[0].cells.note.text, '别名A');
	assert.equal(dataset.rows[0].cells.note.path, '1-输入/a.md');
});

test('switching the query key publishes a dataset for the new key', async () => {
	const { hub } = makeHub();
	const first = { ...NOTE_COUNT };
	const second = { ...NOTE_COUNT, limit: 5 };

	let idle = waitIdle(hub);
	hub.setDatasetRequests([first]);
	await idle;
	assert.ok(hub.getDataset(datasetKey(first)));

	idle = waitIdle(hub);
	hub.setDatasetRequests([second]);
	await idle;
	assert.ok(hub.getDataset(datasetKey(second)));
	assert.equal(hub.getDataset(datasetKey(first)), undefined);
});

test('a stale refresh does not overwrite a newer result', async () => {
	let call = 0;
	const hub = new DataHub({
		index: {
			getSnapshot: () => {
				call += 1;
				if (call === 1) {
					return new Promise((resolve) => {
						setTimeout(() => resolve(emptySnapshot('slow')), 50);
					});
				}
				return Promise.resolve(emptySnapshot('fast'));
			},
		},
		getQueries: () => ({ get: () => undefined, list: () => [] }),
		getIndexConfig: () => ({
			inputFolder: '',
			outputFolder: '',
			taskFolder: '',
			outcomeFolder: '',
			headings: {},
		}),
		getCustomFilters: () => [],
		now: () => 0,
		retryDelaysMs: [],
	});

	const stale = hub.refresh();
	const fresh = hub.refresh();
	await Promise.all([stale, fresh]);

	assert.equal(hub.getSnapshot()?.marker, 'fast');
	assert.equal(hub.isLoading(), false);
});

test('one failing adapter only fails its own key', async () => {
	const { hub } = makeHub();
	const good = { ...NOTE_COUNT };
	const bad = { object: 'bogus', measure: 'count', queryId: 'q1' };

	const idle = waitIdle(hub);
	hub.setDatasetRequests([good, bad]);
	await idle;

	assert.ok(hub.getDataset(datasetKey(good)));
	assert.equal(hub.getDataset(datasetKey(bad)), undefined);
	assert.ok(hub.getDatasetError(datasetKey(bad)));
	assert.equal(hub.getLastError(), null);
});

test('refresh passes the queries extra roots to the snapshot', async () => {
	const { hub, state } = makeHub({ folders: ['5-人物'] });
	hub.setDatasetRequests([NOTE_COUNT]);
	await hub.refresh();
	hub.destroy();

	assert.deepEqual(state.calls[0], {
		withTree: false,
		extraRoots: ['5-人物'],
	});
	// The daily metrics read the base snapshot: no extra roots, same cache.
	assert.deepEqual(state.calls[1], { withTree: false });
	assert.equal(state.calls.length, 2);
});

test('refresh ignores extra roots from queries no visible request references', async () => {
	const { hub, state } = makeHub({
		folders: [],
		extraQueries: [
			{
				...query('note', ['5-人物']),
				id: 'q2',
				name: 'Unused',
			},
		],
	});
	hub.setRequests([{ kind: 'note-count', queryId: 'q1' }]);
	await hub.refresh();
	hub.destroy();

	assert.deepEqual(state.calls, [{ withTree: false, extraRoots: [] }]);
});

test('refresh without extra roots takes a single base snapshot', async () => {
	const { hub, state } = makeHub();
	hub.setRequests([{ kind: 'note-count', queryId: 'q1' }]);
	await hub.refresh();
	hub.destroy();

	assert.deepEqual(state.calls, [{ withTree: false, extraRoots: [] }]);
});

test('withTree follows only the visible dataset requests', async () => {
	const { hub, state } = makeHub();
	const fileCount = { object: 'file', measure: 'count', queryId: 'q1' };
	hub.setDatasetRequests([NOTE_COUNT]);
	await hub.refresh();
	assert.equal(state.calls[0].withTree, false);
	hub.destroy();

	const second = makeHub();
	second.hub.setDatasetRequests([fileCount]);
	await second.hub.refresh();
	assert.equal(second.state.calls[0].withTree, true);
	second.hub.destroy();

	const third = makeHub({
		extraQueries: [{ ...query('file', []), id: 'q2', name: 'Other page' }],
	});
	third.hub.setDatasetRequests([NOTE_COUNT]);
	await third.hub.refresh();
	assert.equal(third.state.calls[0].withTree, false);
	third.hub.destroy();
});

test('switching back to a visited page hydrates from cache without a snapshot', async () => {
	const { hub, state } = makeHub();
	const a = { ...NOTE_COUNT };
	const b = { ...NOTE_COUNT, limit: 5 };
	const keyA = datasetKey(a);
	const keyB = datasetKey(b);

	hub.setDatasetRequests([a]);
	await delay();
	const first = hub.getDataset(keyA);
	assert.ok(first);
	assert.equal(state.calls.length, 1);

	hub.setDatasetRequests([b]);
	await delay();
	assert.ok(hub.getDataset(keyB));
	assert.equal(hub.getDataset(keyA), undefined);
	const callsAfterB = state.calls.length;

	hub.setDatasetRequests([a]);
	assert.strictEqual(hub.getDataset(keyA), first);
	assert.equal(hub.isLoading(), false);
	await delay();
	assert.strictEqual(hub.getDataset(keyA), first);
	assert.equal(state.calls.length, callsAfterB);
	assert.equal(hub.isLoading(), false);
	hub.destroy();
});

test('epoch changes invalidate the cache and update results', async () => {
	const { hub, state } = makeHub();
	const request = { ...NOTE_COUNT };
	const key = datasetKey(request);
	hub.setDatasetRequests([request]);
	await delay();
	let first = hub.getDataset(key);
	assert.ok(first);
	let calls = state.calls.length;

	const expectRefresh = async () => {
		await hub.refresh();
		assert.equal(state.calls.length, calls + 1);
		calls = state.calls.length;
		const next = hub.getDataset(key);
		assert.ok(next);
		assert.notStrictEqual(next, first);
		first = next;
	};

	state.revision += 1;
	await expectRefresh();

	state.query = { ...state.query, scope: { ...state.query.scope, folders: ['2-输出'] } };
	await expectRefresh();

	state.customFilters = [
		{ id: 'f1', name: 'F', type: 'text', target: 'all', property: 'x' },
	];
	await expectRefresh();

	state.display = { useFirstAliasAsNoteName: true };
	await expectRefresh();

	state.config = { ...state.config, inputFolder: '5-输入' };
	await expectRefresh();

	state.now = 24 * 60 * 60 * 1000;
	await expectRefresh();
	hub.destroy();
});

test('visible page changes keep extra roots scoped and cache the return', async () => {
	const { hub, state } = makeHub({
		folders: ['5-人物'],
		extraQueries: [{ ...query('note', []), id: 'q2', name: 'Base' }],
	});
	const a = { ...NOTE_COUNT, queryId: 'q1' };
	const b = { ...NOTE_COUNT, queryId: 'q2' };
	const keyA = datasetKey(a);
	const keyB = datasetKey(b);

	hub.setDatasetRequests([a]);
	await delay();
	assert.deepEqual(state.calls[0], {
		withTree: false,
		extraRoots: ['5-人物'],
	});
	assert.deepEqual(state.calls[1], { withTree: false });
	const datasetA = hub.getDataset(keyA);
	assert.ok(datasetA);

	const callsAfterA = state.calls.length;
	hub.setDatasetRequests([b]);
	await delay();
	const callsForB = state.calls.slice(callsAfterA);
	assert.equal(callsForB.length, 1);
	assert.deepEqual(callsForB[0], { withTree: false, extraRoots: [] });
	assert.ok(hub.getDataset(keyB));

	const callsBeforeReturn = state.calls.length;
	hub.setDatasetRequests([a]);
	await delay();
	assert.equal(state.calls.length, callsBeforeReturn);
	assert.strictEqual(hub.getDataset(keyA), datasetA);
	assert.equal(hub.isLoading(), false);
	hub.destroy();
});

test('cache limits evict old entries and force re-evaluation', async () => {
	const metrics = makeHub({ cacheLimits: { metrics: 1 } });
	const m1 = { kind: 'note-count', queryId: 'q1' };
	const m2 = { kind: 'task-count', queryId: 'q1' };

	metrics.hub.setRequests([m1]);
	await delay();
	const firstMetric = metrics.hub.getResults().get([...metrics.hub.getResults().keys()][0]);
	assert.ok(firstMetric);
	assert.equal(metrics.hub.getResults().size, 1);

	metrics.hub.setRequests([m2]);
	await delay();
	assert.equal(metrics.hub.getResults().size, 1);
	assert.notStrictEqual(
		metrics.hub.getResults().get([...metrics.hub.getResults().keys()][0]),
		firstMetric,
	);

	metrics.hub.setRequests([m1]);
	await delay();
	const againMetric = metrics.hub.getResults().get([...metrics.hub.getResults().keys()][0]);
	assert.ok(againMetric);
	assert.notStrictEqual(againMetric, firstMetric);
	metrics.hub.destroy();

	const datasets = makeHub({ cacheLimits: { datasets: 1 } });
	const a = { ...NOTE_COUNT };
	const b = { ...NOTE_COUNT, limit: 5 };
	const keyA = datasetKey(a);
	const keyB = datasetKey(b);

	datasets.hub.setDatasetRequests([a]);
	await delay();
	const firstDataset = datasets.hub.getDataset(keyA);
	assert.ok(firstDataset);

	datasets.hub.setDatasetRequests([b]);
	await delay();
	assert.ok(datasets.hub.getDataset(keyB));

	datasets.hub.setDatasetRequests([a]);
	await delay();
	const againDataset = datasets.hub.getDataset(keyA);
	assert.ok(againDataset);
	assert.notStrictEqual(againDataset, firstDataset);
	datasets.hub.destroy();
});

test('refreshNow retries only failed keys and reuses cached successes', async () => {
	const { hub, state } = makeHub();
	const good = { ...NOTE_COUNT };
	const bad = { object: 'bogus', measure: 'count', queryId: 'q1' };
	const goodKey = datasetKey(good);
	const badKey = datasetKey(bad);

	hub.setDatasetRequests([good, bad]);
	await delay();
	const goodDataset = hub.getDataset(goodKey);
	assert.ok(goodDataset);
	assert.ok(hub.getDatasetError(badKey));
	assert.equal(hub.getLastError(), null);
	const callsBefore = state.calls.length;

	const idle = waitIdle(hub);
	hub.refreshNow();
	await idle;

	assert.equal(hub.getLastError(), null);
	assert.strictEqual(hub.getDataset(goodKey), goodDataset);
	assert.ok(hub.getDatasetError(badKey));
	assert.equal(state.calls.length, callsBefore);
	hub.destroy();
});
