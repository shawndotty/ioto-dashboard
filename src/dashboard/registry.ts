import type {
	CountBasis,
	MetricRequest,
	MetricResult,
	ProjectProgressGroup,
} from "../metrics/types";
import { QUERY_TARGETS, type QueryDefinition, type QueryTarget } from "../query/types";
import type {
	Dataset,
	DatasetRequest,
	DataObject,
	MeasureId,
	TimelineBucket,
	ViewId,
} from "./dataset/types";
import type { ArrangeSort, PresentationSpec } from "./dataset/presentation";
import { normalizeArrange, serializeArrange } from "./dataset/presentation";
import { columnsForObject } from "./dataset/columns";
import type { FieldAxis } from "./dataset/field-roles";
import type { TimelineSourceRef } from "./dataset/timeline";
import type { DashboardComponentConfig } from "./types";
import { isSafeColor } from "./color";
import type { AiRunsSnapshot } from "../services/ai-runs-source";
import type { ScheduleBoard } from "../services/ai-schedule-source";
import { t } from "../lang/helpers";

export type ComponentStatus = "loading" | "ready" | "empty" | "error";

/** Everything the bucket detail modal needs; assembled by line and bar charts. */
export interface ChartBucketPayload {
	bucketKey: string;
	object: "task" | "note" | "file" | "project";
	cumulative: boolean;
	series: Array<{ key: string; label: string; value: number }>;
	refs: TimelineSourceRef[];
	relatedTotal: number;
	/** Only time buckets have one; project groups leave it empty. */
	bucket?: TimelineBucket;
	/** Timeline or project grouping; absent means timeline. */
	source?: "timeline" | "project";
}

export type ComponentSettingGroup =
	| "data"
	| "arrange"
	| "axes"
	| "axesX"
	| "axesY"
	| "display"
	| "style";

export type ComponentCategory =
	| "overview"
	| "analysis"
	| "navigation"
	| "utility";

/** Row-level arrange features a component opts into; absent means unsupported. */
export interface ArrangeCapability {
	group?: boolean;
	sort?: boolean;
	filter?: boolean;
	/** Fallback order when the stored spec has no explicit sort. */
	defaultSort?: ArrangeSort;
}

/** Inspector state a setting may depend on; absent means "no query resolved". */
export interface SettingContext {
	query?: QueryDefinition;
	config?: DashboardComponentConfig;
}

export interface SettingOption {
	value: string;
	labelKey: string;
}

/** How a `target` setting resolves its value in the inspector. */
export type TargetPickerKind = "note" | "command" | "page" | "base" | "baseView";

/** Outcome of mounting a `.base` embed; drives the component's localized empty state. */
export type BaseMountResult = "ok" | "missing" | "disabled" | "view";

interface SettingBase {
	/** Hides the row when the predicate returns false. */
	when?(config: DashboardComponentConfig, context?: SettingContext): boolean;
	/** Option keys whose values affect this row's options; drives inspector rebuilds. */
	refreshOn?: string[];
	/** Optional explanatory line rendered under the control. */
	hintKey?: string;
}

