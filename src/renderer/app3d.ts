import { FocusArcInput, renderFocusArcsSvg, ScreenArcPoint } from "./focusArcs";
import { parseCssColor, sampleGridBilinear, smoothstep } from "./hillshade";
import {
	Camera3dState,
	Km3dApi,
	KmHostApi,
	MapRuntimeContext,
	ProjectedPeakAnchor,
	ProjectedPoint,
	RendererPoint,
	RendererTheme,
	SearchResultEntry,
} from "./types";
import {
	WebGL3DCamera,
	WebGL3DLineBufferData,
	WebGL3DPointBufferData,
	WebGL3DRenderer,
} from "./webgl3d";

interface ProjectedNoteItem {
	pt: RendererPoint;
	normPath: string;
	sx: number;
	sy: number;
	ndcZ: number;
}

interface DragState {
	mode: "pan" | "orbit";
	button: number;
	pointerId: number;
	startX: number;
	startY: number;
	lastX: number;
	lastY: number;
	moved: boolean;
	downHit: ProjectedNoteItem | null;
}

export interface Map3dOptions {
	root: ParentNode;
	hostEl: HTMLElement;
	runtime: MapRuntimeContext;
	host: KmHostApi;
	onRegisterPeakProjector: (fn: ((visFlags: boolean[]) => ProjectedPeakAnchor[] | null) | null) => void;
	onRegisterPeakFocuser: (fn: ((clusterIdx: number) => void) | null) => void;
	onModeChange?: (mode: "2d" | "25d") => void;
	onCameraChange?: (state: Camera3dState) => void;
}

