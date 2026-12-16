import { App, Modal, setIcon, TFile } from "obsidian";
import { t } from "../lang/helpers";
import type { ChartBucketPayload } from "../dashboard/registry";
import type { TimelineSourceRef } from "../dashboard/dataset/timeline";
import {
	basename,
	bucketTaskChar,
	isCancelledTask,
	isDoneTask,
	isOpenTask,
	matchBucketRef,
	normalizeQuery,
	splitHighlight,
} from "./chart-bucket-search";
import { NotePreviewPane } from "./note-preview-pane";
import { applyModalShell, leaveModalFullscreen } from "./modal-shell";
import {
	computeListScrollTop,
	nextNavigableIndex,
	resolveListArrow,
	resolveRovingIndex,
} from "./list-keyboard-nav";
import {
	bucketOpenArgs,
	bucketRefToTarget,
	clickActionFor,
	isMarkdownPath,
	samePreviewTarget,
	type PreviewTarget,
} from "./preview-target";

export interface ChartBucketModalOptions {
	payload: ChartBucketPayload;
	openTask(path: string, line: number | undefined, newTab: boolean): void;
	reveal(path: string): void;
	resolvePreviewLink(
		linktext: string,
		sourcePath: string,
	): { path: string; subpath?: string } | null;
	openExternalLink(href: string): void;
}

type TaskFilter = "all" | "done" | "open";

const NON_TASK_ICONS: Record<Exclude<TimelineSourceRef["kind"], "task">, string> =
	{
		note: "file-text",
		file: "file",
	};

const BODY_READ_CONCURRENCY = 8;
const BODY_REFRESH_DELAY_MS = 30;

function statusLabelKey(
	marker: string | undefined,
): Parameters<typeof t>[0] | null {
	switch (marker) {
		case "in-progress":
			return "PROJECT_TASKS_BADGE_IN_PROGRESS";
		case "forwarded":
			return "PROJECT_TASKS_BADGE_FORWARDED";
		case "other":
			return "PROJECT_TASKS_BADGE_OTHER";
		default:
			return null;
	}
}

export class ChartBucketModal extends Modal {
	private filter: TaskFilter = "all";
	private query = "";
	private listEl: HTMLElement | null = null;
	private searchInput: HTMLInputElement | null = null;
	private clearButton: HTMLButtonElement | null = null;
	private countEl: HTMLElement | null = null;
	private filterButtons: Array<{
		value: TaskFilter;
		button: HTMLButtonElement;
	}> = [];
	private pane: NotePreviewPane | null = null;
	private readonly rowTargets = new Map<HTMLElement, PreviewTarget>();
	private navigableRows: HTMLElement[] = [];
	private lastPreviewTarget: PreviewTarget | null = null;
	private lastFocusedRow: HTMLElement | null = null;
	private matchedRefs: TimelineSourceRef[] = [];
	private readonly bodies = new Map<string, string>();
	private readonly bodyLoading = new Set<string>();
	private bodyToken = 0;
	private bodyRefreshTimer: number | null = null;

	constructor(
		app: App,
		private readonly options: ChartBucketModalOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { payload } = this.options;
		const total = payload.relatedTotal || payload.refs.length;
		const bucketSuffix =
			payload.bucket === "week"
				? ` · ${t("TIMELINE_BUCKET_WEEK")}`
				: payload.bucket === "month"
					? ` · ${t("TIMELINE_BUCKET_MONTH")}`
					: "";
		applyModalShell(this, {
			kind: "chart-bucket",
			restore: true,
			title: t("CHART_BUCKET_MODAL_TITLE", [
				`${payload.bucketKey}${bucketSuffix}`,
				String(total),
			]),
		});
		this.contentEl.addEventListener("keydown", (event) => {
			if (!(event.metaKey || event.ctrlKey)) return;
			if (event.key.toLowerCase() !== "f") return;
			if (!this.searchInput) return;
			event.preventDefault();
			this.searchInput.focus();
			this.searchInput.select();
		});
		this.render();
		this.searchInput?.focus();
	}
	onClose(): void {
		this.destroyPane();
		this.resetBodyState();
		this.rowTargets.clear();
		this.navigableRows = [];
		this.lastPreviewTarget = null;
		this.lastFocusedRow = null;
		this.contentEl.empty();
	}

