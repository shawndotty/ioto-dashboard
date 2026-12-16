import { t } from "../../lang/helpers";
import { COLOR_PRESETS, isSafeColor, swatchHexOf } from "../../dashboard/color";
import {
	THEME_NUMBER_LIMITS,
	type ThemeColorKey,
	type ThemeNumberKey,
} from "../../dashboard/theme";
import type { DashboardTheme } from "../../dashboard/types";

type LabelKey = Parameters<typeof t>[0];

/** Placeholder shown while a theme colour is unset; never stored. */
const COLOR_PLACEHOLDER = "#5772ff";

const NUMBER_DEFAULTS: Record<ThemeNumberKey, number> = {
	cardBorderWidth: 1,
	cardRadius: 10,
	cardPadding: 12,
};

const COLOR_FIELDS: Array<{ key: ThemeColorKey; labelKey: LabelKey }> = [
	{ key: "accentColor", labelKey: "SETTING_THEME_ACCENT_COLOR" },
	{ key: "backgroundColor", labelKey: "SETTING_THEME_BACKGROUND_COLOR" },
	{ key: "cardBackground", labelKey: "SETTING_THEME_CARD_BACKGROUND" },
	{ key: "cardBorderColor", labelKey: "SETTING_THEME_CARD_BORDER_COLOR" },
];

const NUMBER_FIELDS: Array<{
	key: ThemeNumberKey;
	labelKey: LabelKey;
	hintKey: LabelKey;
}> = [
	{
		key: "cardBorderWidth",
		labelKey: "SETTING_THEME_CARD_BORDER_WIDTH",
		hintKey: "SETTING_THEME_CARD_BORDER_WIDTH_HINT",
	},
	{
		key: "cardRadius",
		labelKey: "SETTING_THEME_CARD_RADIUS",
		hintKey: "SETTING_THEME_CARD_RADIUS_HINT",
	},
	{
		key: "cardPadding",
		labelKey: "SETTING_THEME_CARD_PADDING",
		hintKey: "SETTING_THEME_CARD_PADDING_HINT",
	},
];

export interface ThemeFieldsOptions {
	onChange(theme: DashboardTheme): void;
	/** Show a status line (页面覆盖 / 跟随看板) plus a clear-all button. */
	showStatus?: boolean;
}

interface ColorRef {
	key: ThemeColorKey;
	input: HTMLInputElement;
	text: HTMLInputElement;
	preset: HTMLSelectElement;
	reset: HTMLButtonElement;
	row: HTMLElement;
}

interface NumberRef {
	key: ThemeNumberKey;
	input: HTMLInputElement;
	valueEl: HTMLElement;
	reset: HTMLButtonElement;
	row: HTMLElement;
}

/**
 * Shared theme token editor used by both the dashboard and page inspectors.
 * Values are synced in place so colour/text inputs keep focus while typing.
 */
export class ThemeFields {
	private theme: DashboardTheme | undefined;
	private colorRefs: ColorRef[] = [];
	private numberRefs: NumberRef[] = [];
	private statusEl: HTMLElement | null = null;
	private clearAllEl: HTMLButtonElement | null = null;

	constructor(
		container: HTMLElement,
		private options: ThemeFieldsOptions,
	) {
		if (options.showStatus) {
			const statusRow = container.createDiv({
				cls: "ioto-inspector-row ioto-inspector-theme-status",
			});
			this.statusEl = statusRow.createSpan({
				cls: "ioto-inspector-theme-status-text",
			});
			this.clearAllEl = statusRow.createEl("button", {
				cls: "ioto-inspector-reset ioto-inspector-theme-clear",
				attr: { type: "button" },
				text: t("THEME_CLEAR"),
			});
			this.clearAllEl.onClickEvent(() => {
				this.options.onChange({});
			});
		}
		this.buildColors(container);
		this.buildNumbers(container);
	}

