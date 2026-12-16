import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { restoreConfirmDetails } = await load(
	'../../src/dashboard/transfer-details.ts',
);
const { buildBackupBundle, parseBundle } = await load(
	'../../src/dashboard/bundle.ts',
);

const ROOTS = {
	inputFolder: '1-输入',
	outputFolder: '2-输出',
	taskFolder: '3-任务',
	outcomeFolder: '4-成果',
};

function plan(overrides = {}) {
	return {
		dashboards: [{ id: 'dashboard:1' }],
		queries: [{ id: 'user:1' }, { id: 'user:2' }],
		customFilters: [{ name: 'status' }],
		...overrides,
	};
}

test('restoreConfirmDetails shows current and backup counts plus scope', () => {
	const groups = restoreConfirmDetails(plan(), {
		dashboards: 2,
		queries: 15,
		customFilters: 4,
	});
	assert.equal(groups.length, 2);
	assert.equal(groups[0].items.length, 3);
	assert.ok(groups[0].items[0].text.includes('2'));
	assert.ok(groups[0].items[0].text.includes('1'));
	assert.ok(groups[0].items[1].text.includes('15'));
	assert.ok(groups[0].items[1].text.includes('2'));
	assert.ok(groups[0].items[2].text.includes('4'));
	assert.ok(groups[0].items[2].text.includes('1'));
	const scope = groups[1].items.map((item) => item.text).join('\n');
	assert.match(scope, /Included/i);
	assert.match(scope, /Not included/i);
});

test('restoreConfirmDetails still shows zero counts for an empty backup', () => {
	const groups = restoreConfirmDetails(
		{ dashboards: [], queries: [], customFilters: [] },
		{ dashboards: 3, queries: 5, customFilters: 1 },
	);
	for (const item of groups[0].items) {
		assert.match(item.text, /→ 0 after restore$/);
	}
});

test('backup payload keeps its field set and excludes plugin settings', () => {
	const exported = buildBackupBundle({
		store: {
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
		},
		settings: {
			roots: { ...ROOTS },
			customFilters: [{ name: 'status', type: 'text', target: 'all' }],
			savedQueries: [],
		},
		pluginVersion: '2.9.0',
		now: 1,
	});
	const parsed = parseBundle(exported.json);
	assert.equal(parsed.ok, true);
	assert.deepEqual(
		Object.keys(parsed.envelope.payload).sort(),
		['customFilters', 'dashboards', 'queries'],
	);
	assert.equal(parsed.envelope.kind, 'ioto-dashboard-backup');
	assert.equal(parsed.envelope.formatVersion, 1);
});