	onEscapeKey(event: KeyboardEvent): void {
		if (this.query.trim().length > 0) {
			event.preventDefault();
			event.stopPropagation();
			this.applyQuery("");
			this.searchInput?.focus();
			return;
		}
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

	private destroyPane(): void {
		this.pane?.destroy();
		this.pane = null;
	}

	private resetBodyState(): void {
		this.bodyToken += 1;
		this.bodies.clear();
		this.bodyLoading.clear();
		if (this.bodyRefreshTimer !== null) {
			window.clearTimeout(this.bodyRefreshTimer);
			this.bodyRefreshTimer = null;
		}
	}

	private ensureBodiesLoaded(): void {
		const queue: string[] = [];
		for (const ref of this.options.payload.refs) {
			const path = ref.path;
			if (!path || !isMarkdownPath(path)) continue;
			if (this.bodies.has(path) || this.bodyLoading.has(path)) continue;
			this.bodyLoading.add(path);
			queue.push(path);
		}
		if (queue.length === 0) return;
		const token = this.bodyToken;
		const settle = (path: string, raw: string): void => {
			if (token !== this.bodyToken) return;
			this.bodies.set(path, raw);
			this.bodyLoading.delete(path);
			this.scheduleBodyRefresh();
		};
		let cursor = 0;
		const worker = (): void => {
			const next = queue[cursor];
			cursor += 1;
			if (next === undefined) return;
			const file = this.app.vault.getAbstractFileByPath(next);
			if (!(file instanceof TFile)) {
				settle(next, "");
				worker();
				return;
			}
			void this.app.vault
				.cachedRead(file)
				.then((raw) => {
					settle(next, raw);
				})
				.catch(() => {
					settle(next, "");
				})
				.finally(() => {
					worker();
				});
		};
		const workers = Math.min(BODY_READ_CONCURRENCY, queue.length);
		for (let index = 0; index < workers; index += 1) worker();
	}

	private scheduleBodyRefresh(): void {
		if (!this.listEl) return;
		if (!normalizeQuery(this.query)) return;
		if (this.bodyRefreshTimer !== null) return;
		this.bodyRefreshTimer = window.setTimeout(() => {
			this.bodyRefreshTimer = null;
			if (!this.listEl) return;
			this.renderList();
		}, BODY_REFRESH_DELAY_MS);
	}

	private hasPendingBaseBody(base: readonly TimelineSourceRef[]): boolean {
		return base.some(
			(ref) =>
				ref.path.length > 0 &&
				isMarkdownPath(ref.path) &&
				this.bodyLoading.has(ref.path),
		);
	}

	private syncActiveRows(): void {
		const current = this.pane?.currentTarget() ?? null;
		let activeRow: HTMLElement | null = null;
		for (const [row, target] of this.rowTargets) {
			const active = samePreviewTarget(current, target);
			row.toggleClass("is-active", active);
			if (active) {
				row.setAttr("aria-current", "true");
				if (!activeRow) activeRow = row;
			} else {
				row.removeAttribute("aria-current");
			}
		}
		this.applyRovingTabindex(activeRow);
	}

	private applyRovingTabindex(activeRow?: HTMLElement | null): void {
		const rows = this.navigableRows;
		if (rows.length === 0) return;
		let target: HTMLElement | null = null;
		if (activeRow && rows.includes(activeRow)) target = activeRow;
		if (
			!target &&
			this.lastFocusedRow &&
			this.lastFocusedRow.isConnected &&
			rows.includes(this.lastFocusedRow)
		) {
			target = this.lastFocusedRow;
		}
		const targetIndex = target ? rows.indexOf(target) : -1;
		const rovingIndex = resolveRovingIndex(targetIndex, rows.length);
		rows.forEach((row, index) => {
			row.tabIndex = index === rovingIndex ? 0 : -1;
		});
	}

	private stepByArrow(
		triggerRow: HTMLElement,
		arrow: { delta: -1 | 1; jump: boolean },
	): void {
		const rows = this.navigableRows;
		const count = rows.length;
		if (count === 0) return;
		const current = this.pane?.currentTarget() ?? null;
		let activeIndex = -1;
		for (let index = 0; index < count; index += 1) {
			const row = rows[index];
			if (!row) continue;
			if (samePreviewTarget(current, this.rowTargets.get(row))) {
				activeIndex = index;
				break;
			}
		}
		const triggerIndex = rows.indexOf(triggerRow);
		if (
			triggerIndex >= 0 &&
			samePreviewTarget(current, this.rowTargets.get(triggerRow))
		) {
			activeIndex = triggerIndex;
		}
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
			nextIndex = triggerIndex >= 0 ? triggerIndex : null;
		}
		if (nextIndex === null) return;
		this.selectRow(nextIndex);
	}