	private buildColors(container: HTMLElement): void {
		for (const [index, fieldSpec] of COLOR_FIELDS.entries()) {
			const field = container.createDiv({ cls: "ioto-inspector-field" });
			const row = field.createDiv({ cls: "ioto-inspector-color-row" });
			row.createEl("label", {
				cls: "ioto-inspector-color-label",
				text: t(fieldSpec.labelKey),
			});
			const reset = row.createEl("button", {
				cls: "clickable-icon ioto-inspector-reset",
				attr: {
					type: "button",
					"aria-label": t("SETTING_STYLE_RESET_COLOR"),
					title: t("SETTING_STYLE_RESET_COLOR"),
				},
				text: "↺",
			});
			const input = row.createEl("input", {
				type: "color",
				attr: {
					"aria-label": t(fieldSpec.labelKey),
				},
			});
			const controls = field.createDiv({
				cls: "ioto-inspector-row ioto-inspector-color-controls",
			});
			const text = controls.createEl("input", {
				type: "text",
				cls: "ioto-inspector-color-text",
				attr: {
					"aria-label": t(fieldSpec.labelKey),
					spellcheck: "false",
					placeholder: t("SETTING_STYLE_COLOR_PLACEHOLDER"),
				},
			});
			const preset = controls.createEl("select", {
				cls: "ioto-inspector-color-preset",
				attr: {
					"aria-label": t("SETTING_STYLE_COLOR_PRESET"),
					title: t("SETTING_STYLE_COLOR_PRESET"),
				},
			});
			preset.createEl("option", {
				value: "",
				text: t("SETTING_STYLE_COLOR_PRESET_PLACEHOLDER"),
			});
			for (const value of COLOR_PRESETS) {
				preset.createEl("option", { value, text: value });
			}
			if (index === 0) {
				field.createDiv({
					cls: "ioto-inspector-hint",
					text: t("SETTING_THEME_COLOR_HINT"),
				});
			}
			const commit = (raw: string): void => {
				const value = raw.trim();
				if (!isSafeColor(value)) {
					this.syncColor(this.colorRefs[index]!, this.theme, true);
					return;
				}
				const next: DashboardTheme = { ...(this.theme ?? {}) };
				next[fieldSpec.key] = value;
				this.options.onChange(next);
			};
			input.addEventListener("change", () => commit(input.value));
			text.addEventListener("change", () => commit(text.value));
			text.addEventListener("blur", () => commit(text.value));
			text.addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					commit(text.value);
				}
			});
			preset.addEventListener("change", () => {
				if (!preset.value) return;
				commit(preset.value);
			});
			reset.onClickEvent(() => {
				const next: DashboardTheme = { ...(this.theme ?? {}) };
				delete next[fieldSpec.key];
				this.options.onChange(next);
			});
			this.colorRefs.push({
				key: fieldSpec.key,
				input,
				text,
				preset,
				reset,
				row,
			});
		}
	}

	private buildNumbers(container: HTMLElement): void {
		for (const fieldSpec of NUMBER_FIELDS) {
			const limits = THEME_NUMBER_LIMITS[fieldSpec.key];
			const field = container.createDiv({ cls: "ioto-inspector-field" });
			field.createEl("label", { text: t(fieldSpec.labelKey) });
			const row = field.createDiv({
				cls: "ioto-inspector-range-row ioto-inspector-theme-range-row",
			});
			const input = row.createEl("input", {
				type: "range",
				attr: {
					min: String(limits.min),
					max: String(limits.max),
					step: "1",
					"aria-label": t(fieldSpec.labelKey),
				},
			});
			const valueEl = row.createSpan({
				cls: "ioto-inspector-range-value",
			});
			const reset = row.createEl("button", {
				cls: "clickable-icon ioto-inspector-reset",
				attr: {
					type: "button",
					"aria-label": t("SETTING_STYLE_RESET_COLOR"),
					title: t("SETTING_STYLE_RESET_COLOR"),
				},
				text: "↺",
			});
			input.addEventListener("input", () => {
				valueEl.setText(`${input.value}px`);
			});
			input.addEventListener("change", () => {
				const next: DashboardTheme = { ...(this.theme ?? {}) };
				next[fieldSpec.key] = Number(input.value);
				this.options.onChange(next);
			});
			reset.onClickEvent(() => {
				const next: DashboardTheme = { ...(this.theme ?? {}) };
				delete next[fieldSpec.key];
				this.options.onChange(next);
			});
			field.createDiv({
				cls: "ioto-inspector-hint",
				text: t(fieldSpec.hintKey),
			});
			this.numberRefs.push({
				key: fieldSpec.key,
				input,
				valueEl,
				reset,
				row,
			});
		}
	}

	sync(theme: DashboardTheme | undefined, editable: boolean): void {
		this.theme = theme;
		for (const ref of this.colorRefs) {
			this.syncColor(ref, theme, editable);
		}
		for (const ref of this.numberRefs) {
			this.syncNumber(ref, theme, editable);
		}
		if (this.statusEl) {
			this.statusEl.setText(
				theme && Object.keys(theme).length > 0
					? t("THEME_OVERRIDE_DASHBOARD")
					: t("THEME_FOLLOW_DASHBOARD"),
			);
		}
		if (this.clearAllEl) {
			this.clearAllEl.hidden = !theme || Object.keys(theme).length === 0;
			this.clearAllEl.disabled = !editable;
			this.clearAllEl.setText(t("THEME_CLEAR"));
		}
	}

	private syncColor(
		ref: ColorRef,
		theme: DashboardTheme | undefined,
		editable: boolean,
	): void {
		const stored = theme?.[ref.key];
		const valid = isSafeColor(stored);
		const hex = valid ? swatchHexOf(stored) : null;
		if (ref.input.ownerDocument.activeElement !== ref.input) {
			ref.input.value = hex ?? COLOR_PLACEHOLDER;
		}
		ref.row.toggleClass("is-unset", !valid);
		ref.reset.hidden = !valid;
		if (ref.text.ownerDocument.activeElement !== ref.text) {
			ref.text.value = valid ? stored : "";
		}
		ref.preset.value =
			valid && (COLOR_PRESETS as readonly string[]).includes(stored)
				? stored
				: "";
		ref.input.disabled = !editable;
		ref.text.disabled = !editable;
		ref.preset.disabled = !editable;
		ref.reset.disabled = !editable;
	}

	private syncNumber(
		ref: NumberRef,
		theme: DashboardTheme | undefined,
		editable: boolean,
	): void {
		const stored = theme?.[ref.key];
		const set = typeof stored === "number" && Number.isFinite(stored);
		const value = set ? stored : NUMBER_DEFAULTS[ref.key];
		if (ref.input.ownerDocument.activeElement !== ref.input) {
			ref.input.value = String(value);
		}
		ref.valueEl.setText(`${value}px`);
		ref.row.toggleClass("is-unset", !set);
		ref.reset.hidden = !set;
		ref.reset.disabled = !editable;
		ref.input.disabled = !editable;
	}
}
