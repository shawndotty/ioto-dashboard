import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { findEquivalentQuery, queryFingerprint } = await load(
	'../../src/dashboard/query-equivalence.ts',
);

function query(overrides = {}) {
	return {
		id: 'user:1',
		name: 'My query',
		target: 'note',
		scope: {
			folders: ['1-输入', '2-输出'],
			includeSubfolders: true,
			ioTypes: ['Input', 'Output'],
			sections: ['input', 'review'],
			extensions: ['md', 'pdf'],
		},
		filters: {
			name: '  alpha  ',
			project: 'proj',
			subject: 'subj',
			dateType: 'created',
			dateStart: '2026-01-01',
			dateEnd: '2026-12-31',
			datePreset: 'custom',
			status: 'incomplete',
			fileStatus: 'open',
			taskType: ['task', 'review'],
			noteType: ['input', 'output'],
			custom: { status: 'done', owner: { name: ' john ' } },
		},
		...overrides,
	};
}

test('queryFingerprint is stable across reordering and ignores id/name', () => {
	const a = query();
	const b = query({
		id: 'user:999',
		name: 'Renamed copy',
		scope: {
			folders: ['2-输出', '1-输入'],
			includeSubfolders: true,
			ioTypes: ['Output', 'Input'],
			sections: ['review', 'input'],
			extensions: ['pdf', 'md'],
		},
		filters: {
			...query().filters,
			name: 'alpha',
			taskType: ['review', 'task'],
			noteType: ['output', 'input'],
			custom: { owner: { name: 'john' }, status: 'done' },
		},
	});
	assert.equal(queryFingerprint(a), queryFingerprint(b));
});

test('queryFingerprint treats missing optional fields as empty/default', () => {
	const a = query({ scope: { folders: [], includeSubfolders: true } });
	const b = query({
		scope: {
			folders: [],
			includeSubfolders: true,
			ioTypes: [],
			sections: [],
			extensions: [],
		},
	});
	assert.equal(queryFingerprint(a), queryFingerprint(b));
});

test('queryFingerprint changes when scope or filter changes', () => {
	const base = query();
	assert.notEqual(
		queryFingerprint(base),
		queryFingerprint(
			query({ scope: { ...base.scope, includeSubfolders: false } }),
		),
	);
	assert.notEqual(
		queryFingerprint(base),
		queryFingerprint(
			query({ scope: { ...base.scope, folders: ['1-输入'] } }),
		),
	);
	assert.notEqual(
		queryFingerprint(base),
		queryFingerprint(
			query({
				filters: { ...base.filters, status: 'completed' },
			}),
		),
	);
	assert.notEqual(
		queryFingerprint(base),
		queryFingerprint(
			query({ filters: { ...base.filters, custom: { status: 'open' } } }),
		),
	);
});

test('findEquivalentQuery matches by fingerprint first, then by name', () => {
	const incoming = query({ id: 'user:new', name: 'Fresh name' });
	const sameFingerprint = query({
		id: 'user:old',
		name: 'Old name',
	});
	assert.equal(
		findEquivalentQuery(incoming, [sameFingerprint]).id,
		'user:old',
	);

	const sameName = query({
		id: 'user:named',
		name: '  FRESH NAME ',
		filters: { ...query().filters, project: 'other' },
	});
	assert.equal(findEquivalentQuery(incoming, [sameName]).id, 'user:named');

	const different = query({
		id: 'user:diff',
		name: 'Other',
		filters: { ...query().filters, project: 'other' },
	});
	assert.equal(findEquivalentQuery(incoming, [different]), undefined);
});
