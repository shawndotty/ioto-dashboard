import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const { coerceSettingValue } = await load('../../src/dashboard/registry.ts');
const {
	STYLE_SETTINGS,
	STYLE_SETTING_KEYS,
	DISPLAY_SETTINGS,
	arrangeSettingsOf,
	cardSurfaceOf,
	cardStyleVars,
	settingsOf,
	titleHiddenInMode,
} = await load('../../src/dashboard/style-settings.ts');
const { kpiComponent } = await load('../../src/dashboard/components/kpi.ts');
const { projectProgressComponent } = await load(
	'../../src/dashboard/components/project-progress.ts',
);
const { taskListComponent } = await load(
	'../../src/dashboard/components/task-list.ts',
);
const { noteListComponent } = await load(
	'../../src/dashboard/components/note-list.ts',
);
const { tableComponent } = await load(
	'../../src/dashboard/components/table.ts',
);
const { lineChartComponent } = await load(
	'../../src/dashboard/components/line-chart.ts',
);
const { barChartComponent } = await load(
	'../../src/dashboard/components/bar-chart.ts',
);
const { pieChartComponent, donutChartComponent } = await load(
	'../../src/dashboard/components/pie-chart.ts',
);
const { scatterChartComponent } = await load(
	'../../src/dashboard/components/scatter-chart.ts',
);
const { treemapChartComponent } = await load(
	'../../src/dashboard/components/treemap-chart.ts',
);
const { markdownComponent } = await load(
	'../../src/dashboard/components/markdown.ts',
);
const { buttonComponent } = await load(
	'../../src/dashboard/components/button.ts',
);

const COMPONENTS = [
	kpiComponent,
	projectProgressComponent,
	taskListComponent,
	noteListComponent,
	tableComponent,
	lineChartComponent,
	barChartComponent,
	pieChartComponent,
	donutChartComponent,
	scatterChartComponent,
	treemapChartComponent,
	markdownComponent,
	buttonComponent,
];

function styleSetting(key) {
	const setting = STYLE_SETTINGS.find((item) => item.key === key);
	assert.ok(setting, `missing style setting ${key}`);
	return setting;
}

test('style settings are unique options keys in the style group', () => {
	const keys = STYLE_SETTINGS.map((setting) => setting.key);
	assert.equal(new Set(keys).size, keys.length);
	assert.deepEqual(keys, [...STYLE_SETTING_KEYS]);
	for (const setting of STYLE_SETTINGS) {
		assert.equal(setting.group, 'style', setting.key);
		assert.equal(setting.target, 'options', setting.key);
	}
	for (const component of COMPONENTS) {
		const componentKeys = (component.settings ?? []).map(
			(setting) => setting.key,
		);
		for (const key of STYLE_SETTING_KEYS) {
			assert.ok(
				!componentKeys.includes(key),
				`${component.type} must not declare ${key}`,
			);
		}
	}
});

test('createConfig writes only the default plain surface, never other style options', () => {
	const surfaceDefaults = new Map([
		['markdown', 'plain'],
		['button', 'plain'],
	]);
	for (const component of COMPONENTS) {
		const created = component.createConfig(component.defaultQueryId);
		assert.equal(
			created.options?.surface,
			surfaceDefaults.get(component.type),
			`${component.type} surface`,
		);
		for (const key of STYLE_SETTING_KEYS) {
			if (key === 'surface') continue;
			assert.equal(
				created.options?.[key],
				undefined,
				`${component.type} wrote ${key}`,
			);
		}
	}
});

test('coerceSettingValue accepts alignments and safe colors (hex or CSS var)', () => {
	const align = styleSetting('textAlign');
	for (const value of ['left', 'center', 'right']) {
		assert.deepEqual(coerceSettingValue(align, value, new Set()), {
			options: { textAlign: value },
		});
	}
	assert.deepEqual(coerceSettingValue(align, 'justify', new Set()), {});
	assert.deepEqual(coerceSettingValue(align, 1, new Set()), {});

	for (const key of ['textColor', 'backgroundColor', 'cardBorderColor']) {
		const setting = styleSetting(key);
		for (const value of [
			'#a1b2c3',
			'#abc',
			'#a1b2c3d4',
			'var(--text-accent)',
		]) {
			assert.deepEqual(
				coerceSettingValue(setting, value, new Set()),
				{ options: { [key]: value } },
				`${key} accepts ${value}`,
			);
		}
		for (const value of [
			'red',
			'rgb(1, 2, 3)',
			'#abcd',
			'var(--bad value)',
			'url(https://example.com)',
			undefined,
		]) {
			assert.deepEqual(
				coerceSettingValue(setting, value, new Set()),
				{},
				`${key} rejects ${String(value)}`,
			);
		}
	}
});

