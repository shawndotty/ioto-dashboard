import {
	App,
	Component,
	MarkdownRenderer,
	Modal,
	TFile,
	setIcon,
} from "obsidian";
import {
	collectPreviewSearchHits,
	applyPreviewSearchHighlight,
	hasPreviewSearchQuery,
	PREVIEW_SEARCH_HIT_CLASS,
	resolvePreviewHitLine,
	stepPreviewHitIndex,
	type PreviewMatchOptions,
	type PreviewSearchQuery,
} from "./preview-search";
import { t } from "../lang/helpers";
import {
	clickActionFor,
	isMarkdownPath,
	normalizeMatchText,
	parseSubpath,
	popTarget,
	pushTarget,
	stripFrontmatter,
	taskTextFromSourceLine,
	type PreviewSubpath,
	type PreviewTarget,
} from "./preview-target";
import { syncHeadingColorVars } from "./preview-theme-vars";
import { computePreviewScrollTop } from "./preview-scroll";
import { EXCALIDRAW_PLUGIN_ID, isExcalidrawFile } from "./excalidraw-target";

export interface NotePreviewPaneOptions {
	app: App;
	modal: Modal;
	containerEl: HTMLElement;
	openEntry(target: PreviewTarget): void;
	resolveLink(
		linktext: string,
		sourcePath: string,
	): { path: string; subpath?: string } | null;
	openExternalLink(href: string): void;
	onChange?: (target: PreviewTarget | null) => void;
	onCollapse?: () => void;
}

interface CoreEmbedContext {
	app: App;
	containerEl: HTMLElement;
	linktext: string;
	sourcePath: string;
	displayMode: boolean;
	showInline: boolean;
	depth: number;
}

interface CoreEmbed extends Component {
	loadFile?(): Promise<void> | void;
}

type CoreEmbedCreator = (
	context: CoreEmbedContext,
	file: TFile,
	subpath: string,
) => CoreEmbed | null | undefined;

interface EmbedRegistryHost {
	embedRegistry?: {
		getEmbedCreator?: (target: TFile) => CoreEmbedCreator | undefined;
	};
}

const BODY_STATE_CLASSES = [
	"is-embed-preview",
	"is-pdf-embed",
	"is-excalidraw-preview",
];

const HIGHLIGHT_DURATION_MS = 1600;
const PREVIEW_PREFETCH_CONCURRENCY = 8;

function targetLabel(target: PreviewTarget): string {
	if (target.label && target.label.trim()) return target.label;
	const name = target.path.split("/").pop() ?? target.path;
	return name.replace(/\.md$/i, "") || name;
}

export class NotePreviewPane {
	private stack: PreviewTarget[] = [];
	private previewToken = 0;
	private component: Component | null = null;
	private readonly bodyCache = new Map<string, string>();
	private readonly prefetchInFlight = new Set<string>();
	private readonly rootEl: HTMLElement;
	private readonly backEl: HTMLButtonElement;
	private readonly titleEl: HTMLElement;
	private readonly pathEl: HTMLElement;
	private readonly noticeEl: HTMLElement;
	private readonly hitBarEl: HTMLElement;
	private readonly hitPrevEl: HTMLButtonElement;
	private readonly hitNextEl: HTMLButtonElement;
	private readonly hitCountEl: HTMLElement;
	private readonly openEl: HTMLButtonElement;
	private readonly bodyEl: HTMLElement;
	private surfaceEl: HTMLElement | null = null;
	private renderedPath: string | null = null;
	private renderedRaw: string | null = null;
	private highlightEl: HTMLElement | null = null;
	private highlightClass: string | null = null;
	private highlightTimer: number | null = null;
	private readonly clickDelegate: (event: MouseEvent) => void;
	private readonly embedClickDelegate: (event: MouseEvent) => void;
	private searchQuery: PreviewSearchQuery = "";
	private readonly matchOptions: PreviewMatchOptions = {};
	private hitEls: HTMLElement[] = [];
	private hitIndex = -1;
	private activeHitEl: HTMLElement | null = null;

