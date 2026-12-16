import type { QueryDefinition, QueryTarget } from "../query/types";
import type {
	ComponentDefinition,
	SizeBounds,
	TargetPickerKind,
} from "./registry";
import type { DashboardComponentConfig, DashboardTheme } from "./types";

export type InspectorHost = "auto" | "sidebar" | "inline";

export type InspectorFocus = "title" | "first" | "name" | "layout";

export type InspectorSelection =
	| { kind: "component"; leafId: string; pageId: string; componentId: string }
	| { kind: "page"; leafId: string; pageId: string }
	| { kind: "pages"; leafId: string; dashboardId: string };

export interface ComponentInspectorTarget {
	kind: "component";
	pageName: string;
	index: number;
	total: number;
	/** Container id the component lives in; `null` at page level. */
	parentId: string | null;
	depth: number;
	/** True when the page has at least one page-level container. */
	hasContainers: boolean;
	config: Readonly<DashboardComponentConfig>;
	/** `undefined` = unregistered type (renders "unknown component", read-only). */
	definition: ComponentDefinition | undefined;
	bounds: SizeBounds;
	defaults: { w: number; h: number };
}

export interface PageInspectorTarget {
	kind: "page";
	pageId: string;
	pageName: string;
	dashboardName: string;
	index: number;
	total: number;
	componentCount: number;
	columns: 12 | 24;
	rowHeight: number;
	gap: number;
	canDelete: boolean;
	/** Parent page id; `null` for a top-level page. */
	parentId: string | null;
	/** Candidate parents: top-level pages of this dashboard except itself. */
	parentOptions: Array<{ id: string; name: string }>;
	/** False when the page has subpages (it cannot move under another page). */
	canSetParent: boolean;
	/** `parent / page` breadcrumb for subpages; `null` at the top level. */
	parentPath: string | null;
	/** Page-level theme override; `undefined` when the page follows the dashboard. */
	theme?: DashboardTheme;
	/** Dashboard-level theme the page inherits when it has no own theme. */
	inheritedTheme?: DashboardTheme;
}

export interface DashboardPagesInspectorTarget {
	kind: "pages";
	dashboardId: string;
	dashboardName: string;
	activePageId: string;
	/** Dashboard-level theme tokens shared by all pages of this dashboard. */
	dashboardTheme?: DashboardTheme;
	pages: Array<{
		id: string;
		name: string;
		parentId: string | null;
		componentCount: number;
		isActive: boolean;
		canDelete: boolean;
	}>;
}

export type InspectorTarget =
	| ComponentInspectorTarget
	| PageInspectorTarget
	| DashboardPagesInspectorTarget;

interface InspectorControllerBase {
	/** The canvas view that made the selection; used to scope `clear()`. */
	leafId: string;
	isEditable(): boolean;
	getTarget(): InspectorTarget | null;
}

export interface ComponentInspectorController extends InspectorControllerBase {
	kind: "component";
	getTarget(): ComponentInspectorTarget | null;
	listQueries(): QueryDefinition[];
	queriesVersion(): number;
	patch(patch: Partial<DashboardComponentConfig>): void;
	stepSize(axis: "w" | "h", direction: -1 | 1): void;
	resetSize(): void;
	/** 容器专用：按内容一次性换算高度。 */
	fitHeight(): void;
	move(offset: -1 | 1): void;
	duplicate(): void;
	moveTo(): void;
	/** Opens the container picker for the selected page-level component. */
	moveIntoContainer(): void;
	/** Pulls the selected child back onto the page. */
	moveOutOfContainer(): void;
	/** Removes the selected container frame, keeping its children. */
	dissolveContainer(): void;
	remove(): void;
	openPageSettings(): void;
	/** 打开对应选择器，选中后由视图写回该 setting.key。 */
	pickTarget(picker: TargetPickerKind, key: string): void;
	/** 目标值的只读展示文案；空值返回空串。 */
	describeTarget(picker: TargetPickerKind, value: string): string;
	/** 打开当前查询的编辑器；内置/旧版查询由视图层复制后再编辑。 */
	editQuery(query: QueryDefinition): void;
	/** 以指定 target 新建查询，保存成功后由视图层决定是否采纳。 */
	createQuery(target: QueryTarget): void;
}

export interface PageInspectorController extends InspectorControllerBase {
	kind: "page";
	getTarget(): PageInspectorTarget | null;
	renamePage(name: string): void;
	duplicatePage(): void;
	exportPage(): void;
	setPageLayout(columns: 12 | 24, rowHeight: number, gap: number): void;
	setPageTheme(theme: DashboardTheme): void;
	setPageParent(parentId: string | null): void;
	removePage(): void;
}

