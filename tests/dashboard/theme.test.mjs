import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../data/helpers.mjs';

const {
	THEME_CSS_VARS,
	THEME_KEYS,
	effectiveTheme,
	hasTheme,
	normalizeTheme,
	themeClassNames,
	themeCssVars,
} = await load('../../src/dashboard/theme.ts');

test('normalizeTheme whitelists keys and validates colors', () => {
	assert.equal(normalizeTheme(undefined), undefined);
	assert.equal(normalizeTheme(null), undefined);
	assert.equal(normalizeTheme('theme'), undefined);
	assert.deepEqual(normalizeTheme({}), undefined);
	assert.deepEqual(
		normalizeTheme({
			accentColor: '#abc',
			backgroundColor: '#a1b2c3d4',
			cardBackground: 'var(--background-primary)',
			cardBorderColor: 'red',
			unknownKey: '#ffffff',
		}),
		{
			accentColor: '#abc',
			backgroundColor: '#a1b2c3d4',
			cardBackground: 'var(--background-primary)',
		},
	);
	assert.deepEqual(
		normalizeTheme({
			accentColor: 'rgb(1, 2, 3)',
			cardBackground: 'var(--bad value)',
		}),
		undefined,
	);
});

test('normalizeTheme clamps and rounds numeric tokens', () => {
	assert.deepEqual(
		normalizeTheme({
			cardBorderWidth: 9,
			cardRadius: -3,
			cardPadding: 12.6,
		}),
		{ cardBorderWidth: 4, cardRadius: 0, cardPadding: 13 },
	);
	assert.deepEqual(
		normalizeTheme({
			cardBorderWidth: Number.NaN,
			cardRadius: Number.POSITIVE_INFINITY,
			cardPadding: '12',
		}),
		undefined,
	);
});

test('normalizeTheme returns a fresh object without mutating input', () => {
	const input = { accentColor: '#112233', cardRadius: 6 };
	const normalized = normalizeTheme(input);
	assert.notEqual(normalized, input);
	assert.deepEqual(input, { accentColor: '#112233', cardRadius: 6 });
});

test('effectiveTheme merges page over dashboard per key', () => {
	assert.deepEqual(effectiveTheme(undefined, undefined), {});
	assert.deepEqual(
		effectiveTheme(
			{
				accentColor: '#111111',
				cardRadius: 8,
				cardPadding: 12,
			},
			{ cardRadius: 2, backgroundColor: '#222222' },
		),
		{
			accentColor: '#111111',
			backgroundColor: '#222222',
			cardRadius: 2,
			cardPadding: 12,
		},
	);
});

test('themeCssVars maps keys to variables and px units', () => {
	assert.deepEqual(themeCssVars(undefined), {});
	assert.deepEqual(themeCssVars({}), {});
	assert.deepEqual(
		themeCssVars({
			accentColor: '#112233',
			backgroundColor: 'var(--bg)',
			cardBackground: '#445566',
			cardBorderColor: '#778899',
			cardBorderWidth: 2,
			cardRadius: 14,
			cardPadding: 16,
		}),
		{
			'--ioto-dashboard-accent': '#112233',
			'--ioto-dashboard-bg': 'var(--bg)',
			'--ioto-card-bg': '#445566',
			'--ioto-card-border-color': '#778899',
			'--ioto-card-border-width': '2px',
			'--ioto-card-radius': '14px',
			'--ioto-card-padding': '16px',
		},
	);
	assert.deepEqual(
		themeCssVars({
			accentColor: 'not-a-color',
			cardRadius: 99,
			cardPadding: -4,
			cardBorderWidth: Number.NaN,
		}),
		{
			'--ioto-card-radius': '24px',
			'--ioto-card-padding': '0px',
		},
	);
});

test('THEME_KEYS and CSS variables stay aligned', () => {
	assert.equal(new Set(THEME_KEYS).size, THEME_KEYS.length);
	for (const key of THEME_KEYS) {
		assert.match(THEME_CSS_VARS[key], /^--ioto-/);
	}
});

test('hasTheme and themeClassNames reflect configured tokens', () => {
	assert.equal(hasTheme(undefined), false);
	assert.equal(hasTheme({}), false);
	assert.equal(hasTheme({ accentColor: '#112233' }), true);
	assert.deepEqual(themeClassNames(undefined), []);
	assert.deepEqual(
		themeClassNames({
			accentColor: '#112233',
			backgroundColor: '#222222',
			cardBackground: '#333333',
			cardRadius: 4,
		}),
		['has-theme-bg', 'has-theme-accent', 'has-theme-card-bg'],
	);
	assert.deepEqual(themeClassNames({ cardRadius: 4 }), []);
});
