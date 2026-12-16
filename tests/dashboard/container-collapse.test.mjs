import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { load } from '../data/helpers.mjs';

const read = (relative) =>
	readFileSync(new URL(relative, import.meta.url), 'utf8');

const css = read('../../styles.css').replace(/\s+/g, ' ');
const view = read('../../src/views/CustomDashboardView.ts');
const exportSource = read('../../src/export.ts');
const { containerComponent } = await load(
	'../../src/dashboard/components/container.ts',
);

test('collapsed container styles hide the body and keep a single grid row', () => {
	assert.ok(
		css.includes(
			'.ioto-custom-dashboard-view .ioto-dashboard-card.is-container.is-collapsed > .ioto-dashboard-card-body { display: none; }',
		),
	);
	assert.ok(
		css.includes(
			'.ioto-custom-dashboard-view .ioto-dashboard-card.is-container.is-collapsed { grid-row: span 1 !important; }',
		),
	);
});

test('collapse state is session-only and excluded from zoom scope', () => {
	assert.ok(view.includes('private readonly collapsedContainers = new Set<string>();'));
	assert.ok(view.includes('scope !== this.zoomScope'));
	assert.ok(view.includes('this.collapsedContainers.delete(componentId)'));
});

test('export strips transient collapse class and control from clones', () => {
	const transient = exportSource.match(
		/const TRANSIENT_CLASSES = \[([\s\S]*?)\];/,
	);
	assert.ok(transient, 'TRANSIENT_CLASSES should exist');
	assert.match(transient[1], /"is-collapsed"/);
	assert.match(exportSource, /\.ioto-card-collapse/);
});

test('container component does not add a persisted collapse option', () => {
	const created = containerComponent.createConfig('');
	for (const key of Object.keys(created.options ?? {})) {
		assert.ok(!/collapse/i.test(key), `unexpected persisted option ${key}`);
	}
	assert.ok(
		!containerComponent.settings.some((setting) => /collapse/i.test(setting.key)),
	);
	assert.equal(
		containerComponent.settings.some((setting) => setting.key === 'hideTitle'),
		false,
	);
});
