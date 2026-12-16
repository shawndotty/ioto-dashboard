import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	TextComponent,
	normalizePath,
} from "obsidian";
import IotoDashboardPlugin from "./main";
import { t } from "./lang/helpers";
import { FolderPickerModal } from "./ui/pickers/folder-picker";
import { PropertyPickerModal } from "./ui/pickers/property-picker";
import { TabbedSettings } from "ui/tabbed-settings";
import { SortOption, SortOrder, GroupOption } from "./models/types";
import type { InspectorHost } from "./dashboard/inspector-service";
import { CustomFilterModal } from "./ui/custom-filter-modal";
import {
	PAGE_SIZE_MAX,
	PAGE_SIZE_MIN,
	folderOverlapWarnings,
	normalizeFilterName,
	parsePageSizeDraft,
	validateFilterName,
	type FolderOverlapWarning,
} from "./settings-input";
import type { FolderSettingKey } from "./settings-seed";

type LocaleKey = Parameters<typeof t>[0];

interface FolderFieldConfig {
	key: FolderSettingKey;
	nameKey: LocaleKey;
	descKey: LocaleKey;
	placeholderKey: LocaleKey;
}

const FOLDER_FIELDS: readonly FolderFieldConfig[] = [
	{
		key: "inputFolder",
		nameKey: "SETTINGS_INPUT_FOLDER_NAME",
		descKey: "SETTINGS_INPUT_FOLDER_DESC",
		placeholderKey: "SETTINGS_INPUT_FOLDER_PLACEHOLDER",
	},
	{
		key: "outputFolder",
		nameKey: "SETTINGS_OUTPUT_FOLDER_NAME",
		descKey: "SETTINGS_OUTPUT_FOLDER_DESC",
		placeholderKey: "SETTINGS_OUTPUT_FOLDER_PLACEHOLDER",
	},
	{
		key: "taskFolder",
		nameKey: "SETTINGS_TASK_FOLDER_NAME",
		descKey: "SETTINGS_TASK_FOLDER_DESC",
		placeholderKey: "SETTINGS_TASK_FOLDER_PLACEHOLDER",
	},
	{
		key: "outcomeFolder",
		nameKey: "SETTINGS_OUTCOME_FOLDER_NAME",
		descKey: "SETTINGS_OUTCOME_FOLDER_DESC",
		placeholderKey: "SETTINGS_OUTCOME_FOLDER_PLACEHOLDER",
	},
];

const FOLDER_LABEL_KEYS: Record<FolderSettingKey, LocaleKey> = {
	inputFolder: "SETTINGS_INPUT_FOLDER_NAME",
	outputFolder: "SETTINGS_OUTPUT_FOLDER_NAME",
	taskFolder: "SETTINGS_TASK_FOLDER_NAME",
	outcomeFolder: "SETTINGS_OUTCOME_FOLDER_NAME",
};

const FOLDER_SAVE_DEBOUNCE_MS = 400;

export interface SavedQuery {
	id: string;
	name: string;
	category: "Input" | "Output" | "Outcome" | "Tasks" | "Notes";
	tab: "Notes" | "Tasks";
	type?: string;
	sortOption: SortOption;
	sortOrder: SortOrder;
	groupOption: GroupOption;
	filters: {
		name: string;
		project: string;
		subject?: string;
		dateType: "created" | "modified";
		dateStart: string;
		dateEnd: string;
		datePreset:
			| "all"
			| "last1day"
			| "last3days"
			| "last7days"
			| "last14days"
			| "last30days"
			| "custom";
		status: "all" | "completed" | "incomplete";
		fileStatus?: string;
		taskType?: string[];
		noteType?: string[];
		custom?: Record<string, unknown>;
	};
}

export interface CustomFilter {
	name: string;
	type: "text" | "number" | "boolean" | "date" | "list";
	target?: "all" | "note" | "task";
}

export type ModalLayout = "list" | "card";

