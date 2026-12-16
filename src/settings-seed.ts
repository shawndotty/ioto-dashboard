import { DEFAULT_SETTINGS, type IotoDashboardSettings } from "./settings";
import type { IotoSettings } from "./services/ioto-settings-services";

export type FolderSettingKey =
	| "inputFolder"
	| "outputFolder"
	| "taskFolder"
	| "outcomeFolder";

export const FOLDER_SETTING_KEYS: readonly FolderSettingKey[] = [
	"inputFolder",
	"outputFolder",
	"taskFolder",
	"outcomeFolder",
];

export interface SeedFoldersOptions {
	/** `true` = manual re-import: overwrite all four paths with the IOTO values. */
	overwrite: boolean;
	/** Keys explicitly present in the raw `data.json`; skipped on first seed. */
	presentKeys?: readonly string[];
}

/**
 * Resolves the four folder paths from the `ioto-settings` plugin. The source
 * must expose a non-empty `extraFolder`; missing/invalid individual paths fall
 * back to `DEFAULT_SETTINGS`. A fresh seed (`overwrite: false`) never touches
 * keys already present in `data.json`.
 */
export function seedFoldersFromIotoSettings(
	ioto: IotoSettings | null | undefined,
	options: SeedFoldersOptions,
): Partial<Pick<IotoDashboardSettings, FolderSettingKey>> {
	if (!ioto) return {};
	const extraFolder =
		typeof ioto.extraFolder === "string" ? ioto.extraFolder.trim() : "";
	if (!extraFolder) return {};
	const explicit = new Set(options.presentKeys ?? []);
	const out: Partial<Pick<IotoDashboardSettings, FolderSettingKey>> = {};
	for (const key of FOLDER_SETTING_KEYS) {
		if (!options.overwrite && explicit.has(key)) continue;
		const raw = ioto[key];
		out[key] =
			typeof raw === "string" && raw.trim().length > 0
				? raw.trim()
				: DEFAULT_SETTINGS[key];
	}
	return out;
}
