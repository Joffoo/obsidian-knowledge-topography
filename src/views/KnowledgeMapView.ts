import { ItemView, WorkspaceLeaf, Notice, TFile } from "obsidian";
import { HtmlMapGenerator } from "../services/htmlGenerator";
import { resolveNoteTimestamp } from "../services/indexer";
import { RendererMountHandle } from "../renderer/types";
import KnowledgeMapPlugin from "../main";
import { t } from "../i18n";

export const KNOWLEDGE_MAP_VIEW_TYPE = "knowledge-map-view";

export class KnowledgeMapView extends ItemView {
	private plugin: KnowledgeMapPlugin;
	private container: HTMLElement;
	private mountEl: HTMLElement;
	private progressEl: HTMLElement;
	private emptyEl: HTMLElement;
	private mapHandle: RendererMountHandle | null = null;
	private isOpen = false;
	private hasRenderedInitial = false;
	private isRenderingInitial = false;
	private renderToken = 0;
	private deferredRenderTimer: number | null = null;
	private pendingLocatePath: string | null = null;
	private pendingFocusSearch = false;

	constructor(leaf: WorkspaceLeaf, plugin: KnowledgeMapPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return KNOWLEDGE_MAP_VIEW_TYPE;
	}

	getDisplayText(): string {
		return t(this.plugin.settings.locale).settings_title;
	}

	getIcon(): string {
		return "map";
	}

