import { Plugin, Notice, TFile, WorkspaceLeaf, arrayBufferToBase64, base64ToArrayBuffer } from "obsidian";
import { CachedEmbedding, DEFAULT_SETTINGS, KnowledgeMapSettings, MapData, MapStateV2, MapStateV2Cluster, MapStateV2NameEntry, PeakCluster, Point2D, SemanticSearchResultItem, VaultLinkItem } from "./types";
import { KnowledgeMapSettingTab } from "./settings";
import { KnowledgeMapView, KNOWLEDGE_MAP_VIEW_TYPE } from "./views/KnowledgeMapView";
import { EmbeddingCacheManager, buildEmbeddingProfileKey, isValidEmbeddingVector } from "./services/cache";
import { VaultIndexer, NoteMetadata } from "./services/indexer";
import { EmbeddingService } from "./services/embedding";
import { LLMSynthesizer, ClusterSample, SynthesizeResult } from "./services/llm";
import { ComputeMapResult, SpatialComputer } from "./services/spatial";
import { HtmlMapGenerator } from "./services/htmlGenerator";
import { t, resolveLocale } from "./i18n";

const MISSING_CTIME_SENTINEL = 0xffffffff;
const DEFAULT_GRID_BOUNDS: [number, number] = [-0.15, 1.15];

function quantizeUint16(value: number, min: number, max: number): number {
	const span = max - min;
	if (span <= 0 || !Number.isFinite(value)) return 0;
	const ratio = Math.min(1, Math.max(0, (value - min) / span));
	return Math.round(ratio * 65535);
}

function dequantizeUint16(q: number, min: number, max: number): number {
	return min + (q / 65535) * (max - min);
}

function bytesToBase64(bytes: Uint8Array): string {
	const buf =
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength &&
		bytes.buffer instanceof ArrayBuffer
			? bytes.buffer
			: bytes.slice().buffer;
	return arrayBufferToBase64(buf);
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_GRID_DIMENSION = 1024;

function tryBase64ToBytes(b64: string): Uint8Array | null {
	if (b64.length % 4 !== 0 || !BASE64_PATTERN.test(b64)) {
		return null;
	}
	try {
		return new Uint8Array(base64ToArrayBuffer(b64));
	} catch {
		return null;
	}
}

function isValidGridDimension(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 1 &&
		value <= MAX_GRID_DIMENSION
	);
}

function parseGridBounds(value: unknown): [number, number] | null {
	if (value === undefined) {
		return [DEFAULT_GRID_BOUNDS[0], DEFAULT_GRID_BOUNDS[1]];
	}
	if (!Array.isArray(value) || value.length !== 2) {
		return null;
	}
	const lo = Number(value[0]);
	const hi = Number(value[1]);
	if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
		return null;
	}
	return [lo, hi];
}

