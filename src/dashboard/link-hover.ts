import type { ComponentRenderContext } from "./registry";

/**
 * 给手写 internal-link 挂核心笔记悬停预览。只绑 mouseover，不改点击；
 * 点击语义仍由各调用点自己的 click / auxclick 处理。
 * 不判修饰键、不 preventDefault、不 stopPropagation——核心要拿原始事件挂「等待 Mod」监听。
 */
export function bindLinkHover(
	anchor: HTMLElement,
	linktext: string,
	sourcePath: string,
	ctx: ComponentRenderContext,
): void {
	if (anchor.dataset.hoverBound === "1") return;
	anchor.dataset.hoverBound = "1";
	anchor.addClass("internal-link");
	anchor.addEventListener("mouseover", (event) =>
		ctx.hoverLink?.(event, anchor, linktext, sourcePath),
	);
}
