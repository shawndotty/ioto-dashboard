import type { QueryDefinition } from "../query/types";

function normalizeList(value: readonly unknown[] | undefined): string[] {
	if (!Array.isArray(value)) return [];
	return value
		.map((item) => String(item).trim())
		.filter((item) => item.length > 0)
		.sort();
}

function canonicalValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonicalValue);
	if (value && typeof value === "object") {
		const source = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(source).sort()) {
			out[key] = canonicalValue(source[key]);
		}
		return out;
	}
	if (typeof value === "string") return value.trim();
	if (value === undefined) return null;
	return value;
}

/**
 * Deterministic fingerprint of a query's meaning: target + scope + filters.
 * `id` and `name` are ignored so re-imported copies match their source.
 */
export function queryFingerprint(query: QueryDefinition): string {
	const scope = query.scope;
	const filters = (query.filters ?? {}) as Partial<
		QueryDefinition["filters"]
	>;
	const canonical = {
		target: query.target,
		scope: {
			folders: normalizeList(scope?.folders),
			includeSubfolders: scope?.includeSubfolders !== false,
			ioTypes: normalizeList(scope?.ioTypes),
			sections: normalizeList(scope?.sections),
			extensions: normalizeList(scope?.extensions),
		},
		filters: {
			name: String(filters.name ?? "").trim(),
			project: String(filters.project ?? "").trim(),
			subject: String(filters.subject ?? "").trim(),
			dateType: String(filters.dateType ?? "created").trim(),
			dateStart: String(filters.dateStart ?? "").trim(),
			dateEnd: String(filters.dateEnd ?? "").trim(),
			datePreset: String(filters.datePreset ?? "all").trim(),
			status: String(filters.status ?? "all").trim(),
			fileStatus: String(filters.fileStatus ?? "").trim(),
			taskType: normalizeList(filters.taskType),
			noteType: normalizeList(filters.noteType),
			custom: canonicalValue(filters.custom ?? {}),
		},
	};
	return JSON.stringify(canonical);
}

export function findEquivalentQuery(
	query: QueryDefinition,
	candidates: readonly QueryDefinition[],
): QueryDefinition | undefined {
	const fingerprint = queryFingerprint(query);
	const byFingerprint = candidates.find(
		(candidate) => queryFingerprint(candidate) === fingerprint,
	);
	if (byFingerprint) return byFingerprint;
	const name = query.name.trim().toLocaleLowerCase();
	if (!name) return undefined;
	return candidates.find(
		(candidate) =>
			candidate.name.trim().toLocaleLowerCase() === name,
	);
}
