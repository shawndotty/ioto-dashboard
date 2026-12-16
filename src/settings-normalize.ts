import type { GroupOption, SortOption, SortOrder } from "./data/types";
import { normalizeFilterState } from "./data/saved-query-adapter";
import {
	DEFAULT_SETTINGS,
	type CustomFilter,
	type IotoDashboardSettings,
	type SavedQuery,
} from "./settings";
import type { InspectorHost } from "./dashboard/inspector-service";

const FOLDER_KEYS = [
	"inputFolder",
	"outputFolder",
	"taskFolder",
	"outcomeFolder",
] as const;

const PAGE_SIZE_MIN = 20;
const PAGE_SIZE_MAX = 300;

const FILTER_TYPES: ReadonlySet<string> = new Set([
	"text",
	"number",
	"boolean",
	"date",
	"list",
]);

const SAVED_CATEGORIES: ReadonlySet<string> = new Set([
	"Input",
	"Output",
	"Outcome",
	"Tasks",
	"Notes",
]);

const SORT_OPTIONS: ReadonlySet<string> = new Set<SortOption>([
	"modified",
	"created",
	"name",
	"size",
]);

const SORT_ORDERS: ReadonlySet<string> = new Set<SortOrder>(["asc", "desc"]);

const GROUP_OPTIONS: ReadonlySet<string> = new Set<GroupOption>([
	"none",
	"project",
	"created",
	"modified",
	"type",
]);

const INSPECTOR_HOSTS: ReadonlySet<string> = new Set<InspectorHost>([
	"auto",
	"sidebar",
	"inline",
]);

