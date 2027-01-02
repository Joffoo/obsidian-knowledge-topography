import { createDomEl } from "./dom";
import { renderHillshadePixels } from "./hillshade";
import { ContourPath, ContourPaths, extractContours } from "./marchingSquares";
import { SpatialGrid } from "./spatialGrid";
import {
	ProjectedPoint,
	Range2D,
	RendererLink,
	RendererPoint,
	RendererTheme,
	SearchResultEntry,
} from "./types";

export interface Canvas2DOptions {
	container: HTMLElement;
	allPoints: RendererPoint[];
	allLinks: RendererLink[];
	uniqueFolders: string[];
	gridBounds: [number, number];
	initialDensityGrid: ArrayLike<number>[];
	initialTheme: RendererTheme;
	pathCoordMap: Map<string, RendererPoint>;
	normalizePath: (p: string | undefined | null) => string;
	isHubNode: (pt: RendererPoint) => boolean;
	getNodeMarkerSize: (pt: RendererPoint) => number;
	getWikilinksLineColor: (theme: RendererTheme, dimmed: boolean) => string;
	spatialGrid: SpatialGrid<RendererPoint>;
	onViewChange?: () => void;
	onHoverChange?: (pt: RendererPoint | null, sx: number, sy: number) => void;
	onNoteClick?: (pt: RendererPoint) => void;
	onResetView?: () => void;
}

interface DeduplicatedEdge {
	p1: RendererPoint;
	p2: RendererPoint;
	normS: string;
	normT: string;
	cx: number;
	cy: number;
}

interface DragState {
	pointerId: number;
	startX: number;
	startY: number;
	startXr0: number;
	startXr1: number;
	startYr0: number;
	startYr1: number;
	moved: boolean;
	downHit: RendererPoint | null;
}

const HILLSHADE_SIZE = 280;
const DRAG_THRESHOLD_PX = 5;
const MIN_SPAN = 0.04;
const MAX_SPAN_FACTOR = 1.85;

function parseRgbToRgba(rgb: string, alpha: number): string {
	return `rgba(${rgb}, ${alpha})`;
}

function hexOrCssWithAlpha(color: string, alpha: number): string {
	const raw = String(color || "").trim();
	if (raw.startsWith("#")) {
		const hex = raw.slice(1);
		const norm =
			hex.length === 3
				? hex
						.split("")
						.map((c) => c + c)
						.join("")
				: hex;
		if (norm.length === 6) {
			const r = parseInt(norm.slice(0, 2), 16);
			const g = parseInt(norm.slice(2, 4), 16);
			const b = parseInt(norm.slice(4, 6), 16);
			if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
				return `rgba(${r}, ${g}, ${b}, ${alpha})`;
			}
		}
	}
	return raw;
}

export class Canvas2DRenderer {
	private readonly container: HTMLElement;
	private readonly ownerDoc: Document;
	private readonly terrainCanvas: HTMLCanvasElement;
	private readonly fgCanvas: HTMLCanvasElement;
	private readonly terrainCtx: CanvasRenderingContext2D;
	private readonly fgCtx: CanvasRenderingContext2D;
	private readonly offscreenCanvas: HTMLCanvasElement;
	private readonly offscreenCtx: CanvasRenderingContext2D;
	private hillshadeImageData: ImageData | null = null;

	private readonly allPoints: RendererPoint[];
	private readonly pointFolderIdx: Int16Array;
	private readonly pointMarkerRadius: Float32Array;
	private readonly pointNormPath: string[];
	private readonly pointIsHub: Uint8Array;
	private readonly hubIndices: number[];
	private readonly edges: DeduplicatedEdge[];
	private readonly uniqueFolders: string[];
	private readonly gridBounds: [number, number];
	private readonly pathCoordMap: Map<string, RendererPoint>;
	private readonly normalizePath: (p: string | undefined | null) => string;
	private readonly getWikilinksLineColor: (theme: RendererTheme, dimmed: boolean) => string;
	private readonly spatialGrid: SpatialGrid<RendererPoint>;
	private readonly onViewChange?: () => void;
	private readonly onHoverChange?: (pt: RendererPoint | null, sx: number, sy: number) => void;
	private readonly onNoteClick?: (pt: RendererPoint) => void;
	private readonly onResetView?: () => void;

	private densityGrid: ArrayLike<number>[];
	private theme: RendererTheme;
	private visiblePathSet: Set<string> | null = null;
	private wikilinksVisible = false;
	private searchResults: SearchResultEntry[] | null = null;
	private searchSelectedIdx = 0;
	private selectedNotePath: string | null = null;
	private hoveredNotePath: string | null = null;

	private xRange: [number, number];
	private yRange: [number, number];
	private viewW = 1;
	private viewH = 1;
	private dpr = 1;

	private contours: ContourPaths = { minor: [], major: [] };
	private contourCache = new Map<string, ContourPaths>();
	private contourGridId = 0;
	private initialGridRef: ArrayLike<number>[];
	private hillshadeDirty = true;
	private contoursDirty = true;
	private terrainDirty = true;
	private fgDirty = true;
	private rafId: number | null = null;
	private animRaf: number | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private dragState: DragState | null = null;
	private suppressDblClickUntil = 0;
	private disposed = false;

	private cachedVisibleEdges: DeduplicatedEdge[] | null = null;
	private cachedEdgeFilterKey: Set<string> | null | "unset" = "unset";

