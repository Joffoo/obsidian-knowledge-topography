import { MapData } from "../types";
import { Camera3dState, CompactBootstrapData, CompactPointTuple } from "../renderer/types";
import { getDefaultShadowMount, RENDERER_FACTORY } from "../renderer/factory";
import { THEMES, getTheme } from "./themes";
import { buildRootVarsCss } from "./mapStyles";

export interface HtmlGeneratorOptions {
	vaultName: string;
	initialStyle: string;
	mapData: MapData;
	showTimeSlider?: boolean;
	locale?: "zh" | "en";
	initialViewMode?: "2d" | "25d";
	initialWikilinksVisible?: boolean;
	initialSearchCollapsed?: boolean;
	initialHudHidden?: boolean;
	initialToolbarCollapsed?: boolean;
	initialCamera3d?: Camera3dState | null;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function escapeInlineScript(code: string): string {
	return code.replace(/<\/(script)/gi, "<\\/$1");
}

function safeJsonForScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, "\\u003c")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

function splitThemeName(fullName: string): { primary: string; subtitle: string } {
	const openIdx = fullName.indexOf("(");
	const closeIdx = fullName.lastIndexOf(")");
	if (openIdx > 0 && closeIdx > openIdx) {
		return {
			primary: fullName.slice(0, openIdx).trim(),
			subtitle: fullName.slice(openIdx + 1, closeIdx).trim(),
		};
	}
	return { primary: fullName.trim(), subtitle: "" };
}

function defaultTitleFromPath(path: string): string {
	const clean = path.split("\\").join("/");
	const base = clean.slice(clean.lastIndexOf("/") + 1);
	return base.endsWith(".md") ? base.slice(0, -3) : base;
}

function round4(n: number): number {
	return Math.round(n * 10000) / 10000;
}

const RENDERER_JS = __KM_RENDERER_JS__;
const RENDERER_CSS = __KM_RENDERER_CSS__;
let cachedShadowMount: ReturnType<typeof getDefaultShadowMount> | null = null;

export class HtmlMapGenerator {
	static getRendererJs(): string {
		if (RENDERER_FACTORY) {
			return `(${RENDERER_FACTORY.toString()})();`;
		}
		return RENDERER_JS;
	}

	static getShadowMount(): ReturnType<typeof getDefaultShadowMount> {
		if (cachedShadowMount) {
			return cachedShadowMount;
		}
		cachedShadowMount = RENDERER_FACTORY ? RENDERER_FACTORY() : getDefaultShadowMount();
		return cachedShadowMount;
	}

	static getRendererCss(): string {
		return RENDERER_CSS;
	}

