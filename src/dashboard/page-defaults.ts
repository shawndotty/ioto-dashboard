import { t } from "../lang/helpers";
import { uniqueId } from "./schema";
import type { DashboardPage, DashboardWorkspace } from "./types";

export function createDefaultPage(
	takenPageIds: Set<string>,
	baseId: string,
	name?: string,
): DashboardPage {
	const id = uniqueId(`page:default-${baseId}`, takenPageIds);
	takenPageIds.add(id);
	return {
		id,
		name: name ?? t("PAGE_DEFAULT_NAME", ["1"]),
		components: [],
	};
}

/**
 * Enforces the "every dashboard has at least one page" invariant. Returns
 * `true` when a default page had to be added.
 */
export function ensureDashboardHasPage(
	dashboard: DashboardWorkspace,
	takenPageIds: Set<string>,
	createName?: () => string,
): boolean {
	if (dashboard.pages.length > 0) return false;
	const page = createDefaultPage(
		takenPageIds,
		dashboard.id,
		createName?.() ?? t("PAGE_DEFAULT_NAME", ["1"]),
	);
	dashboard.pages.push(page);
	return true;
}
