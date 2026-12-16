import type { CountBasis } from "../metrics/types";
import type { MeasureId, ViewId } from "./dataset/types";
import type { ComponentDefinition, ComponentRegistry } from "./registry";
import type { DashboardComponentConfig } from "./types";

/** 组件配置的会话剪贴板载荷；不含 id / children，保证粘贴时重新生成。 */
export interface ComponentClipboardPayload {
	type: string;
	queryId: string;
	basis?: CountBasis;
	limit?: number;
	title?: string;
	view?: ViewId;
	measure?: MeasureId;
	options?: Record<string, string | number | boolean>;
	w?: number;
	h?: number;
}

/**
 * 深拷贝单个组件的可复用配置。容器承载的是子树，不参与复制。
 */
export function captureComponentConfig(
	config: DashboardComponentConfig,
	registry: Pick<ComponentRegistry, "get">,
): ComponentClipboardPayload | null {
	if (config.type === "container") return null;
	if (!registry.get(config.type)) return null;
	const payload: ComponentClipboardPayload = {
		type: config.type,
		queryId: config.queryId ?? "",
	};
	if (config.basis !== undefined) payload.basis = config.basis;
	if (config.limit !== undefined) payload.limit = config.limit;
	if (config.title !== undefined) payload.title = config.title;
	if (config.view !== undefined) payload.view = config.view;
	if (config.measure !== undefined) payload.measure = config.measure;
	if (config.w !== undefined) payload.w = config.w;
	if (config.h !== undefined) payload.h = config.h;
	if (config.options) {
		const options: Record<string, string | number | boolean> = {};
		for (const [key, value] of Object.entries(config.options)) {
			if (
				typeof value === "string" ||
				typeof value === "number" ||
				typeof value === "boolean"
			) {
				options[key] = value;
			}
		}
		if (Object.keys(options).length > 0) payload.options = options;
	}
	return payload;
}

export interface SanitizePastedOptions {
	newId: string;
	queries: readonly { id: string }[];
	definition?: ComponentDefinition;
}

export interface SanitizedPastedConfig {
	config: DashboardComponentConfig;
	missingQuery: boolean;
}

/**
 * 把剪贴板载荷转成新组件配置：重建 id、丢弃 children，并在当前库缺少原
 * 查询时回退到组件默认查询，同时标记 `missingQuery` 供调用方提示。
 */
export function sanitizePastedConfig(
	payload: ComponentClipboardPayload,
	options: SanitizePastedOptions,
): SanitizedPastedConfig | null {
	const definition = options.definition;
	if (!definition) return null;
	if (payload.type === "container") return null;
	const config: DashboardComponentConfig = {
		id: options.newId,
		type: payload.type,
		queryId: payload.queryId ?? "",
	};
	if (payload.basis !== undefined) config.basis = payload.basis;
	if (payload.limit !== undefined) config.limit = payload.limit;
	if (payload.title !== undefined) config.title = payload.title;
	if (payload.view !== undefined) config.view = payload.view;
	if (payload.measure !== undefined) config.measure = payload.measure;
	if (payload.w !== undefined) config.w = payload.w;
	if (payload.h !== undefined) config.h = payload.h;
	if (payload.options) config.options = { ...payload.options };
	let missingQuery = false;
	if (!definition.queryless) {
		const exists = options.queries.some(
			(query) => query.id === config.queryId,
		);
		if (!config.queryId || !exists) {
			missingQuery = true;
			config.queryId = definition.defaultQueryId ?? "";
		}
	}
	return { config, missingQuery };
}