export interface IotoDashboardSettings {
	inputFolder: string;
	outputFolder: string;
	taskFolder: string;
	outcomeFolder: string;
	pageSize: number;
	/** Render a note's first alias instead of its filename, across all views. */
	useFirstAliasAsNoteName: boolean;
	savedQueries: SavedQuery[];
	customFilters: CustomFilter[];
	modalLayout?: ModalLayout;
	inspectorHost?: InspectorHost;
}

export const DEFAULT_SETTINGS: IotoDashboardSettings = {
	inputFolder: t("INPUT_FOLDER"),
	outputFolder: t("OUTPUT_FOLDER"),
	taskFolder: t("TASK_FOLDER"),
	outcomeFolder: t("OUTCOME_FOLDER"),
	pageSize: 100,
	useFirstAliasAsNoteName: true,
	savedQueries: [],
	customFilters: [],
	modalLayout: "list",
	inspectorHost: "auto",
};

export class DashboardSettingTab extends PluginSettingTab {
	plugin: IotoDashboardPlugin;
	private currentTabIndex = 0;
	private folderTimers = new Map<FolderSettingKey, number>();
	private folderCommits = new Map<
		FolderSettingKey,
		(silent: boolean) => void
	>();

	constructor(app: App, plugin: IotoDashboardPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		this.flushFolderDrafts(true);
		containerEl.empty();

		const tabbedSettings = new TabbedSettings(containerEl);

		const tabConfigs: {
			title: Parameters<typeof t>[0];
			renderMethod: (container: HTMLElement) => void;
		}[] = [
			{
				title: "SETTINGS_BASIC_NAME",
				renderMethod: (container: HTMLElement) =>
					this.renderBasicSettings(container),
			},
			{
				title: "SETTINGS_CUSTOM_FILTERS_NAME",
				renderMethod: (container: HTMLElement) =>
					this.renderCustomFiltersSettings(container),
			},
		];

		tabConfigs.forEach((config) => {
			tabbedSettings.addTab(t(config.title), config.renderMethod);
		});

		tabbedSettings.activateTab(this.currentTabIndex);
	}

	private flushFolderDrafts(silent: boolean): void {
		for (const key of Array.from(this.folderTimers.keys())) {
			const timer = this.folderTimers.get(key);
			if (timer !== undefined) {
				window.clearTimeout(timer);
			}
			this.folderTimers.delete(key);
			this.folderCommits.get(key)?.(silent);
		}
		this.folderCommits.clear();
	}

	private cancelFolderCommit(key: FolderSettingKey): void {
		const timer = this.folderTimers.get(key);
		if (timer !== undefined) {
			window.clearTimeout(timer);
			this.folderTimers.delete(key);
		}
		this.folderCommits.delete(key);
	}

	private scheduleFolderCommit(
		key: FolderSettingKey,
		commit: (silent: boolean) => void,
	): void {
		const existing = this.folderTimers.get(key);
		if (existing !== undefined) {
			window.clearTimeout(existing);
		}
		const timer = window.setTimeout(() => {
			this.folderTimers.delete(key);
			commit(false);
		}, FOLDER_SAVE_DEBOUNCE_MS);
		this.folderTimers.set(key, timer);
	}

	private formatFolderOverlaps(
		warnings: readonly FolderOverlapWarning[],
		uniquePairs = false,
	): string {
		const labels: string[] = [];
		const seen = new Set<string>();
		for (const warning of warnings) {
			if (uniquePairs) {
				const pair = [warning.key, warning.otherKey].sort().join("|");
				if (seen.has(pair)) continue;
				seen.add(pair);
			}
			labels.push(
				`${t(FOLDER_LABEL_KEYS[warning.key])} ↔ ${t(
					FOLDER_LABEL_KEYS[warning.otherKey],
				)}`,
			);
		}
		return labels.join(", ");
	}

