import {
	App,
	ButtonComponent,
	Component,
	MarkdownRenderer,
	Modal,
	moment,
} from "obsidian";
import { t } from "../lang/helpers";
import { CUSTOM_DASHBOARD_VIEW_TYPE } from "../models/constants";
import {
	displayRatio,
	percentText,
} from "../dashboard/components/project-progress";
import {
	groupPendingByNote,
	markerBadgeKey,
	markerChar,
	visibleChips,
	type MarkerBadgeKey,
} from "../dashboard/components/project-tasks";
import type {
	ProjectPendingTask,
	ProjectProgressGroup,
} from "../metrics/types";
import { NotePreviewPane } from "./note-preview-pane";
import { applyModalShell, leaveModalFullscreen } from "./modal-shell";
import {
	computeListScrollTop,
	nextNavigableIndex,
	resolveListArrow,
	resolveRovingIndex,
} from "./list-keyboard-nav";
import { clickActionFor } from "./preview-target";

const MAX_MARKDOWN_ROWS = 100;

const BADGE_HINTS: Record<MarkerBadgeKey, Parameters<typeof t>[0]> = {
	PROJECT_TASKS_BADGE_IN_PROGRESS: "PROJECT_TASKS_BADGE_IN_PROGRESS_HINT",
	PROJECT_TASKS_BADGE_FORWARDED: "PROJECT_TASKS_BADGE_FORWARDED_HINT",
	PROJECT_TASKS_BADGE_OTHER: "PROJECT_TASKS_BADGE_OTHER_HINT",
};

export interface ProjectTasksModalOptions {
	group: ProjectProgressGroup;
	/** Same denominator the progress row uses; keeps both percentages identical. */
	ratioBase: string;
	projectNotePath: string;
	projectNoteExists: boolean;
	/** False for groups without a folder (unclassified), which cannot be revealed. */
	revealable: boolean;
	openTask(path: string, line: number, newTab: boolean): void;
	reveal(path: string): void;
	/** Display label for a note path; falls back to the note basename. */
	displayNameOf?: (path: string) => string;
	resolvePreviewLink(
		linktext: string,
		sourcePath: string,
	): { path: string; subpath?: string } | null;
	openExternalLink(href: string): void;
}

function isOverdue(dueDate: string | undefined): boolean {
	if (!dueDate) return false;
	const due = Date.parse(dueDate);
	if (Number.isNaN(due)) return false;
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	return due < today.getTime();
}

interface NoteGroupEntry {
	section: HTMLElement;
	link: HTMLAnchorElement;
	path: string;
	label: string;
}

export class ProjectTasksModal extends Modal {
	private readonly renderHost = new Component();
	private pane: NotePreviewPane | null = null;
	private listEl: HTMLElement | null = null;
	private noteGroupEntries: NoteGroupEntry[] = [];
	private lastPreviewPath = "";

