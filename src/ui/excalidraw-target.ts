export const EXCALIDRAW_PLUGIN_ID = "obsidian-excalidraw-plugin";

export function isExcalidrawFrontmatter(
	frontmatter: Record<string, unknown> | undefined,
): boolean {
	return Boolean(frontmatter?.["excalidraw-plugin"]);
}

export function isExcalidrawFile(input: {
	extension: string;
	frontmatter?: Record<string, unknown>;
}): boolean {
	if (input.extension.toLowerCase() === "excalidraw") {
		return true;
	}
	return isExcalidrawFrontmatter(input.frontmatter);
}
