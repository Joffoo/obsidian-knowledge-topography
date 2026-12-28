import { createMap3dController } from "./app3d";
import { Canvas2DRenderer, IncrementalKdeGrid } from "./canvas2d";
import { createDomEl } from "./dom";
import { FocusArcInput, renderFocusArcsSvg, ScreenArcPoint } from "./focusArcs";
import { SpatialGrid } from "./spatialGrid";
import {
	FocusLinkColors,
	Km3dApi,
	KmHostApi,
	MapRuntimeContext,
	ProjectedPeakAnchor,
	ProjectedPoint,
	RendererBootstrapData,
	RendererHostCallbacks,
	RendererMountHandle,
	RendererPoint,
	RendererTheme,
	SearchResultEntry,
} from "./types";

function byId<T extends Element = HTMLElement>(root: ParentNode, id: string): T | null {
	return root.querySelector<T>(`#${id}`);
}

function buildRuntimeSwatchGradient(theme: RendererTheme): string {
	const bg = theme.swatch_bg || theme.bg_color || "#ECE7DE";
	const mid = theme.swatch_mid || theme.secondary_color || bg;
	const acc = theme.swatch_accent || theme.accent_color || mid;
	return `linear-gradient(135deg, ${bg} 0%, ${bg} 38%, ${mid} 38%, ${mid} 72%, ${acc} 72%, ${acc} 100%)`;
}

function normalizePath(p: string | undefined | null): string {
	if (!p) return "";
	return p.split("\\").join("/");
}

function isShadowRootNode(node: ParentNode): node is ShadowRoot {
	if (typeof ShadowRoot === "undefined") return false;
	const candidate = node as ParentNode & { instanceOf?: (ctor: typeof ShadowRoot) => boolean };
	if (typeof candidate.instanceOf === "function") {
		return candidate.instanceOf(ShadowRoot);
	}
	return "host" in node && "mode" in node;
}

function appendQuadraticArc(
	xArr: Array<number | null>,
	yArr: Array<number | null>,
	p1: { x: number; y: number },
	p2: { x: number; y: number },
	segments?: number
): void {
	const segs = segments || 9;
	const dx = p2.x - p1.x;
	const dy = p2.y - p1.y;
	const dist = Math.hypot(dx, dy);
	if (dist < 0.0001) return;
	const curveAmp = Math.min(0.06, dist * 0.15);
	const nx = -dy / dist;
	const ny = dx / dist;
	const sign = p1.x + p1.y <= p2.x + p2.y ? 1 : -1;
	const cx = (p1.x + p2.x) * 0.5 + nx * curveAmp * sign;
	const cy = (p1.y + p2.y) * 0.5 + ny * curveAmp * sign;
	for (let s = 0; s <= segs; s++) {
		const t = s / segs;
		const inv = 1 - t;
		xArr.push(inv * inv * p1.x + 2 * inv * t * cx + t * t * p2.x);
		yArr.push(inv * inv * p1.y + 2 * inv * t * cy + t * t * p2.y);
	}
	xArr.push(null);
	yArr.push(null);
}

function getFocusLinkColors(theme: RendererTheme, densityRatio: number): FocusLinkColors {
	const alpha = densityRatio <= 0 ? 0.85 : Math.max(0.34, 0.85 - densityRatio * 0.51);
	const biAlpha = densityRatio <= 0 ? 0.92 : Math.max(0.38, 0.92 - densityRatio * 0.54);
	if (theme.is_dark) {
		return {
			out: `rgba(125, 211, 252, ${alpha.toFixed(2)})`,
			in: `rgba(110, 231, 183, ${alpha.toFixed(2)})`,
			bi: `rgba(252, 211, 77, ${biAlpha.toFixed(2)})`,
		};
	}
	return {
		out: `rgba(29, 94, 143, ${alpha.toFixed(2)})`,
		in: `rgba(44, 107, 75, ${alpha.toFixed(2)})`,
		bi: `rgba(180, 114, 10, ${biAlpha.toFixed(2)})`,
	};
}

function getWikilinksLineColor(theme: RendererTheme, dimmed: boolean): string {
	if (dimmed) {
		return theme.is_dark ? "rgba(255, 255, 255, 0.05)" : "rgba(30, 40, 60, 0.06)";
	}
	return theme.is_dark ? "rgba(226, 241, 255, 0.16)" : "rgba(30, 40, 60, 0.16)";
}

interface SearchRankBox {
	cx: number;
	cy: number;
	w: number;
	h: number;
}

interface HudDragState {
	pointerId: number;
	startX: number;
	startY: number;
	startLeft: number;
	startTop: number;
}

