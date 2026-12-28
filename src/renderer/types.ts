export interface RendererPoint {
	path: string;
	title: string;
	folder: string;
	x: number;
	y: number;
	clusterId: number;
	ctime: number;
}

export interface RendererCluster {
	id: number;
	domain: string;
	x: number;
	y: number;
	firstCtime: number;
}

export interface RendererPeak {
	x: number;
	y: number;
}

export interface RendererLink {
	s: string;
	t: string;
}

export type ColorscaleStop = [number, string];

export interface RendererTheme {
	id: string;
	name: string;
	display_name: string;
	subtitle_name: string;
	swatch_bg: string;
	swatch_mid: string;
	swatch_accent: string;
	is_dark: boolean;
	bg_color: string;
	ink_color: string;
	secondary_color: string;
	accent_color: string;
	contour_levels: number;
	contour_alpha: number;
	contour_line_alpha: number;
	contour_line_width: number;
	contour_line_rgb: string;
	major_contour_every: number;
	major_contour_width: number;
	major_contour_alpha: number;
	minor_contour_width: number;
	minor_contour_alpha: number;
	hillshade_strength: number;
	paper_texture_opacity: number;
	colorscale: ColorscaleStop[];
	scatter_palette: string[];
	scatter_edge_color: string;
	font_family_web: string;
	peak_markers: string[];
	peak_badge_type: string;
	brand_title_format: string;
	html_custom_css: string;
	css_vars: Record<string, string>;
}

export interface SearchResultEntry {
	path: string;
	title?: string;
	folder?: string;
	clusterDomain?: string;
	x: number;
	y: number;
	similarityPercent?: number;
}

export interface Camera3dState {
	azimuth: number;
	elevation: number;
	distance: number;
	zRatio: number;
	cx: number;
	cy: number;
}

export interface RendererBootstrapData {
	vaultName: string;
	isZh: boolean;
	initialStyle: string;
	themesData: Record<string, RendererTheme>;
	peaksData: RendererPeak[];
	themesLabels: string[];
	allPoints: RendererPoint[];
	clustersData: RendererCluster[];
	gridBounds: [number, number];
	uniqueFolders: string[];
	initialDensityGrid?: ArrayLike<number>[];
	showTimeSlider: boolean;
	allLinks: RendererLink[];
	initialViewMode?: "2d" | "25d";
	initialWikilinksVisible?: boolean;
	initialSearchCollapsed?: boolean;
	initialHudHidden?: boolean;
	initialToolbarCollapsed?: boolean;
	initialCamera3d?: Camera3dState | null;
}

export type CompactPointTuple = [string, number, number, number, number, number, string?];

export interface CompactBootstrapData {
	v: 2;
	vn: string;
	zh: 0 | 1;
	st: string;
	ts: 0 | 1;
	gb: [number, number];
	fd: string[];
	th: Record<string, Omit<RendererTheme, "css_vars"> & { css_vars?: Record<string, string> }>;
	cl: Array<[number, string, number, number, number]>;
	pt: CompactPointTuple[];
	lk: number[];
	vm?: "2d" | "25d";
	wl?: 0 | 1;
	sc?: 0 | 1;
	hh?: 0 | 1;
	tc?: 0 | 1;
	cam?: [number, number, number, number, number, number];
}

export interface RendererHostCallbacks {
	onOpenNote?: (url: string) => void;
	onSearchQuery?: (
		query: string
	) => void | Promise<SearchResultEntry[] | null>;
	onThemeChange?: (styleKey: string) => void;
	onFolderFilterChange?: (visibleFolders: Set<string>) => void;
	onViewModeChange?: (mode: "2d" | "25d") => void;
	onWikilinksChange?: (visible: boolean) => void;
	onSearchCollapseChange?: (collapsed: boolean) => void;
	onHudVisibilityChange?: (hidden: boolean) => void;
	onToolbarCollapseChange?: (collapsed: boolean) => void;
	onCamera3dChange?: (state: Camera3dState) => void;
}

