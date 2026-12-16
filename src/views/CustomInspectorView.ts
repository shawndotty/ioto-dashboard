import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import { CUSTOM_INSPECTOR_VIEW_TYPE } from "../models/constants";
import type IotoDashboardPlugin from "../main";
import { resolveInspectorHost } from "../dashboard/inspector-service";
import { t } from "../lang/helpers";
import { ConfirmModal } from "../ui/ConfirmModal";
import {
	InspectorPanel,
	type InspectorPanelDeps,
	type InspectorPanelState,
} from "./components/InspectorPanel";

/** Right-sidebar host for the component and page settings panels. */
export class CustomInspectorView extends ItemView {
	private inspector: InspectorPanel | null = null;
	private unsubscribe: (() => void) | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: IotoDashboardPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return CUSTOM_INSPECTOR_VIEW_TYPE;
	}

	getDisplayText(): string {
		return t("INSPECTOR_TITLE");
	}

	getIcon(): string {
		return "sliders-horizontal";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("ioto-inspector-view");
		this.inspector = new InspectorPanel(this.contentEl, this.deps());
		this.unsubscribe = this.plugin.inspectorService.subscribe(() =>
			this.renderInspector(),
		);
		this.renderInspector();
	}

	async onClose(): Promise<void> {
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.inspector?.destroy();
		this.inspector = null;
	}

	private deps(): InspectorPanelDeps {
		const controller = () => this.plugin.inspectorService.current()?.controller;
		const component = () => {
			const current = controller();
			return current?.kind === "component" ? current : null;
		};
		const page = () => {
			const current = controller();
			return current?.kind === "page" ? current : null;
		};
		const pages = () => {
			const current = controller();
			return current?.kind === "pages" ? current : null;
		};
		return {
			component: {
				patch: (patch) => component()?.patch(patch),
				stepSize: (axis, direction) =>
					component()?.stepSize(axis, direction),
				resetSize: () => component()?.resetSize(),
				move: (offset) => component()?.move(offset),
				duplicate: () => component()?.duplicate(),
				moveTo: () => component()?.moveTo(),
				remove: () => this.confirmRemove(),
				openPageSettings: () => component()?.openPageSettings(),
				pickTarget: (picker, key) => component()?.pickTarget(picker, key),
				describeTarget: (picker, value) =>
					component()?.describeTarget(picker, value) ?? value,
				editQuery: (query) => component()?.editQuery(query),
				createQuery: (target) => component()?.createQuery(target),
			},
			page: {
				rename: (name) => page()?.renamePage(name),
				duplicate: () => page()?.duplicatePage(),
				setLayout: (columns, rowHeight, gap) =>
					page()?.setPageLayout(columns, rowHeight, gap),
				setTheme: (theme) => page()?.setPageTheme(theme),
				setParent: (parentId) => page()?.setPageParent(parentId),
				exportPage: () => page()?.exportPage(),
				remove: () => page()?.removePage(),
			},
			pages: {
				switchTo: (id) => pages()?.switchPage(id),
				create: () => pages()?.createPage(),
				importPage: () => pages()?.importPage(),
				createSubpage: (id) => pages()?.createSubpage(id),
				pickParent: (id) => pages()?.pickParent(id),
				setParent: (id, parentId) =>
					pages()?.setPageParent(id, parentId),
				duplicate: (id) => pages()?.duplicatePage(id),
				rename: (id) => pages()?.renamePage(id),
				exportPage: (id) => pages()?.exportPage(id),
				remove: (id) => pages()?.removePage(id),
				move: (id, target, mode) => pages()?.movePage(id, target, mode),
				setDashboardTheme: (theme) => pages()?.setDashboardTheme(theme),
			},
		};
	}

	private renderInspector(): void {
		if (!this.inspector) return;
		const service = this.plugin.inspectorService;
		const host = resolveInspectorHost(
			this.plugin.settings.inspectorHost ?? "auto",
			Platform.isMobile,
		);
		const snapshot = host === "sidebar" ? service.snapshot() : null;
		const focus = host === "sidebar" ? service.consumeFocus() : null;
		const state = (snapshot
			? { ...snapshot, focus }
			: null) as InspectorPanelState;
		this.inspector.render(state);
	}

	private confirmRemove(): void {
		const controller = this.plugin.inspectorService.current()?.controller;
		if (controller?.kind !== "component" || !controller.getTarget()) return;
		new ConfirmModal(
			this.app,
			t("INSPECTOR_TITLE"),
			t("INSPECTOR_REMOVE_CONFIRM"),
			() => controller.remove(),
		).open();
	}
}
