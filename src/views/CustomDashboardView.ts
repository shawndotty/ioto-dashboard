import {
	App,
	Component,
	ItemView,
	MarkdownRenderer,
	Menu,
	Notice,
	Platform,
	TAbstractFile,
	TFile,
	TFolder,
	ViewStateResult,
	WorkspaceLeaf,
	parseLinktext,
	parseYaml,
	setIcon,
	setTooltip,
} from "obsidian";
import { CUSTOM_DASHBOARD_VIEW_TYPE } from "../models/constants";
import type IotoDashboardPlugin from "../main";
import { t } from "../lang/helpers";
import { noteDisplayName, basenameOf } from "../data/note-source";
import {
	buildExportFileName,
	captureDashboardPageCanvas,
	clampExportScale,
	composePageHeader,
	copyCanvasToClipboard,
	copyCanvasViaElectron,
	DEFAULT_EXPORT_SCALE,
	readableTextColor,
	resolveExportBackground,
	saveCanvasToVault,
} from "../export";
import { createComponentRegistry } from "../dashboard/components";
import { dashboardRenderSignature } from "../dashboard/render-signature";
import { DataHub } from "../dashboard/data-hub";
import {
	baseViewChoices,
	extractBaseViews,
	hasBaseView,
	type BaseViewInfo,
} from "../dashboard/base-views";
import {
	MAX_CONTAINER_DEPTH,
	collectComponentIds,
	containsComponent,
	findComponentLocation,
} from "../dashboard/hierarchy";
import { uniqueId } from "../dashboard/schema";
import {
	captureComponentConfig,
	sanitizePastedConfig,
} from "../dashboard/component-clipboard";
import {
	datasetKey,
	type DataObject,
	type Dataset,
	type DatasetColumn,
} from "../dashboard/dataset/types";
import { collectPageRequests } from "../dashboard/request-plan";
import {
	THEME_CSS_VAR_NAMES,
	effectiveTheme,
	themeClassNames,
	themeCssVars,
} from "../dashboard/theme";
import {
	isComponentOmittedFromDom,
	isHiddenInMode,
	isHiddenOnNarrow,
} from "../dashboard/visibility";
import { columnsForArrange } from "../dashboard/dataset/columns";
import { objectForArrange } from "../dashboard/dataset/object";
import {
	arrangeFiltersActive,
	normalizeArrange,
	parseArrange,
	sameFilters,
	serializeArrange,
	type PresentationSpec,
} from "../dashboard/dataset/presentation";
import {
	CARD_HEADER_HEIGHT,
	effectiveContainerRowHeight,
	fitContainerRows,
	gridRowsUsed,
} from "../dashboard/container-layout";
import type {
	ComponentInspectorController,
	ComponentInspectorTarget,
	DashboardPagesInspectorTarget,
	InspectorFocus,
	InspectorSelection,
	PageInspectorController,
	PageInspectorTarget,
	PagesInspectorController,
} from "../dashboard/inspector-service";
import { resolveInspectorHost } from "../dashboard/inspector-service";
import {
	descendantsOf,
	groupOf,
	groupsOf,
	pagePath,
} from "../dashboard/page-tree";
import {
	dropIndex,
	dropIndexX,
	gridMetrics,
	insertionLine,
	pageMaxRows,
	pageMinRows,
	snapSize,
	stepSize,
	type CardRect,
	type GridMetrics,
} from "../dashboard/layout";
import {
	boundsForType,
	clampSize,
	queryTargetsFor,
	type ChartBucketPayload,
	type BaseMountResult,
	type ComponentDefinition,
	type ComponentRenderContext,
	type ComponentStatus,
	type SizeBounds,
	type TargetPickerKind,
} from "../dashboard/registry";
import {
	cardStyleVars,
	cardSurfaceOf,
	containerColumnsOf,
	containerVarsOf,
	titleHiddenInMode,
	zoomEnabledFor,
} from "../dashboard/style-settings";
import {
	PAGE_GAP_DEFAULT,
	PAGE_ROW_HEIGHT_DEFAULT,
	activeDashboard as activeDashboardOf,
	activePageOf,
	findDashboardForPage,
	type DashboardComponentConfig,
	type DashboardPage,
	type DashboardStoreData,
	type DashboardWorkspace,
} from "../dashboard/types";
import { metricKey, type MetricResult, type ProjectProgressGroup } from "../metrics/types";
import { QueryRepository } from "../query/repository";
import { queryEditMode } from "../query/manager";
import type { QueryDefinition, QueryTarget } from "../query/types";
import { ChartBucketModal } from "../ui/chart-bucket-modal";
import { ComponentPickerModal } from "../ui/component-picker";
import { ConfirmModal } from "../ui/ConfirmModal";
import { ContainerPickerModal, type ContainerTarget } from "../ui/container-picker";
import {
	ARRANGE_TOOL_CLASSES,
	mountCardToolsPanel,
	mountCardToolsToggle,
	type CardToolsPanelHandle,
} from "../dashboard/ui/card-tools";
import { buildArrangeEditor } from "../dashboard/ui/arrange-editor";
import {
	ComponentZoomModal,
	type ComponentZoomItem,
} from "../ui/component-zoom-modal";
import {
	DashboardManagerModal,
	uniqueDashboardName,
} from "../ui/dashboard-manager";
import { FolderContentsModal } from "../ui/folder-contents-modal";
import { PageNameModal } from "../ui/page-name-modal";
import { PagePickerModal, type PageTarget } from "../ui/page-picker";
import { armPointerDrag, bindPointerSession } from "../ui/pointer-session";
import { BaseFilePickerModal, BaseViewPickerModal } from "../ui/pickers/base-picker";
import { CommandPickerModal } from "../ui/pickers/command-picker";
import { NotePickerModal } from "../ui/pickers/note-picker";
import { ProjectTasksModal } from "../ui/project-tasks-modal";
import { parsePreviewLink } from "../ui/preview-target";
import { queryDisplayName, queryTargetLabel } from "../ui/query-labels";
import {
	QueryEditModal,
	QueryManagerModal,
	type QueryMutationResult,
} from "../ui/query-editor";
import {
	InspectorPanel,
	type InspectorPanelState,
} from "./components/InspectorPanel";

interface DropTarget {
	parentId: string | null;
	containerEl: HTMLElement | null;
	grid: HTMLElement;
	index: number;
}

/** 核心嵌入组件的最小形状（`embedRegistry` 无公共 d.ts，只声明用到的部分）。 */
interface CoreBaseEmbed extends Component {
	loadFile(): void;
}

interface CoreBaseEmbedContext {
	app: App;
	containerEl: HTMLElement;
	linktext: string;
	sourcePath: string;
	displayMode: boolean;
	showInline: boolean;
	depth: number;
}

/** Per-leaf, per-card presentation preview; filters stay here until saved. */
interface ArrangeSession {
	queryId: string;
	object: DataObject;
	columns: readonly DatasetColumn[];
	spec: PresentationSpec;
	/** Persisted defaults; group/sort edits rewrite this, filters wait for save. */
	saved: PresentationSpec;
	open: boolean;
	focusKey?: string;
	filtersDirty: boolean;
	refreshBody?: () => void;
	refreshBadge?: (active: boolean) => void;
}

function cloneArrangeSpec(spec: PresentationSpec): PresentationSpec {
	const next: PresentationSpec = { v: 1 };
	if (spec.group) next.group = spec.group;
	if (spec.sort) next.sort = { ...spec.sort };
	if (spec.filters && spec.filters.length > 0) {
		next.filters = spec.filters.map((filter) => ({ ...filter }));
	}
	return next;
}

type CoreBaseEmbedCreator = (
	ctx: CoreBaseEmbedContext,
	file: TFile,
	subpath: string,
) => CoreBaseEmbed | null;