	constructor(private readonly options: NotePreviewPaneOptions) {
		this.rootEl = options.containerEl.createDiv({
			cls: "ioto-note-preview",
		});
		const header = this.rootEl.createDiv({
			cls: "ioto-note-preview-header",
		});
		this.backEl = header.createEl("button", {
			cls: "clickable-icon ioto-note-preview-back",
			attr: { type: "button" },
		});
		this.backEl.addEventListener("click", () => {
			this.back();
		});
		this.updateBackButton();

		const meta = header.createDiv({ cls: "ioto-note-preview-meta" });
		this.titleEl = meta.createDiv({ cls: "ioto-note-preview-title" });
		this.pathEl = meta.createDiv({ cls: "ioto-note-preview-path" });

		this.openEl = header.createEl("button", {
			cls: "ioto-note-preview-open",
			attr: { type: "button" },
		});
		this.openEl.addEventListener("click", () => {
			const target = this.currentTarget();
			if (!target || this.openEl.disabled) return;
			this.options.openEntry(target);
		});

		this.noticeEl = this.rootEl.createDiv({
			cls: "ioto-note-preview-notice",
		});
		this.noticeEl.toggle(false);

		this.hitBarEl = this.rootEl.createDiv({
			cls: "ioto-note-preview-hits is-hidden",
		});
		this.hitPrevEl = this.hitBarEl.createEl("button", {
			cls: "clickable-icon",
			attr: { type: "button" },
		});
		setIcon(this.hitPrevEl, "chevron-up");
		this.hitPrevEl.addEventListener("click", () => this.stepHit(-1));
		this.hitNextEl = this.hitBarEl.createEl("button", {
			cls: "clickable-icon",
			attr: { type: "button" },
		});
		setIcon(this.hitNextEl, "chevron-down");
		this.hitNextEl.addEventListener("click", () => this.stepHit(1));
		this.hitCountEl = this.hitBarEl.createSpan({
			cls: "ioto-note-preview-hit-count",
		});
		const prevLabel = t("NOTE_PREVIEW_MATCH_PREV");
		this.hitPrevEl.setAttribute("aria-label", prevLabel);
		this.hitPrevEl.setAttribute("title", prevLabel);
		const nextLabel = t("NOTE_PREVIEW_MATCH_NEXT");
		this.hitNextEl.setAttribute("aria-label", nextLabel);
		this.hitNextEl.setAttribute("title", nextLabel);

		this.bodyEl = this.rootEl.createDiv({
			cls: "ioto-note-preview-body",
		});
		this.syncHitBar();

		this.clickDelegate = (event: MouseEvent) => {
			this.handleLinkClick(event);
		};
		options.containerEl.addEventListener("click", this.clickDelegate);
		this.embedClickDelegate = (event: MouseEvent) => {
			this.handleEmbedClick(event);
		};
		options.containerEl.addEventListener("click", this.embedClickDelegate, true);
	}

	open(target: PreviewTarget): void {
		if (!target.path) return;
		this.stack = [target];
		this.options.modal.modalEl.addClass("is-split");
		this.updateBackButton();
		this.render();
		this.notifyChange();
	}

	push(target: PreviewTarget): void {
		if (!target.path) return;
		const top = this.currentTarget();
		if (
			top &&
			top.path === target.path &&
			(top.line ?? null) === (target.line ?? null) &&
			(top.subpath ?? null) === (target.subpath ?? null)
		) {
			return;
		}
		this.stack = pushTarget(this.stack, target);
		this.options.modal.modalEl.addClass("is-split");
		this.updateBackButton();
		this.render();
		this.notifyChange();
	}

	back(): boolean {
		if (this.stack.length > 1) {
			this.stack = popTarget(this.stack);
			this.updateBackButton();
			this.render();
			this.notifyChange();
			return true;
		}
		if (this.stack.length === 1) {
			this.collapse();
			return true;
		}
		return false;
	}