	private selectRow(index: number): void {
		const row = this.navigableRows[index];
		const target = row ? this.rowTargets.get(row) : undefined;
		if (!row || !target?.path) return;
		this.lastFocusedRow = row;
		this.pane?.open(target);
		this.applyRovingTabindex();
		row.focus({ preventScroll: true });
		this.scrollListToRow(row);
	}

	private scrollListToRow(row: HTMLElement): void {
		const list = this.listEl;
		if (!list) return;
		const containerRect = list.getBoundingClientRect();
		const rowRect = row.getBoundingClientRect();
		list.scrollTop = computeListScrollTop(
			containerRect.top,
			containerRect.bottom,
			list.scrollTop,
			rowRect.top,
			rowRect.bottom,
		);
	}

	private focusNavigableFromSearch(): void {
		const current = this.pane?.currentTarget() ?? null;
		const currentRow =
			this.navigableRows.find((row) =>
				samePreviewTarget(current, this.rowTargets.get(row)),
			) ?? null;
		const row = currentRow ?? this.navigableRows[0] ?? null;
		if (!row) return;
		this.applyRovingTabindex(row);
		row.focus({ preventScroll: true });
		this.scrollListToRow(row);
	}

	private handlePreviewCollapse(): void {
		const target = this.lastPreviewTarget;
		const row =
			(target
				? this.navigableRows.find((candidate) =>
						samePreviewTarget(target, this.rowTargets.get(candidate)),
					)
				: null) ?? null;
		if (row) {
			this.applyRovingTabindex(row);
			row.focus({ preventScroll: true });
			this.scrollListToRow(row);
			return;
		}
		if (this.searchInput?.isConnected) {
			this.searchInput.focus();
			return;
		}
		const first = this.navigableRows[0];
		if (first) {
			this.applyRovingTabindex(first);
			first.focus({ preventScroll: true });
			this.scrollListToRow(first);
		}
	}

	private syncFilteredNotice(): void {
		const pane = this.pane;
		if (!pane) return;
		const current = pane.currentTarget();
		if (!current) {
			pane.setNotice(null);
			return;
		}
		const present = this.matchedRefs.some((ref) =>
			samePreviewTarget(current, bucketRefToTarget(ref)),
		);
		const pendingBody =
			normalizeQuery(this.query).length > 0 &&
			isMarkdownPath(current.path) &&
			this.bodyLoading.has(current.path);
		pane.setNotice(
			present || pendingBody ? null : t("NOTE_PREVIEW_FILTERED_OUT"),
		);
	}

	private filterByMarker(): TimelineSourceRef[] {
		const refs = this.options.payload.refs;
		if (this.options.payload.object !== "task" || this.filter === "all") {
			return refs;
		}
		return refs.filter((ref) =>
			this.filter === "done"
				? isDoneTask(ref.marker)
				: isOpenTask(ref.marker),
		);
	}

