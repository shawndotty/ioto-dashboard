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

function makeHub({ fail = null, folders = [], display, extraQueries = [] } = {}) {
	const state = {
		fail,
		snapshot: emptySnapshot(),
		query: query('note', folders),
		extraQueries,
		calls: [],
	};
	const allQueries = () => [state.query, ...state.extraQueries];
	const hub = new DataHub({
		index: {
			getSnapshot: async (options = {}) => {
				state.calls.push(options);
				if (state.fail) throw new Error(state.fail);
				return state.snapshot;
			},
		},
		getQueries: () => ({
			get: (id) => allQueries().find((item) => item.id === id),
			list: () => allQueries(),
		}),
		getIndexConfig: () => ({
			inputFolder: '1-输入',
			outputFolder: '2-输出',
			taskFolder: '3-任务',
			outcomeFolder: '4-成果',
			headings: {},
		}),
		getCustomFilters: () => [],
		getDisplayOptions: display ? () => display : undefined,
		now: () => 0,
		retryDelaysMs: [],
	});
	return { hub, state };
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
