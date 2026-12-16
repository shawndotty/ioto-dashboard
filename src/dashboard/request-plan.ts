import type { ComponentRegistry } from "./registry";
import { forEachVisibleComponent } from "./visibility";
import { metricKey, type MetricRequest } from "../metrics/types";
import { datasetKey, type DatasetRequest } from "./dataset/types";
import type { QueryRepository } from "../query/repository";
import type { DashboardPage } from "./types";

export interface PageRequestPlan {
	metricRequests: MetricRequest[];
	datasetRequests: DatasetRequest[];
	queryIds: Set<string>;
}

function emptyPlan(): PageRequestPlan {
	return {
		metricRequests: [],
		datasetRequests: [],
		queryIds: new Set<string>(),
	};
}

function addQueryId(
	ids: Set<string>,
	requestQueryId: string | undefined,
	configQueryId: string,
): void {
	const id = requestQueryId && requestQueryId.length > 0
		? requestQueryId
		: configQueryId;
	if (id) ids.add(id);
}

/**
 * Requests needed to render one page (including nested container children).
 * Order is normalized by request key so component reordering alone does not
 * change the published request list.
 */
export function collectPageRequests(
	page: DashboardPage | undefined,
	registry: ComponentRegistry,
	queries: QueryRepository,
	options?: { editMode?: boolean },
): PageRequestPlan {
	if (!page || !Array.isArray(page.components) || page.components.length === 0) {
		return emptyPlan();
	}
	const editMode = options?.editMode ?? false;
	const metrics = new Map<string, MetricRequest>();
	const datasets = new Map<string, DatasetRequest>();
	const queryIds = new Set<string>();
	forEachVisibleComponent(page.components, editMode, (config) => {
		const definition = registry.get(config.type);
		if (!definition) return;
		if (definition.toMetricRequest) {
			const request = definition.toMetricRequest(
				config,
				queries.get(config.queryId),
			);
			const key = metricKey(request);
			addQueryId(queryIds, request.queryId, config.queryId);
			if (!metrics.has(key)) metrics.set(key, request);
		}
		if (definition.toDatasetRequest) {
			const request = definition.toDatasetRequest(
				config,
				queries.get(config.queryId),
			);
			const key = datasetKey(request);
			addQueryId(queryIds, request.queryId, config.queryId);
			if (!datasets.has(key)) datasets.set(key, request);
		}
	});
	return {
		metricRequests: [...metrics.keys()]
			.sort((left, right) => left.localeCompare(right))
			.map((key) => metrics.get(key)!),
		datasetRequests: [...datasets.keys()]
			.sort((left, right) => left.localeCompare(right))
			.map((key) => datasets.get(key)!),
		queryIds,
	};
}