function getById<T extends Element = HTMLElement>(root: ParentNode, id: string): T | null {
	return root.querySelector<T>(`#${id}`);
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function easeOutCubic(t: number): number {
	return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function colorToFloat4(css: string | undefined, alphaScale = 1): [number, number, number, number] {
	if (!css || css === "none") return [0, 0, 0, 0];
	const c = parseCssColor(css);
	return [c[0] / 255, c[1] / 255, c[2] / 255, clamp(c[3] * alphaScale, 0, 1)];
}

export function createMap3dController(options: Map3dOptions): Km3dApi {
	const { root, hostEl, runtime, host, onRegisterPeakProjector, onRegisterPeakFocuser, onModeChange, onCameraChange } = options;
	const {
		data,
		normalizePath,
		pathCoordMap,
		adjacencyOut,
		adjacencyIn,
		isHubNode,
		getNodeMarkerSize,
		getFocusLinkColors,
		getWikilinksLineColor,
	} = runtime;

	const vaultName = data.vaultName;
	const peaksData = data.peaksData;
	const allPoints = data.allPoints;
	const clustersData = data.clustersData;
	const gridBounds = data.gridBounds;
	const uniqueFolders = data.uniqueFolders;
	const allLinks = data.allLinks;

	const DEFAULT_AZ = (-26 * Math.PI) / 180;
	const DEFAULT_EL = (38 * Math.PI) / 180;
	const DEFAULT_DIST = 1.92;
	const DEFAULT_Z_RATIO = 0.36;
	const FLAT_EL = (89.6 * Math.PI) / 180;
	const FLAT_Z_RATIO = 0.001;
	const FLAT_POINT_SCALE = 1;
	const MIN_EL = (18 * Math.PI) / 180;
	const MAX_EL = (85 * Math.PI) / 180;
	const MIN_DIST = 0.78;
	const MAX_DIST = 3.6;
	const XY_RATIO = 1.48;
	const STEM_HEIGHT = 0.11;
	const SURF_SIZE = 128;
	const DRAG_THRESHOLD_PX = 6;
	const HIT_RADIUS_PX = 14;

	let isActive = false;
	let isTransitioning = false;
	let plot3dEl: HTMLElement | null = null;
	let renderer: WebGL3DRenderer | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let animRaf: number | null = null;
	let enterRaf: number | null = null;
	let peakSyncRaf: number | null = null;
	let settleRaf: number | null = null;
	let listenersBound = false;
	let modeButtonsBound = false;
	let activeSurfaceGrid: number[][] | null = null;
	let currentSearchResults: SearchResultEntry[] | null = null;
	let dragState: DragState | null = null;
	let suppressDblClickUntil = 0;
	let noteProjCache: ProjectedNoteItem[] | null = null;
	let hoveredHit: ProjectedNoteItem | null = null;
	let externalHoverPath: string | null = null;

	const camState: WebGL3DCamera = {
		azimuth: DEFAULT_AZ,
		elevation: DEFAULT_EL,
		distance: DEFAULT_DIST,
		zRatio: DEFAULT_Z_RATIO,
		center: { x: 0, y: 0, z: 0 },
		aspectStretch: 1,
		pointScale: 1,
	};

	let cameraSaveTimer: number | null = null;

	function persistCameraNow(): void {
		if (!isActive || isTransitioning || !onCameraChange) return;
		onCameraChange({
			azimuth: camState.azimuth,
			elevation: camState.elevation,
			distance: camState.distance,
			zRatio: camState.zRatio,
			cx: camState.center.x,
			cy: camState.center.y,
		});
	}

	function scheduleCameraSave(): void {
		if (cameraSaveTimer !== null) window.clearTimeout(cameraSaveTimer);
		cameraSaveTimer = window.setTimeout(() => {
			cameraSaveTimer = null;
			persistCameraNow();
		}, 300);
	}

	function flushCameraSave(): void {
		if (cameraSaveTimer !== null) {
			window.clearTimeout(cameraSaveTimer);
			cameraSaveTimer = null;
		}
		persistCameraNow();
	}

	function readSavedCamera(): Camera3dState | null {
		const s = data.initialCamera3d;
		if (!s || typeof s !== "object") return null;
		const keys: Array<keyof Camera3dState> = ["azimuth", "elevation", "distance", "zRatio", "cx", "cy"];
		for (const k of keys) {
			if (typeof s[k] !== "number" || !Number.isFinite(s[k])) return null;
		}
		return {
			azimuth: s.azimuth,
			elevation: clamp(s.elevation, MIN_EL, MAX_EL),
			distance: clamp(s.distance, MIN_DIST, MAX_DIST),
			zRatio: clamp(s.zRatio, 0.05, 1),
			cx: clamp(s.cx, -0.85, 0.85),
			cy: clamp(s.cy, -0.85, 0.85),
		};
	}

	function cancelAnim(): void {
		if (enterRaf !== null) {
			cancelAnimationFrame(enterRaf);
			enterRaf = null;
		}
		if (animRaf !== null) {
			cancelAnimationFrame(animRaf);
			animRaf = null;
		}
		if (peakSyncRaf !== null) {
			cancelAnimationFrame(peakSyncRaf);
			peakSyncRaf = null;
		}
		if (settleRaf !== null) {
			cancelAnimationFrame(settleRaf);
			settleRaf = null;
		}
	}

	function prepareSurfaceGrid(srcGrid: ArrayLike<number>[] | null | undefined): number[][] {
		const out = new Array<number[]>(SURF_SIZE);
		if (!srcGrid || srcGrid.length < 2 || !srcGrid[0] || srcGrid[0].length < 2) {
			for (let iy = 0; iy < SURF_SIZE; iy++) {
				out[iy] = new Array<number>(SURF_SIZE).fill(0);
			}
			return out;
		}
		const margin = 0.055;
		const inv = 1 / (SURF_SIZE - 1);
		for (let iy = 0; iy < SURF_SIZE; iy++) {
			const v = iy * inv;
			const edgeY = smoothstep(0, margin, v) * smoothstep(0, margin, 1 - v);
			const row = new Array<number>(SURF_SIZE);
			for (let ix = 0; ix < SURF_SIZE; ix++) {
				const u = ix * inv;
				const edgeX = smoothstep(0, margin, u) * smoothstep(0, margin, 1 - u);
				row[ix] = clamp(sampleGridBilinear(srcGrid, u, v) * edgeX * edgeY, 0, 1);
			}
			out[iy] = row;
		}
		return out;
	}

	function sampleSurfaceZ(x: number, y: number): number {
		if (!activeSurfaceGrid) return 0;
		const bMin = gridBounds[0];
		const span = gridBounds[1] - bMin || 1;
		return sampleGridBilinear(
			activeSurfaceGrid,
			clamp((x - bMin) / span, 0, 1),
			clamp((y - bMin) / span, 0, 1)
		);
	}

	function buildCombinedVisiblePathSet(
		foldersSet: Set<string> | null | undefined,
		timePathSet: Set<string> | null | undefined
	): Set<string> | null {
		if ((!foldersSet || foldersSet.size === uniqueFolders.length) && !timePathSet) {
			return null;
		}
		const out = new Set<string>();
		for (let i = 0; i < allPoints.length; i++) {
			const p = allPoints[i];
			const norm = normalizePath(p.path);
			if (foldersSet && foldersSet.size < uniqueFolders.length && !foldersSet.has(p.folder || "/")) {
				continue;
			}
			if (timePathSet && !timePathSet.has(norm)) {
				continue;
			}
			out.add(norm);
		}
		return out;
	}

	function computeArcPoints(
		p1: { x: number; y: number },
		p2: { x: number; y: number },
		segments: number
	): Array<[number, number, number]> {
		const dx = p2.x - p1.x;
		const dy = p2.y - p1.y;
		const dist = Math.hypot(dx, dy);
		if (dist < 0.0001) return [];
		const z1 = sampleSurfaceZ(p1.x, p1.y) + 0.024;
		const z2 = sampleSurfaceZ(p2.x, p2.y) + 0.024;
		const curveAmp = Math.min(0.05, dist * 0.12);
		const nx = -dy / dist;
		const ny = dx / dist;
		const sign = p1.x + p1.y <= p2.x + p2.y ? 1 : -1;
		const cx = (p1.x + p2.x) * 0.5 + nx * curveAmp * sign;
		const cy = (p1.y + p2.y) * 0.5 + ny * curveAmp * sign;
		let maxRidge = Math.max(z1, z2);
		for (let k = 1; k < 4; k++) {
			const kt = k / 4;
			const invk = 1 - kt;
			const mz = sampleSurfaceZ(
				invk * invk * p1.x + 2 * invk * kt * cx + kt * kt * p2.x,
				invk * invk * p1.y + 2 * invk * kt * cy + kt * kt * p2.y
			);
			if (mz > maxRidge) maxRidge = mz;
		}
		const archTop = Math.min(1.12, maxRidge + 0.06 + Math.min(0.18, dist * 0.24));
		const pts: Array<[number, number, number]> = [];
		for (let s = 0; s <= segments; s++) {
			const t = s / segments;
			const inv = 1 - t;
			const bx = inv * inv * p1.x + 2 * inv * t * cx + t * t * p2.x;
			const by = inv * inv * p1.y + 2 * inv * t * cy + t * t * p2.y;
			const bz = inv * inv * z1 + 2 * inv * t * archTop + t * t * z2;
			pts.push([bx, by, Math.max(bz, sampleSurfaceZ(bx, by) + 0.022)]);
		}
		return pts;
	}

	function rebuildSceneGeometry(): void {
		if (!renderer) return;
		const theme = host.getCurrentTheme();
		const isDark = !!theme.is_dark;
		const foldersSet = host.getVisibleFoldersSet();
		const timePathSet = host.getActiveTimePathSet();
		const visiblePathSet = buildCombinedVisiblePathSet(foldersSet, timePathSet);
		const peakVis = host.getPeakVisibleFlags();

		const linePos: number[] = [];
		const lineCol: number[] = [];
		const pushSeg = (
			a: [number, number, number],
			b: [number, number, number],
			c: [number, number, number, number]
		): void => {
			if (!renderer) return;
			const wa = renderer.dataToWorld(a[0], a[1], a[2]);
			const wb = renderer.dataToWorld(b[0], b[1], b[2]);
			linePos.push(wa[0], wa[1], wa[2], wb[0], wb[1], wb[2]);
			lineCol.push(c[0], c[1], c[2], c[3], c[0], c[1], c[2], c[3]);
		};

		const ptPos: number[] = [];
		const ptSize: number[] = [];
		const ptCol: number[] = [];
		const ptEdge: number[] = [];
		const ptMode: number[] = [];
		const pushPt = (
			dx: number,
			dy: number,
			dz: number,
			size: number,
			col: [number, number, number, number],
			edge: [number, number, number, number],
			mode: number
		): void => {
			if (!renderer) return;
			const w = renderer.dataToWorld(dx, dy, dz);
			ptPos.push(w[0], w[1], w[2]);
			ptSize.push(size);
			ptCol.push(col[0], col[1], col[2], col[3]);
			ptEdge.push(edge[0], edge[1], edge[2], edge[3]);
			ptMode.push(mode);
		};

		const noEdge: [number, number, number, number] = [0, 0, 0, 0];
		const accentCol = colorToFloat4(theme.accent_color || "#9E2A2B", 0.94);
		const stemCol = colorToFloat4(
			isDark ? "rgba(226, 241, 255, 0.45)" : "rgba(28, 35, 33, 0.36)"
		);
		for (let i = 0; i < peaksData.length; i++) {
			if (!peakVis[i]) continue;
			const pk = peaksData[i];
			const pz = sampleSurfaceZ(pk.x, pk.y);
			pushSeg([pk.x, pk.y, pz + 0.012], [pk.x, pk.y, pz + STEM_HEIGHT], stemCol);
			pushPt(pk.x, pk.y, pz + STEM_HEIGHT, 4.2, accentCol, noEdge, 0);
		}

		const focusTarget =
			(hoveredHit ? hoveredHit.normPath : null) ||
			externalHoverPath ||
			host.getHoveredNotePath() ||
			host.getSelectedNotePath();
		if (host.isWikilinksVisible()) {
			const wCol = colorToFloat4(getWikilinksLineColor(theme, !!focusTarget));
			const seen = new Set<string>();
			for (let i = 0; i < allLinks.length; i++) {
				const l = allLinks[i];
				const ns = normalizePath(l.s);
				const nt = normalizePath(l.t);
				if (visiblePathSet && (!visiblePathSet.has(ns) || !visiblePathSet.has(nt))) continue;
				const key = ns < nt ? `${ns}::${nt}` : `${nt}::${ns}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const p1 = pathCoordMap.get(ns);
				const p2 = pathCoordMap.get(nt);
				if (!p1 || !p2) continue;
				const arc = computeArcPoints(p1, p2, 8);
				for (let s = 1; s < arc.length; s++) {
					pushSeg(arc[s - 1], arc[s], wCol);
				}
			}
		}

		const edgeCol = colorToFloat4(theme.scatter_edge_color || "none");
		const folderIndexMap = new Map<string, number>();
		for (let i = 0; i < uniqueFolders.length; i++) {
			folderIndexMap.set(uniqueFolders[i], i);
		}
		const paletteCols = theme.scatter_palette.map((c) => colorToFloat4(c, 0.94));
		const hubRingCol = colorToFloat4(
			isDark ? "rgba(255, 255, 255, 0.56)" : theme.accent_color || "#9E2A2B",
			isDark ? 1 : 0.52
		);
		for (let i = 0; i < allPoints.length; i++) {
			const pt = allPoints[i];
			if (visiblePathSet && !visiblePathSet.has(normalizePath(pt.path))) continue;
			const z = sampleSurfaceZ(pt.x, pt.y);
			const fIdx = folderIndexMap.get(pt.folder || "/") ?? 0;
			const pCol = paletteCols[fIdx % paletteCols.length];
			const baseSz = getNodeMarkerSize(pt);
			if (isHubNode(pt)) {
				pushPt(pt.x, pt.y, z + 0.028, baseSz + 7.5, hubRingCol, noEdge, 1);
			}
			pushPt(pt.x, pt.y, z + 0.022, baseSz, pCol, edgeCol, 0);
		}

		const whiteCol: [number, number, number, number] = [1, 1, 1, 0.95];
		if (currentSearchResults && currentSearchResults.length > 0) {
			const selIdx = host.getSelectedSearchResultIndex();
			const spotCol = colorToFloat4(theme.accent_color, 0.6);
			for (let i = 0; i < currentSearchResults.length; i++) {
				const r = currentSearchResults[i];
				if (!r || !r.path) continue;
				if (visiblePathSet && !visiblePathSet.has(normalizePath(r.path))) continue;
				const sz = sampleSurfaceZ(r.x, r.y) + 0.045;
				const rad = i === selIdx ? 17 : Math.max(10, Math.round((r.similarityPercent || 50) * 0.15));
				pushPt(r.x, r.y, sz, rad, spotCol, whiteCol, 0);
			}
		}

		const selPath = host.getSelectedNotePath();
		if (selPath) {
			const selPt = pathCoordMap.get(normalizePath(selPath));
			if (selPt) {
				const sz = sampleSurfaceZ(selPt.x, selPt.y) + 0.055;
				pushPt(selPt.x, selPt.y, sz, 20, colorToFloat4(theme.accent_color, 0.42), whiteCol, 0);
				pushPt(selPt.x, selPt.y, sz + 0.002, 8, colorToFloat4(theme.accent_color, 1), whiteCol, 0);
			}
		}

		const linesBuf: WebGL3DLineBufferData = {
			positions: new Float32Array(linePos),
			colors: new Float32Array(lineCol),
			count: linePos.length / 3,
		};
		const ptsBuf: WebGL3DPointBufferData = {
			positions: new Float32Array(ptPos),
			sizes: new Float32Array(ptSize),
			colors: new Float32Array(ptCol),
			edgeColors: new Float32Array(ptEdge),
			modes: new Float32Array(ptMode),
			count: ptSize.length,
		};
		renderer.updateLines(linesBuf);
		renderer.updatePoints(ptsBuf);
	}

	function invalidateNoteProjCache(): void {
		noteProjCache = null;
	}

	function scheduleSettledPeakSync(): void {
		if (settleRaf !== null) cancelAnimationFrame(settleRaf);
		settleRaf = window.requestAnimationFrame(() => {
			settleRaf = null;
			invalidateNoteProjCache();
			if (isActive) host.updatePeakPositionsNow();
		});
	}

	function applyCameraImmediate(syncPeaksNow = false): void {
		invalidateNoteProjCache();
		if (!renderer) return;
		renderer.setCamera(camState);
		renderer.render();
		sync3DFocusArcs();
		if (hoveredHit) {
			const proj = renderer.projectDataPoint(
				hoveredHit.pt.x,
				hoveredHit.pt.y,
				sampleSurfaceZ(hoveredHit.pt.x, hoveredHit.pt.y) + 0.022
			);
			if (proj) {
				hoveredHit.sx = proj.sx;
				hoveredHit.sy = proj.sy;
			}
		}
		if (syncPeaksNow) {
			if (peakSyncRaf !== null) {
				cancelAnimationFrame(peakSyncRaf);
				peakSyncRaf = null;
			}
			if (isActive) host.updatePeakPositionsNow();
			return;
		}
		if (peakSyncRaf === null) {
			peakSyncRaf = window.requestAnimationFrame(() => {
				peakSyncRaf = null;
				invalidateNoteProjCache();
				if (isActive) host.updatePeakPositionsNow();
			});
		}
	}

	function refreshScene(): void {
		if (!isActive || !renderer) return;
		invalidateNoteProjCache();
		rebuildSceneGeometry();
		renderer.setCamera(camState);
		renderer.render();
		sync3DFocusArcs();
		scheduleSettledPeakSync();
	}

	function ensureProjectedNotesCache(): ProjectedNoteItem[] {
		if (noteProjCache) return noteProjCache;
		if (!isActive || !renderer) return [];
		const vp = renderer.getViewportSize();
		if (!vp.width || !vp.height) return [];
		const visiblePathSet = buildCombinedVisiblePathSet(
			host.getVisibleFoldersSet(),
			host.getActiveTimePathSet()
		);
		const items: ProjectedNoteItem[] = [];
		for (let i = 0; i < allPoints.length; i++) {
			const pt = allPoints[i];
			const normPath = normalizePath(pt.path);
			if (visiblePathSet && !visiblePathSet.has(normPath)) continue;
			const z = sampleSurfaceZ(pt.x, pt.y) + 0.022;
			const proj = renderer.projectDataPoint(pt.x, pt.y, z);
			if (!proj) continue;
			if (proj.sx < -24 || proj.sx > vp.width + 24 || proj.sy < -24 || proj.sy > vp.height + 24) {
				continue;
			}
			items.push({ pt, normPath, sx: proj.sx, sy: proj.sy, ndcZ: proj.ndcZ });
		}
		noteProjCache = items;
		return items;
	}

	function pickNoteAtLocalPos(lx: number, ly: number): ProjectedNoteItem | null {
		const items = ensureProjectedNotesCache();
		let best: ProjectedNoteItem | null = null;
		let bestDist = Infinity;
		for (let i = 0; i < items.length; i++) {
			const it = items[i];
			const d = Math.hypot(it.sx - lx, it.sy - ly);
			if (d > HIT_RADIUS_PX) continue;
			if (!best) {
				best = it;
				bestDist = d;
			} else if (Math.abs(d - bestDist) <= 3.5) {
				if (it.ndcZ < best.ndcZ) {
					best = it;
					bestDist = d;
				}
			} else if (d < bestDist) {
				best = it;
				bestDist = d;
			}
		}
		return best;
	}

	function clear3DHover(): void {
		hoveredHit = null;
		if (plot3dEl) plot3dEl.classList.remove("is-hovering-note");
		host.hideNodeHoverCard();
		sync3DFocusArcs();
	}

	function render3DFocusArcsForTarget(
		pt: RendererPoint,
		normPath: string,
		theme: RendererTheme
	): void {
		const arcsEl = getById<SVGElement>(root, "km-hover-arcs");
		if (!arcsEl || !renderer) return;
		const visiblePathSet = buildCombinedVisiblePathSet(
			host.getVisibleFoldersSet(),
			host.getActiveTimePathSet()
		);
		if (visiblePathSet && !visiblePathSet.has(normPath)) {
			arcsEl.innerHTML = "";
			return;
		}
		const outSet = adjacencyOut.get(normPath) || new Set<string>();
		const inSet = adjacencyIn.get(normPath) || new Set<string>();
		const allSet = new Set<string>();
		outSet.forEach((p) => allSet.add(p));
		inSet.forEach((p) => allSet.add(p));
		const pairs: Array<{ p2: RendererPoint; kind: "bi" | "out" | "in" }> = [];
		allSet.forEach((other) => {
			if (visiblePathSet && !visiblePathSet.has(other)) return;
			const p2 = pathCoordMap.get(other);
			if (!p2) return;
			const isOut = outSet.has(other);
			const isIn = inSet.has(other);
			pairs.push({ p2, kind: isOut && isIn ? "bi" : isOut ? "out" : "in" });
		});
		if (pairs.length === 0) {
			arcsEl.innerHTML = "";
			return;
		}
		const densityRatio = pairs.length <= 20 ? 0 : Math.min(1, (pairs.length - 20) / 140);
		const colors = getFocusLinkColors(theme, densityRatio);
		const arcInputs: FocusArcInput[] = [];
		for (let i = 0; i < pairs.length; i++) {
			const pair = pairs[i];
			const arc =
				pair.kind === "in"
					? computeArcPoints(pair.p2, pt, 12)
					: computeArcPoints(pt, pair.p2, 12);
			let bestSeg: ScreenArcPoint[] = [];
			let bestStartIdx = 0;
			let bestEndIdx = -1;
			let curSeg: ScreenArcPoint[] = [];
			let curStartIdx = 0;
			for (let k = 0; k < arc.length; k++) {
				const sp = renderer.projectDataPoint(arc[k][0], arc[k][1], arc[k][2]);
				if (!sp) {
					if (curSeg.length > bestSeg.length) {
						bestSeg = curSeg;
						bestStartIdx = curStartIdx;
						bestEndIdx = k - 1;
					}
					curSeg = [];
					curStartIdx = k + 1;
					continue;
				}
				curSeg.push({ sx: sp.sx, sy: sp.sy });
			}
			if (curSeg.length > bestSeg.length) {
				bestSeg = curSeg;
				bestStartIdx = curStartIdx;
				bestEndIdx = arc.length - 1;
			}
			if (bestSeg.length >= 2) {
				arcInputs.push({
					kind: pair.kind,
					points: bestSeg,
					startPad: pair.kind === "in" ? 7.5 : 11.5,
					endPad: pair.kind === "in" ? 11.5 : 7.5,
					clipStart: bestStartIdx > 0,
					clipEnd: bestEndIdx < arc.length - 1,
				});
			}
		}
		renderFocusArcsSvg(arcsEl, arcInputs, colors, densityRatio);
	}

	function sync3DFocusArcs(): void {
		const arcsEl = getById<SVGElement>(root, "km-hover-arcs");
		if (!arcsEl) return;
		if (!isActive || !renderer) {
			arcsEl.innerHTML = "";
			return;
		}
		let targetPt: RendererPoint | undefined;
		let targetNorm: string | null = null;
		if (hoveredHit) {
			targetPt = hoveredHit.pt;
			targetNorm = hoveredHit.normPath;
		} else if (externalHoverPath) {
			const pt = pathCoordMap.get(externalHoverPath);
			if (pt) {
				targetPt = pt;
				targetNorm = externalHoverPath;
			}
		} else {
			const sel = host.getSelectedNotePath();
			if (sel) {
				const norm = normalizePath(sel);
				const pt = pathCoordMap.get(norm);
				if (pt) {
					targetPt = pt;
					targetNorm = norm;
				}
			}
		}
		if (!targetPt || !targetNorm) {
			arcsEl.innerHTML = "";
			return;
		}
		render3DFocusArcsForTarget(targetPt, targetNorm, host.getCurrentTheme());
	}

	function show3DHover(hit: ProjectedNoteItem): void {
		if (!plot3dEl) return;
		hoveredHit = hit;
		plot3dEl.classList.add("is-hovering-note");
		const theme = host.getCurrentTheme();
		host.showNodeHoverCard(hit.pt, hit.sx, hit.sy, theme);
		sync3DFocusArcs();
	}

	function projectDataPoint(x: number, y: number): ProjectedPoint | null {
		if (!isActive || !renderer) return null;
		const vp = renderer.getViewportSize();
		if (!vp.width || !vp.height) return null;
		const z = sampleSurfaceZ(x, y) + 0.045;
		const proj = renderer.projectDataPoint(x, y, z);
		if (!proj) return null;
		const inside =
			proj.sx >= -24 &&
			proj.sx <= vp.width + 24 &&
			proj.sy >= -24 &&
			proj.sy <= vp.height + 24 &&
			proj.ndcZ >= -1 &&
			proj.ndcZ <= 1;
		return { sx: proj.sx, sy: proj.sy, ndcZ: proj.ndcZ, inside };
	}

	function renderHoverArcsForNote(notePath: string): void {
		if (!isActive || !renderer || !notePath) return;
		externalHoverPath = normalizePath(notePath);
		sync3DFocusArcs();
	}

	function clearHoverArcs(): void {
		externalHoverPath = null;
		sync3DFocusArcs();
	}

	function project3DPeakAnchors(visFlags: boolean[]): ProjectedPeakAnchor[] | null {
		if (!isActive || !renderer) return null;
		const vp = renderer.getViewportSize();
		if (!vp.width || !vp.height) return null;
		const anchors: ProjectedPeakAnchor[] = [];
		for (let i = 0; i < peaksData.length; i++) {
			const pk = peaksData[i];
			const tipZ = sampleSurfaceZ(pk.x, pk.y) + STEM_HEIGHT;
			const proj = renderer.projectDataPoint(pk.x, pk.y, tipZ);
			if (!proj) {
				anchors.push({ idx: i, ax: -9999, ay: -9999, visible: false });
				continue;
			}
			anchors.push({
				idx: i,
				ax: proj.sx,
				ay: proj.sy,
				visible: !!(visFlags && visFlags[i]),
			});
		}
		return anchors;
	}

	function dataToSceneCenter(dx: number, dy: number): { x: number; y: number; z: number } {
		const bMin = gridBounds[0];
		const bMax = gridBounds[1];
		const mid = (bMin + bMax) * 0.5;
		const half = (bMax - bMin) * 0.5 || 1;
		return {
			x: clamp(((dx - mid) / half) * (XY_RATIO * 0.5), -0.95, 0.95),
			y: clamp(((dy - mid) / half) * (XY_RATIO * 0.5), -0.95, 0.95),
			z: 0,
		};
	}

	function sceneCenterToData(cx: number, cy: number): { x: number; y: number } {
		const bMin = gridBounds[0];
		const bMax = gridBounds[1];
		const mid = (bMin + bMax) * 0.5;
		const half = (bMax - bMin) * 0.5 || 1;
		return {
			x: mid + (cx / (XY_RATIO * 0.5)) * half,
			y: mid + (cy / (XY_RATIO * 0.5)) * half,
		};
	}

	function animateCameraTo(
		target: WebGL3DCamera,
		durationMs: number,
		easingFn: (t: number) => number,
		onComplete?: () => void
	): void {
		cancelAnim();
		clear3DHover();
		const start = {
			azimuth: camState.azimuth,
			elevation: camState.elevation,
			distance: camState.distance,
			zRatio: camState.zRatio,
			cx: camState.center.x,
			cy: camState.center.y,
			cz: camState.center.z,
			aspectStretch: camState.aspectStretch ?? 1,
			pointScale: camState.pointScale ?? 1,
		};
		const targetStretch = target.aspectStretch ?? 1;
		const targetPointScale = target.pointScale ?? 1;
		let startTs: number | null = null;
		isTransitioning = true;
		const step = (now: number): void => {
			if (startTs === null) startTs = now;
			const rawT = clamp((now - startTs) / durationMs, 0, 1);
			const e = easingFn(rawT);
			camState.azimuth = lerp(start.azimuth, target.azimuth, e);
			camState.elevation = lerp(start.elevation, target.elevation, e);
			camState.distance = lerp(start.distance, target.distance, e);
			camState.zRatio = lerp(start.zRatio, target.zRatio, e);
			camState.center.x = lerp(start.cx, target.center.x, e);
			camState.center.y = lerp(start.cy, target.center.y, e);
			camState.center.z = lerp(start.cz, target.center.z, e);
			camState.aspectStretch = lerp(start.aspectStretch, targetStretch, e);
			camState.pointScale = lerp(start.pointScale, targetPointScale, e);
			applyCameraImmediate(true);
			if (rawT < 1) {
				animRaf = window.requestAnimationFrame(step);
			} else {
				animRaf = null;
				isTransitioning = false;
				scheduleSettledPeakSync();
				if (onComplete) onComplete();
				persistCameraNow();
			}
		};
		animRaf = window.requestAnimationFrame(step);
	}

	function onPlot3dPointerMove(e: PointerEvent): void {
		if (!isActive || !plot3dEl || dragState || isTransitioning) return;
		const rect = plot3dEl.getBoundingClientRect();
		const hit = pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top);
		if (hit) {
			if (!hoveredHit || hoveredHit.normPath !== hit.normPath) {
				show3DHover(hit);
			} else {
				host.positionNodeHoverCard(hit.sx, hit.sy);
			}
		} else if (hoveredHit) {
			clear3DHover();
		}
	}

	function onPlot3dPointerLeave(): void {
		if (!dragState) clear3DHover();
	}

	function onPointerDown(e: PointerEvent): void {
		if (!isActive || !plot3dEl) return;
		if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
		cancelAnim();
		isTransitioning = false;
		const rect = plot3dEl.getBoundingClientRect();
		const downHit =
			e.button === 0 ? pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top) : null;
		dragState = {
			mode: e.button === 2 || e.button === 1 || e.shiftKey ? "pan" : "orbit",
			button: e.button,
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			lastX: e.clientX,
			lastY: e.clientY,
			moved: false,
			downHit,
		};
		if (e.button !== 0 || !downHit) {
			plot3dEl.classList.add("is-dragging");
		}
	}

	function onPointerMove(e: PointerEvent): void {
		if (!dragState || !isActive) return;
		const dx = e.clientX - dragState.lastX;
		const dy = e.clientY - dragState.lastY;
		if (!dragState.moved && Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) >= DRAG_THRESHOLD_PX) {
			dragState.moved = true;
			if (plot3dEl) plot3dEl.classList.add("is-dragging");
			clear3DHover();
		}
		dragState.lastX = e.clientX;
		dragState.lastY = e.clientY;
		if (!dragState.moved) return;
		if (dragState.mode === "orbit") {
			camState.azimuth -= dx * 0.0068;
			camState.elevation = clamp(camState.elevation + dy * 0.0058, MIN_EL, MAX_EL);
		} else {
			const panScale = 0.00145 * camState.distance;
			const rx = Math.cos(camState.azimuth);
			const ry = Math.sin(camState.azimuth);
			const fx = -Math.sin(camState.azimuth);
			const fy = Math.cos(camState.azimuth);
			camState.center.x = clamp(camState.center.x - dx * panScale * rx + dy * panScale * fx, -0.85, 0.85);
			camState.center.y = clamp(camState.center.y - dx * panScale * ry + dy * panScale * fy, -0.85, 0.85);
		}
		applyCameraImmediate();
	}

	function onPointerUp(e: PointerEvent): void {
		if (!dragState) return;
		const wasMoved = dragState.moved;
		const btn = dragState.button;
		const downHit = dragState.downHit;
		dragState = null;
		if (plot3dEl) plot3dEl.classList.remove("is-dragging");
		if (wasMoved) {
			invalidateNoteProjCache();
			scheduleSettledPeakSync();
			persistCameraNow();
			return;
		}
		if (btn === 0 && isActive && plot3dEl) {
			const rect = plot3dEl.getBoundingClientRect();
			const hit = pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top) || downHit;
			if (hit) {
				suppressDblClickUntil = performance.now() + 360;
				const url = `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(
					hit.pt.path
				)}`;
				host.openNoteUrl(url);
			}
		}
	}

	function onWheel(e: WheelEvent): void {
		if (!isActive) return;
		e.preventDefault();
		cancelAnim();
		clear3DHover();
		isTransitioning = false;
		camState.distance = clamp(camState.distance * Math.exp(e.deltaY * 0.0011), MIN_DIST, MAX_DIST);
		applyCameraImmediate();
		scheduleSettledPeakSync();
		scheduleCameraSave();
	}

	function onContextMenu(e: MouseEvent): void {
		if (isActive) e.preventDefault();
	}

	function onDoubleClick(e: MouseEvent): void {
		if (!isActive || performance.now() < suppressDblClickUntil) return;
		const target = e.target as Element | null;
		if (target && target.closest && target.closest(".km-peak-badge, .km-search-rank-badge")) return;
		if (plot3dEl) {
			const rect = plot3dEl.getBoundingClientRect();
			if (pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top)) return;
		}
		resetCamera();
	}

	function onResize3D(): void {
		if (!isActive || !renderer) return;
		if (renderer.resize()) {
			invalidateNoteProjCache();
			clear3DHover();
			renderer.setCamera(camState);
			renderer.render();
			sync3DFocusArcs();
			scheduleSettledPeakSync();
		}
	}

	function bind3DListeners(): void {
		if (listenersBound || !plot3dEl) return;
		listenersBound = true;
		plot3dEl.addEventListener("pointerdown", onPointerDown);
		plot3dEl.addEventListener("pointermove", onPlot3dPointerMove);
		plot3dEl.addEventListener("pointerleave", onPlot3dPointerLeave);
		plot3dEl.addEventListener("wheel", onWheel, { passive: false });
		plot3dEl.addEventListener("contextmenu", onContextMenu);
		plot3dEl.addEventListener("dblclick", onDoubleClick);
		window.addEventListener("pointermove", onPointerMove);
		window.addEventListener("pointerup", onPointerUp);
		window.addEventListener("pointercancel", onPointerUp);
		window.addEventListener("resize", onResize3D);
		if (typeof ResizeObserver !== "undefined") {
			resizeObserver = new ResizeObserver(onResize3D);
			resizeObserver.observe(plot3dEl);
		}
	}

	function unbind3DListeners(): void {
		if (!listenersBound) return;
		listenersBound = false;
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}
		if (plot3dEl) {
			plot3dEl.removeEventListener("pointerdown", onPointerDown);
			plot3dEl.removeEventListener("pointermove", onPlot3dPointerMove);
			plot3dEl.removeEventListener("pointerleave", onPlot3dPointerLeave);
			plot3dEl.removeEventListener("wheel", onWheel);
			plot3dEl.removeEventListener("contextmenu", onContextMenu);
			plot3dEl.removeEventListener("dblclick", onDoubleClick);
		}
		window.removeEventListener("pointermove", onPointerMove);
		window.removeEventListener("pointerup", onPointerUp);
		window.removeEventListener("pointercancel", onPointerUp);
		window.removeEventListener("resize", onResize3D);
	}

	function dispose3D(): void {
		flushCameraSave();
		cancelAnim();
		externalHoverPath = null;
		hoveredHit = null;
		if (plot3dEl) plot3dEl.classList.remove("is-hovering-note");
		host.hideNodeHoverCard();
		const arcs = getById<SVGElement>(root, "km-hover-arcs");
		if (arcs) arcs.innerHTML = "";
		invalidateNoteProjCache();
		unbind3DListeners();
		dragState = null;
		if (plot3dEl) {
			plot3dEl.classList.remove("is-dragging");
		}
		if (renderer) {
			renderer.dispose();
			renderer = null;
		}
	}

	function setModeButtons(mode: "2d" | "25d"): void {
		const btn2d = getById<HTMLButtonElement>(root, "mode-2d-btn");
		const btn25d = getById<HTMLButtonElement>(root, "mode-25d-btn");
		if (btn2d) {
			btn2d.classList.toggle("is-active", mode === "2d");
			btn2d.setAttribute("aria-pressed", mode === "2d" ? "true" : "false");
		}
		if (btn25d) {
			btn25d.classList.toggle("is-active", mode === "25d");
			btn25d.setAttribute("aria-pressed", mode === "25d" ? "true" : "false");
		}
		hostEl.setAttribute("data-view-mode", mode);
	}

	function resetCamera(): void {
		if (!isActive) return;
		animateCameraTo(
			{
				azimuth: DEFAULT_AZ,
				elevation: DEFAULT_EL,
				distance: DEFAULT_DIST,
				zRatio: DEFAULT_Z_RATIO,
				center: { x: 0, y: 0, z: 0 },
			},
			480,
			easeOutCubic
		);
	}

	function focusPeak(clusterIdx: number): void {
		const cluster = clustersData[clusterIdx];
		if (!cluster || !isActive) return;
		animateCameraTo(
			{
				azimuth: camState.azimuth,
				elevation: (36 * Math.PI) / 180,
				distance: 1.05,
				zRatio: DEFAULT_Z_RATIO,
				center: dataToSceneCenter(cluster.x, cluster.y),
			},
			520,
			easeOutCubic
		);
	}

	function focusNote(pt: RendererPoint): void {
		if (!pt || !isActive) return;
		animateCameraTo(
			{
				azimuth: camState.azimuth,
				elevation: (35 * Math.PI) / 180,
				distance: 0.96,
				zRatio: DEFAULT_Z_RATIO,
				center: dataToSceneCenter(pt.x, pt.y),
			},
			480,
			easeOutCubic
		);
		refreshScene();
	}

	function initRenderer(): boolean {
		plot3dEl = getById<HTMLElement>(root, "map-plot-3d");
		const plot2dEl = getById<HTMLElement>(root, "map-plot");
		if (!plot3dEl || !plot2dEl) return false;
		if (renderer) return true;
		try {
			renderer = new WebGL3DRenderer(plot3dEl, gridBounds, SURF_SIZE, XY_RATIO);
			return true;
		} catch (err) {
			console.warn("[Knowledge Topography] WebGL 3D unavailable:", err);
			return false;
		}
	}

	function enter25D(enterOptions?: { immediate?: boolean; silent?: boolean }): void {
		if (isActive) return;
		cancelAnim();
		if (!initRenderer() || !renderer || !plot3dEl) {
			isActive = false;
			setModeButtons("2d");
			const plot2dFallback = getById<HTMLElement>(root, "map-plot");
			if (plot2dFallback) plot2dFallback.classList.remove("is-dimmed");
			if (plot3dEl) plot3dEl.classList.remove("is-active");
			return;
		}
		const plot2dEl = getById<HTMLElement>(root, "map-plot");
		if (!plot2dEl) return;

		const immediate = !!enterOptions?.immediate;
		const silent = !!enterOptions?.silent;

		isActive = true;
		isTransitioning = false;
		host.hideNodeHoverCard();
		const arcs = getById<SVGElement>(root, "km-hover-arcs");
		if (arcs) arcs.innerHTML = "";
		setModeButtons("25d");
		currentSearchResults = host.getSearchResults();
		activeSurfaceGrid = prepareSurfaceGrid(host.getCurrentDensityGrid());

		renderer.resize();

		if (immediate) {
			const saved = readSavedCamera();
			camState.azimuth = saved ? saved.azimuth : DEFAULT_AZ;
			camState.elevation = saved ? saved.elevation : DEFAULT_EL;
			camState.distance = saved ? saved.distance : DEFAULT_DIST;
			camState.zRatio = saved ? saved.zRatio : DEFAULT_Z_RATIO;
			camState.center = saved ? { x: saved.cx, y: saved.cy, z: 0 } : { x: 0, y: 0, z: 0 };
			camState.aspectStretch = 1;
			camState.pointScale = 1;

			renderer.updateHeightfield(activeSurfaceGrid);
			renderer.updateTheme(host.getCurrentTheme());
			rebuildSceneGeometry();
			plot3dEl.classList.add("is-active");
			plot2dEl.classList.add("is-dimmed");
			bind3DListeners();
			onRegisterPeakProjector(project3DPeakAnchors);
			onRegisterPeakFocuser(focusPeak);
			applyCameraImmediate(true);
			if (!silent) {
				onModeChange?.("25d");
			}
			return;
		}

		if (!silent) {
			onModeChange?.("25d");
		}
		const vp = renderer.getViewportSize();
		const aspect = vp.width / Math.max(vp.height, 1);
		const range2d = host.get2DRange();
		const bSpan = gridBounds[1] - gridBounds[0] || 1;
		const xSpan = range2d?.xr ? Math.max(0.04, range2d.xr[1] - range2d.xr[0]) : bSpan;
		const ySpan = range2d?.yr ? Math.max(0.04, range2d.yr[1] - range2d.yr[0]) : bSpan;
		const cx = range2d?.xr ? (range2d.xr[0] + range2d.xr[1]) * 0.5 : (gridBounds[0] + gridBounds[1]) * 0.5;
		const cy = range2d?.yr ? (range2d.yr[0] + range2d.yr[1]) * 0.5 : (gridBounds[0] + gridBounds[1]) * 0.5;
		const startCenter = dataToSceneCenter(cx, cy);
		const startDist = renderer.getMatchingFlatDistance(ySpan / bSpan);
		const startStretch = aspect * (ySpan / xSpan);

		let targetCenter = { x: 0, y: 0, z: 0 };
		let targetDist = DEFAULT_DIST;
		const ratio = clamp(xSpan / bSpan, 0.25, 1.2);
		if (ratio < 0.88) {
			targetCenter = startCenter;
			targetDist = clamp(DEFAULT_DIST * Math.max(0.62, ratio), MIN_DIST, DEFAULT_DIST);
		}

		camState.azimuth = 0;
		camState.elevation = FLAT_EL;
		camState.distance = startDist;
		camState.zRatio = FLAT_Z_RATIO;
		camState.center = { x: startCenter.x, y: startCenter.y, z: 0 };
		camState.aspectStretch = startStretch;
		camState.pointScale = FLAT_POINT_SCALE;

		renderer.updateHeightfield(activeSurfaceGrid);
		renderer.updateTheme(host.getCurrentTheme());
		rebuildSceneGeometry();
		renderer.setCamera(camState);
		renderer.render();
		sync3DFocusArcs();

		bind3DListeners();
		onRegisterPeakProjector(project3DPeakAnchors);
		onRegisterPeakFocuser(focusPeak);

		enterRaf = window.requestAnimationFrame(() => {
			enterRaf = null;
			if (!isActive || !plot3dEl || !plot2dEl) return;
			plot3dEl.classList.add("is-active");
			plot2dEl.classList.add("is-dimmed");
			applyCameraImmediate(true);
			animateCameraTo(
				{
					azimuth: DEFAULT_AZ,
					elevation: DEFAULT_EL,
					distance: targetDist,
					zRatio: DEFAULT_Z_RATIO,
					center: targetCenter,
					aspectStretch: 1,
					pointScale: 1,
				},
				680,
				easeInOutCubic
			);
		});
	}

	function exit25D(exitOptions?: { silent?: boolean }): void {
		if (!isActive || !renderer) return;
		flushCameraSave();
		const silent = !!exitOptions?.silent;
		externalHoverPath = null;
		clear3DHover();
		const plot2dEl = getById<HTMLElement>(root, "map-plot");
		setModeButtons("2d");
		if (!silent) {
			onModeChange?.("2d");
		}
		const vp = renderer.getViewportSize();
		const targetCenterData = sceneCenterToData(camState.center.x, camState.center.y);
		const bSpan = gridBounds[1] - gridBounds[0] || 1;
		const zoomScale = clamp(camState.distance / DEFAULT_DIST, 0.35, 1.0);
		const halfSpan = zoomScale >= 0.88 ? bSpan * 0.5 : bSpan * zoomScale * 0.5;
		const mid = (gridBounds[0] + gridBounds[1]) * 0.5;
		const syncCx = zoomScale >= 0.88 ? mid : targetCenterData.x;
		const syncCy = zoomScale >= 0.88 ? mid : targetCenterData.y;
		const syncXr = [syncCx - halfSpan, syncCx + halfSpan];
		const syncYr = [syncCy - halfSpan, syncCy + halfSpan];
		const endCenter = dataToSceneCenter(syncCx, syncCy);
		const endDist = renderer.getMatchingFlatDistance((halfSpan * 2) / bSpan);
		const endStretch = vp.width / Math.max(vp.height, 1);

		animateCameraTo(
			{
				azimuth: 0,
				elevation: FLAT_EL,
				distance: endDist,
				zRatio: FLAT_Z_RATIO,
				center: endCenter,
				aspectStretch: endStretch,
				pointScale: FLAT_POINT_SCALE,
			},
			560,
			easeInOutCubic,
			() => {
				isActive = false;
				onRegisterPeakProjector(null);
				onRegisterPeakFocuser(null);
				unbind3DListeners();
				host.sync2DRange(syncXr, syncYr);
				if (plot2dEl) plot2dEl.classList.remove("is-dimmed");
				if (plot3dEl) plot3dEl.classList.remove("is-active");
				host.updatePeakPositionsNow();
				host.schedulePeakUpdate();
			}
		);
	}

	function onMode2dClick(): void {
		if (isActive) exit25D();
	}

	function onMode25dClick(): void {
		if (!isActive) enter25D();
	}

	function bindModeButtons(): void {
		if (modeButtonsBound) return;
		modeButtonsBound = true;
		setModeButtons("2d");
		const btn2d = getById<HTMLButtonElement>(root, "mode-2d-btn");
		const btn25d = getById<HTMLButtonElement>(root, "mode-25d-btn");
		if (btn2d) btn2d.addEventListener("click", onMode2dClick);
		if (btn25d) btn25d.addEventListener("click", onMode25dClick);
	}

	function dispose(): void {
		const btn2d = getById<HTMLButtonElement>(root, "mode-2d-btn");
		const btn25d = getById<HTMLButtonElement>(root, "mode-25d-btn");
		if (btn2d) btn2d.removeEventListener("click", onMode2dClick);
		if (btn25d) btn25d.removeEventListener("click", onMode25dClick);
		modeButtonsBound = false;
		dispose3D();
		isActive = false;
		onRegisterPeakProjector(null);
		onRegisterPeakFocuser(null);
	}

	return {
		isActive: () => isActive,
		isTransitioning: () => isTransitioning,
		getCameraState: () => ({
			azimuthDeg: Math.round((camState.azimuth * 180) / Math.PI),
			elevationDeg: Math.round((camState.elevation * 180) / Math.PI),
			distance: Number(camState.distance.toFixed(3)),
			zRatio: Number(camState.zRatio.toFixed(3)),
			center: {
				x: Number(camState.center.x.toFixed(3)),
				y: Number(camState.center.y.toFixed(3)),
			},
		}),
		getHoveredNote: () =>
			hoveredHit
				? {
						path: hoveredHit.pt.path,
						title: hoveredHit.pt.title,
						sx: Math.round(hoveredHit.sx),
						sy: Math.round(hoveredHit.sy),
				  }
				: null,
		getPickableSample: () => {
			if (!isActive || !renderer) return null;
			const vp = renderer.getViewportSize();
			const items = ensureProjectedNotesCache();
			let best: { path: string; title: string; sx: number; sy: number; linkCount: number } | null = null;
			let bestLinks = -1;
			for (let i = 0; i < items.length; i++) {
				const it = items[i];
				if (it.sx < 140 || it.sx > vp.width - 140 || it.sy < 150 || it.sy > vp.height - 150) {
					continue;
				}
				const outCount = (adjacencyOut.get(it.normPath) || new Set<string>()).size;
				const inCount = (adjacencyIn.get(it.normPath) || new Set<string>()).size;
				const total = outCount + inCount;
				if (total > bestLinks) {
					bestLinks = total;
					best = {
						path: it.pt.path,
						title: it.pt.title,
						sx: Math.round(it.sx),
						sy: Math.round(it.sy),
						linkCount: total,
					};
				}
			}
			return best;
		},
		enter: enter25D,
		exit: exit25D,
		resetCamera,
		focusPeak,
		focusNote,
		onThemeChange: (nextTheme) => {
			if (!isActive || !renderer) return;
			renderer.updateTheme(nextTheme || host.getCurrentTheme());
			refreshScene();
		},
		onFolderFilterChange: () => {
			if (!isActive) return;
			clear3DHover();
			refreshScene();
		},
		onTimeUpdate: (grid) => {
			if (!isActive || !renderer) return;
			activeSurfaceGrid = prepareSurfaceGrid(grid);
			renderer.updateHeightfield(activeSurfaceGrid);
			refreshScene();
		},
		onWikilinksToggle: () => refreshScene(),
		onFocusChange: () => refreshScene(),
		onSearchResults: (results) => {
			currentSearchResults = results || null;
			refreshScene();
		},
		onSearchSelectionChange: () => refreshScene(),
		projectDataPoint,
		renderHoverArcsForNote,
		clearHoverArcs,
		bindModeButtons,
		dispose,
	};
}
