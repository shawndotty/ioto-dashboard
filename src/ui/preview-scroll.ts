export type PreviewScrollAlign = "start" | "center";

export interface PreviewScrollMetrics {
	containerTop: number;
	containerHeight: number;
	containerScrollTop: number;
	containerScrollHeight: number;
	itemTop: number;
	itemHeight: number;
}

export function computePreviewScrollTop(
	metrics: PreviewScrollMetrics,
	align: PreviewScrollAlign,
): number {
	const max = Math.max(
		0,
		metrics.containerScrollHeight - metrics.containerHeight,
	);
	const offset =
		align === "center"
			? metrics.itemTop -
				metrics.containerTop -
				(metrics.containerHeight - metrics.itemHeight) / 2
			: metrics.itemTop - metrics.containerTop;
	const next = metrics.containerScrollTop + offset;
	return Math.max(0, Math.min(max, next));
}
