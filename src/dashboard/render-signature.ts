import type { DashboardStoreData } from "./types";

/**
 * Stable signature of everything in the store that affects rendering: dashboard
 * and page identity, component configs (recursively), global queries, the
 * active dashboard and the remembered pages. Object reference changes alone
 * keep the signature identical.
 */
export function dashboardRenderSignature(
	store: DashboardStoreData | null,
): string {
	if (!store) return "";
	return JSON.stringify(store);
}
