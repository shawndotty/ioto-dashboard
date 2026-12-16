import { frontmatterLineCount, stripFrontmatter } from "./preview-target";

export type PreviewSearchQuery = string | readonly string[];

export interface PreviewMatchOptions {
	caseSensitive?: boolean;
	wholeWord?: boolean;
}

export interface PreviewMatchRange {
	start: number;
	end: number;
}

export interface PreviewQueryPart {
	text: string;
	hit: boolean;
}

export const PREVIEW_SEARCH_HIT_CLASS = "ioto-note-preview-search-hit";

const WORD_CHAR = /[A-Za-z0-9_]/;

function toQueries(query: PreviewSearchQuery): string[] {
	if (typeof query === "string") {
		return query.trim().length === 0 ? [] : [query];
	}
	return query.filter((token) => token.trim().length > 0);
}

export function hasPreviewSearchQuery(query: PreviewSearchQuery): boolean {
	return toQueries(query).length > 0;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordChar(ch: string | undefined): boolean {
	return ch !== undefined && WORD_CHAR.test(ch);
}

function findSingleMatchRanges(
	text: string,
	query: string,
	options: PreviewMatchOptions,
): PreviewMatchRange[] {
	if (query.length === 0 || text.length === 0) return [];
	const re = new RegExp(
		escapeRegExp(query),
		options.caseSensitive ? "g" : "gi",
	);
	const ranges: PreviewMatchRange[] = [];
	let match = re.exec(text);
	while (match !== null) {
		const start = match.index;
		const end = start + match[0].length;
		if (
			!(
				options.wholeWord &&
				(isWordChar(text.charAt(start - 1)) ||
					isWordChar(text.charAt(end)))
			)
		) {
			ranges.push({ start, end });
		}
		match = re.exec(text);
	}
	return ranges;
}

function mergeRanges(ranges: readonly PreviewMatchRange[]): PreviewMatchRange[] {
	if (ranges.length <= 1) {
		return ranges.map((range) => ({ start: range.start, end: range.end }));
	}
	const sorted = [...ranges].sort(
		(left, right) => left.start - right.start || right.end - left.end,
	);
	const merged: PreviewMatchRange[] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range.start <= last.end) {
			if (range.end > last.end) {
				last.end = range.end;
			}
			continue;
		}
		merged.push({ start: range.start, end: range.end });
	}
	return merged;
}

export function findPreviewMatchRanges(
	text: string,
	query: PreviewSearchQuery,
	options: PreviewMatchOptions = {},
): PreviewMatchRange[] {
	const queries = toQueries(query);
	if (queries.length === 0 || text.length === 0) return [];
	const first = queries[0];
	if (first === undefined) return [];
	if (queries.length === 1) {
		return findSingleMatchRanges(text, first, options);
	}
	const ranges: PreviewMatchRange[] = [];
	for (const token of queries) {
		for (const range of findSingleMatchRanges(text, token, options)) {
			ranges.push(range);
		}
	}
	return mergeRanges(ranges);
}

export function splitPreviewQuery(
	text: string,
	query: PreviewSearchQuery,
	options: PreviewMatchOptions = {},
): PreviewQueryPart[] {
	if (text.length === 0) return [];
	const ranges = findPreviewMatchRanges(text, query, options);
	if (ranges.length === 0) return [{ text, hit: false }];
	const parts: PreviewQueryPart[] = [];
	let cursor = 0;
	for (const range of ranges) {
		if (range.start < cursor) continue;
		if (range.start > cursor) {
			parts.push({ text: text.slice(cursor, range.start), hit: false });
		}
		parts.push({ text: text.slice(range.start, range.end), hit: true });
		cursor = range.end;
	}
	if (cursor < text.length) {
		parts.push({ text: text.slice(cursor), hit: false });
	}
	return parts;
}

function unwrapPreviewSearchHighlight(root: HTMLElement, hitClass: string): void {
	const hits = root.querySelectorAll<HTMLElement>(`.${hitClass}`);
	for (const hit of Array.from(hits)) {
		const parent = hit.parentNode;
		if (!parent) continue;
		parent.replaceChild(
			root.ownerDocument.createTextNode(hit.textContent ?? ""),
			hit,
		);
	}
	root.normalize();
}

export function applyPreviewSearchHighlight(
	root: HTMLElement,
	query: PreviewSearchQuery,
	hitClass: string = PREVIEW_SEARCH_HIT_CLASS,
	options: PreviewMatchOptions = {},
): void {
	unwrapPreviewSearchHighlight(root, hitClass);
	const queries = toQueries(query);
	if (queries.length === 0) return;

	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT,
	);
	const textNodes: Text[] = [];
	let node = walker.nextNode();
	while (node) {
		textNodes.push(node as Text);
		node = walker.nextNode();
	}

	const doc = root.ownerDocument;
	for (const textNode of textNodes) {
		const parent = textNode.parentElement;
		if (
			!parent ||
			parent.closest("script, style, svg, mjx-container, .math")
		) {
			continue;
		}
		const parts = splitPreviewQuery(textNode.data, queries, options);
		if (!parts.some((part) => part.hit)) continue;
		const fragment = doc.createDocumentFragment();
		for (const part of parts) {
			if (part.hit) {
				const span = doc.createElement("span");
				span.className = hitClass;
				span.textContent = part.text;
				fragment.appendChild(span);
			} else {
				fragment.appendChild(doc.createTextNode(part.text));
			}
		}
		textNode.replaceWith(fragment);
	}
}

export function collectPreviewSearchHits(
	root: HTMLElement,
	hitClass: string = PREVIEW_SEARCH_HIT_CLASS,
): HTMLElement[] {
	return Array.from(root.querySelectorAll<HTMLElement>(`.${hitClass}`));
}

export function stepPreviewHitIndex(
	current: number,
	total: number,
	delta: number,
): number {
	if (total <= 0) return -1;
	if (current < 0) return delta >= 0 ? 0 : total - 1;
	return (((current + delta) % total) + total) % total;
}

function offsetToLine(text: string, offset: number): number {
	const clamped = Math.max(0, Math.min(offset, text.length));
	let line = 0;
	for (let index = 0; index < clamped; index += 1) {
		if (text.charAt(index) === "\n") line += 1;
	}
	return line;
}

export function resolvePreviewHitLine(params: {
	raw: string;
	query: PreviewSearchQuery;
	options?: PreviewMatchOptions;
	hitIndex: number;
}): number | null {
	const { raw, query, options = {}, hitIndex } = params;
	if (!Number.isInteger(hitIndex) || hitIndex < 0) return null;
	if (!hasPreviewSearchQuery(query)) return null;
	const body = stripFrontmatter(raw);
	const ranges = findPreviewMatchRanges(body, query, options);
	if (ranges.length === 0) return null;
	const index = Math.min(hitIndex, ranges.length - 1);
	const range = ranges[index];
	if (!range) return null;
	return frontmatterLineCount(raw) + offsetToLine(body, range.start);
}
