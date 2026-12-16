import type { IoType, SectionRole } from "../data/types";
import { normalizeFilterState } from "../data/saved-query-adapter";
import type { QueryDefinition, QueryScope, QueryTarget } from "../query/types";
import { normalizeScopeFolders } from "../query/scope";
import { isRecord } from "./schema";

const IO_TYPES: ReadonlySet<string> = new Set<IoType>([
	"Input",
	"Output",
	"Outcome",
	"Task",
	"Unknown",
]);

const SECTION_ROLES: ReadonlySet<string> = new Set<SectionRole>([
	"task",
	"input",
	"output",
	"outcome",
	"goal",
	"review",
	"other",
]);

function isQueryTarget(value: unknown): value is QueryTarget {
	return (
		value === "note" ||
		value === "task" ||
		value === "file" ||
		value === "folder"
	);
}

function normalizeScope(
	raw: unknown,
	queryId: string,
): QueryScope {
	const problems: string[] = [];
	if (raw !== undefined && !isRecord(raw)) {
		problems.push("scope is not an object");
	}
	const source: Record<string, unknown> = isRecord(raw) ? raw : {};

	let folders: string[] = [];
	if (source.folders !== undefined) {
		if (!Array.isArray(source.folders)) {
			problems.push("scope.folders is not an array");
		} else {
			const strings = source.folders.filter(
				(item): item is string => typeof item === "string",
			);
			if (strings.length !== source.folders.length) {
				problems.push("scope.folders contained non-string items");
			}
			folders = normalizeScopeFolders(strings);
		}
	}

	let includeSubfolders = true;
	if (source.includeSubfolders !== undefined) {
		if (typeof source.includeSubfolders === "boolean") {
			includeSubfolders = source.includeSubfolders;
		} else {
			problems.push("scope.includeSubfolders is not a boolean");
		}
	}

	const whitelist = (
		key: "ioTypes" | "sections",
		allowed: ReadonlySet<string>,
	): string[] | undefined => {
		const value = source[key];
		if (value === undefined) return undefined;
		if (!Array.isArray(value)) {
			problems.push(`scope.${key} is not an array`);
			return undefined;
		}
		const items = value.filter(
			(item): item is string =>
				typeof item === "string" && allowed.has(item),
		);
		if (items.length !== value.length) {
			problems.push(`scope.${key} contained invalid items`);
		}
		return items;
	};

	let extensions: string[] | undefined;
	if (source.extensions !== undefined) {
		if (!Array.isArray(source.extensions)) {
			problems.push("scope.extensions is not an array");
		} else {
			extensions = source.extensions.filter(
				(item): item is string =>
					typeof item === "string" && item.trim().length > 0,
			);
			if (extensions.length !== source.extensions.length) {
				problems.push("scope.extensions contained invalid items");
			}
		}
	}

	if (problems.length > 0) {
		console.warn(
			`IOTO Dashboard: normalized query ${queryId} scope:`,
			problems.join("; "),
		);
	}

	const scope: QueryScope = { folders, includeSubfolders };
	const ioTypes = whitelist("ioTypes", IO_TYPES);
	if (ioTypes !== undefined) scope.ioTypes = ioTypes as IoType[];
	const sections = whitelist("sections", SECTION_ROLES);
	if (sections !== undefined) scope.sections = sections as SectionRole[];
	if (extensions !== undefined) scope.extensions = extensions;
	return scope;
}

/**
 * Boundary normalizer for stored/imported queries: structural invalidity drops
 * the query, while repairable scope/filter fields are sanitised with warnings.
 */
export function toQuery(value: unknown): QueryDefinition | null {
	if (!isRecord(value)) return null;
	if (typeof value.id !== "string" || typeof value.name !== "string") {
		return null;
	}
	if (!isQueryTarget(value.target)) return null;
	const filters = normalizeFilterState(value.filters);
	if (filters.problems.length > 0) {
		console.warn(
			`IOTO Dashboard: normalized query ${value.id} filters:`,
			filters.problems.join("; "),
		);
	}
	const query: QueryDefinition = {
		id: value.id,
		name: value.name,
		target: value.target,
		scope: normalizeScope(value.scope, value.id),
		filters: filters.value,
	};
	if (typeof value.nameKey === "string") query.nameKey = value.nameKey;
	return query;
}
