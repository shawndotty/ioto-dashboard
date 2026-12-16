import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { captureComponentConfig, sanitizePastedConfig } = await load(
	'../../src/dashboard/component-clipboard.ts',
);
const { kpiComponent } = await load('../../src/dashboard/components/kpi.ts');
const { buttonComponent } = await load(
	'../../src/dashboard/components/button.ts',
);
const { containerComponent } = await load(
	'../../src/dashboard/components/container.ts',
);

const registry = {
	get(type) {
		if (type === 'kpi') return kpiComponent;
		if (type === 'button') return buttonComponent;
		if (type === 'container') return containerComponent;
		return undefined;
	},
};

test('captureComponentConfig copies reusable fields without id or children', () => {
	const source = {
		id: 'component:1',
		type: 'kpi',
		queryId: 'builtin:tasks-all',
		basis: 'file',
		limit: 20,
		title: 'Tasks',
		view: 'number',
		measure: 'count',
		w: 4,
		h: 2,
		x: 1,
		y: 2,
		options: { textColor: '#112233', hideTitle: false },
		children: [{ id: 'child', type: 'kpi', queryId: 'q' }],
	};
	const payload = captureComponentConfig(source, registry);
	assert.deepEqual(payload, {
		type: 'kpi',
		queryId: 'builtin:tasks-all',
		basis: 'file',
		limit: 20,
		title: 'Tasks',
		view: 'number',
		measure: 'count',
		w: 4,
		h: 2,
		options: { textColor: '#112233', hideTitle: false },
	});
	source.options.textColor = '#ffffff';
	assert.equal(payload.options.textColor, '#112233');
});

test('captureComponentConfig rejects containers and unknown types', () => {
	assert.equal(
		captureComponentConfig(
			{ id: 'c', type: 'container', queryId: '', options: { columns: 12 } },
			registry,
		),
		null,
	);
	assert.equal(
		captureComponentConfig(
			{ id: 'x', type: 'unknown-widget', queryId: '' },
			registry,
		),
		null,
	);
});

test('sanitizePastedConfig assigns a new id and keeps the copied options', () => {
	const payload = captureComponentConfig(
		{
			id: 'component:old',
			type: 'kpi',
			queryId: 'q:existing',
			basis: 'section',
			limit: 5,
			title: 'Copied',
			view: 'number',
			measure: 'count',
			w: 3,
			h: 2,
			options: { cardRadius: 12 },
		},
		registry,
	);
	const result = sanitizePastedConfig(payload, {
		newId: 'component:new',
		queries: [{ id: 'q:existing' }],
		definition: kpiComponent,
	});
	assert.equal(result.missingQuery, false);
	assert.deepEqual(result.config, {
		id: 'component:new',
		type: 'kpi',
		queryId: 'q:existing',
		basis: 'section',
		limit: 5,
		title: 'Copied',
		view: 'number',
		measure: 'count',
		w: 3,
		h: 2,
		options: { cardRadius: 12 },
	});
	assert.equal('children' in result.config, false);
});

test('sanitizePastedConfig falls back to the default query when missing', () => {
	const result = sanitizePastedConfig(
		{
			type: 'kpi',
			queryId: 'q:missing',
			options: {},
			children: [{ id: 'child' }],
		},
		{
			newId: 'component:new',
			queries: [{ id: 'q:other' }],
			definition: kpiComponent,
		},
	);
	assert.equal(result.missingQuery, true);
	assert.equal(result.config.queryId, kpiComponent.defaultQueryId);
	assert.equal(result.config.id, 'component:new');
	assert.equal('children' in result.config, false);
});

test('sanitizePastedConfig keeps queryless components without a query notice', () => {
	const result = sanitizePastedConfig(
		{
			type: 'button',
			queryId: '',
			options: { label: 'Run', actionType: 'command' },
			w: 2,
			h: 1,
		},
		{ newId: 'component:btn', queries: [], definition: buttonComponent },
	);
	assert.equal(result.missingQuery, false);
	assert.equal(result.config.queryId, '');
	assert.deepEqual(result.config.options, {
		label: 'Run',
		actionType: 'command',
	});
});

test('sanitizePastedConfig rejects containers and unknown definitions', () => {
	assert.equal(
		sanitizePastedConfig(
			{ type: 'container', queryId: '' },
			{
				newId: 'component:new',
				queries: [],
				definition: containerComponent,
			},
		),
		null,
	);
	assert.equal(
		sanitizePastedConfig(
			{ type: 'kpi', queryId: '' },
			{ newId: 'component:new', queries: [], definition: undefined },
		),
		null,
	);
});