	async onOpen(): Promise<void> {
		this.plugin.cancelIdleRelease();
		this.isOpen = true;
		this.hasRenderedInitial = false;
		this.isRenderingInitial = false;
		this.renderToken++;
		this.clearDeferredRenderTimer();
		this.container = this.contentEl;
		this.container.empty();
		this.container.addClass("knowledge-map-container");

		const i18n = t(this.plugin.settings.locale);

		this.addAction("search", i18n.cmd_search, () => {
			this.focusSearch();
		});

		this.addAction("refresh-cw", i18n.cmd_rebuild, async () => {
			await this.plugin.generateMap();
		});

		this.addAction(
			"external-link",
			this.plugin.settings.locale === "en" ? "Open in Browser" : "在浏览器中打开",
			() => {
				void this.openInBrowser();
			}
		);

		this.mountEl = this.container.createDiv({
			cls: "knowledge-map-mount",
		});
		this.mountEl.setCssStyles({
			width: "100%",
			height: "100%",
			display: "block",
			position: "relative",
		});

		this.progressEl = this.container.createDiv({
			cls: "knowledge-map-progress-overlay km-hidden",
		});

		this.emptyEl = this.container.createDiv({
			cls: "knowledge-map-empty-state km-hidden",
		});
		this.renderEmptyStateContent();

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				this.scheduleInitialRenderIfReady();
			})
		);
		this.registerEvent(
			this.app.workspace.on("layout-change", () => {
				this.scheduleInitialRenderIfReady();
			})
		);

		if (this.app.workspace.layoutReady === false) {
			this.app.workspace.onLayoutReady(() => {
				if (!this.isOpen) return;
				this.scheduleInitialRenderIfReady();
			});
		} else {
			this.scheduleInitialRenderIfReady();
		}
	}

	onResize(): void {
		this.scheduleInitialRenderIfReady();
	}

	async onClose(): Promise<void> {
		this.isOpen = false;
		this.renderToken++;
		this.clearDeferredRenderTimer();
		this.pendingLocatePath = null;
		this.pendingFocusSearch = false;
		this.disposeMap();
		if (this.container) {
			this.container.empty();
		}
		this.plugin.scheduleIdleRelease();
	}

	private clearDeferredRenderTimer(): void {
		if (this.deferredRenderTimer !== null) {
			window.clearTimeout(this.deferredRenderTimer);
			this.deferredRenderTimer = null;
		}
	}

	private isViewVisible(): boolean {
		const target = this.contentEl ?? this.containerEl;
		if (!target) return true;
		const hasClientMetrics =
			typeof target.clientWidth === "number" &&
			typeof target.clientHeight === "number";
		if (hasClientMetrics) {
			if (target.clientWidth > 0 && target.clientHeight > 0) {
				return true;
			}
			if (typeof target.getBoundingClientRect === "function") {
				const rect = target.getBoundingClientRect();
				return rect.width > 0 && rect.height > 0;
			}
			return false;
		}
		if (typeof target.getBoundingClientRect === "function") {
			const rect = target.getBoundingClientRect();
			return rect.width > 0 && rect.height > 0;
		}
		return true;
	}

	private scheduleInitialRenderIfReady(): void {
		if (
			!this.isOpen ||
			this.hasRenderedInitial ||
			this.isRenderingInitial ||
			this.deferredRenderTimer !== null
		) {
			return;
		}
		if (this.app.workspace.layoutReady === false || !this.isViewVisible()) {
			return;
		}
		this.deferredRenderTimer = window.setTimeout(() => {
			this.deferredRenderTimer = null;
			void this.checkAndRender();
		}, 0);
	}

	private disposeMap(): void {
		if (this.mapHandle) {
			this.mapHandle.dispose();
			this.mapHandle = null;
		}
	}

	private handleOpenNote(url: string): void {
		try {
			let decodedPath = "";
			try {
				const urlObj = new URL(url);
				const fileParam = urlObj.searchParams.get("file");
				if (fileParam) decodedPath = decodeURIComponent(fileParam);
			} catch {
				const match = url.match(/file=([^&]+)/);
				if (match) decodedPath = decodeURIComponent(match[1]);
			}

			if (decodedPath) {
				void this.app.workspace.openLinkText(decodedPath, "", false);
				new Notice(`已打开笔记: ${decodedPath.split("/").pop() ?? ""}`);
			}
		} catch (err: unknown) {
			console.warn("[Knowledge Map] 打开笔记失败:", err);
		}
	}

	showProgress(message: string, current: number, total: number, stageName?: string): void {
		const i18n = t(this.plugin.settings.locale);
		this.hideEmptyState();
		this.progressEl.removeClass("km-hidden");
		this.progressEl.empty();

		const box = this.progressEl.createDiv({ cls: "knowledge-map-progress-box" });
		box.createDiv({ cls: "knowledge-map-spinner" });

		if (stageName) {
			box.createDiv({ cls: "knowledge-map-progress-stage", text: stageName });
		}

		box.createDiv({ cls: "knowledge-map-progress-text", text: message });

		if (total > 0) {
			const percent = Math.round((current / total) * 100);
			const bar = box.createDiv({ cls: "knowledge-map-progress-bar" });
			const fill = bar.createDiv({ cls: "knowledge-map-progress-fill" });
			fill.setCssStyles({ width: `${percent}%` });

			const meta = box.createDiv({ cls: "knowledge-map-progress-meta" });
			meta.createSpan({ text: `${current} / ${total} ${i18n.progress_unit}` });
			meta.createSpan({ text: `${percent}%` });
		}

		const cancelBtn = box.createEl("button", {
			cls: "knowledge-map-cancel-btn",
			text: i18n.btn_cancel,
		});
		cancelBtn.addEventListener("click", () => {
			this.plugin.cancelGeneration();
		});
	}

	hideProgress(): void {
		this.progressEl.addClass("km-hidden");
	}

	showError(message: string): void {
		const i18n = t(this.plugin.settings.locale);
		this.hideProgress();
		this.emptyEl.removeClass("km-hidden");
		this.emptyEl.empty();

		const content = this.emptyEl.createDiv({ cls: "knowledge-map-empty-content" });
		content.createDiv({ cls: "knowledge-map-empty-icon", text: "⚠️" });
		content.createEl("h3", { cls: "knowledge-map-error-title", text: i18n.err_title });
		content.createEl("p", { cls: "knowledge-map-error-msg", text: message });
		if (this.plugin.lastErrorStack) {
			const details = content.createEl("details", { cls: "knowledge-map-error-details" });
			details.createEl("summary", { text: "查看错误堆栈 (Error Stack)" });
			details.createEl("pre", { text: this.plugin.lastErrorStack, cls: "knowledge-map-error-pre" });
		}

		const retryBtn = content.createEl("button", {
			cls: "knowledge-map-primary-btn",
			text: i18n.btn_retry,
		});
		retryBtn.addEventListener("click", () => {
			void this.plugin.generateMap();
		});
	}

	private renderEmptyStateContent(): void {
		const i18n = t(this.plugin.settings.locale);
		this.emptyEl.empty();

		const content = this.emptyEl.createDiv({ cls: "knowledge-map-empty-content" });
		content.createDiv({ cls: "knowledge-map-empty-icon", text: "🗺️" });
		content.createEl("h3", { text: i18n.empty_title });
		content.createEl("p", { text: i18n.empty_desc });

		const btn = content.createEl("button", {
			cls: "knowledge-map-primary-btn",
			text: i18n.btn_build,
		});
		btn.addEventListener("click", () => {
			void this.plugin.generateMap();
		});
	}

	showEmptyState(): void {
		this.renderEmptyStateContent();
		this.emptyEl.removeClass("km-hidden");
	}

	hideEmptyState(): void {
		this.emptyEl.addClass("km-hidden");
	}

	private async checkAndRender(): Promise<void> {
		if (!this.isOpen || !this.isViewVisible()) return;
		this.isRenderingInitial = true;
		const token = ++this.renderToken;
		try {
			await this.plugin.ensureMapStateLoaded();
			if (!this.isOpen || token !== this.renderToken) return;
			const mapData = this.plugin.getMapData();
			if (mapData) {
				this.hideEmptyState();
				await this.render(token);
			} else if (!this.plugin.isGenerating) {
				this.showEmptyState();
			}
			if (this.isOpen && token === this.renderToken) {
				this.hasRenderedInitial = true;
			}
		} finally {
			this.isRenderingInitial = false;
		}
	}

	async render(expectedToken?: number): Promise<void> {
		this.clearDeferredRenderTimer();
		const token = expectedToken ?? ++this.renderToken;
		await this.plugin.ensureMapStateLoaded();
		if (!this.isOpen || token !== this.renderToken) return;
		const mapData = this.plugin.getMapData();
		if (!mapData) return;

		if (Array.isArray(mapData.points)) {
			for (const pt of mapData.points) {
				const file = this.app.vault.getAbstractFileByPath(pt.path);
				if (file instanceof TFile) {
					pt.ctime = resolveNoteTimestamp(this.app, file, this.plugin.settings.timeFrontmatterKey);
				} else if (!pt.ctime || pt.ctime <= 0) {
					pt.ctime = Date.now();
				}
			}
			mapData.links = this.plugin.resolveLinksForPoints(mapData.points, mapData.links);
		}

		const bootstrapData = HtmlMapGenerator.buildBootstrapData({
			vaultName: this.app.vault.getName(),
			initialStyle: this.plugin.settings.currentTheme,
			mapData,
			showTimeSlider: this.plugin.settings.showTimeSlider,
			locale: this.plugin.settings.locale === "en" ? "en" : "zh",
			initialViewMode: this.plugin.settings.defaultViewMode,
			initialWikilinksVisible: this.plugin.settings.defaultShowWikilinks,
			initialSearchCollapsed: this.plugin.settings.defaultSearchCollapsed,
			initialHudHidden: this.plugin.settings.defaultHudHidden,
			initialToolbarCollapsed: this.plugin.settings.defaultToolbarCollapsed,
			initialCamera3d: this.plugin.settings.camera3dState,
		});

		this.disposeMap();
		const mountInShadow = HtmlMapGenerator.getShadowMount();
		this.mapHandle = mountInShadow(
			this.mountEl,
			bootstrapData,
			{
				onOpenNote: (url: string) => {
					this.handleOpenNote(url);
				},
				onThemeChange: (styleKey: string) => {
					this.plugin.settings.currentTheme = styleKey;
					void this.plugin.saveSettings();
				},
				onViewModeChange: (mode) => {
					this.plugin.settings.defaultViewMode = mode;
					void this.plugin.saveSettings();
				},
				onWikilinksChange: (visible) => {
					this.plugin.settings.defaultShowWikilinks = visible;
					void this.plugin.saveSettings();
				},
				onSearchCollapseChange: (collapsed) => {
					this.plugin.settings.defaultSearchCollapsed = collapsed;
					void this.plugin.saveSettings();
				},
				onHudVisibilityChange: (hidden) => {
					this.plugin.settings.defaultHudHidden = hidden;
					void this.plugin.saveSettings();
				},
				onToolbarCollapseChange: (collapsed) => {
					this.plugin.settings.defaultToolbarCollapsed = collapsed;
					void this.plugin.saveSettings();
				},
				onCamera3dChange: (state) => {
					this.plugin.settings.camera3dState = state;
					void this.plugin.saveSettings();
				},
				onSearchQuery: async (query: string) => {
					return await this.plugin.searchTopography(query);
				},
			},
			HtmlMapGenerator.getRendererCss()
		);
		this.hasRenderedInitial = true;
		if (this.pendingLocatePath) {
			const locatePath = this.pendingLocatePath;
			this.pendingLocatePath = null;
			this.mapHandle.locateNote(locatePath);
		}
		if (this.pendingFocusSearch) {
			this.pendingFocusSearch = false;
			this.mapHandle.focusSearch();
		}
	}

	async openInBrowser(): Promise<void> {
		try {
			const htmlPath = await this.plugin.exportStandaloneHtml();
			const vaultAdapter = this.app.vault.adapter as { basePath?: string; getBasePath?: () => string };
			const basePath = vaultAdapter.basePath ?? (vaultAdapter.getBasePath ? vaultAdapter.getBasePath() : "");
			if (basePath) {
				const fullPath = `${basePath}/${htmlPath}`.replace(/\\/g, "/");
				window.open(`file:///${fullPath}`);
				new Notice(t(this.plugin.settings.locale).notice_html_opened);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`❌ ${msg}`, 6000);
		}
	}

	locateNote(path: string): boolean {
		if (!this.mapHandle) {
			this.pendingLocatePath = path;
			this.scheduleInitialRenderIfReady();
			return false;
		}
		this.mapHandle.locateNote(path);
		return true;
	}

	focusSearch(): boolean {
		if (!this.mapHandle) {
			this.pendingFocusSearch = true;
			this.scheduleInitialRenderIfReady();
			return false;
		}
		this.mapHandle.focusSearch();
		return true;
	}

	toggleWikilinks(): boolean {
		if (!this.mapHandle) return false;
		this.mapHandle.toggleWikilinks();
		return true;
	}
}
