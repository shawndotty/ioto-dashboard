import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(
	new URL('../../styles.css', import.meta.url),
	'utf8',
);

const normalized = css.replace(/\s+/g, ' ');

test('narrow view collapses the top-level grid to a single column', () => {
	assert.ok(
		normalized.includes(
			'.ioto-custom-dashboard-view.is-narrow .ioto-dashboard-grid:not(.is-nested) { grid-template-columns: minmax(0, 1fr); }',
		),
		'top-level grid should use one flexible column in narrow view',
	);
	assert.ok(
		normalized.includes(
			'.ioto-custom-dashboard-view.is-narrow .ioto-dashboard-grid:not(.is-nested) > .ioto-dashboard-card { grid-column: span 1 !important; }',
		),
		'top-level cards should span exactly one narrow column',
	);
});

test('narrow nested grids and card row spans stay intact', () => {
	assert.ok(
		normalized.includes(
			'.ioto-custom-dashboard-view.is-narrow .ioto-dashboard-grid.is-nested { grid-template-columns: minmax(0, 1fr); }',
		),
		'nested grids keep their narrow rule',
	);
	assert.ok(
		normalized.includes(
			'.ioto-custom-dashboard-view.is-narrow .ioto-dashboard-grid.is-nested > .ioto-dashboard-card { grid-column: span 1 !important; }',
		),
		'nested cards keep their narrow span rule',
	);
});
