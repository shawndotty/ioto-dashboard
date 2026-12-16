import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

const view = source('src/views/CustomDashboardView.ts');
const styles = source('styles.css');
const styleSettings = source('src/dashboard/style-settings.ts');

test('narrow hide rules are CSS-only in the narrow view', () => {
	assert.match(
		styles,
		/\.ioto-custom-dashboard-view\.is-narrow\s+\.ioto-dashboard-card\.is-hide-narrow\s*\{\s*display:\s*none;?\s*\}/,
	);
});

test('syncCards filters view-hidden components and edit placeholders', () => {
	const start = view.indexOf('private syncCards(');
	const end = view.indexOf('private cardSignature(', start);
	const body = view.slice(start, end);
	assert.match(body, /isHiddenInMode/);
	assert.match(body, /const visible\s*=\s*components\.filter/);
	assert.match(body, /for \(const config of visible\)/);
	assert.match(body, /wanted\s*=\s*new Set/);

	const createBody = view.slice(
		view.indexOf('private createCard('),
		view.indexOf('private renderHiddenInEditPlaceholder('),
	);
	assert.match(createBody, /this\.editMode\s*&&\s*isHiddenInMode\(config,\s*true\)/);
	assert.match(createBody, /renderHiddenInEditPlaceholder/);
	assert.match(view, /toggleClass\("is-hide-narrow",\s*isHiddenOnNarrow\(config\)\)/);
});

test('hidden placeholder stays selectable but skips content rendering', () => {
	const start = view.indexOf('private renderHiddenInEditPlaceholder(');
	const end = view.indexOf('private cardOwnerOf(', start);
	const body = view.slice(start, end);
	assert.match(body, /is-hidden-in-edit-placeholder/);
	assert.match(body, /HIDDEN_IN_EDIT_PLACEHOLDER/);
	assert.match(body, /this\.selectComponent\(config\.id\)/);
	assert.equal(body.includes('this.hub'), false);
});

test('request publishing passes edit mode to the planner', () => {
	const start = view.indexOf('private publishRequests(');
	const end = view.indexOf('private metricKeyOf(', start);
	const body = view.slice(start, end);
	assert.match(body, /collectPageRequests\(/);
	assert.match(body, /\{\s*editMode:\s*this\.editMode\s*\}/);
});

test('zoom items skip hidden and narrow-hidden components', () => {
	const start = view.indexOf('private zoomableItems(');
	const end = view.indexOf('\n\tprivate ', start + 10);
	const body = view.slice(start, end > start ? end : undefined);
	assert.match(body, /isHiddenInMode\(config,\s*this\.editMode\)/);
	assert.match(body, /this\.isNarrow\s*&&\s*isHiddenOnNarrow\(config\)/);
});

test('all card rendering paths share syncCards (including containers)', () => {
	const start = view.indexOf('private renderContainerBody(');
	const end = view.indexOf('\n\tprivate ', start + 10);
	const body = view.slice(start, end > start ? end : undefined);
	assert.match(body, /this\.syncCards\(/);
});

test('display settings declare the three hide toggles without createConfig defaults', () => {
	for (const key of ['hideInView', 'hideInEdit', 'hideOnNarrow']) {
		assert.ok(styleSettings.includes(`key: "${key}"`), `${key} declared`);
	}
	assert.match(view, /isComponentOmittedFromDom\(page\.components,\s*id,\s*this\.editMode\)/);
});