	private render(): void {
		const content = this.contentEl;
		this.destroyPane();
		this.resetBodyState();
		this.rowTargets.clear();
		this.navigableRows = [];
		this.lastPreviewTarget = null;
		this.lastFocusedRow = null;
		content.empty();
		this.listEl = null;
		this.searchInput = null;
		this.clearButton = null;
		this.countEl = null;
		this.filterButtons = [];
		this.matchedRefs = [];
		const { payload } = this.options;

		const split = content.createDiv({ cls: "ioto-split-body" });
		const listCol = split.createDiv({
			cls: "ioto-split-list ioto-chart-bucket",
		});
		const paneHost = split.createDiv({ cls: "ioto-split-pane" });
		this.pane = new NotePreviewPane({
			app: this.app,
			modal: this,
			containerEl: paneHost,
			openEntry: (target) => {
				const current = this.pane?.currentTarget();
				const hitLine =
					current && current.path === target.path
						? (this.pane?.resolveCurrentHitLine() ?? null)
						: null;
				this.close();
				const isTask = target.kind === "task";
				this.options.openTask(
					target.path,
					hitLine ?? (isTask ? target.line : undefined),
					!isTask,
				);
			},
			resolveLink: (linktext, sourcePath) =>
				this.options.resolvePreviewLink(linktext, sourcePath),
			openExternalLink: (href) =>
				this.options.openExternalLink(href),
			onChange: (target) => {
				if (target) this.lastPreviewTarget = target;
				this.syncActiveRows();
				this.syncFilteredNotice();
			},
			onCollapse: () => this.handlePreviewCollapse(),
		});
		this.pane.setSearchQuery(this.query);

		const chips = listCol.createDiv({ cls: "ioto-chart-bucket-chips" });
		for (const entry of payload.series) {
			const chip = chips.createDiv({ cls: "ioto-chart-bucket-chip" });
			chip.createSpan({ text: t(entry.label as Parameters<typeof t>[0]) });
			chip.createSpan({
				cls: "ioto-chart-bucket-chip-value",
				text: String(entry.value),
			});
		}
		if (payload.cumulative) {
			chips.createDiv({
				cls: "ioto-chart-bucket-chip",
				text: t("CHART_LEGEND_CUMULATIVE"),
			});
		}

		if (payload.cumulative) {
			listCol.createDiv({
				cls: "ioto-chart-bucket-hint",
				text: t("CHART_BUCKET_CUMULATIVE_HINT"),
			});
		}
		if (payload.source === "project") {
			listCol.createDiv({
				cls: "ioto-chart-bucket-hint",
				text: t("CHART_BUCKET_PROJECT_HINT"),
			});
		} else if (payload.object === "task") {
			listCol.createDiv({
				cls: "ioto-chart-bucket-hint",
				text: t("CHART_BUCKET_SOURCE_HINT"),
			});
		}

		if (payload.refs.length > 0) this.renderSearch(listCol);

		if (payload.object === "task") {
			const hasCancelled = payload.refs.some((ref) =>
				isCancelledTask(ref.marker),
			);
			this.renderFilters(listCol, hasCancelled);
			if (hasCancelled) {
				listCol.createDiv({
					cls: "ioto-chart-bucket-hint ioto-chart-bucket-cancelled-hint",
					text: t("CHART_BUCKET_CANCELLED_HINT"),
				});
			}
		}

		this.listEl = listCol.createDiv({ cls: "ioto-chart-bucket-list" });
		this.renderList();

		if (payload.relatedTotal > payload.refs.length) {
			listCol.createDiv({
				cls: "ioto-chart-bucket-truncated",
				text: t("CHART_BUCKET_TRUNCATED", [
					String(payload.refs.length),
					String(payload.relatedTotal),
				]),
			});
		}
		content.createDiv({ cls: "ioto-split-hint" }).createSpan({
			cls: "ioto-list-action-hint",
			text: t("NOTE_PREVIEW_HINT_PREVIEW_OPEN"),
		});
	}

	private renderSearch(host: HTMLElement): void {
		const row = host.createDiv({ cls: "ioto-chart-bucket-search" });
		const input = row.createEl("input", {
			cls: "ioto-chart-bucket-search-input",
			attr: {
				type: "search",
				placeholder: t("CHART_BUCKET_SEARCH_PLACEHOLDER"),
				"aria-label": t("CHART_BUCKET_SEARCH_PLACEHOLDER"),
			},
		});
		input.value = this.query;
		input.addEventListener("input", (event) => {
			if ((event as InputEvent).isComposing) return;
			this.applyQuery(input.value);
		});
		input.addEventListener("compositionend", () => {
			this.applyQuery(input.value);
		});
		input.addEventListener("keydown", (event) => {
			if (event.isComposing) return;
			if (event.key === "Enter") {
				if (!this.pane?.isActive()) return;
				event.preventDefault();
				event.stopPropagation();
				this.pane.stepHit(event.shiftKey ? -1 : 1);
				return;
			}
			if (
				event.key === "ArrowDown" &&
				!event.shiftKey &&
				!event.altKey
			) {
				event.preventDefault();
				event.stopPropagation();
				this.focusNavigableFromSearch();
				return;
			}
			if (event.key !== "Escape") return;
			if (!input.value.trim()) return;
			event.preventDefault();
			event.stopPropagation();
			this.applyQuery("");
		});

		const clear = row.createEl("button", {
			cls: "clickable-icon ioto-chart-bucket-search-clear",
			attr: {
				type: "button",
				"aria-label": t("CHART_BUCKET_SEARCH_CLEAR"),
				title: t("CHART_BUCKET_SEARCH_CLEAR"),
			},
		});
		setIcon(clear, "x");
		clear.addEventListener("click", () => {
			this.applyQuery("");
			input.focus();
		});

		const count = row.createSpan({ cls: "ioto-chart-bucket-search-count" });
		this.searchInput = input;
		this.clearButton = clear;
		this.countEl = count;
		this.updateSearchChrome();
	}

