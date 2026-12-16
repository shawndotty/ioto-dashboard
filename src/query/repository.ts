import type { FolderRoots } from "../data/note-source";
import {
	createDefaultFilterState,
	savedQueryToFilterState,
} from "../data/saved-query-adapter";
import type { FilterState } from "../data/types";
import { builtinQueries } from "./builtins";
import type { QueryDefinition, QueryTarget } from "./types";

/** Structural view of `settings.SavedQuery`; the query layer must not import settings. */
export interface SavedQuerySource {
	id: string;
	name: string;
	category: "Input" | "Output" | "Outcome" | "Tasks" | "Notes";
	tab: "Notes" | "Tasks";
	type?: string;
	filters: Partial<FilterState>;
}

const SAVED_CATEGORIES: ReadonlySet<string> = new Set([
	"Input",
	"Output",
	"Outcome",
	"Tasks",
	"Notes",
]);

function savedCategory(value: unknown): SavedQuerySource["category"] {
	return typeof value === "string" && SAVED_CATEGORIES.has(value)
		? (value as SavedQuerySource["category"])
		: "Notes";
}

export function savedQueryToDefinition(
	query: SavedQuerySource,
	roots: FolderRoots,
): QueryDefinition {
	const source: Partial<SavedQuerySource> =
		query && typeof query === "object" ? query : {};
	const category = savedCategory(source.category);
	const tab = source.tab === "Tasks" ? "Tasks" : "Notes";
	const target: QueryTarget = tab === "Tasks" ? "task" : "note";
	const folders = foldersForCategory(category, roots);
	const filters = savedQueryToFilterState(query);
	const type = typeof source.type === "string" ? source.type : undefined;
	if (type && type !== "all") {
		if (target === "note") filters.noteType = [type];
		else filters.taskType = [type];
	}
	const id = typeof source.id === "string" ? source.id : "";
	const name = typeof source.name === "string" ? source.name : id;
	return {
		id: `saved:${id}`,
		name,
		target,
		scope: { folders, includeSubfolders: true },
		filters,
	};
}

function foldersForCategory(
	category: SavedQuerySource["category"],
	roots: FolderRoots,
): string[] {
	switch (category) {
		case "Input":
			return [roots.inputFolder];
		case "Output":
			return [roots.outputFolder];
		case "Outcome":
			return [roots.outcomeFolder];
		case "Tasks":
			return [roots.taskFolder];
		default:
			return [];
	}
}

/** User queries are persisted by `DashboardRepository`; this class only reads them. */
export class QueryRepository {
	private builtins = builtinQueries();
	private saved: QueryDefinition[];
	private user: QueryDefinition[];

	constructor(
		savedQueries: SavedQuerySource[],
		userQueries: QueryDefinition[],
		roots: FolderRoots,
	) {
		const savedList = Array.isArray(savedQueries) ? savedQueries : [];
		this.saved = savedList
			.filter(
				(query) =>
					query !== null &&
					typeof query === "object" &&
					typeof query.id === "string",
			)
			.map((query) => savedQueryToDefinition(query, roots));
		this.user = Array.isArray(userQueries) ? [...userQueries] : [];
	}

	list(): QueryDefinition[] {
		return [...this.builtins, ...this.saved, ...this.user];
	}

	get(id: string): QueryDefinition | undefined {
		return this.list().find((query) => query.id === id);
	}

	byTarget(target: QueryTarget): QueryDefinition[] {
		return this.list().filter((query) => query.target === target);
	}

	defaultFor(target: QueryTarget): QueryDefinition | undefined {
		return this.list().find((query) => query.target === target);
	}

	static emptyFilters(): FilterState {
		return createDefaultFilterState();
	}
}