test('card style settings only show on card-surface non-containers', () => {
	for (const key of [
		'cardRadius',
		'cardPadding',
		'cardBorderWidth',
		'cardBorderColor',
	]) {
		const setting = styleSetting(key);
		assert.equal(setting.target, 'options', key);
		assert.equal(
			setting.when({ type: 'container', options: {} }),
			false,
			`${key} hidden for container`,
		);
		assert.equal(setting.when({ type: 'kpi', options: {} }), true, key);
		assert.equal(
			setting.when({ type: 'kpi', options: { surface: 'card' } }),
			true,
			key,
		);
		assert.equal(
			setting.when({ type: 'kpi', options: { surface: 'flat' } }),
			false,
			`${key} hidden for flat`,
		);
		assert.equal(
			setting.when({ type: 'markdown', options: { surface: 'plain' } }),
			false,
			`${key} hidden for plain`,
		);
	}
	const radius = styleSetting('cardRadius');
	assert.deepEqual(
		{ kind: radius.kind, min: radius.min, max: radius.max, fallback: radius.fallback },
		{ kind: 'number', min: 0, max: 24, fallback: 10 },
	);
	const padding = styleSetting('cardPadding');
	assert.deepEqual(
		{ kind: padding.kind, min: padding.min, max: padding.max, fallback: padding.fallback },
		{ kind: 'number', min: 0, max: 32, fallback: 12 },
	);
	const border = styleSetting('cardBorderWidth');
	assert.deepEqual(
		{ kind: border.kind, min: border.min, max: border.max, fallback: border.fallback },
		{ kind: 'number', min: 0, max: 4, fallback: 1 },
	);
});

test('card style number coercion rounds and clamps', () => {
	assert.deepEqual(
		coerceSettingValue(styleSetting('cardRadius'), '30', new Set()),
		{ options: { cardRadius: 24 } },
	);
	assert.deepEqual(
		coerceSettingValue(styleSetting('cardPadding'), '12.6', new Set()),
		{ options: { cardPadding: 13 } },
	);
	assert.deepEqual(
		coerceSettingValue(styleSetting('cardBorderWidth'), '-2', new Set()),
		{ options: { cardBorderWidth: 0 } },
	);
	assert.deepEqual(
		coerceSettingValue(styleSetting('cardRadius'), ' ', new Set()),
		{ options: { cardRadius: undefined } },
	);
});

test('cardStyleVars returns only valid values and always reports a surface', () => {
	assert.deepEqual(cardStyleVars(undefined), { surface: 'card' });
	assert.deepEqual(cardStyleVars({}), { surface: 'card' });
	assert.deepEqual(
		cardStyleVars({
			textColor: '#112233',
			backgroundColor: '#445566',
			textAlign: 'center',
			cardRadius: 14,
			cardPadding: '16',
			cardBorderWidth: 2,
			cardBorderColor: 'var(--text-accent)',
		}),
		{
			surface: 'card',
			fg: '#112233',
			bg: '#445566',
			align: 'center',
			radius: 14,
			padding: 16,
			borderWidth: 2,
			borderColor: 'var(--text-accent)',
		},
	);
	assert.deepEqual(
		cardStyleVars({
			textColor: '12px',
			backgroundColor: 'rgb(1, 2, 3)',
			textAlign: 'middle',
			cardRadius: '99',
			cardPadding: -5,
			cardBorderWidth: '3.6',
			cardBorderColor: 'red',
		}),
		{ surface: 'card', radius: 24, padding: 0, borderWidth: 4 },
	);
	assert.deepEqual(cardStyleVars({ surface: 'flat' }), { surface: 'flat' });
	assert.deepEqual(cardStyleVars({ surface: 'bogus' }), { surface: 'card' });
});

test('surface falls back to card for missing or invalid data', () => {
	assert.equal(cardSurfaceOf(undefined), 'card');
	assert.equal(cardSurfaceOf({}), 'card');
	assert.equal(cardSurfaceOf({ surface: 'bogus' }), 'card');
	for (const value of ['card', 'flat', 'plain']) {
		assert.equal(cardSurfaceOf({ surface: value }), value);
	}
});

