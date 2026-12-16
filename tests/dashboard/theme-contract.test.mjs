import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pluginRoot } from '../data/helpers.mjs';

function source(relative) {
	return fs.readFileSync(path.join(pluginRoot, relative), 'utf8');
}

function methodBody(text, marker) {
	const start = text.indexOf(marker);
	assert.ok(start >= 0, `${marker} not found`);
	const next = text.indexOf('\n\tprivate ', start + marker.length);
	const nextPublic = text.indexOf('\n\tasync ', start + marker.length);
	const candidates = [next, nextPublic].filter((index) => index > start);
	return text.slice(start, candidates.length ? Math.min(...candidates) : undefined);
}

const view = source('src/views/CustomDashboardView.ts');
const zoom = source('src/ui/component-zoom-modal.ts');
const styles = source('styles.css');
const pageInspector = source('src/views/components/PageInspector.ts');
const pagesInspector = source('src/views/components/PagesInspector.ts');
const themeFields = source('src/views/components/theme-fields.ts');

test('view applies resolved theme tokens to content, grid and zoom stage', () => {
	assert.match(view, /effectiveTheme/);
	assert.match(view, /themeCssVars/);
	assert.match(view, /themeClassNames/);
	assert.match(view, /THEME_CSS_VAR_NAMES/);
	const apply = methodBody(view, 'private applyTheme(');
	assert.match(apply, /this\.contentEl/);
	assert.match(apply, /grid/);
	assert.match(apply, /setProperty/);
	assert.match(apply, /removeProperty/);
	assert.match(apply, /removeClass/);
	assert.match(apply, /addClass/);

	const renderBody = methodBody(view, 'private render(): void');
	assert.match(renderBody, /this\.applyTheme\(\)/);
	const layoutBody = view.slice(
		view.indexOf('private applyPageLayout('),
		view.indexOf('private applyPageLayout(') + 1600,
	);
	assert.match(layoutBody, /this\.applyTheme\(grid\)/);
});

test('component zoom receives and mirrors the active theme on its stage', () => {
	assert.match(view, /theme:\s*this\.activeTheme\(\)/);
	assert.match(zoom, /themeClassNames\(this\.options\.theme\)/);
	assert.match(zoom, /themeCssVars\(this\.options\.theme\)/);
	assert.match(zoom, /this\.stageEl/);
});

test('styles consume theme classes while keeping card variable fallbacks', () => {
	assert.match(
		styles,
		/\.ioto-custom-dashboard-view\.has-theme-bg\s*\{[^}]*var\(--ioto-dashboard-bg\)/,
	);
	assert.match(
		styles,
		/\.ioto-dashboard-zoom__stage\.has-theme-bg\s*\{[^}]*var\(--ioto-dashboard-bg\)/,
	);
	assert.match(
		styles,
		/\.ioto-custom-dashboard-view\.has-theme-accent\s+\.ioto-dashboard-card\.is-selected/,
	);
	assert.match(
		styles,
		/\.ioto-custom-dashboard-view\.has-theme-card-bg\s+\.ioto-dashboard-card-header\s*\{[^}]*background:\s*transparent/,
	);
	assert.match(styles, /var\(--ioto-card-bg,\s*var\(--background-secondary\)\)/);
	assert.match(styles, /var\(--ioto-card-radius,\s*\d+px\)/);
});

test('page and dashboard inspectors expose shared theme editors', () => {
	assert.match(pageInspector, /INSPECTOR_SECTION_PAGE_THEME/);
	assert.match(pageInspector, /new ThemeFields\(/);
	assert.match(pageInspector, /this\.themeFields\?\.sync\(target\.theme/);
	assert.match(pagesInspector, /INSPECTOR_SECTION_DASHBOARD_THEME/);
	assert.match(pagesInspector, /new ThemeFields\(/);
	assert.match(pagesInspector, /this\.themeFields\?\.sync\(state\.target\.dashboardTheme/);
	assert.match(themeFields, /export class ThemeFields/);
	assert.match(themeFields, /isSafeColor/);
	assert.match(themeFields, /THEME_NUMBER_LIMITS/);
	const stylesSection = themeFields;
	assert.equal(stylesSection.includes('style="margin'), false);
});

test('export transient cleanup does not strip theme classes', () => {
	const exportSource = source('src/export.ts');
	const block = exportSource.slice(
		exportSource.indexOf('const TRANSIENT_CLASSES'),
		exportSource.indexOf('const TRANSIENT_CONTROLS'),
	);
	assert.equal(block.includes('has-theme'), false);
	assert.match(exportSource, /cloneNode\(true\)/);
});
