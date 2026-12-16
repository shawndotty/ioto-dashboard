import { Command, Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { DashboardView } from "./views/DashboardView";
import { TaskView } from "./views/TaskView";
import { NoteView } from "./views/NoteView";
import { CustomDashboardView } from "./views/CustomDashboardView";
import { CustomInspectorView } from "./views/CustomInspectorView";
import {
	CUSTOM_DASHBOARD_VIEW_TYPE,
	CUSTOM_INSPECTOR_VIEW_TYPE,
	DASHBOARD_VIEW_TYPE,
	TASK_VIEW_TYPE,
	NOTE_VIEW_TYPE,
} from "./models/constants";
import { t } from "./lang/helpers";
import {
	IotoDashboardSettings,
	DashboardSettingTab,
} from "./settings";
import {
	indexConfigFingerprint,
	normalizeSettings,
} from "./settings-normalize";
import { seedFoldersFromIotoSettings } from "./settings-seed";

import { IotoSettingsService } from "./services/ioto-settings-services";
import { AiRunsSource } from "./services/ai-runs-source";
import { AiScheduleSource } from "./services/ai-schedule-source";
import { restoreMacWindowButtons } from "./ui/macos-window-buttons";
import { VaultIndex } from "./data/vault-index";
import type { IndexConfig, SectionHeadings } from "./data/types";
import { DashboardRepository } from "./dashboard/repository";
import { dashboardCommandId } from "./dashboard/command-ids";
import { DashboardTransfer } from "./dashboard/transfer";
import type { DashboardStoreData } from "./dashboard/types";
import type { ComponentClipboardPayload } from "./dashboard/component-clipboard";
import { DashboardPickerModal } from "./ui/dashboard-picker";
import { TemplateCenterModal } from "./ui/template-center-modal";
import {
	setTemplateCacheStore,
	type TemplateCacheEntry,
	type TemplateSource,
} from "./dashboard/template-center";
import { DashboardInspectorService } from "./dashboard/inspector-service";
import { SnapshotStore } from "./metrics/snapshot-store";

function splitHeadingList(value: string | undefined, fallback: string): string[] {
	if (!value) return [fallback];
	const items = value
		.split(/[\r\n,，;；]+/)
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
	return items.length > 0 ? items : [fallback];
}

export default class IotoDashboardPlugin extends Plugin {
	settings: IotoDashboardSettings;
	index: VaultIndex;
	dashboardRepository: DashboardRepository;
	snapshotStore: SnapshotStore;
	transfer!: DashboardTransfer;
	/** 组件配置会话剪贴板：跨视图共享，不落盘，重载即清空。 */
	componentClipboard: ComponentClipboardPayload | null = null;
	readonly inspectorService = new DashboardInspectorService();
	aiRunsSource: AiRunsSource;
	aiScheduleSource: AiScheduleSource;
	private indexRebuildTimer: number | null = null;
	private indexFingerprint = "";
	/** Set in `onunload`; deferred `onLayoutReady` callbacks must bail out. */
	private unloaded = false;
	/** True on a fresh install (no `data.json`): seed folders once layout is ready. */
	private pendingSeedFolders = false;
	private seedRetryTimer: number | null = null;
	/**
	 * Read-once snapshot of `data.json` taken in `onload`, reused by the
	 * repository/view read paths. Cleared on the first write so a stale copy
	 * can never feed a later read.
	 */
	startupData: Record<string, unknown> | null = null;
	private dataQueue: Promise<void> = Promise.resolve();
	private revealingInspector: Promise<void> | null = null;
	private dashboardStore: DashboardStoreData | null = null;
	private readonly dashboardCommands = new Map<
		string,
		{ name: string; command: Command }
	>();
	private dashboardCommandTimer: number | null = null;

	async onload() {
		// Single read of `data.json` for the whole startup path.
		const startupData = (await this.loadData()) as Record<
			string,
			unknown
		> | null;
		this.startupData = startupData;
		await this.loadSettings(startupData);

		// Persistent L2 cache for the template center, isolated from settings
		// and the dashboard store under its own `templateCenterCache` key.
		setTemplateCacheStore({
			read: async () => {
				const data = (await this.loadData()) as Record<string, unknown> | null;
				return (data?.templateCenterCache as Record<
					TemplateSource,
					TemplateCacheEntry
				>) ?? null;
			},
			write: (cache) =>
				this.updateData((data) => {
					data.templateCenterCache = cache;
				}),
		});

		this.index = new VaultIndex(this.app, () => this.getIndexConfig());

		this.dashboardRepository = new DashboardRepository(
			{
				readData: () => this.loadData(),
				updateData: (mutate) => this.updateData(mutate),
			},
			{
				defaultDashboardName: () =>
					t("DASHBOARD_DEFAULT_NAME", ["1"]),
				defaultPageName: () => t("PAGE_DEFAULT_NAME", ["1"]),
			},
		);
		this.dashboardStore = (await this.dashboardRepository.load(startupData))
			.store;
		this.transfer = new DashboardTransfer(this);
		this.syncDashboardCommands();
		this.register(
			this.dashboardRepository.onChange((store) => {
				this.dashboardStore = store;
				this.scheduleDashboardCommandSync();
			}),
		);

		// 步骤 1：AI 运行桥文件的唯一数据源；刷新三件套中的事件与轮询在此注册，
		// 进入视图强制读由 CustomDashboardView 负责。
		this.aiRunsSource = new AiRunsSource({
			app: this.app,
			getSettings: () => new IotoSettingsService(this.app).getSettings(),
		});
		// 定时任务看板与指标快照分属两个桥文件：各自 matchesPath，互不覆盖。
		this.aiScheduleSource = new AiScheduleSource({
			app: this.app,
			getSettings: () => new IotoSettingsService(this.app).getSettings(),
		});
		this.registerInterval(
			window.setInterval(() => {
				void this.aiRunsSource.tick();
				void this.aiScheduleSource.tick();
			}, 45_000),
		);
		this.snapshotStore = new SnapshotStore({
			adapter: this.app.vault.adapter,
			dir:
				this.manifest.dir ??
				`${this.app.vault.configDir}/plugins/ioto-dashboard`,
			deviceId: this.getDeviceId(),
		});

		this.registerView(
			CUSTOM_DASHBOARD_VIEW_TYPE,
			(leaf) => new CustomDashboardView(leaf, this),
		);
		this.registerView(
			CUSTOM_INSPECTOR_VIEW_TYPE,
			(leaf) => new CustomInspectorView(leaf, this),
		);
		this.registerEvent(
			this.app.workspace.on("layout-change", () => {
				// The user closed the panel: drop stale controllers.
				if (
					this.app.workspace.getLeavesOfType(
						CUSTOM_INSPECTOR_VIEW_TYPE,
					).length === 0
				) {
					this.inspectorService.clear();
				}
			}),
		);
		// Vault listeners are deferred until the initial scan is done: registered in
		// `onload` they would receive a `create` per file and push every note through
		// `invalidate()` while Obsidian is still building the vault
		// (see Research-20261127-134443).
		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			this.index.attach();
			this.register(() => this.index.detach());
			void this.seedFoldersFromIotoSettings();
			this.registerEvent(
				this.app.vault.on("modify", (file) => {
					if (this.aiRunsSource.matchesPath(file.path)) {
						void this.aiRunsSource.read();
					}
					if (this.aiScheduleSource.matchesPath(file.path)) {
						void this.aiScheduleSource.read();
					}
				}),
			);
		});

		// Register View
		this.registerView(
			DASHBOARD_VIEW_TYPE,
			(leaf) => new DashboardView(leaf, this),
		);
		this.registerView(TASK_VIEW_TYPE, (leaf) => new TaskView(leaf, this));
		this.registerView(NOTE_VIEW_TYPE, (leaf) => new NoteView(leaf, this));

		this.registerHoverLinkSource(CUSTOM_DASHBOARD_VIEW_TYPE, {
			display: t("RIBBON_CUSTOM_DASHBOARD_TITLE"),
			defaultMod: true,
		});
		// MiddleSection triggers hover-link with DASHBOARD_VIEW_TYPE as source.
		this.registerHoverLinkSource(DASHBOARD_VIEW_TYPE, {
			display: t("RIBBON_ICON_TITLE"),
			defaultMod: true,
		});

		// Ribbon Icon
		this.addRibbonIcon(
			"columns-3",
			t("RIBBON_ICON_TITLE"),
			(evt: MouseEvent) => {
				void this.activateView({
					newWindow: evt.shiftKey,
					newTab: evt.altKey,
				});
			},
		);

		this.addRibbonIcon(
			"check-square",
			t("RIBBON_TASK_VIEW_TITLE"),
			(evt: MouseEvent) => {
				void this.activateTaskView({
					newWindow: evt.shiftKey,
					newTab: evt.altKey,
				});
			},
		);

		this.addRibbonIcon(
			"sticky-note",
			t("RIBBON_NOTE_VIEW_TITLE"),
			(evt: MouseEvent) => {
				void this.activateNoteView({
					newWindow: evt.shiftKey,
					newTab: evt.altKey,
				});
			},
		);

		this.addRibbonIcon(
			"layout-dashboard",
			t("RIBBON_CUSTOM_DASHBOARD_TITLE"),
			(evt: MouseEvent) => {
				void this.activateCustomDashboardView({
					newWindow: evt.shiftKey,
					newTab: evt.altKey,
				});
			},
		);

		// Command
		this.addCommand({
			// eslint-disable-next-line obsidianmd/commands/no-plugin-id-in-command-id -- 历史 ID，AGENTS.md 要求保持稳定
			id: "open-ioto-dashboard",
			name: t("COMMAND_OPEN_DASHBOARD"),
			callback: () => {
				void this.activateView();
			},
		});

		this.addCommand({
			id: "open-ioto-task-view",
			name: t("COMMAND_OPEN_TASK_VIEW"),
			callback: () => {
				void this.activateTaskView();
			},
		});

		this.addCommand({
			id: "open-ioto-note-view",
			name: t("COMMAND_OPEN_NOTE_VIEW"),
			callback: () => {
				void this.activateNoteView();
			},
		});

		this.addCommand({
			id: "open-ioto-canvas-picker",
			name: t("COMMAND_OPEN_DASHBOARD_PICKER"),
			callback: () => {
				this.openDashboardPicker();
			},
		});

		this.addCommand({
			id: "toggle-dashboard-quick-search",
			name: t("COMMAND_TOGGLE_QUICK_SEARCH"),
			checkCallback: (checking: boolean) => {
				const activeDashboard =
					this.app.workspace.getActiveViewOfType(DashboardView);
				if (activeDashboard) {
					if (!checking) {
						activeDashboard.toggleQuickSearch();
					}
					return true;
				}

				const activeTaskView =
					this.app.workspace.getActiveViewOfType(TaskView);
				if (activeTaskView) {
					if (!checking) {
						activeTaskView.toggleQuickSearch();
					}
					return true;
				}

				const activeNoteView =
					this.app.workspace.getActiveViewOfType(NoteView);
				if (activeNoteView) {
					if (!checking) {
						activeNoteView.toggleQuickSearch();
					}
					return true;
				}

				return false;
			},
		});

		this.addCommand({
			id: "duplicate-ioto-canvas-component",
			name: t("DASHBOARD_DUPLICATE_COMPONENT"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canDuplicateSelected()) return false;
				if (!checking) void view.duplicateSelectedComponent();
				return true;
			},
		});

		this.addCommand({
			id: "copy-ioto-canvas-component-config",
			name: t("COMMAND_COPY_COMPONENT_CONFIG"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canCopySelectedComponentConfig()) return false;
				if (!checking) view.copySelectedComponentConfig();
				return true;
			},
		});

		this.addCommand({
			id: "paste-ioto-canvas-component-config",
			name: t("COMMAND_PASTE_COMPONENT_CONFIG"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canPasteComponentConfig()) return false;
				if (!checking) void view.pasteComponentConfig();
				return true;
			},
		});

		this.addCommand({
			id: "undo-ioto-canvas-edit",
			name: t("COMMAND_UNDO_CANVAS_EDIT"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canUndoEdit()) return false;
				if (!checking) view.undoEdit();
				return true;
			},
		});

		this.addCommand({
			id: "redo-ioto-canvas-edit",
			name: t("COMMAND_REDO_CANVAS_EDIT"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canRedoEdit()) return false;
				if (!checking) view.redoEdit();
				return true;
			},
		});

		this.addCommand({
			id: "toggle-ioto-canvas-zen-mode",
			name: t("COMMAND_TOGGLE_CANVAS_ZEN_MODE"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view) return false;
				if (!checking) view.toggleZenMode();
				return true;
			},
		});

		this.addCommand({
			id: "zoom-ioto-canvas-component",
			name: t("COMMAND_ZOOM_COMPONENT"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canZoomActiveComponent()) return false;
				if (!checking) view.zoomActiveComponent();
				return true;
			},
		});

		this.addCommand({
			id: "export-ioto-canvas-page",
			name: t("COMMAND_EXPORT_CANVAS_PAGE"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				const target = view?.getTransferTarget();
				if (!target?.pageId) return false;
				if (!checking) {
					this.transfer.exportPage(target.dashboardId, target.pageId);
				}
				return true;
			},
		});

		this.addCommand({
			id: "import-ioto-canvas-page",
			name: t("COMMAND_IMPORT_CANVAS_PAGE"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view) return false;
				if (!checking) {
					this.transfer.importPage(view.getTransferTarget()?.dashboardId);
				}
				return true;
			},
		});

		this.addCommand({
			id: "export-ioto-canvas-page-image",
			name: t("COMMAND_EXPORT_CANVAS_PAGE_IMAGE"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canExportPageImage()) return false;
				if (!checking) void view.exportPageAsImage();
				return true;
			},
		});

		this.addCommand({
			id: "copy-ioto-canvas-page-image",
			name: t("COMMAND_COPY_CANVAS_PAGE_IMAGE"),
			checkCallback: (checking: boolean) => {
				const view = this.app.workspace.getActiveViewOfType(
					CustomDashboardView,
				);
				if (!view?.canExportPageImage()) return false;
				if (!checking) void view.copyPageImageToClipboard();
				return true;
			},
		});

		this.addCommand({
			id: "export-ioto-canvas-backup",
			name: t("COMMAND_EXPORT_CANVAS_BACKUP"),
			callback: () => this.transfer.exportBackup(),
		});

		this.addCommand({
			id: "restore-ioto-canvas-backup",
			name: t("COMMAND_RESTORE_CANVAS_BACKUP"),
			callback: () => this.transfer.restoreBackup(),
		});

		this.addCommand({
			id: "open-ioto-template-center",
			name: t("COMMAND_OPEN_TEMPLATE_CENTER"),
			callback: () => this.openTemplateCenter(),
		});

		// Settings Tab
		this.addSettingTab(new DashboardSettingTab(this.app, this));
	}

	onunload() {
		this.unloaded = true;
		if (this.dashboardCommandTimer !== null) {
			window.clearTimeout(this.dashboardCommandTimer);
			this.dashboardCommandTimer = null;
		}
		if (this.indexRebuildTimer !== null) {
			window.clearTimeout(this.indexRebuildTimer);
			this.indexRebuildTimer = null;
		}
		if (this.seedRetryTimer !== null) {
			window.clearTimeout(this.seedRetryTimer);
			this.seedRetryTimer = null;
		}
		restoreMacWindowButtons();
		window.activeDocument
			.querySelectorAll(".ioto-dashboard-modal.is-frame-buttons-hidden")
			.forEach((el) => el.classList.remove("is-frame-buttons-hidden"));
	}

	getDashboardStore(): DashboardStoreData | null {
		return this.dashboardStore;
	}

	async activateView(
		options: { newWindow?: boolean; newTab?: boolean } = {},
	) {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;

		if (options.newWindow) {
			leaf = workspace.getLeaf("window");
			await leaf.setViewState({
				type: DASHBOARD_VIEW_TYPE,
				active: true,
			});
		} else if (options.newTab) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({
				type: DASHBOARD_VIEW_TYPE,
				active: true,
			});
		} else {
			const leaves = workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE);

			if (leaves.length > 0) {
				leaf = leaves[0]!;
			} else {
				leaf = workspace.getLeaf(false);
				await leaf.setViewState({
					type: DASHBOARD_VIEW_TYPE,
					active: true,
				});
			}
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
		}
	}

	async activateTaskView(
		options: { newWindow?: boolean; newTab?: boolean } = {},
	) {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;

		if (options.newWindow) {
			leaf = workspace.getLeaf("window");
			await leaf.setViewState({
				type: TASK_VIEW_TYPE,
				active: true,
			});
		} else if (options.newTab) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({
				type: TASK_VIEW_TYPE,
				active: true,
			});
		} else {
			const leaves = workspace.getLeavesOfType(TASK_VIEW_TYPE);

			if (leaves.length > 0) {
				leaf = leaves[0]!;
			} else {
				leaf = workspace.getLeaf(false);
				await leaf.setViewState({
					type: TASK_VIEW_TYPE,
					active: true,
				});
			}
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
		}
	}

	async activateNoteView(
		options: { newWindow?: boolean; newTab?: boolean } = {},
	) {
		await this.activateCustomView(NOTE_VIEW_TYPE, options);
	}

	async activateCustomDashboardView(
		options: { newWindow?: boolean; newTab?: boolean } = {},
	) {
		await this.activateCustomView(CUSTOM_DASHBOARD_VIEW_TYPE, options);
	}

	/**
	 * Opens one dashboard in its own tab. A leaf already bound to it is
	 * revealed instead (across all windows); otherwise a new tab is spawned.
	 */
	async activateCustomDashboard(
		dashboardId: string,
		options: { newWindow?: boolean; pageId?: string } = {},
	): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = null;

		if (options.newWindow) {
			leaf = workspace.getLeaf("window");
			await leaf.setViewState({
				type: CUSTOM_DASHBOARD_VIEW_TYPE,
				state: { dashboardId, pageId: options.pageId },
				active: true,
			});
		} else {
			const existing = this.findDashboardLeaf(dashboardId);
			if (existing) {
				void workspace.revealLeaf(existing);
				if (
					options.pageId &&
					existing.view instanceof CustomDashboardView
				) {
					existing.view.showPage(options.pageId);
				}
				await this.markDashboardActive(dashboardId);
				return;
			}
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({
				type: CUSTOM_DASHBOARD_VIEW_TYPE,
				state: { dashboardId, pageId: options.pageId },
				active: true,
			});
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
			await this.markDashboardActive(dashboardId);
		}
	}

	isDashboardOpen(dashboardId: string): boolean {
		return this.dashboardLeaves(dashboardId).length > 0;
	}

	openDashboardCount(dashboardId: string): number {
		return this.dashboardLeaves(dashboardId).length;
	}

	/**
	 * Snapshot of leaves showing this dashboard. Call before deleting it: the
	 * repository broadcast makes bound views fall back synchronously, so the
	 * binding is gone by the time `removeDashboard` resolves.
	 */
	getDashboardLeaves(
		dashboardId: string,
		opts: { except?: WorkspaceLeaf } = {},
	): WorkspaceLeaf[] {
		return this.dashboardLeaves(dashboardId).filter(
			(leaf) => leaf !== opts.except,
		);
	}

	detachLeaves(leaves: readonly WorkspaceLeaf[]): void {
		for (const leaf of leaves) leaf.detach();
	}

	private dashboardLeaves(dashboardId: string): WorkspaceLeaf[] {
		const matches: WorkspaceLeaf[] = [];
		this.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (
				view instanceof CustomDashboardView &&
				view.getDashboardId() === dashboardId
			) {
				matches.push(leaf);
			}
		});
		return matches;
	}

	private findDashboardLeaf(dashboardId: string): WorkspaceLeaf | null {
		return this.dashboardLeaves(dashboardId)[0] ?? null;
	}

	/** `activeDashboardId` only seeds ribbon / command entry points. */
	private async markDashboardActive(dashboardId: string): Promise<void> {
		if (this.dashboardStore?.activeDashboardId === dashboardId) return;
		await this.dashboardRepository.setActiveDashboard(dashboardId);
	}

	private openDashboardPicker(): void {
		new DashboardPickerModal(
			this.app,
			this.dashboardStore?.dashboards ?? [],
			(dashboard) => {
				void this.activateCustomDashboard(dashboard.id);
			},
		).open();
	}

	/** 打开模板中心；传入 targetDashboardId 时跳过仪表盘选择。 */
	openTemplateCenter(targetDashboardId?: string): void {
		new TemplateCenterModal(this.app, (json) => {
			this.importTemplateBundle(json, targetDashboardId);
		}).open();
	}

	/** Template imports need a target Dashboard; pick one when there are many. */
	private importTemplateBundle(
		json: string,
		targetDashboardId?: string,
	): void {
		const dashboards = this.dashboardStore?.dashboards ?? [];
		const apply = (dashboardId?: string): void => {
			try {
				this.transfer.importTemplate(json, dashboardId);
			} catch (error) {
				console.warn("IOTO Dashboard: template import failed", error);
				new Notice(t("TEMPLATE_CENTER_IMPORT_FAILED"));
			}
		};
		if (
			targetDashboardId &&
			dashboards.some((dashboard) => dashboard.id === targetDashboardId)
		) {
			apply(targetDashboardId);
			return;
		}
		if (dashboards.length <= 1) {
			apply(dashboards[0]?.id);
			return;
		}
		new DashboardPickerModal(this.app, dashboards, (dashboard) => {
			apply(dashboard.id);
		}).open();
	}

	private scheduleDashboardCommandSync(): void {
		if (this.dashboardCommandTimer !== null) {
			window.clearTimeout(this.dashboardCommandTimer);
		}
		this.dashboardCommandTimer = window.setTimeout(() => {
			this.dashboardCommandTimer = null;
			this.syncDashboardCommands();
		}, 100);
	}

	/** Keeps one dedicated command per dashboard, keyed by its stable id. */
	private syncDashboardCommands(): void {
		const desired = new Map<string, { id: string; name: string }>();
		for (const dashboard of this.dashboardStore?.dashboards ?? []) {
			desired.set(dashboardCommandId(dashboard.id), {
				id: dashboard.id,
				name: t("COMMAND_OPEN_NAMED_DASHBOARD", [dashboard.name]),
			});
		}
		const commands = this.app.commands as unknown as {
			removeCommand?: (command: Command) => void;
		};
		for (const [commandId, entry] of Array.from(
			this.dashboardCommands,
		)) {
			const want = desired.get(commandId);
			if (want && want.name === entry.name) continue;
			commands.removeCommand?.(entry.command);
			this.dashboardCommands.delete(commandId);
		}
		for (const [commandId, want] of desired) {
			if (this.dashboardCommands.has(commandId)) continue;
			const command = this.addCommand({
				id: commandId,
				name: want.name,
				callback: () => {
					void this.activateCustomDashboard(want.id);
				},
			});
			this.dashboardCommands.set(commandId, {
				name: want.name,
				command,
			});
		}
	}

	/**
	 * Shows the component settings panel in the right sidebar: reuses the
	 * existing leaf when present, otherwise creates it, then reveals it so a
	 * collapsed sidebar expands and another active tab is switched away.
	 */
	async revealInspector(): Promise<void> {
		const { workspace } = this.app;
		if (this.revealingInspector) return this.revealingInspector;
		const run = (async () => {
			let leaf =
				workspace.getLeavesOfType(CUSTOM_INSPECTOR_VIEW_TYPE)[0] ?? null;
			if (!leaf) {
				leaf = await workspace.ensureSideLeaf(
					CUSTOM_INSPECTOR_VIEW_TYPE,
					"right",
					{ active: false, reveal: false },
				);
			}
			await workspace.revealLeaf(leaf);
		})();
		this.revealingInspector = run.finally(() => {
			this.revealingInspector = null;
		});
		return this.revealingInspector;
	}

	private async activateCustomView(
		viewType: string,
		options: { newWindow?: boolean; newTab?: boolean } = {},
	): Promise<void> {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;

		if (options.newWindow) {
			leaf = workspace.getLeaf("window");
			await leaf.setViewState({ type: viewType, active: true });
		} else if (options.newTab) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({ type: viewType, active: true });
		} else {
			const leaves = workspace.getLeavesOfType(viewType);
			if (leaves.length > 0) {
				leaf = leaves[0]!;
			} else {
				leaf = workspace.getLeaf(false);
				await leaf.setViewState({ type: viewType, active: true });
			}
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
		}
	}

	async loadSettings(loadedData?: Record<string, unknown> | null) {
		const data =
			loadedData !== undefined
				? loadedData
				: ((await this.loadData()) as Record<string, unknown> | null);
		const normalized = normalizeSettings(data);
		this.settings = normalized.settings;
		if (data && normalized.repaired.length > 0) {
			console.warn(
				"IOTO Dashboard: repaired settings:",
				normalized.repaired.join(", "),
			);
		}
		if (!data) {
			// No data.json yet: let each modal apply its own default layout.
			delete this.settings.modalLayout;
			// Fresh install: folder paths are seeded from `ioto-settings` once the
			// layout is ready (the upstream plugin may not be loaded yet in `onload`).
			this.pendingSeedFolders = true;
		}
		this.indexFingerprint = indexConfigFingerprint(this.settings);
	}

	/**
	 * First-install folder seeding. Runs once on `onLayoutReady`; if
	 * `ioto-settings` is unavailable or has no paths yet, retries once after 1s
	 * and otherwise keeps the defaults without blocking startup.
	 */
	private async seedFoldersFromIotoSettings(retried = false): Promise<void> {
		if (!this.pendingSeedFolders || this.unloaded) return;
		const iotoSettings = new IotoSettingsService(this.app).getSettings();
		const seeded = seedFoldersFromIotoSettings(iotoSettings, {
			overwrite: false,
			presentKeys: [],
		});
		if (Object.keys(seeded).length === 0) {
			if (retried) {
				this.pendingSeedFolders = false;
				console.warn(
					"IOTO Dashboard: ioto-settings unavailable or has no folder paths; keeping default folders.",
				);
				return;
			}
			this.seedRetryTimer = window.setTimeout(() => {
				this.seedRetryTimer = null;
				void this.seedFoldersFromIotoSettings(true);
			}, 1000);
			return;
		}
		this.pendingSeedFolders = false;
		Object.assign(this.settings, seeded);
		try {
			await this.saveSettings();
		} catch (error) {
			console.warn(
				"IOTO Dashboard: failed to persist seeded folder paths",
				error,
			);
		}
	}

	/**
	 * Manual re-import for the settings tab: overwrites all four folder paths
	 * with the current `ioto-settings` values and persists them.
	 */
	async reimportFoldersFromIotoSettings(): Promise<{
		updated: boolean;
		reason?: "unavailable" | "no-paths";
	}> {
		const service = new IotoSettingsService(this.app);
		if (!service.isAvailable()) {
			return { updated: false, reason: "unavailable" };
		}
		const seeded = seedFoldersFromIotoSettings(service.getSettings(), {
			overwrite: true,
		});
		if (Object.keys(seeded).length === 0) {
			return { updated: false, reason: "no-paths" };
		}
		Object.assign(this.settings, seeded);
		await this.saveSettings();
		return { updated: true };
	}

	async saveSettings() {
		await this.updateData((data) => {
			data.inputFolder = this.settings.inputFolder;
			data.outputFolder = this.settings.outputFolder;
			data.taskFolder = this.settings.taskFolder;
			data.outcomeFolder = this.settings.outcomeFolder;
			data.pageSize = this.settings.pageSize;
			data.useFirstAliasAsNoteName = this.settings.useFirstAliasAsNoteName;
			data.savedQueries = this.settings.savedQueries;
			data.customFilters = this.settings.customFilters;
			data.modalLayout = this.settings.modalLayout;
			data.inspectorHost = this.settings.inspectorHost;
		});
		const fingerprint = indexConfigFingerprint(this.settings);
		if (fingerprint !== this.indexFingerprint) {
			this.indexFingerprint = fingerprint;
			this.scheduleIndexRebuild();
		}
	}

	/**
	 * Serialised read-modify-write of `data.json`. Settings, dashboard store and
	 * any future namespace all go through this queue so none overwrites another.
	 */
	async updateData(
		mutate: (data: Record<string, unknown>) => void,
	): Promise<void> {
		// Any write invalidates the read-once snapshot: later reads must hit disk.
		this.startupData = null;
		const run = this.dataQueue.then(async () => {
			const data = ((await this.loadData()) ?? {}) as Record<
				string,
				unknown
			>;
			mutate(data);
			await this.saveData(data);
		});
		this.dataQueue = run.catch((error: unknown) => {
			console.warn("IOTO Dashboard: failed to update data.json", error);
		});
		return run;
	}

	getSectionHeadings(): SectionHeadings {
		const iotoSettings = new IotoSettingsService(this.app).getSettings();
		return {
			task: splitHeadingList(
				iotoSettings?.aiTaskSectionHeadings,
				t("TDL_TASK_HEADING"),
			),
			input: splitHeadingList(
				iotoSettings?.LTDListInputSectionHeading,
				t("TDL_INPUT_HEADING"),
			),
			output: splitHeadingList(
				iotoSettings?.LTDListOutputSectionHeading,
				t("TDL_OUTPUT_HEADING"),
			),
			outcome: splitHeadingList(
				iotoSettings?.LTDListOutcomeSectionHeading,
				t("TDL_OUTCOME_HEADING"),
			),
			goal: splitHeadingList(
				iotoSettings?.aiGoalSectionHeadings,
				t("TDL_GOAL_HEADING"),
			),
			review: [
				...splitHeadingList(
					iotoSettings?.aiReviewSectionHeadings,
					t("TDL_REVIEW_HEADING"),
				),
				"复盘",
				"Review",
			],
		};
	}

	getIndexConfig(): IndexConfig {
		return {
			inputFolder: this.settings.inputFolder,
			outputFolder: this.settings.outputFolder,
			taskFolder: this.settings.taskFolder,
			outcomeFolder: this.settings.outcomeFolder,
			headings: this.getSectionHeadings(),
		};
	}

	/** Re-render open views after a display-only setting changed (no re-index). */
	refreshDisplayDependentViews(): void {
		const workspace = this.app.workspace;
		for (const type of [
			DASHBOARD_VIEW_TYPE,
			TASK_VIEW_TYPE,
			NOTE_VIEW_TYPE,
		]) {
			for (const leaf of workspace.getLeavesOfType(type)) {
				const view = leaf.view;
				if (view instanceof NoteView) {
					// NoteView.applyFilters(render) would paint twice; render once.
					view.applyFilters(false);
					view.renderMiddleColumn();
				} else if (
					view instanceof DashboardView ||
					view instanceof TaskView
				) {
					view.applyFilters(true);
					view.renderMiddleColumn();
				}
			}
		}
		for (const leaf of workspace.getLeavesOfType(
			CUSTOM_DASHBOARD_VIEW_TYPE,
		)) {
			if (leaf.view instanceof CustomDashboardView) {
				leaf.view.refreshDisplaySettings();
			}
		}
	}

	/** Folder/heading settings changed: rebuild the index after typing settles. */
	scheduleIndexRebuild() {
		if (this.indexRebuildTimer !== null) {
			window.clearTimeout(this.indexRebuildTimer);
		}
		this.indexRebuildTimer = window.setTimeout(() => {
			this.indexRebuildTimer = null;
			this.index?.rebuild();
		}, 600);
	}

	private getDeviceId(): string {
		const key = "ioto-dashboard:device-id";
		try {
			const existing = window.localStorage.getItem(key);
			if (existing) return existing;
			const id = `dev-${Date.now().toString(36)}-${Math.random()
				.toString(36)
				.slice(2, 8)}`;
			window.localStorage.setItem(key, id);
			return id;
		} catch {
			return "dev-local";
		}
	}
}
