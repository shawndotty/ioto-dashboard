const SAFE_HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_VAR = /^var\(--[A-Za-z0-9_-]+\)$/;

/** Accepts the safe hex subset and controlled `var(--name)` references only. */
export function isSafeColor(value: unknown): value is string {
	return (
		typeof value === "string" &&
		(SAFE_HEX.test(value) || SAFE_VAR.test(value))
	);
}

/** 6-digit hex for `<input type="color">`; CSS variables have no swatch value. */
export function swatchHexOf(value: string | undefined): string | null {
	if (typeof value !== "string" || !SAFE_HEX.test(value)) return null;
	const hex = value.slice(1).toLowerCase();
	if (hex.length === 3) {
		return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
	}
	return `#${hex.slice(0, 6)}`;
}

/** Readable text color for a safe hex color; variables fall back to white. */
export function contrastOn(color: string): "#000000" | "#ffffff" {
	const hex = swatchHexOf(color);
	if (!hex) return "#ffffff";
	const channel = (start: number): number => {
		const value = parseInt(hex.slice(start, start + 2), 16) / 255;
		return value <= 0.03928
			? value / 12.92
			: Math.pow((value + 0.055) / 1.055, 2.4);
	};
	const luminance =
		0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
	return luminance > 0.179 ? "#000000" : "#ffffff";
}

/** Common Obsidian color variables offered by the inspector palette. */
export const COLOR_PRESETS = [
	"var(--text-normal)",
	"var(--text-muted)",
	"var(--text-accent)",
	"var(--background-primary)",
	"var(--background-secondary)",
	"var(--interactive-accent)",
] as const;
