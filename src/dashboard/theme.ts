import { isSafeColor } from "./color";
import type { DashboardTheme } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const THEME_COLOR_KEYS = [
	"accentColor",
	"backgroundColor",
	"cardBackground",
	"cardBorderColor",
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

export const THEME_NUMBER_KEYS = [
	"cardBorderWidth",
	"cardRadius",
	"cardPadding",
] as const;
export type ThemeNumberKey = (typeof THEME_NUMBER_KEYS)[number];

export const THEME_KEYS = [...THEME_COLOR_KEYS, ...THEME_NUMBER_KEYS] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];

export const THEME_NUMBER_LIMITS: Record<
	ThemeNumberKey,
	{ min: number; max: number }
> = {
	cardBorderWidth: { min: 0, max: 4 },
	cardRadius: { min: 0, max: 24 },
	cardPadding: { min: 0, max: 32 },
};

export const THEME_CSS_VARS: Record<ThemeKey, string> = {
	accentColor: "--ioto-dashboard-accent",
	backgroundColor: "--ioto-dashboard-bg",
	cardBackground: "--ioto-card-bg",
	cardBorderColor: "--ioto-card-border-color",
	cardBorderWidth: "--ioto-card-border-width",
	cardRadius: "--ioto-card-radius",
	cardPadding: "--ioto-card-padding",
};

export const THEME_CSS_VAR_NAMES = Object.values(THEME_CSS_VARS);

/** Whitelists theme keys; invalid colours/numbers are dropped. */
export function normalizeTheme(raw: unknown): DashboardTheme | undefined {
	if (!isRecord(raw)) return undefined;
	const theme: DashboardTheme = {};
	for (const key of THEME_COLOR_KEYS) {
		const value = raw[key];
		if (isSafeColor(value)) theme[key] = value;
	}
	for (const key of THEME_NUMBER_KEYS) {
		const value = raw[key];
		if (typeof value !== "number" || !Number.isFinite(value)) continue;
		const { min, max } = THEME_NUMBER_LIMITS[key];
		theme[key] = Math.min(max, Math.max(min, Math.round(value)));
	}
	return Object.keys(theme).length > 0 ? theme : undefined;
}

/** Per-key merge: page overrides win, missing keys fall back to the dashboard. */
export function effectiveTheme(
	dashboardTheme: DashboardTheme | undefined,
	pageTheme: DashboardTheme | undefined,
): DashboardTheme {
	const merged: DashboardTheme = {};
	for (const key of THEME_KEYS) {
		const value = pageTheme?.[key] ?? dashboardTheme?.[key];
		if (value !== undefined) {
			(merged as Record<string, unknown>)[key] = value;
		}
	}
	return merged;
}

export function themeCssVars(
	theme: DashboardTheme | undefined,
): Record<string, string> {
	const vars: Record<string, string> = {};
	if (!theme) return vars;
	for (const key of THEME_COLOR_KEYS) {
		const value = theme[key];
		if (isSafeColor(value)) vars[THEME_CSS_VARS[key]] = value;
	}
	for (const key of THEME_NUMBER_KEYS) {
		const value = theme[key];
		if (typeof value !== "number" || !Number.isFinite(value)) continue;
		const { min, max } = THEME_NUMBER_LIMITS[key];
		const clamped = Math.min(max, Math.max(min, Math.round(value)));
		vars[THEME_CSS_VARS[key]] = `${clamped}px`;
	}
	return vars;
}

export function hasTheme(theme: DashboardTheme | undefined): boolean {
	if (!theme) return false;
	return THEME_KEYS.some((key) => theme[key] !== undefined);
}

export function themeClassNames(
	theme: DashboardTheme | undefined,
): string[] {
	const classes: string[] = [];
	if (!theme) return classes;
	if (theme.backgroundColor !== undefined) classes.push("has-theme-bg");
	if (theme.accentColor !== undefined) classes.push("has-theme-accent");
	if (theme.cardBackground !== undefined) classes.push("has-theme-card-bg");
	return classes;
}