export type ComponentSetting = SettingBase &
	(
		| { key: "queryId"; kind: "query"; group: "data" }
		| {
				key: "basis";
				kind: "basis";
				group: "data";
				fallback: CountBasis;
		  }
		| {
				key: string;
				kind: "number";
				group: ComponentSettingGroup;
				min: number;
				max: number;
				step?: number;
				fallback: number;
				/** Defaults to the limit label, used by the legacy `limit` row. */
				labelKey?: string;
				/** Numbers round to integers unless explicitly disabled. */
				integer?: boolean;
				/** `options` keys land in `config.options`, everything else on config. */
				target?: "config" | "options";
		  }
		| {
				key: string;
				kind: "text";
				group: ComponentSettingGroup;
				labelKey?: string;
				placeholderKey?: string;
				target?: "config" | "options";
		  }
		| {
				key: string;
				kind: "textarea";
				group: ComponentSettingGroup;
				labelKey?: string;
				placeholderKey?: string;
				target?: "config" | "options";
		  }
		| {
				key: string;
				kind: "select";
				group: ComponentSettingGroup;
				labelKey: string;
				/** A function defers options to the current query (e.g. measures). */
				options:
					| SettingOption[]
					| ((context: SettingContext) => SettingOption[]);
				fallback: string;
				/** `options` keys land in `config.options`, everything else on config. */
				target?: "config" | "options";
				/** Options written alongside the selected value (e.g. layout density). */
				preset?: Record<string, Record<string, string | number>>;
		  }
		| {
				key: string;
				kind: "toggle";
				group: ComponentSettingGroup;
				labelKey: string;
				fallback: boolean;
				target?: "config" | "options";
		  }
		| {
				key: string;
				kind: "color";
				group: ComponentSettingGroup;
				labelKey: string;
				target?: "config" | "options";
		  }
		| {
				/** Dataset column picker; options come from the query's object. */
				key: string;
				kind: "field";
				group: ComponentSettingGroup;
				labelKey: string;
				role: "x" | "y";
				/** Overrides the role default: x → category, y → number. */
				axisType?: FieldAxis;
				fallback: string;
				target?: "config" | "options";
		  }
		| {
				/** Column visibility checkboxes; options come from the query's object. */
				key: string;
				kind: "columns";
				group: ComponentSettingGroup;
				labelKey: string;
				target?: "options";
		  }
		| {
				/** Group / sort / filter editor, shared by inspector and card panel. */
				key: "arrange";
				kind: "arrange";
				group: "arrange";
				labelKey: string;
				target: "options";
				/** Dataset columns and group dimensions the editor validates against. */
				object: DataObject;
		  }
		| {
				/** A note / command / dashboard page chosen through a picker. */
				key: string;
				kind: "target";
				picker: TargetPickerKind;
				group: ComponentSettingGroup;
				labelKey: string;
				target?: "options";
		  }
	);

