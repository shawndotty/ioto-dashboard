import {
	App,
	ButtonComponent,
	Modal,
	Notice,
	Setting,
	TextComponent,
} from "obsidian";
import { t } from "../lang/helpers";
import type { CustomFilter } from "../settings";
import {
	normalizeFilterName,
	validateFilterName,
} from "../settings-input";
import { PropertyPickerModal } from "./pickers/property-picker";
import { applyModalShell } from "./modal-shell";

type CustomFilterTarget = NonNullable<CustomFilter["target"]>;

export class CustomFilterModal extends Modal {
	private name: string;
	private type: CustomFilter["type"];
	private target: CustomFilterTarget;

	constructor(
		app: App,
		private filter: CustomFilter,
		private existing: readonly CustomFilter[],
		private index: number,
		private onSave: (next: CustomFilter) => void,
	) {
		super(app);
		this.name = filter.name;
		this.type = filter.type;
		this.target = filter.target ?? "all";
	}

	onOpen(): void {
		applyModalShell(this, {
			kind: "custom-filter",
			restore: false,
			allowFullscreen: false,
			title: t("SETTINGS_FILTER_EDIT_TITLE"),
		});
		const { contentEl } = this;
		contentEl.empty();

		let nameInput: TextComponent | undefined;
		new Setting(contentEl)
			.setName(t("SETTINGS_FILTER_NAME_LABEL"))
			.addText((text) => {
				nameInput = text;
				text.setValue(this.name).onChange((value) => {
					this.name = value;
				});
			})
			.addExtraButton((btn) =>
				btn
					.setIcon("list")
					.setTooltip(t("SETTINGS_FILTER_NAME_LABEL"))
					.onClick(() => {
						new PropertyPickerModal(this.app, (name) => {
							this.name = name;
							nameInput?.setValue(name);
						}).open();
					}),
			);

		new Setting(contentEl)
			.setName(t("SETTINGS_FILTER_TYPE_LABEL"))
			.addDropdown((dropdown) =>
				dropdown
					.addOption("text", t("SETTINGS_FILTER_TYPE_TEXT"))
					.addOption("number", t("SETTINGS_FILTER_TYPE_NUMBER"))
					.addOption("boolean", t("SETTINGS_FILTER_TYPE_BOOLEAN"))
					.addOption("date", t("SETTINGS_FILTER_TYPE_DATE"))
					.addOption("list", t("SETTINGS_FILTER_TYPE_LIST"))
					.setValue(this.type)
					.onChange((value) => {
						this.type = value as CustomFilter["type"];
					}),
			);

		new Setting(contentEl)
			.setName(t("SETTINGS_FILTER_TARGET_LABEL"))
			.addDropdown((dropdown) =>
				dropdown
					.addOption("all", t("SETTINGS_FILTER_TARGET_ALL"))
					.addOption("note", t("SETTINGS_FILTER_TARGET_NOTE"))
					.addOption("task", t("SETTINGS_FILTER_TARGET_TASK"))
					.setValue(this.target)
					.onChange((value) => {
						this.target = value as CustomFilterTarget;
					}),
			);

		const footer = contentEl.createDiv({ cls: "ioto-modal-footer" });
		const actions = footer.createDiv({ cls: "ioto-modal-footer__actions" });
		new ButtonComponent(actions)
			.setButtonText(t("BTN_CANCEL"))
			.onClick(() => this.close());
		new ButtonComponent(actions)
			.setButtonText(t("SETTINGS_FILTER_SAVE_BTN"))
			.setCta()
			.onClick(() => this.save());
	}

	private save(): void {
		const validation = validateFilterName(
			this.name,
			this.existing,
			this.index,
		);
		if (validation === "empty") {
			new Notice(t("SETTINGS_FILTER_EMPTY_NAME"));
			return;
		}
		if (validation === "duplicate") {
			new Notice(t("SETTINGS_FILTER_DUPLICATE_NAME"));
			return;
		}
		this.onSave({
			name: normalizeFilterName(this.name),
			type: this.type,
			target: this.target,
		});
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