	private applyQuery(raw: string): void {
		this.query = raw;
		if (this.searchInput && this.searchInput.value !== raw) {
			this.searchInput.value = raw;
		}
		this.updateSearchChrome();
		this.pane?.setSearchQuery(this.query);
		this.renderList();
	}

	private updateSearchChrome(): void {
		const active = normalizeQuery(this.query).length > 0;
		if (this.clearButton) {
			this.clearButton.style.display = active ? "" : "none";
		}
		if (this.countEl) {
			this.countEl.style.display = active ? "" : "none";
		}
	}

	private renderList(): void {
		const host = this.listEl;
		if (!host) return;
		this.rowTargets.clear();
		this.navigableRows = [];
		host.empty();
		const base = this.filterByMarker();
		const query = normalizeQuery(this.query);
		if (query) this.ensureBodiesLoaded();
		const matched = query
			? base.filter((ref) =>
					matchBucketRef(ref, query, this.bodies.get(ref.path)),
				)
			: base;
		this.matchedRefs = matched;
		this.syncFilteredNotice();

		if (base.length === 0) {
			host.createDiv({
				cls: "ioto-chart-bucket-empty",
				text: t("CHART_BUCKET_EMPTY"),
			});
		} else if (matched.length === 0) {
			const loading =
				query.length > 0 && this.hasPendingBaseBody(base);
			host.createDiv({
				cls: "ioto-chart-bucket-empty",
				text: loading
					? t("CHART_BUCKET_SEARCH_LOADING")
					: t("CHART_BUCKET_NO_MATCH", [this.query.trim()]),
			});
		} else if (this.options.payload.bucket === "month") {
			this.renderGrouped(host, matched);
		} else {
			for (const ref of matched) this.renderRow(host, ref);
		}

		host.scrollTop = 0;
		this.syncActiveRows();
		this.pane?.prefetchMarkdown(
			matched
				.map((ref) => ref.path)
				.filter((path): path is string => Boolean(path)),
		);
		if (this.countEl && query) {
			this.countEl.setText(
				t("CHART_BUCKET_COUNT", [
					String(matched.length),
					String(base.length),
				]),
			);
		}
	}

	private renderFilters(host: HTMLElement, hasCancelled: boolean): void {
		const filters = host.createDiv({ cls: "ioto-chart-bucket-filters" });
		const entries: Array<{ value: TaskFilter; label: string }> = [
			{ value: "all", label: t("CHART_BUCKET_FILTER_ALL") },
			{ value: "done", label: t("DATASET_COL_COMPLETED") },
			{ value: "open", label: t("DATASET_COL_OPEN") },
		];
		const cancelledHint =
			hasCancelled ? t("CHART_BUCKET_CANCELLED_HINT") : "";
		for (const entry of entries) {
			const button = filters.createEl("button", {
				text: entry.label,
				attr: {
					type: "button",
					"aria-pressed":
						entry.value === this.filter ? "true" : "false",
				},
			});
			if (entry.value === "open" && cancelledHint) {
				button.setAttr("title", cancelledHint);
				button.setAttr("aria-label", `${entry.label}: ${cancelledHint}`);
			}
			button.toggleClass("is-active", entry.value === this.filter);
			button.addEventListener("click", () => {
				this.filter = entry.value;
				for (const item of this.filterButtons) {
					const active = item.value === this.filter;
					item.button.toggleClass("is-active", active);
					item.button.setAttr("aria-pressed", active ? "true" : "false");
				}
				this.renderList();
			});
			this.filterButtons.push({ value: entry.value, button });
		}
	}