export interface ComponentRenderContext {
	config: DashboardComponentConfig;
	query: QueryDefinition | undefined;
	result: MetricResult | undefined;
	dataset?: Dataset;
	status: ComponentStatus;
	/** 渲染舞台：缺省视为网格。放大态仅放宽渲染切片（色块上限、每日条数、数值行数），不改变数据查询与分页语义。 */
	stage?: "grid" | "zoom";
	messageKey?: string;
	message?: string;
	editMode: boolean;
	openNote(path: string, line?: number): void;
	openProjectTasks(group: ProjectProgressGroup, ratioBase: string): void;
	/** Any vault file, not just Markdown. */
	openFile(path: string, line?: number): void;
	/** Opens any vault file in a new tab; absent in hosts that cannot. */
	openFileInNewTab?(path: string, line?: number): void;
	openFolder(path: string): void;
	revealInExplorer(path: string): void;
	/** 按 Vault 实际节点类型分流：文件→新标签、文件夹→内容弹窗、缺失→Notice。 */
	openLink?(path: string, line: number | undefined, newTab: boolean): void;
	/** 给手写 internal-link 挂核心笔记悬停预览；source/hoverParent 由宿主决定。 */
	hoverLink?(
		event: MouseEvent,
		targetEl: HTMLElement,
		linktext: string,
		sourcePath: string,
	): void;
	/** 执行一条已注册命令；返回 false 表示当前上下文不可执行。 */
	executeCommand?(id: string): boolean;
	/** 执行前弹出确认；返回用户是否确认。 */
	confirmAction?(options: { title: string; message: string }): Promise<boolean>;
	/** 先打开笔记上下文再执行命令；返回命令是否执行成功。 */
	runCommandWithContext?(options: {
		commandId: string;
		context: "none" | "note" | "active";
		notePath?: string;
		restoreOnFailure: boolean;
	}): Promise<boolean>;
	/** 跳转到指定页面（同库切页 / 跨库激活），缺失时由宿主提示。 */
	openPage?(pageId: string): void;
	/** 把目标值解析成可读文案：笔记名 / 命令名 / `Dashboard / Page`。 */
	describeTarget?(picker: TargetPickerKind, value: string): string;
	/** Opens the per-bucket detail list for a line chart point. */
	openChartBucket?(payload: ChartBucketPayload): void;
	/** Renders Markdown owned by the current view, so it unloads with the card. */
	renderMarkdown(el: HTMLElement, path: string): Promise<void>;
	/** Renders a fragment of Markdown owned by the current view (inline task text). */
	renderInlineMarkdown?(
		el: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void>;
	/** Renders a free-form Markdown fragment and wires its links/hover previews. */
	renderMarkdownFragment?(el: HTMLElement, markdown: string): Promise<void>;
	/** 把库内 .base 挂到卡片；生命周期、兜底与视图校验由宿主负责。 */
	mountBaseEmbed?(
		el: HTMLElement,
		path: string,
		view: string,
		hideToolbar: boolean,
	): Promise<BaseMountResult>;
	/** Lets a component patch its own config from inside the canvas. */
	patchComponent?(patch: Partial<DashboardComponentConfig>): void;
	/** Effective row-level presentation for this card (session overrides config). */
	arrange?: {
		spec: PresentationSpec;
		clearFilters(): void;
	};
	/** Re-renders only the card body (keeps header search input focused). */
	refreshBody?(): void;
	/** AI 运行桥文件快照；仅 AI Metrics queryless 组件读取，可能为 null。 */
	aiRuns?: AiRunsSnapshot | null;
	/** 定时任务看板桥文件；`ai-runs-schedule` 读取，旧上游或未配置路径时为 null。 */
	aiSchedule?: ScheduleBoard | null;
	/** 解析 wikilink 目标为可打开的 vault 路径；null＝解析不到（渲染为纯文本）。 */
	resolveLink?(linktext: string): string | null;
	/** 读取笔记行数组，供展开取原文／行号漂移校验；失败返回 null。 */
	readNoteLines?(path: string): Promise<string[] | null>;
}

export interface SizeBounds {
	minW: number;
	maxW: number;
	minH: number;
	maxH: number;
}

export interface ComponentDefinition {
	type: string;
	labelKey: string;
	descriptionKey: string;
	category?: ComponentCategory;
	/** Skips query resolution, data requests and version-driven rebuilds. */
	queryless?: boolean;
	/** The view builds a nested grid inside the card; children render themselves. */
	acceptsChildren?: boolean;
	/** Component picker icon (Lucide name); defaults to layout-dashboard. */
	icon?: string;
	/** Query targets this component understands (picker hints). */
	objects?: DataObject[];
	/** Query types this component can consume; derived from `objects` when absent. */
	queryTargets?: QueryTarget[];
	views?: ViewId[];
	viewDefault?: ViewId;
	measureDefault?: MeasureId;
	defaultQueryId: string;
	createConfig(queryId: string): Partial<DashboardComponentConfig>;
	toMetricRequest?(
		config: DashboardComponentConfig,
		query?: QueryDefinition,
	): MetricRequest;
	/** Set on components that read the Dataset pipeline. */
	toDatasetRequest?(
		config: DashboardComponentConfig,
		query?: QueryDefinition,
	): DatasetRequest;
	/** Dataset emptiness; defaults to `dataset.total === 0`. */
	isEmptyDataset?(dataset: Dataset): boolean;
	/** `true` when the metric is valid but has nothing meaningful to show. */
	isEmpty(result: MetricResult, config?: DashboardComponentConfig): boolean;
	render(el: HTMLElement, ctx: ComponentRenderContext): void;
	/** 在卡片头部标题右侧渲染组件级操作（如搜索入口）；加载/错误态与编辑态不调用。 */
	renderHeaderActions?(el: HTMLElement, ctx: ComponentRenderContext): void;
	/** Extra size constraints layered on top of the registry defaults. */
	size?: Partial<SizeBounds>;
	/** Declarative settings rendered by the inspector panel, in display order. */
	settings?: ComponentSetting[];
	/** Enables the arrange section, header toggle and floating panel. */
	arrange?: ArrangeCapability;
}

const OBJECT_TO_TARGETS: Record<DataObject, QueryTarget[]> = {
	task: ["task"],
	note: ["note"],
	file: ["file"],
	folder: ["folder"],
	project: ["task", "note"],
};

/** Query types a component accepts; explicit `queryTargets` wins over `objects`. */
export function queryTargetsFor(definition: ComponentDefinition): QueryTarget[] {
	const explicit = definition.queryTargets;
	if (explicit && explicit.length > 0) {
		const declared = new Set(explicit);
		return QUERY_TARGETS.filter((target) => declared.has(target));
	}
	const targets = new Set<QueryTarget>();
	for (const object of definition.objects ?? []) {
		for (const target of OBJECT_TO_TARGETS[object]) targets.add(target);
	}
	return QUERY_TARGETS.filter((target) => targets.has(target));
}

/**
 * Writes one `config.options` key. `undefined` means "remove the key", which
 * makes the component fall back to its declared default.
 */
function optionPatch(
	key: string,
	value: string | number | boolean | undefined,
): Partial<DashboardComponentConfig> {
	return {
		options: { [key]: value },
	} as unknown as Partial<DashboardComponentConfig>;
}

type SelectSetting = Extract<ComponentSetting, { kind: "select" }>;

/** Static arrays pass through; function options resolve against the context. */
export function resolveSettingOptions(
	setting: SelectSetting,
	context: SettingContext = {},
): SettingOption[] {
	return typeof setting.options === "function"
		? setting.options(context)
		: setting.options;
}

/**
 * Normalises one inspector input into a component patch. Pure (no DOM), so the
 * settings contract can be unit-tested; empty/invalid input returns `{}` and
 * leaves the stored value untouched.
 */
export function coerceSettingValue(
	setting: ComponentSetting,
	raw: unknown,
	queryIds: ReadonlySet<string>,
	query?: QueryDefinition,
	config?: DashboardComponentConfig,
): Partial<DashboardComponentConfig> {
	switch (setting.kind) {
		case "query":
			return typeof raw === "string" && queryIds.has(raw)
				? { queryId: raw }
				: {};
		case "basis":
			return raw === "file" || raw === "section" ? { basis: raw } : {};
		case "number": {
			const target = setting.target === "options";
			const parsed =
				typeof raw === "number"
					? raw
					: typeof raw === "string" && raw.trim() !== ""
						? Number(raw)
						: Number.NaN;
			if (!Number.isFinite(parsed)) {
				// Clearing an option row falls back to the declared default.
				return target ? optionPatch(setting.key, undefined) : {};
			}
			const clamped = Math.min(setting.max, Math.max(setting.min, parsed));
			const value = setting.integer === false ? clamped : Math.round(clamped);
			return target
				? optionPatch(setting.key, value)
				: ({ [setting.key]: value } as Partial<DashboardComponentConfig>);
		}
		case "text": {
			if (typeof raw !== "string") return {};
			const trimmed = raw.trim();
			return setting.target === "options"
				? optionPatch(setting.key, trimmed || undefined)
				: ({ [setting.key]: trimmed || undefined } as Partial<DashboardComponentConfig>);
		}
		case "textarea": {
			if (typeof raw !== "string") return {};
			// Keep inner whitespace/indentation; only \r\n is normalised.
			const normalized = raw.replace(/\r\n?/g, "\n");
			const value = normalized.trim() === "" ? undefined : normalized;
			return setting.target === "options"
				? optionPatch(setting.key, value)
				: ({ [setting.key]: value } as Partial<DashboardComponentConfig>);
		}
		case "field": {
			if (typeof raw !== "string" || raw.trim() === "") return {};
			return setting.target === "options"
				? optionPatch(setting.key, raw)
				: ({ [setting.key]: raw } as Partial<DashboardComponentConfig>);
		}
		case "select": {
			if (typeof raw !== "string") return {};
			const options = resolveSettingOptions(setting, { query, config });
			if (!options.some((option) => option.value === raw)) return {};
			if (setting.target === "options") {
				const preset = setting.preset?.[raw] ?? {};
				return { options: { [setting.key]: raw, ...preset } };
			}
			return {
				[setting.key]: raw,
			} as Partial<DashboardComponentConfig>;
		}
		case "toggle": {
			if (typeof raw !== "boolean") return {};
			return setting.target === "options"
				? { options: { [setting.key]: raw } }
				: ({
						[setting.key]: raw,
					} as Partial<DashboardComponentConfig>);
		}
		case "columns": {
			if (!Array.isArray(raw)) return {};
			const values = raw.filter(
				(value): value is string =>
					typeof value === "string" && value.trim().length > 0,
			);
			return setting.target === "options"
				? optionPatch(setting.key, values.join(",") || undefined)
				: {};
		}
		case "arrange": {
			const normalized = normalizeArrange(
				raw,
				columnsForObject(setting.object),
				setting.object,
			);
			// An empty spec removes the key so the component falls back to its default.
			return optionPatch(setting.key, serializeArrange(normalized));
		}
		case "target": {
			// The picker is the only writer; validity is checked at execution time.
			if (typeof raw !== "string") return {};
			const trimmed = raw.trim();
			return setting.target === "options"
				? optionPatch(setting.key, trimmed || undefined)
				: ({
						[setting.key]: trimmed || undefined,
					} as Partial<DashboardComponentConfig>);
		}
		case "color": {
			if (!isSafeColor(raw)) return {};
			return setting.target === "options"
				? { options: { [setting.key]: raw } }
				: ({
						[setting.key]: raw,
					} as Partial<DashboardComponentConfig>);
		}
	}
}

export const MIN_COMPONENT_W = 2;
export const MIN_COMPONENT_H = 1;
export const MAX_COMPONENT_W = 12;
/** Global hard cap (24 rows ≈ 2004px); components may declare a lower cap. */
export const MAX_COMPONENT_H = 24;

export const DEFAULT_SIZE_BOUNDS: SizeBounds = {
	minW: MIN_COMPONENT_W,
	maxW: MAX_COMPONENT_W,
	minH: MIN_COMPONENT_H,
	maxH: MAX_COMPONENT_H,
};

export function clampSize(
	w: number | undefined,
	h: number | undefined,
	bounds: SizeBounds = DEFAULT_SIZE_BOUNDS,
): { w: number; h: number } {
	return {
		w: Math.min(bounds.maxW, Math.max(bounds.minW, w ?? 3)),
		h: Math.min(bounds.maxH, Math.max(bounds.minH, h ?? 2)),
	};
}

export function boundsForSizeOverride(
	override?: Partial<SizeBounds>,
): SizeBounds {
	return { ...DEFAULT_SIZE_BOUNDS, ...override };
}

export class ComponentRegistry {
	private definitions = new Map<string, ComponentDefinition>();

	register(definition: ComponentDefinition): void {
		this.definitions.set(definition.type, definition);
	}

	get(type: string): ComponentDefinition | undefined {
		return this.definitions.get(type);
	}

	list(): ComponentDefinition[] {
		return [...this.definitions.values()];
	}

	/** Unknown types render a placeholder card instead of breaking the panel. */
	placeholder(el: HTMLElement, type: string): void {
		el.createDiv({
			cls: "ioto-dashboard-card-placeholder",
			text: t("COMPONENT_UNKNOWN_PLACEHOLDER", [type]),
		});
	}
}

/** Resolves the size bounds declared by a component type, defaulting to global. */
export function boundsForType(
	registry: ComponentRegistry,
	type: string,
): SizeBounds {
	return boundsForSizeOverride(registry.get(type)?.size);
}