	collapse(): boolean {
		const wasActive =
			this.stack.length > 0 ||
			this.options.modal.modalEl.classList.contains("is-split");
		this.stack = [];
		this.previewToken += 1;
		this.disposeComponent();
		this.clearHighlight();
		this.resetRenderedState();
		this.bodyEl.empty();
		this.bodyEl.scrollTop = 0;
		this.resetBodyClasses();
		this.resetSearchHits();
		this.setNotice(null);
		this.titleEl.setText("");
		this.pathEl.setText("");
		this.openEl.setText("");
		this.openEl.disabled = false;
		this.updateBackButton();
		this.options.modal.modalEl.removeClass("is-split");
		if (wasActive) this.notifyChange();
		if (wasActive) this.options.onCollapse?.();
		return wasActive;
	}

	setNotice(text: string | null): void {
		const value = (text ?? "").trim();
		this.noticeEl.setText(value);
		this.noticeEl.toggle(value.length > 0);
	}

	isActive(): boolean {
		return this.stack.length > 0;
	}

	setSearchQuery(query: PreviewSearchQuery): void {
		this.searchQuery = query;
		if (this.hasMarkdownSurface()) {
			this.refreshSearchHits({ resetIndex: true, locate: true });
		} else {
			this.resetSearchHits();
		}
	}

	stepHit(delta: -1 | 1): void {
		const next = stepPreviewHitIndex(
			this.hitIndex,
			this.hitEls.length,
			delta,
		);
		if (next < 0 || next === this.hitIndex) return;
		this.hitIndex = next;
		this.syncActiveHit();
		this.syncHitBar();
		const hit = this.hitEls[next];
		if (hit) this.scrollHitIntoView(hit);
	}

	hitState(): { index: number; total: number } {
		return { index: this.hitIndex, total: this.hitEls.length };
	}

	resolveCurrentHitLine(): number | null {
		const target = this.currentTarget();
		if (
			!target ||
			!isMarkdownPath(target.path) ||
			this.bodyEl.hasClass("is-embed-preview") ||
			this.hitIndex < 0 ||
			this.hitEls.length === 0 ||
			this.renderedPath !== target.path ||
			this.renderedRaw === null ||
			!hasPreviewSearchQuery(this.searchQuery)
		) {
			return null;
		}
		return resolvePreviewHitLine({
			raw: this.renderedRaw,
			query: this.searchQuery,
			options: this.matchOptions,
			hitIndex: this.hitIndex,
		});
	}

	prefetchMarkdown(paths: readonly string[]): void {
		const queue: Array<{ path: string; file: TFile }> = [];
		for (const path of new Set(paths)) {
			if (!path || !isMarkdownPath(path)) continue;
			if (this.bodyCache.has(path) || this.prefetchInFlight.has(path)) {
				continue;
			}
			const file = this.options.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			this.prefetchInFlight.add(path);
			queue.push({ path, file });
		}
		if (queue.length === 0) return;
		let cursor = 0;
		const worker = (): void => {
			const next = queue[cursor];
			cursor += 1;
			if (!next) return;
			void this.options.app.vault
				.cachedRead(next.file)
				.then((raw) => {
					this.bodyCache.set(next.path, raw);
				})
				.catch(() => undefined)
				.finally(() => {
					this.prefetchInFlight.delete(next.path);
					worker();
				});
		};
		const workers = Math.min(PREVIEW_PREFETCH_CONCURRENCY, queue.length);
		for (let i = 0; i < workers; i += 1) worker();
	}

	currentTarget(): PreviewTarget | null {
		return this.stack[this.stack.length - 1] ?? null;
	}

	destroy(): void {
		this.options.containerEl.removeEventListener(
			"click",
			this.clickDelegate,
		);
		this.options.containerEl.removeEventListener("click", this.embedClickDelegate, true);
		this.stack = [];
		this.previewToken += 1;
		this.disposeComponent();
		this.clearHighlight();
		this.resetRenderedState();
		this.resetSearchHits();
		this.bodyCache.clear();
		this.prefetchInFlight.clear();
		this.updateBackButton();
		this.options.modal.modalEl.removeClass("is-split");
		this.options.containerEl.empty();
	}

	private notifyChange(): void {
		this.options.onChange?.(this.currentTarget());
	}