	constructor(
		app: App,
		private readonly options: ProjectTasksModalOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { group, ratioBase } = this.options;
		const name = group.nameKey
			? t(group.nameKey as Parameters<typeof t>[0])
			: group.name;

		applyModalShell(this, {
			kind: "project-tasks",
			restore: true,
			title: t("PROJECT_TASKS_MODAL_TITLE", [name]),
		});
		this.renderHost.load();

		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ioto-project-tasks");

		const pending = group.pending ?? [];
		const pendingTotal = group.pendingTotal ?? 0;
		const counts = group.pendingCounts ?? {
			open: group.bucket.open,
			inProgress: 0,
			forwarded: 0,
			other: group.bucket.other,
		};
		const ratio = displayRatio(group.bucket, ratioBase);

		const overview = contentEl.createDiv({
			cls: "ioto-project-tasks-overview",
		});
		overview.createDiv({
			cls: "ioto-project-tasks-summary",
			text: t("PROJECT_TASKS_SUMMARY", [
				String(group.bucket.completed),
				String(group.bucket.total),
				percentText(ratio),
				String(pendingTotal),
			]),
		});

		if (group.status || group.dueDate) {
			const meta = overview.createDiv({
				cls: "ioto-project-tasks-meta",
			});
			if (group.status) {
				meta.createSpan({
					text: t("PROJECT_TASKS_STATUS", [group.status]),
				});
			}
			if (group.dueDate) {
				if (group.status) meta.appendText(" · ");
				const due = meta.createSpan({
					text: t("PROJECT_TASKS_DUE", [group.dueDate]),
				});
				if (pendingTotal > 0 && isOverdue(group.dueDate)) {
					due.addClass("is-overdue");
				}
			}
		}

		const chips = visibleChips(counts);
		if (chips.length > 0) {
			const chipRow = overview.createDiv({
				cls: "ioto-project-tasks-chips",
			});
			for (const chip of chips) {
				chipRow.createSpan({
					cls: "ioto-project-tasks-chip",
					text: t(chip.key, [String(chip.count)]),
				});
			}
		}

		const split = contentEl.createDiv({ cls: "ioto-split-body" });
		const body = split.createDiv({
			cls: "ioto-split-list ioto-modal-body ioto-project-tasks-body",
		});
		const paneHost = split.createDiv({ cls: "ioto-split-pane" });
		this.listEl = body;
		this.noteGroupEntries = [];
		this.lastPreviewPath = "";
		this.pane?.destroy();
		this.pane = new NotePreviewPane({
			app: this.app,
			modal: this,
			containerEl: paneHost,
			openEntry: (target) => {
				this.close();
				this.options.openTask(target.path, 0, false);
			},
			resolveLink: (linktext, sourcePath) =>
				this.options.resolvePreviewLink(linktext, sourcePath),
			openExternalLink: (href) =>
				this.options.openExternalLink(href),
			onChange: (target) => {
				if (target?.path) this.lastPreviewPath = target.path;
				this.syncActiveGroups();
			},
			onCollapse: () => this.handlePreviewCollapse(),
		});
		if (pendingTotal === 0) {
			this.renderEmpty(body, group.bucket.total, ratio);
		} else {
			this.renderGroups(body, pending, pending.length <= MAX_MARKDOWN_ROWS);
		}
		this.pane?.prefetchMarkdown(
			this.noteGroupEntries.map((entry) => entry.path),
		);

		const footer = contentEl.createDiv({ cls: "ioto-modal-footer" });
		const scope = footer.createDiv({ cls: "ioto-project-tasks-scope" });
		scope.createDiv({ text: t("PROJECT_TASKS_SCOPE_HINT") });
		scope.createDiv({
			cls: "ioto-list-action-hint",
			text: t("NOTE_PREVIEW_HINT_NOTE_LINK"),
		});
		if (pendingTotal > pending.length) {
			scope.createDiv({
				text: t("PROJECT_TASKS_TRUNCATED", [
					String(pending.length),
					String(pendingTotal),
				]),
			});
		}
		if (group.bucket.cancelled > 0) {
			scope.createDiv({
				text: t("PROJECT_TASKS_CANCELLED_NOTE", [
					String(group.bucket.cancelled),
				]),
			});
		}

		const actions = footer.createDiv({
			cls: "ioto-modal-footer__actions",
		});
		const openNote = new ButtonComponent(actions)
			.setButtonText(t("PROJECT_TASKS_OPEN_NOTE"))
			.onClick(() => {
				this.close();
				this.options.openTask(this.options.projectNotePath, 0, false);
			});
		openNote.setDisabled(!this.options.projectNoteExists);
		const reveal = new ButtonComponent(actions)
			.setButtonText(t("PROJECT_TASKS_REVEAL"))
			.onClick(() => {
				this.close();
				this.options.reveal(group.folder);
			});
		reveal.setDisabled(!this.options.revealable);
	}

	onClose(): void {
		this.pane?.destroy();
		this.pane = null;
		this.listEl = null;
		this.noteGroupEntries = [];
		this.lastPreviewPath = "";
		this.contentEl.empty();
		this.renderHost.unload();
	}

	onEscapeKey(event: KeyboardEvent): void {
		if (this.pane?.back()) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (leaveModalFullscreen(this)) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (typeof super.onEscapeKey === "function") {
			super.onEscapeKey(event);
			return;
		}
		this.close();
	}

