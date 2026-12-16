import type { FolderSettingKey } from "./settings-seed";

export const PAGE_SIZE_MIN = 20;
export const PAGE_SIZE_MAX = 300;

export interface PageSizeDraftResult {
	value: number;
	/** `value` differs from the current persisted value. */
	changed: boolean;
	invalid: boolean;
	clamped: boolean;
}

export function parsePageSizeDraft(
	value: string,
	fallback: number,
): PageSizeDraftResult {
	const trimmed = value.trim();
	if (!trimmed) {
		return { value: fallback, changed: false, invalid: true, clamped: false };
	}
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) {
		return { value: fallback, changed: false, invalid: true, clamped: false };
	}
	const clampedValue = Math.min(
		PAGE_SIZE_MAX,
		Math.max(PAGE_SIZE_MIN, Math.trunc(parsed)),
	);
	return {
		value: clampedValue,
		changed: clampedValue !== fallback,
		invalid: false,
		clamped: clampedValue !== parsed,
	};
}

export function normalizeFilterName(value: string): string {
	return value.trim();
}

export type FilterNameValidation = "ok" | "empty" | "duplicate";

export function validateFilterName(
	name: string,
	existing: readonly { name: string }[],
	ignoreIndex?: number,
): FilterNameValidation {
	const normalized = normalizeFilterName(name).toLocaleLowerCase();
	if (!normalized) return "empty";
	for (let index = 0; index < existing.length; index += 1) {
		if (index === ignoreIndex) continue;
		const other = existing[index];
		if (!other) continue;
		if (normalizeFilterName(other.name).toLocaleLowerCase() === normalized) {
			return "duplicate";
		}
	}
	return "ok";
}

export type FolderRoots = Record<FolderSettingKey, string>;

export interface FolderOverlapWarning {
	key: FolderSettingKey;
	otherKey: FolderSettingKey;
	kind: "same" | "contains" | "contained";
}

const FOLDER_KEYS: readonly FolderSettingKey[] = [
	"inputFolder",
	"outputFolder",
	"taskFolder",
	"outcomeFolder",
];

function normalizeRootPath(value: unknown): string {
	if (typeof value !== "string") return "";
	return value
		.trim()
		.replace(/\\/g, "/")
		.replace(/\/+/g, "/")
		.replace(/^\/+|\/+$/g, "");
}

/**
 * Pairwise overlap check for the four root folders. Paths are compared by
 * whole segments so `1-输入` never matches `1-输入2`.
 */
export function folderOverlapWarnings(
	roots: Partial<FolderRoots>,
): FolderOverlapWarning[] {
	const entries: { key: FolderSettingKey; path: string }[] = [];
	for (const key of FOLDER_KEYS) {
		const path = normalizeRootPath(roots[key]);
		if (path) entries.push({ key, path });
	}
	const warnings: FolderOverlapWarning[] = [];
	for (let i = 0; i < entries.length; i += 1) {
		const a = entries[i];
		if (!a) continue;
		for (let j = i + 1; j < entries.length; j += 1) {
			const b = entries[j];
			if (!b) continue;
			if (a.path === b.path) {
				warnings.push({ key: a.key, otherKey: b.key, kind: "same" });
				warnings.push({ key: b.key, otherKey: a.key, kind: "same" });
			} else if (b.path.startsWith(`${a.path}/`)) {
				warnings.push({ key: a.key, otherKey: b.key, kind: "contains" });
				warnings.push({ key: b.key, otherKey: a.key, kind: "contained" });
			} else if (a.path.startsWith(`${b.path}/`)) {
				warnings.push({ key: a.key, otherKey: b.key, kind: "contained" });
				warnings.push({ key: b.key, otherKey: a.key, kind: "contains" });
			}
		}
	}
	return warnings;
}