	private disposeComponent(): void {
		if (!this.component) return;
		this.component.unload();
		this.component = null;
	}

	private resetBodyClasses(): void {
		this.bodyEl.removeClass(...BODY_STATE_CLASSES);
	}

	private resetRenderedState(): void {
		this.surfaceEl = null;
		this.renderedPath = null;
		this.renderedRaw = null;
	}

	private updateBackButton(): void {
		const label = t("NOTE_PREVIEW_BACK");
		setIcon(this.backEl, "arrow-left");
		this.backEl.setAttribute("aria-label", label);
		this.backEl.setAttribute("title", label);
	}

	private updateHeader(target: PreviewTarget): void {
		this.titleEl.setText(targetLabel(target));
		this.pathEl.setText(target.path);
		this.pathEl.toggle(target.path.length > 0);
	}

	private render(): void {
		const target = this.currentTarget();
		if (!target) return;
		const markdown = isMarkdownPath(target.path);
		if (
			markdown &&
			this.renderedPath === target.path &&
			this.surfaceEl?.isConnected
		) {
			this.updateHeader(target);
			this.applyTargetPosition(target);
			return;
		}
		const token = (this.previewToken += 1);
		this.disposeComponent();
		this.clearHighlight();
		this.resetRenderedState();
		const component = new Component();
		component.load();
		this.component = component;

		this.updateHeader(target);

		this.bodyEl.empty();
		this.bodyEl.scrollTop = 0;
		this.resetBodyClasses();
		this.resetSearchHits();

		const file = this.options.app.vault.getAbstractFileByPath(target.path);
		const drawing =
			markdown &&
			this.isExcalidrawPreviewTarget(this.options.app, target.path);
		this.openEl.setText(
			t(markdown && !drawing ? "NOTE_PREVIEW_OPEN_NOTE" : "NOTE_PREVIEW_OPEN_FILE"),
		);
		if (!(file instanceof TFile)) {
			this.openEl.disabled = true;
			this.bodyEl.createDiv({
				cls: "ioto-note-preview-empty",
				text: t("NOTE_PREVIEW_MISSING"),
			});
			return;
		}

		this.openEl.disabled = false;
		if (markdown && !drawing) {
			this.renderMarkdown(file, component, token);
			return;
		}
		this.bodyEl.addClass("is-embed-preview");
		if (drawing) this.bodyEl.addClass("is-excalidraw-preview");
		this.renderEmbed(file, component);
	}

	private renderMarkdown(
		file: TFile,
		component: Component,
		token: number,
	): void {
		const cached = this.bodyCache.get(file.path);
		if (cached !== undefined) {
			this.paintMarkdown(cached, file.path, component, token);
			return;
		}
		this.bodyEl.createDiv({
			cls: "ioto-note-preview-loading",
			text: t("NOTE_PREVIEW_LOADING"),
		});
		this.resetSearchHits();
		void this.options.app.vault
			.cachedRead(file)
			.then((raw) => {
				if (token !== this.previewToken) return;
				this.bodyCache.set(file.path, raw);
				this.paintMarkdown(raw, file.path, component, token);
			})
			.catch(() => {
				if (token !== this.previewToken) return;
				this.bodyEl.empty();
				this.bodyEl.createDiv({
					cls: "ioto-note-preview-empty",
					text: t("NOTE_PREVIEW_MISSING"),
				});
				this.resetSearchHits();
			});
	}

	private paintMarkdown(
		raw: string,
		sourcePath: string,
		component: Component,
		token: number,
	): void {
		if (token !== this.previewToken || !this.bodyEl.isConnected) return;
		this.bodyEl.empty();
		this.bodyEl.scrollTop = 0;
		this.renderedRaw = raw;
		const surface = this.bodyEl.createDiv({
			cls: "ioto-note-preview-surface ioto-note-preview-markdown markdown-rendered",
		});
		this.surfaceEl = surface;
		syncHeadingColorVars(this.bodyEl);
		void MarkdownRenderer.render(
			this.options.app,
			stripFrontmatter(raw),
			surface,
			sourcePath,
			component,
		).catch((error: unknown) => {
			console.error(
				"[IOTO Dashboard] preview markdown render failed",
				sourcePath,
				error,
			);
		});
		this.renderedPath = sourcePath;
		this.refreshSearchHits({ resetIndex: true, locate: false });
		const target = this.currentTarget();
		if (target && target.path === sourcePath) {
			this.applyTargetPosition(target);
		}
	}

