import { App, PluginSettingTab, Setting, TextComponent } from "obsidian";
import IotoDashboardPlugin from "./main";
import { t } from "./lang/helpers";
import { FolderPickerModal } from "./ui/pickers/folder-picker";
import { PropertyPickerModal } from "./ui/pickers/property-picker";
import { TabbedSettings } from "ui/tabbed-settings";
import { SortOption, SortOrder, GroupOption } from "./models/types";
import type { InspectorHost } from "./dashboard/inspector-service";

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

	constructor(app: App, plugin: IotoDashboardPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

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

	private renderBasicSettings(containerEl: HTMLElement) {
		new Setting(containerEl)
			.setName(t("SETTINGS_INPUT_FOLDER_NAME"))
			.setDesc(t("SETTINGS_INPUT_FOLDER_DESC"))
			.addText((text) =>
				text
					.setPlaceholder(t("SETTINGS_INPUT_FOLDER_PLACEHOLDER"))
					.setValue(this.plugin.settings.inputFolder)
					.onChange(async (value) => {
						this.plugin.settings.inputFolder = value;
						await this.plugin.saveSettings();
					}),
			)
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_A_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(this.app, (folder) => {
							this.plugin.settings.inputFolder = folder.path;
							void this.plugin.saveSettings().then(() => this.display());
						}).open();
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_OUTPUT_FOLDER_NAME"))
			.setDesc(t("SETTINGS_OUTPUT_FOLDER_DESC"))
			.addText((text) =>
				text
					.setPlaceholder(t("SETTINGS_OUTPUT_FOLDER_PLACEHOLDER"))
					.setValue(this.plugin.settings.outputFolder)
					.onChange(async (value) => {
						this.plugin.settings.outputFolder = value;
						await this.plugin.saveSettings();
					}),
			)
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_A_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(this.app, (folder) => {
							this.plugin.settings.outputFolder = folder.path;
							void this.plugin.saveSettings().then(() => this.display());
						}).open();
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_TASK_FOLDER_NAME"))
			.setDesc(t("SETTINGS_TASK_FOLDER_DESC"))
			.addText((text) =>
				text
					.setPlaceholder(t("SETTINGS_TASK_FOLDER_PLACEHOLDER"))
					.setValue(this.plugin.settings.taskFolder)
					.onChange(async (value) => {
						this.plugin.settings.taskFolder = value;
						await this.plugin.saveSettings();
					}),
			)
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_A_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(this.app, (folder) => {
							this.plugin.settings.taskFolder = folder.path;
							void this.plugin.saveSettings().then(() => this.display());
						}).open();
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_OUTCOME_FOLDER_NAME"))
			.setDesc(t("SETTINGS_OUTCOME_FOLDER_DESC"))
			.addText((text) =>
				text
					.setPlaceholder(t("SETTINGS_OUTCOME_FOLDER_PLACEHOLDER"))
					.setValue(this.plugin.settings.outcomeFolder)
					.onChange(async (value) => {
						this.plugin.settings.outcomeFolder = value;
						await this.plugin.saveSettings();
					}),
			)
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_A_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(this.app, (folder) => {
							this.plugin.settings.outcomeFolder = folder.path;
							void this.plugin.saveSettings().then(() => this.display());
						}).open();
					}),
			);

		new Setting(containerEl)
			.setName(t("SETTINGS_PAGE_SIZE_NAME"))
			.setDesc(t("SETTINGS_PAGE_SIZE_DESC"))
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.pageSize))
					.onChange(async (value) => {
						let val = parseInt(value);
						if (isNaN(val)) return;
						if (val < 20) val = 20;
						if (val > 300) val = 300;
						this.plugin.settings.pageSize = val;
						await this.plugin.saveSettings();
					}),
			);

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
						if (newFilterName) {
							// Check for duplicates
							if (
								this.plugin.settings.customFilters.some(
									(f) => f.name === newFilterName,
								)
							) {
								return;
							}

							this.plugin.settings.customFilters.push({
								name: newFilterName,
								type: newFilterType,
								target: newFilterTarget,
							});
							await this.plugin.saveSettings();
							this.currentTabIndex = 1;
							this.display();
						}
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