	constructor(options: Canvas2DOptions) {
		this.container = options.container;
		this.ownerDoc = options.container.ownerDocument || document;
		this.allPoints = options.allPoints;
		this.uniqueFolders = options.uniqueFolders;
		this.gridBounds = [options.gridBounds[0], options.gridBounds[1]];
		this.initialGridRef = options.initialDensityGrid;
		this.densityGrid = options.initialDensityGrid;
		this.theme = options.initialTheme;
		this.pathCoordMap = options.pathCoordMap;
		this.normalizePath = options.normalizePath;
		this.getWikilinksLineColor = options.getWikilinksLineColor;
		this.spatialGrid = options.spatialGrid;
		this.onViewChange = options.onViewChange;
		this.onHoverChange = options.onHoverChange;
		this.onNoteClick = options.onNoteClick;
		this.onResetView = options.onResetView;

		this.xRange = [this.gridBounds[0], this.gridBounds[1]];
		this.yRange = [this.gridBounds[0], this.gridBounds[1]];

		const folderIndexMap = new Map<string, number>();
		for (let i = 0; i < this.uniqueFolders.length; i++) {
			folderIndexMap.set(this.uniqueFolders[i], i);
		}
		const n = this.allPoints.length;
		this.pointFolderIdx = new Int16Array(n);
		this.pointMarkerRadius = new Float32Array(n);
		this.pointNormPath = new Array<string>(n);
		this.pointIsHub = new Uint8Array(n);
		this.hubIndices = [];
		for (let i = 0; i < n; i++) {
			const pt = this.allPoints[i];
			const fIdx = folderIndexMap.get(pt.folder || "/");
			this.pointFolderIdx[i] = fIdx !== undefined ? fIdx : 0;
			this.pointMarkerRadius[i] = options.getNodeMarkerSize(pt) * 0.5;
			this.pointNormPath[i] = options.normalizePath(pt.path);
			if (options.isHubNode(pt)) {
				this.pointIsHub[i] = 1;
				this.hubIndices.push(i);
			}
		}

		this.edges = [];
		const seenEdges = new Set<string>();
		for (let i = 0; i < options.allLinks.length; i++) {
			const l = options.allLinks[i];
			const ns = options.normalizePath(l.s);
			const nt = options.normalizePath(l.t);
			if (!ns || !nt || ns === nt) continue;
			const key = ns < nt ? `${ns}::${nt}` : `${nt}::${ns}`;
			if (seenEdges.has(key)) continue;
			seenEdges.add(key);
			const p1 = options.pathCoordMap.get(ns);
			const p2 = options.pathCoordMap.get(nt);
			if (!p1 || !p2) continue;
			const dx = p2.x - p1.x;
			const dy = p2.y - p1.y;
			const dist = Math.hypot(dx, dy);
			if (dist < 0.0001) continue;
			const curveAmp = Math.min(0.06, dist * 0.15);
			const nx = -dy / dist;
			const ny = dx / dist;
			const sign = p1.x + p1.y <= p2.x + p2.y ? 1 : -1;
			this.edges.push({
				p1,
				p2,
				normS: ns,
				normT: nt,
				cx: (p1.x + p2.x) * 0.5 + nx * curveAmp * sign,
				cy: (p1.y + p2.y) * 0.5 + ny * curveAmp * sign,
			});
		}

		this.container.innerHTML = "";
		this.terrainCanvas = createDomEl(this.ownerDoc, "canvas");
		this.terrainCanvas.className = "km-2d-layer km-2d-terrain-canvas";
		this.terrainCanvas.setAttribute("aria-hidden", "true");
		this.fgCanvas = createDomEl(this.ownerDoc, "canvas");
		this.fgCanvas.className = "km-2d-layer km-2d-fg-canvas";
		this.container.appendChild(this.terrainCanvas);
		this.container.appendChild(this.fgCanvas);

		const tCtx = this.terrainCanvas.getContext("2d", { alpha: false });
		const fCtx = this.fgCanvas.getContext("2d");
		if (!tCtx || !fCtx) {
			throw new Error("Canvas 2D context unavailable");
		}
		this.terrainCtx = tCtx;
		this.fgCtx = fCtx;

		this.offscreenCanvas = createDomEl(this.ownerDoc, "canvas");
		this.offscreenCanvas.width = HILLSHADE_SIZE;
		this.offscreenCanvas.height = HILLSHADE_SIZE;
		const oCtx = this.offscreenCanvas.getContext("2d");
		if (!oCtx) {
			throw new Error("Offscreen Canvas 2D context unavailable");
		}
		this.offscreenCtx = oCtx;

		this.updateSize();
		this.bindEvents();
		this.flushRender();
	}

	private bindEvents(): void {
		this.fgCanvas.addEventListener("pointerdown", this.handlePointerDown);
		this.fgCanvas.addEventListener("pointermove", this.handleHoverMove);
		this.fgCanvas.addEventListener("pointerleave", this.handlePointerLeave);
		this.fgCanvas.addEventListener("wheel", this.handleWheel, { passive: false });
		this.fgCanvas.addEventListener("dblclick", this.handleDoubleClick);
		window.addEventListener("pointermove", this.handleDragMove);
		window.addEventListener("pointerup", this.handlePointerUp);
		window.addEventListener("pointercancel", this.handlePointerUp);
		window.addEventListener("resize", this.handleResize);

		if (typeof ResizeObserver !== "undefined") {
			this.resizeObserver = new ResizeObserver(() => {
				this.handleResize();
			});
			this.resizeObserver.observe(this.container);
		}
	}