	private renderGrouped(
		host: HTMLElement,
		refs: TimelineSourceRef[],
	): void {
		let day = "";
		for (const ref of refs) {
			const nextDay = ref.date ?? "";
			if (nextDay !== day) {
				day = nextDay;
				if (day) {
					host.createDiv({
						cls: "ioto-chart-bucket-day",
						text: day,
					});
				}
			}
			this.renderRow(host, ref);
		}
	}

	private renderRow(host: HTMLElement, ref: TimelineSourceRef): void {
		const row = host.createDiv({
			cls: "ioto-chart-bucket-row",
			attr: { tabindex: "-1", role: "link" },
		});
		const target = bucketRefToTarget(ref);
		this.rowTargets.set(row, target);
		if (ref.path) this.navigableRows.push(row);
		if (samePreviewTarget(this.pane?.currentTarget(), target)) {
			row.addClass("is-active");
		}

		if (ref.kind === "task") {
			row.setAttr("data-task", bucketTaskChar(ref.marker));
			const box = row.createEl("input", {
				cls: "task-list-item-checkbox",
				attr: { type: "checkbox", tabindex: "-1", "aria-hidden": "true" },
			});
			box.disabled = true;
			box.checked = isDoneTask(ref.marker);
		} else {
			const icon = row.createSpan({ cls: "ioto-chart-bucket-icon" });
			setIcon(icon, NON_TASK_ICONS[ref.kind]);
		}

		const text = row.createDiv({ cls: "ioto-chart-bucket-text" });

		const badgeKey = statusLabelKey(ref.marker);
		if (badgeKey) {
			const status = t(badgeKey);
			row.setAttr("title", status);
			row.setAttr("aria-label", `${status}: ${ref.label}`);
		}

		this.renderLabel(text, ref.label);
		const source = ref.path ? basename(ref.path) : "";
		if (source && source !== ref.label) {
			text.createSpan({
				cls: "ioto-chart-bucket-source",
				text: source,
				attr: { title: ref.path },
			});
		}

		if (!ref.path) {
			row.addClass("is-disabled");
			row.setAttr("aria-disabled", "true");
		}

		const reveal = row.createEl("button", {
			cls: "clickable-icon",
			attr: {
				type: "button",
				"aria-label": t("FOLDER_MODAL_REVEAL"),
				title: t("FOLDER_MODAL_REVEAL"),
			},
		});
		setIcon(reveal, "folder-open");
		reveal.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			if (ref.path) this.options.reveal(ref.path);
		});

		const openTarget = (): void => {
			if (!ref.path) return;
			const args = bucketOpenArgs(ref);
			this.options.openTask(args.path, args.line, args.newTab);
		};
		const previewTarget = (): void => {
			if (!ref.path) return;
			this.pane?.open(target);
		};
		row.addEventListener("click", (event) => {
			if ((event.target as HTMLElement | null)?.closest("button, input")) {
				return;
			}
			if (!ref.path) return;
			if (clickActionFor(event) === "open") openTarget();
			else previewTarget();
		});
		row.addEventListener("keydown", (event) => {
			if (event.isComposing) return;
			const targetEl =
				event.target instanceof HTMLElement ? event.target : null;
			if (
				targetEl &&
				targetEl !== row &&
				targetEl.closest(
					'button, input, textarea, select, a, [contenteditable="true"]',
				)
			) {
				return;
			}
			const arrow = resolveListArrow(event);
			if (arrow) {
				event.preventDefault();
				event.stopPropagation();
				this.stepByArrow(row, arrow);
				return;
			}
			if (event.key !== "Enter" && event.key !== " ") return;
			event.preventDefault();
			if (!ref.path) return;
			if (clickActionFor(event) === "open") openTarget();
			else previewTarget();
		});
	}

	private renderLabel(host: HTMLElement, text: string): void {
		const label = host.createSpan({
			cls: "ioto-chart-bucket-label",
			attr: { title: text },
		});
		for (const segment of splitHighlight(text, this.query)) {
			if (segment.hit) {
				label.createEl("mark", { text: segment.text });
			} else {
				label.appendText(segment.text);
			}
		}
	}
}