	private syncActiveGroups(): void {
		const currentPath = this.pane?.currentTarget()?.path ?? "";
		let activeEntry: NoteGroupEntry | null = null;
		for (const entry of this.noteGroupEntries) {
			const active =
				currentPath.length > 0 && entry.path === currentPath;
			entry.section.toggleClass("is-active", active);
			if (active) {
				entry.link.setAttr("aria-current", "true");
				if (!activeEntry) activeEntry = entry;
			} else {
				entry.link.removeAttribute("aria-current");
			}
		}
		this.applyRovingEntry(activeEntry);
	}

	private applyRovingEntry(activeEntry: NoteGroupEntry | null): void {
		const entries = this.noteGroupEntries;
		if (entries.length === 0) return;
		const activeIndex = activeEntry ? entries.indexOf(activeEntry) : -1;
		const rovingIndex = resolveRovingIndex(activeIndex, entries.length);
		entries.forEach((entry, index) => {
			entry.link.tabIndex = index === rovingIndex ? 0 : -1;
		});
	}

	private stepGroupByArrow(
		triggerPath: string,
		arrow: { delta: -1 | 1; jump: boolean },
	): void {
		const entries = this.noteGroupEntries;
		const count = entries.length;
		if (count === 0) return;
		const currentPath = this.pane?.currentTarget()?.path ?? "";
		const activeIndex =
			currentPath.length > 0
				? entries.findIndex((entry) => entry.path === currentPath)
				: -1;
		let nextIndex: number | null;
		if (activeIndex >= 0) {
			nextIndex = nextNavigableIndex(
				activeIndex,
				count,
				arrow.delta,
				arrow.jump,
			);
		} else if (arrow.jump) {
			nextIndex = nextNavigableIndex(-1, count, arrow.delta, true);
		} else {
			const triggerIndex = entries.findIndex(
				(entry) => entry.path === triggerPath,
			);
			nextIndex = triggerIndex >= 0 ? triggerIndex : null;
		}
		if (nextIndex === null) return;
		const entry = entries[nextIndex];
		if (entry) this.selectGroup(entry);
	}

	private selectGroup(entry: NoteGroupEntry): void {
		this.pane?.open({
			path: entry.path,
			label: entry.label,
			kind: "note",
		});
		this.applyRovingEntry(entry);
		entry.link.focus({ preventScroll: true });
		this.scrollListToSection(entry.section);
	}

	private scrollListToSection(section: HTMLElement): void {
		const list = this.listEl;
		if (!list) return;
		const containerRect = list.getBoundingClientRect();
		const sectionRect = section.getBoundingClientRect();
		list.scrollTop = computeListScrollTop(
			containerRect.top,
			containerRect.bottom,
			list.scrollTop,
			sectionRect.top,
			sectionRect.bottom,
		);
	}

	private handlePreviewCollapse(): void {
		const path = this.lastPreviewPath;
		const entry =
			(path
				? this.noteGroupEntries.find((candidate) => candidate.path === path)
				: undefined) ?? null;
		if (entry) {
			this.applyRovingEntry(entry);
			entry.link.focus({ preventScroll: true });
			this.scrollListToSection(entry.section);
			return;
		}
		const first = this.noteGroupEntries[0];
		if (first) {
			this.applyRovingEntry(first);
			first.link.focus({ preventScroll: true });
			this.scrollListToSection(first.section);
			return;
		}
		const fallback = this.contentEl.querySelector<HTMLButtonElement>(
			".ioto-modal-footer__actions button",
		);
		if (fallback && !fallback.disabled) {
			fallback.focus({ preventScroll: true });
		}
	}

	private renderEmpty(
		host: HTMLElement,
		total: number,
		ratio: number | null,
	): void {
		const empty = host.createDiv({ cls: "ioto-project-tasks-empty" });
		if (total > 0) {
			empty.createDiv({
				cls: "ioto-project-tasks-empty-ratio",
				text: percentText(ratio),
			});
		}
		empty.createDiv({
			text: t(
				total > 0 ? "PROJECT_TASKS_ALL_DONE" : "PROJECT_TASKS_EMPTY",
			),
		});
	}