	private renderFolderSetting(
		containerEl: HTMLElement,
		field: FolderFieldConfig,
		overlaps: readonly FolderOverlapWarning[],
	): void {
		const key = field.key;
		const baseDesc = t(field.descKey);
		const desc =
			overlaps.length > 0
				? `${baseDesc} ${t("SETTINGS_FOLDERS_OVERLAP_WARNING", [
						this.formatFolderOverlaps(overlaps),
					])}`
				: baseDesc;

		new Setting(containerEl)
			.setName(t(field.nameKey))
			.setDesc(desc)
			.addText((text) => {
				const state = { draft: this.plugin.settings[key] };
				const commit = (silent: boolean) => {
					const timer = this.folderTimers.get(key);
					if (timer !== undefined) {
						window.clearTimeout(timer);
						this.folderTimers.delete(key);
					}
					const raw = state.draft.trim();
					if (!raw) {
						if (!silent) {
							new Notice(t("SETTINGS_FOLDER_PATH_EMPTY"));
						}
						state.draft = this.plugin.settings[key];
						text.setValue(state.draft);
						return;
					}
					const path = normalizePath(raw);
					state.draft = path;
					if (text.getValue() !== path) {
						text.setValue(path);
					}
					if (path === this.plugin.settings[key]) return;
					this.plugin.settings[key] = path;
					void this.plugin.saveSettings().catch((error: unknown) => {
						console.warn(
							"IOTO Dashboard: failed to save folder path",
							error,
						);
					});
					if (silent) return;
					if (path && !this.app.vault.getAbstractFileByPath(path)) {
						new Notice(t("SETTINGS_FOLDER_NOT_FOUND", [path]));
					}
					const warnings = folderOverlapWarnings(this.plugin.settings);
					if (warnings.length > 0) {
						new Notice(
							t("SETTINGS_FOLDERS_OVERLAP_NOTICE", [
								this.formatFolderOverlaps(warnings, true),
							]),
						);
					}
				};
				this.folderCommits.set(key, commit);
				text.setPlaceholder(t(field.placeholderKey))
					.setValue(state.draft)
					.onChange((value) => {
						state.draft = value;
						this.scheduleFolderCommit(key, commit);
					});
				text.inputEl.addEventListener("blur", () => commit(false));
				text.inputEl.addEventListener("keydown", (event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						commit(false);
					}
				});
			})
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_A_FOLDER"))
					.onClick(() => {
						this.cancelFolderCommit(key);
						new FolderPickerModal(this.app, (folder) => {
							this.plugin.settings[key] = folder.path;
							void this.plugin
								.saveSettings()
								.then(() => this.display());
						}).open();
					}),
			);
	}

	private renderBasicSettings(containerEl: HTMLElement) {
		const overlapWarnings = folderOverlapWarnings(this.plugin.settings);
		for (const field of FOLDER_FIELDS) {
			this.renderFolderSetting(
				containerEl,
				field,
				overlapWarnings.filter((item) => item.key === field.key),
			);
		}

		new Setting(containerEl)
			.setName(t("SETTINGS_PAGE_SIZE_NAME"))
			.setDesc(t("SETTINGS_PAGE_SIZE_DESC"))
			.addText((text) => {
				let draft = String(this.plugin.settings.pageSize);
				text.setValue(draft).onChange((value) => {
					draft = value;
				});
				text.inputEl.addEventListener("blur", () => {
					const result = parsePageSizeDraft(
						draft,
						this.plugin.settings.pageSize,
					);
					if (result.invalid) {
						new Notice(t("SETTINGS_PAGE_SIZE_INVALID"));
						draft = String(this.plugin.settings.pageSize);
						text.setValue(draft);
						return;
					}
					if (result.clamped) {
						new Notice(
							t("SETTINGS_PAGE_SIZE_CLAMPED", [
								String(PAGE_SIZE_MIN),
								String(PAGE_SIZE_MAX),
								String(result.value),
							]),
						);
					}
					draft = String(result.value);
					if (text.getValue() !== draft) {
						text.setValue(draft);
					}
					if (result.changed) {
						this.plugin.settings.pageSize = result.value;
						void this.plugin.saveSettings();
					}
				});
			});

		new Setting(containerEl)
			.setName(t("SETTINGS_USE_FIRST_ALIAS_NAME"))
			.setDesc(t("SETTINGS_USE_FIRST_ALIAS_NAME_DESC"))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.useFirstAliasAsNoteName)
					.onChange(async (value) => {
						this.plugin.settings.useFirstAliasAsNoteName = value;
						await this.plugin.saveSettings();
						this.plugin.refreshDisplayDependentViews();
					}),
			);

		new Setting(containerEl)
			.setName(t("INSPECTOR_HOST_LABEL"))
			.setDesc(t("INSPECTOR_HOST_DESC"))
			.addDropdown((dropdown) =>
				dropdown
					.addOption("auto", t("INSPECTOR_HOST_AUTO"))
					.addOption("sidebar", t("INSPECTOR_HOST_SIDEBAR"))
					.addOption("inline", t("INSPECTOR_HOST_INLINE"))
					.setValue(this.plugin.settings.inspectorHost ?? "auto")
					.onChange(async (value) => {
						this.plugin.settings.inspectorHost = value as
							| "auto"
							| "sidebar"
							| "inline";
						await this.plugin.saveSettings();
						this.plugin.refreshDisplayDependentViews();
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_REIMPORT_FOLDERS_NAME"))
			.setDesc(t("SETTINGS_REIMPORT_FOLDERS_DESC"))
			.addButton((btn) =>
				btn
					.setButtonText(t("SETTINGS_REIMPORT_FOLDERS_BTN"))
					.setIcon("download")
					.onClick(async () => {
						try {
							const result =
								await this.plugin.reimportFoldersFromIotoSettings();
							if (result.updated) {
								new Notice(t("SETTINGS_REIMPORT_FOLDERS_DONE"));
								this.display();
							} else {
								new Notice(
									t("SETTINGS_REIMPORT_FOLDERS_UNAVAILABLE"),
								);
							}
						} catch (error) {
							console.warn(
								"IOTO Dashboard: reimport folders failed",
								error,
							);
							new Notice(
								t("SETTINGS_REIMPORT_FOLDERS_UNAVAILABLE"),
							);
						}
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_BACKUP_NAME"))
			.setDesc(t("SETTINGS_BACKUP_DESC"))
			.addButton((btn) =>
				btn
					.setButtonText(t("TRANSFER_EXPORT_BACKUP"))
					.setIcon("archive")
					.onClick(() => this.plugin.transfer.exportBackup()),
			)
			.addButton((btn) =>
				btn
					.setButtonText(t("TRANSFER_RESTORE_BACKUP"))
					.setWarning()
					.onClick(() => this.plugin.transfer.restoreBackup()),
			);
	}

	private renderCustomFiltersSettings(containerEl: HTMLElement) {
		containerEl.createEl("p", { text: t("SETTINGS_CUSTOM_FILTERS_DESC") });
		// Add new filter
		let newFilterName = "";
		let newFilterType: CustomFilter["type"] = "text";
		let newFilterTarget: CustomFilter["target"] = "all";
		let filterNameInput: TextComponent | undefined;

		new Setting(containerEl)
			.setName(t("SETTINGS_ADD_FILTER_BTN"))
			.addText((text) => {
				filterNameInput = text;
				text.setPlaceholder(
					t("SETTINGS_FILTER_NAME_PLACEHOLDER"),
				).onChange((val) => (newFilterName = val));
			})
			.addExtraButton((btn) => {
				btn.setIcon("list")
					.setTooltip(t("SETTINGS_FILTER_NAME_PLACEHOLDER"))
					.onClick(() => {
						new PropertyPickerModal(this.app, (name) => {
							newFilterName = name;
							filterNameInput?.setValue(name);
						}).open();
					});
			})
			.addDropdown((dropdown) =>
				dropdown
					.addOption("text", t("SETTINGS_FILTER_TYPE_TEXT"))
					.addOption("number", t("SETTINGS_FILTER_TYPE_NUMBER"))
					.addOption("boolean", t("SETTINGS_FILTER_TYPE_BOOLEAN"))
					.addOption("date", t("SETTINGS_FILTER_TYPE_DATE"))
					.addOption("list", t("SETTINGS_FILTER_TYPE_LIST"))
					.setValue("text")
					.onChange((val) => (newFilterType = val as CustomFilter["type"])),
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("all", t("SETTINGS_FILTER_TARGET_ALL"))
					.addOption("note", t("SETTINGS_FILTER_TARGET_NOTE"))
					.addOption("task", t("SETTINGS_FILTER_TARGET_TASK"))
					.setValue("all")
					.onChange(
						(val) => (newFilterTarget = val as CustomFilter["target"]),
					),
			)
			.addButton((btn) =>
				btn
					.setButtonText(t("SETTINGS_ADD_FILTER_BTN"))
					.setCta()
					.onClick(async () => {
						const validation = validateFilterName(
							newFilterName,
							this.plugin.settings.customFilters,
						);
						if (validation === "empty") {
							new Notice(t("SETTINGS_FILTER_EMPTY_NAME"));
							return;
						}
						if (validation === "duplicate") {
							new Notice(t("SETTINGS_FILTER_DUPLICATE_NAME"));
							return;
						}

						this.plugin.settings.customFilters.push({
							name: normalizeFilterName(newFilterName),
							type: newFilterType,
							target: newFilterTarget,
						});
						newFilterName = "";
						filterNameInput?.setValue("");
						await this.plugin.saveSettings();
						this.currentTabIndex = 1;
						this.display();
					}),
			);
		// List existing filters
		this.plugin.settings.customFilters.forEach((filter, index) => {
			const typeLabel =
				filter.type === "text"
					? t("SETTINGS_FILTER_TYPE_TEXT")
					: filter.type === "number"
						? t("SETTINGS_FILTER_TYPE_NUMBER")
						: filter.type === "boolean"
							? t("SETTINGS_FILTER_TYPE_BOOLEAN")
							: filter.type === "date"
								? t("SETTINGS_FILTER_TYPE_DATE")
								: t("SETTINGS_FILTER_TYPE_LIST");

			const targetLabel =
				filter.target === "note"
					? t("SETTINGS_FILTER_TARGET_NOTE")
					: filter.target === "task"
						? t("SETTINGS_FILTER_TARGET_TASK")
						: t("SETTINGS_FILTER_TARGET_ALL");

			new Setting(containerEl)
				.setName(filter.name)
				.setDesc(
					`${typeLabel} | ${t("SETTINGS_FILTER_TARGET_LABEL")}: ${targetLabel}`,
				)
				.addButton((btn) =>
					btn
						.setButtonText(t("SETTINGS_EDIT_FILTER_BTN"))
						.onClick(() => {
							new CustomFilterModal(
								this.app,
								filter,
								this.plugin.settings.customFilters,
								index,
								(next) => {
									const renamed = next.name !== filter.name;
									this.plugin.settings.customFilters[index] =
										next;
									void this.plugin
										.saveSettings()
										.then(() => {
											if (renamed) {
												new Notice(
													t("SETTINGS_FILTER_RENAMED_HINT"),
												);
											}
											this.currentTabIndex = 1;
											this.display();
										});
								},
							).open();
						}),
				)
				.addButton((btn) =>
					btn
						.setButtonText(t("SETTINGS_DELETE_FILTER_BTN"))
						.setWarning()
						.onClick(async () => {
							this.plugin.settings.customFilters.splice(index, 1);
							await this.plugin.saveSettings();
							this.currentTabIndex = 1;
							this.display();
						}),
				);
		});
	}
}
