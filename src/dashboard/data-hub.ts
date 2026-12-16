import type { VaultIndex } from "../data/vault-index";
import type { NoteDisplayOptions } from "../data/note-source";
import type {
	CustomFilterDef,
	IndexConfig,
	IndexSnapshot,
} from "../data/types";
import { evaluateMetrics } from "../metrics/evaluate";
import {
	SnapshotStore,
	collectDailySnapshot,
	dailyPoints,
	localDate,
} from "../metrics/snapshot-store";
import {
	metricKey,
	type DailyPoint,
	type MetricRequest,
	type MetricResult,
} from "../metrics/types";
import type { QueryRepository } from "../query/repository";
import { collectRequestExtraRoots } from "../query/extra-roots";
import { adapterFor } from "./dataset/adapter-registry";
import {
	datasetKey,
	type Dataset,
	type DatasetRequest,
} from "./dataset/types";

const REFRESH_DEBOUNCE_MS = 500;
const COLLECT_THROTTLE_MS = 30 * 60 * 1000;
const DEFAULT_METRIC_CACHE_LIMIT = 300;
const DEFAULT_DATASET_CACHE_LIMIT = 120;

interface CacheEntry<T> {
	epoch: string;
	value: T;
}

/** Rendering republishes requests; skip refresh unless the set actually changed. */
function sameRequests(left: MetricRequest[], right: MetricRequest[]): boolean {
	if (left.length !== right.length) return false;
	return left.every((request, index) => {
		const other = right[index];
		return other !== undefined && metricKey(request) === metricKey(other);
	});
}

function sameDatasetRequests(
	left: DatasetRequest[],
	right: DatasetRequest[],
): boolean {
	if (left.length !== right.length) return false;
	return left.every((request, index) => {
		const other = right[index];
		return other !== undefined && datasetKey(request) === datasetKey(other);
	});
}