	private renderEmbed(file: TFile, component: Component): void {
		const registry = (
			this.options.app as unknown as EmbedRegistryHost
		).embedRegistry;
		const creator = registry?.getEmbedCreator?.(file);
		if (typeof creator !== "function") {
			this.bodyEl.createDiv({
				cls: "ioto-note-preview-empty",
				text: t("NOTE_PREVIEW_MISSING"),
			});
			return;
		}
		const hostEl = this.bodyEl.createDiv({
			cls: "ioto-note-preview-embed",
		});
		try {
			const embed = creator(
				{
					app: this.options.app,
					containerEl: hostEl,
					linktext: file.path,
					sourcePath: file.path,
					displayMode: false,
					showInline: false,
					depth: 1,
				},
				file,
				"",
			);
			if (!embed) {
				hostEl.remove();
				this.bodyEl.createDiv({
					cls: "ioto-note-preview-empty",
					text: t("NOTE_PREVIEW_MISSING"),
				});
				return;
			}
			component.addChild(embed);
			if (typeof embed.loadFile === "function") void embed.loadFile();
			if (file.extension.toLowerCase() === "pdf") {
				this.bodyEl.addClass("is-pdf-embed");
			}
		} catch (error) {
			hostEl.remove();
			this.bodyEl.removeClass("is-pdf-embed");
			this.bodyEl.createDiv({
				cls: "ioto-note-preview-empty",
				text: t("NOTE_PREVIEW_MISSING"),
			});
			console.error("[IOTO Dashboard] preview embed failed", file.path, error);
		}
	}

	private applyTargetPosition(target: PreviewTarget): void {
		this.clearHighlight();
		const surface = this.surfaceEl;
		if (!surface) return;
		const subpath = parseSubpath(target.subpath);
		if (subpath) {
			const hit = this.findAnchor(surface, subpath);
			if (hit) this.flashHit(hit, "ioto-note-preview-anchor-hit", "start");
			return;
		}
		if (this.hitIndex >= 0) {
			const hit = this.hitEls[this.hitIndex];
			if (hit) {
				this.scrollHitIntoView(hit);
				return;
			}
		}
		if (
			target.kind === "task" &&
			target.line !== undefined &&
			this.renderedRaw !== null
		) {
			const text = taskTextFromSourceLine(this.renderedRaw, target.line);
			if (text) this.locateTaskLine(surface, text);
			return;
		}
		this.bodyEl.scrollTop = 0;
	}

	private findAnchor(
		surface: HTMLElement,
		subpath: PreviewSubpath,
	): HTMLElement | null {
		if (subpath.type === "block") {
			const wanted = subpath.value;
			for (const el of Array.from(
				surface.querySelectorAll<HTMLElement>("[id], [data-block-id]"),
			)) {
				if (
					el.id === wanted ||
					el.getAttribute("data-block-id") === wanted
				) {
					return el;
				}
			}
			return null;
		}
		const wanted = normalizeMatchText(subpath.value);
		const headings = Array.from(
			surface.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
		);
		for (const heading of headings) {
			const data = heading.getAttribute("data-heading");
			if (data !== null && normalizeMatchText(data) === wanted) {
				return heading;
			}
		}
		for (const heading of headings) {
			if (normalizeMatchText(heading.textContent ?? "") === wanted) {
				return heading;
			}
		}
		return null;
	}