	private handleResize = (): void => {
		if (this.disposed) return;
		if (this.updateSize()) {
			this.terrainDirty = true;
			this.fgDirty = true;
			this.flushRender();
			if (this.onViewChange) this.onViewChange();
		}
	};

	private updateSize(): boolean {
		const rect = this.container.getBoundingClientRect();
		const w = Math.max(1, Math.round(rect.width || this.container.clientWidth || window.innerWidth));
		const h = Math.max(1, Math.round(rect.height || this.container.clientHeight || window.innerHeight));
		const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
		if (w === this.viewW && h === this.viewH && nextDpr === this.dpr && this.terrainCanvas.width > 0) {
			return false;
		}
		this.viewW = w;
		this.viewH = h;
		this.dpr = nextDpr;
		const pxW = Math.round(w * nextDpr);
		const pxH = Math.round(h * nextDpr);
		this.terrainCanvas.width = pxW;
		this.terrainCanvas.height = pxH;
		this.fgCanvas.width = pxW;
		this.fgCanvas.height = pxH;
		this.terrainCtx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);
		this.fgCtx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);
		return true;
	}

	private d2pX(x: number): number {
		const span = this.xRange[1] - this.xRange[0] || 1;
		return ((x - this.xRange[0]) / span) * this.viewW;
	}

	private d2pY(y: number): number {
		const span = this.yRange[1] - this.yRange[0] || 1;
		return ((this.yRange[1] - y) / span) * this.viewH;
	}

	private p2dX(sx: number): number {
		return this.xRange[0] + (sx / this.viewW) * (this.xRange[1] - this.xRange[0]);
	}

	private p2dY(sy: number): number {
		return this.yRange[1] - (sy / this.viewH) * (this.yRange[1] - this.yRange[0]);
	}

	private pickAtLocal(lx: number, ly: number): { pt: RendererPoint; sx: number; sy: number } | null {
		const xSpan = this.xRange[1] - this.xRange[0];
		const ySpan = this.yRange[1] - this.yRange[0];
		if (xSpan <= 0 || ySpan <= 0 || this.viewW <= 0 || this.viewH <= 0) return null;
		const dx = this.p2dX(lx);
		const dy = this.p2dY(ly);
		const maxPx = 14;
		const halfW = (maxPx / this.viewW) * xSpan;
		const halfH = (maxPx / this.viewH) * ySpan;

		let bestPt: RendererPoint | null = null;
		let bestSx = 0;
		let bestSy = 0;
		let bestScore = Infinity;
		const visSet = this.visiblePathSet;

		this.spatialGrid.queryInRect(dx, dy, halfW, halfH, (pt, idx) => {
			if (visSet && !visSet.has(this.pointNormPath[idx])) return;
			const sx = this.d2pX(pt.x);
			const sy = this.d2pY(pt.y);
			const dist = Math.hypot(sx - lx, sy - ly);
			const hitR = Math.max(9.5, this.pointMarkerRadius[idx] + 5.5);
			if (dist > hitR) return;
			const score = dist - (this.pointIsHub[idx] ? 1.2 : 0);
			if (score < bestScore) {
				bestScore = score;
				bestPt = pt;
				bestSx = sx;
				bestSy = sy;
			}
		});

		if (!bestPt) return null;
		return { pt: bestPt, sx: bestSx, sy: bestSy };
	}

	private handlePointerDown = (e: PointerEvent): void => {
		if (this.disposed || e.button !== 0) return;
		this.cancelAnimation();
		const rect = this.fgCanvas.getBoundingClientRect();
		const hit = this.pickAtLocal(e.clientX - rect.left, e.clientY - rect.top);
		this.dragState = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			startXr0: this.xRange[0],
			startXr1: this.xRange[1],
			startYr0: this.yRange[0],
			startYr1: this.yRange[1],
			moved: false,
			downHit: hit ? hit.pt : null,
		};
	};

	private handleHoverMove = (e: PointerEvent): void => {
		if (this.disposed || this.dragState) return;
		const rect = this.fgCanvas.getBoundingClientRect();
		const hit = this.pickAtLocal(e.clientX - rect.left, e.clientY - rect.top);
		if (hit) {
			this.container.classList.add("is-hovering-note");
			if (this.onHoverChange) this.onHoverChange(hit.pt, hit.sx, hit.sy);
		} else {
			this.container.classList.remove("is-hovering-note");
			if (this.hoveredNotePath !== null && this.onHoverChange) {
				this.onHoverChange(null, 0, 0);
			}
		}
	};

	private handleDragMove = (e: PointerEvent): void => {
		if (!this.dragState || e.pointerId !== this.dragState.pointerId || this.disposed) return;
		const dxPx = e.clientX - this.dragState.startX;
		const dyPx = e.clientY - this.dragState.startY;
		if (!this.dragState.moved) {
			if (Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD_PX) return;
			this.dragState.moved = true;
			this.container.classList.add("is-dragging");
			this.container.classList.remove("is-hovering-note");
			if (this.onHoverChange) this.onHoverChange(null, 0, 0);
		}
		const xSpan = this.dragState.startXr1 - this.dragState.startXr0;
		const ySpan = this.dragState.startYr1 - this.dragState.startYr0;
		const dX = -(dxPx / this.viewW) * xSpan;
		const dY = (dyPx / this.viewH) * ySpan;
		this.xRange[0] = this.dragState.startXr0 + dX;
		this.xRange[1] = this.dragState.startXr1 + dX;
		this.yRange[0] = this.dragState.startYr0 + dY;
		this.yRange[1] = this.dragState.startYr1 + dY;
		this.terrainDirty = true;
		this.fgDirty = true;
		this.scheduleRender();
		if (this.onViewChange) this.onViewChange();
	};

	private handlePointerUp = (e: PointerEvent): void => {
		if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
		const state = this.dragState;
		this.dragState = null;
		this.container.classList.remove("is-dragging");
		if (state.moved) return;
		const rect = this.fgCanvas.getBoundingClientRect();
		const hit = this.pickAtLocal(e.clientX - rect.left, e.clientY - rect.top);
		const target = hit ? hit.pt : state.downHit;
		if (target && this.onNoteClick) {
			this.suppressDblClickUntil = performance.now() + 360;
			this.onNoteClick(target);
		}
	};

	private handlePointerLeave = (): void => {
		if (this.dragState) return;
		this.container.classList.remove("is-hovering-note");
		if (this.onHoverChange) this.onHoverChange(null, 0, 0);
	};

	private handleWheel = (e: WheelEvent): void => {
		if (this.disposed) return;
		e.preventDefault();
		this.cancelAnimation();
		if (this.onHoverChange) this.onHoverChange(null, 0, 0);

		const rect = this.fgCanvas.getBoundingClientRect();
		const lx = e.clientX - rect.left;
		const ly = e.clientY - rect.top;
		const fx = lx / this.viewW;
		const fy = ly / this.viewH;

		const curXSpan = this.xRange[1] - this.xRange[0];
		const curYSpan = this.yRange[1] - this.yRange[0];
		const baseSpan = this.gridBounds[1] - this.gridBounds[0] || 1;
		const maxSpan = baseSpan * MAX_SPAN_FACTOR;
		const zoomFactor = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.0012)));

		const nextXSpan = Math.max(MIN_SPAN, Math.min(maxSpan, curXSpan * zoomFactor));
		const nextYSpan = Math.max(MIN_SPAN, Math.min(maxSpan, curYSpan * zoomFactor));

		const anchorX = this.xRange[0] + fx * curXSpan;
		const anchorY = this.yRange[1] - fy * curYSpan;

		this.xRange[0] = anchorX - fx * nextXSpan;
		this.xRange[1] = this.xRange[0] + nextXSpan;
		this.yRange[1] = anchorY + fy * nextYSpan;
		this.yRange[0] = this.yRange[1] - nextYSpan;

		this.terrainDirty = true;
		this.fgDirty = true;
		this.scheduleRender();
		if (this.onViewChange) this.onViewChange();
	};

	private handleDoubleClick = (e: MouseEvent): void => {
		if (this.disposed) return;
		if (performance.now() < this.suppressDblClickUntil) return;
		const rect = this.fgCanvas.getBoundingClientRect();
		if (this.pickAtLocal(e.clientX - rect.left, e.clientY - rect.top)) return;
		if (this.onResetView) {
			this.onResetView();
		} else {
			this.resetView(true);
		}
	};

	private cancelAnimation(): void {
		if (this.animRaf !== null) {
			cancelAnimationFrame(this.animRaf);
			this.animRaf = null;
		}
	}

	private scheduleRender(): void {
		if (this.rafId !== null || this.disposed) return;
		this.rafId = window.requestAnimationFrame(() => {
			this.rafId = null;
			this.flushRender();
		});
	}

	private rebuildHillshade(): void {
		this.hillshadeDirty = false;
		if (!this.densityGrid || this.densityGrid.length < 3 || !this.densityGrid[0]) {
			this.offscreenCtx.clearRect(0, 0, HILLSHADE_SIZE, HILLSHADE_SIZE);
			return;
		}
		if (!this.hillshadeImageData) {
			this.hillshadeImageData = this.offscreenCtx.createImageData(HILLSHADE_SIZE, HILLSHADE_SIZE);
		}
		renderHillshadePixels(this.densityGrid, this.theme, this.hillshadeImageData.data, HILLSHADE_SIZE);
		this.offscreenCtx.putImageData(this.hillshadeImageData, 0, 0);
	}

	private rebuildContours(): void {
		this.contoursDirty = false;
		const levels = Math.max(8, this.theme.contour_levels || 24);
		const every = Math.max(2, this.theme.major_contour_every || 5);
		const isInitial = this.densityGrid === this.initialGridRef;
		const cacheKey = isInitial ? `init:${levels}:${every}` : `dyn:${this.contourGridId}:${levels}:${every}`;
		const cached = this.contourCache.get(cacheKey);
		if (cached) {
			this.contours = cached;
			return;
		}
		const computed = extractContours(this.densityGrid, this.gridBounds, levels, every);
		if (isInitial) {
			this.contourCache.set(cacheKey, computed);
		}
		this.contours = computed;
	}

	private strokeContours(
		ctx: CanvasRenderingContext2D,
		paths: ContourPath[],
		color: string,
		lineWidth: number
	): void {
		if (paths.length === 0) return;
		const w = this.viewW;
		const h = this.viewH;
		const x0 = this.xRange[0];
		const x1 = this.xRange[1];
		const y0 = this.yRange[0];
		const y1 = this.yRange[1];
		const sxScale = w / (x1 - x0 || 1);
		const syScale = h / (y1 - y0 || 1);
		const padDataX = 4 / Math.abs(sxScale);
		const padDataY = 4 / Math.abs(syScale);
		const visMinX = Math.min(x0, x1) - padDataX;
		const visMaxX = Math.max(x0, x1) + padDataX;
		const visMinY = Math.min(y0, y1) - padDataY;
		const visMaxY = Math.max(y0, y1) + padDataY;

		ctx.beginPath();
		let drewAny = false;
		for (let p = 0; p < paths.length; p++) {
			const path = paths[p];
			if (
				path.maxX < visMinX ||
				path.minX > visMaxX ||
				path.maxY < visMinY ||
				path.minY > visMaxY
			) {
				continue;
			}
			const c = path.curves;
			if (c.length < 8) continue;
			ctx.moveTo((c[0] - x0) * sxScale, (y1 - c[1]) * syScale);
			for (let i = 2; i < c.length; i += 6) {
				ctx.bezierCurveTo(
					(c[i] - x0) * sxScale,
					(y1 - c[i + 1]) * syScale,
					(c[i + 2] - x0) * sxScale,
					(y1 - c[i + 3]) * syScale,
					(c[i + 4] - x0) * sxScale,
					(y1 - c[i + 5]) * syScale
				);
			}
			if (path.closed) {
				ctx.closePath();
			}
			drewAny = true;
		}
		if (!drewAny) return;
		ctx.strokeStyle = color;
		ctx.lineWidth = lineWidth;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		ctx.stroke();
	}

	private drawTerrain(): void {
		if (this.hillshadeDirty) this.rebuildHillshade();
		if (this.contoursDirty) this.rebuildContours();

		const ctx = this.terrainCtx;
		ctx.fillStyle = this.theme.bg_color || "#ECE7DE";
		ctx.fillRect(0, 0, this.viewW, this.viewH);

		const bMin = this.gridBounds[0];
		const bMax = this.gridBounds[1];
		const rx = this.d2pX(bMin);
		const ry = this.d2pY(bMax);
		const rw = this.d2pX(bMax) - rx;
		const rh = this.d2pY(bMin) - ry;
		if (rw > 0 && rh > 0) {
			ctx.imageSmoothingEnabled = true;
			ctx.drawImage(this.offscreenCanvas, rx, ry, rw, rh);
		}

		const minorColor = parseRgbToRgba(
			this.theme.contour_line_rgb,
			this.theme.minor_contour_alpha || 0.14
		);
		const majorColor = parseRgbToRgba(
			this.theme.contour_line_rgb,
			this.theme.major_contour_alpha || 0.38
		);
		this.strokeContours(ctx, this.contours.minor, minorColor, this.theme.minor_contour_width || 0.42);
		this.strokeContours(ctx, this.contours.major, majorColor, this.theme.major_contour_width || 0.95);
	}

	private getVisibleEdges(): DeduplicatedEdge[] {
		if (this.cachedVisibleEdges && this.cachedEdgeFilterKey === this.visiblePathSet) {
			return this.cachedVisibleEdges;
		}
		const vis = this.visiblePathSet;
		if (!vis) {
			this.cachedVisibleEdges = this.edges;
		} else {
			const filtered: DeduplicatedEdge[] = [];
			for (let i = 0; i < this.edges.length; i++) {
				const e = this.edges[i];
				if (vis.has(e.normS) && vis.has(e.normT)) {
					filtered.push(e);
				}
			}
			this.cachedVisibleEdges = filtered;
		}
		this.cachedEdgeFilterKey = vis;
		return this.cachedVisibleEdges;
	}

	private drawForeground(): void {
		const ctx = this.fgCtx;
		const w = this.viewW;
		const h = this.viewH;
		ctx.clearRect(0, 0, w, h);

		const x0 = this.xRange[0];
		const y1 = this.yRange[1];
		const sxScale = w / (this.xRange[1] - x0 || 1);
		const syScale = h / (y1 - this.yRange[0] || 1);
		const visSet = this.visiblePathSet;
		const theme = this.theme;
		const isDark = !!theme.is_dark;
		const hasFocus = !!(this.hoveredNotePath || this.selectedNotePath);

		if (this.wikilinksVisible) {
			const edges = this.getVisibleEdges();
			if (edges.length > 0) {
				ctx.beginPath();
				const pad = 40;
				for (let i = 0; i < edges.length; i++) {
					const e = edges[i];
					const px1 = (e.p1.x - x0) * sxScale;
					const py1 = (y1 - e.p1.y) * syScale;
					const px2 = (e.p2.x - x0) * sxScale;
					const py2 = (y1 - e.p2.y) * syScale;
					if (
						(px1 < -pad && px2 < -pad) ||
						(px1 > w + pad && px2 > w + pad) ||
						(py1 < -pad && py2 < -pad) ||
						(py1 > h + pad && py2 > h + pad)
					) {
						continue;
					}
					const pcx = (e.cx - x0) * sxScale;
					const pcy = (y1 - e.cy) * syScale;
					ctx.moveTo(px1, py1);
					ctx.quadraticCurveTo(pcx, pcy, px2, py2);
				}
				ctx.strokeStyle = this.getWikilinksLineColor(theme, hasFocus);
				ctx.lineWidth = 0.75;
				ctx.stroke();
			}
		}

		if (this.hubIndices.length > 0) {
			const haloColor = isDark ? "rgba(255, 255, 255, 0.42)" : theme.accent_color;
			ctx.save();
			ctx.globalAlpha = isDark ? 0.52 : 0.42;
			ctx.strokeStyle = haloColor;
			ctx.lineWidth = 1.25;
			ctx.beginPath();
			const pad = 20;
			for (let i = 0; i < this.hubIndices.length; i++) {
				const idx = this.hubIndices[i];
				if (visSet && !visSet.has(this.pointNormPath[idx])) continue;
				const pt = this.allPoints[idx];
				const px = (pt.x - x0) * sxScale;
				const py = (y1 - pt.y) * syScale;
				if (px < -pad || px > w + pad || py < -pad || py > h + pad) continue;
				const r = this.pointMarkerRadius[idx] + 3.75;
				ctx.moveTo(px + r, py);
				ctx.arc(px, py, r, 0, Math.PI * 2);
			}
			ctx.stroke();
			ctx.restore();
		}

		const palette = theme.scatter_palette || ["#4A90E2"];
		const fCount = Math.max(1, this.uniqueFolders.length);
		const edgeColor = theme.scatter_edge_color || "none";
		const hasEdge = edgeColor !== "none" && edgeColor !== "";
		const pad = 16;

		ctx.save();
		ctx.globalAlpha = 0.92;
		if (hasEdge) {
			ctx.strokeStyle = edgeColor;
			ctx.lineWidth = 0.6;
		}
		for (let f = 0; f < fCount; f++) {
			ctx.fillStyle = palette[f % palette.length];
			ctx.beginPath();
			let drewAny = false;
			for (let i = 0; i < this.allPoints.length; i++) {
				if (this.pointFolderIdx[i] !== f) continue;
				if (visSet && !visSet.has(this.pointNormPath[i])) continue;
				const pt = this.allPoints[i];
				const px = (pt.x - x0) * sxScale;
				const py = (y1 - pt.y) * syScale;
				if (px < -pad || px > w + pad || py < -pad || py > h + pad) continue;
				const r = this.pointMarkerRadius[i];
				ctx.moveTo(px + r, py);
				ctx.arc(px, py, r, 0, Math.PI * 2);
				drewAny = true;
			}
			if (drewAny) {
				ctx.fill();
				if (hasEdge) ctx.stroke();
			}
		}
		ctx.restore();

		if (this.searchResults && this.searchResults.length > 0) {
			const accent = theme.accent_color || "#D9534F";
			const fillSel = hexOrCssWithAlpha(accent, 0.56);
			const fillNorm = hexOrCssWithAlpha(accent, 0.42);
			for (let i = 0; i < this.searchResults.length; i++) {
				const r = this.searchResults[i];
				if (!r || !r.path) continue;
				if (visSet && !visSet.has(this.normalizePath(r.path))) continue;
				const px = (r.x - x0) * sxScale;
				const py = (y1 - r.y) * syScale;
				if (px < -24 || px > w + 24 || py < -24 || py > h + 24) continue;
				const isSel = i === this.searchSelectedIdx;
				const rad = isSel ? 14 : Math.max(8, Math.round((r.similarityPercent || 50) * 0.14));
				ctx.beginPath();
				ctx.arc(px, py, rad, 0, Math.PI * 2);
				ctx.fillStyle = isSel ? fillSel : fillNorm;
				ctx.fill();
				ctx.strokeStyle = "#FFFFFF";
				ctx.lineWidth = isSel ? 2 : 1.5;
				ctx.stroke();
			}
		}

		if (this.selectedNotePath) {
			const pt = this.pathCoordMap.get(this.normalizePath(this.selectedNotePath));
			if (pt) {
				const px = (pt.x - x0) * sxScale;
				const py = (y1 - pt.y) * syScale;
				if (px >= -28 && px <= w + 28 && py >= -28 && py <= h + 28) {
					const accent = theme.accent_color || "#D9534F";
					ctx.beginPath();
					ctx.arc(px, py, 16, 0, Math.PI * 2);
					ctx.fillStyle = hexOrCssWithAlpha(accent, 0.35);
					ctx.fill();
					ctx.strokeStyle = "#FFFFFF";
					ctx.lineWidth = 2.5;
					ctx.stroke();

					ctx.beginPath();
					ctx.arc(px, py, 6, 0, Math.PI * 2);
					ctx.fillStyle = accent;
					ctx.fill();
					ctx.strokeStyle = "#FFFFFF";
					ctx.lineWidth = 2;
					ctx.stroke();
				}
			}
		}
	}

	private flushRender(): void {
		if (this.disposed) return;
		if (this.terrainDirty) {
			this.terrainDirty = false;
			this.drawTerrain();
		}
		if (this.fgDirty) {
			this.fgDirty = false;
			this.drawForeground();
		}
	}

	setDensityGrid(grid: ArrayLike<number>[]): void {
		this.densityGrid = grid;
		if (grid !== this.initialGridRef) {
			this.contourGridId++;
		}
		this.hillshadeDirty = true;
		this.contoursDirty = true;
		this.terrainDirty = true;
		this.flushRender();
	}

	setTheme(theme: RendererTheme): void {
		const prevLevels = this.theme.contour_levels;
		const prevEvery = this.theme.major_contour_every;
		this.theme = theme;
		this.hillshadeDirty = true;
		if (theme.contour_levels !== prevLevels || theme.major_contour_every !== prevEvery) {
			this.contoursDirty = true;
		}
		this.terrainDirty = true;
		this.fgDirty = true;
		this.flushRender();
	}

	setVisiblePathSet(set: Set<string> | null): void {
		this.visiblePathSet = set;
		this.cachedEdgeFilterKey = "unset";
		this.fgDirty = true;
		this.scheduleRender();
	}

	setWikilinksVisible(visible: boolean): void {
		if (this.wikilinksVisible === visible) return;
		this.wikilinksVisible = visible;
		this.fgDirty = true;
		this.scheduleRender();
	}

	setSearchState(results: SearchResultEntry[] | null, selectedIndex: number): void {
		this.searchResults = results;
		this.searchSelectedIdx = selectedIndex;
		this.fgDirty = true;
		this.scheduleRender();
	}

	setSelectedNotePath(path: string | null): void {
		this.selectedNotePath = path;
		this.fgDirty = true;
		this.scheduleRender();
	}

	setHoveredNotePath(path: string | null): void {
		if (this.hoveredNotePath === path) return;
		this.hoveredNotePath = path;
		if (this.wikilinksVisible) {
			this.fgDirty = true;
			this.scheduleRender();
		}
	}

	setRange(xRange: [number, number], yRange: [number, number], silent = false): void {
		this.cancelAnimation();
		this.xRange[0] = xRange[0];
		this.xRange[1] = xRange[1];
		this.yRange[0] = yRange[0];
		this.yRange[1] = yRange[1];
		this.terrainDirty = true;
		this.fgDirty = true;
		this.scheduleRender();
		if (!silent && this.onViewChange) this.onViewChange();
	}

	animateRangeTo(
		targetX: [number, number],
		targetY: [number, number],
		durationMs = 420
	): void {
		this.cancelAnimation();
		const sX0 = this.xRange[0];
		const sX1 = this.xRange[1];
		const sY0 = this.yRange[0];
		const sY1 = this.yRange[1];
		const startTs = performance.now();

		const step = (now: number): void => {
			if (this.disposed) return;
			const rawT = Math.min(1, (now - startTs) / durationMs);
			const ease = 1 - Math.pow(1 - rawT, 3);
			this.xRange[0] = sX0 + (targetX[0] - sX0) * ease;
			this.xRange[1] = sX1 + (targetX[1] - sX1) * ease;
			this.yRange[0] = sY0 + (targetY[0] - sY0) * ease;
			this.yRange[1] = sY1 + (targetY[1] - sY1) * ease;
			this.terrainDirty = true;
			this.fgDirty = true;
			this.flushRender();
			if (this.onViewChange) this.onViewChange();
			if (rawT < 1) {
				this.animRaf = window.requestAnimationFrame(step);
			} else {
				this.animRaf = null;
			}
		};
		this.animRaf = window.requestAnimationFrame(step);
	}

	resetView(animate = true): void {
		const bMin = this.gridBounds[0];
		const bMax = this.gridBounds[1];
		if (animate) {
			this.animateRangeTo([bMin, bMax], [bMin, bMax], 360);
		} else {
			this.setRange([bMin, bMax], [bMin, bMax]);
		}
	}

	getRange(): Range2D {
		return {
			xr: [this.xRange[0], this.xRange[1]],
			yr: [this.yRange[0], this.yRange[1]],
		};
	}

	projectPoint(x: number, y: number): ProjectedPoint {
		const sx = this.d2pX(x);
		const sy = this.d2pY(y);
		const inside = sx >= -24 && sx <= this.viewW + 24 && sy >= -24 && sy <= this.viewH + 24;
		return { sx, sy, inside };
	}

	getViewportSize(): { width: number; height: number } {
		return { width: this.viewW, height: this.viewH };
	}

	requestRedraw(terrain = false, foreground = true): void {
		if (terrain) this.terrainDirty = true;
		if (foreground) this.fgDirty = true;
		this.scheduleRender();
	}

	dispose(): void {
		this.disposed = true;
		this.cancelAnimation();
		if (this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
		this.fgCanvas.removeEventListener("pointerdown", this.handlePointerDown);
		this.fgCanvas.removeEventListener("pointermove", this.handleHoverMove);
		this.fgCanvas.removeEventListener("pointerleave", this.handlePointerLeave);
		this.fgCanvas.removeEventListener("wheel", this.handleWheel);
		this.fgCanvas.removeEventListener("dblclick", this.handleDoubleClick);
		window.removeEventListener("pointermove", this.handleDragMove);
		window.removeEventListener("pointerup", this.handlePointerUp);
		window.removeEventListener("pointercancel", this.handlePointerUp);
		window.removeEventListener("resize", this.handleResize);
		this.contourCache.clear();
		this.container.innerHTML = "";
	}
}