test('surface is selectable only for markdown and button', () => {
	const surface = styleSetting('surface');
	assert.equal(surface.kind, 'select');
	assert.equal(surface.fallback, 'card');
	assert.deepEqual(
		surface.options.map((option) => option.value),
		['card', 'flat', 'plain'],
	);
	for (const component of COMPONENTS) {
		const visible = !surface.when || surface.when({ type: component.type });
		assert.equal(
			visible,
			component.type === 'markdown' || component.type === 'button',
			`${component.type} surface visibility`,
		);
	}
	assert.deepEqual(coerceSettingValue(surface, 'plain', new Set()), {
		options: { surface: 'plain' },
	});
	assert.deepEqual(coerceSettingValue(surface, 'bogus', new Set()), {});
});

test('markdown hides the background color control on a plain surface', () => {
	const background = styleSetting('backgroundColor');
	const visible = (type, surface) =>
		!background.when || background.when({ type, options: { surface } });
	assert.equal(visible('markdown', 'plain'), false);
	assert.equal(visible('markdown', undefined), true);
	assert.equal(visible('markdown', 'card'), true);
	assert.equal(visible('markdown', 'flat'), true);
	assert.equal(visible('button', 'plain'), true);
	assert.equal(visible('kpi', 'plain'), true);
});

test('settingsOf appends style settings and hides alignment where unsupported', () => {
	const alignmentHidden = new Set([
		'line-chart',
		'bar-chart',
		'pie-chart',
		'donut-chart',
		'scatter-chart',
		'treemap-chart',
		'task-list',
		'note-list',
		'table',
	]);
	for (const component of COMPONENTS) {
		const merged = settingsOf(component);
		const own = component.settings ?? [];
		assert.deepEqual(merged.slice(0, own.length), own);
		assert.deepEqual(
			merged.slice(own.length, own.length + DISPLAY_SETTINGS.length),
			DISPLAY_SETTINGS,
		);
		assert.deepEqual(
			merged.slice(own.length + DISPLAY_SETTINGS.length),
			[...STYLE_SETTINGS, ...arrangeSettingsOf(component)],
		);

		const align = merged.find((setting) => setting.key === 'textAlign');
		const visible = !align.when || align.when({ type: component.type });
		assert.equal(
			visible,
			!alignmentHidden.has(component.type),
			`${component.type} alignment visibility`,
		);
	}
});

test('titleHiddenInMode ignores a missing or false hideTitle', () => {	assert.equal(titleHiddenInMode(undefined, false, false), false);
	assert.equal(titleHiddenInMode(undefined, true, true), false);
	assert.equal(titleHiddenInMode({}, false, false), false);
	assert.equal(titleHiddenInMode({}, true, true), false);
	assert.equal(titleHiddenInMode({ hideTitle: false }, false, true), false);
	assert.equal(titleHiddenInMode({ hideTitle: false }, true, true), false);
	assert.equal(titleHiddenInMode({ hideTitle: 'true' }, false, true), false);
});

test('titleHiddenInMode hides the title in view mode for every card', () => {
	assert.equal(titleHiddenInMode({ hideTitle: true }, false, false), true);
	assert.equal(titleHiddenInMode({ hideTitle: true }, false, true), true);
});

test('titleHiddenInMode keeps the title in edit mode for plain cards', () => {
	assert.equal(titleHiddenInMode({ hideTitle: true }, true, false), false);
});

test('titleHiddenInMode hides the title in edit mode for containers', () => {
	assert.equal(titleHiddenInMode({ hideTitle: true }, true, true), true);
});

test('DISPLAY_SETTINGS exposes the three hide toggles with false fallback', () => {
	const byKey = new Map(DISPLAY_SETTINGS.map((setting) => [setting.key, setting]));
	for (const key of ['hideInView', 'hideInEdit', 'hideOnNarrow']) {
		const setting = byKey.get(key);
		assert.ok(setting, `missing display setting ${key}`);
		assert.equal(setting.kind, 'toggle', key);
		assert.equal(setting.group, 'display', key);
		assert.equal(setting.target, 'options', key);
		assert.equal(setting.fallback, false, key);
		assert.equal(setting.when, undefined, `${key} applies to every component`);
		assert.ok(setting.labelKey, `${key} labelKey`);
		assert.ok(setting.hintKey, `${key} hintKey`);
	}
	for (const component of COMPONENTS) {
		const created = component.createConfig(component.defaultQueryId);
		for (const key of ['hideInView', 'hideInEdit', 'hideOnNarrow']) {
			assert.equal(
				created.options?.[key],
				undefined,
				`${component.type} must not write ${key}`,
			);
		}
	}
});