export interface SettingsNormalizationResult {
	settings: IotoDashboardSettings;
	/** Keys whose stored value was invalid/coerced (for logging only). */
	repaired: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeFolder(
	raw: unknown,
	fallback: string,
): { value: string; repaired: boolean } {
	if (raw === undefined) return { value: fallback, repaired: false };
	if (typeof raw !== "string") return { value: fallback, repaired: true };
	const trimmed = raw.trim();
	if (trimmed.length === 0) return { value: fallback, repaired: true };
	return { value: trimmed, repaired: trimmed !== raw };
}

function normalizePageSize(
	raw: unknown,
	fallback: number,
): { value: number; repaired: boolean } {
	if (raw === undefined) return { value: fallback, repaired: false };
	let numeric = Number.NaN;
	if (typeof raw === "number") numeric = raw;
	else if (typeof raw === "string" && raw.trim().length > 0) {
		numeric = Number(raw);
	}
	if (!Number.isFinite(numeric)) return { value: fallback, repaired: true };
	const value = Math.min(
		PAGE_SIZE_MAX,
		Math.max(PAGE_SIZE_MIN, Math.round(numeric)),
	);
	return { value, repaired: value !== raw };
}

function normalizeSavedQueries(raw: unknown): {
	value: SavedQuery[];
	repaired: boolean;
} {
	if (raw === undefined) return { value: [], repaired: false };
	if (!Array.isArray(raw)) return { value: [], repaired: true };
	let repaired = false;
	const out: SavedQuery[] = [];
	for (const entry of raw) {
		if (
			!isRecord(entry) ||
			typeof entry.id !== "string" ||
			typeof entry.name !== "string"
		) {
			repaired = true;
			continue;
		}
		const filters = normalizeFilterState(entry.filters);
		if (filters.repaired || entry.filters === undefined) repaired = true;

		const category =
			typeof entry.category === "string" &&
			SAVED_CATEGORIES.has(entry.category)
				? (entry.category as SavedQuery["category"])
				: "Notes";
		if (category !== entry.category) repaired = true;

		const tab = entry.tab === "Tasks" ? "Tasks" : "Notes";
		if (tab !== entry.tab) repaired = true;

		const sortOption =
			typeof entry.sortOption === "string" &&
			SORT_OPTIONS.has(entry.sortOption)
				? (entry.sortOption as SortOption)
				: "modified";
		if (
			entry.sortOption !== undefined &&
			sortOption !== entry.sortOption
		) {
			repaired = true;
		}

		const sortOrder =
			typeof entry.sortOrder === "string" &&
			SORT_ORDERS.has(entry.sortOrder)
				? (entry.sortOrder as SortOrder)
				: "desc";
		if (entry.sortOrder !== undefined && sortOrder !== entry.sortOrder) {
			repaired = true;
		}

		const groupOption =
			typeof entry.groupOption === "string" &&
			GROUP_OPTIONS.has(entry.groupOption)
				? (entry.groupOption as GroupOption)
				: "none";
		if (
			entry.groupOption !== undefined &&
			groupOption !== entry.groupOption
		) {
			repaired = true;
		}

		const saved: SavedQuery = {
			id: entry.id,
			name: entry.name,
			category,
			tab,
			sortOption,
			sortOrder,
			groupOption,
			filters: filters.value,
		};
		if (typeof entry.type === "string") saved.type = entry.type;
		else if (entry.type !== undefined) repaired = true;
		out.push(saved);
	}
	return { value: out, repaired };
}

function normalizeCustomFilters(raw: unknown): {
	value: CustomFilter[];
	repaired: boolean;
} {
	if (raw === undefined) return { value: [], repaired: false };
	if (!Array.isArray(raw)) return { value: [], repaired: true };
	let repaired = false;
	const out: CustomFilter[] = [];
	const names = new Set<string>();
	for (const entry of raw) {
		if (!isRecord(entry) || typeof entry.name !== "string") {
			repaired = true;
			continue;
		}
		const name = entry.name.trim();
		if (name.length === 0) {
			repaired = true;
			continue;
		}
		if (typeof entry.type !== "string" || !FILTER_TYPES.has(entry.type)) {
			repaired = true;
			continue;
		}
		const target =
			entry.target === "note" || entry.target === "task"
				? entry.target
				: "all";
		if (entry.target !== undefined && entry.target !== target) {
			repaired = true;
		}
		if (names.has(name)) {
			repaired = true;
			continue;
		}
		names.add(name);
		if (name !== entry.name) repaired = true;
		out.push({
			name,
			type: entry.type as CustomFilter["type"],
			target,
		});
	}
	return { value: out, repaired };
}

/** Repairs malformed persisted settings without touching legal values. */
export function normalizeSettings(raw: unknown): SettingsNormalizationResult {
	const repaired: string[] = [];
	const settings: IotoDashboardSettings = {
		...DEFAULT_SETTINGS,
		savedQueries: [],
		customFilters: [],
	};
	if (!isRecord(raw)) return { settings, repaired };
	const source = raw;

	for (const key of FOLDER_KEYS) {
		const result = normalizeFolder(source[key], DEFAULT_SETTINGS[key]);
		settings[key] = result.value;
		if (result.repaired) repaired.push(key);
	}

	const pageSize = normalizePageSize(
		source.pageSize,
		DEFAULT_SETTINGS.pageSize,
	);
	settings.pageSize = pageSize.value;
	if (pageSize.repaired) repaired.push("pageSize");

	const aliasName = source.useFirstAliasAsNoteName;
	if (typeof aliasName === "boolean") {
		settings.useFirstAliasAsNoteName = aliasName;
	} else {
		settings.useFirstAliasAsNoteName =
			DEFAULT_SETTINGS.useFirstAliasAsNoteName;
		if (aliasName !== undefined) repaired.push("useFirstAliasAsNoteName");
	}

	const savedQueries = normalizeSavedQueries(source.savedQueries);
	settings.savedQueries = savedQueries.value;
	if (savedQueries.repaired) repaired.push("savedQueries");

	const customFilters = normalizeCustomFilters(source.customFilters);
	settings.customFilters = customFilters.value;
	if (customFilters.repaired) repaired.push("customFilters");

	const modalLayout = source.modalLayout;
	if (modalLayout === "card" || modalLayout === "list") {
		settings.modalLayout = modalLayout;
	} else {
		settings.modalLayout = DEFAULT_SETTINGS.modalLayout ?? "list";
		if (modalLayout !== undefined) repaired.push("modalLayout");
	}

	const inspectorHost = source.inspectorHost;
	if (typeof inspectorHost === "string" && INSPECTOR_HOSTS.has(inspectorHost)) {
		settings.inspectorHost = inspectorHost as InspectorHost;
	} else {
		settings.inspectorHost = DEFAULT_SETTINGS.inspectorHost ?? "auto";
		if (inspectorHost !== undefined) repaired.push("inspectorHost");
	}

	return { settings, repaired };
}

/** Fingerprint of the settings that feed `VaultIndex` (four folder roots). */
export function indexConfigFingerprint(
	settings: Pick<
		IotoDashboardSettings,
		"inputFolder" | "outputFolder" | "taskFolder" | "outcomeFolder"
	>,
): string {
	return JSON.stringify([
		settings.inputFolder,
		settings.outputFolder,
		settings.taskFolder,
		settings.outcomeFolder,
	]);
}
