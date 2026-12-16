import { t } from "../lang/helpers";
import type { ConfirmDetailGroup } from "../ui/ConfirmModal";
import type { ImportPlan } from "./bundle";

export interface TransferCounts {
	dashboards: number;
	queries: number;
	customFilters: number;
}

type LocaleKey = Parameters<typeof t>[0];

const COUNT_LABEL_KEYS: Record<keyof TransferCounts, LocaleKey> = {
	dashboards: "TRANSFER_DASHBOARDS",
	queries: "TRANSFER_QUERIES",
	customFilters: "SETTINGS_CUSTOM_FILTERS_NAME",
};

export function restoreConfirmDetails(
	plan: Pick<ImportPlan, "dashboards" | "queries" | "customFilters">,
	current: TransferCounts,
): ConfirmDetailGroup[] {
	const targets: Record<keyof TransferCounts, number> = {
		dashboards: plan.dashboards.length,
		queries: plan.queries.length,
		customFilters: plan.customFilters.length,
	};
	const keys: (keyof TransferCounts)[] = [
		"dashboards",
		"queries",
		"customFilters",
	];
	return [
		{
			title: t("TRANSFER_RESTORE_DETAILS_TITLE"),
			items: keys.map((key) => ({
				text: t("TRANSFER_RESTORE_COUNT_LINE", [
					t(COUNT_LABEL_KEYS[key]),
					String(current[key]),
					String(targets[key]),
				]),
				level: "info" as const,
			})),
		},
		{
			title: t("TRANSFER_BACKUP_SCOPE_TITLE"),
			items: [
				{ text: t("TRANSFER_BACKUP_INCLUDES"), level: "info" },
				{ text: t("TRANSFER_BACKUP_EXCLUDES"), level: "warn" },
			],
		},
	];
}