export class IncrementalKdeGrid {
	readonly width: number;
	readonly height: number;
	private readonly minBound: number;
	private readonly invStep: number;
	private readonly step: number;
	private readonly binGrid: Float32Array;
	private readonly tempGrid: Float32Array;
	private readonly outGrid: Float32Array;
	readonly rows: Float32Array[];
	private lastProcessedCount = 0;
	private cachedSigmaKey = -1;
	private cachedKernel: Float32Array = new Float32Array(0);
	private cachedRadius = 0;

	constructor(bounds: [number, number], width = 80, height = 80) {
		this.width = width;
		this.height = height;
		this.minBound = bounds[0];
		const span = bounds[1] - bounds[0] || 1;
		this.step = span / (width - 1);
		this.invStep = 1 / this.step;
		const total = width * height;
		this.binGrid = new Float32Array(total);
		this.tempGrid = new Float32Array(total);
		this.outGrid = new Float32Array(total);
		this.rows = new Array<Float32Array>(height);
		for (let y = 0; y < height; y++) {
			this.rows[y] = this.outGrid.subarray(y * width, (y + 1) * width);
		}
	}

	get processedCount(): number {
		return this.lastProcessedCount;
	}

	reset(): void {
		this.binGrid.fill(0);
		this.tempGrid.fill(0);
		this.outGrid.fill(0);
		this.lastProcessedCount = 0;
	}