	private renderGroups(
		host: HTMLElement,
		pending: ProjectPendingTask[],
		useMarkdown: boolean,
	): void {
		for (const note of groupPendingByNote(pending)) {
			const section = host.createDiv({
				cls: "ioto-project-tasks-note-group",
			});
			if (this.pane?.currentTarget()?.path === note.path) {
				section.addClass("is-active");
			}
			const header = section.createDiv({ cls: "ioto-project-tasks-note" });
			const label =
				this.options.displayNameOf?.(note.path) ?? note.basename;
			const link = header.createEl("a", {
				cls: "internal-link ioto-project-tasks-note-link",
				text: label,
				href: note.path,
				title: note.path,
				attr: { tabindex: "-1" },
			});
			this.noteGroupEntries.push({
				section,
				link,
				path: note.path,
				label,
			});
			link.addEventListener("keydown", (event) => {
				if (event.isComposing) return;
				const arrow = resolveListArrow(event);
				if (!arrow) return;
				event.preventDefault();
				event.stopPropagation();
				this.stepGroupByArrow(note.path, arrow);
			});
			link.addEventListener("click", (event) => {
				event.preventDefault();
				event.stopPropagation();
				if (clickActionFor(event) === "open") {
					this.close();
					this.options.openTask(note.path, 0, true);
					return;
				}
				this.pane?.open({ path: note.path, label, kind: "note" });
			});
			link.addEventListener("mouseover", (event) => {
				this.app.workspace.trigger("hover-link", {
					event,
					source: CUSTOM_DASHBOARD_VIEW_TYPE,
					hoverParent: this, // Modal 实例，生命周期到 onClose
					targetEl: link,
					linktext: note.path,
					sourcePath: note.path,
				});
			});
			header
				.createSpan({
					cls: "ioto-project-tasks-note-meta",
					text: moment(note.noteMtime).fromNow(),
				})
				.setAttr(
					"title",
					moment(note.noteMtime).format("YYYY-MM-DD HH:mm"),
				);
			for (const item of note.items) {
				this.renderItem(section, item, useMarkdown);
			}
		}
	}

	private renderItem(
		host: HTMLElement,
		item: ProjectPendingTask,
		useMarkdown: boolean,
	): void {
		const label = item.text.trim() ? item.text : t("PROJECT_TASKS_UNTITLED");
		const badgeKey = markerBadgeKey(item.marker);
		const row = host.createDiv({
			cls: "task-list-item ioto-project-tasks-item",
		});
		row.setAttr("data-task", markerChar(item.marker));
		row.setAttr("role", "button");
		row.setAttr("tabindex", "0");
		row.setAttr(
			"aria-label",
			badgeKey ? `${t(badgeKey)}: ${label}` : label,
		);

		const checkbox = row.createEl("input", {
			cls: "task-list-item-checkbox",
			type: "checkbox",
		});
		checkbox.disabled = true;

		const textEl = row.createDiv({ cls: "ioto-project-tasks-text" });
		if (useMarkdown && item.text.trim()) {
			void MarkdownRenderer.render(
				this.app,
				item.text,
				textEl,
				item.path,
				this.renderHost,
			);
		} else {
			textEl.setText(label);
		}

		if (badgeKey) {
			row.createSpan({
				cls: "ioto-project-tasks-badge",
				text: t(badgeKey),
			}).setAttr("title", t(BADGE_HINTS[badgeKey]));
		}

		const open = (newTab: boolean): void => {
			this.close();
			this.options.openTask(item.path, item.line, newTab);
		};
		const onLink = (target: EventTarget | null): boolean =>
			target instanceof HTMLElement &&
			target.closest("a.internal-link") !== null;
		row.onClickEvent((event: MouseEvent) => {
			if (onLink(event.target)) return;
			open(event.metaKey || event.ctrlKey);
		});
		row.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.isComposing) return;
			if (onLink(event.target)) return;
			const arrow = resolveListArrow(event);
			if (arrow) {
				event.preventDefault();
				event.stopPropagation();
				this.stepGroupByArrow(item.path, arrow);
				return;
			}
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				open(false);
			}
		});
	}
}