	private locateTaskLine(surface: HTMLElement, text: string): void {
		const wanted = normalizeMatchText(text);
		if (!wanted) return;
		let hit: HTMLElement | null = null;
		let hitLength = Number.POSITIVE_INFINITY;
		for (const selector of ["li, p, div", "*"]) {
			for (const el of Array.from(
				surface.querySelectorAll<HTMLElement>(selector),
			)) {
				if (
					el.closest(
						".ioto-note-preview-empty, .ioto-note-preview-loading",
					)
				) {
					continue;
				}
				const normalized = normalizeMatchText(el.textContent ?? "");
				if (!normalized.includes(wanted)) continue;
				if (normalized.length < hitLength) {
					hit = el;
					hitLength = normalized.length;
				}
			}
			if (hit) break;
		}
		if (hit) this.flashHit(hit, "ioto-note-preview-line-hit", "center");
	}

	private isExcalidrawPreviewTarget(app: App, path: string): boolean {
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return false;
		const enabled = (
			app as unknown as { plugins?: { enabledPlugins?: Set<string> } }
		).plugins?.enabledPlugins?.has(EXCALIDRAW_PLUGIN_ID);
		if (!enabled) return false;
		return isExcalidrawFile({
			extension: file.extension,
			frontmatter: app.metadataCache.getFileCache(file)?.frontmatter,
		});
	}

	private flashHit(
		el: HTMLElement,
		cls: string,
		block: ScrollLogicalPosition,
	): void {
		this.clearHighlight();
		const reduce =
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const bodyRect = this.bodyEl.getBoundingClientRect();
		const hitRect = el.getBoundingClientRect();
		const next = computePreviewScrollTop(
			{
				containerTop: bodyRect.top,
				containerHeight: this.bodyEl.clientHeight,
				containerScrollTop: this.bodyEl.scrollTop,
				containerScrollHeight: this.bodyEl.scrollHeight,
				itemTop: hitRect.top,
				itemHeight: hitRect.height,
			},
			block === "center" ? "center" : "start",
		);
		if (reduce || typeof this.bodyEl.scrollTo !== "function") {
			this.bodyEl.scrollTop = next;
		} else {
			this.bodyEl.scrollTo({ top: next, behavior: "smooth" });
		}
		el.addClass(cls);
		this.highlightEl = el;
		this.highlightClass = cls;
		this.highlightTimer = window.setTimeout(() => {
			this.highlightTimer = null;
			if (this.highlightEl === el) {
				el.removeClass(cls);
				this.highlightEl = null;
				this.highlightClass = null;
			}
		}, HIGHLIGHT_DURATION_MS);
	}

	private clearHighlight(): void {
		if (this.highlightTimer !== null) {
			window.clearTimeout(this.highlightTimer);
			this.highlightTimer = null;
		}
		if (this.highlightEl) {
			if (this.highlightClass) {
				this.highlightEl.removeClass(this.highlightClass);
			}
			this.highlightEl = null;
			this.highlightClass = null;
		}
	}

	private hasMarkdownSurface(): boolean {
		const target = this.currentTarget();
		return (
			target !== null &&
			isMarkdownPath(target.path) &&
			this.surfaceEl !== null &&
			this.surfaceEl.isConnected &&
			!this.bodyEl.hasClass("is-embed-preview")
		);
	}

	private hasPreviewContent(): boolean {
		if (this.surfaceEl !== null) return true;
		return (
			this.bodyEl.querySelector(".ioto-note-preview-loading") !== null
		);
	}

	private refreshSearchHits(options: {
		resetIndex: boolean;
		locate: boolean;
	}): void {
		const surface = this.surfaceEl;
		const target = this.currentTarget();
		if (
			!surface ||
			!target ||
			!isMarkdownPath(target.path) ||
			this.bodyEl.hasClass("is-embed-preview")
		) {
			this.resetSearchHits();
			return;
		}
		applyPreviewSearchHighlight(
			surface,
			this.searchQuery,
			PREVIEW_SEARCH_HIT_CLASS,
			this.matchOptions,
		);
		this.activeHitEl?.removeClass("is-current");
		this.activeHitEl = null;
		this.hitEls = collectPreviewSearchHits(
			surface,
			PREVIEW_SEARCH_HIT_CLASS,
		);
		if (options.resetIndex) {
			this.hitIndex = this.hitEls.length > 0 ? 0 : -1;
		}
		if (this.hitIndex >= this.hitEls.length) {
			this.hitIndex = this.hitEls.length > 0 ? this.hitEls.length - 1 : -1;
		}
		this.syncActiveHit();
		this.syncHitBar();
		if (options.locate && this.hitIndex >= 0) {
			const hit = this.hitEls[this.hitIndex];
			if (hit) this.scrollHitIntoView(hit);
		}
	}