export class CustomDashboardView extends ItemView {
	private store: DashboardStoreData | null = null;
	private leafDashboardId: string | null = null;
	private leafPageId: string | null = null;
	private storeSignature = "";
	private hub: DataHub | null = null;
	private registry = createComponentRegistry();
	private editMode = false;
	/** 导出重入锁：期间拒绝再次触发，避免离屏宿主叠加。 */
	isExporting = false;
	private isZenMode = false;
	private damaged = false;
	private unsubscribers: Array<() => void> = [];
	private interacting = false;
	private renderDeferred = false;
	private isNarrow = false;
	private resizeObserver: ResizeObserver | null = null;
	private dataVersion = 0;
	private queriesVersion = 0;
	private readonly leafId = `canvas:${Date.now().toString(36)}-${Math.random()
		.toString(36)
		.slice(2, 8)}`;
	private selectedComponentId: string | null = null;
	private undoButtonEl: HTMLButtonElement | null = null;
	private redoButtonEl: HTMLButtonElement | null = null;
	private readonly arrangeSessions = new Map<string, ArrangeSession>();
	/** 查看态被折叠的容器；仅会话内有效，重载/重开视图即复位。 */
	private readonly collapsedContainers = new Set<string>();
	private controller: ComponentInspectorController | null = null;
	private inspectorEl: HTMLElement | null = null;
	private inspector: InspectorPanel | null = null;
	private inspectorUnsubscribe: (() => void) | null = null;
	private toolbarEl: HTMLElement | null = null;
	private bannerEl: HTMLElement | null = null;
	private pagesEl: HTMLElement | null = null;
	private pagesScrollEl: HTMLElement | null = null;
	private pagesLiveEl: HTMLElement | null = null;
	private subpagesEl: HTMLElement | null = null;
	private subpagesScrollEl: HTMLElement | null = null;
	private subpagesToggleEl: HTMLElement | null = null;
	private subpagesSignature = "";
	private suppressPageTabClick = false;
	private pageTabDragGhost: HTMLElement | null = null;
	private emptyEl: HTMLElement | null = null;
	private gridEl: HTMLElement | null = null;
	private toolbarSignature = "";
	private pagesSignature = "";
	private dragGhost: HTMLElement | null = null;
	private dropTargetEl: HTMLElement | null = null;
	private dropIndicatorEl: HTMLElement | null = null;
	private dropHintEl: HTMLElement | null = null;
	private dropPreviewKey = "";
	private readonly dropRectCache = new Map<
		HTMLElement,
		{ scrollTop: number; rects: Map<string, CardRect> }
	>();
	private autoRepairKeys = new Set<string>();
	private renderFailures = new Set<string>();
	private baseEmbeds = new Map<string, { host: HTMLElement; embed?: Component }>();
	private baseMountSeq = new Map<string, number>();
	private visibilityTimer: number | null = null;
	private resizeOverlays: {
		ghost: HTMLElement;
		snap: HTMLElement;
	} | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: IotoDashboardPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return CUSTOM_DASHBOARD_VIEW_TYPE;
	}

	getDisplayText(): string {
		return (
			this.activeDashboard?.name ?? t("CUSTOM_DASHBOARD_TITLE")
		);
	}

	getIcon(): string {
		return "layout-dashboard";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ioto-custom-dashboard-view");
		this.resetShell();
		await this.loadStore();
		this.resolveLeafTargets();
		this.storeSignature = dashboardRenderSignature(this.store);

		this.hub = new DataHub({
			index: this.plugin.index,
			getQueries: () => this.queryRepository(),
			getIndexConfig: () => this.plugin.getIndexConfig(),
			getCustomFilters: () => this.plugin.settings.customFilters,
			getDisplayOptions: () => ({
				useFirstAliasAsNoteName:
					this.plugin.settings.useFirstAliasAsNoteName,
			}),
			snapshotStore: this.plugin.snapshotStore,
		});
		this.unsubscribers.push(
			this.hub.subscribe(() => {
				this.dataVersion += 1;
				this.requestRender();
			}),
		);
		this.unsubscribers.push(
			this.plugin.index.subscribe(() => this.hub?.scheduleRefresh()),
		);
		this.unsubscribers.push(
			this.plugin.dashboardRepository.onChange((store) =>
				this.handleStoreChange(store),
			),
		);
		// 进入视图强制读一次，覆盖「先开视图、桥文件后生成」；数据变化才重渲染。
		const aiSource = this.plugin.aiRunsSource;
		if (aiSource) {
			void aiSource.read();
			this.unsubscribers.push(
				aiSource.subscribe(() => {
					if (this.containerEl.isShown()) this.requestRender();
				}),
			);
		}
		const scheduleSource = this.plugin.aiScheduleSource;
		if (scheduleSource) {
			void scheduleSource.read();
			this.unsubscribers.push(
				scheduleSource.subscribe(() => {
					if (this.containerEl.isShown()) this.requestRender();
				}),
			);
		}
		this.registerEvent(
			this.app.workspace.on("layout-change", () => this.updateVisibility()),
		);
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () =>
				this.updateVisibility(),
			),
		);
		this.registerDomEvent(document, "visibilitychange", () =>
			this.updateVisibility(),
		);
		this.registerDomEvent(window, "focus", () => this.updateVisibility());
		this.observeContainerWidth();
		this.controller = this.createInspectorController();
		this.registerDomEvent(this.contentEl, "keydown", (event) => {
			if (event.key !== "Escape" || this.interacting) return;
			if (this.selectedComponentId || this.localSelection()) {
				this.clearSelection();
				return;
			}
			if (this.isZenMode) this.toggleZenMode();
		});
		this.render();
		this.updateVisibility();
	}

	async onClose(): Promise<void> {
		this.arrangeSessions.clear();
		this.destroyInlineInspector();
		this.plugin.inspectorService.clear(this.leafId);
		for (const unsubscribe of this.unsubscribers) unsubscribe();
		this.unsubscribers = [];
		if (this.visibilityTimer !== null) {
			window.clearTimeout(this.visibilityTimer);
			this.visibilityTimer = null;
		}
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.removeDragGhost();
		this.removePageTabGhost();
		this.removeResizeOverlays();
		this.teardownAllBaseEmbeds();
		this.hub?.destroy();
		this.hub = null;
	}

	private updateVisibility(): void {
		const visible = this.containerEl.isShown();
		this.hub?.setVisible(visible);
		if (visible) {
			void this.plugin.aiRunsSource?.read();
			void this.plugin.aiScheduleSource?.read();
		}
		if (visible || this.visibilityTimer !== null) return;
		// Layout events can fire before the element is attached; recheck once.
		this.visibilityTimer = window.setTimeout(() => {
			this.visibilityTimer = null;
			if (this.containerEl.isShown()) this.hub?.setVisible(true);
		}, 1500);
	}

	private async loadStore(): Promise<void> {
		// Reuse the startup snapshot when present; `null` means it was consumed by
		// a write, so fall back to reading `data.json` again.
		const result = await this.plugin.dashboardRepository.load(
			this.plugin.startupData ?? undefined,
		);
		this.store = result.store;
		this.damaged = result.damaged;
		if (result.damaged) {
			new Notice(t("DASHBOARD_STORE_DAMAGED"), 8000);
		}
	}

	private queryRepository(): QueryRepository {
		return new QueryRepository(
			this.plugin.settings.savedQueries,
			this.store?.queries ?? [],
			{
				inputFolder: this.plugin.settings.inputFolder,
				outputFolder: this.plugin.settings.outputFolder,
				taskFolder: this.plugin.settings.taskFolder,
				outcomeFolder: this.plugin.settings.outcomeFolder,
			},
		);
	}

	getState() {
		return {
			dashboardId:
				this.leafDashboardId ?? this.store?.activeDashboardId,
			pageId: this.leafPageId ?? undefined,
			isZenMode: this.isZenMode,
		};
	}

	async setState(state: unknown, result: ViewStateResult) {
		const s = (state ?? {}) as {
			activePageId?: unknown;
			dashboardId?: unknown;
			pageId?: unknown;
			isZenMode?: unknown;
		};
		if (typeof s.dashboardId === "string") {
			this.leafDashboardId = s.dashboardId;
		}
		if (typeof s.pageId === "string") {
			this.leafPageId = s.pageId;
		} else if (typeof s.activePageId === "string") {
			// Legacy layout state without a dashboard id.
			this.leafPageId = s.activePageId;
		}
		if (typeof s.isZenMode === "boolean") {
			this.isZenMode = s.isZenMode;
		}
		await super.setState(state, result);
		if (this.store) {
			this.resolveLeafTargets();
			this.render();
		}
	}

	private get activeDashboard(): DashboardWorkspace | undefined {
		if (!this.store) return undefined;
		return this.store.dashboards.find(
			(dashboard) => dashboard.id === this.leafDashboardId,
		);
	}

	private get activePage(): DashboardPage | undefined {
		const dashboard = this.activeDashboard;
		if (!dashboard) return undefined;
		const leafPage = this.leafPageId
			? dashboard.pages.find((page) => page.id === this.leafPageId)
			: undefined;
		return leafPage ?? activePageOf(dashboard);
	}

	/** 命令层用的查看态门控：编辑态下命令不可用，避开选中框 / 缩放手柄 / 拖放提示入图。 */
	get isEditMode(): boolean {
		return this.editMode;
	}

	/** 当前页在页签上显示的名字（不是工具栏 h2 的 dashboard 名）。 */
	get currentPageName(): string | undefined {
		return this.activePage?.name;
	}

	/**
	 * Picks the dashboard/page this leaf shows. Resolution order: the leaf's own
	 * dashboard (or the dashboard owning its legacy page) → global active
	 * dashboard; page: leaf page → dashboard `lastPageId` → first page.
	 */
	private resolveLeafTargets(): void {
		const store = this.store;
		if (!store) {
			this.leafDashboardId = null;
			this.leafPageId = null;
			return;
		}
		let dashboard = this.leafDashboardId
			? store.dashboards.find(
					(item) => item.id === this.leafDashboardId,
				)
			: undefined;
		if (!dashboard && this.leafPageId) {
			dashboard = findDashboardForPage(store, this.leafPageId);
		}
		if (!dashboard) dashboard = activeDashboardOf(store);
		this.leafDashboardId = dashboard?.id ?? null;
		this.leafPageId = this.pickPage(dashboard)?.id ?? null;
	}

	private pickPage(
		dashboard: DashboardWorkspace | undefined,
	): DashboardPage | undefined {
		if (!dashboard) return undefined;
		const current = this.leafPageId
			? dashboard.pages.find((page) => page.id === this.leafPageId)
			: undefined;
		if (current) return current;
		const last = dashboard.lastPageId
			? dashboard.pages.find((page) => page.id === dashboard.lastPageId)
			: undefined;
		return last ?? dashboard.pages[0];
	}

	private handleStoreChange(store: DashboardStoreData): void {
		const nextSignature = dashboardRenderSignature(store);
		if (nextSignature === this.storeSignature) return;
		this.store = store;
		this.storeSignature = nextSignature;
		this.resolveLeafTargets();
		this.render();
		this.refreshHeader();
	}

	private resetShell(): void {
		this.toolbarEl = null;
		this.bannerEl = null;
		this.pagesEl = null;
		this.pagesScrollEl = null;
		this.subpagesEl = null;
		this.subpagesScrollEl = null;
		this.subpagesToggleEl = null;
		this.emptyEl = null;
		this.gridEl = null;
		this.undoButtonEl = null;
		this.redoButtonEl = null;
		this.toolbarSignature = "";
		this.pagesSignature = "";
		this.subpagesSignature = "";
	}

	private render(): void {
		const scrollTop = this.contentEl.scrollTop;
		this.contentEl.addClass("ioto-custom-dashboard-view");
		this.ensureShell();
		this.contentEl.toggleClass("is-zen", this.isZenMode);
		this.contentEl.toggleClass("is-mobile", Platform.isMobile);
		this.applyTheme();
		this.syncToolbar();
		this.syncBanner();
		this.syncPagesBar();
		this.syncSubpagesBar();
		// Publish before cards so cached page switches hydrate results first.
		this.publishRequests();

		const page = this.activePage;
		if (!page || page.components.length === 0) {
			this.teardownAllBaseEmbeds();
			this.setEmptyVisible(true);
		} else {
			this.setEmptyVisible(false);
			const grid = this.ensureGrid();
			this.applyPageLayout(grid);
			this.syncCards(grid, page.components);
			// 只在顶层扫：容器里的卡片构建时其嵌套网格还没入 DOM。
			this.sweepBaseEmbeds();
		}

		this.contentEl.scrollTop = scrollTop;
		this.syncInspector();
	}

	private ensureShell(): void {
		if (!this.toolbarEl) {
			this.toolbarEl = this.contentEl.createDiv({
				cls: "ioto-dashboard-toolbar",
			});
		}
		if (!this.pagesEl) {
			this.pagesEl = this.contentEl.createDiv({
				cls: "ioto-dashboard-pages",
			});
			this.pagesScrollEl = this.pagesEl.createDiv({
				cls: "ioto-dashboard-pages-scroll",
				attr: { role: "tablist" },
			});
			this.pagesLiveEl = this.pagesEl.createDiv({
				cls: "ioto-visually-hidden",
				attr: { "aria-live": "polite" },
			});
			// Bound once: the scroll container persists and is only emptied.
			this.pagesScrollEl.addEventListener("keydown", (event) =>
				this.handlePagesKeydown(event),
			);
			const importPage = this.pagesEl.createEl("button", {
				cls: "ioto-dashboard-page-import clickable-icon",
				attr: { type: "button", "aria-label": t("TRANSFER_IMPORT_PAGE") },
			});
			setIcon(importPage, "download");
			setTooltip(importPage, t("TRANSFER_IMPORT_PAGE"));
			importPage.onClickEvent(() =>
				this.plugin.transfer.importPage(this.activeDashboard?.id),
			);
			const add = this.pagesEl.createEl("button", {
				cls: "ioto-dashboard-page-add clickable-icon",
				attr: { type: "button", "aria-label": t("PAGE_TABS_ADD") },
			});
			setIcon(add, "plus");
			setTooltip(add, t("PAGE_TABS_ADD"));
			add.onClickEvent(() => void this.createPage());
			const exit = this.pagesEl.createEl("button", {
				cls: "ioto-dashboard-zen-exit clickable-icon",
				attr: { type: "button", "aria-label": t("ZEN_MODE_OFF") },
			});
			setIcon(exit, "minimize");
			setTooltip(exit, t("ZEN_MODE_OFF"));
			exit.onClickEvent(() => this.toggleZenMode());
		}
		if (!this.subpagesEl) {
			this.subpagesEl = this.contentEl.createDiv({
				cls: "ioto-dashboard-subpages",
			});
			this.subpagesEl.hide();
			this.pagesEl?.insertAdjacentElement("afterend", this.subpagesEl);
			this.subpagesScrollEl = this.subpagesEl.createDiv({
				cls: "ioto-dashboard-subpages-scroll",
				attr: { role: "tablist" },
			});
			this.subpagesScrollEl.addEventListener("keydown", (event) =>
				this.handlePagesKeydown(event),
			);
			this.subpagesToggleEl = this.subpagesEl.createEl("button", {
				cls: "ioto-dashboard-subpages-toggle clickable-icon",
				attr: {
					type: "button",
					"aria-label": t("PAGE_SUBPAGES_MENU"),
					"aria-haspopup": "menu",
				},
			});
			setIcon(this.subpagesToggleEl, "chevron-down");
			setTooltip(this.subpagesToggleEl, t("PAGE_SUBPAGES_MENU"));
			this.subpagesToggleEl.onClickEvent((event) =>
				this.openSubpagesMenu(event),
			);
		}
	}

	private syncToolbar(): void {
		const dashboard = this.activeDashboard;
		const selected = this.editMode ? this.selectedToolbarComponent() : null;
		const selectedTitle = selected
			? this.titleOf(selected, this.registry.get(selected.type))
			: "";
		const signature = [
			this.editMode ? "edit" : "view",
			dashboard?.id ?? "",
			dashboard?.name ?? "",
			selected?.id ?? "",
			selectedTitle,
		].join("|");
		this.syncHistoryToolbarButtons();
		if (signature === this.toolbarSignature) return;
		this.toolbarSignature = signature;
		const toolbar = this.toolbarEl;
		if (!toolbar) return;
		toolbar.empty();
		this.undoButtonEl = null;
		this.redoButtonEl = null;

		const title = toolbar.createDiv({ cls: "ioto-dashboard-toolbar-title" });
		title.createEl("h2", {
			text: dashboard?.name ?? t("CUSTOM_DASHBOARD_TITLE"),
		});

		const manage = toolbar.createDiv({ cls: "ioto-dashboard-manage" });
		this.addIconToolbarButton(
			manage,
			"refresh-cw",
			t("DASHBOARD_REFRESH_ALL"),
			() => this.refreshAllSources(),
		);
		this.addIconToolbarButton(
			manage,
			"layout-template",
			t("TEMPLATE_CENTER_TITLE"),
			() => this.plugin.openTemplateCenter(this.activeDashboard?.id),
		);
		this.addIconToolbarButton(
			manage,
			"list-filter",
			t("DASHBOARD_MANAGE_QUERIES"),
			() => this.openQueryManager(),
		);
		this.addIconToolbarButton(
			manage,
			"layout-dashboard",
			t("DASHBOARD_MANAGER_TOOLTIP"),
			() => this.openDashboardManager(),
		);
		if (this.editMode) {
			this.addIconToolbarButton(
				manage,
				"layers",
				t("DASHBOARD_PAGES_TITLE"),
				() => this.openPagesPanel(),
			);
		}

		const actions = toolbar.createDiv({ cls: "ioto-dashboard-actions" });
		if (selected) {
			const selectedContext = actions.createDiv({
				cls: "ioto-dashboard-selected-context",
			});
			selectedContext.setAttr(
				"aria-label",
				t("DASHBOARD_SELECTED_COMPONENT"),
			);
			selectedContext.createSpan({
				cls: "ioto-dashboard-selected-title",
				text: selectedTitle,
			});
			this.addIconToolbarButton(
				selectedContext,
				"pencil",
				t("DASHBOARD_RENAME_COMPONENT"),
				() => this.selectComponent(selected.id, "title"),
			);
			this.addIconToolbarButton(
				selectedContext,
				"trash-2",
				t("DASHBOARD_CONFIG_REMOVE"),
				() => this.confirmRemove(selected.id),
				"ioto-dashboard-selected-remove",
			);
		}
		if (this.editMode) {
			this.undoButtonEl = this.addIconToolbarButton(
				actions,
				"undo-2",
				t("DASHBOARD_UNDO_EDIT"),
				() => this.undoEdit(),
				"ioto-dashboard-history-undo",
			);
			this.redoButtonEl = this.addIconToolbarButton(
				actions,
				"redo-2",
				t("DASHBOARD_REDO_EDIT"),
				() => this.redoEdit(),
				"ioto-dashboard-history-redo",
			);
			this.addToolbarButton(
				actions,
				"plus",
				t("DASHBOARD_ADD_COMPONENT"),
				() => this.openComponentPicker(),
				"mod-cta",
			);
		}
		this.addIconToolbarButton(
			actions,
			"more-horizontal",
			t("DASHBOARD_MANAGE_GROUP"),
			(event, button) => this.openManageMenu(event, button),
			"ioto-dashboard-manage-more",
		);
		this.addToolbarButton(
			actions,
			this.editMode ? "eye" : "pencil",
			this.editMode ? t("DASHBOARD_VIEW_MODE") : t("DASHBOARD_EDIT_MODE"),
			() => {
				this.editMode = !this.editMode;
				// Preview overrides never leak between view and edit modes.
				if (this.editMode) this.arrangeSessions.clear();
				this.render();
			},
		);
		if (!this.editMode) {
			this.addIconToolbarButton(
				actions,
				"maximize",
				t("ZEN_MODE_ON"),
				() => this.toggleZenMode(),
				"ioto-dashboard-zen-enter",
			);
		}
		this.syncHistoryToolbarButtons();
	}

	private syncHistoryToolbarButtons(): void {
		const canUndo = this.canUndoEdit();
		const canRedo = this.canRedoEdit();
		if (this.undoButtonEl) this.undoButtonEl.disabled = !canUndo;
		if (this.redoButtonEl) this.redoButtonEl.disabled = !canRedo;
	}

	canUndoEdit(): boolean {
		return this.editMode && this.plugin.dashboardRepository.canUndo();
	}

	canRedoEdit(): boolean {
		return this.editMode && this.plugin.dashboardRepository.canRedo();
	}

	private isTextInputFocused(): boolean {
		const active = this.contentEl.ownerDocument
			.activeElement as HTMLElement | null;
		if (!active || !this.contentEl.contains(active)) return false;
		return Boolean(
			active.closest(
				"input, textarea, select, [contenteditable='true']",
			),
		);
	}

	undoEdit(): void {
		if (!this.editMode || this.isTextInputFocused()) return;
		void (async () => {
			const store = await this.plugin.dashboardRepository.undo();
			if (!store) return;
			this.store = store;
			this.render();
		})();
	}

	redoEdit(): void {
		if (!this.editMode || this.isTextInputFocused()) return;
		void (async () => {
			const store = await this.plugin.dashboardRepository.redo();
			if (!store) return;
			this.store = store;
			this.render();
		})();
	}

	private openDashboardManager(): void {
		new DashboardManagerModal(this.app, {
			getStore: () => this.store,
			isOpen: (id) => this.plugin.isDashboardOpen(id),
			openCount: (id) => this.plugin.openDashboardCount(id),
			onOpen: (id) => {
				void this.plugin.activateCustomDashboard(id);
			},
			onCreate: async (name) => {
				const workspace = this.createDashboardWorkspace(name);
				this.store = await this.plugin.dashboardRepository.addDashboard(
					workspace,
				);
				await this.plugin.activateCustomDashboard(workspace.id);
				this.refreshHeader();
				return workspace.id;
			},
			onRename: async (id, name) => {
				this.store = await this.plugin.dashboardRepository.renameDashboard(
					id,
					name,
				);
				this.render();
				this.refreshHeader();
			},
			onDuplicate: async (id, name) => {
				const store =
					await this.plugin.dashboardRepository.duplicateDashboard(
						id,
						name,
					);
				this.store = store;
				const copy = store.dashboards[store.dashboards.length - 1];
				if (copy) {
					await this.plugin.activateCustomDashboard(copy.id);
				}
				this.refreshHeader();
				return copy?.id ?? null;
			},
			onExport: (id) => this.plugin.transfer.exportDashboard(id),
			onImport: (onImported) =>
				this.plugin.transfer.importDashboard(onImported),
			onDelete: async (id) => {
				const staleLeaves = this.plugin.getDashboardLeaves(id, {
					except: this.leaf,
				});
				const store =
					await this.plugin.dashboardRepository.removeDashboard(id);
				this.store = store;
				if (!store.dashboards.some((item) => item.id === id)) {
					this.plugin.detachLeaves(staleLeaves);
				}
				this.resolveLeafTargets();
				this.render();
				this.app.workspace.requestSaveLayout();
				this.refreshHeader();
			},
		},
		{
			layout: this.plugin.settings.modalLayout ?? "list",
			onLayoutChange: (layout) => {
				this.plugin.settings.modalLayout = layout;
				void this.plugin.saveSettings();
			},
		},
	).open();
	}

	private createDashboardWorkspace(name: string): DashboardWorkspace {
		const taken = new Set(
			this.store?.dashboards.map((dashboard) => dashboard.id) ?? [],
		);
		const base = `dashboard:${Date.now()}`;
		let id = base;
		let index = 2;
		while (taken.has(id)) id = `${base}-${index++}`;
		const pageId = this.uniquePageId();
		return {
			id,
			name,
			pages: [
				{
					id: pageId,
					name: t("PAGE_DEFAULT_NAME", ["1"]),
					components: [],
				},
			],
			lastPageId: pageId,
		};
	}

	private uniquePageId(): string {
		const taken = new Set(
			this.store?.dashboards.flatMap((dashboard) =>
				dashboard.pages.map((page) => page.id),
			) ?? [],
		);
		const base = `page:${Date.now()}`;
		let id = base;
		let index = 2;
		while (taken.has(id)) id = `${base}-${index++}`;
		return id;
	}

	/** The dashboard this leaf is bound to; used for open-or-focus matching. */
	getDashboardId(): string | null {
		return this.leafDashboardId;
	}

	private refreshHeader(): void {
		const leaf = this.leaf as WorkspaceLeaf & { updateHeader?: () => void };
		if (typeof leaf.updateHeader === "function") leaf.updateHeader();
	}

	private syncBanner(): void {
		if (!this.damaged) {
			this.bannerEl?.remove();
			this.bannerEl = null;
			return;
		}
		if (this.bannerEl) return;
		this.bannerEl = this.contentEl.createDiv({
			cls: "ioto-dashboard-banner",
			text: t("DASHBOARD_STORE_DAMAGED"),
		});
		this.toolbarEl?.insertAdjacentElement("afterend", this.bannerEl);
	}

	private setEmptyVisible(visible: boolean): void {
		if (!visible) {
			this.emptyEl?.remove();
			this.emptyEl = null;
			return;
		}
		this.gridEl?.remove();
		this.gridEl = null;
		if (this.emptyEl) return;
		const empty = this.contentEl.createDiv({ cls: "ioto-dashboard-empty" });
		this.emptyEl = empty;
		empty.createEl("h3", { text: t("DASHBOARD_EMPTY_TITLE") });
		empty.createEl("p", { text: t("DASHBOARD_EMPTY_DESC") });
		const button = empty.createEl("button", {
			text: t("DASHBOARD_ADD_COMPONENT"),
			cls: "mod-cta",
		});
		button.onClickEvent(() => this.openComponentPicker());
	}

	private ensureGrid(): HTMLElement {
		if (!this.gridEl) {
			this.gridEl = this.contentEl.createDiv({ cls: "ioto-dashboard-grid" });
			this.applyPageLayout(this.gridEl);
			this.gridEl.addEventListener("click", (event) => {
				if (event.target === this.gridEl) this.clearSelection();
			});
			// 查看态 + 桌面 only：右键页面空白区弹整页出图菜单（与卡片菜单互斥）。
			this.gridEl.addEventListener("contextmenu", (event) => {
				if (Platform.isMobile) return; // 手机沿用命令面板整页命令
				if (!this.canExportPageImage()) return; // 查看态 + activePage + gridEl + 有内容
				if (this.cardOwnerOf(event)) return; // 命中任意卡片/嵌套子卡 → 交给组件菜单
				const target = event.target as HTMLElement | null;
				if (
					target?.closest(
						"a, button, input, select, textarea, [contenteditable='true']",
					)
				) {
					return; // 让核心链接 / 控件菜单正常工作
				}
				event.preventDefault();
				const menu = new Menu();
				menu.addItem((item) =>
					item
						.setTitle(t("COMMAND_EXPORT_CANVAS_PAGE_IMAGE"))
						.setIcon("image")
						.onClick(() => void this.exportPageAsImage()),
				);
				menu.addItem((item) =>
					item
						.setTitle(t("COMMAND_COPY_CANVAS_PAGE_IMAGE"))
						.setIcon("clipboard")
						.onClick(() => void this.copyPageImageToClipboard()),
				);
				menu.showAtMouseEvent(event);
			});
		}
		return this.gridEl;
	}

	private applyPageLayout(grid: HTMLElement): void {
		const page = this.activePage;
		grid.style.setProperty(
			"--ioto-dashboard-columns",
			String(page?.columns === 24 ? 24 : 12),
		);
		grid.style.setProperty(
			"--ioto-dashboard-row-height",
			`${page?.rowHeight ?? PAGE_ROW_HEIGHT_DEFAULT}px`,
		);
		grid.style.setProperty(
			"--ioto-dashboard-gap",
			`${page?.gap ?? PAGE_GAP_DEFAULT}px`,
		);
		this.applyTheme(grid);
	}

	private activeTheme() {
		return effectiveTheme(
			this.activeDashboard?.theme,
			this.activePage?.theme,
		);
	}

	/** Writes resolved theme tokens to the content root and the page grid. */
	private applyTheme(grid: HTMLElement | null = this.gridEl): void {
		const theme = this.activeTheme();
		const vars = themeCssVars(theme);
		const classes = themeClassNames(theme);
		for (const element of [this.contentEl, grid]) {
			if (!element) continue;
			for (const name of THEME_CSS_VAR_NAMES) {
				element.style.removeProperty(name);
			}
			for (const name of ["has-theme-bg", "has-theme-accent", "has-theme-card-bg"]) {
				element.removeClass(name);
			}
			for (const name of classes) element.addClass(name);
			for (const [name, value] of Object.entries(vars)) {
				element.style.setProperty(name, value);
			}
		}
	}

	/** Page grid row gap; falls back to the CSS default when unreadable. */
	private pageGridRowGap(): number {
		const grid = this.ensureGrid();
		const value = Number.parseFloat(
			grid.ownerDocument.defaultView?.getComputedStyle(grid).rowGap ?? "",
		);
		return Number.isFinite(value) && value >= 0 ? value : 12;
	}

	private syncPagesBar(): void {
		const pages = this.activeDashboard?.pages ?? [];
		const groups = groupsOf(pages);
		const activeId = this.activePage?.id ?? "";
		const activeGroupId = groupOf(pages, activeId)?.page.id ?? "";
		const signature = [
			this.editMode ? "edit" : "view",
			activeId,
			groups
				.map((group) =>
					[
						`${group.page.id}:${group.page.name}`,
						...group.children.map(
							(child) => `${child.id}:${child.name}`,
						),
					].join(","),
				)
				.join("|"),
		].join("#");
		if (signature === this.pagesSignature) return;
		this.pagesSignature = signature;
		const strip = this.pagesScrollEl;
		if (!strip) return;
		strip.empty();
		const total = groups.length;
		groups.forEach((group, index) => {
			const page = group.page;
			const active = page.id === activeGroupId;
			const tab = strip.createDiv({
				cls: `ioto-dashboard-page-tab${active ? " is-active" : ""}`,
				attr: {
					role: "tab",
					tabindex: active ? "0" : "-1",
					"aria-selected": page.id === activeId ? "true" : "false",
					"aria-posinset": String(index + 1),
					"aria-setsize": String(total),
					"data-page-id": page.id,
					...(group.children.length > 0
						? { "aria-expanded": "true" }
						: {}),
				},
			});
			tab.createSpan({
				cls: "ioto-dashboard-page-tab-label",
				text: page.name,
			});
			if (group.children.length > 0) {
				const chevron = tab.createSpan({
					cls: "ioto-dashboard-page-tab-chevron",
					attr: { "aria-hidden": "true" },
				});
				setIcon(chevron, "chevron-down");
			}
			tab.onClickEvent(() => {
				if (this.suppressPageTabClick) {
					this.suppressPageTabClick = false;
					return;
				}
				if (this.editMode && !Platform.isMobile) {
					this.openPageSettings(page);
					return;
				}
				this.switchPage(page.id);
			});
			if (Platform.isMobile) {
				tab.addEventListener("dblclick", () => {
					if (!this.editMode) return;
					this.openPageSettings(page, "name");
				});
			}
			if (this.editMode) {
				if (!Platform.isMobile) {
					tab.setAttr("title", t("PAGE_SETTINGS_TITLE"));
					tab.addEventListener("pointerdown", (event) => {
						// Tools inside the tab must keep their own click semantics.
						if ((event.target as HTMLElement | null)?.closest("button")) {
							return;
						}
						this.armPageTabDrag(tab, page, event);
					});
					tab.addEventListener("contextmenu", (event) => {
						if ((event.target as HTMLElement | null)?.closest("button")) {
							return;
						}
						event.preventDefault();
						this.openPageContextMenu(event, page);
					});
				}
				this.renderPageTabTools(tab, page);
			}
		});
	}

	private syncSubpagesBar(): void {
		const pages = this.activeDashboard?.pages ?? [];
		const activeId = this.activePage?.id ?? "";
		const group = groupOf(pages, activeId);
		const children = group?.children ?? [];
		const signature = [
			this.editMode ? "edit" : "view",
			activeId,
			children.map((page) => `${page.id}:${page.name}`).join("|"),
		].join("#");
		if (signature === this.subpagesSignature) return;
		this.subpagesSignature = signature;
		const root = this.subpagesEl;
		const strip = this.subpagesScrollEl;
		if (!root || !strip) return;
		strip.empty();
		if (children.length === 0) {
			root.hide();
			return;
		}
		root.show();
		const total = children.length;
		children.forEach((page, index) => {
			const active = page.id === activeId;
			const tab = strip.createDiv({
				cls: `ioto-dashboard-subpage-tab${active ? " is-active" : ""}`,
				attr: {
					role: "tab",
					tabindex: active ? "0" : "-1",
					"aria-selected": active ? "true" : "false",
					"aria-posinset": String(index + 1),
					"aria-setsize": String(total),
					"data-page-id": page.id,
				},
			});
			tab.createSpan({ text: page.name });
			tab.onClickEvent(() => {
				if (this.suppressPageTabClick) {
					this.suppressPageTabClick = false;
					return;
				}
				if (this.editMode && !Platform.isMobile) {
					this.openPageSettings(page);
					return;
				}
				this.switchPage(page.id);
			});
			if (!this.editMode || Platform.isMobile) return;
			tab.addEventListener("pointerdown", (event) => {
				if ((event.target as HTMLElement | null)?.closest("button")) {
					return;
				}
				this.armPageTabDrag(tab, page, event, strip);
			});
			tab.addEventListener("contextmenu", (event) => {
				event.preventDefault();
				this.openPageContextMenu(event, page);
			});
		});
	}

	private openSubpagesMenu(event: MouseEvent): void {
		const pages = this.activeDashboard?.pages ?? [];
		const group = groupOf(pages, this.activePage?.id ?? "");
		if (!group || group.children.length === 0) return;
		const menu = new Menu();
		for (const child of group.children) {
			menu.addItem((item) => {
				item.setTitle(child.name).onClick(() =>
					this.switchPage(child.id),
				);
				if (child.id === this.activePage?.id) {
					item.setIcon("check");
				}
			});
		}
		if (event.detail > 0) {
			menu.showAtMouseEvent(event);
			return;
		}
		const rect = (event.target as HTMLElement).getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom });
	}

	private openPageContextMenu(event: MouseEvent, page: DashboardPage): void {
		if (!this.editMode || Platform.isMobile) return;
		const dashboard = this.activeDashboard;
		if (!dashboard) return;
		const pages = dashboard.pages;
		const hasChildren = descendantsOf(pages, page.id).length > 0;
		const menu = new Menu();
		if (!page.parentId) {
			menu.addItem((item) => {
				item.setTitle(t("PAGE_SUBPAGE_NEW"))
					.setIcon("corner-down-right")
					.onClick(() => void this.createPageWithParent(page.id));
			});
		}
		menu.addItem((item) => {
			item.setTitle(t("PAGE_SUBPAGE_MOVE_TO"))
				.setIcon("folder-symlink")
				.setDisabled(!page.parentId && hasChildren)
				.onClick(() => this.pickPageParent(page));
		});
		if (page.parentId) {
			menu.addItem((item) => {
				item.setTitle(t("PAGE_SUBPAGE_MOVE_OUT"))
					.setIcon("corner-up-left")
					.onClick(() => void this.applyPageParent(page.id, null));
			});
		}
		menu.addSeparator();
		menu.addItem((item) => {
			item.setTitle(t("TRANSFER_EXPORT_PAGE"))
				.setIcon("upload")
				.onClick(() =>
					this.plugin.transfer.exportPage(dashboard.id, page.id),
				);
		});
		if (event.detail > 0) {
			menu.showAtMouseEvent(event);
			return;
		}
		const rect = (event.target as HTMLElement).getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom });
	}

	private pickPageParent(page: DashboardPage): void {
		const pages = this.activeDashboard?.pages ?? [];
		const hasChildren = descendantsOf(pages, page.id).length > 0;
		if (!page.parentId && hasChildren) return;
		const candidates = pages
			.filter(
				(item) =>
					!item.parentId && item.id !== page.id && item.id !== page.parentId,
			)
			.map((item) => ({
				dashboard: this.activeDashboard!,
				page: item,
			}));
		if (candidates.length === 0) {
			new Notice(t("PICKER_NO_PAGES_FOUND"));
			return;
		}
		new PagePickerModal(
			this.app,
			candidates,
			(target) => void this.applyPageParent(page.id, target.page.id),
			{
				describe: (target) => this.describePagePath(target),
				placeholder: t("PAGE_MOVE_PICKER_PLACEHOLDER"),
			},
		).open();
	}

	private async applyPageParent(
		pageId: string,
		parentId: string | null,
	): Promise<void> {
		this.store = await this.plugin.dashboardRepository.setPageParent(
			pageId,
			parentId,
		);
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private describePagePath(target: PageTarget): string {
		const pages = target.dashboard.pages;
		const path = pagePath(pages, target.page.id);
		return [target.dashboard.name, ...path.map((page) => page.name)].join(
			" / ",
		);
	}

	private pageSiblingsOf(pageId: string): DashboardPage[] {
		const pages = this.activeDashboard?.pages ?? [];
		const page = pages.find((item) => item.id === pageId);
		if (!page) return [];
		if (page.parentId) {
			return groupOf(pages, page.id)?.children ?? [];
		}
		return pages.filter((item) => !item.parentId);
	}

	private handlePagesKeydown(event: KeyboardEvent): void {
		const inSubpages =
			event.currentTarget === this.subpagesScrollEl;
		const active = this.activePage;
		if (!active) return;
		const siblings = this.layerSiblings(active, inSubpages);
		if (siblings.length === 0) return;
		// The top strip keeps working while a subpage is active: it anchors on
		// the active subpage's parent page.
		const anchorId = inSubpages
			? active.id
			: (groupOf(
					this.activeDashboard?.pages ?? [],
					active.id,
				)?.page.id ?? active.id);
		const index = siblings.findIndex((page) => page.id === anchorId);
		if (index < 0) return;
		if (
			this.editMode &&
			!Platform.isMobile &&
			event.altKey &&
			(event.key === "ArrowLeft" || event.key === "ArrowRight")
		) {
			event.preventDefault();
			void this.moveActivePage(
				event.key === "ArrowLeft" ? -1 : 1,
				inSubpages,
			);
			return;
		}
		let next: number;
		switch (event.key) {
			case "ArrowRight":
				next = (index + 1) % siblings.length;
				break;
			case "ArrowLeft":
				next = (index - 1 + siblings.length) % siblings.length;
				break;
			case "Home":
				next = 0;
				break;
			case "End":
				next = siblings.length - 1;
				break;
			default:
				return;
		}
		const target = siblings[next];
		if (!target) return;
		event.preventDefault();
		this.switchPage(target.id);
		this.focusPageTab(target.id);
	}

	private layerSiblings(
		page: DashboardPage,
		inSubpages: boolean,
	): DashboardPage[] {
		const pages = this.activeDashboard?.pages ?? [];
		if (inSubpages) {
			return page.parentId
				? (groupOf(pages, page.id)?.children ?? [])
				: [];
		}
		return pages.filter((item) => !item.parentId);
	}

	private focusPageTab(pageId: string): void {
		const escaped = CSS.escape(pageId);
		const selector = `[role="tab"][data-page-id="${escaped}"]`;
		const tab =
			this.pagesScrollEl?.querySelector<HTMLElement>(selector) ??
			this.subpagesScrollEl?.querySelector<HTMLElement>(selector);
		tab?.focus();
		tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}

	private async moveActivePage(
		offset: -1 | 1,
		inSubpages = Boolean(this.activePage?.parentId),
	): Promise<void> {
		const page = this.activePage;
		if (!page) return;
		const siblings = this.layerSiblings(page, inSubpages);
		const moving = inSubpages
			? page
			: (groupOf(this.activeDashboard?.pages ?? [], page.id)?.page ??
				page);
		const index = siblings.findIndex((item) => item.id === moving.id);
		if (index < 0) return;
		const to = Math.min(
			siblings.length - 1,
			Math.max(0, index + offset),
		);
		if (to === index) return;
		this.store = await this.plugin.dashboardRepository.movePage(
			moving.id,
			to,
		);
		this.render();
		this.focusPageTab(moving.id);
		this.announcePageMove(moving.id);
	}

	private announcePageMove(pageId: string): void {
		const live = this.pagesLiveEl;
		const page = this.activeDashboard?.pages.find(
			(item) => item.id === pageId,
		);
		if (!live || !page) return;
		const siblings = this.layerSiblings(page, Boolean(page.parentId));
		const index = siblings.findIndex((item) => item.id === pageId);
		if (index < 0) return;
		live.setText(
			t("PAGE_MOVE_ANNOUNCE", [
				page.name,
				String(index + 1),
				String(siblings.length),
			]),
		);
	}

	private armPageTabDrag(
		tab: HTMLElement,
		page: DashboardPage,
		event: PointerEvent,
		strip: HTMLElement | null = this.pagesScrollEl,
	): void {
		armPointerDrag(tab, event, {
			onActivate: (startEvent) =>
				this.startPageTabDrag(tab, page, startEvent, strip),
		});
	}

	private startPageTabDrag(
		tab: HTMLElement,
		page: DashboardPage,
		startEvent: PointerEvent,
		strip: HTMLElement | null = this.pagesScrollEl,
	): void {
		if (!strip) return;
		// Guards the click that follows pointerup from opening page settings.
		this.suppressPageTabClick = true;
		startEvent.preventDefault();
		this.beginInteraction();
		try {
			tab.setPointerCapture(startEvent.pointerId);
		} catch {
			// Capture is best-effort; document listeners still receive moves.
		}
		const doc = tab.ownerDocument;
		const win = doc.defaultView ?? window;
		const reduceMotion =
			typeof win.matchMedia === "function" &&
			win.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const startX = startEvent.clientX;
		const startY = startEvent.clientY;
		const rect = tab.getBoundingClientRect();
		const ghost = tab.cloneNode(true) as HTMLElement;
		ghost.removeAttribute("data-page-id");
		ghost.removeAttribute("tabindex");
		ghost.setAttr("aria-hidden", "true");
		ghost.removeClass("is-active");
		ghost.addClass("ioto-custom-dashboard-view");
		ghost.addClass("ioto-dashboard-page-tab-ghost");
		ghost.style.left = `${rect.left}px`;
		ghost.style.top = `${rect.top}px`;
		ghost.style.width = `${rect.width}px`;
		ghost.style.height = `${rect.height}px`;
		doc.body.appendChild(ghost);
		this.pageTabDragGhost = ghost;
		tab.addClass("is-dragged");

		const pointer = { x: startX };
		let frame: number | null = null;
		let dirty = false;
		const tick = (): void => {
			frame = null;
			const scrolled = this.applyPageStripAutoScroll(strip, pointer.x);
			if (dirty || scrolled !== 0) {
				dirty = false;
				this.previewPageTabOrder(strip, tab, pointer.x, reduceMotion);
			}
			if (scrolled !== 0) frame = win.requestAnimationFrame(tick);
		};
		const schedule = (): void => {
			if (frame === null) frame = win.requestAnimationFrame(tick);
		};
		schedule();

		bindPointerSession(tab, startEvent.pointerId, {
			onMove: (moveEvent) => {
				pointer.x = moveEvent.clientX;
				ghost.style.transform = `translate3d(${
					moveEvent.clientX - startX
				}px, ${moveEvent.clientY - startY}px, 0)`;
				dirty = true;
				schedule();
			},
			onFinish: (cancelled) => {
				if (frame !== null) win.cancelAnimationFrame(frame);
				frame = null;
				win.setTimeout(() => {
					this.suppressPageTabClick = false;
				}, 0);
				this.removePageTabGhost();
				tab.removeClass("is-dragged");
				if (cancelled) {
					// Preview reordering mutated the strip; force a rebuild.
					this.pagesSignature = "";
					this.abortInteraction();
					return;
				}
				void this.commitPageTabOrder(page.id, strip);
			},
		});
	}

	private previewPageTabOrder(
		strip: HTMLElement,
		tab: HTMLElement,
		x: number,
		reduceMotion: boolean,
	): void {
		const tabs = Array.from(
			strip.querySelectorAll<HTMLElement>("[role='tab'][data-page-id]"),
		);
		const rects: CardRect[] = [];
		for (const element of tabs) {
			const rect = element.getBoundingClientRect();
			rects.push({
				id: element.dataset.pageId ?? "",
				top: rect.top,
				left: rect.left,
				width: rect.width,
				height: rect.height,
			});
		}
		const others = tabs.filter((element) => element !== tab);
		const reference =
			others[
				dropIndexX(rects, x, tab.dataset.pageId ?? "")
			] ?? null;
		if (tab.nextElementSibling === reference) return;
		if (reduceMotion) {
			strip.insertBefore(tab, reference);
			return;
		}
		this.flip(others, () => strip.insertBefore(tab, reference));
	}

	private applyPageStripAutoScroll(strip: HTMLElement, x: number): number {
		if (strip.scrollWidth <= strip.clientWidth + 1) return 0;
		const rect = strip.getBoundingClientRect();
		const edge = 24;
		let delta = 0;
		if (x < rect.left + edge) {
			delta = -Math.ceil((rect.left + edge - x) / 2);
		} else if (x > rect.right - edge) {
			delta = Math.ceil((x - (rect.right - edge)) / 2);
		}
		if (delta === 0) return 0;
		const before = strip.scrollLeft;
		strip.scrollLeft = before + delta;
		return strip.scrollLeft - before;
	}

	private async commitPageTabOrder(
		pageId: string,
		strip: HTMLElement | null = this.pagesScrollEl,
	): Promise<void> {
		const dashboard = this.activeDashboard;
		if (!dashboard) {
			this.abortInteraction();
			return;
		}
		const order = strip
			? Array.from(
					strip.querySelectorAll<HTMLElement>(
						"[role='tab'][data-page-id]",
					),
				)
					.map((element) => element.dataset.pageId ?? "")
					.filter(Boolean)
			: [];
		// Tab DOM order is the visible layer, so both branches pass a
		// layer-local index (group index or sibling index) to the repository.
		const toIndex = order.indexOf(pageId);
		const fromIndex = this.pageSiblingsOf(pageId).findIndex(
			(page) => page.id === pageId,
		);
		const changed =
			toIndex >= 0 && fromIndex >= 0 && toIndex !== fromIndex;
		if (changed) {
			this.store = await this.plugin.dashboardRepository.movePage(
				pageId,
				toIndex,
			);
		}
		const rendered = this.endInteraction();
		if (changed && !rendered) this.render();
		if (changed) this.announcePageMove(pageId);
	}

	private removePageTabGhost(): void {
		this.pageTabDragGhost?.remove();
		this.pageTabDragGhost = null;
	}

	private renderPageTabTools(tab: HTMLElement, page: DashboardPage): void {
		if (Platform.isMobile) {
			const layout = tab.createEl("button", {
				cls: "ioto-dashboard-page-tool ioto-dashboard-page-tool--layout",
				attr: { type: "button", "aria-label": t("PAGE_LAYOUT_TITLE") },
			});
			setIcon(layout, "layout-dashboard");
			setTooltip(layout, t("PAGE_LAYOUT_TITLE"));
			layout.onClickEvent((event) => {
				event.stopPropagation();
				this.openPageSettings(page, "layout");
			});
			const rename = tab.createEl("button", {
				cls: "ioto-dashboard-page-tool ioto-dashboard-page-tool--rename",
				attr: { type: "button", "aria-label": t("PAGE_RENAME") },
			});
			setIcon(rename, "pencil");
			setTooltip(rename, t("PAGE_RENAME"));
			rename.onClickEvent((event) => {
				event.stopPropagation();
				this.openRenamePage(page);
			});
			const duplicate = tab.createEl("button", {
				cls: "ioto-dashboard-page-tool ioto-dashboard-page-tool--duplicate",
				attr: { type: "button", "aria-label": t("PAGE_DUPLICATE") },
			});
			setIcon(duplicate, "copy");
			setTooltip(duplicate, t("PAGE_DUPLICATE"));
			duplicate.onClickEvent((event) => {
				event.stopPropagation();
				void this.duplicatePage(page);
			});
		}
		const remove = tab.createEl("button", {
			cls: "ioto-dashboard-page-tool ioto-dashboard-page-tool--delete is-danger",
			attr: { type: "button", "aria-label": t("PAGE_DELETE") },
		});
		setIcon(remove, "x");
		setTooltip(remove, t("PAGE_DELETE"));
		remove.onClickEvent((event) => {
			event.stopPropagation();
			this.confirmRemovePage(page);
		});
	}

	private switchPage(pageId: string): void {
		const dashboard = this.activeDashboard;
		if (!dashboard || pageId === this.activePage?.id) return;
		const local = this.localSelection();
		if (local?.kind !== "pages") this.clearSelection();
		const wasPageSettings = local?.kind === "page";
		this.leafPageId = pageId;
		if (wasPageSettings && this.editMode && !Platform.isMobile) {
			this.plugin.inspectorService.select(
				{ kind: "page", leafId: this.leafId, pageId },
				this.createPageInspectorController(pageId),
			);
		}
		this.render();
		if (wasPageSettings && this.editMode && !Platform.isMobile) {
			this.ensureInspectorHost();
		}
		this.app.workspace.requestSaveLayout();
		void this.plugin.dashboardRepository
			.setLastPage(dashboard.id, pageId)
			.then((store) => {
				// Do not advance storeSignature here: the broadcast may carry
				// changes this leaf has not rendered yet.
				this.store = store;
			});
	}

	/** 供插件激活入口精确落页；内部仍走 switchPage 的选择清理与持久化。 */
	showPage(pageId: string): void {
		this.switchPage(pageId);
	}

	/** Current binding for export commands and the manage menu. */
	getTransferTarget(): { dashboardId?: string; pageId?: string } {
		return {
			dashboardId: this.activeDashboard?.id,
			pageId: this.activePage?.id,
		};
	}

	/** 图片命令门控：仅查看态、须有当前页与可见内容。 */
	canExportPageImage(): boolean {
		return (
			!this.isEditMode &&
			!!this.activePage &&
			!!this.gridEl &&
			this.gridEl.scrollHeight > 0
		);
	}

	/** 命令入口：把当前页导出为 PNG 附件（写库内附件目录）。 */
	async exportPageAsImage(): Promise<void> {
		const captured = await this.captureForPageImage();
		if (!captured) return;
		try {
			const path = await saveCanvasToVault(
				this.app,
				captured.canvas,
				buildExportFileName(captured.name, new Date()),
				{},
			);
			new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_SAVED", [path]));
		} catch (error) {
			console.error("[ioto-dashboard] save exported image failed", error);
			new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_FAILED"));
		}
	}

	/** 命令入口：把当前页复制到系统剪贴板（恒 PNG），桌面失败回退 Electron 原生剪贴板。 */
	async copyPageImageToClipboard(): Promise<void> {
		const captured = await this.captureForPageImage();
		if (!captured) return;
		try {
			await copyCanvasToClipboard(captured.canvas);
			new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_COPIED"));
			return;
		} catch {
			// 落到 Electron 回退（桌面）；移动端同样会失败，最终给 Notice（不静默）。
		}
		if (await copyCanvasViaElectron(captured.canvas)) {
			new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_COPIED"));
			return;
		}
		new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_COPY_FAILED"));
	}

	/** 右键菜单入口：把单张卡片导出为 PNG 附件（写库内附件目录）。 */
	async exportComponentAsImage(
		config: DashboardComponentConfig,
		cardEl: HTMLElement,
	): Promise<void> {
		const captured = await this.captureForImage({
			targetEl: cardEl,
			title: this.titleOf(config, this.registry.get(config.type)),
			withHeader: false,
			generatingNotice: "NOTICE_EXPORT_COMPONENT_IMAGE_GENERATING",
			failNotice: "NOTICE_EXPORT_COMPONENT_IMAGE_FAILED",
		});
		if (!captured) return;
		try {
			const path = await saveCanvasToVault(
				this.app,
				captured.canvas,
				buildExportFileName(captured.name, new Date()),
				{},
			);
			new Notice(t("NOTICE_EXPORT_COMPONENT_IMAGE_SAVED", [path]));
		} catch (error) {
			console.error("[ioto-dashboard] save component image failed", error);
			new Notice(t("NOTICE_EXPORT_COMPONENT_IMAGE_FAILED"));
		}
	}

	/** 右键菜单入口：把单张卡片复制到系统剪贴板，桌面失败回退 Electron 原生剪贴板。 */
	async copyComponentImageToClipboard(
		config: DashboardComponentConfig,
		cardEl: HTMLElement,
	): Promise<void> {
		const captured = await this.captureForImage({
			targetEl: cardEl,
			title: this.titleOf(config, this.registry.get(config.type)),
			withHeader: false,
			generatingNotice: "NOTICE_EXPORT_COMPONENT_IMAGE_GENERATING",
			failNotice: "NOTICE_EXPORT_COMPONENT_IMAGE_FAILED",
		});
		if (!captured) return;
		try {
			await copyCanvasToClipboard(captured.canvas);
			new Notice(t("NOTICE_EXPORT_COMPONENT_IMAGE_COPIED"));
			return;
		} catch {
			// 落到 Electron 回退（桌面）。
		}
		if (await copyCanvasViaElectron(captured.canvas)) {
			new Notice(t("NOTICE_EXPORT_COMPONENT_IMAGE_COPIED"));
			return;
		}
		new Notice(t("NOTICE_EXPORT_COMPONENT_IMAGE_FAILED"));
	}

	/**
	 * 导出共用链：重入锁 → 生成中 Notice → 宽度 / 底色 / 倍率 → 光栅化 → 可选页眉标题带 →
	 * 逐条提示。完全不改实时 DOM：光栅化拍的是重建后的离屏克隆（含 `is-exporting` 瞬时态）。
	 * 页面链传 gridEl + withHeader:true；组件链传 cardEl + withHeader:false（不合成页眉，避免双标题）。
	 */
	private async captureForImage(opts: {
		targetEl: HTMLElement;
		title: string;
		withHeader: boolean;
		generatingNotice: Parameters<typeof t>[0];
		failNotice: Parameters<typeof t>[0];
	}): Promise<{
		canvas: HTMLCanvasElement;
		name: string;
	} | null> {
		if (this.isExporting) return null;
		this.isExporting = true;
		new Notice(t(opts.generatingNotice));
		try {
			const width = Math.max(
				1,
				Math.round(opts.targetEl.getBoundingClientRect().width),
			);
			// 是否来自放大层：放大态卡片同样由 createCard 渲染、走同一 contextmenu，
			// 用 closest 判定天然覆盖两个右键入口，无需分别处理。
			const fromZoom =
				opts.targetEl.closest(".ioto-dashboard-modal--component-zoom") !==
				null;
			// 放大态下卡片压在舞台的 --background-primary 上；沿 targetEl 解析底衬，修掉
			// 「网格态底 + 放大态卡背不一致时四周留白错色」。页面链与非放大组件链沿用 contentEl。
			const backgroundColor = resolveExportBackground(
				fromZoom ? opts.targetEl : this.contentEl,
			);
			const desiredScale = clampExportScale(DEFAULT_EXPORT_SCALE);

			const result = await captureDashboardPageCanvas(opts.targetEl, {
				width,
				desiredScale,
				backgroundColor,
				fromZoom,
			});
			const canvas = opts.withHeader
				? composePageHeader(result.canvas, {
						title: opts.title,
						backgroundColor,
						textColor: readableTextColor(backgroundColor),
						scale: result.scale,
					})
				: result.canvas;

			if (result.scale < desiredScale) {
				new Notice(
					t("NOTICE_EXPORT_DASHBOARD_IMAGE_SCALE_REDUCED", [
						String(result.scale),
					]),
				);
			}
			if (result.heightCapped) {
				new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_HEIGHT_CAPPED"));
			}
			if (result.partial) {
				new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_PARTIAL"));
			}

			return { canvas, name: opts.title };
		} catch (error) {
			console.error("[ioto-dashboard] capture image failed", error);
			new Notice(t(opts.failNotice));
			return null;
		} finally {
			this.isExporting = false;
		}
	}

	/** 页面链薄封装：保留空检查与门控文案，行为与参数化之前一致。 */
	private async captureForPageImage(): Promise<{
		canvas: HTMLCanvasElement;
		name: string;
	} | null> {
		const gridEl = this.gridEl;
		if (!gridEl || gridEl.scrollHeight <= 0) {
			new Notice(t("NOTICE_EXPORT_DASHBOARD_IMAGE_FAILED"));
			return null;
		}
		return this.captureForImage({
			targetEl: gridEl,
			title: this.currentPageName ?? "",
			withHeader: true,
			generatingNotice: "NOTICE_EXPORT_DASHBOARD_IMAGE_GENERATING",
			failNotice: "NOTICE_EXPORT_DASHBOARD_IMAGE_FAILED",
		});
	}

	toggleZenMode(): void {
		if (!this.isZenMode && this.editMode) {
			this.editMode = false;
			this.clearSelection();
		}
		this.isZenMode = !this.isZenMode;
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private async createPage(): Promise<void> {
		await this.createPageWithParent();
	}

	private async createPageWithParent(parentId?: string): Promise<void> {
		const dashboard = this.activeDashboard;
		if (!dashboard) return;
		const local = this.localSelection();
		if (local?.kind !== "pages") this.clearSelection();
		const taken = new Set(
			this.store?.dashboards.flatMap((item) =>
				item.pages.map((page) => page.id),
			) ?? [],
		);
		const base = `page:${Date.now()}`;
		let id = base;
		let index = 2;
		while (taken.has(id)) id = `${base}-${index++}`;
		const siblingNames = dashboard.pages
			.filter((page) => page.parentId === parentId)
			.map((page) => page.name);
		const page: DashboardPage = {
			id,
			name: uniqueDashboardName(
				t("PAGE_DEFAULT_NAME", [String(siblingNames.length + 1)]),
				siblingNames,
			),
			components: [],
		};
		if (parentId) page.parentId = parentId;
		this.store = await this.plugin.dashboardRepository.addPage(
			dashboard.id,
			page,
		);
		this.leafPageId = id;
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	private async duplicatePage(page: DashboardPage): Promise<void> {
		const dashboard = this.activeDashboard;
		if (!dashboard) return;
		const suffix = t("DASHBOARD_COMPONENT_COPY_SUFFIX");
		const base = page.name.endsWith(suffix.trim())
			? page.name
			: `${page.name}${suffix}`;
		const name = uniqueDashboardName(
			base,
			dashboard.pages.map((item) => item.name),
		);
		const result = await this.plugin.dashboardRepository.duplicatePage(
			page.id,
			name,
		);
		if (!result) return;
		this.store = result.store;
		this.switchPage(result.pageId);
		new Notice(t("PAGE_DUPLICATED", [name]));
	}

	private openRenamePage(page: DashboardPage): void {
		new PageNameModal(this.app, page.name, (name) => {
			void (async () => {
				this.store = await this.plugin.dashboardRepository.renamePage(
					page.id,
					name,
				);
				this.render();
			})();
		}).open();
	}

	private confirmRemovePage(page: DashboardPage): void {
		const dashboard = this.activeDashboard;
		if (!dashboard) return;
		const descendants = descendantsOf(dashboard.pages, page.id);
		const remaining =
			dashboard.pages.length - 1 - descendants.length;
		if (remaining <= 0) {
			new Notice(t("PAGE_LAST_CANNOT_DELETE"));
			return;
		}
		const message =
			descendants.length > 0
				? t("PAGE_DELETE_SUBPAGES_MSG", [
						page.name,
						String(page.components.length),
						String(descendants.length),
					])
				: t("PAGE_DELETE_MSG", [
						page.name,
						String(page.components.length),
					]);
		new ConfirmModal(
			this.app,
			t("PAGE_DELETE_TITLE"),
			message,
			() => {
				void (async () => {
					const removed = new Set([
						page.id,
						...descendants.map((item) => item.id),
					]);
					this.store =
						await this.plugin.dashboardRepository.removePage(page.id);
					const selection = this.localSelection();
					if (
						selection?.kind === "page" &&
						removed.has(selection.pageId)
					) {
						this.plugin.inspectorService.clear(this.leafId);
					}
					if (this.leafPageId && removed.has(this.leafPageId)) {
						this.leafPageId =
							activePageOf(this.activeDashboard)?.id ?? null;
					}
					this.render();
					this.app.workspace.requestSaveLayout();
				})();
			},
		).open();
	}

	private addToolbarButton(
		container: HTMLElement,
		icon: string,
		label: string,
		onClick: () => void,
		extraClass?: string,
	): void {
		const button = container.createEl("button", {
			cls: extraClass ? `clickable-icon ${extraClass}` : "clickable-icon",
			attr: { "aria-label": label, title: label },
		});
		button.createSpan({ cls: "ioto-button-label", text: label });
		button.setAttr("data-icon", icon);
		button.onClickEvent(onClick);
	}

	private addIconToolbarButton(
		container: HTMLElement,
		icon: string,
		label: string,
		onClick: (event: MouseEvent, button: HTMLButtonElement) => void,
		extraClass?: string,
	): HTMLButtonElement {
		const button = container.createEl("button", {
			cls: extraClass
				? `clickable-icon ioto-icon-button ${extraClass}`
				: "clickable-icon ioto-icon-button",
			attr: { type: "button", "aria-label": label },
		});
		setIcon(button, icon);
		setTooltip(button, label);
		button.onClickEvent((event) => onClick(event, button));
		return button;
	}

	private refreshAllSources(): void {
		this.hub?.refreshNow();
		void this.plugin.aiRunsSource?.tick();
		void this.plugin.aiScheduleSource?.tick();
	}

	private openManageMenu(
		event: MouseEvent,
		button: HTMLButtonElement,
	): void {
		const dashboard = this.activeDashboard;
		const page = this.activePage;
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_REFRESH_ALL"))
				.setIcon("refresh-cw")
				.onClick(() => this.refreshAllSources()),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("TEMPLATE_CENTER_TITLE"))
				.setIcon("layout-template")
				.onClick(() =>
					this.plugin.openTemplateCenter(this.activeDashboard?.id),
				),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_MANAGE_QUERIES"))
				.setIcon("list-filter")
				.onClick(() => this.openQueryManager()),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_MANAGER_TOOLTIP"))
				.setIcon("layout-dashboard")
				.onClick(() => this.openDashboardManager()),
		);
		menu.addSeparator();
		if (page && dashboard) {
			menu.addItem((item) =>
				item
					.setTitle(t("TRANSFER_EXPORT_PAGE"))
					.setIcon("upload")
					.onClick(() =>
						this.plugin.transfer.exportPage(dashboard.id, page.id),
					),
			);
		}
		menu.addItem((item) =>
			item
				.setTitle(t("TRANSFER_IMPORT_PAGE"))
				.setIcon("download")
				.onClick(() => this.plugin.transfer.importPage(dashboard?.id)),
		);
		if (dashboard) {
			menu.addItem((item) =>
				item
					.setTitle(t("TRANSFER_EXPORT_DASHBOARD"))
					.setIcon("layout-dashboard")
					.onClick(() =>
						this.plugin.transfer.exportDashboard(dashboard.id),
					),
			);
		}
		menu.addItem((item) =>
			item
				.setTitle(t("TRANSFER_IMPORT_DASHBOARD"))
				.setIcon("folder-input")
				.onClick(() => this.plugin.transfer.importDashboard()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t("TRANSFER_EXPORT_BACKUP"))
				.setIcon("archive")
				.onClick(() => this.plugin.transfer.exportBackup()),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("TRANSFER_RESTORE_BACKUP"))
				.setIcon("history")
				.onClick(() => this.plugin.transfer.restoreBackup()),
		);
		if (event.detail > 0) {
			menu.showAtMouseEvent(event);
			return;
		}
		const rect = button.getBoundingClientRect();
		menu.showAtPosition({ x: rect.right, y: rect.bottom });
	}

	private openCardMenu(
		event: MouseEvent,
		config: DashboardComponentConfig,
	): void {
		if (!this.editMode) return;
		const target = event.target as HTMLElement | null;
		if (
			target?.closest(
				"a, button, input, select, textarea, [contenteditable='true']",
			)
		) {
			return;
		}
		event.preventDefault();
		// duplicate/move 读取 selectedComponentId，先同步选中再打开菜单。
		this.selectComponent(config.id);
		const page = this.activePage;
		const location = page
			? findComponentLocation(page.components, config.id)
			: undefined;
		const depth = location?.depth ?? 0;
		const parentId = location?.parent?.id ?? null;
		const hasContainers =
			page?.components.some((item) => item.type === "container") ?? false;
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_RENAME_COMPONENT"))
				.setIcon("pencil")
				.onClick(() => this.selectComponent(config.id, "title")),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_DUPLICATE_COMPONENT"))
				.setIcon("copy")
				.onClick(() => void this.duplicateSelectedComponent()),
		);
		if (config.type !== "container" && this.registry.get(config.type)) {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_COPY_COMPONENT_CONFIG"))
					.setIcon("copy")
					.onClick(() => this.copyComponentConfig(config)),
			);
		}
		if (this.plugin.componentClipboard) {
			const intoContainer = config.type === "container" && depth === 0;
			menu.addItem((item) =>
				item
					.setTitle(
						t(
							intoContainer
								? "DASHBOARD_PASTE_CONFIG_INTO_CONTAINER"
								: "DASHBOARD_PASTE_COMPONENT_CONFIG",
						),
					)
					.setIcon("clipboard-paste")
					.onClick(() => void this.pasteComponentConfig()),
			);
		}
		if (depth === 0) {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_MOVE_COMPONENT"))
					.setIcon("folder-symlink")
					.onClick(() => void this.moveSelectedComponent()),
			);
		}
		if (depth === 0 && config.type !== "container" && hasContainers) {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_MOVE_INTO_CONTAINER"))
					.setIcon("panel-top-open")
					.onClick(() => void this.moveSelectedIntoContainer()),
			);
		}
		if (parentId !== null) {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_MOVE_OUT_OF_CONTAINER"))
					.setIcon("panel-top-close")
					.onClick(() => void this.moveSelectedOutOfContainer()),
			);
		}
		if (config.type === "container") {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_DISSOLVE_CONTAINER"))
					.setIcon("ungroup")
					.onClick(() => void this.dissolveSelectedContainer()),
			);
		}
		if ((config.children?.length ?? 0) > 0) {
			menu.addItem((item) =>
				item
					.setTitle(t("DASHBOARD_FIT_CONTENT_HEIGHT"))
					.setIcon("move-vertical")
					.onClick(() => void this.fitContainerHeight(config.id)),
			);
		}
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_RESET_SIZE"))
				.setIcon("maximize")
				.onClick(() => void this.resetComponentSize(config.id)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t("DASHBOARD_CONFIG_REMOVE"))
				.setIcon("trash-2")
				.onClick(() => this.confirmRemove(config.id)),
		);
		menu.showAtMouseEvent(event);
	}

	/**
	 * Reconciles the grid with the store: unchanged cards keep their DOM node,
	 * only changed or missing ones are rebuilt; order changes are minimal moves.
	 */
	private syncCards(
		grid: HTMLElement,
		components: readonly DashboardComponentConfig[],
		scope = "",
	): void {
		for (const overlay of Array.from(
			grid.querySelectorAll(
				".ioto-card-resize-ghost, .ioto-card-resize-snap, .ioto-drop-indicator, .ioto-drop-hint",
			),
		)) {
			overlay.remove();
		}
		for (const marked of Array.from(
			grid.querySelectorAll(".is-drop-target"),
		)) {
			marked.removeClass("is-drop-target");
		}
		const queries = this.queryRepository();
		const existing = new Map<string, HTMLElement>();
		for (const child of Array.from(grid.children)) {
			const element = child as HTMLElement;
			const id = element.dataset.componentId;
			if (id) existing.set(id, element);
		}
		const visible = components.filter(
			(config) => this.editMode || !isHiddenInMode(config, false),
		);
		const wanted = new Set(visible.map((config) => config.id));
		for (const [id, element] of existing) {
			if (wanted.has(id)) continue;
			element.remove();
			existing.delete(id);
		}
		const nodes: HTMLElement[] = [];
		for (const config of visible) {
			const signature = this.cardSignature(config);
			let element = existing.get(config.id);
			if (!element || element.dataset.cardSignature !== signature) {
				let next: HTMLElement;
				try {
					next = this.createCard(grid, config, queries, scope);
					this.renderFailures.delete(config.id);
				} catch (error) {
					if (!this.renderFailures.has(config.id)) {
						this.renderFailures.add(config.id);
						console.error(
							"IOTO Dashboard: card render failed",
							config.id,
							error,
						);
					}
					next = this.renderCardFallback(grid, config, error);
				}
				next.dataset.cardSignature = signature;
				if (element) element.replaceWith(next);
				else grid.appendChild(next);
				element = next;
				existing.set(config.id, element);
			}
			nodes.push(element);
		}
		for (let index = 0; index < nodes.length; index += 1) {
			const node = nodes[index];
			const current = grid.children[index] as HTMLElement | undefined;
			if (node && current !== node) {
				grid.insertBefore(node, current ?? null);
			}
		}
		this.syncSelectionClasses();
	}

	/** Rebuild triggers: config, edit state, data refresh and query edits. */
	private cardSignature(config: DashboardComponentConfig): string {
		const size = clampSize(config.w, config.h, this.boundsFor(config));
		// Queryless cards never rebuild on data/query versions (keeps editor focus).
		const queryless = this.registry.get(config.type)?.queryless === true;
		// Child changes rebuild the whole container (single-level reconciliation).
		const childSignature = (config.children ?? [])
			.map((child) => `${child.id}:${this.cardSignature(child)}`)
			.join(",");
		// AI Metrics 是 queryless，但数据来自桥文件而非 DataHub；把 generatedAt
		// 放进签名，数据源广播时卡片才会重建（其它 queryless 卡不受影响）。
		const aiRunsVersion = config.type.startsWith("ai-runs-")
			? String(this.plugin.aiRunsSource?.snapshotNow()?.generatedAt ?? "none")
			: "";
		// 定时任务看板的「现在」由分钟桶推进，必须单独进签名，否则过去/未来不会重排。
		const aiScheduleVersion =
			config.type === "ai-runs-schedule"
				? String(this.plugin.aiScheduleSource?.version() ?? "none")
				: "";
		return [
			config.type,
			aiRunsVersion,
			aiScheduleVersion,
			queryless ? "" : config.queryId,
			config.basis ?? "",
			config.view ?? "",
			config.measure ?? "",
			JSON.stringify(config.options ?? {}),
			String(config.limit ?? ""),
			config.title ?? "",
			String(size.w),
			String(size.h),
			this.editMode ? "edit" : "view",
			queryless ? "" : String(this.dataVersion),
			queryless ? "" : String(this.queriesVersion),
			childSignature,
		].join("|");
	}

	private titleOf(
		config: DashboardComponentConfig,
		definition: ComponentDefinition | undefined,
	): string {
		return (
			config.title ??
			(definition
				? t(definition.labelKey as Parameters<typeof t>[0])
				: config.type)
		);
	}

	private createCard(
		grid: HTMLElement,
		config: DashboardComponentConfig,
		queries: QueryRepository,
		scope = "",
	): HTMLElement {
		const definition = this.registry.get(config.type);
		const query = queries.get(config.queryId);
		const result = this.hub?.getResults().get(this.metricKeyOf(config));
		const card = grid.ownerDocument.createElement("div");
		card.addClass("ioto-dashboard-card");
		card.setAttr("data-component-id", config.id);
		const style = cardStyleVars(config.options);
		const bare = style.surface !== "card";
		card.dataset.componentType = config.type;
		card.toggleClass("is-surface-plain", style.surface === "plain");
		card.toggleClass("is-surface-flat", style.surface === "flat");
		card.toggleClass("is-surface-bare", bare);
		if (style.fg) card.style.setProperty("--ioto-card-fg", style.fg);
		if (style.bg) card.style.setProperty("--ioto-card-bg", style.bg);
		if (style.align) card.style.setProperty("--ioto-card-align", style.align);
		if (style.radius !== undefined) {
			card.style.setProperty("--ioto-card-radius", `${style.radius}px`);
		}
		if (style.padding !== undefined) {
			card.style.setProperty("--ioto-card-padding", `${style.padding}px`);
		}
		if (style.borderWidth !== undefined) {
			card.style.setProperty(
				"--ioto-card-border-width",
				`${style.borderWidth}px`,
			);
		}
		if (style.borderColor) {
			card.style.setProperty("--ioto-card-border-color", style.borderColor);
		}
		card.toggleClass("has-custom-fg", Boolean(style.fg));
		card.toggleClass("has-custom-bg", Boolean(style.bg));
		const size = clampSize(config.w, config.h, this.boundsFor(config));
		card.style.gridColumn = `span ${size.w}`;
		card.style.gridRow = `span ${size.h}`;
		card.toggleClass("is-hide-narrow", isHiddenOnNarrow(config));
		if (this.editMode && isHiddenInMode(config, true)) {
			return this.renderHiddenInEditPlaceholder(card, config, definition);
		}
		if (this.editMode) {
			card.addEventListener("click", (event) => {
				// Nested cards handle their own selection; the container ignores it.
				const owner = this.cardOwnerOf(event);
				if (owner && owner !== card) return;
				const target = event.target as HTMLElement | null;
				if (
					target?.closest(
						"button, .ioto-card-drag-handle, .ioto-card-resize-handle",
					)
				) {
					return;
				}
				this.selectComponent(config.id);
			});
		} else {
			// 预览态控件默认隐藏，触摸端点一次卡片让它们显现（不走 selectComponent，避免拉起 Inspector）。
			card.addEventListener("click", (event) => {
				const owner = this.cardOwnerOf(event);
				if (owner && owner !== card) return;
				this.revealCardTools(card);
			});
		}

		const hideTitle = titleHiddenInMode(
			config.options,
			this.editMode,
			definition?.acceptsChildren === true,
		);
		const containerCollapsible =
			!this.editMode &&
			config.type === "container" &&
			!hideTitle &&
			scope !== this.zoomScope;
		const collapsed =
			containerCollapsible && this.collapsedContainers.has(config.id);
		if (collapsed) card.addClass("is-collapsed");
		const header = card.createDiv({ cls: "ioto-dashboard-card-header" });
		header.toggleClass("is-title-overlay", hideTitle);
		card.toggleClass("is-title-hidden", hideTitle);
		if (this.editMode) {
			this.renderDragHandle(header, grid, card, config);
		}
		if (hideTitle) {
			// 预览态不设 aria-label：Obsidian 会据此在卡片下方居中弹出只含组件名的 Tooltip。
			if (this.editMode) {
				card.setAttr("aria-label", this.titleOf(config, definition));
			}
		} else if (this.editMode && bare) {
			// 裸表面编辑态不渲染标题，避免回流位移；可访问名落到卡片上。
			card.setAttr("aria-label", this.titleOf(config, definition));
		} else {
			header.createDiv({
				cls: "ioto-dashboard-card-title",
				text: this.titleOf(config, definition),
			});
			if (containerCollapsible) {
				this.renderCollapseButton(header, config, collapsed);
			}
		}
		if (this.editMode && !bare && config.type !== "container") {
			this.renderRenameButton(header, config);
			this.renderRemoveButton(header, config);
		}
		if (this.editMode) {
			card.addEventListener("contextmenu", (event) => {
				const owner = this.cardOwnerOf(event);
				if (owner && owner !== card) return;
				this.openCardMenu(event, config);
			});
		} else {
			// 查看态右键：导出 / 复制这张卡片（桌面 only；手机沿用命令面板整页命令）。
			card.addEventListener("contextmenu", (event) => {
				const owner = this.cardOwnerOf(event);
				if (owner && owner !== card) return; // 嵌套：子卡只弹子卡的菜单
				const target = event.target as HTMLElement | null;
				if (
					target?.closest(
						"a, button, input, select, textarea, [contenteditable='true']",
					)
				) {
					return; // 让核心链接 / 控件菜单正常工作
				}
				event.preventDefault();
				const menu = new Menu();
				menu.addItem((item) =>
					item
						.setTitle(t("DASHBOARD_EXPORT_COMPONENT_IMAGE"))
						.setIcon("image")
						.onClick(() => void this.exportComponentAsImage(config, card)),
				);
				menu.addItem((item) =>
					item
						.setTitle(t("DASHBOARD_COPY_COMPONENT_IMAGE"))
						.setIcon("clipboard")
						.onClick(
							() => void this.copyComponentImageToClipboard(config, card),
						),
				);
				if (config.type !== "container" && this.registry.get(config.type)) {
					menu.addItem((item) =>
						item
							.setTitle(t("DASHBOARD_COPY_COMPONENT_CONFIG"))
							.setIcon("copy")
							.onClick(() => this.copyComponentConfig(config)),
					);
				}
				// 放大按钮改为悬浮显现后，右键菜单补一个常驻入口保住可发现性。
				if (grid === this.gridEl && zoomEnabledFor(config)) {
					menu.addItem((item) =>
						item
							.setTitle(t("ACTION_ZOOM"))
							.setIcon("maximize")
							.onClick(() => this.openComponentZoom(config.id)),
					);
				}
				if (containerCollapsible) {
					menu.addItem((item) =>
						item
							.setTitle(
								t(
									collapsed
										? "CONTAINER_EXPAND"
										: "CONTAINER_COLLAPSE",
								),
							)
							.setIcon(
								collapsed ? "chevron-right" : "chevron-down",
							)
							.onClick(() =>
								this.toggleContainerCollapsed(config.id),
							),
					);
				}
				menu.showAtMouseEvent(event);
			});
		}

		// 放大入口只给顶层卡片：子卡随父容器一起放大（决策 1）。
		if (!this.editMode && grid === this.gridEl && zoomEnabledFor(config)) {
			this.renderZoomButton(header, config);
		}

		const body = card.createDiv({ cls: "ioto-dashboard-card-body" });
		if (this.editMode) {
			this.renderResizeHandle(card, grid, config);
		}
		if (definition?.acceptsChildren) {
			// Only the page level nests; a container inside a container stays flat.
			const depth =
				findComponentLocation(this.activePage?.components ?? [], config.id)
					?.depth ?? 0;
			if (depth < MAX_CONTAINER_DEPTH) {
				this.renderContainerBody(card, body, config, scope);
			}
		}
		if (!definition) {
			this.registry.placeholder(body, config.type);
			return card;
		}

		const datasetRequest = definition.toDatasetRequest?.(config, query);
		const dataset = datasetRequest
			? this.hub?.getDataset(datasetKey(datasetRequest))
			: undefined;
		const { status, messageKey, message } = this.statusOf(
			definition,
			query,
			result,
			dataset,
			config,
		);
		if (status === "loading") {
			body.createDiv({ cls: "ioto-loading", text: t("DASHBOARD_LOADING") });
			return card;
		}
		if (status === "error") {
			if (message) {
				this.renderCardError(body, message);
				return card;
			}
			body.createDiv({
				cls: "ioto-error-state",
				text: t(
					(messageKey ?? "DASHBOARD_ERROR_CONFIG") as Parameters<typeof t>[0],
				),
			});
			return card;
		}
		const arrange = this.arrangeContextFor(config, definition, dataset, query);
		const ctx: ComponentRenderContext = {
			config,
			query,
			result,
			dataset,
			status,
			stage: scope === this.zoomScope ? "zoom" : "grid",
			messageKey,
			editMode: this.editMode,
			openNote: (path, line) => void this.openNote(path, line),
			openProjectTasks: (group, ratioBase) =>
				this.openProjectTasks(group, ratioBase),
			openFile: (path, line) => void this.openNote(path, line),
			openFileInNewTab: (path, line) =>
				void this.openNote(path, line, true),
			openFolder: (path) => void this.openFolder(path),
			revealInExplorer: (path) => void this.revealInExplorer(path),
			openLink: (path, line, newTab) =>
				void this.openVaultTarget(path, line, newTab),
			hoverLink: (event, targetEl, linktext, sourcePath) =>
				this.app.workspace.trigger("hover-link", {
					event,
					source: CUSTOM_DASHBOARD_VIEW_TYPE,
					hoverParent: this,
					targetEl,
					linktext,
					sourcePath,
				}),
			executeCommand: (id) => this.app.commands.executeCommandById(id),
			confirmAction: (options) => this.confirmAction(options),
			runCommandWithContext: (options) =>
				this.runCommandWithContext(options),
			openPage: (pageId) => this.openPageById(pageId),
			describeTarget: (picker, value) => this.describeTarget(picker, value),
			openChartBucket: (payload) => this.openChartBucket(payload),
			renderMarkdown: (el, path) => this.renderMarkdown(el, path),
			renderInlineMarkdown: (el, markdown, sourcePath) =>
				this.renderInlineMarkdown(el, markdown, sourcePath),
			renderMarkdownFragment: (el, markdown) =>
				this.renderMarkdownFragment(el, markdown),
			patchComponent: (patch) => void this.updateComponent(config.id, patch),
			mountBaseEmbed: (body, path, view, hideToolbar) =>
				this.mountBaseEmbed(config.id + scope, body, path, view, hideToolbar),
			aiRuns: this.plugin.aiRunsSource?.snapshotNow() ?? null,
			aiSchedule: this.plugin.aiScheduleSource?.boardNow() ?? null,
			resolveLink: (linktext) =>
				this.app.metadataCache.getFirstLinkpathDest(linktext, "")?.path ?? null,
			readNoteLines: async (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) return null;
				return (await this.app.vault.cachedRead(file)).split("\n");
			},
			arrange: arrange
				? {
						get spec() {
							return arrange.spec;
						},
						clearFilters: () => this.clearArrangeFilters(config, arrange),
					}
				: undefined,
		};
		try {
			definition.render(body, ctx);
		} catch (error) {
			console.error(
				"IOTO Dashboard: component render failed",
				config.id,
				config.type,
				error,
			);
			this.renderCardError(
				body,
				error instanceof Error ? error.message : String(error),
			);
			return card;
		}
		// `render` 先执行，头部钩子才能拿到已创建的列表句柄恢复过滤态。
		if (!this.editMode && (status === "ready" || status === "empty")) {
			definition.renderHeaderActions?.(header, ctx);
		}
		if (arrange && !this.editMode) {
			this.mountArrangeTools(
				card,
				header,
				body,
				config,
				definition,
				ctx,
				arrange,
			);
		}
		return card;
	}

	/** Lightweight edit-mode stand-in so a hidden component can be re-selected. */
	private renderHiddenInEditPlaceholder(
		card: HTMLElement,
		config: DashboardComponentConfig,
		definition: ComponentDefinition | undefined,
	): HTMLElement {
		const title = this.titleOf(config, definition);
		card.addClass("is-hidden-in-edit-placeholder");
		card.setAttr("aria-label", title);
		card.addEventListener("click", (event) => {
			const owner = this.cardOwnerOf(event);
			if (owner && owner !== card) return;
			const target = event.target as HTMLElement | null;
			if (
				target?.closest(
					"button, .ioto-card-drag-handle, .ioto-card-resize-handle",
				)
			) {
				return;
			}
			this.selectComponent(config.id);
		});
		card.addEventListener("contextmenu", (event) => {
			const owner = this.cardOwnerOf(event);
			if (owner && owner !== card) return;
			this.openCardMenu(event, config);
		});
		const header = card.createDiv({ cls: "ioto-dashboard-card-header" });
		header.createDiv({
			cls: "ioto-dashboard-card-title",
			text: title,
		});
		const body = card.createDiv({
			cls: "ioto-dashboard-card-body ioto-hidden-in-edit-body",
		});
		body.createDiv({
			cls: "ioto-hidden-in-edit-marker",
			text: t("HIDDEN_IN_EDIT_PLACEHOLDER"),
		});
		return card;
	}

	/** Innermost card under the event target; containers ignore nested events. */
	private cardOwnerOf(event: Event): HTMLElement | null {
		const target = event.target as HTMLElement | null;
		return target?.closest<HTMLElement>("[data-component-id]") ?? null;
	}

	/**
	 * Builds the nested grid before `render` runs, so the container component
	 * itself only adds the edit-mode empty hint.
	 */
	private renderContainerBody(
		card: HTMLElement,
		body: HTMLElement,
		config: DashboardComponentConfig,
		scope = "",
	): void {
		const vars = containerVarsOf(config.options);
		const page = this.activePage;
		const size = clampSize(config.w, config.h, this.boundsFor(config));
		const hideTitle = titleHiddenInMode(config.options, this.editMode, true);
		card.addClass("is-container");
		card.style.setProperty("--ioto-dashboard-columns", String(vars.columns));
		card.style.setProperty(
			"--ioto-dashboard-row-height",
			`${effectiveContainerRowHeight({
				cardRows: size.h,
				pageRowHeight: page?.rowHeight ?? 72,
				pageGap: this.pageGridRowGap(),
				headerHeight: hideTitle ? 0 : CARD_HEADER_HEIGHT,
				padding: vars.padding,
				borderWidth: vars.borderWidth,
				gap: vars.gap,
				rows: gridRowsUsed(config.children ?? [], vars.columns),
				configuredRowHeight: vars.rowHeight,
			})}px`,
		);
		card.style.setProperty("--ioto-container-gap", `${vars.gap}px`);
		card.style.setProperty("--ioto-container-padding", `${vars.padding}px`);
		card.style.setProperty(
			"--ioto-container-border-width",
			`${vars.borderWidth}px`,
		);
		card.style.setProperty("--ioto-container-radius", `${vars.radius}px`);
		if (vars.borderColor) {
			card.style.setProperty(
				"--ioto-container-border-color",
				vars.borderColor,
			);
		}
		if (
			!this.editMode &&
			scope !== this.zoomScope &&
			!titleHiddenInMode(config.options, false, true) &&
			this.collapsedContainers.has(config.id)
		) {
			card.addClass("is-collapsed");
		}
		const nested = body.createDiv({
			cls: "ioto-dashboard-grid is-nested",
		});
		nested.setAttr("aria-label", t("CONTAINER_CONTENT_ARIA"));
		this.syncCards(nested, config.children ?? [], scope);
	}

	private statusOf(
		definition: ComponentDefinition,
		query: QueryDefinition | undefined,
		result: MetricResult | undefined,
		dataset: import("../dashboard/dataset/types").Dataset | undefined,
		config: DashboardComponentConfig,
	): { status: ComponentStatus; messageKey?: string; message?: string } {
		if (definition.queryless) return { status: "ready" };
		if (!query) return { status: "error", messageKey: "DASHBOARD_ERROR_CONFIG" };
		if (definition.toDatasetRequest) {
			if (dataset) {
				const empty = definition.isEmptyDataset
					? definition.isEmptyDataset(dataset)
					: dataset.total === 0;
				return empty ? { status: "empty" } : { status: "ready" };
			}
			const key = datasetKey(definition.toDatasetRequest(config, query));
			const error = this.hub?.getDatasetError(key);
			if (error) return { status: "error", message: error };
			if (!this.hub?.isDatasetPending(key)) this.requestAutoRepair(key);
			return { status: "loading" };
		}
		if (result) {
			if (definition.isEmpty(result, config)) return { status: "empty" };
			return { status: "ready" };
		}
		const key = this.metricKeyOf(config);
		const error = this.hub?.getMetricError(key);
		if (error) return { status: "error", message: error };
		if (!this.hub?.isMetricPending(key)) this.requestAutoRepair(key);
		return { status: "loading" };
	}

	/** A key missing from both results and pending means a refresh never ran for it. */
	private requestAutoRepair(key: string): void {
		if (!key || this.autoRepairKeys.has(key)) return;
		this.autoRepairKeys.add(key);
		this.hub?.scheduleRefresh(0);
	}

	private renderCardError(body: HTMLElement, message: string): void {
		body.empty();
		const state = body.createDiv({ cls: "ioto-error-state" });
		state.createSpan({
			text: t("DASHBOARD_REFRESH_FAILED", [message]),
			attr: { title: message },
		});
		const retry = state.createEl("button", {
			cls: "ioto-error-retry",
			text: t("DASHBOARD_RETRY"),
		});
		retry.addEventListener("click", () => {
			this.hub?.refreshNow();
			void this.plugin.aiRunsSource?.tick();
			void this.plugin.aiScheduleSource?.tick();
		});
	}

	private renderCardFallback(
		grid: HTMLElement,
		config: DashboardComponentConfig,
		error: unknown,
	): HTMLElement {
		const card = grid.ownerDocument.createElement("div");
		card.addClass("ioto-dashboard-card");
		card.setAttr("data-component-id", config.id);
		const size = clampSize(config.w, config.h, this.boundsFor(config));
		card.style.gridColumn = `span ${size.w}`;
		card.style.gridRow = `span ${size.h}`;
		const header = card.createDiv({ cls: "ioto-dashboard-card-header" });
		header.createDiv({
			cls: "ioto-dashboard-card-title",
			text: config.title ?? config.type,
		});
		const body = card.createDiv({ cls: "ioto-dashboard-card-body" });
		this.renderCardError(
			body,
			error instanceof Error ? error.message : String(error),
		);
		return card;
	}

	private renderDragHandle(
		header: HTMLElement,
		grid: HTMLElement,
		card: HTMLElement,
		config: DashboardComponentConfig,
	): void {
		const handle = header.createEl("button", {
			cls: "clickable-icon ioto-card-drag-handle",
			attr: {
				type: "button",
				"aria-label": t("DASHBOARD_DRAG_HANDLE"),
				title: t("DASHBOARD_DRAG_HANDLE"),
				"data-action": "drag",
			},
			text: "⋮⋮",
		});
		handle.addEventListener("pointerdown", (event) => {
			this.selectComponent(config.id);
			this.armDragSort(grid, card, config.id, event);
		});
	}

	private renderRenameButton(
		header: HTMLElement,
		config: DashboardComponentConfig,
	): void {
		const rename = header.createEl("button", {
			cls: "clickable-icon ioto-card-rename",
			attr: {
				type: "button",
				"aria-label": t("DASHBOARD_RENAME_COMPONENT"),
				title: t("DASHBOARD_RENAME_COMPONENT"),
				"data-action": "rename",
			},
			text: "✎",
		});
		rename.onClickEvent((event) => {
			event.stopPropagation();
			this.selectComponent(config.id, "title");
		});
	}

	private renderRemoveButton(
		header: HTMLElement,
		config: DashboardComponentConfig,
	): void {
		const remove = header.createEl("button", {
			cls: "clickable-icon",
			attr: {
				type: "button",
				"aria-label": t("DASHBOARD_CONFIG_REMOVE"),
				title: t("DASHBOARD_CONFIG_REMOVE"),
				"data-action": "remove",
			},
			text: "×",
		});
		remove.onClickEvent((event) => {
			event.stopPropagation();
			this.confirmRemove(config.id);
		});
	}

	/** 放大层与页面网格渲染同一组件，base 嵌入按作用域分开记账。 */
	private readonly zoomScope = "::zoom";

	/**
	 * 触摸端显现单张卡片的标题栏控件：页内一次只保留一张，render() 重建网格即自然复位。
	 */
	private revealCardTools(card: HTMLElement): void {
		if (card.hasClass("is-tools-revealed")) return;
		for (const el of Array.from(
			this.gridEl?.querySelectorAll<HTMLElement>(
				":scope > .ioto-dashboard-card.is-tools-revealed",
			) ?? [],
		)) {
			el.removeClass("is-tools-revealed");
		}
		card.addClass("is-tools-revealed");
	}

	private renderCollapseButton(
		header: HTMLElement,
		config: DashboardComponentConfig,
		collapsed: boolean,
	): void {
		const button = header.createEl("button", {
			cls: "clickable-icon ioto-card-collapse",
			attr: { type: "button", "data-action": "collapse" },
		});
		this.applyCollapseButtonState(button, collapsed);
		button.onClickEvent((event) => {
			event.stopPropagation();
			this.toggleContainerCollapsed(config.id);
		});
	}

	private applyCollapseButtonState(
		button: HTMLButtonElement,
		collapsed: boolean,
	): void {
		const label = t(collapsed ? "CONTAINER_EXPAND" : "CONTAINER_COLLAPSE");
		button.setAttr("aria-expanded", collapsed ? "false" : "true");
		button.setAttr("aria-label", label);
		button.setAttr("title", label);
		setTooltip(button, label);
		setIcon(button, collapsed ? "chevron-right" : "chevron-down");
	}

	private toggleContainerCollapsed(containerId: string): void {
		const collapsed = !this.collapsedContainers.has(containerId);
		if (collapsed) this.collapsedContainers.add(containerId);
		else this.collapsedContainers.delete(containerId);
		for (const card of Array.from(
			this.contentEl.querySelectorAll<HTMLElement>(
				".ioto-dashboard-card.is-container",
			),
		)) {
			if (card.dataset.componentId !== containerId) continue;
			const button = card.querySelector<HTMLButtonElement>(
				".ioto-card-collapse",
			);
			if (!button) continue;
			card.toggleClass("is-collapsed", collapsed);
			this.applyCollapseButtonState(button, collapsed);
		}
	}

	private renderZoomButton(
		header: HTMLElement,
		config: DashboardComponentConfig,
	): void {
		const zoom = header.createEl("button", {
			cls: "clickable-icon ioto-card-zoom",
			attr: {
				type: "button",
				"aria-label": t("ACTION_ZOOM"),
				title: t("ACTION_ZOOM"),
				"data-action": "zoom",
			},
		});
		setIcon(zoom, "maximize");
		zoom.onClickEvent((event) => {
			event.stopPropagation();
			this.openComponentZoom(config.id);
		});
	}

	/** 当前页顶层网格里可放大的组件，按 DOM 顺序即切换顺序（决策 1、2）。 */
	private zoomableItems(): ComponentZoomItem[] {
		const page = this.activePage;
		const grid = this.gridEl;
		if (!page || !grid) return [];
		const byId = new Map(page.components.map((config) => [config.id, config]));
		const items: ComponentZoomItem[] = [];
		for (const element of Array.from(
			grid.querySelectorAll<HTMLElement>(":scope > [data-component-id]"),
		)) {
			const config = byId.get(element.dataset.componentId ?? "");
			if (!config || !zoomEnabledFor(config)) continue;
			if (isHiddenInMode(config, this.editMode)) continue;
			if (this.isNarrow && isHiddenOnNarrow(config)) continue;
			items.push({
				config,
				title: this.titleOf(config, this.registry.get(config.type)),
			});
		}
		return items;
	}

	private openComponentZoom(startId: string): void {
		const items = this.zoomableItems();
		if (items.length === 0) return;
		const modal = new ComponentZoomModal(this.app, {
			items,
			theme: this.activeTheme(),
			hoverParent: this,
			startIndex: Math.max(
				0,
				items.findIndex((item) => item.config.id === startId),
			),
			renderItem: (host, config) => {
				host.appendChild(
					this.createCard(host, config, this.queryRepository(), this.zoomScope),
				);
			},
		});
		const previousOnClose = modal.onClose.bind(modal);
		modal.onClose = () => {
			previousOnClose();
			// 放大层挂载的 base 嵌入随舞台一起脱离 DOM，立刻回收记账。
			this.sweepBaseEmbeds();
		};
		modal.open();
	}

	/** 命令面板可用性：预览态且本页有可放大组件（与 zoomActiveComponent 同前提）。 */
	canZoomActiveComponent(): boolean {
		return !this.editMode && this.zoomableItems().length > 0;
	}

	/** 命令面板入口：优先放大选中卡片，否则放大本页第一个可放大组件。 */
	zoomActiveComponent(): void {
		if (this.editMode) return;
		const items = this.zoomableItems();
		const index = Math.max(
			0,
			items.findIndex((item) => item.config.id === this.selectedComponentId),
		);
		const item = items[index];
		if (!item) return;
		this.openComponentZoom(item.config.id);
	}

	private boundsFor(
		config: DashboardComponentConfig,
		page: DashboardPage | undefined = this.activePage,
	): SizeBounds {
		const bounds = boundsForType(this.registry, config.type);
		const parent = page
			? findComponentLocation(page.components, config.id)?.parent
			: null;
		// A child's width cap follows the container columns, not the page.
		const columns = parent
			? containerColumnsOf(parent.options)
			: (page?.columns ?? 12);
		const maxW = Math.max(bounds.minW, columns);
		// Only page-level cards follow the page pitch; container children keep
		// their own row bounds.
		if (parent || !page) return { ...bounds, maxW };
		const rowHeight = page.rowHeight ?? PAGE_ROW_HEIGHT_DEFAULT;
		const gap = page.gap ?? PAGE_GAP_DEFAULT;
		const stepY = rowHeight + gap;
		const defaultStep = PAGE_ROW_HEIGHT_DEFAULT + PAGE_GAP_DEFAULT;
		// Type caps are row counts at the default pitch; keep their pixel size
		// when rows get shorter, but never tighten an existing cap.
		const scaledMax = Math.ceil((bounds.maxH * defaultStep) / stepY);
		return {
			...bounds,
			maxW,
			minH: Math.max(bounds.minH, pageMinRows(rowHeight, gap)),
			maxH: Math.min(
				pageMaxRows(rowHeight, gap),
				Math.max(bounds.maxH, scaledMax),
			),
		};
	}

	private defaultSizeFor(
		config: DashboardComponentConfig,
		bounds: SizeBounds,
	): { w: number; h: number } {
		const definition = this.registry.get(config.type);
		const defaults = definition?.createConfig(definition.defaultQueryId);
		return clampSize(defaults?.w, defaults?.h, bounds);
	}

	private async stepComponentSize(
		componentId: string,
		axis: "w" | "h",
		direction: -1 | 1,
	): Promise<void> {
		const page = this.activePage;
		const config = page
			? findComponentLocation(page.components, componentId)?.config
			: undefined;
		if (!page || !config) return;
		const bounds = this.boundsFor(config);
		const current = clampSize(config.w, config.h, bounds);
		const next = stepSize(config.w, config.h, axis, direction, bounds);
		if (next.w === current.w && next.h === current.h) return;
		this.store = await this.plugin.dashboardRepository.updateComponent(
			page.id,
			componentId,
			next,
		);
		this.render();
	}

	private async resetComponentSize(componentId: string): Promise<void> {
		const page = this.activePage;
		const config = page
			? findComponentLocation(page.components, componentId)?.config
			: undefined;
		if (!page || !config) return;
		const bounds = this.boundsFor(config);
		const current = clampSize(config.w, config.h, bounds);
		const defaults = this.defaultSizeFor(config, bounds);
		if (defaults.w === current.w && defaults.h === current.h) return;
		this.store = await this.plugin.dashboardRepository.updateComponent(
			page.id,
			componentId,
			defaults,
		);
		this.render();
	}

	private async fitContainerHeight(componentId: string): Promise<void> {
		const page = this.activePage;
		if (!page) return;
		const location = findComponentLocation(page.components, componentId);
		const config = location?.config;
		if (
			!config ||
			config.type !== "container" ||
			(location?.depth ?? 0) > 0
		) {
			return;
		}
		const children = config.children ?? [];
		if (children.length === 0) return;
		// 折叠态不参与高度计算：先展开，再按内容量高度。
		this.collapsedContainers.delete(componentId);

		const vars = containerVarsOf(config.options);
		const bounds = this.boundsFor(config);
		const current = clampSize(config.w, config.h, bounds);
		const hideTitle = titleHiddenInMode(config.options, this.editMode, true);
		const h = clampSize(
			current.w,
			fitContainerRows({
				cardRows: current.h,
				pageRowHeight: page.rowHeight ?? 72,
				pageGap: this.pageGridRowGap(),
				headerHeight: hideTitle ? 0 : CARD_HEADER_HEIGHT,
				padding: vars.padding,
				borderWidth: vars.borderWidth,
				gap: vars.gap,
				rows: gridRowsUsed(children, vars.columns),
				configuredRowHeight: vars.rowHeight,
			}),
			bounds,
		).h;
		if (h === current.h) return;
		this.store = await this.plugin.dashboardRepository.updateComponent(
			page.id,
			componentId,
			{ h },
		);
		this.render();
	}

	private async nudgeComponent(
		componentId: string,
		offset: -1 | 1,
	): Promise<void> {
		const page = this.activePage;
		if (!page) return;
		const location = findComponentLocation(page.components, componentId);
		if (!location) return;
		const from = location.index;
		const to = from + offset;
		if (to < 0 || to >= location.siblings.length) return;
		this.store = await this.plugin.dashboardRepository.moveComponent(
			page.id,
			componentId,
			to,
			location.parent?.id ?? null,
		);
		this.render();
	}

	private renderResizeHandle(
		card: HTMLElement,
		grid: HTMLElement,
		config: DashboardComponentConfig,
	): void {
		const handle = card.createDiv({ cls: "ioto-card-resize-handle" });
		handle.setAttr("role", "button");
		handle.setAttr("aria-label", t("DASHBOARD_RESIZE_HANDLE"));
		handle.setAttr("title", t("DASHBOARD_RESIZE_HANDLE"));
		handle.addEventListener("pointerdown", (event) => {
			if (this.isNarrow) return;
			this.startResize(grid, card, config, event);
		});
	}

	private async updateComponent(
		componentId: string,
		patch: Partial<DashboardComponentConfig>,
	): Promise<void> {
		const pageId = this.activePage?.id;
		if (!pageId) return;
		this.store = await this.plugin.dashboardRepository.updateComponent(
			pageId,
			componentId,
			patch,
		);
		this.render();
	}

	/** Session overrides the persisted spec; query changes start a clean preview. */
	private arrangeContextFor(
		config: DashboardComponentConfig,
		definition: ComponentDefinition,
		dataset: Dataset | undefined,
		query: QueryDefinition | undefined,
	): ArrangeSession | null {
		if (!definition.arrange || this.editMode) return null;
		const object = objectForArrange(
			definition,
			definition.type,
			query,
			config.options,
		);
		const columns = columnsForArrange(object, dataset);
		const persisted = normalizeArrange(
			parseArrange(config.options?.arrange),
			columns,
			object,
		);
		let session = this.arrangeSessions.get(config.id);
		if (!session || session.queryId !== config.queryId) {
			session = {
				queryId: config.queryId,
				object,
				columns,
				spec: cloneArrangeSpec(persisted),
				saved: cloneArrangeSpec(persisted),
				open: false,
				filtersDirty: false,
			};
			this.arrangeSessions.set(config.id, session);
		} else {
			session.object = object;
			session.columns = columns;
		}
		return session;
	}

	private mountArrangeTools(
		card: HTMLElement,
		header: HTMLElement,
		body: HTMLElement,
		config: DashboardComponentConfig,
		definition: ComponentDefinition,
		ctx: ComponentRenderContext,
		session: ArrangeSession,
	): void {
		const { columns, object } = session;
		let panelHandle: CardToolsPanelHandle | null = null;
		let hintEl: HTMLElement | null = null;

		const setHint = (dirty: boolean): void => {
			hintEl?.toggleClass("is-hidden", !dirty);
		};

		const rebuildContent = (): void => {
			if (!panelHandle) return;
			const panel = panelHandle.panelEl;
			const titlebar = panel.querySelector(
				`.${ARRANGE_TOOL_CLASSES.titlebar}`,
			);
			for (const child of Array.from(panel.children)) {
				if (child !== titlebar) child.remove();
			}
			buildContent(panel);
		};

		const buildContent = (panel: HTMLElement): void => {
			hintEl = null;
			buildArrangeEditor(panel, {
				columns,
				object,
				spec: session.spec,
				capability: definition.arrange ?? {},
				filtersDirty: false,
				onChange: (change) => {
					session.spec = change.spec;
					if (change.focusKey) session.focusKey = change.focusKey;
					// Filters stay in the session; sort/group are discrete and persist.
					const dirty = !sameFilters(
						session.spec.filters,
						session.saved.filters,
					);
					session.filtersDirty = dirty;
					setHint(dirty);
					toggle.setActive(
						dirty || arrangeFiltersActive(session.saved),
					);
					if (change.persist) {
						const saved = cloneArrangeSpec(session.saved);
						if (change.spec.group) saved.group = change.spec.group;
						else delete saved.group;
						if (change.spec.sort) saved.sort = { ...change.spec.sort };
						else delete saved.sort;
						session.saved = saved;
						session.open = true;
						void this.persistArrange(config.id, saved);
						return;
					}
					session.refreshBody?.();
				},
				onSave: () => {
					session.saved = cloneArrangeSpec(session.spec);
					session.filtersDirty = false;
					session.open = true;
					setHint(false);
					toggle.setActive(arrangeFiltersActive(session.saved));
					void this.persistArrange(config.id, session.saved);
				},
				onReset: () => {
					const empty: PresentationSpec = { v: 1 };
					session.saved = empty;
					session.spec = cloneArrangeSpec(empty);
					session.filtersDirty = false;
					session.open = true;
					setHint(false);
					toggle.setActive(false);
					void this.persistArrange(config.id, empty);
				},
			});
			hintEl = panel.createDiv({
				cls: "ioto-arrange-hint",
				text: t("ARRANGE_UNSAVED_HINT"),
			});
			setHint(session.filtersDirty);
		};

		const setOpen = (open: boolean): void => {
			const wasOpen = session.open;
			session.open = open;
			toggle.setOpen(open);
			if (open === wasOpen) return;
			if (open) {
				panelHandle?.setOpen(true);
				this.focusArrangeControl(card, session.focusKey);
				return;
			}
			panelHandle?.setOpen(false);
			if (!session.filtersDirty) return;
			// Closing discards preview-only filters; saved defaults survive.
			session.spec = cloneArrangeSpec(session.saved);
			session.filtersDirty = false;
			setHint(false);
			toggle.setActive(arrangeFiltersActive(session.saved));
			session.refreshBody?.();
			rebuildContent();
		};

		const toggle = mountCardToolsToggle(header, {
			icon: "sliders-horizontal",
			title: t("ARRANGE_PANEL_TITLE"),
			open: session.open,
			active: session.filtersDirty || arrangeFiltersActive(session.saved),
			classes: ARRANGE_TOOL_CLASSES,
			onToggle: setOpen,
		});

		const headerHeight = header.getBoundingClientRect().height;
		panelHandle = mountCardToolsPanel({
			host: card,
			classes: ARRANGE_TOOL_CLASSES,
			title: t("ARRANGE_PANEL_TITLE"),
			closeLabel: t("ARRANGE_PANEL_CLOSE"),
			open: false,
			topOffset: headerHeight > 0 ? headerHeight + 4 : 4,
			topVar: "--ioto-arrange-panel-top",
			setOpen,
			buildContent,
		});
		toggle.setControls(panelHandle.panelId);

		session.refreshBody = () => {
			body.empty();
			try {
				definition.render(body, ctx);
			} catch (error) {
				console.error(
					"IOTO Dashboard: component re-render failed",
					config.id,
					config.type,
					error,
				);
			}
		};
		// 搜索 onChange 复用同一函数：只重绘 body，保住 header 里的输入框焦点。
		ctx.refreshBody = session.refreshBody;
		session.refreshBadge = (active) => toggle.setActive(active);

		if (session.open) {
			panelHandle.setOpen(true);
			this.focusArrangeControl(card, session.focusKey);
		}
	}

	private clearArrangeFilters(
		config: DashboardComponentConfig,
		session: ArrangeSession,
	): void {
		const next = cloneArrangeSpec(session.spec);
		delete next.filters;
		session.spec = next;
		const saved = cloneArrangeSpec(session.saved);
		session.filtersDirty = false;
		session.refreshBadge?.(false);
		if (arrangeFiltersActive(saved)) {
			delete saved.filters;
			session.saved = saved;
			session.open = true;
			void this.persistArrange(config.id, saved);
			return;
		}
		session.refreshBody?.();
	}

	private async persistArrange(
		componentId: string,
		spec: PresentationSpec,
	): Promise<void> {
		const pageId = this.activePage?.id;
		if (!pageId) return;
		// `undefined` removes the key, restoring the component's own default.
		const patch = {
			options: { arrange: serializeArrange(spec) },
		} as unknown as Partial<DashboardComponentConfig>;
		this.store = await this.plugin.dashboardRepository.updateComponent(
			pageId,
			componentId,
			patch,
		);
		this.render();
	}

	private focusArrangeControl(card: HTMLElement, key?: string): void {
		window.setTimeout(() => {
			if (!card.isConnected) return;
			const target = key
				? card.querySelector<HTMLElement>(
						`[data-arrange-focus="${key}"]`,
					)
				: card.querySelector<HTMLElement>(".ioto-arrange-panel select");
			target?.focus();
		}, 0);
	}

	/** Display-only settings changed: recompute datasets and repaint. */
	refreshDisplaySettings(): void {
		if (this.inspectorHost() === "sidebar") {
			this.destroyInlineInspector();
			if (this.editMode && !Platform.isMobile) {
				void this.plugin.revealInspector();
			}
		}
		this.plugin.inspectorService.refresh();
		this.hub?.refreshNow();
		this.requestRender();
	}

	private requestRender(): void {
		if (this.interacting) {
			this.renderDeferred = true;
			return;
		}
		this.render();
	}

	private beginInteraction(): void {
		this.interacting = true;
	}

	/** Flushes a deferred render; returns `true` when one happened. */
	private endInteraction(): boolean {
		this.interacting = false;
		if (!this.renderDeferred) return false;
		this.renderDeferred = false;
		this.render();
		return true;
	}

	/** Drops the preview and redraws from the untouched store. */
	private abortInteraction(): void {
		this.interacting = false;
		this.renderDeferred = false;
		this.render();
	}

	/** 选中操作渲染在工具栏的条件：裸表面组件，或容器。 */
	private selectedToolbarComponent(): DashboardComponentConfig | null {
		const id = this.selectedComponentId;
		const page = this.activePage;
		if (!id || !page) return null;
		const config = findComponentLocation(page.components, id)?.config;
		if (!config) return null;
		return config.type === "container" ||
			cardSurfaceOf(config.options) !== "card"
			? config
			: null;
	}

	private selectComponent(id: string, focus?: InspectorFocus): void {
		const pageId = this.activePage?.id;
		if (!pageId) return;
		this.selectedComponentId = id;
		this.syncSelectionClasses();
		if (!this.controller) return;
		this.plugin.inspectorService.select(
			{ kind: "component", leafId: this.leafId, pageId, componentId: id },
			this.controller,
			{ focus },
		);
		this.ensureInspectorHost();
	}

	private localSelection(): InspectorSelection | null {
		const selection = this.plugin.inspectorService.current()?.selection;
		return selection?.leafId === this.leafId ? selection : null;
	}

	private clearSelection(): void {
		const selection = this.localSelection();
		if (!this.selectedComponentId && !selection) return;
		this.selectedComponentId = null;
		this.syncSelectionClasses();
		this.inspectorEl?.toggleClass("is-hidden", true);
		this.plugin.inspectorService.clear(this.leafId);
	}

	private syncSelectionState(): void {
		const id = this.selectedComponentId;
		if (id) {
			const page = this.activePage;
			if (
				page &&
				isComponentOmittedFromDom(page.components, id, this.editMode)
			) {
				this.selectedComponentId = null;
				this.syncSelectionClasses();
				this.plugin.inspectorService.clear(this.leafId);
				return;
			}
			if (page && findComponentLocation(page.components, id)) return;
			this.selectedComponentId = null;
			this.plugin.inspectorService.clear(this.leafId);
			return;
		}
		const selection = this.localSelection();
		if (!selection) return;
		if (selection.kind === "page") {
			const pages = this.activeDashboard?.pages ?? [];
			if (pages.some((page) => page.id === selection.pageId)) return;
			this.plugin.inspectorService.clear(this.leafId);
			return;
		}
		if (selection.kind === "pages") {
			if (this.activeDashboard?.id === selection.dashboardId) return;
			this.plugin.inspectorService.clear(this.leafId);
		}
	}

	private syncSelectionClasses(): void {
		const grid = this.gridEl;
		if (grid) {
			// Includes nested cards; selecting a container never marks its children.
			for (const element of Array.from(
				grid.querySelectorAll<HTMLElement>("[data-component-id]"),
			)) {
				const id = element.dataset.componentId;
				if (!id) continue;
				element.toggleClass("is-selected", id === this.selectedComponentId);
			}
		}
		this.syncToolbar();
	}

	private inspectorHost(): "sidebar" | "inline" {
		return resolveInspectorHost(
			this.plugin.settings.inspectorHost ?? "auto",
			Platform.isMobile,
		);
	}

	private ensureInspectorHost(): void {
		if (this.inspectorHost() === "sidebar") {
			this.destroyInlineInspector();
			void this.plugin.revealInspector();
			return;
		}
		this.ensureInlineInspector();
	}

	private syncInspector(): void {
		if (!this.editMode) this.clearSelection();
		this.contentEl.toggleClass("is-editing", this.editMode);
		this.syncSelectionState();
		this.syncSelectionClasses();
		if (this.inspectorHost() === "sidebar") {
			this.destroyInlineInspector();
			this.plugin.inspectorService.refresh();
			return;
		}
		if (this.hasLocalSelection()) this.ensureInlineInspector();
		else this.inspectorEl?.toggleClass("is-hidden", true);
		this.plugin.inspectorService.refresh();
	}

	private hasLocalSelection(): boolean {
		const selection = this.localSelection();
		return (
			this.selectedComponentId !== null ||
			selection?.kind === "page" ||
			selection?.kind === "pages"
		);
	}

	private ensureInlineInspector(): void {
		if (!this.inspectorEl) {
			this.inspectorEl = this.contentEl.createDiv({
				cls: "ioto-inspector-inline",
			});
			const service = this.plugin.inspectorService;
			this.inspector = new InspectorPanel(this.inspectorEl, {
				component: {
					patch: (patch) => this.controller?.patch(patch),
					stepSize: (axis, direction) =>
						this.controller?.stepSize(axis, direction),
					resetSize: () => this.controller?.resetSize(),
					fitHeight: () => this.controller?.fitHeight(),
					move: (offset) => this.controller?.move(offset),
					duplicate: () => this.controller?.duplicate(),
					moveTo: () => this.controller?.moveTo(),
					moveIntoContainer: () =>
						this.controller?.moveIntoContainer(),
					moveOutOfContainer: () =>
						this.controller?.moveOutOfContainer(),
					dissolveContainer: () =>
						this.controller?.dissolveContainer(),
					remove: () => this.controller?.remove(),
					openPageSettings: () => {
						const page = this.activePage;
						if (page) this.openPageSettings(page);
					},
					pickTarget: (picker, key) =>
						this.controller?.pickTarget(picker, key),
					describeTarget: (picker, value) =>
						this.controller?.describeTarget(picker, value) ?? value,
					editQuery: (query) => this.controller?.editQuery(query),
					createQuery: (target) => this.controller?.createQuery(target),
				},
				page: {
					rename: (name) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.renamePage(name);
						}
					},
					duplicate: () => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.duplicatePage();
						}
					},
					exportPage: () => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.exportPage();
						}
					},
					setLayout: (columns, rowHeight, gap) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.setPageLayout(columns, rowHeight, gap);
						}
					},
					setTheme: (theme) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.setPageTheme(theme);
						}
					},
					setParent: (parentId) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.setPageParent(parentId);
						}
					},
					remove: () => {
						const controller = service.current()?.controller;
						if (controller?.kind === "page") {
							controller.removePage();
						}
					},
				},
				pages: {
					switchTo: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.switchPage(id);
						}
					},
					setDashboardTheme: (theme) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.setDashboardTheme(theme);
						}
					},
					create: () => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.createPage();
						}
					},
					importPage: () => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.importPage();
						}
					},
					createSubpage: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.createSubpage(id);
						}
					},
					pickParent: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.pickParent(id);
						}
					},
					setParent: (id, parentId) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.setPageParent(id, parentId);
						}
					},
					duplicate: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.duplicatePage(id);
						}
					},
					exportPage: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.exportPage(id);
						}
					},
					rename: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.renamePage(id);
						}
					},
					remove: (id) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.removePage(id);
						}
					},
					move: (id, target, mode) => {
						const controller = service.current()?.controller;
						if (controller?.kind === "pages") {
							controller.movePage(id, target, mode);
						}
					},
				},
			});
			this.inspectorUnsubscribe =
				this.plugin.inspectorService.subscribe(() =>
					this.renderInlineInspector(),
				);
		}
		this.inspectorEl.toggleClass("is-hidden", false);
		this.contentEl.appendChild(this.inspectorEl);
		this.renderInlineInspector();
	}

	private renderInlineInspector(): void {
		if (!this.inspector) return;
		const service = this.plugin.inspectorService;
		const current = service.current();
		const mine =
			current?.selection.leafId === this.leafId &&
			(current.selection.kind === "component"
				? this.selectedComponentId === current.selection.componentId
				: current.selection.kind === "page"
					? this.activePage?.id === current.selection.pageId
					: this.activeDashboard?.id ===
						current.selection.dashboardId);
		const snapshot = mine ? service.snapshot() : null;
		const focus = mine ? service.consumeFocus() : null;
		const state = (snapshot
			? { ...snapshot, focus }
			: null) as InspectorPanelState;
		this.inspector.render(state);
		this.inspectorEl?.toggleClass("is-hidden", !mine);
	}

	private destroyInlineInspector(): void {
		this.inspectorUnsubscribe?.();
		this.inspectorUnsubscribe = null;
		this.inspector?.destroy();
		this.inspector = null;
		this.inspectorEl?.remove();
		this.inspectorEl = null;
	}

	private createInspectorController(): ComponentInspectorController {
		return {
			kind: "component",
			leafId: this.leafId,
			isEditable: () => this.editMode,
			getTarget: () => this.inspectorTarget(),
			listQueries: () => this.queryRepository().list(),
			queriesVersion: () => this.queriesVersion,
			patch: (patch) => {
				const id = this.selectedComponentId;
				if (id) void this.updateComponent(id, patch);
			},
			stepSize: (axis, direction) => {
				const id = this.selectedComponentId;
				if (id) void this.stepComponentSize(id, axis, direction);
			},
			resetSize: () => {
				const id = this.selectedComponentId;
				if (id) void this.resetComponentSize(id);
			},
			fitHeight: () => {
				const id = this.selectedComponentId;
				if (id) void this.fitContainerHeight(id);
			},
			move: (offset) => {
				const id = this.selectedComponentId;
				if (id) void this.nudgeComponent(id, offset);
			},
			duplicate: () => void this.duplicateSelectedComponent(),
			moveTo: () => void this.moveSelectedComponent(),
			moveIntoContainer: () => void this.moveSelectedIntoContainer(),
			moveOutOfContainer: () => void this.moveSelectedOutOfContainer(),
			dissolveContainer: () => void this.dissolveSelectedContainer(),
			remove: () => this.confirmRemoveSelected(),
			openPageSettings: () => {
				const page = this.activePage;
				if (page) this.openPageSettings(page);
			},
			pickTarget: (picker, key) => this.pickTargetForComponent(picker, key),
			describeTarget: (picker, value) => this.describeTarget(picker, value),
			editQuery: (query) =>
				this.editComponentQuery(query, this.selectedComponentId),
			createQuery: (target) =>
				this.createComponentQuery(target, this.selectedComponentId),
		};
	}

	private createPageInspectorController(
		pageId: string,
	): PageInspectorController {
		return {
			kind: "page",
			leafId: this.leafId,
			isEditable: () => this.editMode,
			getTarget: () => this.pageInspectorTarget(pageId),
			duplicatePage: () => {
				const page = this.activeDashboard?.pages.find(
					(item) => item.id === pageId,
				);
				if (page) void this.duplicatePage(page);
			},
			exportPage: () => {
				this.plugin.transfer.exportPage(
					this.activeDashboard?.id,
					pageId,
				);
			},
			renamePage: (name) => {
				void (async () => {
					this.store = await this.plugin.dashboardRepository.renamePage(
						pageId,
						name,
					);
					this.render();
				})();
			},
			setPageLayout: (columns, rowHeight, gap) => {
				void (async () => {
					this.store =
						await this.plugin.dashboardRepository.updatePageLayout(
							pageId,
							columns,
							rowHeight,
							gap,
						);
					this.render();
				})();
			},
			setPageTheme: (theme) => {
				void (async () => {
					this.store =
						await this.plugin.dashboardRepository.updatePageTheme(
							pageId,
							theme,
						);
					this.render();
				})();
			},
			setPageParent: (parentId) => void this.applyPageParent(pageId, parentId),
			removePage: () => {
				const page = this.activeDashboard?.pages.find(
					(item) => item.id === pageId,
				);
				if (page) this.confirmRemovePage(page);
			},
		};
	}

	private openPageSettings(page: DashboardPage, focus?: InspectorFocus): void {
		if (!this.editMode) return;
		const dashboard = this.activeDashboard;
		if (!dashboard?.pages.some((item) => item.id === page.id)) return;
		if (this.activePage?.id !== page.id) this.switchPage(page.id);
		this.selectedComponentId = null;
		this.syncSelectionClasses();
		this.plugin.inspectorService.select(
			{ kind: "page", leafId: this.leafId, pageId: page.id },
			this.createPageInspectorController(page.id),
			{ focus },
		);
		this.ensureInspectorHost();
	}

	private inspectorTarget(): ComponentInspectorTarget | null {
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return null;
		const location = findComponentLocation(page.components, id);
		if (!location) return null;
		const config = location.config;
		const bounds = this.boundsFor(config);
		return {
			kind: "component",
			pageName: page.name,
			index: location.index,
			total: location.siblings.length,
			parentId: location.parent?.id ?? null,
			depth: location.depth,
			hasContainers: page.components.some(
				(component) => component.type === "container",
			),
			config,
			definition: this.registry.get(config.type),
			bounds,
			defaults: this.defaultSizeFor(config, bounds),
		};
	}

	private pageInspectorTarget(pageId: string): PageInspectorTarget | null {
		const dashboard = this.activeDashboard;
		const page = this.activePage;
		if (!dashboard || page?.id !== pageId) return null;
		const pages = dashboard.pages;
		const index = pages.findIndex((item) => item.id === pageId);
		if (index < 0) return null;
		const path = pagePath(pages, pageId);
		return {
			kind: "page",
			pageId,
			pageName: page.name,
			dashboardName: dashboard.name,
			index,
			total: pages.length,
			componentCount: page.components.length,
			columns: page.columns === 24 ? 24 : 12,
			rowHeight: page.rowHeight ?? PAGE_ROW_HEIGHT_DEFAULT,
			gap: page.gap ?? PAGE_GAP_DEFAULT,
			canDelete: pages.length - 1 - descendantsOf(pages, pageId).length > 0,
			parentId: page.parentId ?? null,
			parentOptions: pages
				.filter((item) => !item.parentId && item.id !== pageId)
				.map((item) => ({ id: item.id, name: item.name })),
			canSetParent: descendantsOf(pages, pageId).length === 0,
			parentPath:
				path.length > 1
					? path.map((item) => item.name).join(" / ")
					: null,
			theme: page.theme,
			inheritedTheme: dashboard.theme,
		};
	}

	private openPagesPanel(): void {
		const dashboard = this.activeDashboard;
		if (!dashboard || !this.editMode) return;
		this.selectedComponentId = null;
		this.syncSelectionClasses();
		this.plugin.inspectorService.select(
			{ kind: "pages", leafId: this.leafId, dashboardId: dashboard.id },
			this.createPagesInspectorController(dashboard.id),
		);
		this.ensureInspectorHost();
	}

	private pagesInspectorTarget(): DashboardPagesInspectorTarget | null {
		const dashboard = this.activeDashboard;
		if (!dashboard) return null;
		const activeId = this.activePage?.id ?? "";
		return {
			kind: "pages",
			dashboardId: dashboard.id,
			dashboardName: dashboard.name,
			activePageId: activeId,
			dashboardTheme: dashboard.theme,
			pages: dashboard.pages.map((page) => ({
				id: page.id,
				name: page.name,
				parentId: page.parentId ?? null,
				componentCount: page.components.length,
				isActive: page.id === activeId,
				canDelete:
					dashboard.pages.length -
						1 -
						descendantsOf(dashboard.pages, page.id).length >
					0,
			})),
		};
	}

	private createPagesInspectorController(
		dashboardId: string,
	): PagesInspectorController {
		const pageById = (id: string) =>
			this.activeDashboard?.pages.find((page) => page.id === id);
		const moveTo = (pageId: string, target: number): void => {
			void (async () => {
				const from = this.pageSiblingsOf(pageId).findIndex(
					(page) => page.id === pageId,
				);
				if (from < 0 || target === from) return;
				this.store = await this.plugin.dashboardRepository.movePage(
					pageId,
					target,
				);
				this.render();
			})();
		};
		return {
			kind: "pages",
			leafId: this.leafId,
			isEditable: () => this.editMode,
			getTarget: () =>
				this.activeDashboard?.id === dashboardId
					? this.pagesInspectorTarget()
					: null,
			switchPage: (pageId) => this.switchPage(pageId),
			setDashboardTheme: (theme) => {
				void (async () => {
					this.store =
						await this.plugin.dashboardRepository.updateDashboardTheme(
							dashboardId,
							theme,
						);
					this.render();
				})();
			},
			createPage: () => void this.createPage(),
			importPage: () => this.plugin.transfer.importPage(dashboardId),
			createSubpage: (pageId) =>
				void this.createPageWithParent(pageId),
			setPageParent: (pageId, parentId) =>
				void this.applyPageParent(pageId, parentId),
			pickParent: (pageId) => {
				const page = pageById(pageId);
				if (page) this.pickPageParent(page);
			},
			duplicatePage: (pageId) => {
				const page = pageById(pageId);
				if (page) void this.duplicatePage(page);
			},
			exportPage: (pageId) =>
				this.plugin.transfer.exportPage(dashboardId, pageId),
			renamePage: (pageId) => {
				const page = pageById(pageId);
				if (page) this.openPageSettings(page, "name");
			},
			removePage: (pageId) => {
				const page = pageById(pageId);
				if (page) this.confirmRemovePage(page);
			},
			movePage: (pageId, target, mode) => {
				if (mode === "index") {
					moveTo(pageId, target);
					return;
				}
				const from = this.pageSiblingsOf(pageId).findIndex(
					(page) => page.id === pageId,
				);
				if (from < 0) return;
				moveTo(pageId, from + target);
			},
		};
	}

	canDuplicateSelected(): boolean {
		const id = this.selectedComponentId;
		const page = this.activePage;
		return Boolean(
			this.editMode &&
				id &&
				page &&
				findComponentLocation(page.components, id),
		);
	}

	canCopySelectedComponentConfig(): boolean {
		const id = this.selectedComponentId;
		const page = this.activePage;
		if (!this.editMode || !id || !page) return false;
		const config = findComponentLocation(page.components, id)?.config;
		return Boolean(
			config && captureComponentConfig(config, this.registry),
		);
	}

	copySelectedComponentConfig(): void {
		if (!this.canCopySelectedComponentConfig()) return;
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return;
		const config = findComponentLocation(page.components, id)?.config;
		if (config) this.copyComponentConfig(config);
	}

	private copyComponentConfig(config: DashboardComponentConfig): void {
		const payload = captureComponentConfig(config, this.registry);
		if (!payload) {
			new Notice(t("DASHBOARD_COPY_COMPONENT_CONFIG_UNAVAILABLE"));
			return;
		}
		this.plugin.componentClipboard = payload;
		new Notice(t("DASHBOARD_COMPONENT_CONFIG_COPIED"));
	}

	canPasteComponentConfig(): boolean {
		return Boolean(
			this.editMode &&
				this.activePage &&
				this.plugin.componentClipboard,
		);
	}

	async pasteComponentConfig(): Promise<void> {
		if (!this.canPasteComponentConfig()) return;
		const page = this.activePage;
		const payload = this.plugin.componentClipboard;
		if (!page || !payload) return;
		const definition = this.registry.get(payload.type);
		const taken = new Set(
			(this.store?.dashboards ?? []).flatMap((dashboard) =>
				dashboard.pages.flatMap((item) =>
					collectComponentIds(item.components),
				),
			),
		);
		const newId = uniqueId(`component:${Date.now()}`, taken);
		const sanitized = sanitizePastedConfig(payload, {
			newId,
			queries: this.queryRepository().list(),
			definition,
		});
		if (!sanitized) {
			new Notice(t("DASHBOARD_COMPONENT_CONFIG_PASTE_FAILED"));
			return;
		}
		const { config, missingQuery } = sanitized;
		const selectedId = this.selectedComponentId;
		const selectedLocation = selectedId
			? findComponentLocation(page.components, selectedId)
			: null;
		const intoContainer =
			selectedLocation !== null &&
			selectedLocation.depth === 0 &&
			selectedLocation.config.type === "container" &&
			config.type !== "container";
		try {
			if (intoContainer && selectedLocation) {
				const columns = Math.max(
					2,
					containerColumnsOf(selectedLocation.config.options),
				);
				const fallback = definition?.createConfig(config.queryId);
				const width = config.w ?? fallback?.w ?? columns;
				config.w = Math.min(columns, Math.max(2, width));
				const children = [
					...(selectedLocation.config.children ?? []),
					config,
				];
				this.store = await this.plugin.dashboardRepository.updateComponent(
					page.id,
					selectedLocation.config.id,
					{ children },
				);
			} else {
				this.store = await this.plugin.dashboardRepository.addComponent(
					page.id,
					config,
				);
			}
		} catch (error) {
			console.error("IOTO Dashboard: paste component config failed", error);
			new Notice(t("DASHBOARD_COMPONENT_CONFIG_PASTE_FAILED"));
			return;
		}
		this.render();
		this.selectComponent(config.id);
		if (missingQuery) {
			new Notice(t("DASHBOARD_COMPONENT_CONFIG_QUERY_FALLBACK"));
		}
		new Notice(t("DASHBOARD_COMPONENT_CONFIG_PASTED"));
	}

	async duplicateSelectedComponent(): Promise<void> {
		if (!this.canDuplicateSelected()) return;
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return;
		const source = findComponentLocation(page.components, id)?.config;
		if (!source) return;
		const suffix = t("DASHBOARD_COMPONENT_COPY_SUFFIX");
		const base = this.componentDisplayName(source);
		const title = base.endsWith(suffix.trim()) ? base : `${base}${suffix}`;
		const result = await this.plugin.dashboardRepository.duplicateComponent(
			page.id,
			id,
			title,
		);
		if (!result) return;
		this.store = result.store;
		this.render();
		this.selectComponent(result.componentId);
		new Notice(t("DASHBOARD_COMPONENT_DUPLICATED", [title]));
	}

	private componentDisplayName(config: DashboardComponentConfig): string {
		const definition = this.registry.get(config.type);
		const name = (
			config.title ??
			(definition
				? t(definition.labelKey as Parameters<typeof t>[0])
				: config.type)
		).trim();
		return name || config.type;
	}

	private pageTargets(excludePageId?: string): PageTarget[] {
		const targets: PageTarget[] = [];
		const others: PageTarget[] = [];
		const currentDashboardId = this.activeDashboard?.id;
		for (const dashboard of this.store?.dashboards ?? []) {
			for (const page of dashboard.pages) {
				if (page.id === excludePageId) continue;
				const entry = { dashboard, page };
				if (dashboard.id === currentDashboardId) targets.push(entry);
				else others.push(entry);
			}
		}
		return [...targets, ...others];
	}

	private pickTargetForComponent(
		picker: TargetPickerKind,
		key: string,
	): void {
		const componentId = this.selectedComponentId;
		if (!componentId) return;
		const apply = (value: string): void => {
			void this.updateComponent(componentId, {
				options: { [key]: value || undefined },
			} as Partial<DashboardComponentConfig>);
		};
		if (picker === "note") {
			new NotePickerModal(this.app, (file) => apply(file.path)).open();
			return;
		}
		if (picker === "command") {
			new CommandPickerModal(this.app, (command) =>
				apply(command.id),
			).open();
			return;
		}
		if (picker === "base") {
			new BaseFilePickerModal(this.app, (file) => {
				// 新文件上的旧视图名不可信，一次 patch 里清掉。
				void this.updateComponent(componentId, {
					options: { basePath: file.path, view: undefined },
				} as unknown as Partial<DashboardComponentConfig>);
			}).open();
			return;
		}
		if (picker === "baseView") {
			void this.pickBaseViewForComponent(componentId);
			return;
		}
		const targets = this.pageTargets(this.activePage?.id);
		if (targets.length === 0) {
			new Notice(t("PICKER_NO_PAGES_FOUND"));
			return;
		}
		new PagePickerModal(
			this.app,
			targets,
			(target) => apply(target.page.id),
			{ describe: (target) => this.describePagePath(target) },
		).open();
	}

	private async pickBaseViewForComponent(componentId: string): Promise<void> {
		const page = this.activePage;
		const config = page
			? findComponentLocation(page.components, componentId)?.config
			: undefined;
		const basePath =
			typeof config?.options?.basePath === "string"
				? config.options.basePath.trim()
				: "";
		if (!basePath) {
			new Notice(t("PICKER_BASE_VIEW_EMPTY"));
			return;
		}
		const file = this.app.vault.getAbstractFileByPath(basePath);
		if (!(file instanceof TFile)) {
			new Notice(t("PICKER_BASE_VIEW_EMPTY"));
			return;
		}
		let views: BaseViewInfo[];
		try {
			const parsed = parseYaml(
				await this.app.vault.cachedRead(file),
			) as unknown;
			views = extractBaseViews(parsed);
		} catch (error) {
			console.error(
				"IOTO Dashboard: failed to read base views",
				basePath,
				error,
			);
			new Notice(t("PICKER_BASE_VIEW_EMPTY"));
			return;
		}
		const choices = baseViewChoices(views);
		if (choices.length === 0) {
			new Notice(t("PICKER_BASE_VIEW_EMPTY"));
			return;
		}
		new BaseViewPickerModal(
			this.app,
			[
				{ name: "", label: t("PICKER_BASE_VIEW_DEFAULT") },
				...choices.map((name) => ({ name, label: name })),
			],
			(name) => {
				void this.updateComponent(componentId, {
					options: { view: name || undefined },
				} as unknown as Partial<DashboardComponentConfig>);
			},
		).open();
	}

	private async moveSelectedComponent(): Promise<void> {
		const page = this.activePage;
		const id = this.selectedComponentId;
		const location = page && id
			? findComponentLocation(page.components, id)
			: undefined;
		if (!page || !location || !this.store) return;
		if (location.depth > 0) return;
		const config = location.config;
		const targets = this.pageTargets(page.id);
		if (targets.length === 0) {
			new Notice(t("DASHBOARD_MOVE_COMPONENT_FAILED"));
			return;
		}
		new PagePickerModal(
			this.app,
			targets,
			(target) => {
				void this.transferSelectedComponent(config, page.id, target);
			},
			{ describe: (target) => this.describePagePath(target) },
		).open();
	}

	private async transferSelectedComponent(
		config: DashboardComponentConfig,
		fromPageId: string,
		target: PageTarget,
	): Promise<void> {
		const repository = this.plugin.dashboardRepository;
		const result = await repository.transferComponent(
			fromPageId,
			config.id,
			target.page.id,
		);
		if (!result) {
			new Notice(t("DASHBOARD_MOVE_COMPONENT_FAILED"));
			return;
		}
		this.store = result.store;
		this.selectedComponentId = null;
		this.plugin.inspectorService.clear(this.leafId);

		const targetPage = this.store.dashboards
			.flatMap((dashboard) => dashboard.pages)
			.find((page) => page.id === target.page.id);
		const moved = targetPage?.components.find(
			(item) => item.id === result.componentId,
		);
		if (moved && targetPage) {
			const bounds = this.boundsFor(moved, targetPage);
			const next = clampSize(moved.w, moved.h, bounds);
			if (next.w !== moved.w || next.h !== moved.h) {
				this.store = await repository.updateComponent(
					targetPage.id,
					result.componentId,
					next,
				);
			}
		}

		this.render();
		new Notice(
			t("DASHBOARD_MOVE_COMPONENT_DONE", [
				this.componentDisplayName(moved ?? config),
				target.dashboard.name,
				target.page.name,
			]),
		);
	}

	private async moveSelectedIntoContainer(): Promise<void> {
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return;
		const location = findComponentLocation(page.components, id);
		if (!location || location.depth !== 0) return;
		if (location.config.type === "container") return;
		const targets: ContainerTarget[] = page.components
			.filter((component) => component.type === "container")
			.map((component) => ({
				id: component.id,
				label: this.componentDisplayName(component),
			}));
		if (targets.length === 0) return;
		new ContainerPickerModal(this.app, targets, (target) => {
			void this.reparentSelectedComponent(target.id);
		}).open();
	}

	private async moveSelectedOutOfContainer(): Promise<void> {
		await this.reparentSelectedComponent(null);
	}

	private async reparentSelectedComponent(
		targetContainerId: string | null,
	): Promise<void> {
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return;
		const location = findComponentLocation(page.components, id);
		if (!location) return;
		const name = this.componentDisplayName(location.config);
		const targetConfig =
			targetContainerId === null
				? undefined
				: findComponentLocation(page.components, targetContainerId)?.config;
		const targetName = targetConfig
			? this.componentDisplayName(targetConfig)
			: "";
		const result =
			await this.plugin.dashboardRepository.reparentComponent(
				page.id,
				id,
				targetContainerId,
			);
		if (!result) {
			new Notice(t("DASHBOARD_MOVE_COMPONENT_FAILED"));
			return;
		}
		this.store = result;
		this.render();
		this.selectComponent(id);
		new Notice(
			targetContainerId === null
				? t("DASHBOARD_MOVED_OUT_OF_CONTAINER", [name])
				: t("DASHBOARD_MOVED_INTO_CONTAINER", [name, targetName]),
		);
	}

	private async dissolveSelectedContainer(): Promise<void> {
		const page = this.activePage;
		const id = this.selectedComponentId;
		if (!page || !id) return;
		const store = await this.plugin.dashboardRepository.dissolveContainer(
			page.id,
			id,
		);
		if (!store) return;
		this.store = store;
		this.selectedComponentId = null;
		this.plugin.inspectorService.clear(this.leafId);
		this.render();
	}

	private confirmRemoveSelected(): void {
		const id = this.selectedComponentId;
		if (!id) return;
		this.confirmRemove(id);
	}

	private confirmRemove(componentId: string): void {
		const page = this.activePage;
		const config = page
			? findComponentLocation(page.components, componentId)?.config
			: undefined;
		const count = config?.children?.length ?? 0;
		const message =
			count > 0
				? t("DASHBOARD_CONTAINER_REMOVE_CONFIRM", [String(count)])
				: t("INSPECTOR_REMOVE_CONFIRM");
		new ConfirmModal(this.app, t("INSPECTOR_TITLE"), message, () =>
			void this.removeComponent(componentId),
		).open();
	}

	private async removeComponent(componentId: string): Promise<void> {
		const page = this.activePage;
		if (!page) return;
		const target = findComponentLocation(page.components, componentId);
		const selected = this.selectedComponentId;
		const selectedRemoved =
			selected !== null &&
			(selected === componentId ||
				(target !== null &&
					containsComponent(target.config, selected)));
		this.store = await this.plugin.dashboardRepository.removeComponent(
			page.id,
			componentId,
		);
		if (selectedRemoved) {
			this.selectedComponentId = null;
			this.plugin.inspectorService.clear(this.leafId);
		}
		this.render();
	}

	private observeContainerWidth(): void {
		if (typeof ResizeObserver === "undefined") return;
		this.resizeObserver = new ResizeObserver((entries) => {
			const width =
				entries[0]?.contentRect.width ?? this.contentEl.clientWidth;
			this.setNarrow(width < 700);
		});
		this.resizeObserver.observe(this.contentEl);
	}

	private setNarrow(narrow: boolean): void {
		if (this.isNarrow === narrow) return;
		this.isNarrow = narrow;
		this.contentEl.toggleClass("is-narrow", narrow);
	}

	private armDragSort(
		grid: HTMLElement,
		card: HTMLElement,
		componentId: string,
		event: PointerEvent,
	): void {
		const handle = event.currentTarget as HTMLElement | null;
		if (!handle) return;
		const win = card.ownerDocument.defaultView ?? window;
		armPointerDrag(handle, event, {
			onActivate: (startEvent) =>
				this.startDragSession(
					grid,
					card,
					componentId,
					handle,
					startEvent,
					win,
				),
		});
	}

	private startDragSession(
		grid: HTMLElement,
		card: HTMLElement,
		componentId: string,
		handle: HTMLElement,
		startEvent: PointerEvent,
		win: Window,
	): void {
		const pageGrid = this.gridEl;
		const page = this.activePage;
		const location = page
			? findComponentLocation(page.components, componentId)
			: undefined;
		if (!pageGrid || !page || !location) return;
		startEvent.preventDefault();
		this.beginInteraction();
		this.contentEl.addClass("is-dragging");
		try {
			handle.setPointerCapture(startEvent.pointerId);
		} catch {
			// Capture is best-effort; document listeners still receive moves.
		}

		const sourceParentId = location.parent?.id ?? null;
		const draggingContainer = location.config.type === "container";
		this.dropRectCache.clear();
		this.clearDropPreview();
		const startX = startEvent.clientX;
		const startY = startEvent.clientY;
		const reduceMotion =
			typeof win.matchMedia === "function" &&
			win.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const ghost = this.createDragGhost(card);
		this.dragGhost = ghost;
		card.addClass("is-dragging");
		card.addClass("is-placeholder");

		const pointer = { x: startX, y: startY };
		let rects = this.measureCards(grid);
		let frame: number | null = null;
		let dirty = true;

		const tick = (): void => {
			frame = null;
			const scrolled = this.applyAutoScroll(pointer.y);
			if (scrolled !== 0) {
				// Cached rects stay valid: only the viewport moved.
				for (const rect of rects.values()) rect.top -= scrolled;
				this.shiftDropRects(scrolled);
				dirty = true;
			}
			if (dirty) {
				dirty = false;
				const next = this.resolveDropTarget(
					pointer.x,
					pointer.y,
					componentId,
					draggingContainer,
				);
				const moved = this.applyDropPreview(
					next,
					grid,
					card,
					componentId,
					pointer.x,
					pointer.y,
					rects,
					reduceMotion,
					sourceParentId,
				);
				if (moved) {
					rects = this.measureCards(grid);
					this.dropRectCache.delete(grid);
				}
			}
			// Keep the loop alive only while the pointer keeps the page scrolling.
			if (scrolled !== 0) frame = win.requestAnimationFrame(tick);
		};
		const schedule = (): void => {
			if (frame === null) frame = win.requestAnimationFrame(tick);
		};
		schedule();

		bindPointerSession(handle, startEvent.pointerId, {
			onMove: (moveEvent) => {
				pointer.x = moveEvent.clientX;
				pointer.y = moveEvent.clientY;
				ghost.style.transform = `translate3d(${pointer.x - startX}px, ${pointer.y - startY}px, 0)`;
				dirty = true;
				schedule();
			},
			onFinish: (cancelled) => {
				if (frame !== null) win.cancelAnimationFrame(frame);
				frame = null;
				this.clearDropPreview();
				this.dropRectCache.clear();
				this.removeDragGhost();
				this.contentEl.removeClass("is-dragging");
				card.removeClass("is-dragging");
				card.removeClass("is-placeholder");
				if (cancelled) {
					this.abortInteraction();
					return;
				}
				const next = this.resolveDropTarget(
					pointer.x,
					pointer.y,
					componentId,
					draggingContainer,
				);
				void this.commitDrop(componentId, next);
			},
		});
	}

	/** Detached visual clone that follows the pointer; the card stays as a slot. */
	private createDragGhost(card: HTMLElement): HTMLElement {
		const rect = card.getBoundingClientRect();
		const ghost = card.cloneNode(true) as HTMLElement;
		ghost.removeAttribute("data-component-id");
		ghost.removeAttribute("data-card-signature");
		ghost.addClass("ioto-custom-dashboard-view");
		ghost.addClass("ioto-drag-ghost");
		ghost.style.left = `${rect.left}px`;
		ghost.style.top = `${rect.top}px`;
		ghost.style.width = `${rect.width}px`;
		ghost.style.height = `${rect.height}px`;
		card.ownerDocument.body.appendChild(ghost);
		return ghost;
	}

	private removeDragGhost(): void {
		this.dragGhost?.remove();
		this.dragGhost = null;
	}

	/**
	 * Nearest top-level container under the pointer, else the page grid.
	 * Returns `null` outside the page grid so a stray release cancels instead
	 * of silently reordering. Rects are cached per grid and dropped whenever
	 * the viewport or the grid's own scroll changes.
	 */
	private resolveDropTarget(
		x: number,
		y: number,
		draggedId: string,
		draggingContainer: boolean,
	): DropTarget | null {
		const pageGrid = this.gridEl;
		const page = this.activePage;
		if (!pageGrid || !page) return null;
		const pageRect = pageGrid.getBoundingClientRect();
		if (
			x < pageRect.left ||
			x > pageRect.right ||
			y < pageRect.top ||
			y > pageRect.bottom
		) {
			return null;
		}
		if (!draggingContainer) {
			const stack = this.contentEl.ownerDocument.elementsFromPoint(x, y);
			for (const node of stack) {
				const element = node as HTMLElement;
				const id = element.dataset?.componentId;
				if (!id || id === draggedId) continue;
				if (element.dataset.componentType !== "container") continue;
				const nested = element.querySelector<HTMLElement>(
					":scope > .ioto-dashboard-card-body > .ioto-dashboard-grid.is-nested",
				);
				if (!nested) continue;
				const nestedRect = nested.getBoundingClientRect();
				const insideGrid =
					x >= nestedRect.left &&
					x <= nestedRect.right &&
					y >= nestedRect.top &&
					y <= nestedRect.bottom;
				const children =
					findComponentLocation(page.components, id)?.config.children ?? [];
				const index = insideGrid
					? dropIndex(
							[...this.rectsForGrid(nested).values()],
							x,
							y,
							draggedId,
						)
					: children.length;
				return { parentId: id, containerEl: element, grid: nested, index };
			}
		}
		return {
			parentId: null,
			containerEl: null,
			grid: pageGrid,
			index: dropIndex(
				[...this.rectsForGrid(pageGrid).values()],
				x,
				y,
				draggedId,
			),
		};
	}

	private rectsForGrid(grid: HTMLElement): Map<string, CardRect> {
		const cached = this.dropRectCache.get(grid);
		if (cached && cached.scrollTop === grid.scrollTop) return cached.rects;
		const rects = this.measureCards(grid);
		this.dropRectCache.set(grid, { scrollTop: grid.scrollTop, rects });
		return rects;
	}

	/** Auto-scroll moved the viewport: shift the page grid, drop the rest. */
	private shiftDropRects(delta: number): void {
		const pageGrid = this.gridEl;
		for (const [key, entry] of this.dropRectCache) {
			if (key !== pageGrid) {
				this.dropRectCache.delete(key);
				continue;
			}
			for (const rect of entry.rects.values()) rect.top -= delta;
		}
	}

	/**
	 * Same parent keeps the existing DOM reorder + FLIP. Cross parent never
	 * moves the real card: it paints a container highlight and an insertion
	 * line so the final `render()` does the only DOM move.
	 */
	private applyDropPreview(
		target: DropTarget | null,
		sourceGrid: HTMLElement,
		card: HTMLElement,
		componentId: string,
		x: number,
		y: number,
		rects: Map<string, CardRect>,
		reduceMotion: boolean,
		sourceParentId: string | null,
	): boolean {
		if (!target) {
			this.clearDropPreview();
			card.addClass("is-placeholder");
			return false;
		}
		if (target.parentId === sourceParentId) {
			this.clearDropPreview();
			card.addClass("is-placeholder");
			return this.reorderPreview(
				sourceGrid,
				card,
				componentId,
				x,
				y,
				rects,
				reduceMotion,
			);
		}
		card.removeClass("is-placeholder");
		this.paintCrossPreview(target);
		return false;
	}

	private paintCrossPreview(target: DropTarget): void {
		const key = `${target.parentId ?? "page"}|${target.index}|${target.grid.scrollTop}`;
		if (key === this.dropPreviewKey) return;
		this.clearDropPreview();
		this.dropPreviewKey = key;
		if (target.containerEl) {
			target.containerEl.addClass("is-drop-target");
			this.dropTargetEl = target.containerEl;
		}
		const grid = target.grid;
		const rects = [...this.rectsForGrid(grid).values()];
		if (rects.length === 0) {
			const hint = grid.createDiv({ cls: "ioto-drop-hint" });
			hint.setText(t("DASHBOARD_DROP_HINT"));
			this.dropHintEl = hint;
			return;
		}
		const line = insertionLine(rects, target.index, this.readGridMetrics(grid).gap);
		if (!line) return;
		const gridRect = grid.getBoundingClientRect();
		const indicator = grid.createDiv({ cls: "ioto-drop-indicator" });
		indicator.style.top = `${line.top - gridRect.top + grid.scrollTop}px`;
		indicator.style.left = `${line.left - gridRect.left + grid.scrollLeft}px`;
		indicator.style.width = `${line.width}px`;
		this.dropIndicatorEl = indicator;
	}

	private clearDropPreview(): void {
		this.dropTargetEl?.removeClass("is-drop-target");
		this.dropTargetEl = null;
		this.dropIndicatorEl?.remove();
		this.dropIndicatorEl = null;
		this.dropHintEl?.remove();
		this.dropHintEl = null;
		this.dropPreviewKey = "";
	}

	private reorderPreview(
		grid: HTMLElement,
		card: HTMLElement,
		componentId: string,
		x: number,
		y: number,
		rects: Map<string, CardRect>,
		reduceMotion: boolean,
	): boolean {
		const cards: HTMLElement[] = [];
		for (const child of Array.from(grid.children)) {
			if (child.classList.contains("ioto-dashboard-card")) {
				cards.push(child as HTMLElement);
			}
		}
		const others = cards.filter((element) => element !== card);
		const reference =
			others[dropIndex([...rects.values()], x, y, componentId)] ?? null;
		if (card.nextElementSibling === reference) return false;
		if (reduceMotion) {
			grid.insertBefore(card, reference);
			return true;
		}
		this.flip(others, () => grid.insertBefore(card, reference));
		return true;
	}

	/** Measures every card once; callers reuse the cache until a reorder. */
	private measureCards(grid: HTMLElement): Map<string, CardRect> {
		const rects = new Map<string, CardRect>();
		for (const child of Array.from(grid.children)) {
			const element = child as HTMLElement;
			const id = element.dataset.componentId;
			if (!id) continue;
			const rect = element.getBoundingClientRect();
			rects.set(id, {
				id,
				top: rect.top,
				left: rect.left,
				width: rect.width,
				height: rect.height,
			});
		}
		return rects;
	}

	/** FLIP: measure → mutate → animate the visual delta away. */
	private flip(elements: HTMLElement[], mutate: () => void): void {
		const first = new Map<HTMLElement, DOMRect>();
		for (const element of elements) {
			first.set(element, element.getBoundingClientRect());
		}
		mutate();
		for (const element of elements) {
			const before = first.get(element);
			if (!before) continue;
			const after = element.getBoundingClientRect();
			const dx = before.left - after.left;
			const dy = before.top - after.top;
			if (dx === 0 && dy === 0) continue;
			element.animate(
				[
					{ transform: `translate(${dx}px, ${dy}px)` },
					{ transform: "none" },
				],
				{ duration: 160, easing: "cubic-bezier(.2,.8,.2,1)" },
			);
		}
	}

	/** Edge auto-scroll; returns the applied delta so callers can shift caches. */
	private applyAutoScroll(pointerY: number): number {
		const scroller = this.contentEl;
		if (scroller.scrollHeight <= scroller.clientHeight + 1) return 0;
		const rect = scroller.getBoundingClientRect();
		const edge = 40;
		let delta = 0;
		if (pointerY < rect.top + edge) {
			delta = -Math.ceil((rect.top + edge - pointerY) / 2);
		} else if (pointerY > rect.bottom - edge) {
			delta = Math.ceil((pointerY - (rect.bottom - edge)) / 2);
		}
		if (delta === 0) return 0;
		const before = scroller.scrollTop;
		scroller.scrollTop = before + delta;
		return scroller.scrollTop - before;
	}

	private async commitDrop(
		componentId: string,
		target: DropTarget | null,
	): Promise<void> {
		const page = this.activePage;
		if (!page || !target) {
			this.abortInteraction();
			return;
		}
		const location = findComponentLocation(page.components, componentId);
		if (!location) {
			this.abortInteraction();
			return;
		}
		const sourceParentId = location.parent?.id ?? null;
		this.clearDropPreview();
		if (target.parentId !== sourceParentId) {
			const name = this.componentDisplayName(location.config);
			const targetConfig = target.parentId
				? findComponentLocation(page.components, target.parentId)?.config
				: undefined;
			const result = await this.plugin.dashboardRepository.reparentComponent(
				page.id,
				componentId,
				target.parentId,
				target.index,
			);
			if (!result) {
				new Notice(t("DASHBOARD_MOVE_COMPONENT_FAILED"));
				this.abortInteraction();
				return;
			}
			// Width clamping does not change the render signature; render unconditionally.
			this.store = result;
			this.endInteraction();
			this.render();
			this.selectComponent(componentId);
			new Notice(
				target.parentId === null
					? t("DASHBOARD_MOVED_OUT_OF_CONTAINER", [name])
					: t("DASHBOARD_MOVED_INTO_CONTAINER", [
							name,
							targetConfig
								? this.componentDisplayName(targetConfig)
								: "",
						]),
			);
			return;
		}
		const order: string[] = [];
		for (const child of Array.from(target.grid.children)) {
			const id = (child as HTMLElement).dataset?.componentId;
			if (id) order.push(id);
		}
		const toIndex = order.indexOf(componentId);
		const fromIndex = location.index;
		const changed = toIndex >= 0 && toIndex !== fromIndex;
		if (changed) {
			this.store = await this.plugin.dashboardRepository.moveComponent(
				page.id,
				componentId,
				toIndex,
				sourceParentId,
			);
		}
		const rendered = this.endInteraction();
		if (changed && !rendered) this.render();
	}

	private readGridMetrics(grid: HTMLElement): GridMetrics {
		let gap = 12;
		let rowHeight = 72;
		let columns = this.activePage?.columns === 24 ? 24 : 12;
		const style = grid.ownerDocument.defaultView?.getComputedStyle(grid);
		if (style) {
			const parsedGap = Number.parseFloat(
				style.getPropertyValue("column-gap"),
			);
			if (Number.isFinite(parsedGap)) gap = parsedGap;
			const parsedRow = Number.parseFloat(
				style.getPropertyValue("grid-auto-rows"),
			);
			if (Number.isFinite(parsedRow) && parsedRow > 0) rowHeight = parsedRow;
			// Nested grids inherit their own column count from the container card.
			const parsedColumns = Number.parseInt(
				style.getPropertyValue("--ioto-dashboard-columns"),
				10,
			);
			if (Number.isFinite(parsedColumns) && parsedColumns > 0) {
				columns = parsedColumns;
			}
		}
		return gridMetrics(grid.clientWidth, columns, gap, rowHeight);
	}

	private startResize(
		grid: HTMLElement,
		card: HTMLElement,
		config: DashboardComponentConfig,
		event: PointerEvent,
	): void {
		if (event.button !== 0) return;
		const handle = event.currentTarget as HTMLElement | null;
		if (!handle) return;
		event.preventDefault();
		event.stopPropagation();
		this.beginInteraction();
		const win = card.ownerDocument.defaultView ?? window;
		const startX = event.clientX;
		const startY = event.clientY;
		const metrics = this.readGridMetrics(grid);
		const bounds = this.boundsFor(config);
		const startSize = clampSize(config.w, config.h, bounds);
		const startRect = card.getBoundingClientRect();
		const overlays = this.createResizeOverlays(grid);
		const pointer = { x: startX, y: startY };
		let snapped = { ...startSize };
		let frame: number | null = null;
		let dirty = true;

		const tick = (): void => {
			frame = null;
			if (!dirty) return;
			dirty = false;
			const gridRect = grid.getBoundingClientRect();
			const left = startRect.left - gridRect.left;
			const top = startRect.top - gridRect.top;
			const maxWidth = Math.max(60, gridRect.width - left);
			const width = Math.min(
				maxWidth,
				Math.max(60, startRect.width + (pointer.x - startX)),
			);
			const rawHeight = Math.max(
				20,
				metrics.stepY,
				startRect.height + (pointer.y - startY),
			);
			snapped = snapSize(width, rawHeight, metrics, bounds);
			const rowHeight = Math.max(1, metrics.stepY - metrics.gap);
			const snapWidth = snapped.w * metrics.columnWidth + (snapped.w - 1) * metrics.gap;
			const snapHeight = snapped.h * rowHeight + (snapped.h - 1) * metrics.gap;
			const ghostWidth =
				snapped.w >= bounds.maxW ? Math.min(width, snapWidth) : width;
			const ghostHeight =
				snapped.h >= bounds.maxH ? Math.min(rawHeight, snapHeight) : rawHeight;
			overlays.ghost.style.left = `${left}px`;
			overlays.ghost.style.top = `${top}px`;
			overlays.ghost.style.width = `${ghostWidth}px`;
			overlays.ghost.style.height = `${ghostHeight}px`;
			overlays.ghost.dataset.size = `${Math.round(ghostWidth)}×${Math.round(ghostHeight)}`;

			overlays.snap.style.left = `${left}px`;
			overlays.snap.style.top = `${top}px`;
			overlays.snap.style.width = `${snapWidth}px`;
			overlays.snap.style.height = `${snapHeight}px`;
			if (snapped.h >= bounds.maxH) overlays.snap.dataset.limit = "max";
			else delete overlays.snap.dataset.limit;
		};
		const schedule = (): void => {
			if (frame === null) frame = win.requestAnimationFrame(tick);
		};
		schedule();

		try {
			handle.setPointerCapture(event.pointerId);
		} catch {
			// Capture is best-effort; document listeners still receive moves.
		}
		bindPointerSession(handle, event.pointerId, {
			onMove: (moveEvent) => {
				pointer.x = moveEvent.clientX;
				pointer.y = moveEvent.clientY;
				dirty = true;
				schedule();
			},
			onFinish: (cancelled) => {
				if (frame !== null) win.cancelAnimationFrame(frame);
				frame = null;
				this.removeResizeOverlays();
				if (cancelled) {
					this.abortInteraction();
					return;
				}
				if (snapped.w === startSize.w && snapped.h === startSize.h) {
					this.endInteraction();
					return;
				}
				void this.commitResize(config.id, snapped, startSize);
			},
		});
	}

	private createResizeOverlays(grid: HTMLElement): {
		ghost: HTMLElement;
		snap: HTMLElement;
	} {
		const doc = grid.ownerDocument;
		const ghost = doc.createElement("div");
		ghost.addClass("ioto-card-resize-ghost");
		const snap = doc.createElement("div");
		snap.addClass("ioto-card-resize-snap");
		grid.appendChild(ghost);
		grid.appendChild(snap);
		const overlays = { ghost, snap };
		this.resizeOverlays = overlays;
		return overlays;
	}

	private removeResizeOverlays(): void {
		this.resizeOverlays?.ghost.remove();
		this.resizeOverlays?.snap.remove();
		this.resizeOverlays = null;
	}

	private async commitResize(
		componentId: string,
		size: { w: number; h: number },
		start: { w: number; h: number },
	): Promise<void> {
		const pageId = this.activePage?.id;
		if (!pageId) {
			this.abortInteraction();
			return;
		}
		const changed = size.w !== start.w || size.h !== start.h;
		if (changed) {
			this.store = await this.plugin.dashboardRepository.updateComponent(
				pageId,
				componentId,
				{ w: size.w, h: size.h },
			);
		}
		const rendered = this.endInteraction();
		if (changed && !rendered) this.render();
	}

	private publishRequests(): void {
		if (!this.store || !this.hub) return;
		const queries = this.queryRepository();
		const plan = collectPageRequests(
			this.activePage,
			this.registry,
			queries,
			{ editMode: this.editMode },
		);
		this.hub.setRequests(plan.metricRequests);
		this.hub.setDatasetRequests(plan.datasetRequests);
	}

	private metricKeyOf(config: DashboardComponentConfig): string {
		const definition = this.registry.get(config.type);
		if (!definition?.toMetricRequest) return "";
		return metricKey(
			definition.toMetricRequest(
				config,
				this.queryRepository().get(config.queryId),
			),
		);
	}

	private openComponentPicker(): void {
		new ComponentPickerModal(
			this.app,
			this.registry.list(),
			(definition) => {
				void (async () => {
					const queries = this.queryRepository();
					let queryId = "";
					if (!definition.queryless) {
						const preferred = queries.get(definition.defaultQueryId);
						const targets = queryTargetsFor(definition);
						const target = targets[0] ?? "task";
						const objectQuery = queries.defaultFor(target);
						queryId =
							preferred?.id ??
							objectQuery?.id ??
							queries.defaultFor("task")?.id ??
							"builtin:tasks-all";
						if (
							!preferred &&
							!objectQuery &&
							(target === "file" || target === "folder")
						) {
							new Notice(t("DASHBOARD_NEED_QUERY"));
							return;
						}
					}
					const config: DashboardComponentConfig = {
						...definition.createConfig(queryId),
						id: `component:${Date.now()}`,
						type: definition.type,
						queryId,
					};
					const pageId = this.activePage?.id;
					if (!pageId) return;
					this.store = await this.plugin.dashboardRepository.addComponent(
						pageId,
						config,
					);
					this.editMode = true;
					this.arrangeSessions.clear();
					this.selectedComponentId = config.id;
					this.render();
					this.selectComponent(config.id, "first");
				})();
			},
			{
				layout: this.plugin.settings.modalLayout ?? "card",
				onLayoutChange: (layout) => {
					this.plugin.settings.modalLayout = layout;
					void this.plugin.saveSettings();
				},
			},
		).open();
	}

	private openQueryManager(): void {
		const queries = this.queryRepository();
		new QueryManagerModal(
			this.app,
			queries.list(),
			(queryId) =>
				this.store
					? this.plugin.dashboardRepository.referenceCount(
							this.store,
							queryId,
						)
					: 0,
			{
				onNew: (target, onAdopted) =>
					this.openQueryEditor(null, target, onAdopted),
				onEdit: (query, onAdopted) =>
					this.openQueryEditor(query, undefined, onAdopted),
				onDuplicate: async (query) => {
					const all = this.queryRepository().list();
					const takenIds = new Set(all.map((item) => item.id));
					const takenNames = new Set(all.map((item) => item.name));
					const sourceName = query.nameKey
						? t(query.nameKey as Parameters<typeof t>[0])
						: query.name;
					const copy: QueryDefinition = {
						...structuredClone(query),
						id: uniqueQueryId(takenIds),
						name: uniqueCopyName(
							sourceName,
							takenNames,
							t("DASHBOARD_COPY_SUFFIX"),
						),
					};
					delete copy.nameKey;
					this.store = await this.plugin.dashboardRepository.addQuery(copy);
					this.queriesVersion += 1;
					this.hub?.scheduleRefresh(0);
					this.render();
					const created = this.store?.queries.find(
						(item) => item.id === copy.id,
					);
					return created
						? { queries: this.queryRepository().list(), created }
						: null;
				},
				onExport: (query) =>
					this.plugin.transfer.exportQuery(query.id),
				onImport: (onImported) =>
					this.plugin.transfer.importQuery(() => {
						this.store = this.plugin.getDashboardStore();
						this.queriesVersion += 1;
						this.hub?.scheduleRefresh(0);
						this.render();
						onImported(this.queryRepository().list());
					}),
				onDelete: (query, onDeleted) => {
					const references = this.store
						? this.plugin.dashboardRepository.referenceCount(
								this.store,
								query.id,
							)
						: 0;
					new ConfirmModal(
						this.app,
						t("QUERY_DELETE_CONFIRM_TITLE"),
						t("QUERY_DELETE_CONFIRM_MSG", [String(references)]),
						() => {
							void (async () => {
								this.store =
									await this.plugin.dashboardRepository.deleteQuery(query.id);
								this.queriesVersion += 1;
								this.hub?.scheduleRefresh(0);
								this.render();
								onDeleted(this.queryRepository().list());
							})();
						},
					).open();
				},
				onDeleteMany: (queries, onDeleted) => {
					void (async () => {
						this.store =
							await this.plugin.dashboardRepository.deleteQueries(
								queries.map((item) => item.id),
							);
						this.queriesVersion += 1;
						this.hub?.scheduleRefresh(0);
						this.render();
						onDeleted(this.queryRepository().list());
					})();
				},
			},
			{
				layout: this.plugin.settings.modalLayout ?? "list",
				onLayoutChange: (layout) => {
					this.plugin.settings.modalLayout = layout;
					void this.plugin.saveSettings();
				},
			},
		).open();
	}

	private editComponentQuery(
		query: QueryDefinition,
		componentId: string | null,
	): void {
		if (!componentId) return;
		switch (queryEditMode(query)) {
			case "missing":
				return;
			case "edit":
				this.openQueryEditor(query);
				return;
			case "duplicate": {
				const all = this.queryRepository().list();
				const copy: QueryDefinition = {
					...structuredClone(query),
					id: uniqueQueryId(new Set(all.map((item) => item.id))),
					name: uniqueCopyName(
						queryDisplayName(query),
						new Set(all.map((item) => item.name)),
						t("DASHBOARD_COPY_SUFFIX"),
					),
				};
				delete copy.nameKey;
				this.openQueryEditor(copy, undefined, ({ created }) =>
					this.adoptComponentQuery(created, componentId),
				);
				return;
			}
		}
	}

	private createComponentQuery(
		target: QueryTarget,
		componentId: string | null,
	): void {
		this.openQueryEditor(null, target, ({ created }) =>
			this.adoptComponentQuery(created, componentId),
		);
	}

	private adoptComponentQuery(
		created: QueryDefinition,
		componentId: string | null,
	): void {
		const page = this.activePage;
		if (!componentId || !page) return;
		const location = findComponentLocation(page.components, componentId);
		if (!location) return;
		const definition = this.registry.get(location.config.type);
		if (!definition) return;
		if (!queryTargetsFor(definition).includes(created.target)) {
			new Notice(
				t("INSPECTOR_QUERY_CREATED_INCOMPATIBLE", [
					queryTargetLabel(created.target),
				]),
			);
			return;
		}
		void this.updateComponent(componentId, { queryId: created.id });
	}

	private openQueryEditor(
		initial: QueryDefinition | null,
		initialTarget?: QueryTarget,
		onAdopted?: (result: QueryMutationResult) => void,
	): void {
		new QueryEditModal(
			this.app,
			initial,
			(query) => {
				void (async () => {
					const exists = this.store?.queries.some(
						(item) => item.id === query.id,
					);
					try {
						this.store = exists
							? await this.plugin.dashboardRepository.updateQuery(query)
							: await this.plugin.dashboardRepository.addQuery(query);
					} catch (error) {
						console.warn(
							"IOTO Dashboard: query save failed",
							error,
						);
						new Notice(t("QUERY_SAVE_FAILED"));
						return;
					}
					this.queriesVersion += 1;
					this.hub?.scheduleRefresh(0);
					this.render();
					const created = this.store?.queries.find(
						(item) => item.id === query.id,
					);
					if (created && onAdopted) {
						onAdopted({
							queries: this.queryRepository().list(),
							created,
						});
					}
				})();
			},
			initialTarget,
			this.plugin.getIndexConfig(),
		).open();
	}

	private confirmAction(options: {
		title: string;
		message: string;
	}): Promise<boolean> {
		return new Promise((resolve) => {
			let confirmed = false;
			const modal = new ConfirmModal(
				this.app,
				options.title,
				options.message,
				() => {
					confirmed = true;
					resolve(true);
				},
			);
			const previousOnClose = modal.onClose.bind(modal);
			modal.onClose = () => {
				previousOnClose();
				if (!confirmed) resolve(false);
			};
			modal.open();
		});
	}

	private async runCommandWithContext(options: {
		commandId: string;
		context: "none" | "note" | "active";
		notePath?: string;
		restoreOnFailure: boolean;
	}): Promise<boolean> {
		const commandId = options.commandId.trim();
		if (!commandId) return false;
		let targetFile: TFile | null = null;
		if (options.context === "note") {
			const path = options.notePath?.trim() ?? "";
			const node = path
				? this.app.vault.getAbstractFileByPath(path)
				: null;
			if (!(node instanceof TFile)) {
				new Notice(t("BUTTON_COMMAND_NOTE_MISSING"));
				return false;
			}
			targetFile = node;
		} else if (options.context === "active") {
			const active = this.app.workspace.getActiveFile();
			if (!active) {
				new Notice(t("BUTTON_COMMAND_NO_ACTIVE_NOTE"));
				return false;
			}
			targetFile = active;
		}
		const previousFile = this.app.workspace.getActiveFile();
		const previousLeaf = this.app.workspace.getMostRecentLeaf();
		let openedLeaf: WorkspaceLeaf | null = null;
		const restore = async (): Promise<void> => {
			if (!options.restoreOnFailure) return;
			if (openedLeaf) {
				openedLeaf.detach();
				openedLeaf = null;
			}
			if (previousLeaf && previousFile) {
				await previousLeaf.openFile(previousFile, { active: true });
			} else if (previousLeaf) {
				this.app.workspace.setActiveLeaf(previousLeaf);
			}
		};
		try {
			if (targetFile) {
				openedLeaf = this.app.workspace.getLeaf("tab");
				await openedLeaf.openFile(targetFile, { active: true });
			}
			const ok =
				this.app.commands.executeCommandById(commandId) === true;
			if (!ok) await restore();
			return ok;
		} catch (error) {
			console.error(
				"IOTO Dashboard: button command context failed",
				commandId,
				error,
			);
			await restore();
			return false;
		}
	}

	private async openNote(
		path: string,
		line?: number,
		newTab = false,
	): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		const leaf = this.app.workspace.getLeaf(newTab ? "tab" : false);
		await leaf.openFile(file, { eState: { line: line ?? 0 } });
	}

	private openPageById(pageId: string): void {
		const target = this.store
			? findDashboardForPage(this.store, pageId)
			: undefined;
		if (!target) {
			new Notice(t("BUTTON_PAGE_MISSING"));
			return;
		}
		if (target.id === this.activeDashboard?.id) {
			this.switchPage(pageId);
			return;
		}
		void this.plugin.activateCustomDashboard(target.id, { pageId });
	}

	/** First alias when enabled; empty string when the path is not a live file. */
	private noteNameForPath(path: string): string {
		const node = this.app.vault.getAbstractFileByPath(path);
		if (!(node instanceof TFile)) return "";
		const frontmatter = this.app.metadataCache.getFileCache(node)
			?.frontmatter as Record<string, unknown> | undefined;
		return noteDisplayName(basenameOf(path), frontmatter, {
			useFirstAliasAsNoteName:
				this.plugin.settings.useFirstAliasAsNoteName,
		});
	}

	private describeTarget(picker: TargetPickerKind, value: string): string {
		const stored = value.trim();
		if (!stored) return "";
		if (picker === "note") {
			return (
				this.noteNameForPath(stored) ||
				stored.split("/").pop()?.replace(/\.md$/i, "") ||
				stored
			);
		}
		if (picker === "command") {
			return (
				this.app.commands
					.listCommands()
					.find((command) => command.id === stored)?.name ?? stored
			);
		}
		if (picker === "base") {
			return stored.split("/").pop()?.replace(/\.base$/i, "") || stored;
		}
		if (picker === "baseView") {
			return stored;
		}
		const dashboard = this.store
			? findDashboardForPage(this.store, stored)
			: undefined;
		const page = dashboard?.pages.find((item) => item.id === stored);
		return dashboard && page ? `${dashboard.name} / ${page.name}` : stored;
	}

	private async openVaultTarget(
		path: string,
		line: number | undefined,
		newTab: boolean,
	): Promise<void> {		if (!path) return;
		let node: TAbstractFile | null =
			this.app.vault.getAbstractFileByPath(path);

		// 兜底：单元格里若不是绝对路径（如 [[笔记]] 文本），按链接解析
		if (!node) {
			node = this.app.metadataCache.getFirstLinkpathDest(path, "");
		}

		// 文件夹必须先于文件判定，否则会走 openFile 失败
		if (node instanceof TFolder) {
			this.openFolderContents(node.path);
			return;
		}
		if (node instanceof TFile) {
			const leaf = this.app.workspace.getLeaf(newTab ? "tab" : false);
			await leaf.openFile(node, { eState: { line: line ?? 0 } });
			return;
		}
		new Notice(t("TABLE_LINK_MISSING", [path]));
	}

	private resolvePreviewLink(
		linktext: string,
		sourcePath: string,
	): { path: string; subpath?: string } | null {
		const raw = linktext.trim();
		if (!raw) return null;
		const parsed = parsePreviewLink(raw);
		if (!parsed) return null;
		const subpath = parsed.subpath || undefined;
		if (!parsed.path) {
			return sourcePath ? { path: sourcePath, subpath } : null;
		}
		const file = this.app.metadataCache.getFirstLinkpathDest(
			parsed.path,
			sourcePath,
		);
		return file instanceof TFile ? { path: file.path, subpath } : null;
	}

	private openExternalLink(href: string): void {
		let protocol = "";
		try {
			protocol = new URL(href).protocol;
		} catch {
			return;
		}
		if (
			protocol !== "http:" &&
			protocol !== "https:" &&
			protocol !== "mailto:"
		) {
			return;
		}
		window.open(href, "_blank", "noopener");
	}

	private openFolderContents(path: string): void {
		new FolderContentsModal(this.app, {
			rootPath: path,
			openFile: (filePath) => void this.openNote(filePath, undefined, true),
			reveal: (target) => void this.revealInExplorer(target),
			resolvePreviewLink: (linktext, sourcePath) =>
				this.resolvePreviewLink(linktext, sourcePath),
			openExternalLink: (href) => this.openExternalLink(href),
		}).open();
	}

	private openChartBucket(payload: ChartBucketPayload): void {
		new ChartBucketModal(this.app, {
			payload,
			openTask: (path, line, newTab) =>
				void this.openVaultTarget(path, line, newTab ?? true),
			reveal: (path) => void this.revealInExplorer(path),
			resolvePreviewLink: (linktext, sourcePath) =>
				this.resolvePreviewLink(linktext, sourcePath),
			openExternalLink: (href) => this.openExternalLink(href),
		}).open();
	}

	private openProjectTasks(
		group: ProjectProgressGroup,
		ratioBase: string,
	): void {
		const hasFolder = group.folder.length > 0;
		const notePath = hasFolder ? `${group.folder}/_project.md` : "";
		new ProjectTasksModal(this.app, {
			group,
			ratioBase,
			projectNotePath: notePath,
			projectNoteExists:
				hasFolder &&
				this.app.vault.getAbstractFileByPath(notePath) instanceof TFile,
			revealable: hasFolder,
			openTask: (path, line, newTab) => void this.openNote(path, line, newTab),
			reveal: (path) => void this.revealInExplorer(path),
			displayNameOf: (path) =>
				this.noteNameForPath(path) || basenameOf(path),
			resolvePreviewLink: (linktext, sourcePath) =>
				this.resolvePreviewLink(linktext, sourcePath),
			openExternalLink: (href) => this.openExternalLink(href),
		}).open();
	}

	private async openFolder(path: string): Promise<void> {
		const node = this.app.vault.getAbstractFileByPath(path);
		if (node instanceof TFile || node instanceof TFolder) {
			await this.revealNode(node);
		}
	}

	private async revealInExplorer(path: string): Promise<void> {
		const node = this.app.vault.getAbstractFileByPath(path);
		if (node instanceof TFile || node instanceof TFolder) {
			await this.revealNode(node);
		}
	}

	private async revealNode(node: TFile | TFolder): Promise<void> {
		if (!this.app.workspace.getLeavesOfType("file-explorer").length) {
			await this.app.workspace.getLeaf(false).setViewState({
				type: "file-explorer",
			});
		}
		const leaf = this.app.workspace.getLeavesOfType("file-explorer")[0];
		const view = leaf?.view as
			| { revealInFolder?: (target: TFile | TFolder) => void }
			| undefined;
		view?.revealInFolder?.(node);
	}

	private async renderMarkdown(el: HTMLElement, path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		const content = await this.app.vault.cachedRead(file);
		await MarkdownRenderer.render(this.app, content, el, file.path, this);
	}

	/** Renders inline task Markdown and wires its links/hover previews. */
	private async renderInlineMarkdown(
		el: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void> {
		await MarkdownRenderer.render(this.app, markdown, el, sourcePath, this);
		this.delegateMarkdownLinks(el, sourcePath);
	}

	/**
	 * Renders free-form Markdown at vault root; the container keeps a single
	 * delegated listener so links rendered asynchronously are still handled.
	 */
	private async renderMarkdownFragment(
		el: HTMLElement,
		markdown: string,
	): Promise<void> {
		el.addClass("markdown-rendered");
		await MarkdownRenderer.render(this.app, markdown, el, "", this);
		this.delegateMarkdownLinks(el);
	}

	/**
	 * Mounts an existing `.base` into a card through the core embed registry.
	 * `embedRegistry` is an internal API (same precedent as the tasks-center PDF
	 * preview), so every step is feature-detected and falls back to a Markdown
	 * embed before reporting "disabled".
	 */
	private async mountBaseEmbed(
		id: string,
		el: HTMLElement,
		path: string,
		view: string,
		hideToolbar: boolean,
	): Promise<BaseMountResult> {
		this.teardownBaseEmbed(id);
		const seq = (this.baseMountSeq.get(id) ?? 0) + 1;
		this.baseMountSeq.set(id, seq);

		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile) || file.extension.toLowerCase() !== "base") {
			return "missing";
		}

		if (view) {
			try {
				const parsed = parseYaml(
					await this.app.vault.cachedRead(file),
				) as unknown;
				if (!hasBaseView(extractBaseViews(parsed), view)) return "view";
			} catch (error) {
				// 解析失败交给核心定夺，避免把可用文件误判成视图缺失。
				console.error(
					"IOTO Dashboard: failed to read base views",
					path,
					error,
				);
			}
		}
		if (!el.isConnected || this.baseMountSeq.get(id) !== seq) return "ok";

		const registry = (
			this.app as unknown as {
				embedRegistry?: {
					getEmbedCreator?: (
						target: TFile,
					) => CoreBaseEmbedCreator | undefined;
				};
			}
		).embedRegistry;
		const creator = registry?.getEmbedCreator?.(file);
		if (typeof creator !== "function") {
			return this.mountBaseEmbedFallback(
				id,
				el,
				file,
				view,
				hideToolbar,
				seq,
			);
		}

		const host = el.createDiv({ cls: "ioto-base-embed-host" });
		if (hideToolbar) host.addClass("is-toolbar-hidden");
		let embed: CoreBaseEmbed | null = null;
		try {
			embed = creator(
				{
					app: this.app,
					containerEl: host,
					linktext: file.path,
					sourcePath: file.path,
					displayMode: false,
					showInline: false,
					depth: 1,
				},
				file,
				view ? `#${view}` : "",
			);
		} catch (error) {
			console.error("IOTO Dashboard: base embed failed", path, error);
		}
		if (!embed) {
			host.remove();
			return "disabled";
		}
		// 必须进 Component 生命周期，核心才会把库变化推给这个嵌入。
		this.addChild(embed);
		void embed.loadFile();
		this.baseEmbeds.set(id, { host, embed });
		return "ok";
	}

	/** 兜底降级路径：creator 缺失时走 Markdown 嵌入；不随库变化刷新。 */
	private async mountBaseEmbedFallback(
		id: string,
		el: HTMLElement,
		file: TFile,
		view: string,
		hideToolbar: boolean,
		seq: number,
	): Promise<BaseMountResult> {
		const host = el.createDiv({ cls: "ioto-base-embed-host" });
		if (hideToolbar) host.addClass("is-toolbar-hidden");
		try {
			await MarkdownRenderer.render(
				this.app,
				`![[${file.path}${view ? `#${view}` : ""}]]`,
				host,
				file.path,
				this,
			);
		} catch (error) {
			console.error(
				"IOTO Dashboard: base fallback render failed",
				file.path,
				error,
			);
			host.remove();
			return "disabled";
		}
		if (!el.isConnected || this.baseMountSeq.get(id) !== seq) {
			host.remove();
			return "ok";
		}
		if (!host.querySelector(".bases-embed")) {
			host.remove();
			return "disabled";
		}
		this.baseEmbeds.set(id, { host });
		return "ok";
	}

	private teardownBaseEmbed(id: string): void {
		this.baseMountSeq.set(id, (this.baseMountSeq.get(id) ?? 0) + 1);
		const entry = this.baseEmbeds.get(id);
		if (!entry) return;
		if (entry.embed) this.removeChild(entry.embed);
		entry.host.remove();
		this.baseEmbeds.delete(id);
	}

	private teardownAllBaseEmbeds(): void {
		for (const id of [...this.baseEmbeds.keys()]) this.teardownBaseEmbed(id);
	}

	private sweepBaseEmbeds(): void {
		for (const [id, entry] of [...this.baseEmbeds]) {
			if (!entry.host.isConnected) this.teardownBaseEmbed(id);
		}
	}

	private delegateMarkdownLinks(el: HTMLElement, sourcePath = ""): void {
		if (el.dataset.linksBound === "1") return;
		el.dataset.linksBound = "1";
		el.addEventListener("click", (event) => {
			const anchor = (event.target as HTMLElement | null)?.closest("a");
			if (!anchor) return;
			if (anchor.classList.contains("external-link")) {
				// Let Obsidian's global handler open external URLs.
				event.stopPropagation();
				return;
			}
			if (!anchor.classList.contains("internal-link")) return;
			event.preventDefault();
			event.stopPropagation();
			const href = anchor.getAttribute("data-href") ?? "";
			if (!href) return;
			const { path } = parseLinktext(href);
			const file = this.app.metadataCache.getFirstLinkpathDest(path, "");
			const newTab = event.metaKey || event.ctrlKey;
			if (file) void this.openVaultTarget(file.path, undefined, newTab);
			else void this.app.workspace.openLinkText(href, "", newTab);
		});
		el.addEventListener("mouseover", (event) => {
			const anchor = (event.target as HTMLElement | null)?.closest(
				"a.internal-link",
			);
			if (!anchor) return;
			const href = anchor.getAttribute("data-href") ?? "";
			if (!href) return;
			this.app.workspace.trigger("hover-link", {
				event,
				source: CUSTOM_DASHBOARD_VIEW_TYPE,
				hoverParent: this,
				targetEl: anchor,
				linktext: href,
				sourcePath,
			});
		});
	}
}

function uniqueQueryId(taken: Set<string>): string {
	const base = `user:${Date.now()}`;
	let id = base;
	let n = 2;
	while (taken.has(id)) id = `${base}-${n++}`;
	return id;
}

function uniqueCopyName(
	name: string,
	taken: Set<string>,
	suffix = "copy",
): string {
	const base = `${name} ${suffix}`;
	if (!taken.has(base)) return base;
	let n = 2;
	while (taken.has(`${base} ${n}`)) n++;
	return `${base} ${n}`;
}

