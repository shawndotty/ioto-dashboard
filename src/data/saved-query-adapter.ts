import type { FilterState, SavedQueryLike } from "./types";
import { DATE_PRESETS, normalizeDatePreset } from "./date-presets";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createDefaultFilterState(
	overrides: Partial<FilterState> = {},
): FilterState {
	const { custom, ...rest } = overrides;
	return {
		name: "",
		project: "",
		subject: "",
		dateType: "created",
		dateStart: "",
		dateEnd: "",
		status: "all",
		fileStatus: "",
		taskType: [],
		noteType: [],
		...rest,
		datePreset: normalizeDatePreset(rest.datePreset),
		custom: { ...(custom ?? {}) },
	};
}

export interface FilterStateNormalization {
	value: FilterState;
	repaired: boolean;
	problems: string[];
}

/**
 * Boundary sanitizer for persisted/imported filter states: fills every missing
 * field with its default and whitelists enum-like values. Never mutates `raw`.
 */
export function normalizeFilterState(raw: unknown): FilterStateNormalization {
	const problems: string[] = [];
	if (raw !== undefined && !isRecord(raw)) {
		problems.push("filters is not an object");
		return {
			value: createDefaultFilterState(),
			repaired: true,
			problems,
		};
	}
	const source: Record<string, unknown> = isRecord(raw) ? raw : {};

	const stringField = (key: string): string => {
		const value = source[key];
		if (value === undefined) return "";
		if (typeof value === "string") return value;
		problems.push(`${key} is not a string`);
		return "";
	};

	const statusValue = source.status;
	let status: FilterState["status"] = "all";
	if (statusValue !== undefined) {
		if (
			statusValue === "all" ||
			statusValue === "completed" ||
			statusValue === "incomplete"
		) {
			status = statusValue;
		} else {
			problems.push("status is not all|completed|incomplete");
		}
	}

	let dateType: FilterState["dateType"] = "created";
	if (source.dateType !== undefined) {
		if (source.dateType === "created" || source.dateType === "modified") {
			dateType = source.dateType;
		} else {
			problems.push("dateType is not created|modified");
		}
	}

	let datePreset: FilterState["datePreset"] = normalizeDatePreset(undefined);
	if (source.datePreset !== undefined) {
		if (
			typeof source.datePreset === "string" &&
			(DATE_PRESETS as readonly string[]).includes(source.datePreset)
		) {
			datePreset = source.datePreset as FilterState["datePreset"];
		} else {
			problems.push("datePreset is invalid");
		}
	}

	const stringList = (key: "taskType" | "noteType"): string[] => {
		const value = source[key];
		if (value === undefined) return [];
		if (!Array.isArray(value)) {
			problems.push(`${key} is not an array`);
			return [];
		}
		const items = value.filter(
			(item): item is string => typeof item === "string",
		);
		if (items.length !== value.length) {
			problems.push(`${key} contained non-string items`);
		}
		return items;
	};

	let custom: Record<string, unknown> = {};
	if (source.custom !== undefined) {
		if (isRecord(source.custom)) custom = { ...source.custom };
		else problems.push("custom is not an object");
	}

	const value = createDefaultFilterState({
		name: stringField("name"),
		project: stringField("project"),
		subject: stringField("subject"),
		dateType,
		dateStart: stringField("dateStart"),
		dateEnd: stringField("dateEnd"),
		datePreset,
		status,
		fileStatus: stringField("fileStatus"),
		taskType: stringList("taskType"),
		noteType: stringList("noteType"),
		custom,
	});
	return { value, repaired: problems.length > 0, problems };
}

/** Read-only adapter: SavedQuery is never handed to the data layer directly. */
export function savedQueryToFilterState(query: SavedQueryLike): FilterState {
	const raw = isRecord(query) ? query.filters : undefined;
	const result = normalizeFilterState(raw);
	if (result.problems.length > 0) {
		console.warn(
			"IOTO Dashboard: normalized saved query filters",
			result.problems.join("; "),
		);
	}
	return result.value;
}
