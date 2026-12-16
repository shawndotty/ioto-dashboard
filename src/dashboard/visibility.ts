import type { DashboardComponentConfig } from "./types";

/** Static hiding: hideInView only applies in view mode, hideInEdit only in edit. */
export function isHiddenInMode(
	config: Pick<DashboardComponentConfig, "options">,
	editMode: boolean,
): boolean {
	if (!config.options) return false;
	return editMode
		? config.options.hideInEdit === true
		: config.options.hideInView === true;
}

/** Responsive hiding: CSS/class only, independent of request planning. */
export function isHiddenOnNarrow(
	config: Pick<DashboardComponentConfig, "options">,
): boolean {
	return config.options?.hideOnNarrow === true;
}

export function isComponentHiddenInMode(
	config: Pick<DashboardComponentConfig, "options">,
	parentChain: readonly Pick<DashboardComponentConfig, "options">[],
	editMode: boolean,
): boolean {
	if (isHiddenInMode(config, editMode)) return true;
	return parentChain.some((parent) => isHiddenInMode(parent, editMode));
}

/**
 * Components absent from the rendered DOM: view mode drops hideInView
 * subtrees. Edit mode always renders something (hideInEdit uses a placeholder).
 */
export function isOmittedFromDom(
	config: Pick<DashboardComponentConfig, "options">,
	editMode: boolean,
): boolean {
	return !editMode && isHiddenInMode(config, editMode);
}

/**
 * Depth-first walk of components that are present for the current mode,
 * skipping a hidden component's whole subtree (containers cascade).
 */
export function forEachVisibleComponent(
	components: readonly DashboardComponentConfig[],
	editMode: boolean,
	visit: (
		config: DashboardComponentConfig,
		parent: DashboardComponentConfig | null,
		depth: number,
	) => void,
): void {
	const walk = (
		list: readonly DashboardComponentConfig[],
		parent: DashboardComponentConfig | null,
		depth: number,
	): void => {
		for (const config of list) {
			if (isHiddenInMode(config, editMode)) continue;
			visit(config, parent, depth);
			if (Array.isArray(config.children) && config.children.length > 0) {
				walk(config.children, config, depth + 1);
			}
		}
	};
	walk(components, null, 0);
}

export function visibleComponentIdsInMode(
	components: readonly DashboardComponentConfig[],
	editMode: boolean,
): Set<string> {
	const ids = new Set<string>();
	forEachVisibleComponent(components, editMode, (config) => {
		ids.add(config.id);
	});
	return ids;
}

export function narrowHiddenComponentIds(
	components: readonly DashboardComponentConfig[],
): Set<string> {
	const ids = new Set<string>();
	const walk = (list: readonly DashboardComponentConfig[]): void => {
		for (const config of list) {
			if (isHiddenOnNarrow(config)) ids.add(config.id);
			if (Array.isArray(config.children)) walk(config.children);
		}
	};
	walk(components);
	return ids;
}

/** True when the component is absent from the current mode's DOM (including ancestors). */
export function isComponentOmittedFromDom(
	components: readonly DashboardComponentConfig[],
	componentId: string,
	editMode: boolean,
): boolean {
	let result = false;
	const walk = (
		list: readonly DashboardComponentConfig[],
		parentOmitted: boolean,
	): void => {
		for (const config of list) {
			const omitted = parentOmitted || isOmittedFromDom(config, editMode);
			if (config.id === componentId) {
				result = omitted;
				return;
			}
			if (Array.isArray(config.children)) {
				walk(config.children, omitted);
				if (result) return;
			}
		}
	};
	walk(components, false);
	return result;
}