	static buildBootstrapData(options: HtmlGeneratorOptions): CompactBootstrapData {
		const { vaultName, initialStyle, mapData } = options;
		const showTimeSlider = options.showTimeSlider !== false;
		const isZh = options.locale !== "en";
		const viewMode = options.initialViewMode === "25d" ? "25d" : "2d";
		const showWikilinks = options.initialWikilinksVisible === true;
		const searchCollapsed = options.initialSearchCollapsed === true;
		const hudHidden = options.initialHudHidden === true;
		const toolbarCollapsed = options.initialToolbarCollapsed === true;
		const styleKey = THEMES[initialStyle] ? initialStyle : "shanshui";

		const runtimeThemes: CompactBootstrapData["th"] = {};
		for (const [k, v] of Object.entries(THEMES)) {
			const meta = splitThemeName(v.name);
			const midColor = v.cmapColors[2] || v.cmapColors[1] || v.secondaryColor;
			runtimeThemes[k] = {
				id: v.id,
				name: v.name,
				display_name: meta.primary,
				subtitle_name: meta.subtitle,
				swatch_bg: v.bgColor,
				swatch_mid: midColor,
				swatch_accent: v.accentColor,
				is_dark: v.isDark,
				bg_color: v.bgColor,
				ink_color: v.inkColor,
				secondary_color: v.secondaryColor,
				accent_color: v.accentColor,
				contour_levels: v.contourLevels,
				contour_alpha: v.contourAlpha,
				contour_line_alpha: v.contourLineAlpha,
				contour_line_width: v.contourLineWidth,
				contour_line_rgb: v.contourLineColorRgb,
				major_contour_every: v.majorContourEvery,
				major_contour_width: v.majorContourWidth,
				major_contour_alpha: v.majorContourAlpha,
				minor_contour_width: v.minorContourWidth,
				minor_contour_alpha: v.minorContourAlpha,
				hillshade_strength: v.hillshadeStrength,
				paper_texture_opacity: v.paperTextureOpacity,
				colorscale: v.colorscale,
				scatter_palette: v.scatterPalette,
				scatter_edge_color: v.scatterEdgeColor,
				font_family_web: v.fontFamily,
				peak_markers: v.peakMarkers,
				peak_badge_type: v.peakBadgeType,
				brand_title_format: v.brandTitleFormat,
				html_custom_css: v.htmlCustomCss,
			};
		}

		const folderIndexMap = new Map<string, number>();
		const uniqueFolders: string[] = [];
		for (const pt of mapData.points) {
			const f = pt.folder || "/";
			if (!folderIndexMap.has(f)) {
				folderIndexMap.set(f, uniqueFolders.length);
				uniqueFolders.push(f);
			}
		}
		uniqueFolders.sort();
		uniqueFolders.forEach((f, idx) => folderIndexMap.set(f, idx));

		const pathIndexMap = new Map<string, number>();
		const pts: CompactPointTuple[] = mapData.points.map((p, idx) => {
			const normPath = (p.path || "").split("\\").join("/");
			pathIndexMap.set(normPath, idx);
			const fIdx = folderIndexMap.get(p.folder || "/") ?? 0;
			const ctimeSec = p.ctime && p.ctime > 0 ? Math.round(p.ctime / 1000) : 0;
			const defTitle = defaultTitleFromPath(p.path);
			const tuple: CompactPointTuple =
				p.title && p.title !== defTitle
					? [p.path, fIdx, round4(p.x), round4(p.y), p.clusterId, ctimeSec, p.title]
					: [p.path, fIdx, round4(p.x), round4(p.y), p.clusterId, ctimeSec];
			return tuple;
		});

		const links: number[] = [];
		for (const l of mapData.links || []) {
			const si = pathIndexMap.get((l.source || "").split("\\").join("/"));
			const ti = pathIndexMap.get((l.target || "").split("\\").join("/"));
			if (si !== undefined && ti !== undefined && si !== ti) {
				links.push(si, ti);
			}
		}

		const clusters: CompactBootstrapData["cl"] = mapData.clusters.map((c) => [
			c.id,
			c.domain,
			round4(c.x),
			round4(c.y),
			c.firstCtime && c.firstCtime > 0 ? Math.round(c.firstCtime / 1000) : 0,
		]);

		const cam = options.initialCamera3d;
		const camTuple: CompactBootstrapData["cam"] =
			cam &&
			[cam.azimuth, cam.elevation, cam.distance, cam.zRatio, cam.cx, cam.cy].every(
				(n) => typeof n === "number" && Number.isFinite(n)
			)
				? [
						round4(cam.azimuth),
						round4(cam.elevation),
						round4(cam.distance),
						round4(cam.zRatio),
						round4(cam.cx),
						round4(cam.cy),
				  ]
				: undefined;

		return {
			v: 2,
			vn: vaultName,
			zh: isZh ? 1 : 0,
			st: styleKey,
			ts: showTimeSlider ? 1 : 0,
			gb: mapData.gridBounds || [-0.15, 1.15],
			fd: uniqueFolders,
			th: runtimeThemes,
			cl: clusters,
			pt: pts,
			lk: links,
			vm: viewMode,
			wl: showWikilinks ? 1 : 0,
			sc: searchCollapsed ? 1 : 0,
			hh: hudHidden ? 1 : 0,
			tc: toolbarCollapsed ? 1 : 0,
			cam: camTuple,
		};
	}

	static generate(options: HtmlGeneratorOptions): string {
		const { vaultName, initialStyle } = options;
		const styleKey = THEMES[initialStyle] ? initialStyle : "shanshui";
		const theme = getTheme(styleKey);
		const isDark = theme.isDark;
		const viewMode = options.initialViewMode === "25d" ? "25d" : "2d";
		const hudHidden = options.initialHudHidden === true ? "true" : "false";
		const rootVarsCss = buildRootVarsCss(theme);
		const customCss = theme.htmlCustomCss.replace(/body::before/g, ":host::before, body::before");
		const bootstrapPayload = HtmlMapGenerator.buildBootstrapData(options);
		const escapedRendererJs = escapeInlineScript(HtmlMapGenerator.getRendererJs());

		return `<!DOCTYPE html>
<html lang="${options.locale === "en" ? "en" : "zh-CN"}" data-theme="${styleKey}" data-dark="${isDark ? "true" : "false"}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(vaultName)} | Knowledge Topography</title>
<style>:host,:root{${rootVarsCss}}${RENDERER_CSS}</style>
<style id="theme-custom-style">${customCss}</style>
</head>
<body data-theme="${styleKey}" data-dark="${isDark ? "true" : "false"}" data-view-mode="${viewMode}" data-hud-hidden="${hudHidden}">
<script>window.__KM_BOOTSTRAP__=${safeJsonForScript(bootstrapPayload)};</script>
<script>${escapedRendererJs}</script>
</body>
</html>`;
	}
}
