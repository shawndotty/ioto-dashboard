export interface ListArrowEventLike {
	key: string;
	shiftKey?: boolean;
	altKey?: boolean;
	metaKey?: boolean;
	ctrlKey?: boolean;
	isComposing?: boolean;
}

export interface ListArrowIntent {
	delta: -1 | 1;
	jump: boolean;
}

/** 方向键解析：非 ArrowUp/ArrowDown 返回 null；IME 组字、Shift/Alt 组合返回 null；Meta/Ctrl 标记 jump。 */
export function resolveListArrow(
	event: ListArrowEventLike,
): ListArrowIntent | null {
	if (event.isComposing) return null;
	if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return null;
	if (event.shiftKey || event.altKey) return null;
	return {
		delta: event.key === "ArrowDown" ? 1 : -1,
		jump: Boolean(event.metaKey || event.ctrlKey),
	};
}

/**
 * 计算目标索引：
 * - count <= 0 → null；
 * - jump → delta > 0 ? count - 1 : 0；
 * - 否则 clamp(0, count - 1, currentIndex + delta)；
 * - 目标与 currentIndex 相同（边界/无变化）→ null；
 * - 不环绕。
 */
export function nextNavigableIndex(
	currentIndex: number,
	count: number,
	delta: -1 | 1,
	jump: boolean,
): number | null {
	if (count <= 0) return null;
	let target: number;
	if (jump) {
		target = delta > 0 ? count - 1 : 0;
	} else {
		target = Math.min(count - 1, Math.max(0, currentIndex + delta));
	}
	return target === currentIndex ? null : target;
}

/** roving tabindex：有选中用选中索引，否则第一条；无条目返回 -1。 */
export function resolveRovingIndex(activeIndex: number, count: number): number {
	if (count <= 0) return -1;
	if (activeIndex >= 0 && activeIndex < count) return activeIndex;
	return 0;
}

/**
 * 手算列表滚动位置（不调用 scrollIntoView）：
 * 目标完全在容器可视范围内 → 返回原 scrollTop；
 * 在容器上方 → 滚到目标顶部与容器顶部对齐；
 * 在容器下方 → 滚到目标底部与容器底部对齐。
 */
export function computeListScrollTop(
	containerTop: number,
	containerBottom: number,
	containerScrollTop: number,
	itemTop: number,
	itemBottom: number,
): number {
	if (itemTop < containerTop) {
		return containerScrollTop + (itemTop - containerTop);
	}
	if (itemBottom > containerBottom) {
		return containerScrollTop + (itemBottom - containerBottom);
	}
	return containerScrollTop;
}