export interface RendererMountHandle {
	locateNote: (path: string) => void;
	toggleWikilinks: (forceState?: boolean) => void;
	focusSearch: () => void;
	applySearchResults: (results: SearchResultEntry[] | null, error?: string) => void;
	dispose: () => void;
}

export interface Range2D {
	xr: number[];
	yr: number[];
}

export interface ProjectedPeakAnchor {
	idx: number;
	ax: number;
	ay: number;
	visible: boolean;
}

export interface ProjectedPoint {
	sx: number;
	sy: number;
	ndcZ?: number;
	inside: boolean;
}

export interface FocusLinkColors {
	out: string;
	in: string;
	bi: string;
}

export interface MapRuntimeContext {
	data: RendererBootstrapData;
	normalizePath: (p: string) => string;
	pathCoordMap: Map<string, RendererPoint>;
	degreeMap: Map<string, number>;
	adjacencyOut: Map<string, Set<string>>;
	adjacencyIn: Map<string, Set<string>>;
	isHubNode: (pt: RendererPoint) => boolean;
	getNodeMarkerSize: (pt: RendererPoint) => number;
	getFocusLinkColors: (theme: RendererTheme, densityRatio: number) => FocusLinkColors;
	getWikilinksLineColor: (theme: RendererTheme, dimmed: boolean) => string;
}

export interface KmHostApi {
	getCurrentTheme: () => RendererTheme;
	getCurrentDensityGrid: () => ArrayLike<number>[];
	getVisibleFoldersSet: () => Set<string>;
	getActiveTimePathSet: () => Set<string> | null;
	getPeakVisibleFlags: () => boolean[];
	isWikilinksVisible: () => boolean;
	getSelectedNotePath: () => string | null;
	getHoveredNotePath: () => string | null;
	getSearchResults: () => SearchResultEntry[] | null;
	getSelectedSearchResultIndex: () => number;
	syncSearchListSelection: (idx: number) => void;
	setHoveredPath: (path: string | null) => void;
	setSelectedPath: (path: string | null) => void;
	openNoteUrl: (url: string) => void;
	locateNote: (path: string) => void;
	get2DRange: () => Range2D | null;
	sync2DRange: (xr: number[], yr: number[]) => void;
	schedulePeakUpdate: () => void;
	updatePeakPositionsNow: () => void;
	showNodeHoverCard: (
		pt: RendererPoint,
		sx: number,
		sy: number,
		theme?: RendererTheme,
		matchPct?: number | null
	) => void;
	positionNodeHoverCard: (sx: number, sy: number) => void;
	hideNodeHoverCard: () => void;
	closeHud: () => void;
}

export interface Km3dCameraSnapshot {
	azimuthDeg: number;
	elevationDeg: number;
	distance: number;
	zRatio: number;
	center: { x: number; y: number };
}

export interface Km3dApi {
	isActive: () => boolean;
	isTransitioning: () => boolean;
	getCameraState: () => Km3dCameraSnapshot;
	getHoveredNote: () => { path: string; title: string; sx: number; sy: number } | null;
	getPickableSample: () => { path: string; title: string; sx: number; sy: number; linkCount: number } | null;
	enter: (options?: { immediate?: boolean; silent?: boolean }) => void;
	exit: (options?: { silent?: boolean }) => void;
	resetCamera: () => void;
	focusPeak: (clusterIdx: number) => void;
	focusNote: (pt: RendererPoint) => void;
	onThemeChange: (theme?: RendererTheme) => void;
	onFolderFilterChange: (visibleFolders?: Set<string>) => void;
	onTimeUpdate: (
		grid: ArrayLike<number>[],
		activePathSet?: Set<string> | null,
		activePoints?: RendererPoint[] | null
	) => void;
	onWikilinksToggle: (visible?: boolean) => void;
	onFocusChange: (focusPath?: string | null) => void;
	onSearchResults: (results: SearchResultEntry[] | null) => void;
	onSearchSelectionChange: () => void;
	projectDataPoint: (x: number, y: number) => ProjectedPoint | null;
	renderHoverArcsForNote: (notePath: string) => void;
	clearHoverArcs: () => void;
	bindModeButtons: () => void;
	dispose: () => void;
}
