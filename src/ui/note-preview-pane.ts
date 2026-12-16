import {
	App,
	Component,
	MarkdownRenderer,
	Modal,
	TFile,
	setIcon,
} from "obsidian";
import { t } from "../lang/helpers";
import {
	isMarkdownPath,
	popTarget,
	pushTarget,
	stripFrontmatter,
	type PreviewTarget,
} from "./preview-target";

export interface NotePreviewPaneOptions {
	app: App;
	modal: Modal;
	containerEl: HTMLElement;
	openEntry(target: PreviewTarget): void;
	resolveLink(linktext: string, sourcePath: string): { path: string } | null;
	openExternalLink(href: string): void;
	onChange?: (target: PreviewTarget | null) => void;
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
	"ioto-note-preview-markdown",
	"markdown-rendered",
	"is-embed-preview",
	"is-pdf-embed",
];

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
	private readonly rootEl: HTMLElement;
	private readonly titleEl: HTMLElement;
	private readonly pathEl: HTMLElement;
	private readonly openEl: HTMLButtonElement;
	private readonly bodyEl: HTMLElement;
	private readonly clickDelegate: (event: MouseEvent) => void;

	constructor(private readonly options: NotePreviewPaneOptions) {
		this.rootEl = options.containerEl.createDiv({
			cls: "ioto-note-preview",
		});
		const header = this.rootEl.createDiv({
			cls: "ioto-note-preview-header",
		});
		const back = header.createEl("button", {
			cls: "clickable-icon ioto-note-preview-back",
			attr: {
				type: "button",
				"aria-label": t("NOTE_PREVIEW_BACK"),
				title: t("NOTE_PREVIEW_BACK"),
			},
		});
		setIcon(back, "arrow-left");
		back.addEventListener("click", () => {
			this.back();
		});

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

		this.bodyEl = this.rootEl.createDiv({
			cls: "ioto-note-preview-body",
		});

		this.clickDelegate = (event: MouseEvent) => {
			this.handleLinkClick(event);
		};
		options.containerEl.addEventListener("click", this.clickDelegate);
	}

	open(target: PreviewTarget): void {
		if (!target.path) return;
		this.stack = [target];
		this.options.modal.modalEl.addClass("is-split");
		this.render();
		this.notifyChange();
	}

	push(target: PreviewTarget): void {
		if (!target.path) return;
		const top = this.currentTarget();
		if (
			top &&
			top.path === target.path &&
			(top.line ?? null) === (target.line ?? null)
		) {
			return;
		}
		this.stack = pushTarget(this.stack, target);
		this.options.modal.modalEl.addClass("is-split");
		this.render();
		this.notifyChange();
	}

	back(): boolean {
		if (this.stack.length > 1) {
			this.stack = popTarget(this.stack);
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
		this.bodyEl.empty();
		this.resetBodyClasses();
		this.titleEl.setText("");
		this.pathEl.setText("");
		this.openEl.setText("");
		this.openEl.disabled = false;
		this.options.modal.modalEl.removeClass("is-split");
		if (wasActive) this.notifyChange();
		return wasActive;
	}

	isActive(): boolean {
		return this.stack.length > 0;
	}

	currentTarget(): PreviewTarget | null {
		return this.stack[this.stack.length - 1] ?? null;
	}

	destroy(): void {
		this.options.containerEl.removeEventListener(
			"click",
			this.clickDelegate,
		);
		this.stack = [];
		this.previewToken += 1;
		this.disposeComponent();
		this.bodyCache.clear();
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

	private render(): void {
		const target = this.currentTarget();
		if (!target) return;
		const token = (this.previewToken += 1);
		this.disposeComponent();
		const component = new Component();
		component.load();
		this.component = component;

		this.titleEl.setText(targetLabel(target));
		this.pathEl.setText(target.path);
		this.pathEl.toggle(target.path.length > 0);

		this.bodyEl.empty();
		this.bodyEl.scrollTop = 0;
		this.resetBodyClasses();

		const file = this.options.app.vault.getAbstractFileByPath(target.path);
		const markdown = isMarkdownPath(target.path);
		this.openEl.setText(
			t(markdown ? "NOTE_PREVIEW_OPEN_NOTE" : "NOTE_PREVIEW_OPEN_FILE"),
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
		if (markdown) {
			this.bodyEl.addClass(
				"ioto-note-preview-markdown",
				"markdown-rendered",
			);
			this.renderMarkdown(file, component, token);
			return;
		}
		this.bodyEl.addClass("is-embed-preview");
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
		void MarkdownRenderer.render(
			this.options.app,
			stripFrontmatter(raw),
			this.bodyEl,
			sourcePath,
			component,
		);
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
			this.push({
				path: resolved.path,
				label: internal.textContent?.trim() || undefined,
				kind: isMarkdownPath(resolved.path) ? "note" : "file",
			});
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
}