function parsePointBounds(value: unknown): [number, number, number, number] | null {
	if (value === undefined) {
		return [0, 1, 0, 1];
	}
	if (!Array.isArray(value) || value.length !== 4) {
		return null;
	}
	const pMinX = Number(value[0]);
	const pMaxX = Number(value[1]);
	const pMinY = Number(value[2]);
	const pMaxY = Number(value[3]);
	if (
		!Number.isFinite(pMinX) ||
		!Number.isFinite(pMaxX) ||
		!Number.isFinite(pMinY) ||
		!Number.isFinite(pMaxY) ||
		pMaxX <= pMinX ||
		pMaxY <= pMinY
	) {
		return null;
	}
	return [pMinX, pMaxX, pMinY, pMaxY];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assignClusterNotes(clusters: PeakCluster[], points: Point2D[]): void {
	const byCluster = new Map<number, Point2D[]>();
	for (const c of clusters) {
		c.notes = [];
		byCluster.set(c.id, c.notes);
	}
	for (const pt of points) {
		const bucket = byCluster.get(pt.clusterId);
		if (bucket) {
			bucket.push(pt);
		}
	}
	for (const c of clusters) {
		c.notes.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
	}
}

export function hasReusableClusterNames(clusters: PeakCluster[]): boolean {
	if (clusters.length === 0) return false;
	return clusters.every((c) => {
		const name = typeof c.domain === "string" ? c.domain.trim() : "";
		if (!name) return false;
		return !/^(?:领域|Peak)\s*\d+$/i.test(name);
	});
}

export function serializeMapStateV2(mapData: MapData): MapStateV2 {
	const points = Array.isArray(mapData.points) ? mapData.points : [];
	const gridWidth = mapData.gridWidth || 160;
	const gridHeight = mapData.gridHeight || 160;
	const gridBounds: [number, number] =
		Array.isArray(mapData.gridBounds) && mapData.gridBounds.length === 2
			? [mapData.gridBounds[0], mapData.gridBounds[1]]
			: [DEFAULT_GRID_BOUNDS[0], DEFAULT_GRID_BOUNDS[1]];

	let minPtX = Infinity;
	let maxPtX = -Infinity;
	let minPtY = Infinity;
	let maxPtY = -Infinity;
	let baseCtime = Infinity;

	for (const pt of points) {
		if (Number.isFinite(pt.x)) {
			if (pt.x < minPtX) minPtX = pt.x;
			if (pt.x > maxPtX) maxPtX = pt.x;
		}
		if (Number.isFinite(pt.y)) {
			if (pt.y < minPtY) minPtY = pt.y;
			if (pt.y > maxPtY) maxPtY = pt.y;
		}
		if (typeof pt.ctime === "number" && pt.ctime > 0 && Number.isFinite(pt.ctime) && pt.ctime < baseCtime) {
			baseCtime = pt.ctime;
		}
	}

	if (!Number.isFinite(baseCtime)) {
		baseCtime = 0;
	}

	const needsPointBounds =
		points.length > 0 &&
		(minPtX < 0 || maxPtX > 1 || minPtY < 0 || maxPtY > 1);
	const pMinX = needsPointBounds ? minPtX : 0;
	const pMaxX = needsPointBounds ? (maxPtX > minPtX ? maxPtX : minPtX + 1) : 1;
	const pMinY = needsPointBounds ? minPtY : 0;
	const pMaxY = needsPointBounds ? (maxPtY > minPtY ? maxPtY : minPtY + 1) : 1;

	const folders: string[] = [];
	const folderToId = new Map<string, number>();
	const pathToIdx = new Map<string, number>();
	const names: MapStateV2NameEntry[] = [];

	const coordsBytes = new Uint8Array(points.length * 4);
	const coordsView = new DataView(coordsBytes.buffer);
	const metaBytes = new Uint8Array(points.length * 4);
	const metaView = new DataView(metaBytes.buffer);
	const ctimeBytes = new Uint8Array(points.length * 4);
	const ctimeView = new DataView(ctimeBytes.buffer);

	for (let i = 0; i < points.length; i++) {
		const pt = points[i];
		const folder = pt.folder || "/";
		let folderId = folderToId.get(folder);
		if (folderId === undefined) {
			folderId = folders.length;
			folders.push(folder);
			folderToId.set(folder, folderId);
		}
		pathToIdx.set(pt.path, i);

		const prefix = folder === "/" ? "" : `${folder}/`;
		if (prefix === "" || pt.path.startsWith(prefix)) {
			const rel = pt.path.slice(prefix.length);
			if (rel.endsWith(".md") && rel.slice(0, -3) === pt.title) {
				names.push(pt.title);
			} else {
				names.push([rel, pt.title]);
			}
		} else {
			names.push([pt.path, pt.title, 1]);
		}

		coordsView.setUint16(i * 4, quantizeUint16(pt.x, pMinX, pMaxX), true);
		coordsView.setUint16(i * 4 + 2, quantizeUint16(pt.y, pMinY, pMaxY), true);
		metaView.setUint16(i * 4, Math.min(65535, Math.max(0, folderId)), true);
		metaView.setUint16(i * 4 + 2, Math.min(65535, Math.max(0, pt.clusterId)), true);

		if (typeof pt.ctime === "number" && pt.ctime > 0 && Number.isFinite(pt.ctime)) {
			const deltaSec = Math.min(
				MISSING_CTIME_SENTINEL - 1,
				Math.max(0, Math.round((pt.ctime - baseCtime) / 1000))
			);
			ctimeView.setUint32(i * 4, deltaSec, true);
		} else {
			ctimeView.setUint32(i * 4, MISSING_CTIME_SENTINEL, true);
		}
	}

	const clusters: MapStateV2Cluster[] = (Array.isArray(mapData.clusters) ? mapData.clusters : []).map((c) => [
		c.id,
		quantizeUint16(c.x, gridBounds[0], gridBounds[1]),
		quantizeUint16(c.y, gridBounds[0], gridBounds[1]),
		quantizeUint16(c.density, 0, 1),
		c.domain,
		c.badge,
		c.firstCtime ?? 0,
	]);

	const adj: number[][] = Array.from({ length: points.length }, () => []);
	let hasAnyLink = false;
	if (Array.isArray(mapData.links)) {
		for (const link of mapData.links) {
			const srcIdx = pathToIdx.get(link.source);
			const tgtIdx = pathToIdx.get(link.target);
			if (srcIdx !== undefined && tgtIdx !== undefined && srcIdx !== tgtIdx) {
				adj[srcIdx].push(tgtIdx);
				hasAnyLink = true;
			}
		}
	}
	const links = hasAnyLink
		? adj.map((targets) => targets.map((idx) => idx.toString(36)).join(",")).join(";")
		: "";

	const result: MapStateV2 = {
		version: 2,
		timestamp: mapData.timestamp || Date.now(),
		baseCtime,
		gridWidth,
		gridHeight,
		gridBounds,
		folders,
		names,
		coordsB64: bytesToBase64(coordsBytes),
		metaB64: bytesToBase64(metaBytes),
		ctimeDeltasB64: bytesToBase64(ctimeBytes),
		clusters,
		links,
	};

	if (needsPointBounds) {
		result.pointBounds = [pMinX, pMaxX, pMinY, pMaxY];
	}

	return result;
}

export function deserializeMapState(raw: unknown): MapData | null {
	if (!isPlainObject(raw)) return null;

	if (raw.version === 2) {
		const folders = Array.isArray(raw.folders) ? raw.folders.map((f) => String(f)) : [];
		const names = Array.isArray(raw.names) ? (raw.names as MapStateV2NameEntry[]) : [];
		const pointCount = names.length;
		const gridWidth = raw.gridWidth === undefined ? 160 : raw.gridWidth;
		const gridHeight = raw.gridHeight === undefined ? 160 : raw.gridHeight;
		if (!isValidGridDimension(gridWidth) || !isValidGridDimension(gridHeight)) {
			return null;
		}
		const gridBounds = parseGridBounds(raw.gridBounds);
		const pointBounds = parsePointBounds(raw.pointBounds);
		if (!gridBounds || !pointBounds) {
			return null;
		}
		const [pMinX, pMaxX, pMinY, pMaxY] = pointBounds;
		const baseCtime = typeof raw.baseCtime === "number" && Number.isFinite(raw.baseCtime) ? raw.baseCtime : 0;

		if (
			typeof raw.coordsB64 !== "string" ||
			typeof raw.metaB64 !== "string" ||
			typeof raw.ctimeDeltasB64 !== "string"
		) {
			return null;
		}

		const coordsBytes = tryBase64ToBytes(raw.coordsB64);
		const metaBytes = tryBase64ToBytes(raw.metaB64);
		const ctimeBytes = tryBase64ToBytes(raw.ctimeDeltasB64);
		if (!coordsBytes || !metaBytes || !ctimeBytes) {
			return null;
		}
		const expectedBytes = pointCount * 4;
		if (
			coordsBytes.byteLength !== expectedBytes ||
			metaBytes.byteLength !== expectedBytes ||
			ctimeBytes.byteLength !== expectedBytes
		) {
			return null;
		}

		const coordsView = new DataView(coordsBytes.buffer, coordsBytes.byteOffset, coordsBytes.byteLength);
		const metaView = new DataView(metaBytes.buffer, metaBytes.byteOffset, metaBytes.byteLength);
		const ctimeView = new DataView(ctimeBytes.buffer, ctimeBytes.byteOffset, ctimeBytes.byteLength);

		const points: Point2D[] = new Array<Point2D>(pointCount);
		for (let i = 0; i < pointCount; i++) {
			const folderId = metaView.getUint16(i * 4, true);
			const clusterId = metaView.getUint16(i * 4 + 2, true);
			const folder = folders[folderId] ?? "/";
			const entry = names[i];
			let path: string;
			let title: string;
			if (typeof entry === "string") {
				title = entry;
				path = folder === "/" ? `${entry}.md` : `${folder}/${entry}.md`;
			} else if (Array.isArray(entry)) {
				const rawName = String(entry[0] ?? "");
				title = String(entry[1] ?? rawName);
				path = entry[2] === 1 || folder === "/" ? rawName : `${folder}/${rawName}`;
			} else {
				title = "";
				path = "";
			}

			const x = dequantizeUint16(coordsView.getUint16(i * 4, true), pMinX, pMaxX);
			const y = dequantizeUint16(coordsView.getUint16(i * 4 + 2, true), pMinY, pMaxY);
			const deltaSec = ctimeView.getUint32(i * 4, true);
			const ctime = deltaSec === MISSING_CTIME_SENTINEL ? undefined : baseCtime + deltaSec * 1000;

			points[i] = { path, title, folder, x, y, clusterId, ctime };
		}

		const rawClusters = Array.isArray(raw.clusters) ? raw.clusters : [];
		const clusters: PeakCluster[] = [];
		for (const item of rawClusters) {
			if (!Array.isArray(item) || item.length < 6) continue;
			clusters.push({
				id: Number(item[0]),
				x: dequantizeUint16(Number(item[1]), gridBounds[0], gridBounds[1]),
				y: dequantizeUint16(Number(item[2]), gridBounds[0], gridBounds[1]),
				density: dequantizeUint16(Number(item[3]), 0, 1),
				domain: String(item[4]),
				badge: String(item[5]),
				notes: [],
				firstCtime: typeof item[6] === "number" ? item[6] : 0,
			});
		}

		assignClusterNotes(clusters, points);

		const links: VaultLinkItem[] = [];
		if (typeof raw.links === "string" && raw.links.length > 0) {
			const rows = raw.links.split(";");
			for (let srcIdx = 0; srcIdx < rows.length && srcIdx < points.length; srcIdx++) {
				const row = rows[srcIdx];
				if (!row) continue;
				const srcPath = points[srcIdx].path;
				const targets = row.split(",");
				for (const token of targets) {
					if (!token) continue;
					const tgtIdx = parseInt(token, 36);
					if (Number.isInteger(tgtIdx) && tgtIdx >= 0 && tgtIdx < points.length && tgtIdx !== srcIdx) {
						links.push({ source: srcPath, target: points[tgtIdx].path });
					}
				}
			}
		}

		return {
			points,
			clusters,
			densityGrid: [],
			gridWidth,
			gridHeight,
			gridBounds,
			minX: gridBounds[0],
			maxX: gridBounds[1],
			minY: gridBounds[0],
			maxY: gridBounds[1],
			timestamp: typeof raw.timestamp === "number" ? raw.timestamp : Date.now(),
			links,
		};
	}

	if (!Array.isArray(raw.points)) return null;

	const rawGridWidth = raw.gridWidth === undefined ? 160 : raw.gridWidth;
	const rawGridHeight = raw.gridHeight === undefined ? 160 : raw.gridHeight;
	if (!isValidGridDimension(rawGridWidth) || !isValidGridDimension(rawGridHeight)) {
		return null;
	}
	const gridWidth = rawGridWidth;
	const gridHeight = rawGridHeight;
	const gridBounds = parseGridBounds(raw.gridBounds);
	if (!gridBounds) {
		return null;
	}
	const points = (raw.points as Point2D[]).filter(
		(pt) => isPlainObject(pt) && typeof pt.path === "string" && Number.isFinite(pt.x) && Number.isFinite(pt.y)
	);
	const clusters: PeakCluster[] = Array.isArray(raw.clusters)
		? (raw.clusters as PeakCluster[]).map((c) => ({
				...c,
				notes: Array.isArray(c.notes) ? c.notes : [],
			}))
		: [];

	if (clusters.some((c) => c.notes.length === 0) && points.length > 0) {
		assignClusterNotes(clusters, points);
	}

	return {
		points,
		clusters,
		densityGrid: [],
		gridWidth,
		gridHeight,
		gridBounds,
		minX: typeof raw.minX === "number" ? raw.minX : gridBounds[0],
		maxX: typeof raw.maxX === "number" ? raw.maxX : gridBounds[1],
		minY: typeof raw.minY === "number" ? raw.minY : gridBounds[0],
		maxY: typeof raw.maxY === "number" ? raw.maxY : gridBounds[1],
		timestamp: typeof raw.timestamp === "number" ? raw.timestamp : Date.now(),
		links: Array.isArray(raw.links) ? (raw.links as VaultLinkItem[]) : [],
	};
}

export default class KnowledgeMapPlugin extends Plugin {
	private static readonly IDLE_RELEASE_MS = 30_000;
	settings: KnowledgeMapSettings;
	cacheManager: EmbeddingCacheManager;
	indexer: VaultIndexer;
	embeddingService: EmbeddingService;
	llmSynthesizer: LLMSynthesizer;
	spatialComputer: SpatialComputer;
	isGenerating = false;
	lastErrorStack: string = "";
	private mapData: MapData | null = null;
	private mapStateLoaded = false;
	private mapStateLoadPromise: Promise<void> | null = null;
	private cacheLoadPromise: Promise<void> | null = null;
	private releaseTimer: number | null = null;
	private spatialAbortController: AbortController | null = null;
	private statusBarItem: HTMLElement | null = null;
	private stateFilePath: string;
	private lastTrackedNotePath: string | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.stateFilePath = `${this.manifest.dir}/map_state.json`;

		this.statusBarItem = this.addStatusBarItem();

		this.cacheManager = new EmbeddingCacheManager(this.app, this, this.settings.cachePrecision);
		this.indexer = new VaultIndexer(this.app, this.settings);
		this.embeddingService = new EmbeddingService(this.app, this.settings);
		this.llmSynthesizer = new LLMSynthesizer(this.settings);
		this.spatialComputer = new SpatialComputer();

		// 2. Register Custom View
		this.registerView(
			KNOWLEDGE_MAP_VIEW_TYPE,
			(leaf) => new KnowledgeMapView(leaf, this)
		);

		// 3. Register Left Ribbon Icon
		this.addRibbonIcon("map", t(this.settings.locale).ribbon_tooltip, () => {
			void this.activateView();
		});

		// 4. Register Commands
		this.addCommand({
			id: "open-knowledge-map",
			name: t(this.settings.locale).cmd_open,
			callback: () => {
				void this.activateView();
			},
		});

		this.addCommand({
			id: "regenerate-knowledge-map",
			name: t(this.settings.locale).cmd_rebuild,
			callback: () => {
				void this.generateMap(false);
			},
		});

		this.addCommand({
			id: "rebuild-knowledge-map-full",
			name: t(this.settings.locale).cmd_rebuild_full,
			callback: () => {
				void this.generateMap(true);
			},
		});

		this.addCommand({
			id: "locate-active-note",
			name: t(this.settings.locale).cmd_locate,
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) return false;
				if (checking) return true;

				void (async () => {
					await this.activateView();
					const view = this.getActiveView();
					if (view) {
						if (activeFile.extension === "md") {
							this.lastTrackedNotePath = activeFile.path;
						}
						view.locateNote(activeFile.path);
					}
				})();
				return true;
			},
		});

		this.addCommand({
			id: "search-knowledge-map",
			name: t(this.settings.locale).cmd_search,
			callback: () => {
				void (async () => {
					await this.activateView();
					const view = this.getActiveView();
					if (view) {
						view.focusSearch();
					}
				})();
			},
		});

		this.addCommand({
			id: "toggle-wikilinks-network",
			name: t(this.settings.locale).cmd_toggle_wikilinks,
			callback: () => {
				const view = this.getActiveView();
				if (view) {
					view.toggleWikilinks();
				}
			},
		});

		this.addCommand({
			id: "rename-knowledge-map-summits",
			name: t(this.settings.locale).cmd_rename_summits,
			callback: () => {
				void this.renameSummitsOnly();
			},
		});

		const syncInitialActiveFile = () => {
			if (this.lastTrackedNotePath !== null) return;
			const initialFile = this.app.workspace.getActiveFile();
			if (initialFile && initialFile.extension === "md") {
				this.lastTrackedNotePath = initialFile.path;
			}
		};
		if (this.app.workspace.layoutReady === false && typeof this.app.workspace.onLayoutReady === "function") {
			this.app.workspace.onLayoutReady(syncInitialActiveFile);
		} else {
			syncInitialActiveFile();
		}

		// 5. Register Active Leaf Change for Auto-Locating (Radar Probe)
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				const file = this.getMarkdownFileFromLeaf(leaf);
				if (file) {
					this.handleAutoLocateFile(file);
				}
			})
		);
		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				this.handleAutoLocateFile(file);
			})
		);

		// 6. Register Settings Tab
		this.addSettingTab(new KnowledgeMapSettingTab(this.app, this));
	}

	private getMarkdownFileFromLeaf(leaf: WorkspaceLeaf | null): TFile | null {
		const viewFile = (leaf?.view as { file?: unknown } | undefined)?.file;
		if (viewFile instanceof TFile && viewFile.extension === "md") {
			return viewFile;
		}
		return null;
	}

	private handleAutoLocateFile(file: TFile | null): void {
		if (!file) {
			if (!this.app.workspace.getActiveFile()) {
				this.lastTrackedNotePath = null;
			}
			return;
		}
		if (file.extension !== "md") return;
		if (file.path === this.lastTrackedNotePath) return;
		this.lastTrackedNotePath = file.path;
		if (!this.settings.autoLocateActiveNote) return;

		const view = this.getActiveView();
		if (view) {
			view.locateNote(file.path);
		}
	}

	onunload(): void {
		this.lastTrackedNotePath = null;
		this.cancelIdleRelease();
		this.spatialAbortController?.abort();
		this.spatialAbortController = null;
		this.embeddingService?.cancel();
		this.llmSynthesizer?.cancel();
	}

	cancelIdleRelease(): void {
		if (this.releaseTimer !== null) {
			window.clearTimeout(this.releaseTimer);
			this.releaseTimer = null;
		}
	}

	scheduleIdleRelease(): void {
		this.cancelIdleRelease();
		if (this.isGenerating) return;
		if (this.app.workspace.getLeavesOfType(KNOWLEDGE_MAP_VIEW_TYPE).length > 0) return;
		this.releaseTimer = window.setTimeout(() => {
			this.releaseTimer = null;
			this.releaseMemory();
		}, KnowledgeMapPlugin.IDLE_RELEASE_MS);
	}

	releaseMemory(): void {
		if (this.isGenerating) return;
		if (this.app.workspace.getLeavesOfType(KNOWLEDGE_MAP_VIEW_TYPE).length > 0) return;
		this.mapData = null;
		this.mapStateLoaded = false;
		this.cacheManager.unload();
	}

	async ensureCacheLoaded(): Promise<void> {
		if (this.cacheManager.isLoaded()) return;
		if (!this.cacheLoadPromise) {
			this.cacheLoadPromise = this.cacheManager.load().finally(() => {
				this.cacheLoadPromise = null;
			});
		}
		await this.cacheLoadPromise;
	}

	async ensureMapStateLoaded(): Promise<void> {
		if (this.mapStateLoaded) return;
		if (!this.mapStateLoadPromise) {
			this.mapStateLoadPromise = this.loadMapState().finally(() => {
				this.mapStateLoadPromise = null;
			});
		}
		await this.mapStateLoadPromise;
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Record<string, unknown> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
		this.settings.defaultViewMode = this.settings.defaultViewMode === "25d" ? "25d" : "2d";
		this.settings.defaultShowWikilinks = Boolean(this.settings.defaultShowWikilinks);
		this.settings.defaultSearchCollapsed = Boolean(this.settings.defaultSearchCollapsed);
		this.settings.defaultHudHidden = Boolean(this.settings.defaultHudHidden);
		this.settings.defaultToolbarCollapsed = Boolean(this.settings.defaultToolbarCollapsed);
		const cam = this.settings.camera3dState;
		this.settings.camera3dState =
			cam &&
			typeof cam === "object" &&
			[cam.azimuth, cam.elevation, cam.distance, cam.zRatio, cam.cx, cam.cy].every(
				(n) => typeof n === "number" && Number.isFinite(n)
			)
				? cam
				: null;
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		if (this.cacheManager) this.cacheManager.setDefaultPrecision(this.settings.cachePrecision);
		if (this.indexer) this.indexer.updateSettings(this.settings);
		if (this.embeddingService) this.embeddingService.updateSettings(this.settings);
		if (this.llmSynthesizer) this.llmSynthesizer.updateSettings(this.settings);
	}

	async loadMapState(): Promise<void> {
		try {
			if (await this.app.vault.adapter.exists(this.stateFilePath)) {
				const content = await this.app.vault.adapter.read(this.stateFilePath);
				const parsed: unknown = JSON.parse(content);
				const isLegacyV1 = isPlainObject(parsed) && parsed.version !== 2;
				this.mapData = deserializeMapState(parsed);
				if (this.mapData && isLegacyV1) {
					const migrated = this.mapData;
					void Promise.resolve().then(() => this.saveMapState(migrated));
				}
			}
		} catch (e: unknown) {
			console.warn("[Knowledge Map] 未能载入历史地图数据:", e);
		} finally {
			this.mapStateLoaded = true;
		}
	}

	async saveMapState(mapDataOverride?: MapData): Promise<void> {
		const target = mapDataOverride ?? this.mapData;
		if (!target) return;
		try {
			const compact = serializeMapStateV2(target);
			await this.app.vault.adapter.write(this.stateFilePath, JSON.stringify(compact));
		} catch (e) {
			console.error("[Knowledge Map] 保存地图状态失败:", e);
		}
	}

	getMapData(): MapData | null {
		return this.mapData;
	}

	extractVaultLinks(points: Point2D[]): VaultLinkItem[] {
		const validPaths = new Set(points.map((p) => p.path));
		const links: VaultLinkItem[] = [];

		const resolved = this.app.metadataCache.resolvedLinks;
		if (!resolved) return links;

		for (const sourcePath of validPaths) {
			const destinations = resolved[sourcePath];
			if (!destinations) continue;

			for (const targetPath of Object.keys(destinations)) {
				if (!validPaths.has(targetPath) || sourcePath === targetPath) continue;
				links.push({ source: sourcePath, target: targetPath });
			}
		}
		return links;
	}

	resolveLinksForPoints(points: Point2D[], fallbackLinks?: VaultLinkItem[]): VaultLinkItem[] {
		const resolved = this.app.metadataCache?.resolvedLinks;
		if (resolved && Object.keys(resolved).length > 0) {
			return this.extractVaultLinks(points);
		}
		if (Array.isArray(fallbackLinks) && fallbackLinks.length > 0) {
			return fallbackLinks;
		}
		return this.extractVaultLinks(points);
	}

	async searchTopography(query: string): Promise<SemanticSearchResultItem[]> {
		this.cancelIdleRelease();
		try {
			await this.ensureMapStateLoaded();
			await this.ensureCacheLoaded();

			if (!this.mapData || !this.mapData.points || this.mapData.points.length === 0) {
				throw new Error(t(this.settings.locale).search_not_built);
			}

			const profileKey = buildEmbeddingProfileKey(this.settings);
			if (this.cacheManager.size() > 0 && this.cacheManager.getProfileKey() !== profileKey) {
				throw new Error(t(this.settings.locale).search_cache_mismatch);
			}

			const queryVector = await this.embeddingService.computeQueryEmbedding(query);
			if (!queryVector || queryVector.length === 0) {
				throw new Error("未能生成搜索向量。");
			}

			const pointMap = new Map<string, Point2D>();
			for (const pt of this.mapData.points) {
				pointMap.set(pt.path, pt);
			}
			const validPathSet = new Set<string>(pointMap.keys());
			const searchResult = await this.cacheManager.streamSearch(queryVector, validPathSet, 8);

			if (searchResult.dimensionMismatch || (pointMap.size > 0 && searchResult.comparedCount === 0)) {
				throw new Error(t(this.settings.locale).search_cache_mismatch);
			}

			const clusterMap = new Map<number, string>();
			if (this.mapData.clusters) {
				for (const c of this.mapData.clusters) {
					clusterMap.set(c.id, c.domain);
				}
			}

			return searchResult.hits.map((hit) => {
				const pt = pointMap.get(hit.path)!;
				return {
					path: pt.path,
					title: pt.title,
					folder: pt.folder || "/",
					similarity: Number(hit.similarity.toFixed(4)),
					similarityPercent: Math.max(0, Math.min(100, Math.round(hit.similarity * 100))),
					x: pt.x,
					y: pt.y,
					clusterId: pt.clusterId,
					clusterDomain: clusterMap.get(pt.clusterId) || "未命名山峰",
				};
			});
		} finally {
			this.scheduleIdleRelease();
		}
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(KNOWLEDGE_MAP_VIEW_TYPE)[0];

		if (!leaf) {
			const rootLeaf = workspace.getLeaf("tab");
			if (rootLeaf) {
				await rootLeaf.setViewState({
					type: KNOWLEDGE_MAP_VIEW_TYPE,
					active: true,
				});
				leaf = rootLeaf;
			}
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
		}
	}

	private getActiveView(): KnowledgeMapView | null {
		const leaves = this.app.workspace.getLeavesOfType(KNOWLEDGE_MAP_VIEW_TYPE);
		if (leaves.length > 0 && leaves[0].view instanceof KnowledgeMapView) {
			return leaves[0].view;
		}
		return null;
	}

	cancelGeneration(): void {
		this.isGenerating = false;
		this.spatialAbortController?.abort();
		this.spatialAbortController = null;
		this.embeddingService.cancel();
		this.llmSynthesizer.cancel();
		const view = this.getActiveView();
		if (view) {
			view.hideProgress();
			if (!this.mapData) view.showEmptyState();
		}
		if (this.statusBarItem) this.statusBarItem.setText("");
		new Notice("已取消知识地图计算任务。");
		this.scheduleIdleRelease();
	}

	private async runSummitSynthesis(
		clusterSamples: ClusterSample[],
		view: KnowledgeMapView | null,
		stageTitle: string,
		progressCurrent: number,
		progressTotal: number
	): Promise<SynthesizeResult> {
		const startMsg = t(this.settings.locale).llm_stage_connecting;
		if (this.statusBarItem) this.statusBarItem.setText(`🗺️ 知识地图: ${startMsg}`);
		if (view) view.showProgress(startMsg, progressCurrent, progressTotal, stageTitle);

		return await this.llmSynthesizer.synthesizeDomains(clusterSamples, (evt) => {
			if (!this.isGenerating) return;
			if (this.statusBarItem) this.statusBarItem.setText(`🗺️ 知识地图: ${evt.message}`);
			if (view) view.showProgress(evt.message, progressCurrent, progressTotal, stageTitle);
		});
	}

	async exportStandaloneHtml(): Promise<string> {
		this.cancelIdleRelease();
		try {
			await this.ensureMapStateLoaded();
			if (!this.mapData) {
				throw new Error(t(this.settings.locale).search_not_built);
			}
			const pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/knowledge-topography`;
			const htmlPath = `${pluginDir}/knowledge_map.html`;
			const mapData = this.mapData;
			mapData.links = this.resolveLinksForPoints(mapData.points, mapData.links);
			const standaloneHtml = HtmlMapGenerator.generate({
				vaultName: this.app.vault.getName(),
				initialStyle: this.settings.currentTheme,
				mapData,
				showTimeSlider: this.settings.showTimeSlider,
				locale: resolveLocale(this.settings.locale),
				initialViewMode: this.settings.defaultViewMode,
				initialWikilinksVisible: this.settings.defaultShowWikilinks,
			initialSearchCollapsed: this.settings.defaultSearchCollapsed,
			initialHudHidden: this.settings.defaultHudHidden,
			initialToolbarCollapsed: this.settings.defaultToolbarCollapsed,
			initialCamera3d: this.settings.camera3dState,
		});
		await this.app.vault.adapter.write(htmlPath, standaloneHtml);
			return htmlPath;
		} finally {
			this.scheduleIdleRelease();
		}
	}

	private async persistAndRenderMap(mapData: MapData, view: KnowledgeMapView | null): Promise<void> {
		this.mapData = mapData;
		this.mapStateLoaded = true;
		await this.saveMapState();

		if (this.statusBarItem) this.statusBarItem.setText("");
		if (view) {
			view.hideProgress();
			await view.render();
		}
	}

	private async collectClusterSamples(
		clusters: PeakCluster[],
		metaByPath?: Map<string, NoteMetadata>,
		snippetByPath?: Map<string, string>
	): Promise<ClusterSample[]> {
		const clusterSamples: ClusterSample[] = [];
		for (const c of clusters) {
			const coreNotes = [];
			for (const n of c.notes.slice(0, 10)) {
				const origin = metaByPath?.get(n.path);
				const cachedSnippet = snippetByPath?.get(n.path);
				if (cachedSnippet !== undefined && origin) {
					coreNotes.push({
						title: n.title,
						tags: origin.tags,
						snippet: cachedSnippet,
					});
					continue;
				}
				const file = origin?.file ?? this.app.vault.getAbstractFileByPath(n.path);
				if (file instanceof TFile) {
					const meta = await this.indexer.extractNoteMetadata(file);
					coreNotes.push({
						title: n.title,
						tags: meta.tags,
						snippet: meta.snippet,
					});
				} else {
					coreNotes.push({
						title: n.title,
						tags: origin?.tags ?? n.tags ?? [],
						snippet: n.snippet ?? "",
					});
				}
			}
			clusterSamples.push({
				clusterId: c.id,
				notesCount: c.notes.length,
				coreNotes,
			});
		}
		return clusterSamples;
	}

	async renameSummitsOnly(): Promise<void> {
		const i18n = t(this.settings.locale);
		if (this.isGenerating) {
			new Notice(i18n.notice_busy);
			return;
		}

		const view = this.getActiveView();
		this.cancelIdleRelease();
		this.isGenerating = true;

		try {
			await this.ensureMapStateLoaded();
			if (!this.mapData || !Array.isArray(this.mapData.clusters) || this.mapData.clusters.length === 0) {
				new Notice(i18n.notice_rename_requires_map);
				return;
			}
			const clusterSamples = await this.collectClusterSamples(this.mapData.clusters);

			const synthResult = await this.runSummitSynthesis(
				clusterSamples,
				view,
				i18n.stage_rename_peaks,
				0,
				0
			);

			if (synthResult.failureCategory === "cancelled" || !this.isGenerating) {
				return;
			}

			for (const cluster of this.mapData.clusters) {
				if (synthResult.domains.has(cluster.id)) {
					cluster.domain = synthResult.domains.get(cluster.id)!;
				}
			}

			await this.persistAndRenderMap(this.mapData, view);

			const elapsedSec = (synthResult.totalMs / 1000).toFixed(1);
			const locale = resolveLocale(this.settings.locale);
			if (synthResult.source === "llm") {
				new Notice(
					i18n.notice_rename_ok(
						this.mapData.clusters.length,
						synthResult.model || this.settings.llmModelName || "LLM",
						elapsedSec
					),
					6000
				);
			} else if (synthResult.failureCategory === "not-configured") {
				new Notice(
					i18n.notice_rename_ok(
						this.mapData.clusters.length,
						locale === "en" ? "Local TF-IDF" : "本地语义兜底",
						elapsedSec
					),
					6000
				);
			} else {
				const reason = synthResult.failureMessage || synthResult.failureCategory || "unknown";
				new Notice(i18n.notice_rename_fallback(reason), 10000);
			}
		} catch (err: unknown) {
			if (!this.isGenerating) return;
			const errMsg = err instanceof Error ? err.message : String(err);
			console.error("[Knowledge Map] 山峰重命名失败:", err);
			if (this.statusBarItem) this.statusBarItem.setText("");
			if (view) view.hideProgress();
			new Notice(`❌ ${errMsg}`, 8000);
		} finally {
			this.isGenerating = false;
			this.scheduleIdleRelease();
		}
	}

	async generateMap(forceFullRebuild = false): Promise<void> {
		const i18n = t(this.settings.locale);
		if (this.isGenerating) {
			new Notice(i18n.notice_busy);
			return;
		}
		const view = this.getActiveView();
		this.cancelIdleRelease();
		this.isGenerating = true;

		try {
			await this.ensureCacheLoaded();
			if (this.statusBarItem) this.statusBarItem.setText("🗺️ 知识地图: 正在扫描笔记...");
			const allMetas = this.indexer.scanMetadata((curr, total, msg) => {
				if (view) view.showProgress(msg, curr, total, "阶段 1/4 · 笔记扫描");
				if (this.statusBarItem) this.statusBarItem.setText(`🗺️ 知识地图: 正在扫描笔记 (${curr}/${total})`);
			});
			if (allMetas.length < 3) {
				new Notice("有效笔记不足（至少需 3 篇），无法构建语义地貌图。");
				if (view) {
					view.hideProgress();
					view.showEmptyState();
				}
				if (this.statusBarItem) this.statusBarItem.setText("");
				return;
			}

			const profileKey = buildEmbeddingProfileKey(this.settings);
			const profileCheck = this.cacheManager.ensureProfile(profileKey);
			if (profileCheck.reset && profileCheck.previousCount > 0) {
				new Notice(i18n.notice_cache_auto_reset, 6000);
			}
			const metaByPath = new Map<string, NoteMetadata>();
			for (const meta of allMetas) {
				metaByPath.set(meta.path, meta);
			}
			const allowedPaths = new Set<string>(metaByPath.keys());
			const prunedCount = this.cacheManager.pruneMissingPaths(allowedPaths);
			let cacheDirty = profileCheck.reset || prunedCount > 0;

			const metasToCompute: NoteMetadata[] = [];
			for (const meta of allMetas) {
				if (!this.cacheManager.hasValid(meta.path, meta.mtime, profileKey)) {
					metasToCompute.push(meta);
				}
			}

			const snippetByPath = new Map<string, string>();
			const emptyPaths = new Set<string>();
			const changedPaths = new Set<string>();
			let skippedUnreadableCount = 0;

			if (metasToCompute.length > 0) {
				const notesToCompute = await this.indexer.readSnippetsForNotes(
					metasToCompute,
					(curr, total, msg) => {
						if (view) view.showProgress(msg, curr, total, "阶段 1/4 · 读取变更笔记");
						if (this.statusBarItem) {
							this.statusBarItem.setText(`🗺️ 知识地图: 读取变更笔记 (${curr}/${total})`);
						}
					}
				);
				skippedUnreadableCount += this.indexer.getLastReadErrors().length;
				if (!this.isGenerating) return;

				const nonEmptyPaths = new Set<string>();
				for (const note of notesToCompute) {
					nonEmptyPaths.add(note.path);
					snippetByPath.set(note.path, note.contentSnippet);
				}
				for (const meta of metasToCompute) {
					if (!nonEmptyPaths.has(meta.path)) {
						emptyPaths.add(meta.path);
						allowedPaths.delete(meta.path);
						if (this.cacheManager.getMeta(meta.path)) {
							this.cacheManager.remove(meta.path);
							cacheDirty = true;
						}
					}
				}

				if (notesToCompute.length > 0) {
					const computedMap = await this.embeddingService.computeEmbeddings(
						notesToCompute,
						(curr, total, msg) => {
							if (view) view.showProgress(msg, curr, total, "阶段 2/4 · 向量提取与本地推理");
							if (this.statusBarItem) {
								this.statusBarItem.setText(`🗺️ 知识地图: 向量计算 (${curr}/${total})`);
							}
						}
					);
					if (!this.isGenerating) return;

					let batchDim: number | null = null;
					const validComputed = new Map<string, number[]>();
					for (const [path, vec] of computedMap.entries()) {
						if (!isValidEmbeddingVector(vec)) {
							throw new Error(`模型返回了无效向量（${path}），请检查嵌入配置。`);
						}
						if (batchDim === null) {
							batchDim = vec.length;
						} else if (vec.length !== batchDim) {
							throw new Error(
								`单次计算返回了混合向量维度（${batchDim} 与 ${vec.length}），请检查嵌入配置。`
							);
						}
						validComputed.set(path, vec);
					}

					const existingDim = this.cacheManager.getDimension();
					if (batchDim !== null && existingDim !== null && batchDim !== existingDim) {
						this.cacheManager.resetForProfile(profileKey);
						new Notice(i18n.notice_cache_auto_reset, 6000);
						const remainingMetas = allMetas.filter(
							(m) => !validComputed.has(m.path) && !emptyPaths.has(m.path)
						);
						if (remainingMetas.length > 0) {
							const remainingNotes = await this.indexer.readSnippetsForNotes(
								remainingMetas,
								(curr, total, msg) => {
									if (view) view.showProgress(msg, curr, total, "阶段 1/4 · 读取全部笔记");
									if (this.statusBarItem) {
										this.statusBarItem.setText(`🗺️ 知识地图: 读取笔记 (${curr}/${total})`);
									}
								}
							);
							skippedUnreadableCount += this.indexer.getLastReadErrors().length;
							if (!this.isGenerating) return;

							const remainingNonEmpty = new Set<string>();
							for (const note of remainingNotes) {
								remainingNonEmpty.add(note.path);
								snippetByPath.set(note.path, note.contentSnippet);
							}
							for (const meta of remainingMetas) {
								if (!remainingNonEmpty.has(meta.path)) {
									emptyPaths.add(meta.path);
									allowedPaths.delete(meta.path);
								}
							}

							if (remainingNotes.length > 0) {
								const remainingMap = await this.embeddingService.computeEmbeddings(
									remainingNotes,
									(curr, total, msg) => {
										if (view) view.showProgress(msg, curr, total, "阶段 2/4 · 向量提取与本地推理");
										if (this.statusBarItem) {
											this.statusBarItem.setText(`🗺️ 知识地图: 向量计算 (${curr}/${total})`);
										}
									}
								);
								if (!this.isGenerating) return;
								for (const [path, vec] of remainingMap.entries()) {
									if (!isValidEmbeddingVector(vec)) {
										throw new Error(`模型返回了无效向量（${path}），请检查嵌入配置。`);
									}
									if (vec.length !== batchDim) {
										throw new Error(
											`重算返回了混合向量维度（${batchDim} 与 ${vec.length}），请检查嵌入配置。`
										);
									}
									validComputed.set(path, vec);
								}
							}
						}
					}

					for (const [path, vec] of validComputed.entries()) {
						const targetMeta = metaByPath.get(path);
						if (targetMeta) {
							changedPaths.add(path);
							this.cacheManager.set(path, {
								path,
								title: targetMeta.title,
								folder: targetMeta.folder,
								mtime: targetMeta.mtime,
								ctime: targetMeta.ctime,
								vector: vec,
							});
						}
					}
					cacheDirty = true;
				}
			}

			const precisionChanged =
				this.cacheManager.size() > 0 &&
				this.cacheManager.getPrecision() !== this.settings.cachePrecision;
			if (cacheDirty || precisionChanged) {
				await this.cacheManager.save(this.settings.cachePrecision);
			}

			if (!forceFullRebuild) {
				await this.ensureMapStateLoaded();
			}
			const previousMapData = forceFullRebuild ? null : this.mapData;

			let mapData: ComputeMapResult;
			let includedCount = 0;
			let cachedForCompute: CachedEmbedding[] | null = null;
			const spatialController = new AbortController();
			this.spatialAbortController = spatialController;
			try {
				cachedForCompute = (await this.cacheManager.loadVectorsForCompute(allowedPaths)).map((c) => {
					const meta = metaByPath.get(c.path);
					return {
						...c,
						ctime: meta?.ctime || c.ctime || meta?.mtime || c.mtime,
						folder: meta?.folder || c.folder || "/",
					};
				});
				includedCount = cachedForCompute.length;

				if (includedCount < 3) {
					if (skippedUnreadableCount > 0 || emptyPaths.size > 0) {
						throw new Error(
							`有效笔记不足（仅 ${includedCount} 篇有效，跳过 ${skippedUnreadableCount} 篇不可读笔记、${emptyPaths.size} 篇空白笔记），至少需要 3 篇。`
						);
					}
					throw new Error("计算后有效向量不足，请检查嵌入配置。");
				}
				if (!this.isGenerating) return;

				if (this.statusBarItem) this.statusBarItem.setText("🗺️ 知识地图: 正在计算地貌等高线...");
				if (view) view.showProgress("正在进行 2D 空间布局与等高线拟合...", 80, 100, "阶段 3/4 · 空间拓扑与地貌计算");
				mapData = await this.spatialComputer.computeMapDataAsync(
					cachedForCompute,
					this.settings.contourLevels,
					{
						previousMapData,
						changedPaths,
						forceFullRebuild,
						signal: spatialController.signal,
						onProgress: (pct, msg) => {
							if (!this.isGenerating) return;
							const mapped = Math.min(94, 78 + Math.round((pct / 100) * 16));
							if (view) view.showProgress(msg, mapped, 100, "阶段 3/4 · 空间拓扑与地貌计算");
							if (this.statusBarItem) this.statusBarItem.setText(`🗺️ 知识地图: ${msg}`);
						},
					}
				);
				if (!this.isGenerating) return;
			} finally {
				if (this.spatialAbortController === spatialController) {
					this.spatialAbortController = null;
				}
				cachedForCompute = null;
				this.cacheManager.releaseVectors();
			}
			mapData.links = this.extractVaultLinks(mapData.points);

			const canReuseSummitNames =
				mapData.layoutMode === "incremental" &&
				Boolean(previousMapData && previousMapData.clusters.length > 0) &&
				hasReusableClusterNames(mapData.clusters);

			const skippedSuffix =
				skippedUnreadableCount > 0 ? i18n.notice_skipped_unreadable(skippedUnreadableCount) : "";

			if (canReuseSummitNames) {
				await this.persistAndRenderMap(mapData, view);
				new Notice(`${i18n.notice_map_ok_incremental(includedCount)}${skippedSuffix}`);
				return;
			}

			const clusterSamples = await this.collectClusterSamples(
				mapData.clusters,
				metaByPath,
				snippetByPath
			);

			const synthResult = await this.runSummitSynthesis(
				clusterSamples,
				view,
				`阶段 4/4 · ${i18n.stage_peaks}`,
				95,
				100
			);
			if (synthResult.failureCategory === "cancelled" || !this.isGenerating) {
				return;
			}
			for (const cluster of mapData.clusters) {
				if (synthResult.domains.has(cluster.id)) {
					cluster.domain = synthResult.domains.get(cluster.id)!;
				}
			}

			// Generate standalone HTML and save state
			await this.persistAndRenderMap(mapData, view);

			if (synthResult.source === "llm" || synthResult.failureCategory === "not-configured") {
				new Notice(`✅ 知识地图生成成功！共收录 ${includedCount} 篇笔记。${skippedSuffix}`);
			} else if (synthResult.source === "partial-fallback") {
				const reason = synthResult.failureMessage || synthResult.failureCategory || "unknown";
				new Notice(
					`${i18n.notice_map_ok_llm_partial(includedCount, synthResult.fallbackCount, reason)}${skippedSuffix}`,
					9000
				);
			} else {
				const reason = synthResult.failureMessage || synthResult.failureCategory || "unknown";
				new Notice(`${i18n.notice_map_ok_llm_fallback(includedCount, reason)}${skippedSuffix}`, 10000);
			}
		} catch (err: unknown) {
			if (!this.isGenerating) return;
			const errMsg = err instanceof Error ? err.message : String(err);
			const errStack = err instanceof Error ? err.stack : "";
			this.lastErrorStack = errStack || errMsg;
			console.error("[Knowledge Map] 生成地图失败:", err, errStack);
			if (this.statusBarItem) this.statusBarItem.setText("");
			new Notice(`❌ 生成失败: ${errMsg}`, 8000);
			if (view) {
				view.showError(errMsg);
			}
		} finally {
			this.isGenerating = false;
			this.scheduleIdleRelease();
		}
	}
}

