declare const __KM_RENDERER_JS__: string;
declare const __KM_RENDERER_CSS__: string;

interface Window {
	__KM_BOOTSTRAP__?: import("./types").RendererBootstrapData;
	__kmHost?: import("./types").KmHostApi;
	__km3d?: import("./types").Km3dApi;
	__kmRenderPeakBadges?: (theme: import("./types").RendererTheme) => void;
	__kmUpdatePeakVisibility?: (activePoints: import("./types").RendererPoint[] | null) => void;
	__kmSchedulePeakUpdate?: () => void;
	__kmProjectPeakAnchors?: ((visFlags: boolean[]) => import("./types").ProjectedPeakAnchor[] | null) | null;
	__kmFocusPeak?: ((clusterIdx: number) => void) | null;
	__kmOnFolderFilterChange?: (visibleFolders: Set<string>) => void;
	__currentActivePathSet?: Set<string> | null;
}