export interface PagesInspectorController extends InspectorControllerBase {
	kind: "pages";
	getTarget(): DashboardPagesInspectorTarget | null;
	switchPage(pageId: string): void;
	setDashboardTheme(theme: DashboardTheme): void;
	createPage(): void;
	importPage(): void;
	/** Creates an empty page under `pageId` and switches to it. */
	createSubpage(pageId: string): void;
	duplicatePage(pageId: string): void;
	exportPage(pageId: string): void;
	renamePage(pageId: string): void;
	removePage(pageId: string): void;
	setPageParent(pageId: string, parentId: string | null): void;
	/** Opens the page picker for 「移动到…」. */
	pickParent(pageId: string): void;
	/** `mode: "index"` targets a position; `"step"` moves by ±1. */
	movePage(pageId: string, target: number, mode: "index" | "step"): void;
}

export type InspectorController =
	| ComponentInspectorController
	| PageInspectorController
	| PagesInspectorController;

export interface InspectorState {
	kind: "component";
	editable: boolean;
	target: ComponentInspectorTarget;
	queries: QueryDefinition[];
	queriesVersion: number;
	focus: InspectorFocus | null;
}

export interface PageInspectorState {
	kind: "page";
	editable: boolean;
	target: PageInspectorTarget;
	focus: InspectorFocus | null;
}

export interface PagesInspectorState {
	kind: "pages";
	editable: boolean;
	target: DashboardPagesInspectorTarget;
	focus: InspectorFocus | null;
}

export type InspectorSnapshot =
	| Omit<InspectorState, "focus">
	| Omit<PageInspectorState, "focus">
	| Omit<PagesInspectorState, "focus">;

export function resolveInspectorHost(
	host: InspectorHost,
	isMobile: boolean,
): "sidebar" | "inline" {
	if (host === "auto") return isMobile ? "inline" : "sidebar";
	return host;
}

/**
 * Session-only selection bus between a dashboard canvas and the inspector panel.
 * Last selection wins; nothing is persisted or written to the workspace layout.
 */
export class DashboardInspectorService {
	private selection: InspectorSelection | null = null;
	private controller: InspectorController | null = null;
	private pendingFocus: InspectorFocus | null = null;
	private listeners = new Set<() => void>();

	select(
		selection: InspectorSelection,
		controller: InspectorController,
		options?: { focus?: InspectorFocus },
	): void {
		this.selection = { ...selection };
		this.controller = controller;
		this.pendingFocus = options?.focus ?? null;
		this.notify();
	}

	/** Re-pushes the current target after the canvas re-rendered its data. */
	refresh(): void {
		if (!this.selection || !this.controller) return;
		if (!this.controller.getTarget()) {
			this.selection = null;
			this.controller = null;
			this.pendingFocus = null;
		}
		this.notify();
	}

	/** Without `leafId` clears everything; with it, only that canvas' selection. */
	clear(leafId?: string): void {
		if (leafId !== undefined && this.selection?.leafId !== leafId) return;
		const hadSelection = this.selection !== null;
		this.selection = null;
		this.controller = null;
		this.pendingFocus = null;
		if (hadSelection || leafId === undefined) this.notify();
	}

	consumeFocus(): InspectorFocus | null {
		const focus = this.pendingFocus;
		this.pendingFocus = null;
		return focus;
	}

	current(): {
		selection: InspectorSelection;
		controller: InspectorController;
	} | null {
		if (!this.selection || !this.controller) return null;
		return { selection: this.selection, controller: this.controller };
	}

	snapshot(): InspectorSnapshot | null {
		if (!this.selection || !this.controller) return null;
		const controller = this.controller;
		const target = controller.getTarget();
		if (!target) return null;
		if (controller.kind === "component" && target.kind === "component") {
			return {
				kind: "component",
				editable: controller.isEditable(),
				target,
				queries: controller.listQueries(),
				queriesVersion: controller.queriesVersion(),
			};
		}
		if (controller.kind === "page" && target.kind === "page") {
			return {
				kind: "page",
				editable: controller.isEditable(),
				target,
			};
		}
		if (controller.kind === "pages" && target.kind === "pages") {
			return {
				kind: "pages",
				editable: controller.isEditable(),
				target,
			};
		}
		return null;
	}

	subscribe(callback: () => void): () => void {
		this.listeners.add(callback);
		return () => {
			this.listeners.delete(callback);
		};
	}

	private notify(): void {
		for (const listener of [...this.listeners]) listener();
	}
}
