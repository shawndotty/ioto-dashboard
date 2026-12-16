import type { TimelineSourceRef } from "../dashboard/dataset/timeline";

export interface PreviewTarget {
	path: string;
	label?: string;
	line?: number;
	kind?: "task" | "note" | "file";
}

export type PreviewClickAction = "preview" | "open";

export type FolderRowAction = "navigate" | "preview" | "open";

const FRONTMATTER_PATTERN = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

export function isMarkdownPath(path: string): boolean {
	return /\.md$/i.test(path.trim());
}

export function stripFrontmatter(raw: string): string {
	return raw.replace(FRONTMATTER_PATTERN, "");
}

export function parsePreviewLink(
	linktext: string,
): { path: string; subpath: string } | null {
	const raw = (linktext ?? "").trim();
	if (!raw || SCHEME_PATTERN.test(raw)) return null;
	const hashIndex = raw.indexOf("#");
	const path = (
		hashIndex === -1 ? raw : raw.slice(0, hashIndex)
	).trim();
	const subpath = hashIndex === -1 ? "" : raw.slice(hashIndex);
	if (!path && (!subpath || subpath === "#")) return null;
	return { path, subpath };
}

export function clickActionFor(
	event: { metaKey?: boolean; ctrlKey?: boolean } | undefined,
): PreviewClickAction {
	return event && (event.metaKey || event.ctrlKey) ? "open" : "preview";
}

export function pushTarget(
	stack: readonly PreviewTarget[],
	target: PreviewTarget,
): PreviewTarget[] {
	const top = stack[stack.length - 1];
	if (
		top &&
		top.path === target.path &&
		(top.line ?? null) === (target.line ?? null)
	) {
		return [...stack];
	}
	return [...stack, target];
}

export function popTarget(stack: readonly PreviewTarget[]): PreviewTarget[] {
	if (stack.length === 0) return [];
	return stack.slice(0, -1);
}

export function samePreviewTarget(
	left: PreviewTarget | null | undefined,
	right: PreviewTarget | null | undefined,
): boolean {
	if (!left || !right) return false;
	return (
		left.path === right.path &&
		left.kind === right.kind &&
		(left.line ?? null) === (right.line ?? null)
	);
}

export function bucketRefToTarget(ref: TimelineSourceRef): PreviewTarget {
	return {
		path: ref.path,
		label: ref.label,
		line: ref.kind === "task" ? ref.line : undefined,
		kind: ref.kind,
	};
}

export function bucketOpenArgs(ref: TimelineSourceRef): {
	path: string;
	line: number | undefined;
	newTab: boolean;
} {
	return {
		path: ref.path,
		line: ref.kind === "task" ? ref.line : undefined,
		newTab: ref.kind !== "task",
	};
}

export function folderRowAction(
	isFolder: boolean,
	mod: boolean,
): FolderRowAction {
	if (isFolder) return "navigate";
	return mod ? "open" : "preview";
}
