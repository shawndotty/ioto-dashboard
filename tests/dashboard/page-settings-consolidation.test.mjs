import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

const view = fs.readFileSync(
	path.join(pluginRoot, 'src/views/CustomDashboardView.ts'),
	'utf8',
);
const pageInspector = fs.readFileSync(
	path.join(pluginRoot, 'src/views/components/PageInspector.ts'),
	'utf8',
);

test('the standalone page layout modal is removed', () => {
	assert.equal(
		fs.existsSync(path.join(pluginRoot, 'src/ui/page-layout-modal.ts')),
		false,
	);
	assert.equal(view.includes('PageLayoutModal'), false);
	assert.equal(view.includes('page-layout-modal'), false);
	assert.equal(view.includes('openPageLayout'), false);
});

test('page tool layout button opens the page inspector layout section', () => {
	const start = view.indexOf('private renderPageTabTools');
	assert.ok(start >= 0, 'renderPageTabTools not found');
	const end = view.indexOf('\n\tprivate ', start + 10);
	const body = view.slice(start, end > start ? end : undefined);
	assert.match(body, /openPageSettings\(page,\s*["']layout["']\)/);
});

test('openPageSettings no longer branches on mobile or opens a modal', () => {
	const start = view.indexOf('private openPageSettings');
	assert.ok(start >= 0, 'openPageSettings not found');
	const end = view.indexOf('\n\tprivate ', start + 10);
	const body = view.slice(start, end > start ? end : undefined);
	assert.equal(body.includes('Platform.isMobile'), false);
	assert.match(body, /if \(!this\.editMode\) return;/);
	assert.match(body, /inspectorService\.select/);
});

test('PageInspector keeps the layout controls and setLayout dependency', () => {
	assert.match(pageInspector, /PAGE_LAYOUT_COLUMNS/);
	assert.match(pageInspector, /PAGE_LAYOUT_ROW_HEIGHT/);
	assert.match(pageInspector, /PAGE_LAYOUT_GAP/);
	assert.match(pageInspector, /deps\.setLayout/);
});

test('custom inspector view delegates the page layout dependency', () => {
	const customInspector = fs.readFileSync(
		path.join(pluginRoot, 'src/views/CustomInspectorView.ts'),
		'utf8',
	);
	assert.match(customInspector, /setLayout:/);
	assert.match(customInspector, /setTheme:/);
	assert.match(customInspector, /setDashboardTheme:/);
});