function readableError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function stableSerialize(value: unknown): string {
	if (value === undefined) return "undefined";
	if (value === null || typeof value !== "object") {
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
	}
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, item]) => item !== undefined)
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
	return `{${entries
		.map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`)
		.join(",")}}`;
}

/**
 * The metric an adapter needs internally. `MetricRequest` stays an
 * implementation detail of the adapter layer.
 */
function metricRequestFor(request: DatasetRequest): MetricRequest | null {
	if (request.measure === "timeline") return null;
	if (request.measure === "series") {
		return {
			kind: "daily-series",
			queryId: request.queryId,
			limit: request.range ?? 30,
		};
	}
	switch (request.object) {
		case "task": {
			const measure =
				request.measure === "count" ||
				request.measure === "completed" ||
				request.measure === "open" ||
				request.measure === "ratio"
					? request.measure
					: undefined;
			return {
				kind: "task-count",
				queryId: request.queryId,
				basis: request.basis ?? "file",
				measure,
			};
		}
		case "note":
			return { kind: "note-count", queryId: request.queryId };
		case "project":
			return {
				kind: "project-progress",
				queryId: request.queryId,
				basis: request.basis ?? "section",
			};
		default:
			return null;
	}
}

export interface DataHubOptions {
	index: VaultIndex;
	getQueries: () => QueryRepository;
	getIndexConfig: () => IndexConfig;
	getCustomFilters: () => CustomFilterDef[];
	/** Display-only options for adapters (first alias vs filename). */
	getDisplayOptions?: () => NoteDisplayOptions;
	snapshotStore?: SnapshotStore;
	now?: () => number;
	/** Backoff schedule for automatic retries; injectable for tests. */
	retryDelaysMs?: number[];
	/** Per-key cache limits; injectable for tests. */
	cacheLimits?: { metrics?: number; datasets?: number };
}

const DEFAULT_RETRY_DELAYS_MS = [500, 1500];

/**
 * One snapshot per refresh, batched metric evaluation, debounced refresh.
 * Components only ever see results, never the index.
 */
export class DataHub {
	private requests: MetricRequest[] = [];
	private datasetRequests: DatasetRequest[] = [];
	private results = new Map<string, MetricResult>();
	private datasets = new Map<string, Dataset>();
	private snapshot: IndexSnapshot | null = null;
	private snapshotKey = "";
	private points: DailyPoint[] = [];
	private loading = true;
	private visible = true;
	private dirty = false;
	private timer: number | null = null;
	private listeners = new Set<() => void>();
	private lastCollectDate = "";
	private lastCollectAt = 0;
	private runId = 0;
	private lastError: string | null = null;
	private retryAttempt = 0;
	private retryTimer: number | null = null;
	private pendingKeys = new Set<string>();
	private failedKeys = new Map<string, string>();
	private lastEpoch = "";
	private metricCache = new Map<string, CacheEntry<MetricResult>>();
	private datasetCache = new Map<string, CacheEntry<Dataset>>();
	private readonly metricCacheLimit: number;
	private readonly datasetCacheLimit: number;

	constructor(private options: DataHubOptions) {
		this.metricCacheLimit =
			options.cacheLimits?.metrics ?? DEFAULT_METRIC_CACHE_LIMIT;
		this.datasetCacheLimit =
			options.cacheLimits?.datasets ?? DEFAULT_DATASET_CACHE_LIMIT;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	getResults(): Map<string, MetricResult> {
		return this.results;
	}

	getDataset(key: string): Dataset | undefined {
		return this.datasets.get(key);
	}

	getDatasets(): Map<string, Dataset> {
		return this.datasets;
	}

	getSnapshot(): IndexSnapshot | null {
		return this.snapshot;
	}

	isLoading(): boolean {
		return this.loading;
	}

	getLastError(): string | null {
		return this.lastError;
	}

	isDatasetPending(key: string): boolean {
		return this.pendingKeys.has(key);
	}

	getDatasetError(key: string): string | undefined {
		return this.failedKeys.get(key);
	}

	isMetricPending(key: string): boolean {
		return this.pendingKeys.has(key);
	}

	getMetricError(key: string): string | undefined {
		return this.failedKeys.get(key);
	}

	setRequests(requests: MetricRequest[]): void {
		if (sameRequests(this.requests, requests)) return;
		this.requests = requests;
		this.hydrateFromCurrentCache();
		this.scheduleRefresh(0);
	}

	setDatasetRequests(requests: DatasetRequest[]): void {
		if (sameDatasetRequests(this.datasetRequests, requests)) return;
		this.datasetRequests = requests;
		this.hydrateFromCurrentCache();
		this.scheduleRefresh(0);
	}

	setVisible(visible: boolean): void {
		this.visible = visible;
		if (visible && this.dirty) this.scheduleRefresh(0);
	}

	scheduleRefresh(delay = REFRESH_DEBOUNCE_MS): void {
		this.dirty = true;
		if (!this.visible) return;
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			this.timer = null;
			void this.refresh();
		}, delay);
	}

	async refresh(): Promise<void> {
		if (!this.visible) {
			this.dirty = true;
			return;
		}
		this.dirty = false;

		const runId = ++this.runId;
		const config = this.options.getIndexConfig();
		const queries = this.options.getQueries();
		const queryIds = this.visibleQueryIds();
		const epoch = this.currentEpoch(config, queries, queryIds);
		const metricRequests = this.allMetricRequests();
		const datasetRequests = this.uniqueDatasetRequests();
		const allKeys = new Set([
			...metricRequests.map(metricKey),
			...datasetRequests.map(datasetKey),
		]);
		let staleMetricRequests = metricRequests.filter(
			(request) => this.freshMetricValue(metricKey(request), epoch) === undefined,
		);
		let staleDatasetRequests = datasetRequests.filter(
			(request) =>
				this.freshDatasetValue(datasetKey(request), epoch) === undefined,
		);

		if (
			allKeys.size > 0 &&
			staleMetricRequests.length === 0 &&
			staleDatasetRequests.length === 0
		) {
			const wasLoading = this.loading;
			this.lastEpoch = epoch;
			this.pendingKeys = new Set<string>();
			this.pruneFailedKeys(allKeys);
			this.hydrateVisible(epoch, metricRequests, datasetRequests);
			this.loading = false;
			this.lastError = null;
			if (wasLoading) this.notify();
			return;
		}

		this.pendingKeys = new Set([
			...staleMetricRequests.map(metricKey),
			...staleDatasetRequests.map(datasetKey),
		]);
		this.pruneFailedKeys(allKeys);
		this.loading = true;
		this.lastError = null;
		this.notify();

		try {
			const extraRoots = collectRequestExtraRoots(
				queryIds,
				queries.list(),
				config,
			);
			const withTree = this.needsTree();
			const snapshotKey = `${epoch}|${withTree ? "tree" : "flat"}|${extraRoots.join("\u0001")}`;
			let snapshot: IndexSnapshot;
			if (this.snapshot !== null && this.snapshotKey === snapshotKey) {
				snapshot = this.snapshot;
			} else {
				snapshot = await this.options.index.getSnapshot({
					withTree,
					extraRoots,
				});
				if (runId !== this.runId) return;
			}
			if (this.needsSeries()) {
				this.points = await this.loadPoints();
				if (runId !== this.runId) return;
			}

			// Loading extra roots can bump the index revision after the epoch
			// snapshot; restamp the final epoch and recheck freshness against it.
			const finalEpoch = this.currentEpoch(config, queries, queryIds);
			if (finalEpoch !== epoch) {
				staleMetricRequests = metricRequests.filter(
					(request) =>
						this.freshMetricValue(metricKey(request), finalEpoch) ===
						undefined,
				);
				staleDatasetRequests = datasetRequests.filter(
					(request) =>
						this.freshDatasetValue(datasetKey(request), finalEpoch) ===
						undefined,
				);
				this.pendingKeys = new Set([
					...staleMetricRequests.map(metricKey),
					...staleDatasetRequests.map(datasetKey),
				]);
			}

			const ctx = {
				snapshot,
				taskFolder: config.taskFolder,
				getQuery: (id: string) => queries.get(id),
				customFilters: this.options.getCustomFilters(),
				now: this.options.now,
				dailySeries: (limit: number) => this.points.slice(-limit),
			};
			const evaluatedMetrics = evaluateMetrics(staleMetricRequests, ctx);
			for (const request of staleMetricRequests) {
				const key = metricKey(request);
				const result = evaluatedMetrics.get(key);
				if (result === undefined) continue;
				this.setCachedMetric(key, finalEpoch, result);
				this.failedKeys.delete(key);
			}
			for (const request of staleDatasetRequests) {
				const key = datasetKey(request);
				const metricRequest = metricRequestFor(request);
				const metric = metricRequest
					? this.takeCachedMetric(metricKey(metricRequest), finalEpoch)
					: undefined;
				try {
					const dataset = adapterFor(request.object)({
						request,
						query: queries.get(request.queryId),
						snapshot,
						metric,
						dailySeries: (limit) => this.points.slice(-limit),
						customFilters: this.options.getCustomFilters(),
						display: this.options.getDisplayOptions?.(),
						now: this.options.now,
					});
					this.setCachedDataset(key, finalEpoch, dataset);
					this.failedKeys.delete(key);
				} catch (error) {
					const message = readableError(error);
					this.failedKeys.set(key, message);
					console.error(
						"IOTO Dashboard: dataset evaluation failed",
						key,
						error,
					);
				}
			}

			this.lastEpoch = finalEpoch;
			this.hydrateVisible(finalEpoch, metricRequests, datasetRequests);
			this.snapshot = snapshot;
			this.snapshotKey = `${finalEpoch}|${withTree ? "tree" : "flat"}|${extraRoots.join("\u0001")}`;
			this.retryAttempt = 0;
			// Daily metrics keep the four-root scope: extra query roots must not
			// shift the persisted totals.
			let baseSnapshot = snapshot;
			if (extraRoots.length > 0) {
				baseSnapshot = await this.options.index.getSnapshot({
					withTree: false,
				});
				if (runId !== this.runId) return;
			}
			void this.collect(baseSnapshot, config).catch((error) => {
				console.warn("IOTO Dashboard: snapshot collect failed", error);
			});
		} catch (error) {
			if (runId !== this.runId) return;
			const message = readableError(error);
			this.lastError = message;
			console.error("IOTO Dashboard: refresh failed", error);
			for (const key of this.pendingKeys) this.failedKeys.set(key, message);
			this.scheduleRetry();
		} finally {
			if (runId === this.runId) {
				this.pendingKeys.clear();
				this.loading = false;
				this.notify();
			}
		}
	}

	/** Manual retry: forget failure records and rerun immediately. */
	refreshNow(): void {
		if (this.retryTimer !== null) {
			window.clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.retryAttempt = 0;
		this.failedKeys.clear();
		this.dirty = false;
		void this.refresh();
	}

	private indexRevision(): number {
		const index = this.options.index as VaultIndex & {
			getRevision?: () => number;
		};
		return typeof index.getRevision === "function"
			? index.getRevision()
			: 0;
	}

	private currentEpoch(
		config: IndexConfig,
		queries: QueryRepository,
		queryIds: Set<string>,
	): string {
		const visibleQueries = queries
			.list()
			.filter((query) => queryIds.has(query.id))
			.sort((left, right) => left.id.localeCompare(right.id));
		const now = this.options.now?.() ?? Date.now();
		return stableSerialize({
			revision: this.indexRevision(),
			date: localDate(now),
			queries: visibleQueries,
			customFilters: this.options.getCustomFilters(),
			display: this.options.getDisplayOptions?.() ?? null,
			config,
		});
	}

	private hydrateFromCurrentCache(): void {
		if (this.metricCache.size === 0 && this.datasetCache.size === 0) return;
		const config = this.options.getIndexConfig();
		const queries = this.options.getQueries();
		const queryIds = this.visibleQueryIds();
		const epoch = this.currentEpoch(config, queries, queryIds);
		this.hydrateVisible(
			epoch,
			this.allMetricRequests(),
			this.uniqueDatasetRequests(),
		);
	}

	private hydrateVisible(
		epoch: string,
		metricRequests: MetricRequest[],
		datasetRequests: DatasetRequest[],
	): void {
		const results = new Map<string, MetricResult>();
		for (const request of metricRequests) {
			const key = metricKey(request);
			const result = this.takeCachedMetric(key, epoch);
			if (result !== undefined) results.set(key, result);
		}
		const datasets = new Map<string, Dataset>();
		for (const request of datasetRequests) {
			const key = datasetKey(request);
			const dataset = this.takeCachedDataset(key, epoch);
			if (dataset !== undefined) datasets.set(key, dataset);
		}
		this.results = results;
		this.datasets = datasets;
	}

	private freshMetricValue(
		key: string,
		epoch: string,
	): MetricResult | undefined {
		const entry = this.metricCache.get(key);
		if (!entry || entry.epoch !== epoch || this.failedKeys.has(key)) {
			return undefined;
		}
		return entry.value;
	}

	private freshDatasetValue(
		key: string,
		epoch: string,
	): Dataset | undefined {
		const entry = this.datasetCache.get(key);
		if (!entry || entry.epoch !== epoch || this.failedKeys.has(key)) {
			return undefined;
		}
		return entry.value;
	}

	private takeCachedMetric(key: string, epoch: string): MetricResult | undefined {
		const value = this.freshMetricValue(key, epoch);
		if (value === undefined) return undefined;
		const entry = this.metricCache.get(key);
		if (entry) {
			this.metricCache.delete(key);
			this.metricCache.set(key, entry);
		}
		return value;
	}

	private takeCachedDataset(key: string, epoch: string): Dataset | undefined {
		const value = this.freshDatasetValue(key, epoch);
		if (value === undefined) return undefined;
		const entry = this.datasetCache.get(key);
		if (entry) {
			this.datasetCache.delete(key);
			this.datasetCache.set(key, entry);
		}
		return value;
	}

	private setCachedMetric(
		key: string,
		epoch: string,
		value: MetricResult,
	): void {
		this.metricCache.delete(key);
		this.metricCache.set(key, { epoch, value });
		while (this.metricCache.size > this.metricCacheLimit) {
			const oldest = this.metricCache.keys().next().value as
				| string
				| undefined;
			if (oldest === undefined) break;
			this.metricCache.delete(oldest);
		}
	}

	private setCachedDataset(
		key: string,
		epoch: string,
		value: Dataset,
	): void {
		this.datasetCache.delete(key);
		this.datasetCache.set(key, { epoch, value });
		while (this.datasetCache.size > this.datasetCacheLimit) {
			const oldest = this.datasetCache.keys().next().value as
				| string
				| undefined;
			if (oldest === undefined) break;
			this.datasetCache.delete(oldest);
		}
	}

	private pruneFailedKeys(allKeys: Set<string>): void {
		for (const key of [...this.failedKeys.keys()]) {
			if (!allKeys.has(key)) this.failedKeys.delete(key);
		}
	}

	private scheduleRetry(): void {
		const delays = this.options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
		if (this.retryAttempt >= delays.length || !this.visible) return;
		const delay = delays[this.retryAttempt] ?? 0;
		this.retryAttempt += 1;
		if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
		this.retryTimer = window.setTimeout(() => {
			this.retryTimer = null;
			void this.refresh();
		}, delay);
	}

	private visibleQueryIds(): Set<string> {
		const ids = new Set<string>();
		for (const request of this.requests) {
			if (request.queryId) ids.add(request.queryId);
		}
		for (const request of this.datasetRequests) {
			if (request.queryId) ids.add(request.queryId);
		}
		for (const request of this.derivedMetricRequests()) {
			if (request.queryId) ids.add(request.queryId);
		}
		return ids;
	}

	private derivedMetricRequests(
		datasetRequests: DatasetRequest[] = this.datasetRequests,
	): MetricRequest[] {
		const requests: MetricRequest[] = [];
		for (const request of datasetRequests) {
			const metric = metricRequestFor(request);
			if (metric) requests.push(metric);
		}
		return requests;
	}

	private allMetricRequests(): MetricRequest[] {
		const byKey = new Map<string, MetricRequest>();
		for (const request of [
			...this.requests,
			...this.derivedMetricRequests(),
		]) {
			const key = metricKey(request);
			if (!byKey.has(key)) byKey.set(key, request);
		}
		return [...byKey.values()];
	}

	private uniqueDatasetRequests(): DatasetRequest[] {
		const byKey = new Map<string, DatasetRequest>();
		for (const request of this.datasetRequests) {
			const key = datasetKey(request);
			if (!byKey.has(key)) byKey.set(key, request);
		}
		return [...byKey.values()];
	}

	private needsSeries(): boolean {
		return (
			this.requests.some((request) => request.kind === "daily-series") ||
			this.datasetRequests.some((request) => request.measure === "series")
		);
	}

	private needsTree(): boolean {
		return this.datasetRequests.some(
			(request) => request.object === "file" || request.object === "folder",
		);
	}

	private async loadPoints(): Promise<DailyPoint[]> {
		const store = this.options.snapshotStore;
		if (!store) return [];
		const { file } = await store.load();
		return dailyPoints(file, 180);
	}

	private async collect(
		snapshot: IndexSnapshot,
		config: IndexConfig,
	): Promise<void> {
		const store = this.options.snapshotStore;
		if (!store) return;
		const now = this.options.now?.() ?? Date.now();
		const today = localDate(now);
		if (
			today === this.lastCollectDate &&
			now - this.lastCollectAt < COLLECT_THROTTLE_MS
		) {
			return;
		}
		this.lastCollectDate = today;
		this.lastCollectAt = now;
		await collectDailySnapshot(snapshot, config, store, now);
	}

	private notify(): void {
		for (const listener of [...this.listeners]) {
			try {
				listener();
			} catch (error) {
				console.warn("IOTO Dashboard: data hub listener failed", error);
			}
		}
	}

	destroy(): void {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		if (this.retryTimer !== null) {
			window.clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.metricCache.clear();
		this.datasetCache.clear();
		this.snapshot = null;
		this.snapshotKey = "";
		this.points = [];
		this.pendingKeys.clear();
		this.failedKeys.clear();
		this.results.clear();
		this.datasets.clear();
		this.listeners.clear();
	}
}