	private resetSearchHits(): void {
		this.activeHitEl?.removeClass("is-current");
		this.activeHitEl = null;
		this.hitEls = [];
		this.hitIndex = -1;
		this.syncHitBar();
	}

	private syncActiveHit(): void {
		this.activeHitEl?.removeClass("is-current");
		const next =
			this.hitIndex >= 0 ? (this.hitEls[this.hitIndex] ?? null) : null;
		next?.addClass("is-current");
		this.activeHitEl = next;
	}

	private syncHitBar(): void {
		const target = this.currentTarget();
		const visible =
			target !== null &&
			isMarkdownPath(target.path) &&
			!this.bodyEl.hasClass("is-embed-preview") &&
			hasPreviewSearchQuery(this.searchQuery) &&
			this.hasPreviewContent();
		this.hitBarEl.toggleClass("is-hidden", !visible);
		const total = this.hitEls.length;
		const position = this.hitIndex >= 0 ? this.hitIndex + 1 : 0;
		const args = [String(position), String(total)];
		this.hitCountEl.setText(t("NOTE_PREVIEW_MATCH_COUNT", args));
		this.hitCountEl.setAttribute(
			"aria-label",
			t("NOTE_PREVIEW_MATCH_COUNT_LABEL", args),
		);
		const disabled = total === 0;
		this.hitPrevEl.disabled = disabled;
		this.hitNextEl.disabled = disabled;
	}

	private scrollHitIntoView(hit: HTMLElement): void {
		const bodyRect = this.bodyEl.getBoundingClientRect();
		const hitRect = hit.getBoundingClientRect();
		const next = computePreviewScrollTop(
			{
				containerTop: bodyRect.top,
				containerHeight: this.bodyEl.clientHeight,
				containerScrollTop: this.bodyEl.scrollTop,
				containerScrollHeight: this.bodyEl.scrollHeight,
				itemTop: hitRect.top,
				itemHeight: hitRect.height,
			},
			"center",
		);
		this.bodyEl.scrollTop = next;
	}

	private handleLinkClick(event: MouseEvent): void {
		const target = event.target instanceof HTMLElement ? event.target : null;
		const internal = target?.closest<HTMLAnchorElement>("a.internal-link");
		if (internal) {
			const linktext =
				internal.getAttribute("data-href") ??
				internal.getAttribute("href") ??
				internal.textContent ??
				"";
			if (!linktext) return;
			event.preventDefault();
			event.stopPropagation();
			const sourcePath = this.currentTarget()?.path ?? "";
			const resolved = this.options.resolveLink(linktext, sourcePath);
			if (!resolved) return;
			const next: PreviewTarget = {
				path: resolved.path,
				subpath: resolved.subpath,
				label: internal.textContent?.trim() || undefined,
				kind: isMarkdownPath(resolved.path) ? "note" : "file",
			};
			if (clickActionFor(event) === "open") {
				this.options.openEntry(next);
				return;
			}
			this.push(next);
			return;
		}
		const external = target?.closest<HTMLAnchorElement>("a.external-link");
		if (external) {
			const href = external.getAttribute("href");
			if (!href) return;
			event.preventDefault();
			event.stopPropagation();
			this.options.openExternalLink(href);
		}
	}

	private handleEmbedClick(event: MouseEvent): void {
		if (!this.bodyEl.hasClass("is-embed-preview")) return;
		const target = event.target instanceof HTMLElement ? event.target : null;
		const embed = target?.closest<HTMLElement>(".file-embed");
		if (!embed || !this.bodyEl.contains(embed)) return;
		const current = this.currentTarget();
		if (!current) return;
		event.preventDefault();
		event.stopPropagation();
		this.options.openEntry(current);
	}
}