	private splatPoint(x: number, y: number): void {
		const fx = (x - this.minBound) * this.invStep;
		const fy = (y - this.minBound) * this.invStep;
		const ix = Math.floor(fx);
		const iy = Math.floor(fy);
		const tx = fx - ix;
		const ty = fy - iy;
		const w = this.width;
		const h = this.height;
		const ix1 = ix + 1;
		const iy1 = iy + 1;
		const w0 = 1 - tx;
		const h0 = 1 - ty;
		if (iy >= 0 && iy < h) {
			const row0 = iy * w;
			if (ix >= 0 && ix < w) this.binGrid[row0 + ix] += w0 * h0;
			if (ix1 >= 0 && ix1 < w) this.binGrid[row0 + ix1] += tx * h0;
		}
		if (iy1 >= 0 && iy1 < h) {
			const row1 = iy1 * w;
			if (ix >= 0 && ix < w) this.binGrid[row1 + ix] += w0 * ty;
			if (ix1 >= 0 && ix1 < w) this.binGrid[row1 + ix1] += tx * ty;
		}
	}

	private ensureKernel(count: number): void {
		const bw = Math.min(0.055, Math.max(0.04, 0.16 / Math.pow(Math.max(count, 3), 0.15)));
		const sigmaPx = bw / this.step;
		const sigmaKey = Math.round(sigmaPx * 200);
		if (sigmaKey === this.cachedSigmaKey) return;
		this.cachedSigmaKey = sigmaKey;
		const radius = Math.max(1, Math.ceil(sigmaPx * 3.5));
		this.cachedRadius = radius;
		const kernel = new Float32Array(radius * 2 + 1);
		const invTwoSigmaSq = 1 / (2 * sigmaPx * sigmaPx);
		for (let i = -radius; i <= radius; i++) {
			kernel[i + radius] = Math.exp(-(i * i) * invTwoSigmaSq);
		}
		this.cachedKernel = kernel;
	}