export function mountKnowledgeMap(
	container: HTMLElement | ShadowRoot,
	data: RendererBootstrapData,
	callbacks: RendererHostCallbacks = {}
): RendererMountHandle {
	const root: ParentNode = container;
	const hostEl: HTMLElement = isShadowRootNode(container)
		? (container.host as HTMLElement)
		: container;
	const ownerDoc = hostEl.ownerDocument || document;
	const isStandaloneBody = hostEl === ownerDoc.body;

	const vaultName = data.vaultName;
	const isZh = data.isZh;
	const initialStyle = data.initialStyle;
	const themesData = data.themesData;
	const peaksData = data.peaksData;
	const themesLabels = data.themesLabels;
	const allPoints = data.allPoints;
	const clustersData = data.clustersData;
	const gridBounds: [number, number] = [data.gridBounds[0], data.gridBounds[1]];
	const uniqueFolders = data.uniqueFolders;
	const initialDensityGrid: ArrayLike<number>[] =
		data.initialDensityGrid && data.initialDensityGrid.length >= 3
			? data.initialDensityGrid
			: new IncrementalKdeGrid(gridBounds, 160, 160).update(allPoints, allPoints.length);
	const showTimeSlider = data.showTimeSlider;
	const allLinks = data.allLinks;

	let isWikilinksVisible = Boolean(data.initialWikilinksVisible);
	let isSearchCollapsed = !!data.initialSearchCollapsed;
	let isHudHidden = !!data.initialHudHidden;
	let isToolbarCollapsed = !!data.initialToolbarCollapsed;
	let visibleFoldersSet = new Set(uniqueFolders);
	let isolatedFolderName: string | null = null;
	const folderCountsMap: Record<string, number> = {};
	for (let i = 0; i < allPoints.length; i++) {
		const fp = allPoints[i].folder || "/";
		folderCountsMap[fp] = (folderCountsMap[fp] || 0) + 1;
	}

	const pathCoordMap = new Map<string, RendererPoint>();
	for (let i = 0; i < allPoints.length; i++) {
		const p = allPoints[i];
		pathCoordMap.set(normalizePath(p.path), p);
	}

	const spatialGrid = new SpatialGrid<RendererPoint>(allPoints, 32, 0, 1);

	const degreeMap = new Map<string, number>();
	const adjacencyOut = new Map<string, Set<string>>();
	const adjacencyIn = new Map<string, Set<string>>();
	for (let i = 0; i < allLinks.length; i++) {
		const l = allLinks[i];
		const s = normalizePath(l.s);
		const t = normalizePath(l.t);
		if (!s || !t || s === t) continue;
		degreeMap.set(s, (degreeMap.get(s) || 0) + 1);
		degreeMap.set(t, (degreeMap.get(t) || 0) + 1);
		let outSet = adjacencyOut.get(s);
		if (!outSet) {
			outSet = new Set<string>();
			adjacencyOut.set(s, outSet);
		}
		outSet.add(t);
		let inSet = adjacencyIn.get(t);
		if (!inSet) {
			inSet = new Set<string>();
			adjacencyIn.set(t, inSet);
		}
		inSet.add(s);
	}
	const sortedDegrees = Array.from(degreeMap.values()).sort((a, b) => b - a);
	const hubThreshold = Math.max(
		10,
		sortedDegrees[Math.max(0, Math.floor(sortedDegrees.length * 0.05))] || 10
	);

	function isHubNode(pt: RendererPoint): boolean {
		const deg = degreeMap.get(normalizePath(pt.path)) || 0;
		const isMoc = String(pt.folder || "").toLowerCase().indexOf("moc") !== -1;
		return (isMoc && deg >= 2) || deg >= hubThreshold;
	}

	function getNodeMarkerSize(pt: RendererPoint): number {
		const deg = degreeMap.get(normalizePath(pt.path)) || 0;
		if (deg <= 0) return 5.2;
		const scaled = 6.2 + Math.log2(1 + deg) * 0.95;
		return Number(Math.min(isHubNode(pt) ? 11.4 : 9.8, scaled).toFixed(2));
	}

	function getThemeByKey(styleKey: string | null | undefined): RendererTheme {
		if (styleKey && themesData[styleKey]) return themesData[styleKey];
		return themesData[initialStyle] || themesData.shanshui || Object.values(themesData)[0];
	}

	function getCurrentStyleKey(): string {
		const sel = byId<HTMLSelectElement>(root, "style-select");
		return (sel && sel.value) || initialStyle;
	}

	function getCurrentTheme(): RendererTheme {
		return getThemeByKey(getCurrentStyleKey());
	}

	function emitOpenNote(url: string): void {
		if (callbacks.onOpenNote) {
			callbacks.onOpenNote(url);
			return;
		}
		window.location.href = url;
	}

	let selectedNotePath: string | null = null;
	let hoveredNotePath: string | null = null;
	let currentDensityGrid: ArrayLike<number>[] = initialDensityGrid;
	let currentActivePathSet: Set<string> | null = null;

	let peakBadgeNodes: HTMLButtonElement[] = [];
	let peakVisibleFlags: boolean[] = peaksData.map(() => true);
	let peakSizeCache: Array<{ w: number; h: number }> = [];
	let peakPositionRaf: number | null = null;
	let customPeakProjector: ((visFlags: boolean[]) => ProjectedPeakAnchor[] | null) | null = null;
	let customPeakFocuser: ((clusterIdx: number) => void) | null = null;

	let searchRankResults: SearchResultEntry[] = [];
	let searchRankNodes: HTMLButtonElement[] = [];
	let searchRankSelectedIndex = 0;
	let searchRankBoxesCache: SearchRankBox[] = [];
	let lastSearchResults: SearchResultEntry[] | null = null;
	let lastSelectedResultIndex = 0;

	let canvas2d: Canvas2DRenderer | null = null;
	let km3d: Km3dApi | null = null;
	let isDisposed = false;
	let playTimer: number | null = null;
	let rafTimeSchedule: number | null = null;
	const cleanupListeners: Array<() => void> = [];

	function addManagedListener(
		target: EventTarget,
		type: string,
		listener: EventListenerOrEventListenerObject,
		options?: AddEventListenerOptions | boolean
	): void {
		target.addEventListener(type, listener, options);
		cleanupListeners.push(() => target.removeEventListener(type, listener, options));
	}

	function getVisibleFolderSet(): Set<string> | null {
		if (visibleFoldersSet.size === uniqueFolders.length) {
			return null;
		}
		return new Set(visibleFoldersSet);
	}

	function getVisiblePathSet(): Set<string> | null {
		const visibleFolders = getVisibleFolderSet();
		const timePathSet = currentActivePathSet;
		if (visibleFolders === null && timePathSet === null) {
			return null;
		}
		const result = new Set<string>();
		for (let i = 0; i < allPoints.length; i++) {
			const p = allPoints[i];
			const normPath = normalizePath(p.path);
			if (visibleFolders !== null && !visibleFolders.has(p.folder || "/")) {
				continue;
			}
			if (timePathSet !== null && !timePathSet.has(normPath)) {
				continue;
			}
			result.add(normPath);
		}
		return result;
	}

	function updateFolderPillStates(): void {
		const bar = byId(root, "folder-filter-bar");
		if (!bar) return;
		const pills = bar.querySelectorAll(".folder-pill");
		pills.forEach((pill) => {
			const folderName = pill.getAttribute("data-folder") || "";
			const isVis = visibleFoldersSet.has(folderName);
			const isIso = isolatedFolderName === folderName;
			pill.classList.toggle("is-hidden", !isVis);
			pill.classList.toggle("is-isolated", isIso);
			pill.setAttribute("aria-pressed", isVis ? "true" : "false");
		});
	}

	function updateFocusLinks(): void {
		if (km3d && km3d.isActive()) {
			km3d.onFocusChange(hoveredNotePath || selectedNotePath);
			return;
		}
		const arcsEl = byId<SVGElement>(root, "km-hover-arcs");
		if (!arcsEl) return;
		const targetPath = hoveredNotePath || selectedNotePath;
		if (!targetPath || !canvas2d) {
			arcsEl.innerHTML = "";
			return;
		}
		const normTarget = normalizePath(targetPath);
		const origin = pathCoordMap.get(normTarget);
		if (!origin) {
			arcsEl.innerHTML = "";
			return;
		}
		const curTheme = getCurrentTheme();
		const visibleSet = getVisiblePathSet();
		const outSet = adjacencyOut.get(normTarget) || new Set<string>();
		const inSet = adjacencyIn.get(normTarget) || new Set<string>();
		const allSet = new Set<string>();
		outSet.forEach((p) => allSet.add(p));
		inSet.forEach((p) => allSet.add(p));

		const pairs: Array<{ p2: RendererPoint; kind: "bi" | "out" | "in" }> = [];
		allSet.forEach((other) => {
			if (visibleSet && !visibleSet.has(other)) return;
			const p2 = pathCoordMap.get(other);
			if (!p2) return;
			const isOut = outSet.has(other);
			const isIn = inSet.has(other);
			const kind = isOut && isIn ? "bi" : isOut ? "out" : "in";
			pairs.push({ p2, kind });
		});
		if (pairs.length === 0) {
			arcsEl.innerHTML = "";
			return;
		}
		const densityRatio = pairs.length <= 20 ? 0 : Math.min(1, (pairs.length - 20) / 140);
		const colors = getFocusLinkColors(curTheme, densityRatio);
		const arcInputs: FocusArcInput[] = [];
		for (let i = 0; i < pairs.length; i++) {
			const pair = pairs[i];
			const ax: Array<number | null> = [];
			const ay: Array<number | null> = [];
			if (pair.kind === "in") {
				appendQuadraticArc(ax, ay, pair.p2, origin, 12);
			} else {
				appendQuadraticArc(ax, ay, origin, pair.p2, 12);
			}
			const screenPts: ScreenArcPoint[] = [];
			for (let k = 0; k < ax.length; k++) {
				const vx = ax[k];
				const vy = ay[k];
				if (vx === null || vy === null) continue;
				const proj = canvas2d.projectPoint(vx, vy);
				if (isNaN(proj.sx) || isNaN(proj.sy)) continue;
				screenPts.push({ sx: proj.sx, sy: proj.sy });
			}
			if (screenPts.length >= 2) {
				arcInputs.push({
					kind: pair.kind,
					points: screenPts,
					startPad: pair.kind === "in" ? 7.5 : 11.5,
					endPad: pair.kind === "in" ? 11.5 : 7.5,
				});
			}
		}
		renderFocusArcsSvg(arcsEl, arcInputs, colors, densityRatio);
	}

	function findSearchMatchPercent(normPath: string): number | null {
		if (!Array.isArray(lastSearchResults) || lastSearchResults.length === 0) return null;
		for (let i = 0; i < lastSearchResults.length; i++) {
			if (normalizePath(lastSearchResults[i].path) === normPath) {
				return typeof lastSearchResults[i].similarityPercent === "number"
					? lastSearchResults[i].similarityPercent!
					: null;
			}
		}
		return null;
	}

	function positionNodeHoverCard(sx: number, sy: number): void {
		const ring = byId<HTMLElement>(root, "km-node-hover-ring");
		const tip = byId<HTMLElement>(root, "km-node-hover-tooltip");
		if (ring) {
			ring.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
			ring.classList.add("is-visible");
		}
		const stage = byId<HTMLElement>(root, "main-stage");
		if (tip && stage) {
			const rect = stage.getBoundingClientRect();
			const ttW = tip.offsetWidth || 200;
			const ttH = tip.offsetHeight || 68;
			const maxLeft = Math.max(12, rect.width - ttW - 12);
			const left = Math.max(12, Math.min(maxLeft, sx - ttW * 0.5));
			let top = sy - ttH - 14;
			if (top < 64) {
				top = Math.min(Math.max(12, rect.height - ttH - 12), sy + 18);
			}
			tip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
			tip.classList.add("is-visible");
		}
	}

	function showNodeHoverCard(
		pt: RendererPoint,
		sx: number,
		sy: number,
		theme?: RendererTheme,
		matchPct?: number | null
	): void {
		if (!pt) return;
		const curTheme = theme || getThemeByKey(initialStyle);
		const tip = byId<HTMLElement>(root, "km-node-hover-tooltip");
		if (tip) {
			const normPath = normalizePath(pt.path);
			const folderName = pt.folder || "/";
			const fIdx = uniqueFolders.indexOf(folderName);
			const palette = curTheme.scatter_palette || ["#4A90E2"];
			const dotColor = palette[(fIdx >= 0 ? fIdx : 0) % palette.length];
			const cluster = clustersData.find((c) => c.id === pt.clusterId);
			const domainLabel = cluster && cluster.domain ? cluster.domain : "";
			const outSet = adjacencyOut.get(normPath) || new Set<string>();
			const inSet = adjacencyIn.get(normPath) || new Set<string>();
			const uniqueLinks = new Set<string>();
			outSet.forEach((p) => uniqueLinks.add(p));
			inSet.forEach((p) => uniqueLinks.add(p));
			const linkCount = uniqueLinks.size;
			const simPct = typeof matchPct === "number" ? matchPct : findSearchMatchPercent(normPath);
			const titleEl = createDomEl(ownerDoc, "div");
			titleEl.className = "km-node-tt-title";
			titleEl.textContent = pt.title || pt.path;

			const metaEl = createDomEl(ownerDoc, "div");
			metaEl.className = "km-node-tt-meta";
			const dotEl = createDomEl(ownerDoc, "span");
			dotEl.className = "km-node-tt-dot";
			dotEl.style.backgroundColor = dotColor;
			const folderEl = createDomEl(ownerDoc, "span");
			folderEl.textContent = folderName;
			metaEl.append(dotEl, folderEl);
			if (domainLabel) {
				const sepEl = createDomEl(ownerDoc, "span");
				sepEl.textContent = "·";
				const domainEl = createDomEl(ownerDoc, "span");
				domainEl.textContent = domainLabel;
				metaEl.append(sepEl, domainEl);
			}
			if (linkCount > 0) {
				const linksEl = createDomEl(ownerDoc, "span");
				linksEl.className = "km-node-tt-links";
				linksEl.textContent = `${linkCount}${isZh ? " 双链" : " links"}`;
				metaEl.appendChild(linksEl);
			}
			if (typeof simPct === "number") {
				const matchEl = createDomEl(ownerDoc, "span");
				matchEl.className = "km-node-tt-match";
				matchEl.textContent = `${simPct}%${isZh ? " 匹配" : " match"}`;
				metaEl.appendChild(matchEl);
			}

			const hintEl = createDomEl(ownerDoc, "div");
			hintEl.className = "km-node-tt-hint";
			hintEl.textContent = isZh ? "点击在 Obsidian 中打开" : "CLICK TO OPEN IN OBSIDIAN";
			tip.replaceChildren(titleEl, metaEl, hintEl);
		}
		positionNodeHoverCard(sx, sy);
	}

	function hideNodeHoverCard(): void {
		const tip = byId(root, "km-node-hover-tooltip");
		if (tip) tip.classList.remove("is-visible");
		const ring = byId(root, "km-node-hover-ring");
		if (ring) ring.classList.remove("is-visible");
		const plotEl = byId(root, "map-plot");
		if (plotEl) plotEl.classList.remove("is-hovering-note");
	}

	function applyFolderVisibility(): void {
		hideNodeHoverCard();
		updateFolderPillStates();
		if (canvas2d) {
			canvas2d.setVisiblePathSet(getVisiblePathSet());
		}
		updateFocusLinks();
		updateSearchRankPositionsNow();
		if (callbacks.onFolderFilterChange) {
			callbacks.onFolderFilterChange(visibleFoldersSet);
		}
		if (typeof window.__kmOnFolderFilterChange === "function") {
			window.__kmOnFolderFilterChange(visibleFoldersSet);
		}
		if (km3d && km3d.isActive()) {
			km3d.onFolderFilterChange(visibleFoldersSet);
		}
	}

	function renderFolderFilterBar(theme: RendererTheme): void {
		const bar = byId(root, "folder-filter-bar");
		if (!bar) return;
		if (bar.children.length !== uniqueFolders.length) {
			bar.innerHTML = "";
			for (let i = 0; i < uniqueFolders.length; i++) {
				const folderName = uniqueFolders[i];
				const btn = createDomEl(ownerDoc, "button");
				btn.type = "button";
				btn.className = "folder-pill";
				btn.setAttribute("data-folder", folderName);
				btn.setAttribute(
					"title",
					isZh ? "单击切换显隐，双击单独聚焦" : "Click to toggle, double-click to isolate"
				);
				const dot = createDomEl(ownerDoc, "span");
				dot.className = "folder-pill-dot";
				const nameSpan = createDomEl(ownerDoc, "span");
				nameSpan.className = "folder-pill-name";
				nameSpan.textContent = folderName;
				const countSpan = createDomEl(ownerDoc, "span");
				countSpan.className = "folder-pill-count";
				countSpan.textContent = String(folderCountsMap[folderName] || 0);
				btn.appendChild(dot);
				btn.appendChild(nameSpan);
				btn.appendChild(countSpan);
				let clickTimer: number | null = null;
				btn.addEventListener("click", () => {
					if (clickTimer) window.clearTimeout(clickTimer);
					clickTimer = window.setTimeout(() => {
						clickTimer = null;
						isolatedFolderName = null;
						if (visibleFoldersSet.has(folderName)) {
							if (visibleFoldersSet.size === 1) {
								visibleFoldersSet = new Set(uniqueFolders);
							} else {
								visibleFoldersSet.delete(folderName);
							}
						} else {
							visibleFoldersSet.add(folderName);
						}
						applyFolderVisibility();
					}, 220);
				});
				btn.addEventListener("dblclick", (e) => {
					e.preventDefault();
					if (clickTimer) {
						window.clearTimeout(clickTimer);
						clickTimer = null;
					}
					if (isolatedFolderName === folderName && visibleFoldersSet.size === 1) {
						isolatedFolderName = null;
						visibleFoldersSet = new Set(uniqueFolders);
					} else {
						isolatedFolderName = folderName;
						visibleFoldersSet = new Set([folderName]);
					}
					applyFolderVisibility();
				});
				bar.appendChild(btn);
			}
		}
		const palette = theme.scatter_palette || ["#4A90E2"];
		const pills = bar.querySelectorAll(".folder-pill");
		pills.forEach((pill, idx) => {
			const dot = pill.querySelector<HTMLElement>(".folder-pill-dot");
			if (dot) {
				dot.style.backgroundColor = palette[idx % palette.length];
			}
		});
		updateFolderPillStates();
	}

	function syncThemeCssVars(theme: RendererTheme): void {
		const darkFlag = theme.is_dark ? "true" : "false";
		hostEl.setAttribute("data-theme", theme.id);
		hostEl.setAttribute("data-dark", darkFlag);
		const vars = theme.css_vars || {};
		const keys = Object.keys(vars);
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			hostEl.style.setProperty(key, vars[key]);
		}
		if (isStandaloneBody) {
			const docEl = ownerDoc.documentElement;
			docEl.setAttribute("data-theme", theme.id);
			docEl.setAttribute("data-dark", darkFlag);
			for (let i = 0; i < keys.length; i++) {
				const key = keys[i];
				docEl.style.setProperty(key, vars[key]);
			}
		}
	}

	function syncWikilinksUi(): void {
		const btn = byId(root, "wikilinks-toggle-btn");
		if (btn) {
			btn.setAttribute("aria-pressed", isWikilinksVisible ? "true" : "false");
		}
		if (canvas2d) {
			canvas2d.setWikilinksVisible(isWikilinksVisible);
		}
	}

	function toggleWikilinks(forceState?: boolean): void {
		isWikilinksVisible = typeof forceState === "boolean" ? forceState : !isWikilinksVisible;

		syncWikilinksUi();
		if (km3d && km3d.isActive()) {
			km3d.onWikilinksToggle(isWikilinksVisible);
		}
		if (callbacks.onWikilinksChange) {
			callbacks.onWikilinksChange(isWikilinksVisible);
		}
	}

	function renderPeakBadgeContent(
		node: HTMLElement,
		theme: RendererTheme,
		marker: string,
		label: string
	): void {
		const badgeType = theme.peak_badge_type || "stamp";
		const markerSpan = createDomEl(ownerDoc, "span");
		markerSpan.className = "km-peak-marker";
		const labelSpan = createDomEl(ownerDoc, "span");
		labelSpan.className = "km-peak-label";

		if (badgeType === "star") {
			markerSpan.textContent = `✦ ${marker}`;
			labelSpan.textContent = label;
		} else if (badgeType === "hud_dot") {
			const dotSpan = createDomEl(ownerDoc, "span");
			dotSpan.className = "km-peak-dot";
			const textSpan = createDomEl(ownerDoc, "span");
			textSpan.textContent = marker;
			markerSpan.append(dotSpan, textSpan);
			labelSpan.textContent = label.toUpperCase();
		} else if (badgeType === "swiss_box" || badgeType === "crosshair") {
			markerSpan.textContent = marker;
			labelSpan.textContent = label.toUpperCase();
		} else {
			markerSpan.textContent = marker;
			labelSpan.textContent = label;
		}
		node.replaceChildren(markerSpan, labelSpan);
	}

	function smoothZoomToPeak(clusterIdx: number): void {
		const cluster = clustersData[clusterIdx];
		if (!canvas2d || !cluster) return;
		const notes = allPoints.filter((p) => p.clusterId === cluster.id);
		let span = 0.34;
		if (notes.length >= 4) {
			let maxDist = 0;
			for (let i = 0; i < notes.length; i++) {
				const d = Math.max(Math.abs(notes[i].x - cluster.x), Math.abs(notes[i].y - cluster.y));
				if (d > maxDist) maxDist = d;
			}
			span = Math.max(0.24, Math.min(0.46, maxDist * 1.45));
		}
		canvas2d.animateRangeTo(
			[cluster.x - span, cluster.x + span],
			[cluster.y - span * 0.78, cluster.y + span * 0.78],
			420
		);
	}

	function schedulePeakPositionUpdate(): void {
		if (peakPositionRaf !== null) return;
		peakPositionRaf = window.requestAnimationFrame(updatePeakPositionsNow);
	}

	function ensurePeakBadges(theme: RendererTheme): void {
		const layer = byId(root, "peak-badges-layer");
		if (!layer) return;
		const markers = theme.peak_markers || ["I", "II", "III", "IV", "V"];
		const badgeType = theme.peak_badge_type || "stamp";
		if (peakBadgeNodes.length !== peaksData.length) {
			layer.innerHTML = "";
			peakBadgeNodes = [];
			for (let i = 0; i < peaksData.length; i++) {
				const btn = createDomEl(ownerDoc, "button");
				btn.type = "button";
				btn.className = "km-peak-badge";
				btn.setAttribute("data-peak-idx", String(i));
				const idx = i;
				btn.addEventListener("click", (e) => {
					e.stopPropagation();
					if (customPeakFocuser) {
						customPeakFocuser(idx);
					} else {
						smoothZoomToPeak(idx);
					}
				});
				layer.appendChild(btn);
				peakBadgeNodes.push(btn);
			}
		}
		for (let i = 0; i < peakBadgeNodes.length; i++) {
			const node = peakBadgeNodes[i];
			const marker = markers[i % markers.length];
			const label = themesLabels[i] || `PEAK ${i + 1}`;
			node.setAttribute("data-badge-type", badgeType);
			node.style.fontFamily = theme.font_family_web;
			renderPeakBadgeContent(node, theme, marker, label);
			node.classList.toggle("is-hidden", !peakVisibleFlags[i]);
		}
		peakSizeCache = peakBadgeNodes.map((node) => {
			const rect = node.getBoundingClientRect();
			return { w: Math.max(64, rect.width || 96), h: Math.max(24, rect.height || 28) };
		});
		schedulePeakPositionUpdate();
	}

	function get2DPeakAnchors(): ProjectedPeakAnchor[] {
		if (!canvas2d) return [];
		const anchors: ProjectedPeakAnchor[] = [];
		for (let i = 0; i < peaksData.length; i++) {
			const p = peaksData[i];
			const proj = canvas2d.projectPoint(p.x, p.y);
			anchors.push({
				idx: i,
				ax: proj.sx,
				ay: proj.sy,
				visible: !!peakVisibleFlags[i],
			});
		}
		return anchors;
	}

	function layoutPeakBadgesFromAnchors(anchors: ProjectedPeakAnchor[]): void {
		const layer = byId<HTMLElement>(root, "peak-badges-layer");
		const leaders = byId<SVGElement>(root, "peak-leaders-layer");
		if (!layer || !leaders || peakBadgeNodes.length === 0) return;
		const vw = layer.clientWidth || window.innerWidth;
		const vh = layer.clientHeight || window.innerHeight;
		const marginX = 16;
		const marginTop = vw <= 1020 ? 114 : 64;
		const marginBottom = 74;
		const padX = 14;
		const padY = 12;

		interface LayoutItem {
			idx: number;
			node: HTMLButtonElement;
			ax: number;
			ay: number;
			baseX: number;
			baseY: number;
			cx: number;
			cy: number;
			w: number;
			h: number;
		}
		const items: LayoutItem[] = [];
		for (let i = 0; i < anchors.length; i++) {
			const a = anchors[i];
			const node = peakBadgeNodes[a.idx];
			if (!node) continue;
			const inside =
				a.visible && a.ax >= -40 && a.ax <= vw + 40 && a.ay >= -40 && a.ay <= vh + 40;
			if (!inside) {
				node.classList.add("is-offscreen");
				continue;
			}
			node.classList.remove("is-offscreen");
			const sz = peakSizeCache[a.idx] || { w: 100, h: 28 };
			const baseOffsetY = -Math.max(20, sz.h * 0.85);
			const cx = Math.max(marginX + sz.w / 2, Math.min(vw - marginX - sz.w / 2, a.ax));
			const cy = Math.max(
				marginTop + sz.h / 2,
				Math.min(vh - marginBottom - sz.h / 2, a.ay + baseOffsetY)
			);
			items.push({
				idx: a.idx,
				node,
				ax: a.ax,
				ay: a.ay,
				baseX: cx,
				baseY: cy,
				cx,
				cy,
				w: sz.w,
				h: sz.h,
			});
		}

		for (let iter = 0; iter < 18; iter++) {
			for (let i = 0; i < items.length; i++) {
				for (let j = i + 1; j < items.length; j++) {
					const a = items[i];
					const b = items[j];
					const overlapX = (a.w + b.w) * 0.5 + padX - Math.abs(a.cx - b.cx);
					const overlapY = (a.h + b.h) * 0.5 + padY - Math.abs(a.cy - b.cy);
					if (overlapX > 0 && overlapY > 0) {
						if (overlapY <= overlapX * 1.15) {
							const dirY = a.cy <= b.cy ? -1 : 1;
							const shift = overlapY * 0.54;
							a.cy += dirY * shift;
							b.cy -= dirY * shift;
						} else {
							const dirX = a.cx <= b.cx ? -1 : 1;
							const shift = overlapX * 0.54;
							a.cx += dirX * shift;
							b.cx -= dirX * shift;
						}
					}
				}
			}
			if (searchRankBoxesCache.length > 0) {
				const rankPadX = 8;
				const rankPadY = 6;
				for (let i = 0; i < items.length; i++) {
					const it = items[i];
					for (let k = 0; k < searchRankBoxesCache.length; k++) {
						const rb = searchRankBoxesCache[k];
						const overlapX = (it.w + rb.w) * 0.5 + rankPadX - Math.abs(it.cx - rb.cx);
						const overlapY = (it.h + rb.h) * 0.5 + rankPadY - Math.abs(it.cy - rb.cy);
						if (overlapX > 0 && overlapY > 0) {
							if (overlapY <= overlapX * 1.2) {
								it.cy += (it.cy <= rb.cy ? -1 : 1) * overlapY;
							} else {
								it.cx += (it.cx <= rb.cx ? -1 : 1) * overlapX;
							}
						}
					}
				}
			}
			for (let i = 0; i < items.length; i++) {
				const it = items[i];
				it.cx += (it.baseX - it.cx) * 0.06;
				it.cy += (it.baseY - it.cy) * 0.06;
				it.cx = Math.max(marginX + it.w / 2, Math.min(vw - marginX - it.w / 2, it.cx));
				it.cy = Math.max(marginTop + it.h / 2, Math.min(vh - marginBottom - it.h / 2, it.cy));
			}
		}

		const curTheme = getCurrentTheme();
		const leaderColor = curTheme.is_dark
			? "rgba(226, 241, 255, 0.42)"
			: "rgba(28, 35, 33, 0.34)";
		const dotColor = curTheme.accent_color || leaderColor;
		const svgNs = "http://www.w3.org/2000/svg";
		const leaderEls: SVGElement[] = [];

		for (let i = 0; i < items.length; i++) {
			const it = items[i];
			const tx = Math.round(it.cx - it.w / 2);
			const ty = Math.round(it.cy - it.h / 2);
			it.node.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;

			const dist = Math.hypot(it.cx - it.ax, it.cy - it.ay);
			if (dist > 34) {
				const attachX = Math.max(tx + 8, Math.min(tx + it.w - 8, it.ax));
				const attachY = it.cy < it.ay ? ty + it.h : ty;
				const lineEl = ownerDoc.createElementNS(svgNs, "line");
				lineEl.setAttribute("x1", it.ax.toFixed(1));
				lineEl.setAttribute("y1", it.ay.toFixed(1));
				lineEl.setAttribute("x2", attachX.toFixed(1));
				lineEl.setAttribute("y2", attachY.toFixed(1));
				lineEl.setAttribute("stroke", leaderColor);
				lineEl.setAttribute("stroke-width", "1");
				lineEl.setAttribute("stroke-dasharray", "2.5 3");
				leaderEls.push(lineEl);

				const circleEl = ownerDoc.createElementNS(svgNs, "circle");
				circleEl.setAttribute("cx", it.ax.toFixed(1));
				circleEl.setAttribute("cy", it.ay.toFixed(1));
				circleEl.setAttribute("r", "2.6");
				circleEl.setAttribute("fill", dotColor);
				circleEl.setAttribute("opacity", "0.82");
				leaderEls.push(circleEl);
			}
		}
		leaders.replaceChildren(...leaderEls);
	}

	function updatePeakPositionsNow(): void {
		peakPositionRaf = null;
		updateSearchRankPositionsNow();
		if (customPeakProjector) {
			const customAnchors = customPeakProjector(peakVisibleFlags);
			if (customAnchors) {
				layoutPeakBadgesFromAnchors(customAnchors);
				return;
			}
		}
		layoutPeakBadgesFromAnchors(get2DPeakAnchors());
	}

	function updatePeakBadgesVisibility(activePoints: RendererPoint[] | null): void {
		if (!activePoints) {
			peakVisibleFlags = peaksData.map(() => true);
		} else {
			const counts = new Map<number, number>();
			for (let i = 0; i < activePoints.length; i++) {
				const cid = activePoints[i].clusterId;
				counts.set(cid, (counts.get(cid) || 0) + 1);
			}
			peakVisibleFlags = clustersData.map((c) => (counts.get(c.id) || 0) >= 2);
		}
		for (let i = 0; i < peakBadgeNodes.length; i++) {
			peakBadgeNodes[i].classList.toggle("is-hidden", !peakVisibleFlags[i]);
		}
		schedulePeakPositionUpdate();
	}

	function projectSearchRankPoint(x: number, y: number): ProjectedPoint | null {
		if (km3d && km3d.isActive()) {
			return km3d.projectDataPoint(x, y);
		}
		if (!canvas2d) return null;
		return canvas2d.projectPoint(x, y);
	}

	function updateSearchRankPositionsNow(): void {
		const layer = byId(root, "search-rank-layer");
		searchRankBoxesCache = [];
		if (!layer || searchRankNodes.length === 0) return;
		const visiblePathSet = getVisiblePathSet();
		for (let i = 0; i < searchRankNodes.length; i++) {
			const node = searchRankNodes[i];
			const r = searchRankResults[i];
			if (!r) {
				node.classList.add("is-offscreen");
				continue;
			}
			const normPath = normalizePath(r.path);
			if (visiblePathSet && !visiblePathSet.has(normPath)) {
				node.classList.add("is-offscreen");
				continue;
			}
			const proj = projectSearchRankPoint(r.x, r.y);
			if (!proj || !proj.inside) {
				node.classList.add("is-offscreen");
				continue;
			}
			node.classList.remove("is-offscreen");
			const offsetY = i === searchRankSelectedIndex ? 15 : 13;
			node.style.transform = `translate3d(${proj.sx.toFixed(1)}px, ${(proj.sy + offsetY).toFixed(
				1
			)}px, 0) translate(-50%, 0)`;
			const labelLen = String(node.textContent || "#1").length;
			searchRankBoxesCache.push({
				cx: proj.sx,
				cy: proj.sy + offsetY + 9.5,
				w: Math.max(26, labelLen * 7 + 12),
				h: 20,
			});
		}
	}

	function setSelectedSearchRankIndex(idx: number): void {
		searchRankSelectedIndex = typeof idx === "number" ? idx : 0;
		for (let i = 0; i < searchRankNodes.length; i++) {
			searchRankNodes[i].classList.toggle("is-selected", i === searchRankSelectedIndex);
		}
		if (canvas2d) {
			canvas2d.setSearchState(lastSearchResults, searchRankSelectedIndex);
		}
		schedulePeakPositionUpdate();
	}

	function clearSearchRankBadges(): void {
		searchRankResults = [];
		searchRankNodes = [];
		searchRankSelectedIndex = 0;
		searchRankBoxesCache = [];
		const layer = byId(root, "search-rank-layer");
		if (layer) layer.innerHTML = "";
		if (canvas2d) {
			canvas2d.setSearchState(null, 0);
		}
		schedulePeakPositionUpdate();
	}

	function syncSearchListSelection(idx: number): void {
		lastSelectedResultIndex = idx;
		const searchResultsList = byId(root, "search-results-list");
		if (!searchResultsList) return;
		const prevSelected = searchResultsList.querySelector(".selected");
		if (prevSelected) prevSelected.classList.remove("selected");
		const items = searchResultsList.querySelectorAll(".search-result-item");
		const target = items[idx] as HTMLElement | undefined;
		if (target) {
			target.classList.add("selected");
			if (typeof target.scrollIntoView === "function") {
				target.scrollIntoView({ block: "nearest" });
			}
		}
	}

	function setPanelExpanded(expanded: boolean): void {
		const searchResultsPanel = byId(root, "search-results-panel");
		const searchToggleBtn = byId<HTMLButtonElement>(root, "search-toggle-btn");
		const hudEl = byId(root, "radar-hud");
		if (!searchResultsPanel) return;
		if (expanded) {
			if (window.innerWidth <= 1020 && hudEl) {
				hudEl.classList.remove("active");
			}
			searchResultsPanel.classList.add("active");
			if (searchToggleBtn) {
				searchToggleBtn.classList.remove("search-toggle-collapsed");
				searchToggleBtn.title = isZh ? "收起搜索结果" : "Collapse results";
			}
		} else {
			searchResultsPanel.classList.remove("active");
			if (searchToggleBtn) {
				searchToggleBtn.classList.add("search-toggle-collapsed");
				searchToggleBtn.title = isZh ? "展开搜索结果" : "Expand results";
			}
		}
	}

	function locateNoteOnMap(targetPath: string): void {
		if (!allPoints || allPoints.length === 0) return;
		const cleanTarget = normalizePath(targetPath);
		const pt = pathCoordMap.get(cleanTarget);
		if (!pt) {
			console.warn("[Knowledge Topography] Note not found on map:", targetPath);
			return;
		}

		if (km3d && km3d.isActive()) {
			selectedNotePath = cleanTarget;
			if (canvas2d) canvas2d.setSelectedNotePath(cleanTarget);
			km3d.focusNote(pt);
		} else if (canvas2d) {
			const span = 0.28;
			selectedNotePath = cleanTarget;
			canvas2d.setSelectedNotePath(cleanTarget);
			canvas2d.animateRangeTo([pt.x - span, pt.x + span], [pt.y - span, pt.y + span], 380);
			updateFocusLinks();
		}

		let summitDomain = isZh ? "未分类区域" : "Unclassified";
		const cluster = clustersData.find((c) => c.id === pt.clusterId);
		if (cluster && cluster.domain) {
			summitDomain = cluster.domain;
		}

		const neighbors = spatialGrid
			.queryTopKNearest(pt.x, pt.y, 3, (p) => normalizePath(p.path) === cleanTarget)
			.map((hit) => ({
				path: hit.point.path,
				title: hit.point.title,
				dist: hit.dist,
			}));

		const outgoingSet = adjacencyOut.get(cleanTarget) || new Set<string>();
		const incomingSet = adjacencyIn.get(cleanTarget) || new Set<string>();
		const allConnected = new Set<string>();
		outgoingSet.forEach((p) => allConnected.add(p));
		incomingSet.forEach((p) => allConnected.add(p));
		const connectedList: Array<{
			path: string;
			title: string;
			type: "out" | "in" | "bi";
			label: string;
		}> = [];
		allConnected.forEach((p) => {
			const isOut = outgoingSet.has(p);
			const isIn = incomingSet.has(p);
			let type: "out" | "in" | "bi" = "out";
			let label = isZh ? "↗ 出链" : "↗ Out";
			if (isOut && isIn) {
				type = "bi";
				label = isZh ? "⇄ 互链" : "⇄ Both";
			} else if (isIn) {
				type = "in";
				label = isZh ? "↙ 反链" : "↙ In";
			}
			const ptObj = pathCoordMap.get(p);
			let title = ptObj ? ptObj.title : "";
			if (!title) {
				const lastPart = p.split("/").pop() || p;
				title = lastPart.endsWith(".md") ? lastPart.slice(0, -3) : lastPart;
			}
			connectedList.push({ path: p, title, type, label });
		});

		const hudEl = byId(root, "radar-hud");
		if (hudEl) {
			const noteTitleEl = byId(root, "hud-note-title");
			const peakDomainEl = byId(root, "hud-peak-domain");
			const neighborsEl = byId(root, "hud-neighbors");
			const wikilinksEl = byId(root, "hud-wikilinks");
			const wikilinksCountEl = byId(root, "hud-wikilinks-count");

			if (noteTitleEl) noteTitleEl.textContent = pt.title || pt.path.split("/").pop() || pt.path;
			if (peakDomainEl) peakDomainEl.textContent = summitDomain;

			if (neighborsEl) {
				neighborsEl.innerHTML = "";
				neighbors.forEach((n) => {
					const item = createDomEl(ownerDoc, "a");
					item.className = "hud-neighbor-item";
					const openUrl = `obsidian://open?vault=${encodeURIComponent(
						vaultName
					)}&file=${encodeURIComponent(n.path)}`;
					item.href = openUrl;
					item.title = n.path;

					const titleSpan = createDomEl(ownerDoc, "span");
					titleSpan.className = "hud-neighbor-title";
					titleSpan.textContent = n.title;

					const distSpan = createDomEl(ownerDoc, "span");
					distSpan.className = "hud-neighbor-dist";
					const simPct = Math.max(10, Math.round((1 - n.dist / 0.5) * 100));
					distSpan.textContent = `~${simPct}%`;

					item.appendChild(titleSpan);
					item.appendChild(distSpan);
					item.addEventListener("click", (e) => {
						e.preventDefault();
						emitOpenNote(openUrl);
					});
					neighborsEl.appendChild(item);
				});
			}

			if (wikilinksCountEl) {
				wikilinksCountEl.textContent = `${connectedList.length}${isZh ? " 篇关联" : " linked"}`;
			}

			if (wikilinksEl) {
				wikilinksEl.innerHTML = "";
				if (connectedList.length === 0) {
					const emptyEl = createDomEl(ownerDoc, "div");
					emptyEl.className = "hud-empty-hint";
					emptyEl.textContent = isZh ? "暂无双链引用 (孤岛笔记)" : "No wikilinks (Island note)";
					wikilinksEl.appendChild(emptyEl);
				} else {
					connectedList.forEach((item) => {
						const linkEl = createDomEl(ownerDoc, "a");
						linkEl.className = "hud-link-item";
						const openUrl = `obsidian://open?vault=${encodeURIComponent(
							vaultName
						)}&file=${encodeURIComponent(item.path)}`;
						linkEl.href = openUrl;
						linkEl.title = item.path;

						const titleSpan = createDomEl(ownerDoc, "span");
						titleSpan.className = "hud-link-title";
						titleSpan.textContent = item.title;

						const badgeSpan = createDomEl(ownerDoc, "span");
						badgeSpan.className = `hud-link-badge hud-link-${item.type}`;
						badgeSpan.textContent = item.label;

						linkEl.appendChild(titleSpan);
						linkEl.appendChild(badgeSpan);
						linkEl.addEventListener("click", (e) => {
							e.preventDefault();
							emitOpenNote(openUrl);
						});
						wikilinksEl.appendChild(linkEl);
					});
				}
			}

			hudEl.classList.add("active");
			if (window.innerWidth <= 1020) {
				setPanelExpanded(false);
			}
		}
	}

	function rebuildSearchRankBadges(results: SearchResultEntry[], selectedIdx: number): void {
		const layer = byId(root, "search-rank-layer");
		if (!layer) return;
		layer.innerHTML = "";
		searchRankNodes = [];
		searchRankResults = Array.isArray(results) ? results.slice() : [];
		searchRankSelectedIndex = typeof selectedIdx === "number" ? selectedIdx : 0;
		for (let i = 0; i < searchRankResults.length; i++) {
			const r = searchRankResults[i];
			const btn = createDomEl(ownerDoc, "button");
			btn.type = "button";
			btn.className = `km-search-rank-badge${i === searchRankSelectedIndex ? " is-selected" : ""}`;
			btn.setAttribute("data-rank-idx", String(i));
			btn.setAttribute("aria-label", `#${i + 1} ${r.title || r.path}`);
			btn.textContent = `#${i + 1}`;
			const idx = i;
			const entry = r;
			const normPath = normalizePath(entry.path);
			btn.addEventListener("mouseenter", () => {
				const pt = pathCoordMap.get(normPath);
				if (!pt) return;
				const proj = projectSearchRankPoint(entry.x, entry.y);
				if (!proj || !proj.inside) return;
				showNodeHoverCard(pt, proj.sx, proj.sy, getCurrentTheme(), entry.similarityPercent);
				if (km3d && km3d.isActive()) {
					km3d.renderHoverArcsForNote(normPath);
				} else {
					hoveredNotePath = normPath;
					if (canvas2d) canvas2d.setHoveredNotePath(normPath);
					updateFocusLinks();
				}
			});
			btn.addEventListener("mouseleave", () => {
				hideNodeHoverCard();
				if (km3d && km3d.isActive()) {
					km3d.clearHoverArcs();
				} else if (hoveredNotePath === normPath) {
					hoveredNotePath = null;
					if (canvas2d) canvas2d.setHoveredNotePath(null);
					updateFocusLinks();
				}
			});
			btn.addEventListener("click", (e) => {
				e.stopPropagation();
				setSelectedSearchRankIndex(idx);
				syncSearchListSelection(idx);
				locateNoteOnMap(entry.path);
			});
			btn.addEventListener("dblclick", (e) => {
				e.stopPropagation();
				const url = `obsidian://open?vault=${encodeURIComponent(
					vaultName
				)}&file=${encodeURIComponent(entry.path)}`;
				emitOpenNote(url);
			});
			layer.appendChild(btn);
			searchRankNodes.push(btn);
		}
		updatePeakPositionsNow();
	}

	function getStyleDropdownOptions(): HTMLButtonElement[] {
		const menuEl = byId(root, "style-dropdown-menu");
		if (!menuEl) return [];
		return Array.from(menuEl.querySelectorAll<HTMLButtonElement>(".style-dropdown-option"));
	}

	function isStyleDropdownOpen(): boolean {
		const dropdownEl = byId(root, "style-dropdown");
		return !!(dropdownEl && dropdownEl.classList.contains("is-open"));
	}

	function syncStyleDropdownUi(styleKey: string): void {
		const resolvedKey = themesData[styleKey] ? styleKey : initialStyle;
		const theme = getThemeByKey(resolvedKey);
		const selectEl = byId<HTMLSelectElement>(root, "style-select");
		if (selectEl && selectEl.value !== resolvedKey) {
			selectEl.value = resolvedKey;
		}
		const swatchEl = byId<HTMLElement>(root, "style-dropdown-swatch");
		if (swatchEl && theme) {
			swatchEl.style.background = buildRuntimeSwatchGradient(theme);
		}
		const labelEl = byId(root, "style-dropdown-label");
		if (labelEl && theme) {
			labelEl.textContent = theme.display_name || theme.name || resolvedKey;
		}
		const options = getStyleDropdownOptions();
		for (let i = 0; i < options.length; i++) {
			const opt = options[i];
			const isSelected = opt.getAttribute("data-style-key") === resolvedKey;
			opt.classList.toggle("is-selected", isSelected);
			opt.setAttribute("aria-selected", isSelected ? "true" : "false");
		}
	}

	function focusStyleDropdownOption(index: number): void {
		const options = getStyleDropdownOptions();
		if (options.length === 0) return;
		const targetIdx = ((index % options.length) + options.length) % options.length;
		const opt = options[targetIdx];
		if (opt && typeof opt.focus === "function") {
			opt.focus({ preventScroll: false });
		}
	}

	function openStyleDropdown(focusTarget: "first" | "last" | "selected" | null): void {
		const dropdownEl = byId(root, "style-dropdown");
		const triggerEl = byId(root, "style-dropdown-trigger");
		if (!dropdownEl || !triggerEl) return;
		dropdownEl.classList.add("is-open");
		triggerEl.setAttribute("aria-expanded", "true");
		const options = getStyleDropdownOptions();
		if (options.length === 0 || focusTarget === null) return;
		if (focusTarget === "first") {
			focusStyleDropdownOption(0);
		} else if (focusTarget === "last") {
			focusStyleDropdownOption(options.length - 1);
		} else {
			let selectedIdx = options.findIndex((opt) => opt.classList.contains("is-selected"));
			if (selectedIdx < 0) selectedIdx = 0;
			focusStyleDropdownOption(selectedIdx);
		}
	}

	function closeStyleDropdown(restoreFocus: boolean): void {
		const dropdownEl = byId(root, "style-dropdown");
		const triggerEl = byId<HTMLButtonElement>(root, "style-dropdown-trigger");
		if (!dropdownEl || !triggerEl) return;
		if (!dropdownEl.classList.contains("is-open")) return;
		dropdownEl.classList.remove("is-open");
		triggerEl.setAttribute("aria-expanded", "false");
		if (restoreFocus && typeof triggerEl.focus === "function") {
			triggerEl.focus({ preventScroll: true });
		}
	}

	function applyTheme(styleKey: string): void {
		hideNodeHoverCard();
		const resolvedKey = themesData[styleKey] ? styleKey : initialStyle;
		const theme = getThemeByKey(resolvedKey);

		syncThemeCssVars(theme);
		syncStyleDropdownUi(resolvedKey);

		const brand = byId<HTMLElement>(root, "brand");
		if (brand) {
			brand.textContent = theme.brand_title_format.replace(
				"{vault_name}",
				vaultName.toUpperCase()
			);
			brand.style.fontFamily = theme.font_family_web;
		}

		const customStyleEl =
			byId(root, "theme-custom-style") ||
			(isStandaloneBody ? ownerDoc.getElementById("theme-custom-style") : null);
		if (customStyleEl) {
			customStyleEl.textContent = (theme.html_custom_css || "").replace(
				/body::before/g,
				":host::before, body::before"
			);
		}

		if (canvas2d) {
			canvas2d.setTheme(theme);
		}

		ensurePeakBadges(theme);
		renderFolderFilterBar(theme);

		updateFocusLinks();
		updateSearchRankPositionsNow();
		if (km3d && km3d.isActive()) {
			km3d.onThemeChange(theme);
		}

		if (callbacks.onThemeChange) {
			callbacks.onThemeChange(resolvedKey);
		}
	}

	function applySearchResults(results: SearchResultEntry[] | null, error?: string): void {
		const searchResultsPanel = byId(root, "search-results-panel");
		const searchStatusBar = byId<HTMLElement>(root, "search-status-bar");
		const searchResultsList = byId(root, "search-results-list");
		const searchToggleBtn = byId<HTMLButtonElement>(root, "search-toggle-btn");
		if (!searchResultsPanel || !searchStatusBar || !searchResultsList) return;

		if (error) {
			setPanelExpanded(true);
			searchStatusBar.classList.remove("is-hidden");
			searchStatusBar.textContent = error;
			searchResultsList.innerHTML = "";
			lastSearchResults = null;
			lastSelectedResultIndex = 0;
			clearSearchRankBadges();
			if (km3d && km3d.isActive()) {
				km3d.onSearchResults(null);
			}
			if (searchToggleBtn) searchToggleBtn.classList.add("is-hidden");
			return;
		}

		const safeResults = results || [];
		lastSearchResults = safeResults;
		lastSelectedResultIndex = 0;
		if (safeResults.length === 0) {
			setPanelExpanded(true);
			searchStatusBar.classList.remove("is-hidden");
			searchStatusBar.textContent = isZh
				? "地貌中未探寻到相关山峰"
				: "No related summits found";
			searchResultsList.innerHTML = "";
			clearSearchRankBadges();
			if (km3d && km3d.isActive()) {
				km3d.onSearchResults(null);
			}
			if (searchToggleBtn) searchToggleBtn.classList.add("is-hidden");
			return;
		}

		if (searchToggleBtn) {
			searchToggleBtn.classList.remove("is-hidden");
		}
		setPanelExpanded(true);
		searchStatusBar.classList.remove("is-hidden");
		searchStatusBar.textContent = `${isZh ? "探寻到 " : "Found "}${safeResults.length}${
			isZh ? " 处相关山脉知识" : " summits"
		}`;
		searchResultsList.innerHTML = "";

		if (canvas2d) {
			canvas2d.setSearchState(safeResults, 0);
		}
		rebuildSearchRankBadges(safeResults, 0);
		if (km3d && km3d.isActive()) {
			km3d.onSearchResults(safeResults);
		}

		safeResults.forEach((item, index) => {
			const itemEl = createDomEl(ownerDoc, "div");
			itemEl.className = `search-result-item${index === 0 ? " selected" : ""}`;
			const titleText = item.title || item.path;
			const domainText = item.clusterDomain || "";
			const folderText = item.folder || "/";
			const simPct = typeof item.similarityPercent === "number" ? item.similarityPercent : 0;
			const topEl = createDomEl(ownerDoc, "div");
			topEl.className = "search-item-top";
			const titleEl = createDomEl(ownerDoc, "span");
			titleEl.className = "search-item-title";
			titleEl.title = titleText;
			titleEl.textContent = titleText;
			const badgeEl = createDomEl(ownerDoc, "span");
			badgeEl.className = "search-item-badge";
			badgeEl.textContent = `${simPct}% ${isZh ? "匹配" : ""}`;
			topEl.append(titleEl, badgeEl);
			const bottomEl = createDomEl(ownerDoc, "div");
			bottomEl.className = "search-item-bottom";
			const domainEl = createDomEl(ownerDoc, "span");
			domainEl.className = "search-item-domain";
			domainEl.textContent = `⛰️ ${domainText}`;
			const folderEl = createDomEl(ownerDoc, "span");
			folderEl.className = "search-item-folder";
			folderEl.textContent = folderText;
			bottomEl.append(domainEl, folderEl);
			itemEl.replaceChildren(topEl, bottomEl);

			itemEl.addEventListener("click", () => {
				const prevSelected = searchResultsList.querySelector(".selected");
				if (prevSelected) prevSelected.classList.remove("selected");
				itemEl.classList.add("selected");
				lastSelectedResultIndex = index;
				setSelectedSearchRankIndex(index);
				locateNoteOnMap(item.path);
			});

			itemEl.addEventListener("dblclick", () => {
				const url = `obsidian://open?vault=${encodeURIComponent(
					vaultName
				)}&file=${encodeURIComponent(item.path)}`;
				emitOpenNote(url);
			});

			searchResultsList.appendChild(itemEl);
		});

		locateNoteOnMap(safeResults[0].path);
	}

	function syncSearchCollapseUi(collapsed: boolean): void {
		isSearchCollapsed = collapsed;
		const containerEl = byId(root, "search-capsule-container");
		if (containerEl) {
			containerEl.classList.toggle("is-minimized", collapsed);
		}
		const collapseBtn = byId<HTMLButtonElement>(root, "search-collapse-btn");
		if (collapseBtn) {
			collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
			collapseBtn.title = isZh
				? collapsed
					? "展开搜索框"
					: "收起搜索框"
				: collapsed
				? "Expand search"
				: "Collapse search";
		}
	}

	function setSearchCollapsed(collapsed: boolean, emitCallback: boolean): void {
		syncSearchCollapseUi(collapsed);
		if (collapsed) {
			setPanelExpanded(false);
		}
		if (emitCallback && callbacks.onSearchCollapseChange) {
			callbacks.onSearchCollapseChange(collapsed);
		}
	}

	function syncHudVisibilityUi(hidden: boolean): void {
		isHudHidden = hidden;
		const hiddenStr = hidden ? "true" : "false";
		hostEl.setAttribute("data-hud-hidden", hiddenStr);
		if (isStandaloneBody) {
			ownerDoc.documentElement.setAttribute("data-hud-hidden", hiddenStr);
		}
		const hudVisBtn = byId<HTMLButtonElement>(root, "hud-visibility-btn");
		if (hudVisBtn) {
			hudVisBtn.setAttribute("aria-pressed", hiddenStr);
			hudVisBtn.title = isZh
				? hidden
					? "显示浮层工具"
					: "隐藏浮层工具"
				: hidden
				? "Show floating controls"
				: "Hide floating controls";
		}
	}

	function setHudHidden(hidden: boolean, emitCallback: boolean): void {
		syncHudVisibilityUi(hidden);
		if (hidden) {
			closeStyleDropdown(false);
			hideNodeHoverCard();
		}
		if (emitCallback && callbacks.onHudVisibilityChange) {
			callbacks.onHudVisibilityChange(hidden);
		}
	}

	function syncToolbarCollapseUi(collapsed: boolean): void {
		isToolbarCollapsed = collapsed;
		const capsuleEl = byId(root, "style-switcher-capsule");
		if (capsuleEl) {
			capsuleEl.classList.toggle("is-minimized", collapsed);
		}
		const collapseBtn = byId<HTMLButtonElement>(root, "style-capsule-collapse-btn");
		if (collapseBtn) {
			collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
			collapseBtn.title = isZh
				? collapsed
					? "展开工具条"
					: "收起工具条"
				: collapsed
				? "Expand toolbar"
				: "Collapse toolbar";
		}
	}

	function setToolbarCollapsed(collapsed: boolean, emitCallback: boolean): void {
		syncToolbarCollapseUi(collapsed);
		if (collapsed) {
			closeStyleDropdown(false);
		}
		if (emitCallback && callbacks.onToolbarCollapseChange) {
			callbacks.onToolbarCollapseChange(collapsed);
		}
	}

	function focusSearch(): void {
		if (isHudHidden) {
			setHudHidden(false, true);
		}
		if (isSearchCollapsed) {
			setSearchCollapsed(false, true);
		}
		const searchInput = byId<HTMLInputElement>(root, "search-input");
		if (searchInput) {
			searchInput.focus();
			searchInput.select();
		}
	}

	let resetRadarHudPosition = (): void => {
		void 0;
	};

	const hostApi: KmHostApi = {
		getCurrentTheme,
		getCurrentDensityGrid: () => currentDensityGrid,
		getVisibleFoldersSet: () => visibleFoldersSet,
		getActiveTimePathSet: () => currentActivePathSet,
		getPeakVisibleFlags: () => peakVisibleFlags,
		isWikilinksVisible: () => isWikilinksVisible,
		getSelectedNotePath: () => selectedNotePath,
		getHoveredNotePath: () => hoveredNotePath,
		getSearchResults: () => lastSearchResults,
		getSelectedSearchResultIndex: () => lastSelectedResultIndex,
		syncSearchListSelection,
		setHoveredPath: (path) => {
			hoveredNotePath = path;
			if (canvas2d) canvas2d.setHoveredNotePath(path);
			updateFocusLinks();
		},
		setSelectedPath: (path) => {
			selectedNotePath = path;
			if (canvas2d) canvas2d.setSelectedNotePath(path);
			updateFocusLinks();
		},
		openNoteUrl: emitOpenNote,
		locateNote: locateNoteOnMap,
		get2DRange: () => (canvas2d ? canvas2d.getRange() : null),
		sync2DRange: (xr, yr) => {
			if (!canvas2d) return;
			canvas2d.setRange([xr[0], xr[1]], [yr[0], yr[1]], true);
			updateFocusLinks();
			schedulePeakPositionUpdate();
		},
		schedulePeakUpdate: schedulePeakPositionUpdate,
		updatePeakPositionsNow,
		showNodeHoverCard,
		positionNodeHoverCard,
		hideNodeHoverCard,
		closeHud: () => {
			const hudEl = byId(root, "radar-hud");
			if (hudEl) hudEl.classList.remove("active");
			resetRadarHudPosition();
		},
	};

	const runtime: MapRuntimeContext = {
		data,
		normalizePath,
		pathCoordMap,
		degreeMap,
		adjacencyOut,
		adjacencyIn,
		isHubNode,
		getNodeMarkerSize,
		getFocusLinkColors,
		getWikilinksLineColor,
	};

	km3d = createMap3dController({
		root,
		hostEl,
		runtime,
		host: hostApi,
		onRegisterPeakProjector: (fn) => {
			customPeakProjector = fn;
			window.__kmProjectPeakAnchors = fn;
		},
		onRegisterPeakFocuser: (fn) => {
			customPeakFocuser = fn;
			window.__kmFocusPeak = fn;
		},
		onModeChange: (mode) => {
			if (callbacks.onViewModeChange) {
				callbacks.onViewModeChange(mode);
			}
		},
		onCameraChange: (state) => {
			if (callbacks.onCamera3dChange) {
				callbacks.onCamera3dChange(state);
			}
		},
	});

	window.__kmRenderPeakBadges = ensurePeakBadges;
	window.__kmUpdatePeakVisibility = updatePeakBadgesVisibility;
	window.__kmSchedulePeakUpdate = schedulePeakPositionUpdate;
	window.__kmHost = hostApi;
	window.__km3d = km3d;
	km3d.bindModeButtons();

	syncSearchCollapseUi(isSearchCollapsed);
	syncHudVisibilityUi(isHudHidden);
	syncToolbarCollapseUi(isToolbarCollapsed);

	const plotEl = byId<HTMLElement>(root, "map-plot");
	if (plotEl) {
		const bootTheme = getThemeByKey(initialStyle);
		canvas2d = new Canvas2DRenderer({
			container: plotEl,
			allPoints,
			allLinks,
			uniqueFolders,
			gridBounds,
			initialDensityGrid,
			initialTheme: bootTheme,
			pathCoordMap,
			normalizePath,
			isHubNode,
			getNodeMarkerSize,
			getWikilinksLineColor,
			spatialGrid,
			onViewChange: () => {
				if (isDisposed) return;
				schedulePeakPositionUpdate();
				if (selectedNotePath && !(km3d && km3d.isActive())) {
					updateFocusLinks();
				}
			},
			onHoverChange: (pt, sx, sy) => {
				if (isDisposed || (km3d && km3d.isActive())) return;
				if (pt) {
					const normPath = normalizePath(pt.path);
					showNodeHoverCard(pt, sx, sy, getCurrentTheme());
					if (hoveredNotePath !== normPath) {
						hoveredNotePath = normPath;
						if (canvas2d) canvas2d.setHoveredNotePath(normPath);
						updateFocusLinks();
					}
				} else {
					hideNodeHoverCard();
					if (hoveredNotePath !== null) {
						hoveredNotePath = null;
						if (canvas2d) canvas2d.setHoveredNotePath(null);
						updateFocusLinks();
					}
				}
			},
			onNoteClick: (pt) => {
				if (isDisposed) return;
				const url = `obsidian://open?vault=${encodeURIComponent(
					vaultName
				)}&file=${encodeURIComponent(pt.path)}`;
				emitOpenNote(url);
			},
			onResetView: () => {
				resetOverviewView();
			},
		});

		renderFolderFilterBar(bootTheme);
		ensurePeakBadges(bootTheme);
		syncWikilinksUi();

		const selectEl = byId<HTMLSelectElement>(root, "style-select");
		const styleDropdownEl = byId<HTMLElement>(root, "style-dropdown");
		const styleTriggerEl = byId<HTMLButtonElement>(root, "style-dropdown-trigger");
		const styleMenuEl = byId<HTMLElement>(root, "style-dropdown-menu");

		if (selectEl) {
			addManagedListener(selectEl, "change", (e) => {
				const target = e.target as HTMLSelectElement | null;
				if (target) applyTheme(target.value);
			});
		}

		function selectStyleFromDropdown(nextKey: string | null): void {
			if (!nextKey || !themesData[nextKey]) return;
			if (selectEl) selectEl.value = nextKey;
			applyTheme(nextKey);
			closeStyleDropdown(true);
		}

		if (styleTriggerEl && styleDropdownEl) {
			addManagedListener(styleTriggerEl, "click", (e) => {
				e.stopPropagation();
				if (isStyleDropdownOpen()) {
					closeStyleDropdown(false);
				} else {
					openStyleDropdown(null);
				}
			});

			addManagedListener(styleTriggerEl, "keydown", (ev) => {
				const e = ev as KeyboardEvent;
				if (e.key === "ArrowDown") {
					e.preventDefault();
					e.stopPropagation();
					if (!isStyleDropdownOpen()) {
						openStyleDropdown("selected");
					} else {
						const opts = getStyleDropdownOptions();
						const curIdx = opts.findIndex((o) => o.classList.contains("is-selected"));
						focusStyleDropdownOption((curIdx < 0 ? 0 : curIdx) + 1);
					}
				} else if (e.key === "ArrowUp") {
					e.preventDefault();
					e.stopPropagation();
					if (!isStyleDropdownOpen()) {
						openStyleDropdown("selected");
					} else {
						const opts = getStyleDropdownOptions();
						const curIdx = opts.findIndex((o) => o.classList.contains("is-selected"));
						focusStyleDropdownOption((curIdx < 0 ? 0 : curIdx) - 1);
					}
				} else if (e.key === "Home") {
					e.preventDefault();
					e.stopPropagation();
					openStyleDropdown("first");
				} else if (e.key === "End") {
					e.preventDefault();
					e.stopPropagation();
					openStyleDropdown("last");
				} else if (e.key === "Escape" && isStyleDropdownOpen()) {
					e.preventDefault();
					e.stopPropagation();
					closeStyleDropdown(true);
				}
			});

			addManagedListener(styleDropdownEl, "keydown", (ev) => {
				if (!isStyleDropdownOpen()) return;
				const e = ev as KeyboardEvent;
				const opts = getStyleDropdownOptions();
				if (opts.length === 0) return;
				const activeEl = (
					isShadowRootNode(root) ? root.activeElement : ownerDoc.activeElement
				) as HTMLButtonElement | null;
				const curIdx = activeEl ? opts.indexOf(activeEl) : -1;
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					closeStyleDropdown(true);
				} else if (e.key === "ArrowDown") {
					e.preventDefault();
					focusStyleDropdownOption(curIdx < 0 ? 0 : curIdx + 1);
				} else if (e.key === "ArrowUp") {
					e.preventDefault();
					focusStyleDropdownOption(curIdx < 0 ? opts.length - 1 : curIdx - 1);
				} else if (e.key === "Home") {
					e.preventDefault();
					focusStyleDropdownOption(0);
				} else if (e.key === "End") {
					e.preventDefault();
					focusStyleDropdownOption(opts.length - 1);
				} else if ((e.key === "Enter" || e.key === " ") && curIdx >= 0) {
					e.preventDefault();
					selectStyleFromDropdown(opts[curIdx].getAttribute("data-style-key"));
				}
			});

			addManagedListener(styleDropdownEl, "focusout", (ev) => {
				if (!isStyleDropdownOpen()) return;
				const e = ev as FocusEvent;
				const nextFocus = e.relatedTarget as Node | null;
				if (nextFocus && !styleDropdownEl.contains(nextFocus)) {
					closeStyleDropdown(false);
				}
			});

			addManagedListener(
				ownerDoc,
				"pointerdown",
				(e) => {
					if (!isStyleDropdownOpen()) return;
					const path = typeof e.composedPath === "function" ? e.composedPath() : [];
					if (path.length > 0) {
						if (!path.includes(styleDropdownEl)) {
							closeStyleDropdown(false);
						}
					} else if (!styleDropdownEl.contains(e.target as Node)) {
						closeStyleDropdown(false);
					}
				},
				true
			);
		}

		if (styleMenuEl) {
			addManagedListener(styleMenuEl, "click", (e) => {
				const target = e.target as Element | null;
				const optionBtn = target && target.closest ? target.closest(".style-dropdown-option") : null;
				if (!optionBtn) return;
				e.stopPropagation();
				selectStyleFromDropdown(optionBtn.getAttribute("data-style-key"));
			});
		}

		syncStyleDropdownUi(initialStyle);

		const hudEl = byId<HTMLElement>(root, "radar-hud");
		const hudCloseBtn = byId<HTMLButtonElement>(root, "hud-close");
		const hudHeaderEl = hudEl ? hudEl.querySelector<HTMLElement>(".hud-header") : null;
		let isHudDragged = false;
		let hudPosLeft: number | null = null;
		let hudPosTop: number | null = null;
		let hudDragState: HudDragState | null = null;

		function setHudPosition(left: number, top: number): void {
			if (!hudEl) return;
			const rx = Math.round(left);
			const ry = Math.round(top);
			hudPosLeft = rx;
			hudPosTop = ry;
			hudEl.style.setProperty("--km-hud-left", `${rx}px`);
			hudEl.style.setProperty("--km-hud-top", `${ry}px`);
			hudEl.classList.add("is-positioned");
		}

		function getHudBoundsParent(): HTMLElement {
			return hudEl && hudEl.offsetParent instanceof HTMLElement ? hudEl.offsetParent : hostEl;
		}

		function clampHudPosition(left: number, top: number): { left: number; top: number } {
			if (!hudEl) return { left, top };
			const parent = getHudBoundsParent();
			const containerW = parent.clientWidth || window.innerWidth;
			const containerH = parent.clientHeight || window.innerHeight;
			const hudW = hudEl.offsetWidth || 316;
			const hudH = hudEl.offsetHeight || 200;
			const minLeft = 12;
			const minTop = 12;
			const maxLeft = Math.max(minLeft, containerW - hudW - 12);
			const maxTop = Math.max(minTop, containerH - hudH - 12);
			return {
				left: Math.max(minLeft, Math.min(maxLeft, left)),
				top: Math.max(minTop, Math.min(maxTop, top)),
			};
		}

		resetRadarHudPosition = (): void => {
			isHudDragged = false;
			hudPosLeft = null;
			hudPosTop = null;
			hudDragState = null;
			if (!hudEl) return;
			hudEl.style.removeProperty("--km-hud-left");
			hudEl.style.removeProperty("--km-hud-top");
			hudEl.classList.remove("is-positioned", "is-dragging");
		};

		if (hudEl && hudHeaderEl) {
			const finishHudDrag = (pointerId?: number): void => {
				if (!hudDragState) return;
				if (typeof pointerId === "number" && hudDragState.pointerId !== pointerId) return;
				const activePointerId = hudDragState.pointerId;
				hudDragState = null;
				hudEl.classList.remove("is-dragging");
				try {
					if (
						hudHeaderEl.releasePointerCapture &&
						hudHeaderEl.hasPointerCapture &&
						hudHeaderEl.hasPointerCapture(activePointerId)
					) {
						hudHeaderEl.releasePointerCapture(activePointerId);
					}
				} catch {
					void 0;
				}
				window.removeEventListener("pointermove", onHudPointerMove);
				window.removeEventListener("pointerup", onHudPointerUp);
				window.removeEventListener("pointercancel", onHudPointerUp);
			};

			const onHudPointerMove = (e: PointerEvent): void => {
				if (!hudDragState || e.pointerId !== hudDragState.pointerId) return;
				e.preventDefault();
				e.stopPropagation();
				const dx = e.clientX - hudDragState.startX;
				const dy = e.clientY - hudDragState.startY;
				if (!isHudDragged && dx === 0 && dy === 0) return;
				const clamped = clampHudPosition(hudDragState.startLeft + dx, hudDragState.startTop + dy);
				setHudPosition(clamped.left, clamped.top);
				isHudDragged = true;
			};

			const onHudPointerUp = (e: PointerEvent): void => {
				finishHudDrag(e.pointerId);
			};

			addManagedListener(hudHeaderEl, "pointerdown", (ev) => {
				const e = ev as PointerEvent;
				if (e.button !== 0 && e.pointerType === "mouse") return;
				const target = e.target as Element | null;
				if (target && target.closest && target.closest("button")) return;
				e.preventDefault();
				e.stopPropagation();
				const parent = getHudBoundsParent();
				const parentRect = parent.getBoundingClientRect();
				const hudRect = hudEl.getBoundingClientRect();
				hudDragState = {
					pointerId: e.pointerId,
					startX: e.clientX,
					startY: e.clientY,
					startLeft: hudRect.left - parentRect.left,
					startTop: hudRect.top - parentRect.top,
				};
				hudEl.classList.add("is-dragging");
				try {
					if (hudHeaderEl.setPointerCapture) {
						hudHeaderEl.setPointerCapture(e.pointerId);
					}
				} catch {
					void 0;
				}
				window.addEventListener("pointermove", onHudPointerMove);
				window.addEventListener("pointerup", onHudPointerUp);
				window.addEventListener("pointercancel", onHudPointerUp);
			});

			cleanupListeners.push(() => finishHudDrag());

			if (hudCloseBtn) {
				addManagedListener(hudCloseBtn, "pointerdown", (e) => {
					e.stopPropagation();
				});
			}

			addManagedListener(window, "resize", () => {
				if (!isHudDragged || !hudEl.classList.contains("active")) return;
				if (hudPosLeft !== null && hudPosTop !== null) {
					const clamped = clampHudPosition(hudPosLeft, hudPosTop);
					setHudPosition(clamped.left, clamped.top);
				}
			});
		}

		if (hudCloseBtn && hudEl) {
			addManagedListener(hudCloseBtn, "click", () => {
				hudEl.classList.remove("active");
				resetRadarHudPosition();
				selectedNotePath = null;
				if (canvas2d) canvas2d.setSelectedNotePath(null);
				updateFocusLinks();
			});
		}

		function resetOverviewView(): void {
			hideNodeHoverCard();
			selectedNotePath = null;
			hoveredNotePath = null;
			if (canvas2d) {
				canvas2d.setSelectedNotePath(null);
				canvas2d.setHoveredNotePath(null);
			}
			updateFocusLinks();
			if (hudEl) hudEl.classList.remove("active");
			resetRadarHudPosition();
			if (km3d && km3d.isActive()) {
				km3d.onFocusChange(null);
				km3d.resetCamera();
				return;
			}
			if (canvas2d) {
				canvas2d.resetView(true);
			}
		}

		const resetBtn = byId(root, "reset-view-btn");
		if (resetBtn) {
			addManagedListener(resetBtn, "click", resetOverviewView);
		}

		const wikilinksBtn = byId(root, "wikilinks-toggle-btn");
		if (wikilinksBtn) {
			addManagedListener(wikilinksBtn, "click", () => {
				toggleWikilinks();
			});
		}

		const hudVisibilityBtn = byId<HTMLButtonElement>(root, "hud-visibility-btn");
		if (hudVisibilityBtn) {
			addManagedListener(hudVisibilityBtn, "click", (e) => {
				e.stopPropagation();
				setHudHidden(!isHudHidden, true);
			});
		}

		const toolbarCollapseBtn = byId<HTMLButtonElement>(root, "style-capsule-collapse-btn");
		if (toolbarCollapseBtn) {
			addManagedListener(toolbarCollapseBtn, "click", (e) => {
				e.stopPropagation();
				setToolbarCollapsed(!isToolbarCollapsed, true);
			});
		}

		const searchCollapseBtn = byId<HTMLButtonElement>(root, "search-collapse-btn");
		const searchInput = byId<HTMLInputElement>(root, "search-input");
		const searchSubmitBtn = byId(root, "search-submit-btn");
		const searchClearBtn = byId<HTMLButtonElement>(root, "search-clear-btn");
		const searchToggleBtn = byId<HTMLButtonElement>(root, "search-toggle-btn");
		const searchResultsPanel = byId(root, "search-results-panel");
		const searchStatusBar = byId<HTMLElement>(root, "search-status-bar");
		const searchResultsList = byId(root, "search-results-list");

		if (searchCollapseBtn) {
			addManagedListener(searchCollapseBtn, "click", (e) => {
				e.stopPropagation();
				const nextCollapsed = !isSearchCollapsed;
				setSearchCollapsed(nextCollapsed, true);
				if (!nextCollapsed && searchInput) {
					searchInput.focus();
				}
			});
		}

		function triggerSearch(): void {
			if (!searchInput) return;
			const query = searchInput.value.trim();
			if (!query) return;
			if (searchStatusBar && searchResultsPanel && searchResultsList) {
				setPanelExpanded(true);
				searchStatusBar.classList.remove("is-hidden");
				const spinnerEl = createDomEl(ownerDoc, "span");
				spinnerEl.className = "search-status-spinner";
				spinnerEl.textContent = "🧭";
				const statusText = ownerDoc.createTextNode(
					` ${isZh ? "正在理解并寻山..." : "Searching terrain..."}`
				);
				searchStatusBar.replaceChildren(spinnerEl, statusText);
				searchResultsList.innerHTML = "";
			}
			if (callbacks.onSearchQuery) {
				const maybeResult = callbacks.onSearchQuery(query);
				if (maybeResult && typeof maybeResult.then === "function") {
					maybeResult.then(
						(res) => {
							if (!isDisposed) applySearchResults(res || []);
						},
						(err: unknown) => {
							if (!isDisposed) {
								const msg = err instanceof Error ? err.message : String(err);
								applySearchResults([], msg);
							}
						}
					);
				}
			}
		}

		function closeSearch(): void {
			setPanelExpanded(false);
			clearSearchRankBadges();
			lastSearchResults = null;
			lastSelectedResultIndex = 0;
			if (km3d && km3d.isActive()) {
				km3d.onSearchResults(null);
			}
			if (searchToggleBtn) searchToggleBtn.classList.add("is-hidden");
		}

		if (searchInput) {
			addManagedListener(searchInput, "keydown", (ev) => {
				const e = ev as KeyboardEvent;
				if (e.key === "Enter") {
					e.preventDefault();
					triggerSearch();
				} else if (e.key === "Escape") {
					setPanelExpanded(false);
				}
			});
			addManagedListener(searchInput, "input", () => {
				if (searchClearBtn) {
					searchClearBtn.classList.toggle("is-hidden", !searchInput.value);
				}
			});
			addManagedListener(searchInput, "focus", () => {
				if (lastSearchResults && lastSearchResults.length > 0) {
					setPanelExpanded(true);
				}
			});
			addManagedListener(searchInput, "click", () => {
				if (lastSearchResults && lastSearchResults.length > 0) {
					setPanelExpanded(true);
				}
			});
		}

		if (searchSubmitBtn) {
			addManagedListener(searchSubmitBtn, "click", triggerSearch);
		}
		if (searchToggleBtn) {
			addManagedListener(searchToggleBtn, "click", (e) => {
				e.stopPropagation();
				if (!lastSearchResults || lastSearchResults.length === 0) return;
				const isExpanded = Boolean(searchResultsPanel && searchResultsPanel.classList.contains("active"));
				setPanelExpanded(!isExpanded);
			});
		}
		if (searchClearBtn) {
			addManagedListener(searchClearBtn, "click", () => {
				if (searchInput) {
					searchInput.value = "";
					searchClearBtn.classList.add("is-hidden");
				}
				closeSearch();
			});
		}

		if (showTimeSlider && allPoints.length > 0) {
			const timeCapsule = byId(root, "time-slider-capsule");
			const timeToggleBtn = byId(root, "time-toggle-btn");
			const timePlayBtn = byId(root, "time-play-btn");
			const timePlayIcon = byId(root, "time-play-icon");
			const timeResetBtn = byId(root, "time-reset-btn");
			const timeSliderInput = byId<HTMLInputElement>(root, "time-range-input");
			const currentDateEl = byId(root, "time-current-date");
			const countBadgeEl = byId(root, "time-count-badge");
			const minLabelEl = byId(root, "time-min-label");
			const maxLabelEl = byId(root, "time-max-label");

			const sortedPoints = allPoints.slice().sort((a, b) => (a.ctime || 0) - (b.ctime || 0));
			const totalNotes = sortedPoints.length;
			const incrementalKde = new IncrementalKdeGrid(gridBounds, 80, 80);

			function formatNoteDate(ts: number): string {
				if (!ts || isNaN(ts) || ts <= 0) return isZh ? "早期探索" : "Early";
				const d = new Date(ts);
				const y = d.getFullYear();
				const m = String(d.getMonth() + 1).padStart(2, "0");
				const day = String(d.getDate()).padStart(2, "0");
				return `${y}-${m}-${day}`;
			}

			if (timeSliderInput) {
				timeSliderInput.min = "1";
				timeSliderInput.max = String(totalNotes);
				timeSliderInput.value = String(totalNotes);
			}
			if (minLabelEl && totalNotes > 0) {
				minLabelEl.textContent = formatNoteDate(sortedPoints[0].ctime);
			}
			if (maxLabelEl) {
				maxLabelEl.textContent = isZh ? "最新" : "Latest";
			}
			if (countBadgeEl) {
				countBadgeEl.textContent = `${totalNotes}${isZh ? " 篇 (100%)" : " notes (100%)"}`;
			}

			function applyTimeStep(stepCount: number): void {
				hideNodeHoverCard();
				const count = Math.max(1, Math.min(totalNotes, stepCount));

				if (count >= totalNotes) {
					if (currentDateEl) {
						currentDateEl.textContent = isZh ? "今日地貌 (当前最新)" : "Present Day";
					}
					if (countBadgeEl) {
						countBadgeEl.textContent = `${totalNotes}${isZh ? " 篇 (100%)" : " notes (100%)"}`;
					}

					currentDensityGrid = initialDensityGrid;
					currentActivePathSet = null;
					window.__currentActivePathSet = null;
					if (canvas2d) {
						canvas2d.setDensityGrid(initialDensityGrid);
						canvas2d.setVisiblePathSet(getVisiblePathSet());
					}
					updatePeakBadgesVisibility(null);
					updateFocusLinks();
					updateSearchRankPositionsNow();
					if (km3d && km3d.isActive()) {
						km3d.onTimeUpdate(initialDensityGrid, null, null);
					}
					return;
				}

				const activePoints = sortedPoints.slice(0, count);
				const latestActivePt = activePoints[activePoints.length - 1];
				const cutoffTime = latestActivePt.ctime || 0;

				if (currentDateEl) currentDateEl.textContent = formatNoteDate(cutoffTime);
				if (countBadgeEl) {
					const pct = Math.round((count / totalNotes) * 100);
					countBadgeEl.textContent = `${count} / ${totalNotes}${
						isZh ? " 篇" : " notes"
					} (${pct}%)`;
				}

				const dynamicGrid = incrementalKde.update(sortedPoints, count);
				currentDensityGrid = dynamicGrid;

				const activePathSet = new Set(activePoints.map((p) => normalizePath(p.path)));
				currentActivePathSet = activePathSet;
				window.__currentActivePathSet = activePathSet;

				if (canvas2d) {
					canvas2d.setDensityGrid(dynamicGrid);
					canvas2d.setVisiblePathSet(getVisiblePathSet());
				}

				updatePeakBadgesVisibility(activePoints);
				updateFocusLinks();
				updateSearchRankPositionsNow();
				if (km3d && km3d.isActive()) {
					km3d.onTimeUpdate(dynamicGrid, activePathSet, activePoints);
				}
			}

			let isPlaying = false;

			function scheduleTimeStep(val: number): void {
				if (rafTimeSchedule !== null) cancelAnimationFrame(rafTimeSchedule);
				rafTimeSchedule = window.requestAnimationFrame(() => {
					rafTimeSchedule = null;
					applyTimeStep(val);
				});
			}

			function stopPlay(): void {
				isPlaying = false;
				if (timePlayIcon) timePlayIcon.textContent = "▶";
				if (playTimer !== null) {
					window.clearInterval(playTimer);
					playTimer = null;
				}
			}

			function startPlay(): void {
				if (isPlaying || !timeSliderInput) return;
				isPlaying = true;
				if (timePlayIcon) timePlayIcon.textContent = "⏸";
				let curVal = parseInt(timeSliderInput.value, 10);
				if (curVal >= totalNotes) {
					curVal = Math.min(3, totalNotes);
					timeSliderInput.value = String(curVal);
					applyTimeStep(curVal);
				}
				const stepSize = Math.max(1, Math.floor(totalNotes / 75));
				playTimer = window.setInterval(() => {
					curVal += stepSize;
					if (curVal >= totalNotes) {
						curVal = totalNotes;
						timeSliderInput.value = String(curVal);
						applyTimeStep(curVal);
						stopPlay();
					} else {
						timeSliderInput.value = String(curVal);
						scheduleTimeStep(curVal);
					}
				}, 70);
			}

			if (timePlayBtn) {
				addManagedListener(timePlayBtn, "click", () => {
					if (isPlaying) {
						stopPlay();
					} else {
						startPlay();
					}
				});
			}
			if (timeSliderInput) {
				addManagedListener(timeSliderInput, "input", (e) => {
					stopPlay();
					const target = e.target as HTMLInputElement;
					scheduleTimeStep(parseInt(target.value, 10));
				});
			}
			if (timeResetBtn && timeSliderInput) {
				addManagedListener(timeResetBtn, "click", () => {
					stopPlay();
					timeSliderInput.value = String(totalNotes);
					applyTimeStep(totalNotes);
				});
			}
			if (timeToggleBtn && timeCapsule) {
				addManagedListener(timeToggleBtn, "click", () => {
					const isMin = timeCapsule.classList.toggle("minimized");
					timeToggleBtn.setAttribute("aria-expanded", isMin ? "false" : "true");
				});
			}
		}

		if (data.initialViewMode === "25d" && km3d) {
			km3d.enter({ immediate: true, silent: true });
		}
	}

	function dispose(): void {
		isDisposed = true;
		if (peakPositionRaf !== null) {
			cancelAnimationFrame(peakPositionRaf);
			peakPositionRaf = null;
		}
		if (rafTimeSchedule !== null) {
			cancelAnimationFrame(rafTimeSchedule);
			rafTimeSchedule = null;
		}
		if (playTimer !== null) {
			window.clearInterval(playTimer);
			playTimer = null;
		}
		while (cleanupListeners.length > 0) {
			const fn = cleanupListeners.pop();
			if (fn) fn();
		}
		if (km3d) {
			km3d.dispose();
			km3d = null;
		}
		if (canvas2d) {
			canvas2d.dispose();
			canvas2d = null;
		}
		if (window.__kmHost === hostApi) {
			delete window.__kmHost;
			delete window.__km3d;
			delete window.__kmRenderPeakBadges;
			delete window.__kmUpdatePeakVisibility;
			delete window.__kmSchedulePeakUpdate;
			delete window.__kmProjectPeakAnchors;
			delete window.__kmFocusPeak;
		}
	}

	return {
		locateNote: locateNoteOnMap,
		toggleWikilinks,
		focusSearch,
		applySearchResults,
		dispose,
	};
}