	update(sortedPoints: Array<{ x: number; y: number }>, count: number): Float32Array[] {
		const clamped = Math.max(0, Math.min(sortedPoints.length, count));
		if (clamped === 0) {
			this.reset();
			return this.rows;
		}
		if (clamped < this.lastProcessedCount) {
			this.binGrid.fill(0);
			for (let i = 0; i < clamped; i++) {
				this.splatPoint(sortedPoints[i].x, sortedPoints[i].y);
			}
		} else if (clamped > this.lastProcessedCount) {
			for (let i = this.lastProcessedCount; i < clamped; i++) {
				this.splatPoint(sortedPoints[i].x, sortedPoints[i].y);
			}
		}
		this.lastProcessedCount = clamped;

		this.ensureKernel(clamped);
		const w = this.width;
		const h = this.height;
		const radius = this.cachedRadius;
		const kernel = this.cachedKernel;
		const bin = this.binGrid;
		const tmp = this.tempGrid;
		const out = this.outGrid;

		tmp.fill(0);
		for (let y = 0; y < h; y++) {
			const rowOff = y * w;
			for (let x = 0; x < w; x++) {
				const v = bin[rowOff + x];
				if (v === 0) continue;
				const xStart = x - radius > 0 ? x - radius : 0;
				const xEnd = x + radius < w - 1 ? x + radius : w - 1;
				const kOffset = radius - x;
				for (let nx = xStart; nx <= xEnd; nx++) {
					tmp[rowOff + nx] += v * kernel[nx + kOffset];
				}
			}
		}

		out.fill(0);
		for (let y = 0; y < h; y++) {
			const srcOff = y * w;
			const yStart = y - radius > 0 ? y - radius : 0;
			const yEnd = y + radius < h - 1 ? y + radius : h - 1;
			for (let ny = yStart; ny <= yEnd; ny++) {
				const kw = kernel[ny - y + radius];
				const dstOff = ny * w;
				for (let x = 0; x < w; x++) {
					const v = tmp[srcOff + x];
					if (v !== 0) {
						out[dstOff + x] += v * kw;
					}
				}
			}
		}

		let maxVal = 0;
		const total = w * h;
		for (let i = 0; i < total; i++) {
			if (out[i] > maxVal) maxVal = out[i];
		}
		if (maxVal > 0) {
			const invMax = 1 / maxVal;
			for (let i = 0; i < total; i++) {
				out[i] *= invMax;
			}
		}
		return this.rows;
	}
}
