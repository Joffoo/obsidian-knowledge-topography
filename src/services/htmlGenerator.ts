import { MapData, Point2D } from "../types";
import { THEMES, getTheme } from "./themes";
import { buildMapBaseCss, buildRootVarsCss, buildThemeCssVars } from "./mapStyles";
import { buildMap3dRuntimeScript } from "./map3dRuntime";

export interface HtmlGeneratorOptions {
	vaultName: string;
	initialStyle: string;
	mapData: MapData;
	localPlotlyUrl?: string | null;
	showTimeSlider?: boolean;
	locale?: "zh" | "en";
}

export class HtmlMapGenerator {
	static generate(options: HtmlGeneratorOptions): string {
		const { vaultName, initialStyle, mapData, localPlotlyUrl } = options;
		const showTimeSlider = options.showTimeSlider !== false;
		const isZh = options.locale !== "en";
		const searchPlaceholder = isZh ? "输入内容语义寻山..." : "Semantic search in topography...";
		const searchBtnTitle = isZh ? "搜索" : "Search";
		const clearBtnTitle = isZh ? "清空" : "Clear";
		const toggleBtnTitle = isZh ? "展开/收起结果" : "Toggle results";
		const wikilinksBtnTitle = isZh ? "显示双链网络" : "Show Wikilinks Network";
		const mode2dTitle = isZh ? "切换至 2D 等高线视角" : "Switch to 2D Contour View";
		const mode3dTitle = isZh ? "切换至 3D 地形视角" : "Switch to 3D Terrain View";
		const semanticNeighborsTitle = isZh ? "🧭 语义近邻" : "🧭 Semantic Neighbors";
		const semanticNeighborsBadge = isZh ? "Top 3 隐式相似" : "Top 3 Proximity";
		const wikilinksSectionTitle = isZh ? "🔗 双向链接" : "🔗 Wikilinks Network";
		const summitDomainLabel = isZh ? "所属山峰:" : "Summit Domain:";
		const styleKey = THEMES[initialStyle] ? initialStyle : "shanshui";
		const theme = getTheme(styleKey);
		const isDark = theme.isDark;
		const hoverBg = isDark ? "rgba(12, 17, 27, 0.96)" : "rgba(255, 255, 255, 0.96)";
		const hoverText = isDark ? "#F8FAFC" : theme.inkColor;
		const hoverBorder = isDark ? theme.accentColor : theme.secondaryColor;
		const rootVarsCss = buildRootVarsCss(theme);
		const baseCss = buildMapBaseCss();
		const map3dRuntimeScript = buildMap3dRuntimeScript();

		// 1. Grid ranges
		const gridMin = mapData.gridBounds ? mapData.gridBounds[0] : -0.15;
		const gridMax = mapData.gridBounds ? mapData.gridBounds[1] : 1.15;
		const gridW = mapData.gridWidth || 100;
		const gridH = mapData.gridHeight || 100;

		const xRange: number[] = [];
		for (let i = 0; i < gridW; i++) {
			xRange.push(gridMin + (i / (gridW - 1)) * (gridMax - gridMin));
		}
		const yRange: number[] = [];
		for (let i = 0; i < gridH; i++) {
			yRange.push(gridMin + (i / (gridH - 1)) * (gridMax - gridMin));
		}

		const minorStep = 1 / Math.max(8, theme.contourLevels);
		const majorStep = minorStep * Math.max(2, theme.majorContourEvery);
		const minorLineColor = `rgba(${theme.contourLineColorRgb}, ${theme.minorContourAlpha})`;
		const majorLineColor = `rgba(${theme.contourLineColorRgb}, ${theme.majorContourAlpha})`;

		const traces: any[] = [
			{
				name: "__minor_contours__",
				type: "contour",
				z: mapData.densityGrid,
				x: xRange,
				y: yRange,
				showscale: false,
				contours: {
					coloring: "none",
					showlines: true,
					start: minorStep,
					end: 1.0,
					size: minorStep,
				},
				line: {
					width: theme.minorContourWidth,
					color: minorLineColor,
					smoothing: 0.85,
				},
				hoverinfo: "skip",
				showlegend: false,
			},
			{
				name: "__major_contours__",
				type: "contour",
				z: mapData.densityGrid,
				x: xRange,
				y: yRange,
				showscale: false,
				contours: {
					coloring: "none",
					showlines: true,
					start: majorStep,
					end: 1.0,
					size: majorStep,
				},
				line: {
					width: theme.majorContourWidth,
					color: majorLineColor,
					smoothing: 0.85,
				},
				hoverinfo: "skip",
				showlegend: false,
			},
		];

		const normLinkPath = (p: string) => (p || "").split("\\").join("/");
		const degreeCountMap = new Map<string, number>();
		for (const l of mapData.links || []) {
			const s = normLinkPath(l.source);
			const t = normLinkPath(l.target);
			if (!s || !t || s === t) continue;
			degreeCountMap.set(s, (degreeCountMap.get(s) || 0) + 1);
			degreeCountMap.set(t, (degreeCountMap.get(t) || 0) + 1);
		}
		const allDegreesSorted = Array.from(degreeCountMap.values()).sort((a, b) => b - a);
		const topIdx = Math.max(0, Math.floor(allDegreesSorted.length * 0.05));
		const hubThreshold = Math.max(10, allDegreesSorted[topIdx] || 10);
		const isHubPoint = (p: Point2D) => {
			const deg = degreeCountMap.get(normLinkPath(p.path)) || 0;
			const isMoc = (p.folder || "").toLowerCase().includes("moc");
			return (isMoc && deg >= 2) || deg >= hubThreshold;
		};
		const computeMarkerSize = (p: Point2D) => {
			const deg = degreeCountMap.get(normLinkPath(p.path)) || 0;
			if (deg <= 0) return 5.2;
			const scaled = 6.2 + Math.log2(1 + deg) * 0.95;
			return Number(Math.min(isHubPoint(p) ? 11.4 : 9.8, scaled).toFixed(2));
		};

		const hubPoints = mapData.points.filter((p) => isHubPoint(p));
		const haloColor = isDark ? "rgba(255, 255, 255, 0.42)" : theme.accentColor;
		traces.push({
			name: "__hub_halos__",
			type: "scatter",
			x: hubPoints.map((p) => p.x),
			y: hubPoints.map((p) => p.y),
			mode: "markers",
			showlegend: false,
			hoverinfo: "skip",
			marker: {
				size: hubPoints.map((p) => computeMarkerSize(p) + 7.5),
				color: "rgba(0, 0, 0, 0)",
				opacity: isDark ? 0.52 : 0.42,
				line: {
					width: 1.25,
					color: haloColor,
				},
			},
		});

		const folderMap = new Map<string, Point2D[]>();
		for (const pt of mapData.points) {
			const f = pt.folder || "/";
			if (!folderMap.has(f)) folderMap.set(f, []);
			folderMap.get(f)!.push(pt);
		}
		const uniqueFolders = Array.from(folderMap.keys()).sort();
		const edgeColor = theme.scatterEdgeColor || "none";
		const markerLine =
			edgeColor === "none" ? { width: 0 } : { width: 0.6, color: edgeColor };

		for (let i = 0; i < uniqueFolders.length; i++) {
			const f = uniqueFolders[i];
			const pts = folderMap.get(f) || [];
			const color = theme.scatterPalette[i % theme.scatterPalette.length];

			traces.push({
				type: "scatter",
				x: pts.map((p) => p.x),
				y: pts.map((p) => p.y),
				mode: "markers",
				marker: {
					size: pts.map((p) => computeMarkerSize(p)),
					color: color,
					opacity: 0.92,
					line: markerLine,
				},
				name: f,
				text: pts.map((p) => p.title),
				customdata: pts.map(
					(p) =>
						`obsidian://open?vault=${encodeURIComponent(
							vaultName
						)}&file=${encodeURIComponent(p.path)}`
				),
				hoverinfo: "none",
			});
		}

		const layout = {
			paper_bgcolor: theme.bgColor,
			plot_bgcolor: "rgba(0,0,0,0)",
			images: [],
			xaxis: {
				showgrid: false,
				zeroline: false,
				showticklabels: false,
				range: [gridMin, gridMax],
			},
			yaxis: {
				showgrid: false,
				zeroline: false,
				showticklabels: false,
				range: [gridMin, gridMax],
			},
			showlegend: false,
			margin: { l: 0, r: 0, t: 0, b: 0 },
			clickmode: "event",
			dragmode: "pan",
			hoverlabel: {
				bgcolor: hoverBg,
				bordercolor: hoverBorder,
				font: { color: hoverText, size: 12, family: theme.fontFamily },
			},
			autosize: true,
		};

		// 6. Brand Titles
		const brandTitle = theme.brandTitleFormat.replace("{vault_name}", vaultName.toUpperCase());
		const brandSubtitle = theme.brandSubtitle || "";

		const escapeHtml = (value: string): string =>
			value
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;")
				.replace(/"/g, "&quot;");

		const splitThemeName = (fullName: string): { primary: string; subtitle: string } => {
			const openIdx = fullName.indexOf("(");
			const closeIdx = fullName.lastIndexOf(")");
			if (openIdx > 0 && closeIdx > openIdx) {
				return {
					primary: fullName.slice(0, openIdx).trim(),
					subtitle: fullName.slice(openIdx + 1, closeIdx).trim(),
				};
			}
			return { primary: fullName.trim(), subtitle: "" };
		};

		const buildSwatchGradient = (bgColor: string, midColor: string, accentColor: string): string =>
			`linear-gradient(135deg, ${bgColor} 0%, ${bgColor} 38%, ${midColor} 38%, ${midColor} 72%, ${accentColor} 72%, ${accentColor} 100%)`;

		const styleOptionsHtml = Object.entries(THEMES)
			.map(
				([k, v]) =>
					`<option value="${k}" ${k === styleKey ? "selected" : ""}>${escapeHtml(v.name)}</option>`
			)
			.join("");

		const styleDropdownOptionsHtml = Object.entries(THEMES)
			.map(([k, v]) => {
				const meta = splitThemeName(v.name);
				const midColor = v.cmapColors[2] || v.cmapColors[1] || v.secondaryColor;
				const swatchBg = buildSwatchGradient(v.bgColor, midColor, v.accentColor);
				const isSelected = k === styleKey;
				const subHtml = meta.subtitle
					? `<span class="style-option-sub">${escapeHtml(meta.subtitle)}</span>`
					: "";
				return `<button type="button" class="style-dropdown-option${isSelected ? " is-selected" : ""}" role="option" aria-selected="${isSelected ? "true" : "false"}" data-style-key="${k}" tabindex="-1"><span class="style-swatch style-swatch-option" style="background: ${swatchBg};" aria-hidden="true"></span><span class="style-option-text"><span class="style-option-primary">${escapeHtml(meta.primary)}</span>${subHtml}</span><svg class="style-option-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg></button>`;
			})
			.join("");

		const activeThemeMeta = splitThemeName(theme.name);
		const activeThemeMidColor = theme.cmapColors[2] || theme.cmapColors[1] || theme.secondaryColor;
		const activeThemeSwatchBg = buildSwatchGradient(theme.bgColor, activeThemeMidColor, theme.accentColor);

		const runtimeThemes: Record<string, any> = {};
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
				plotly_colorscale: v.plotlyColorscale,
				scatter_palette: v.scatterPalette,
				scatter_edge_color: v.scatterEdgeColor,
				font_family_web: v.fontFamily,
				peak_markers: v.peakMarkers,
				peak_badge_type: v.peakBadgeType,
				brand_title_format: v.brandTitleFormat,
				brand_subtitle: v.brandSubtitle,
				html_custom_css: v.htmlCustomCss,
				css_vars: buildThemeCssVars(v),
			};
		}

		let plotlyScriptTag = "";
		if (localPlotlyUrl) {
			plotlyScriptTag = `
    <script src="${localPlotlyUrl}"></script>
    <script>
        if (typeof Plotly === 'undefined') {
            document.write('<script src="./plotly.min.js"><\\/script>');
        }
    </script>
    <script>
        if (typeof Plotly === 'undefined') {
            document.write('<script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\\/script>');
        }
    </script>`;
		} else {
			plotlyScriptTag = `
    <script src="./plotly.min.js"></script>
    <script>
        if (typeof Plotly === 'undefined') {
            document.write('<script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\\/script>');
        }
    </script>`;
		}

		const peaksDataJson = JSON.stringify(mapData.clusters.map((c) => ({ x: c.x, y: c.y })));
		const themesLabelsJson = JSON.stringify(mapData.clusters.map((c) => c.domain));
		const themesDataJson = JSON.stringify(runtimeThemes);
		const initialDataJson = JSON.stringify(traces);
		const initialLayoutJson = JSON.stringify(layout);
		const allPointsJson = JSON.stringify(
			mapData.points.map((p) => ({
				path: p.path,
				title: p.title,
				folder: p.folder,
				x: p.x,
				y: p.y,
				clusterId: p.clusterId,
				ctime: p.ctime || 0,
			}))
		);
		const clustersSummaryJson = JSON.stringify(
			mapData.clusters.map((c) => ({
				id: c.id,
				domain: c.domain,
				x: c.x,
				y: c.y,
				firstCtime: c.firstCtime || 0,
			}))
		);
		const gridBoundsJson = JSON.stringify(mapData.gridBounds || [-0.15, 1.15]);
		const uniqueFoldersJson = JSON.stringify(uniqueFolders);
		const initialDensityGridJson = JSON.stringify(mapData.densityGrid);
		const allLinksJson = JSON.stringify(
			(mapData.links || []).map((l) => ({
				s: l.source,
				t: l.target,
			}))
		);

		return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${styleKey}" data-dark="${isDark ? "true" : "false"}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${vaultName} | Knowledge Topography</title>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@200;400;700&family=JetBrains+Mono:wght@300;500&family=Noto+Serif+SC:wght@300;600&family=Songti+SC&family=STSong&display=swap" rel="stylesheet">
    ${plotlyScriptTag}
    <style>
        :root {
${rootVarsCss}
        }
${baseCss}
    </style>
    <style id="theme-custom-style">
        ${theme.htmlCustomCss}
    </style>
</head>
<body data-theme="${styleKey}" data-dark="${isDark ? "true" : "false"}">
    <div id="brand-container">
        <div id="brand">${brandTitle}</div>
        <div id="brand-sub">${brandSubtitle}</div>
    </div>

    <!-- Semantic Search Capsule (huashu-design) -->
    <div id="search-capsule-container">
        <div id="search-capsule">
            <span class="search-icon">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
            </span>
            <input type="text" id="search-input" placeholder="${searchPlaceholder}" autocomplete="off" spellcheck="false" />
            <button id="search-clear-btn" class="search-btn" title="${clearBtnTitle}" style="display:none;">✕</button>
            <button id="search-submit-btn" class="search-btn" title="${searchBtnTitle}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
            </button>
            <button id="search-toggle-btn" class="search-btn" title="${toggleBtnTitle}" style="display:none;">
                <svg id="search-toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="18 15 12 9 6 15"></polyline>
                </svg>
            </button>
        </div>
        <div id="search-results-panel">
            <div id="search-status-bar" style="display:none;"></div>
            <div id="search-results-list"></div>
        </div>
    </div>

    <div id="style-switcher-capsule">
        <button id="reset-view-btn" class="capsule-btn" title="回归全貌视图 (Reset Overview)">⟲</button>
        <button id="wikilinks-toggle-btn" class="capsule-btn" title="${wikilinksBtnTitle}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
            </svg>
        </button>
        <div class="capsule-divider"></div>
        <div id="view-mode-toggle" class="view-mode-segmented" role="group" aria-label="View Mode">
            <button type="button" id="mode-2d-btn" class="view-mode-btn is-active" data-mode="2d" aria-pressed="true" title="${mode2dTitle}" aria-label="${mode2dTitle}">2D</button>
            <button type="button" id="mode-25d-btn" class="view-mode-btn" data-mode="25d" aria-pressed="false" title="${mode3dTitle}" aria-label="${mode3dTitle}">3D</button>
        </div>
        <div class="capsule-divider"></div>
        <div id="style-dropdown" class="style-dropdown">
            <button type="button" id="style-dropdown-trigger" class="style-dropdown-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="style-dropdown-menu" title="切换地貌视觉风格">
                <span class="style-swatch" id="style-dropdown-swatch" style="background: ${activeThemeSwatchBg};" aria-hidden="true"></span>
                <span id="style-dropdown-label" class="style-dropdown-label">${escapeHtml(activeThemeMeta.primary)}</span>
                <svg class="style-dropdown-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
            </button>
            <div id="style-dropdown-menu" class="style-dropdown-menu" role="listbox" aria-label="视觉风格">
                ${styleDropdownOptionsHtml}
            </div>
        </div>
        <select id="style-select" class="sr-only-select" aria-hidden="true" tabindex="-1">
            ${styleOptionsHtml}
        </select>
    </div>

    <!-- Radar HUD Card -->
    <div id="radar-hud">
        <div class="hud-header">
            <span class="hud-drag-grip" aria-hidden="true">
                <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
                    <circle cx="2.5" cy="2.5" r="1.25"></circle>
                    <circle cx="7.5" cy="2.5" r="1.25"></circle>
                    <circle cx="2.5" cy="7" r="1.25"></circle>
                    <circle cx="7.5" cy="7" r="1.25"></circle>
                    <circle cx="2.5" cy="11.5" r="1.25"></circle>
                    <circle cx="7.5" cy="11.5" r="1.25"></circle>
                </svg>
            </span>
            <div class="hud-header-title">
                <span>📍</span>
                <span id="hud-note-title">--</span>
            </div>
            <button class="hud-close-btn" id="hud-close" title="关闭探针卡片">✕</button>
        </div>
        <div class="hud-body">
            <div class="hud-row">
                <span class="hud-label">${summitDomainLabel}</span>
                <span class="hud-value" id="hud-peak-domain">--</span>
            </div>

            <!-- 主打：语义近邻 -->
            <div class="hud-section">
                <div class="hud-section-header">
                    <span class="hud-section-title">${semanticNeighborsTitle}</span>
                    <span class="hud-section-badge">${semanticNeighborsBadge}</span>
                </div>
                <div class="hud-neighbors-list" id="hud-neighbors"></div>
            </div>

            <!-- 补充：双向链接 -->
            <div class="hud-section">
                <div class="hud-section-header">
                    <span class="hud-section-title">${wikilinksSectionTitle}</span>
                    <span class="hud-section-badge" id="hud-wikilinks-count">0</span>
                </div>
                <div class="hud-wikilinks-list" id="hud-wikilinks"></div>
            </div>
        </div>
    </div>

    <!-- Time Evolution Slider Capsule (huashu-design) -->
    ${showTimeSlider ? `
    <div id="time-slider-capsule" class="minimized">
        <button id="time-toggle-btn" class="time-capsule-toggle" title="折叠/展开时光轴" aria-expanded="false">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 22h14"></path>
                <path d="M5 2h14"></path>
                <path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"></path>
                <path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"></path>
            </svg>
        </button>
        <div id="time-capsule-content" class="time-capsule-body">
            <button id="time-play-btn" class="time-btn time-play-btn" title="播放造山演化 (Play Time-lapse)">
                <span id="time-play-icon">▶</span>
            </button>
            <div class="time-center-block">
                <div class="time-header-meta">
                    <span id="time-current-date" class="time-date-text">今日地貌</span>
                    <span id="time-count-badge" class="time-badge">全部笔记 (100%)</span>
                </div>
                <div class="time-track-wrapper">
                    <span id="time-min-label" class="time-bound-label">--</span>
                    <input type="range" id="time-range-input" class="time-slider" min="1" max="100" value="100" step="1">
                    <span id="time-max-label" class="time-bound-label">最新</span>
                </div>
            </div>
            <button id="time-reset-btn" class="time-btn time-reset-btn" title="回归最新地貌 (Present Day)">
                最新
            </button>
        </div>
    </div>` : ''}

    <div id="folder-filter-bar" role="toolbar" aria-label="Folder Filter"></div>

    <div id="main-stage">
        <div id="map-plot" class="plotly-graph-div"></div>
        <div id="map-plot-3d" class="plotly-graph-div"></div>
        <div id="paper-texture-overlay"></div>
        <svg id="peak-leaders-layer"></svg>
        <div id="peak-badges-layer"></div>
        <div id="search-rank-layer"></div>
        <svg id="km-hover-arcs"></svg>
        <div id="km-node-hover-ring"></div>
        <div id="km-node-hover-tooltip"></div>
    </div>

    <script>
        const VAULT_NAME = ${JSON.stringify(vaultName)};
        const IS_ZH = ${isZh};
        const INITIAL_STYLE = ${JSON.stringify(styleKey)};
        const THEMES_DATA = ${themesDataJson};
        const PEAKS_DATA = ${peaksDataJson};
        const THEMES_LABELS = ${themesLabelsJson};
        const ALL_POINTS = ${allPointsJson};
        const CLUSTERS_DATA = ${clustersSummaryJson};
        const GRID_BOUNDS = ${gridBoundsJson};
        const UNIQUE_FOLDERS_COUNT = ${uniqueFolders.length};
        const UNIQUE_FOLDERS = ${uniqueFoldersJson};
        const INITIAL_DENSITY_GRID = ${initialDensityGridJson};
        const INITIAL_X_RANGE = ${JSON.stringify(xRange)};
        const INITIAL_Y_RANGE = ${JSON.stringify(yRange)};
        const SHOW_TIME_SLIDER = ${showTimeSlider};
        const ALL_LINKS = ${allLinksJson};
        let isWikilinksVisible = false;
        const UNIQUE_FOLDERS_SET = new Set(UNIQUE_FOLDERS);
        let visibleFoldersSet = new Set(UNIQUE_FOLDERS);
        let isolatedFolderName = null;
        const FOLDER_COUNTS_MAP = {};
        for (let i = 0; i < ALL_POINTS.length; i++) {
            const fp = ALL_POINTS[i].folder || '/';
            FOLDER_COUNTS_MAP[fp] = (FOLDER_COUNTS_MAP[fp] || 0) + 1;
        }
        let isUpdatingWikilinks = false;

        function normalizePath(p) {
            if (!p) return '';
            return p.split('\\\\').join('/');
        }

        function getFolderTraceIndices(plotEl) {
            const indices = [];
            if (!plotEl || !plotEl.data) return indices;
            for (let i = 0; i < plotEl.data.length; i++) {
                const tr = plotEl.data[i];
                if (tr && UNIQUE_FOLDERS_SET.has(tr.name)) {
                    indices.push(i);
                }
            }
            return indices;
        }

        function getVisibleFolderSet() {
            if (visibleFoldersSet.size === UNIQUE_FOLDERS.length) {
                return null;
            }
            return new Set(visibleFoldersSet);
        }

        function updateFolderPillStates() {
            const bar = document.getElementById('folder-filter-bar');
            if (!bar) return;
            const pills = bar.querySelectorAll('.folder-pill');
            pills.forEach(function(pill) {
                const folderName = pill.getAttribute('data-folder');
                const isVis = visibleFoldersSet.has(folderName);
                const isIso = isolatedFolderName === folderName;
                pill.classList.toggle('is-hidden', !isVis);
                pill.classList.toggle('is-isolated', isIso);
                pill.setAttribute('aria-pressed', isVis ? 'true' : 'false');
            });
        }

        function applyFolderVisibility() {
            hideNodeHoverCard();
            updateFolderPillStates();
            const plotEl = document.getElementById('map-plot');
            if (plotEl && plotEl.data) {
                const fIndices = getFolderTraceIndices(plotEl);
                if (fIndices.length > 0) {
                    const visArr = fIndices.map(function(idx) {
                        return visibleFoldersSet.has(plotEl.data[idx].name);
                    });
                    Plotly.restyle(plotEl, { visible: visArr }, fIndices);
                }
                refreshHubHalos(plotEl);
                refreshWikilinksNetwork(plotEl);
                updateFocusLinks(plotEl);
                updateSearchSpotlight2D(plotEl);
            }
            updateSearchRankPositionsNow();
            if (typeof window.__kmOnFolderFilterChange === 'function') {
                window.__kmOnFolderFilterChange(visibleFoldersSet);
            }
            if (window.__km3d && window.__km3d.isActive()) {
                window.__km3d.onFolderFilterChange(visibleFoldersSet);
            }
        }

        function renderFolderFilterBar(theme) {
            const bar = document.getElementById('folder-filter-bar');
            if (!bar) return;
            if (bar.children.length !== UNIQUE_FOLDERS.length) {
                bar.innerHTML = '';
                for (let i = 0; i < UNIQUE_FOLDERS.length; i++) {
                    const f = UNIQUE_FOLDERS[i];
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'folder-pill';
                    btn.setAttribute('data-folder', f);
                    btn.setAttribute('title', IS_ZH ? '单击切换显隐，双击单独聚焦' : 'Click to toggle, double-click to isolate');
                    const dot = document.createElement('span');
                    dot.className = 'folder-pill-dot';
                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'folder-pill-name';
                    nameSpan.textContent = f;
                    const countSpan = document.createElement('span');
                    countSpan.className = 'folder-pill-count';
                    countSpan.textContent = String(FOLDER_COUNTS_MAP[f] || 0);
                    btn.appendChild(dot);
                    btn.appendChild(nameSpan);
                    btn.appendChild(countSpan);
                    let clickTimer = null;
                    btn.addEventListener('click', (function(folderName) {
                        return function() {
                            if (clickTimer) clearTimeout(clickTimer);
                            clickTimer = setTimeout(function() {
                                clickTimer = null;
                                isolatedFolderName = null;
                                if (visibleFoldersSet.has(folderName)) {
                                    if (visibleFoldersSet.size === 1) {
                                        visibleFoldersSet = new Set(UNIQUE_FOLDERS);
                                    } else {
                                        visibleFoldersSet.delete(folderName);
                                    }
                                } else {
                                    visibleFoldersSet.add(folderName);
                                }
                                applyFolderVisibility();
                            }, 220);
                        };
                    })(f));
                    btn.addEventListener('dblclick', (function(folderName) {
                        return function(e) {
                            e.preventDefault();
                            if (clickTimer) {
                                clearTimeout(clickTimer);
                                clickTimer = null;
                            }
                            if (isolatedFolderName === folderName && visibleFoldersSet.size === 1) {
                                isolatedFolderName = null;
                                visibleFoldersSet = new Set(UNIQUE_FOLDERS);
                            } else {
                                isolatedFolderName = folderName;
                                visibleFoldersSet = new Set([folderName]);
                            }
                            applyFolderVisibility();
                        };
                    })(f));
                    bar.appendChild(btn);
                }
            }
            const palette = (theme && theme.scatter_palette) ? theme.scatter_palette : ['#4A90E2'];
            const pills = bar.querySelectorAll('.folder-pill');
            pills.forEach(function(pill, idx) {
                const dot = pill.querySelector('.folder-pill-dot');
                if (dot) {
                    dot.style.backgroundColor = palette[idx % palette.length];
                }
            });
            updateFolderPillStates();
        }

        function getVisiblePathSet(plotEl) {
            const visibleFolders = getVisibleFolderSet(plotEl);
            const timePathSet = window.__currentActivePathSet || null;
            if (visibleFolders === null && timePathSet === null) {
                return null;
            }
            const result = new Set();
            for (let i = 0; i < ALL_POINTS.length; i++) {
                const p = ALL_POINTS[i];
                const normPath = normalizePath(p.path);
                if (visibleFolders !== null && !visibleFolders.has(p.folder || '/')) {
                    continue;
                }
                if (timePathSet !== null && !timePathSet.has(normPath)) {
                    continue;
                }
                result.add(normPath);
            }
            return result;
        }

        function refreshWikilinksNetwork(plotEl) {
            if (!isWikilinksVisible || !plotEl || !plotEl.data || isUpdatingWikilinks) return;
            const wikilinksIdx = plotEl.data.findIndex(function(t) { return t.name === '__wikilinks_network__'; });
            if (wikilinksIdx === -1) return;
            const visiblePathSet = getVisiblePathSet(plotEl);
            const updatedTrace = buildWikilinksTrace(visiblePathSet);
            isUpdatingWikilinks = true;
            try {
                const maybePromise = Plotly.restyle(plotEl, { x: [updatedTrace.x], y: [updatedTrace.y] }, [wikilinksIdx]);
                if (maybePromise && typeof maybePromise.then === 'function') {
                    maybePromise.then(
                        function() { isUpdatingWikilinks = false; },
                        function() { isUpdatingWikilinks = false; }
                    );
                } else {
                    isUpdatingWikilinks = false;
                }
            } catch (e) {
                isUpdatingWikilinks = false;
            }
        }

        const PATH_COORD_MAP = new Map();
        for (let i = 0; i < ALL_POINTS.length; i++) {
            const p = ALL_POINTS[i];
            PATH_COORD_MAP.set(normalizePath(p.path), p);
        }

        const DEGREE_MAP = new Map();
        const ADJACENCY_OUT = new Map();
        const ADJACENCY_IN = new Map();
        for (let i = 0; i < ALL_LINKS.length; i++) {
            const l = ALL_LINKS[i];
            const s = normalizePath(l.s);
            const t = normalizePath(l.t);
            if (!s || !t || s === t) continue;
            DEGREE_MAP.set(s, (DEGREE_MAP.get(s) || 0) + 1);
            DEGREE_MAP.set(t, (DEGREE_MAP.get(t) || 0) + 1);
            if (!ADJACENCY_OUT.has(s)) ADJACENCY_OUT.set(s, new Set());
            ADJACENCY_OUT.get(s).add(t);
            if (!ADJACENCY_IN.has(t)) ADJACENCY_IN.set(t, new Set());
            ADJACENCY_IN.get(t).add(s);
        }
        const SORTED_DEGREES = Array.from(DEGREE_MAP.values()).sort(function(a, b) { return b - a; });
        const HUB_THRESHOLD = Math.max(10, SORTED_DEGREES[Math.max(0, Math.floor(SORTED_DEGREES.length * 0.05))] || 10);

        function isHubNode(pt) {
            const deg = DEGREE_MAP.get(normalizePath(pt.path)) || 0;
            const isMoc = String(pt.folder || '').toLowerCase().indexOf('moc') !== -1;
            return (isMoc && deg >= 2) || deg >= HUB_THRESHOLD;
        }

        function getNodeMarkerSize(pt) {
            const deg = DEGREE_MAP.get(normalizePath(pt.path)) || 0;
            if (deg <= 0) return 5.2;
            const scaled = 6.2 + Math.log2(1 + deg) * 0.95;
            return Number(Math.min(isHubNode(pt) ? 11.4 : 9.8, scaled).toFixed(2));
        }

        function refreshHubHalos(plotEl) {
            if (!plotEl || !plotEl.data) return;
            const hubIdx = plotEl.data.findIndex(function(t) { return t.name === '__hub_halos__'; });
            if (hubIdx === -1) return;
            const activePathSet = getVisiblePathSet(plotEl);
            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
            const hubs = [];
            for (let i = 0; i < ALL_POINTS.length; i++) {
                const pt = ALL_POINTS[i];
                if (!isHubNode(pt)) continue;
                if (activePathSet && !activePathSet.has(normalizePath(pt.path))) continue;
                hubs.push(pt);
            }
            const haloColor = curTheme.is_dark ? 'rgba(255, 255, 255, 0.42)' : curTheme.accent_color;
            Plotly.restyle(plotEl, {
                x: [hubs.map(function(p) { return p.x; })],
                y: [hubs.map(function(p) { return p.y; })],
                'marker.size': [hubs.map(function(p) { return getNodeMarkerSize(p) + 7.5; })],
                'marker.opacity': [curTheme.is_dark ? 0.52 : 0.42],
                'marker.line.color': [haloColor]
            }, [hubIdx]);
        }

        function appendQuadraticArc(xArr, yArr, p1, p2, segments) {
            const segs = segments || 9;
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.0001) return;
            const curveAmp = Math.min(0.06, dist * 0.15);
            const nx = -dy / dist;
            const ny = dx / dist;
            const sign = (p1.x + p1.y <= p2.x + p2.y) ? 1 : -1;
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

        let selectedNotePath = null;
        let hoveredNotePath = null;

        function getFocusLinkColors(theme, densityRatio) {
            const alpha = densityRatio <= 0 ? 0.85 : Math.max(0.34, 0.85 - densityRatio * 0.51);
            const biAlpha = densityRatio <= 0 ? 0.92 : Math.max(0.38, 0.92 - densityRatio * 0.54);
            if (theme.is_dark) {
                return {
                    out: 'rgba(125, 211, 252, ' + alpha.toFixed(2) + ')',
                    in: 'rgba(110, 231, 183, ' + alpha.toFixed(2) + ')',
                    bi: 'rgba(252, 211, 77, ' + biAlpha.toFixed(2) + ')'
                };
            }
            return {
                out: 'rgba(29, 94, 143, ' + alpha.toFixed(2) + ')',
                in: 'rgba(44, 107, 75, ' + alpha.toFixed(2) + ')',
                bi: 'rgba(180, 114, 10, ' + biAlpha.toFixed(2) + ')'
            };
        }

        function getWikilinksLineColor(theme, dimmed) {
            if (dimmed) {
                return theme.is_dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(30, 40, 60, 0.06)';
            }
            return theme.is_dark ? 'rgba(226, 241, 255, 0.16)' : 'rgba(30, 40, 60, 0.16)';
        }

        function updateFocusLinks(plotEl) {
            if (window.__km3d && window.__km3d.isActive()) {
                window.__km3d.onFocusChange(hoveredNotePath || selectedNotePath);
                return;
            }
            const arcsEl = document.getElementById('km-hover-arcs');
            if (!arcsEl) return;
            const targetPath = hoveredNotePath || selectedNotePath;
            if (!targetPath || !plotEl || !plotEl._fullLayout || !plotEl._fullLayout.xaxis || !plotEl._fullLayout.yaxis) {
                arcsEl.innerHTML = '';
                return;
            }
            const normTarget = normalizePath(targetPath);
            const origin = PATH_COORD_MAP.get(normTarget);
            if (!origin) {
                arcsEl.innerHTML = '';
                return;
            }
            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
            const visibleSet = getVisiblePathSet(plotEl);
            const outSet = ADJACENCY_OUT.get(normTarget) || new Set();
            const inSet = ADJACENCY_IN.get(normTarget) || new Set();
            const allSet = new Set();
            outSet.forEach(function(p) { allSet.add(p); });
            inSet.forEach(function(p) { allSet.add(p); });

            const pairs = [];
            allSet.forEach(function(other) {
                if (visibleSet && !visibleSet.has(other)) return;
                const p2 = PATH_COORD_MAP.get(other);
                if (!p2) return;
                const isOut = outSet.has(other);
                const isIn = inSet.has(other);
                const kind = (isOut && isIn) ? 'bi' : (isOut ? 'out' : 'in');
                pairs.push({ p2: p2, kind: kind });
            });
            if (pairs.length === 0) {
                arcsEl.innerHTML = '';
                return;
            }
            const densityRatio = pairs.length <= 20 ? 0 : Math.min(1, (pairs.length - 20) / 140);
            const baseWidth = Number((1.75 - densityRatio * 0.6).toFixed(2));
            const biWidth = Number((2.05 - densityRatio * 0.7).toFixed(2));
            const colors = getFocusLinkColors(curTheme, densityRatio);
            const xa = plotEl._fullLayout.xaxis;
            const ya = plotEl._fullLayout.yaxis;
            const parts = [];
            for (let i = 0; i < pairs.length; i++) {
                const pair = pairs[i];
                const ax = [];
                const ay = [];
                if (pair.kind === 'in') {
                    appendQuadraticArc(ax, ay, pair.p2, origin, 12);
                } else {
                    appendQuadraticArc(ax, ay, origin, pair.p2, 12);
                }
                let d = '';
                let penDown = false;
                for (let k = 0; k < ax.length; k++) {
                    if (ax[k] === null) {
                        penDown = false;
                        continue;
                    }
                    const px = xa._offset + xa.d2p(ax[k]);
                    const py = ya._offset + ya.d2p(ay[k]);
                    if (isNaN(px) || isNaN(py)) {
                        penDown = false;
                        continue;
                    }
                    if (!penDown) {
                        d += 'M' + px.toFixed(1) + ',' + py.toFixed(1);
                        penDown = true;
                    } else {
                        d += 'L' + px.toFixed(1) + ',' + py.toFixed(1);
                    }
                }
                if (d) {
                    const stroke = pair.kind === 'bi' ? colors.bi : (pair.kind === 'out' ? colors.out : colors.in);
                    const sw = pair.kind === 'bi' ? biWidth : baseWidth;
                    parts.push('<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-linecap="round" />');
                }
            }
            arcsEl.innerHTML = parts.join('');
        }

        let currentDensityGrid = INITIAL_DENSITY_GRID;

        function parseCssColor(str) {
            const raw = String(str || '').trim();
            const lower = raw.toLowerCase();
            if (lower.indexOf('rgb') === 0) {
                const openIdx = raw.indexOf('(');
                const closeIdx = raw.indexOf(')');
                if (openIdx !== -1 && closeIdx > openIdx) {
                    const parts = raw.slice(openIdx + 1, closeIdx).split(',');
                    if (parts.length >= 3) {
                        const r = parseFloat(parts[0]);
                        const g = parseFloat(parts[1]);
                        const b = parseFloat(parts[2]);
                        const a = parts.length >= 4 ? parseFloat(parts[3]) : 1;
                        if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
                            return [r, g, b, isNaN(a) ? 1 : a];
                        }
                    }
                }
            }
            const hex = raw.replace('#', '');
            const norm = hex.length === 3 ? hex.split('').map(function(c) { return c + c; }).join('') : hex;
            if (norm.length === 6) {
                const r = parseInt(norm.slice(0, 2), 16);
                const g = parseInt(norm.slice(2, 4), 16);
                const b = parseInt(norm.slice(4, 6), 16);
                if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
                    return [r, g, b, 1];
                }
            }
            return [200, 200, 200, 1];
        }

        function sampleColorscale(scale, val) {
            const t = Math.max(0, Math.min(1, val));
            if (!scale || scale.length === 0) return [200, 200, 200, 1];
            if (t <= scale[0][0]) return parseCssColor(scale[0][1]);
            for (let i = 1; i < scale.length; i++) {
                const prev = scale[i - 1];
                const curr = scale[i];
                if (t <= curr[0]) {
                    const span = (curr[0] - prev[0]) || 1;
                    const f = (t - prev[0]) / span;
                    const c0 = parseCssColor(prev[1]);
                    const c1 = parseCssColor(curr[1]);
                    return [
                        c0[0] + (c1[0] - c0[0]) * f,
                        c0[1] + (c1[1] - c0[1]) * f,
                        c0[2] + (c1[2] - c0[2]) * f,
                        c0[3] + (c1[3] - c0[3]) * f
                    ];
                }
            }
            return parseCssColor(scale[scale.length - 1][1]);
        }

        function sampleGridBilinear(grid, u, v) {
            const gh = grid.length;
            const gw = grid[0].length;
            const gx = Math.max(0, Math.min(gw - 1, u * (gw - 1)));
            const gy = Math.max(0, Math.min(gh - 1, v * (gh - 1)));
            const x0 = Math.floor(gx);
            const y0 = Math.floor(gy);
            const x1 = Math.min(gw - 1, x0 + 1);
            const y1 = Math.min(gh - 1, y0 + 1);
            const fx = gx - x0;
            const fy = gy - y0;
            const v00 = grid[y0][x0] || 0;
            const v10 = grid[y0][x1] || 0;
            const v01 = grid[y1][x0] || 0;
            const v11 = grid[y1][x1] || 0;
            const top = v00 + (v10 - v00) * fx;
            const bot = v01 + (v11 - v01) * fx;
            return top + (bot - top) * fy;
        }

        function smoothstep(edge0, edge1, x) {
            const t = Math.max(0, Math.min(1, (x - edge0) / ((edge1 - edge0) || 1)));
            return t * t * (3 - 2 * t);
        }

        function renderHillshadeDataUrl(grid, theme) {
            if (!grid || grid.length < 3 || !grid[0] || grid[0].length < 3) return null;
            const size = 280;
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            const img = ctx.createImageData(size, size);
            const data = img.data;
            const field = new Float32Array(size * size);
            for (let py = 0; py < size; py++) {
                const v = 1 - py / (size - 1);
                for (let px = 0; px < size; px++) {
                    const u = px / (size - 1);
                    field[py * size + px] = sampleGridBilinear(grid, u, v);
                }
            }
            const bg = parseCssColor(theme.bg_color);
            const az = (315 * Math.PI) / 180;
            const alt = (45 * Math.PI) / 180;
            const lx = Math.cos(alt) * Math.sin(az);
            const ly = Math.cos(alt) * Math.cos(az);
            const lz = Math.sin(alt);
            const zScale = 16.0;
            const strength = theme.hillshade_strength || 0.28;
            const neutral = lz;
            const maxShade = theme.is_dark ? 0.34 : 0.26;
            const isDark = !!theme.is_dark;

            for (let py = 0; py < size; py++) {
                const ym = Math.max(0, py - 1);
                const yp = Math.min(size - 1, py + 1);
                for (let px = 0; px < size; px++) {
                    const xm = Math.max(0, px - 1);
                    const xp = Math.min(size - 1, px + 1);
                    const z = field[py * size + px];
                    const idx = (py * size + px) * 4;
                    if (z < 0.008) {
                        data[idx] = bg[0];
                        data[idx + 1] = bg[1];
                        data[idx + 2] = bg[2];
                        data[idx + 3] = 0;
                        continue;
                    }
                    const tl = field[ym * size + xm];
                    const tc = field[ym * size + px];
                    const tr = field[ym * size + xp];
                    const ml = field[py * size + xm];
                    const mr = field[py * size + xp];
                    const bl = field[yp * size + xm];
                    const bc = field[yp * size + px];
                    const br = field[yp * size + xp];
                    const dzdx = ((tr + 2 * mr + br) - (tl + 2 * ml + bl)) * 0.125 * zScale;
                    const dzdy = ((bl + 2 * bc + br) - (tl + 2 * tc + tr)) * 0.125 * zScale;
                    const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
                    const nx = -dzdx * invLen;
                    const ny = dzdy * invLen;
                    const nz = invLen;
                    const dot = nx * lx + ny * ly + nz * lz;
                    const mask = smoothstep(0.02, 0.16, z);
                    const shadeDelta = Math.max(-maxShade, Math.min(maxShade, (dot - neutral) * (isDark ? 1.45 : 1.15) * strength * 2.2 * mask));
                    const c = sampleColorscale(theme.plotly_colorscale, z);
                    const alpha = Math.max(0, Math.min(1, c[3]));
                    const edgeFade = smoothstep(0.008, 0.1, z);
                    let r = c[0];
                    let g = c[1];
                    let b = c[2];
                    if (shadeDelta >= 0) {
                        const lift = isDark ? shadeDelta * 1.1 : shadeDelta * 0.85;
                        r = r + (255 - r) * lift;
                        g = g + (255 - g) * lift;
                        b = b + (255 - b) * lift;
                    } else {
                        const dim = -shadeDelta * (isDark ? 1.0 : 0.92);
                        r = r * (1 - dim);
                        g = g * (1 - dim);
                        b = b * (1 - dim);
                    }
                    const outAlpha = Math.max(0, Math.min(1, alpha * edgeFade));
                    data[idx] = Math.max(0, Math.min(255, Math.round(r)));
                    data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
                    data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
                    data[idx + 3] = Math.max(0, Math.min(255, Math.round(outAlpha * 255)));
                }
            }
            ctx.putImageData(img, 0, 0);
            return canvas.toDataURL('image/png');
        }

        function buildHillshadeImageLayout(grid, theme) {
            const url = renderHillshadeDataUrl(grid, theme);
            if (!url) return [];
            const bMin = GRID_BOUNDS[0];
            const bMax = GRID_BOUNDS[1];
            return [{
                source: url,
                xref: 'x',
                yref: 'y',
                x: bMin,
                y: bMax,
                sizex: bMax - bMin,
                sizey: bMax - bMin,
                sizing: 'stretch',
                opacity: 1,
                layer: 'below'
            }];
        }

        function updateContourTracesStyle(plotEl, theme) {
            const minorStep = 1 / Math.max(8, theme.contour_levels || 24);
            const majorStep = minorStep * Math.max(2, theme.major_contour_every || 5);
            const minorIdx = plotEl.data.findIndex(function(t) { return t.name === '__minor_contours__'; });
            const majorIdx = plotEl.data.findIndex(function(t) { return t.name === '__major_contours__'; });
            if (minorIdx !== -1) {
                plotEl.data[minorIdx].contours = { coloring: 'none', showlines: true, start: minorStep, end: 1.0, size: minorStep };
                plotEl.data[minorIdx].line = { width: theme.minor_contour_width || 0.42, color: 'rgba(' + theme.contour_line_rgb + ', ' + (theme.minor_contour_alpha || 0.14) + ')', smoothing: 0.85 };
            }
            if (majorIdx !== -1) {
                plotEl.data[majorIdx].contours = { coloring: 'none', showlines: true, start: majorStep, end: 1.0, size: majorStep };
                plotEl.data[majorIdx].line = { width: theme.major_contour_width || 0.95, color: 'rgba(' + theme.contour_line_rgb + ', ' + (theme.major_contour_alpha || 0.38) + ')', smoothing: 0.85 };
            }
        }

        function syncThemeCssVars(theme) {
            const root = document.documentElement;
            const darkFlag = theme.is_dark ? 'true' : 'false';
            root.setAttribute('data-theme', theme.id);
            root.setAttribute('data-dark', darkFlag);
            document.body.setAttribute('data-theme', theme.id);
            document.body.setAttribute('data-dark', darkFlag);
            const vars = theme.css_vars || {};
            Object.keys(vars).forEach(function(key) {
                root.style.setProperty(key, vars[key]);
            });
        }

        function buildWikilinksTrace(activePathSet) {
            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
            const x = [];
            const y = [];
            const drawnEdges = new Set();
            for (let i = 0; i < ALL_LINKS.length; i++) {
                const link = ALL_LINKS[i];
                const normS = normalizePath(link.s);
                const normT = normalizePath(link.t);
                if (activePathSet && (!activePathSet.has(normS) || !activePathSet.has(normT))) {
                    continue;
                }
                const edgeKey = normS < normT ? normS + '::' + normT : normT + '::' + normS;
                if (drawnEdges.has(edgeKey)) continue;
                drawnEdges.add(edgeKey);

                const p1 = PATH_COORD_MAP.get(normS);
                const p2 = PATH_COORD_MAP.get(normT);
                if (p1 && p2) {
                    appendQuadraticArc(x, y, p1, p2, 8);
                }
            }
            const hasFocus = !!(hoveredNotePath || selectedNotePath);
            return {
                name: '__wikilinks_network__',
                type: 'scatter',
                mode: 'lines',
                x: x,
                y: y,
                line: {
                    color: getWikilinksLineColor(curTheme, hasFocus),
                    width: 0.75
                },
                hoverinfo: 'none',
                showlegend: false
            };
        }

        function toggleWikilinks(forceState) {
            const plotEl = document.getElementById('map-plot');
            if (!plotEl || !plotEl.data) return;
            isWikilinksVisible = (typeof forceState === 'boolean') ? forceState : !isWikilinksVisible;

            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];

            const btn = document.getElementById('wikilinks-toggle-btn');
            if (btn) {
                btn.setAttribute('aria-pressed', isWikilinksVisible ? 'true' : 'false');
            }

            const existingIdx = plotEl.data.findIndex(function(t) { return t.name === '__wikilinks_network__'; });
            if (isWikilinksVisible) {
                const activePathSet = getVisiblePathSet(plotEl);
                const trace = buildWikilinksTrace(activePathSet);
                if (existingIdx !== -1) {
                    isUpdatingWikilinks = true;
                    try {
                        const maybePromise = Plotly.restyle(plotEl, { x: [trace.x], y: [trace.y], 'line.color': [trace.line.color] }, [existingIdx]);
                        if (maybePromise && typeof maybePromise.then === 'function') {
                            maybePromise.then(
                                function() { isUpdatingWikilinks = false; },
                                function() { isUpdatingWikilinks = false; }
                            );
                        } else {
                            isUpdatingWikilinks = false;
                        }
                    } catch (e) {
                        isUpdatingWikilinks = false;
                    }
                } else {
                    Plotly.addTraces(plotEl, trace);
                }
            } else {
                if (existingIdx !== -1) {
                    Plotly.deleteTraces(plotEl, existingIdx);
                }
            }
            if (window.__km3d && window.__km3d.isActive()) {
                window.__km3d.onWikilinksToggle(isWikilinksVisible);
            }
        }

        let peakBadgeNodes = [];
        let peakVisibleFlags = PEAKS_DATA.map(function() { return true; });
        let peakSizeCache = [];
        let peakFocusRaf = null;
        let peakPositionRaf = null;

        function escapeBadgeHtml(str) {
            return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }

        function findSearchMatchPercent(normPath) {
            if (!window.__kmHost || typeof window.__kmHost.getSearchResults !== 'function') return null;
            const results = window.__kmHost.getSearchResults();
            if (!Array.isArray(results) || results.length === 0) return null;
            for (let i = 0; i < results.length; i++) {
                if (normalizePath(results[i].path) === normPath) {
                    return typeof results[i].similarityPercent === 'number' ? results[i].similarityPercent : null;
                }
            }
            return null;
        }

        function positionNodeHoverCard(sx, sy) {
            const ring = document.getElementById('km-node-hover-ring');
            const tip = document.getElementById('km-node-hover-tooltip');
            if (ring) {
                ring.style.transform = 'translate3d(' + sx.toFixed(1) + 'px, ' + sy.toFixed(1) + 'px, 0)';
                ring.classList.add('is-visible');
            }
            const stage = document.getElementById('main-stage');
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
                tip.style.transform = 'translate3d(' + Math.round(left) + 'px, ' + Math.round(top) + 'px, 0)';
                tip.classList.add('is-visible');
            }
        }

        function showNodeHoverCard(pt, sx, sy, theme, matchPct) {
            if (!pt) return;
            const curTheme = theme || (THEMES_DATA[INITIAL_STYLE] || THEMES_DATA['shanshui']);
            const tip = document.getElementById('km-node-hover-tooltip');
            if (tip) {
                const normPath = normalizePath(pt.path);
                const folderName = pt.folder || '/';
                const fIdx = UNIQUE_FOLDERS.indexOf(folderName);
                const palette = curTheme.scatter_palette || ['#4A90E2'];
                const dotColor = palette[(fIdx >= 0 ? fIdx : 0) % palette.length];
                const cluster = CLUSTERS_DATA.find(function(c) { return c.id === pt.clusterId; });
                const domainLabel = cluster && cluster.domain ? cluster.domain : '';
                const outSet = ADJACENCY_OUT.get(normPath) || new Set();
                const inSet = ADJACENCY_IN.get(normPath) || new Set();
                const uniqueLinks = new Set();
                outSet.forEach(function(p) { uniqueLinks.add(p); });
                inSet.forEach(function(p) { uniqueLinks.add(p); });
                const linkCount = uniqueLinks.size;
                const simPct = typeof matchPct === 'number' ? matchPct : findSearchMatchPercent(normPath);
                const metaParts = [
                    '<span class="km-node-tt-dot" style="background:' + dotColor + ';"></span>',
                    '<span>' + escapeBadgeHtml(folderName) + '</span>'
                ];
                if (domainLabel) {
                    metaParts.push('<span>·</span><span>' + escapeBadgeHtml(domainLabel) + '</span>');
                }
                if (linkCount > 0) {
                    metaParts.push('<span class="km-node-tt-links">' + linkCount + (IS_ZH ? ' 双链' : ' links') + '</span>');
                }
                if (typeof simPct === 'number') {
                    metaParts.push('<span class="km-node-tt-match">' + simPct + '%' + (IS_ZH ? ' 匹配' : ' match') + '</span>');
                }
                const hint = IS_ZH ? '点击在 Obsidian 中打开' : 'CLICK TO OPEN IN OBSIDIAN';
                tip.innerHTML =
                    '<div class="km-node-tt-title">' + escapeBadgeHtml(pt.title || pt.path) + '</div>' +
                    '<div class="km-node-tt-meta">' + metaParts.join('') + '</div>' +
                    '<div class="km-node-tt-hint">' + hint + '</div>';
            }
            positionNodeHoverCard(sx, sy);
        }

        function hideNodeHoverCard() {
            const tip = document.getElementById('km-node-hover-tooltip');
            if (tip) tip.classList.remove('is-visible');
            const ring = document.getElementById('km-node-hover-ring');
            if (ring) ring.classList.remove('is-visible');
            const plotEl = document.getElementById('map-plot');
            if (plotEl) plotEl.classList.remove('is-hovering-note');
        }

        function buildPeakBadgeInner(theme, marker, label) {
            const badgeType = theme.peak_badge_type || 'stamp';
            const safeMarker = escapeBadgeHtml(marker);
            const safeLabel = escapeBadgeHtml(label);
            if (badgeType === 'star') {
                return "<span class='km-peak-marker'>✦ " + safeMarker + "</span><span class='km-peak-label'>" + safeLabel + "</span>";
            }
            if (badgeType === 'hud_dot') {
                return "<span class='km-peak-marker'><span class='km-peak-dot'></span><span>" + safeMarker + "</span></span><span class='km-peak-label'>" + safeLabel.toUpperCase() + "</span>";
            }
            if (badgeType === 'swiss_box' || badgeType === 'crosshair') {
                return "<span class='km-peak-marker'>" + safeMarker + "</span><span class='km-peak-label'>" + safeLabel.toUpperCase() + "</span>";
            }
            return "<span class='km-peak-marker'>" + safeMarker + "</span><span class='km-peak-label'>" + safeLabel + "</span>";
        }

        function smoothZoomToPeak(clusterIdx) {
            const plotEl = document.getElementById('map-plot');
            const cluster = CLUSTERS_DATA[clusterIdx];
            if (!plotEl || !cluster || !plotEl._fullLayout) return;
            if (peakFocusRaf) {
                cancelAnimationFrame(peakFocusRaf);
                peakFocusRaf = null;
            }
            const curX = plotEl._fullLayout.xaxis.range.slice();
            const curY = plotEl._fullLayout.yaxis.range.slice();
            const notes = ALL_POINTS.filter(function(p) { return p.clusterId === cluster.id; });
            let span = 0.34;
            if (notes.length >= 4) {
                let maxDist = 0;
                for (let i = 0; i < notes.length; i++) {
                    const dx = Math.abs(notes[i].x - cluster.x);
                    const dy = Math.abs(notes[i].y - cluster.y);
                    const d = Math.max(dx, dy);
                    if (d > maxDist) maxDist = d;
                }
                span = Math.max(0.24, Math.min(0.46, maxDist * 1.45));
            }
            const targetX = [cluster.x - span, cluster.x + span];
            const targetY = [cluster.y - span * 0.78, cluster.y + span * 0.78];
            const startTs = performance.now();
            const duration = 420;
            function step(now) {
                const rawT = Math.min(1, (now - startTs) / duration);
                const ease = 1 - Math.pow(1 - rawT, 3);
                const nx0 = curX[0] + (targetX[0] - curX[0]) * ease;
                const nx1 = curX[1] + (targetX[1] - curX[1]) * ease;
                const ny0 = curY[0] + (targetY[0] - curY[0]) * ease;
                const ny1 = curY[1] + (targetY[1] - curY[1]) * ease;
                Plotly.relayout(plotEl, { 'xaxis.range': [nx0, nx1], 'yaxis.range': [ny0, ny1] });
                if (rawT < 1) {
                    peakFocusRaf = requestAnimationFrame(step);
                } else {
                    peakFocusRaf = null;
                }
            }
            peakFocusRaf = requestAnimationFrame(step);
        }

        function ensurePeakBadges(theme) {
            const layer = document.getElementById('peak-badges-layer');
            if (!layer) return;
            const markers = theme.peak_markers || ['I', 'II', 'III', 'IV', 'V'];
            const badgeType = theme.peak_badge_type || 'stamp';
            if (peakBadgeNodes.length !== PEAKS_DATA.length) {
                layer.innerHTML = '';
                peakBadgeNodes = [];
                for (let i = 0; i < PEAKS_DATA.length; i++) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'km-peak-badge';
                    btn.setAttribute('data-peak-idx', String(i));
                    btn.addEventListener('click', (function(idx) {
                        return function(e) {
                            e.stopPropagation();
                            if (typeof window.__kmFocusPeak === 'function') {
                                window.__kmFocusPeak(idx);
                            } else {
                                smoothZoomToPeak(idx);
                            }
                        };
                    })(i));
                    layer.appendChild(btn);
                    peakBadgeNodes.push(btn);
                }
            }
            for (let i = 0; i < peakBadgeNodes.length; i++) {
                const node = peakBadgeNodes[i];
                const marker = markers[i % markers.length];
                const label = THEMES_LABELS[i] || ('PEAK ' + (i + 1));
                node.setAttribute('data-badge-type', badgeType);
                node.style.fontFamily = theme.font_family_web;
                node.innerHTML = buildPeakBadgeInner(theme, marker, label);
                node.classList.toggle('is-hidden', !peakVisibleFlags[i]);
            }
            peakSizeCache = peakBadgeNodes.map(function(node) {
                const rect = node.getBoundingClientRect();
                return { w: Math.max(64, rect.width || 96), h: Math.max(24, rect.height || 28) };
            });
            schedulePeakPositionUpdate();
        }

        function get2DPeakAnchors(plotEl) {
            if (!plotEl || !plotEl._fullLayout || !plotEl._fullLayout.xaxis || !plotEl._fullLayout.yaxis) return [];
            const xa = plotEl._fullLayout.xaxis;
            const ya = plotEl._fullLayout.yaxis;
            const anchors = [];
            for (let i = 0; i < PEAKS_DATA.length; i++) {
                const p = PEAKS_DATA[i];
                anchors.push({
                    idx: i,
                    ax: xa._offset + xa.d2p(p.x),
                    ay: ya._offset + ya.d2p(p.y),
                    visible: !!peakVisibleFlags[i]
                });
            }
            return anchors;
        }

        function layoutPeakBadgesFromAnchors(anchors) {
            const layer = document.getElementById('peak-badges-layer');
            const leaders = document.getElementById('peak-leaders-layer');
            if (!layer || !leaders || peakBadgeNodes.length === 0) return;
            const vw = layer.clientWidth || window.innerWidth;
            const vh = layer.clientHeight || window.innerHeight;
            const marginX = 16;
            const marginTop = vw <= 1020 ? 114 : 64;
            const marginBottom = 74;
            const padX = 14;
            const padY = 12;

            const items = [];
            for (let i = 0; i < anchors.length; i++) {
                const a = anchors[i];
                const node = peakBadgeNodes[a.idx];
                if (!node) continue;
                const inside = a.visible && a.ax >= -40 && a.ax <= vw + 40 && a.ay >= -40 && a.ay <= vh + 40;
                if (!inside) {
                    node.classList.add('is-offscreen');
                    continue;
                }
                node.classList.remove('is-offscreen');
                const sz = peakSizeCache[a.idx] || { w: 100, h: 28 };
                const baseOffsetY = -Math.max(20, sz.h * 0.85);
                const cx = Math.max(marginX + sz.w / 2, Math.min(vw - marginX - sz.w / 2, a.ax));
                const cy = Math.max(marginTop + sz.h / 2, Math.min(vh - marginBottom - sz.h / 2, a.ay + baseOffsetY));
                items.push({
                    idx: a.idx,
                    node: node,
                    ax: a.ax,
                    ay: a.ay,
                    baseX: cx,
                    baseY: cy,
                    cx: cx,
                    cy: cy,
                    w: sz.w,
                    h: sz.h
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
                                    const dirY = it.cy <= rb.cy ? -1 : 1;
                                    it.cy += dirY * overlapY;
                                } else {
                                    const dirX = it.cx <= rb.cx ? -1 : 1;
                                    it.cx += dirX * overlapX;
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

            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
            const leaderColor = curTheme.is_dark ? 'rgba(226, 241, 255, 0.42)' : 'rgba(28, 35, 33, 0.34)';
            const dotColor = curTheme.accent_color || leaderColor;
            const leaderParts = [];

            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const tx = Math.round(it.cx - it.w / 2);
                const ty = Math.round(it.cy - it.h / 2);
                it.node.style.transform = 'translate3d(' + tx + 'px, ' + ty + 'px, 0)';
                it.node.style.opacity = '1';
                it.node.style.pointerEvents = 'auto';

                const dist = Math.hypot(it.cx - it.ax, it.cy - it.ay);
                if (dist > 34) {
                    const attachX = Math.max(tx + 8, Math.min(tx + it.w - 8, it.ax));
                    const attachY = it.cy < it.ay ? ty + it.h : ty;
                    leaderParts.push(
                        '<line x1="' + it.ax.toFixed(1) + '" y1="' + it.ay.toFixed(1) + '" x2="' + attachX.toFixed(1) + '" y2="' + attachY.toFixed(1) + '" stroke="' + leaderColor + '" stroke-width="1" stroke-dasharray="2.5 3" />' +
                        '<circle cx="' + it.ax.toFixed(1) + '" cy="' + it.ay.toFixed(1) + '" r="2.6" fill="' + dotColor + '" opacity="0.82" />'
                    );
                }
            }
            leaders.innerHTML = leaderParts.join('');
        }

        function updatePeakPositionsNow() {
            peakPositionRaf = null;
            updateSearchRankPositionsNow();
            if (typeof window.__kmProjectPeakAnchors === 'function') {
                const customAnchors = window.__kmProjectPeakAnchors(peakVisibleFlags);
                if (customAnchors) {
                    layoutPeakBadgesFromAnchors(customAnchors);
                    return;
                }
            }
            const plotEl = document.getElementById('map-plot');
            layoutPeakBadgesFromAnchors(get2DPeakAnchors(plotEl));
        }

        function schedulePeakPositionUpdate() {
            if (peakPositionRaf !== null) return;
            peakPositionRaf = requestAnimationFrame(updatePeakPositionsNow);
        }

        function updatePeakBadgesVisibility(activePoints) {
            if (!activePoints) {
                peakVisibleFlags = PEAKS_DATA.map(function() { return true; });
            } else {
                const counts = new Map();
                for (let i = 0; i < activePoints.length; i++) {
                    const cid = activePoints[i].clusterId;
                    counts.set(cid, (counts.get(cid) || 0) + 1);
                }
                peakVisibleFlags = CLUSTERS_DATA.map(function(c) {
                    return (counts.get(c.id) || 0) >= 2;
                });
            }
            for (let i = 0; i < peakBadgeNodes.length; i++) {
                peakBadgeNodes[i].classList.toggle('is-hidden', !peakVisibleFlags[i]);
            }
            schedulePeakPositionUpdate();
        }

        window.__kmRenderPeakBadges = ensurePeakBadges;
        window.__kmUpdatePeakVisibility = updatePeakBadgesVisibility;
        window.__kmSchedulePeakUpdate = schedulePeakPositionUpdate;

        let searchRankResults = [];
        let searchRankNodes = [];
        let searchRankSelectedIndex = 0;
        let searchRankBoxesCache = [];

        function getFilteredSearchEntries() {
            if (!Array.isArray(searchRankResults) || searchRankResults.length === 0) return [];
            const plotEl = document.getElementById('map-plot');
            const visiblePathSet = getVisiblePathSet(plotEl);
            const entries = [];
            for (let i = 0; i < searchRankResults.length; i++) {
                const r = searchRankResults[i];
                if (!r || !r.path) continue;
                const normPath = normalizePath(r.path);
                if (visiblePathSet && !visiblePathSet.has(normPath)) continue;
                entries.push({ result: r, index: i, normPath: normPath });
            }
            return entries;
        }

        function projectSearchRankPoint(x, y) {
            if (window.__km3d && window.__km3d.isActive()) {
                if (typeof window.__km3d.projectDataPoint !== 'function') return null;
                return window.__km3d.projectDataPoint(x, y);
            }
            const plotEl = document.getElementById('map-plot');
            if (!plotEl || !plotEl._fullLayout || !plotEl._fullLayout.xaxis || !plotEl._fullLayout.yaxis) {
                return null;
            }
            const xa = plotEl._fullLayout.xaxis;
            const ya = plotEl._fullLayout.yaxis;
            const sx = xa._offset + xa.d2p(x);
            const sy = ya._offset + ya.d2p(y);
            if (isNaN(sx) || isNaN(sy)) return null;
            const layer = document.getElementById('search-rank-layer');
            const vw = (layer && layer.clientWidth) ? layer.clientWidth : window.innerWidth;
            const vh = (layer && layer.clientHeight) ? layer.clientHeight : window.innerHeight;
            const inside = sx >= -24 && sx <= vw + 24 && sy >= -24 && sy <= vh + 24;
            return { sx: sx, sy: sy, inside: inside };
        }

        function updateSearchSpotlight2D(plotEl) {
            if (!plotEl || !plotEl.data) return;
            const existingIdx = plotEl.data.findIndex(function(t) { return t.name === '__search_spotlight__'; });
            if (existingIdx === -1) return;
            const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
            const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
            const accentColor = curTheme.accent_color || '#D9534F';
            const entries = getFilteredSearchEntries();
            Plotly.restyle(plotEl, {
                x: [entries.map(function(e) { return e.result.x; })],
                y: [entries.map(function(e) { return e.result.y; })],
                customdata: [entries.map(function(e) {
                    return 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(e.result.path);
                })],
                'marker.size': [entries.map(function(e) {
                    return e.index === searchRankSelectedIndex ? 28 : Math.max(16, Math.round((e.result.similarityPercent || 50) * 0.28));
                })],
                'marker.color': [accentColor],
                'marker.opacity': [entries.map(function(e) {
                    return e.index === searchRankSelectedIndex ? 0.56 : 0.42;
                })],
                'marker.line.width': [entries.map(function(e) {
                    return e.index === searchRankSelectedIndex ? 2 : 1.5;
                })],
                'marker.line.color': ['#FFFFFF']
            }, [existingIdx]);
        }

        function updateSearchRankPositionsNow() {
            const layer = document.getElementById('search-rank-layer');
            searchRankBoxesCache = [];
            if (!layer || searchRankNodes.length === 0) return;
            const plotEl = document.getElementById('map-plot');
            const visiblePathSet = getVisiblePathSet(plotEl);
            for (let i = 0; i < searchRankNodes.length; i++) {
                const node = searchRankNodes[i];
                const r = searchRankResults[i];
                if (!r) {
                    node.classList.add('is-offscreen');
                    continue;
                }
                const normPath = normalizePath(r.path);
                if (visiblePathSet && !visiblePathSet.has(normPath)) {
                    node.classList.add('is-offscreen');
                    continue;
                }
                const proj = projectSearchRankPoint(r.x, r.y);
                if (!proj || !proj.inside) {
                    node.classList.add('is-offscreen');
                    continue;
                }
                node.classList.remove('is-offscreen');
                const offsetY = i === searchRankSelectedIndex ? 15 : 13;
                node.style.transform = 'translate3d(' + proj.sx.toFixed(1) + 'px, ' + (proj.sy + offsetY).toFixed(1) + 'px, 0) translate(-50%, 0)';
                const labelLen = String(node.textContent || '#1').length;
                searchRankBoxesCache.push({
                    cx: proj.sx,
                    cy: proj.sy + offsetY + 9.5,
                    w: Math.max(26, labelLen * 7 + 12),
                    h: 20
                });
            }
        }

        function setSelectedSearchRankIndex(idx) {
            searchRankSelectedIndex = typeof idx === 'number' ? idx : 0;
            for (let i = 0; i < searchRankNodes.length; i++) {
                searchRankNodes[i].classList.toggle('is-selected', i === searchRankSelectedIndex);
            }
            const plotEl = document.getElementById('map-plot');
            updateSearchSpotlight2D(plotEl);
            schedulePeakPositionUpdate();
        }

        function clearSearchRankBadges() {
            searchRankResults = [];
            searchRankNodes = [];
            searchRankSelectedIndex = 0;
            searchRankBoxesCache = [];
            const layer = document.getElementById('search-rank-layer');
            if (layer) layer.innerHTML = '';
            schedulePeakPositionUpdate();
        }

        function rebuildSearchRankBadges(results, selectedIdx) {
            const layer = document.getElementById('search-rank-layer');
            if (!layer) return;
            layer.innerHTML = '';
            searchRankNodes = [];
            searchRankResults = Array.isArray(results) ? results.slice() : [];
            searchRankSelectedIndex = typeof selectedIdx === 'number' ? selectedIdx : 0;
            for (let i = 0; i < searchRankResults.length; i++) {
                const r = searchRankResults[i];
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'km-search-rank-badge' + (i === searchRankSelectedIndex ? ' is-selected' : '');
                btn.setAttribute('data-rank-idx', String(i));
                btn.setAttribute('aria-label', '#' + (i + 1) + ' ' + (r.title || r.path));
                btn.textContent = '#' + (i + 1);
                (function(idx, entry) {
                    const normPath = normalizePath(entry.path);
                    btn.addEventListener('mouseenter', function() {
                        const pt = PATH_COORD_MAP.get(normPath);
                        if (!pt) return;
                        const proj = projectSearchRankPoint(entry.x, entry.y);
                        if (!proj || !proj.inside) return;
                        const curKey = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
                        const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
                        showNodeHoverCard(pt, proj.sx, proj.sy, curTheme, entry.similarityPercent);
                        if (window.__km3d && window.__km3d.isActive()) {
                            if (typeof window.__km3d.renderHoverArcsForNote === 'function') {
                                window.__km3d.renderHoverArcsForNote(normPath);
                            }
                        } else {
                            hoveredNotePath = normPath;
                            updateFocusLinks(document.getElementById('map-plot'));
                        }
                    });
                    btn.addEventListener('mouseleave', function() {
                        hideNodeHoverCard();
                        if (window.__km3d && window.__km3d.isActive()) {
                            if (typeof window.__km3d.clearHoverArcs === 'function') {
                                window.__km3d.clearHoverArcs();
                            }
                        } else if (hoveredNotePath === normPath) {
                            hoveredNotePath = null;
                            updateFocusLinks(document.getElementById('map-plot'));
                        }
                    });
                    btn.addEventListener('click', function(e) {
                        e.stopPropagation();
                        setSelectedSearchRankIndex(idx);
                        if (window.__kmHost && typeof window.__kmHost.syncSearchListSelection === 'function') {
                            window.__kmHost.syncSearchListSelection(idx);
                        }
                        if (window.__kmHost && typeof window.__kmHost.locateNote === 'function') {
                            window.__kmHost.locateNote(entry.path);
                        }
                    });
                    btn.addEventListener('dblclick', function(e) {
                        e.stopPropagation();
                        const url = 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(entry.path);
                        if (window.__kmHost && typeof window.__kmHost.openNoteUrl === 'function') {
                            window.__kmHost.openNoteUrl(url);
                        }
                    });
                })(i, r);
                layer.appendChild(btn);
                searchRankNodes.push(btn);
            }
            updatePeakPositionsNow();
        }

        function buildRuntimeSwatchGradient(theme) {
            const bg = theme.swatch_bg || theme.bg_color || '#ECE7DE';
            const mid = theme.swatch_mid || theme.secondary_color || bg;
            const acc = theme.swatch_accent || theme.accent_color || mid;
            return 'linear-gradient(135deg, ' + bg + ' 0%, ' + bg + ' 38%, ' + mid + ' 38%, ' + mid + ' 72%, ' + acc + ' 72%, ' + acc + ' 100%)';
        }

        function getStyleDropdownOptions() {
            const menuEl = document.getElementById('style-dropdown-menu');
            if (!menuEl) return [];
            return Array.prototype.slice.call(menuEl.querySelectorAll('.style-dropdown-option'));
        }

        function isStyleDropdownOpen() {
            const dropdownEl = document.getElementById('style-dropdown');
            return !!(dropdownEl && dropdownEl.classList.contains('is-open'));
        }

        function syncStyleDropdownUi(styleKey) {
            const resolvedKey = THEMES_DATA[styleKey] ? styleKey : 'shanshui';
            const theme = THEMES_DATA[resolvedKey] || THEMES_DATA['shanshui'];
            const selectEl = document.getElementById('style-select');
            if (selectEl && selectEl.value !== resolvedKey) {
                selectEl.value = resolvedKey;
            }
            const swatchEl = document.getElementById('style-dropdown-swatch');
            if (swatchEl && theme) {
                swatchEl.style.background = buildRuntimeSwatchGradient(theme);
            }
            const labelEl = document.getElementById('style-dropdown-label');
            if (labelEl && theme) {
                labelEl.textContent = theme.display_name || theme.name || resolvedKey;
            }
            const options = getStyleDropdownOptions();
            for (let i = 0; i < options.length; i++) {
                const opt = options[i];
                const isSelected = opt.getAttribute('data-style-key') === resolvedKey;
                opt.classList.toggle('is-selected', isSelected);
                opt.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            }
        }

        function focusStyleDropdownOption(index) {
            const options = getStyleDropdownOptions();
            if (options.length === 0) return;
            const targetIdx = ((index % options.length) + options.length) % options.length;
            const opt = options[targetIdx];
            if (opt && typeof opt.focus === 'function') {
                opt.focus({ preventScroll: false });
            }
        }

        function openStyleDropdown(focusTarget) {
            const dropdownEl = document.getElementById('style-dropdown');
            const triggerEl = document.getElementById('style-dropdown-trigger');
            if (!dropdownEl || !triggerEl) return;
            dropdownEl.classList.add('is-open');
            triggerEl.setAttribute('aria-expanded', 'true');
            const options = getStyleDropdownOptions();
            if (options.length === 0 || focusTarget === null) return;
            if (focusTarget === 'first') {
                focusStyleDropdownOption(0);
            } else if (focusTarget === 'last') {
                focusStyleDropdownOption(options.length - 1);
            } else {
                let selectedIdx = options.findIndex(function(opt) {
                    return opt.classList.contains('is-selected');
                });
                if (selectedIdx < 0) selectedIdx = 0;
                focusStyleDropdownOption(selectedIdx);
            }
        }

        function closeStyleDropdown(restoreFocus) {
            const dropdownEl = document.getElementById('style-dropdown');
            const triggerEl = document.getElementById('style-dropdown-trigger');
            if (!dropdownEl || !triggerEl) return;
            if (!dropdownEl.classList.contains('is-open')) return;
            dropdownEl.classList.remove('is-open');
            triggerEl.setAttribute('aria-expanded', 'false');
            if (restoreFocus && typeof triggerEl.focus === 'function') {
                triggerEl.focus({ preventScroll: true });
            }
        }

        function applyTheme(styleKey) {
            hideNodeHoverCard();
            const resolvedKey = THEMES_DATA[styleKey] ? styleKey : 'shanshui';
            const theme = THEMES_DATA[resolvedKey] || THEMES_DATA['shanshui'];
            const isDark = !!theme.is_dark;

            syncThemeCssVars(theme);
            syncStyleDropdownUi(resolvedKey);

            const brand = document.getElementById('brand');
            const brandSub = document.getElementById('brand-sub');
            if (brand) {
                brand.textContent = theme.brand_title_format.replace('{vault_name}', VAULT_NAME.toUpperCase());
                brand.style.fontFamily = theme.font_family_web;
            }
            if (brandSub) {
                brandSub.textContent = theme.brand_subtitle || '';
            }

            const customStyleEl = document.getElementById('theme-custom-style');
            if (customStyleEl) {
                customStyleEl.innerHTML = theme.html_custom_css || '';
            }

            const plotEl = document.getElementById('map-plot');
            if (!plotEl || !plotEl.data) return;

            const hoverBg = isDark ? 'rgba(12, 17, 27, 0.96)' : 'rgba(255, 255, 255, 0.96)';
            const hoverText = isDark ? '#F8FAFC' : theme.ink_color;
            const hoverBorder = isDark ? theme.accent_color : (theme.secondary_color || theme.ink_color);

            plotEl.layout.paper_bgcolor = theme.bg_color;
            plotEl.layout.plot_bgcolor = 'rgba(0,0,0,0)';
            plotEl.layout.images = buildHillshadeImageLayout(currentDensityGrid, theme);
            if (plotEl.layout.hoverlabel) {
                plotEl.layout.hoverlabel.bgcolor = hoverBg;
                plotEl.layout.hoverlabel.bordercolor = hoverBorder;
                if (plotEl.layout.hoverlabel.font) {
                    plotEl.layout.hoverlabel.font.color = hoverText;
                    plotEl.layout.hoverlabel.font.family = theme.font_family_web;
                }
            }

            updateContourTracesStyle(plotEl, theme);

            const edgeColor = theme.scatter_edge_color || 'none';
            const markerLine = (edgeColor === 'none') ? { width: 0 } : { width: 0.6, color: edgeColor };
            const folderIndices = getFolderTraceIndices(plotEl);

            for (let i = 0; i < folderIndices.length; i++) {
                const traceIdx = folderIndices[i];
                const fIdx = UNIQUE_FOLDERS.indexOf(plotEl.data[traceIdx].name);
                if (plotEl.data[traceIdx] && plotEl.data[traceIdx].marker) {
                    const color = theme.scatter_palette[(fIdx >= 0 ? fIdx : i) % theme.scatter_palette.length];
                    plotEl.data[traceIdx].marker.color = color;
                    plotEl.data[traceIdx].marker.line = markerLine;
                }
            }

            if (typeof window.__kmRenderPeakBadges === 'function') {
                window.__kmRenderPeakBadges(theme);
            }
            renderFolderFilterBar(theme);

            const spotlightIdx = plotEl.data.findIndex(function(t) { return t.name === '__search_spotlight__'; });
            if (spotlightIdx !== -1 && plotEl.data[spotlightIdx].marker) {
                plotEl.data[spotlightIdx].marker.color = theme.accent_color;
            }
            // Update radar probe trace color if active
            const radarIdx = plotEl.data.findIndex(function(t) { return t.name === '__radar_probe__'; });
            if (radarIdx !== -1 && plotEl.data[radarIdx].marker) {
                plotEl.data[radarIdx].marker.color = [theme.accent_color, theme.accent_color];
            }
            const wikilinksIdx = plotEl.data.findIndex(function(t) { return t.name === '__wikilinks_network__'; });
            if (wikilinksIdx !== -1 && plotEl.data[wikilinksIdx].line) {
                plotEl.data[wikilinksIdx].line.color = getWikilinksLineColor(theme, !!selectedNotePath);
            }
            const hubIdxTheme = plotEl.data.findIndex(function(t) { return t.name === '__hub_halos__'; });
            if (hubIdxTheme !== -1 && plotEl.data[hubIdxTheme].marker) {
                plotEl.data[hubIdxTheme].marker.opacity = isDark ? 0.52 : 0.42;
                plotEl.data[hubIdxTheme].marker.line = {
                    width: 1.25,
                    color: isDark ? 'rgba(255, 255, 255, 0.42)' : theme.accent_color
                };
            }

            const resultBadges = document.querySelectorAll('.search-item-badge');
            resultBadges.forEach(function(b) {
                b.style.background = '';
                b.style.color = '';
                b.style.borderColor = '';
            });

            Plotly.react(plotEl, plotEl.data, plotEl.layout);
            updateFocusLinks(plotEl);
            updateSearchRankPositionsNow();
            if (window.__km3d && window.__km3d.isActive()) {
                window.__km3d.onThemeChange(theme);
            }

            try {
                localStorage.setItem('obsidian_map_style', styleKey);
                window.parent.postMessage({ type: 'km_theme_change', theme: styleKey }, '*');
            } catch(e) {}
        }

        window.addEventListener('load', function() {
            const plotEl = document.getElementById('map-plot');
            const initialData = ${initialDataJson};
            const initialLayout = ${initialLayoutJson};
            const bootTheme = THEMES_DATA[INITIAL_STYLE] || THEMES_DATA['shanshui'];
            initialLayout.images = buildHillshadeImageLayout(INITIAL_DENSITY_GRID, bootTheme);

            Plotly.newPlot(plotEl, initialData, initialLayout, {
                displayModeBar: false,
                responsive: true
            }).then(function() {
                const initTheme = THEMES_DATA[INITIAL_STYLE] || THEMES_DATA['shanshui'];
                renderFolderFilterBar(initTheme);
                ensurePeakBadges(initTheme);
                plotEl.on('plotly_relayout', function() {
                    hideNodeHoverCard();
                    schedulePeakPositionUpdate();
                    if (selectedNotePath && !(window.__km3d && window.__km3d.isActive())) {
                        updateFocusLinks(plotEl);
                    }
                });
                plotEl.on('plotly_relayouting', function() {
                    hideNodeHoverCard();
                    schedulePeakPositionUpdate();
                    if (selectedNotePath && !(window.__km3d && window.__km3d.isActive())) {
                        updateFocusLinks(plotEl);
                    }
                });
                plotEl.on('plotly_afterplot', schedulePeakPositionUpdate);
                if (typeof ResizeObserver !== 'undefined') {
                    const ro = new ResizeObserver(function() {
                        schedulePeakPositionUpdate();
                    });
                    ro.observe(plotEl);
                }
                window.addEventListener('resize', function() {
                    schedulePeakPositionUpdate();
                    if (selectedNotePath && !(window.__km3d && window.__km3d.isActive())) {
                        updateFocusLinks(plotEl);
                    }
                });
                plotEl.on('plotly_hover', function(data) {
                    if (window.__km3d && window.__km3d.isActive()) return;
                    if (data && data.points && data.points[0] && data.points[0].customdata) {
                        const ptInfo = data.points[0];
                        const raw = String(ptInfo.customdata);
                        const m = raw.match(/file=([^&]+)/);
                        if (m) {
                            const nextPath = decodeURIComponent(m[1]);
                            const normPath = normalizePath(nextPath);
                            const pt = PATH_COORD_MAP.get(normPath);
                            if (pt) {
                                const xa = ptInfo.xaxis || (plotEl._fullLayout && plotEl._fullLayout.xaxis);
                                const ya = ptInfo.yaxis || (plotEl._fullLayout && plotEl._fullLayout.yaxis);
                                const sx = xa && typeof xa.d2p === 'function' ? xa._offset + xa.d2p(pt.x) : 0;
                                const sy = ya && typeof ya.d2p === 'function' ? ya._offset + ya.d2p(pt.y) : 0;
                                const curKey = (selectEl ? selectEl.value : null) || INITIAL_STYLE;
                                const curTheme = THEMES_DATA[curKey] || THEMES_DATA['shanshui'];
                                plotEl.classList.add('is-hovering-note');
                                showNodeHoverCard(pt, sx, sy, curTheme);
                            }
                            if (hoveredNotePath !== nextPath) {
                                hoveredNotePath = nextPath;
                                updateFocusLinks(plotEl);
                            }
                        }
                    }
                });
                plotEl.on('plotly_unhover', function() {
                    hideNodeHoverCard();
                    if (hoveredNotePath !== null) {
                        hoveredNotePath = null;
                        updateFocusLinks(plotEl);
                    }
                });
                plotEl.addEventListener('pointerleave', function() {
                    hideNodeHoverCard();
                    if (hoveredNotePath !== null) {
                        hoveredNotePath = null;
                        updateFocusLinks(plotEl);
                    }
                });
                plotEl.on('plotly_click', function(data) {
                    if (data && data.points && data.points[0] && data.points[0].customdata) {
                        const url = data.points[0].customdata;
                        if (window.__kmHost && typeof window.__kmHost.openNoteUrl === 'function') {
                            window.__kmHost.openNoteUrl(url);
                        } else {
                            try {
                                if (window.parent && window.parent !== window) {
                                    window.parent.postMessage({ type: 'km_open_note', url: url }, '*');
                                } else {
                                    window.location.href = url;
                                }
                            } catch(e) {
                                window.location.href = url;
                            }
                        }
                    }
                });

                const selectEl = document.getElementById('style-select');
                const styleDropdownEl = document.getElementById('style-dropdown');
                const styleTriggerEl = document.getElementById('style-dropdown-trigger');
                const styleMenuEl = document.getElementById('style-dropdown-menu');

                if (selectEl) {
                    selectEl.addEventListener('change', function(e) {
                        applyTheme(e.target.value);
                    });
                }

                function selectStyleFromDropdown(nextKey) {
                    if (!nextKey || !THEMES_DATA[nextKey]) return;
                    if (selectEl) selectEl.value = nextKey;
                    applyTheme(nextKey);
                    closeStyleDropdown(true);
                }

                if (styleTriggerEl && styleDropdownEl) {
                    styleTriggerEl.addEventListener('click', function(e) {
                        e.stopPropagation();
                        if (isStyleDropdownOpen()) {
                            closeStyleDropdown(false);
                        } else {
                            openStyleDropdown(null);
                        }
                    });

                    styleTriggerEl.addEventListener('keydown', function(e) {
                        if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!isStyleDropdownOpen()) {
                                openStyleDropdown('selected');
                            } else {
                                const opts = getStyleDropdownOptions();
                                const curIdx = opts.findIndex(function(o) { return o.classList.contains('is-selected'); });
                                focusStyleDropdownOption((curIdx < 0 ? 0 : curIdx) + 1);
                            }
                        } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!isStyleDropdownOpen()) {
                                openStyleDropdown('selected');
                            } else {
                                const opts = getStyleDropdownOptions();
                                const curIdx = opts.findIndex(function(o) { return o.classList.contains('is-selected'); });
                                focusStyleDropdownOption((curIdx < 0 ? 0 : curIdx) - 1);
                            }
                        } else if (e.key === 'Home') {
                            e.preventDefault();
                            e.stopPropagation();
                            openStyleDropdown('first');
                        } else if (e.key === 'End') {
                            e.preventDefault();
                            e.stopPropagation();
                            openStyleDropdown('last');
                        } else if (e.key === 'Escape' && isStyleDropdownOpen()) {
                            e.preventDefault();
                            e.stopPropagation();
                            closeStyleDropdown(true);
                        }
                    });

                    styleDropdownEl.addEventListener('keydown', function(e) {
                        if (!isStyleDropdownOpen()) return;
                        const opts = getStyleDropdownOptions();
                        if (opts.length === 0) return;
                        const activeEl = document.activeElement;
                        const curIdx = opts.indexOf(activeEl);
                        if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            closeStyleDropdown(true);
                        } else if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            focusStyleDropdownOption(curIdx < 0 ? 0 : curIdx + 1);
                        } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            focusStyleDropdownOption(curIdx < 0 ? opts.length - 1 : curIdx - 1);
                        } else if (e.key === 'Home') {
                            e.preventDefault();
                            focusStyleDropdownOption(0);
                        } else if (e.key === 'End') {
                            e.preventDefault();
                            focusStyleDropdownOption(opts.length - 1);
                        } else if ((e.key === 'Enter' || e.key === ' ') && curIdx >= 0) {
                            e.preventDefault();
                            selectStyleFromDropdown(opts[curIdx].getAttribute('data-style-key'));
                        }
                    });

                    styleDropdownEl.addEventListener('focusout', function(e) {
                        if (!isStyleDropdownOpen()) return;
                        const nextFocus = e.relatedTarget;
                        if (nextFocus && !styleDropdownEl.contains(nextFocus)) {
                            closeStyleDropdown(false);
                        }
                    });

                    document.addEventListener('pointerdown', function(e) {
                        if (isStyleDropdownOpen() && !styleDropdownEl.contains(e.target)) {
                            closeStyleDropdown(false);
                        }
                    }, true);
                }

                if (styleMenuEl) {
                    styleMenuEl.addEventListener('click', function(e) {
                        const target = e.target;
                        const optionBtn = target && target.closest ? target.closest('.style-dropdown-option') : null;
                        if (!optionBtn) return;
                        e.stopPropagation();
                        selectStyleFromDropdown(optionBtn.getAttribute('data-style-key'));
                    });
                }

                let savedStyle = null;
                try { savedStyle = localStorage.getItem('obsidian_map_style'); } catch(e) {}
                if (savedStyle && THEMES_DATA[savedStyle] && savedStyle !== INITIAL_STYLE) {
                    if (selectEl) selectEl.value = savedStyle;
                    applyTheme(savedStyle);
                } else {
                    syncStyleDropdownUi(INITIAL_STYLE);
                }

                // Close HUD handler
                const hudEl = document.getElementById('radar-hud');
                const hudCloseBtn = document.getElementById('hud-close');
                const hudHeaderEl = hudEl ? hudEl.querySelector('.hud-header') : null;
                let isHudDragged = false;
                let hudDragState = null;

                function getHudBoundsParent() {
                    return (hudEl && hudEl.offsetParent) ? hudEl.offsetParent : document.documentElement;
                }

                function clampHudPosition(left, top) {
                    if (!hudEl) return { left: left, top: top };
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
                        top: Math.max(minTop, Math.min(maxTop, top))
                    };
                }

                function resetRadarHudPosition() {
                    isHudDragged = false;
                    hudDragState = null;
                    if (!hudEl) return;
                    hudEl.style.left = '';
                    hudEl.style.top = '';
                    hudEl.style.right = '';
                    hudEl.style.bottom = '';
                    hudEl.classList.remove('is-dragging');
                }

                if (hudEl && hudHeaderEl) {
                    function finishHudDrag(pointerId) {
                        if (!hudDragState) return;
                        if (typeof pointerId === 'number' && hudDragState.pointerId !== pointerId) return;
                        const activePointerId = hudDragState.pointerId;
                        hudDragState = null;
                        hudEl.classList.remove('is-dragging');
                        try {
                            if (hudHeaderEl.releasePointerCapture && hudHeaderEl.hasPointerCapture && hudHeaderEl.hasPointerCapture(activePointerId)) {
                                hudHeaderEl.releasePointerCapture(activePointerId);
                            }
                        } catch (err) {}
                        window.removeEventListener('pointermove', onHudPointerMove);
                        window.removeEventListener('pointerup', onHudPointerUp);
                        window.removeEventListener('pointercancel', onHudPointerUp);
                    }

                    function onHudPointerMove(e) {
                        if (!hudDragState || e.pointerId !== hudDragState.pointerId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const dx = e.clientX - hudDragState.startX;
                        const dy = e.clientY - hudDragState.startY;
                        if (!isHudDragged && dx === 0 && dy === 0) return;
                        const clamped = clampHudPosition(hudDragState.startLeft + dx, hudDragState.startTop + dy);
                        hudEl.style.left = Math.round(clamped.left) + 'px';
                        hudEl.style.top = Math.round(clamped.top) + 'px';
                        hudEl.style.right = 'auto';
                        hudEl.style.bottom = 'auto';
                        isHudDragged = true;
                    }

                    function onHudPointerUp(e) {
                        finishHudDrag(e.pointerId);
                    }

                    hudHeaderEl.addEventListener('pointerdown', function(e) {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        if (e.target && e.target.closest && e.target.closest('button')) return;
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
                            startTop: hudRect.top - parentRect.top
                        };
                        hudEl.classList.add('is-dragging');
                        try {
                            if (hudHeaderEl.setPointerCapture) {
                                hudHeaderEl.setPointerCapture(e.pointerId);
                            }
                        } catch (err) {}
                        window.addEventListener('pointermove', onHudPointerMove);
                        window.addEventListener('pointerup', onHudPointerUp);
                        window.addEventListener('pointercancel', onHudPointerUp);
                    });

                    if (hudCloseBtn) {
                        hudCloseBtn.addEventListener('pointerdown', function(e) {
                            e.stopPropagation();
                        });
                    }

                    window.addEventListener('resize', function() {
                        if (!isHudDragged || !hudEl.classList.contains('active')) return;
                        const curLeft = parseFloat(hudEl.style.left);
                        const curTop = parseFloat(hudEl.style.top);
                        if (!isNaN(curLeft) && !isNaN(curTop)) {
                            const clamped = clampHudPosition(curLeft, curTop);
                            hudEl.style.left = Math.round(clamped.left) + 'px';
                            hudEl.style.top = Math.round(clamped.top) + 'px';
                        }
                    });
                }

                if (hudCloseBtn && hudEl) {
                    hudCloseBtn.addEventListener('click', function() {
                        hudEl.classList.remove('active');
                        resetRadarHudPosition();
                        selectedNotePath = null;
                        updateFocusLinks(plotEl);
                        removeRadarTrace(plotEl);
                    });
                }

                // Reset Overview Viewport (回归全貌视图)
                function resetOverviewView() {
                    if (!plotEl) return;
                    hideNodeHoverCard();
                    selectedNotePath = null;
                    hoveredNotePath = null;
                    updateFocusLinks(plotEl);
                    removeRadarTrace(plotEl);
                    if (hudEl) hudEl.classList.remove('active');
                    resetRadarHudPosition();
                    if (window.__km3d && window.__km3d.isActive()) {
                        window.__km3d.onFocusChange(null);
                        window.__km3d.resetCamera();
                        return;
                    }
                    const bMin = GRID_BOUNDS[0];
                    const bMax = GRID_BOUNDS[1];
                    Plotly.relayout(plotEl, {
                        'xaxis.range': [bMin, bMax],
                        'yaxis.range': [bMin, bMax]
                    });
                }

                const resetBtn = document.getElementById('reset-view-btn');
                if (resetBtn) {
                    resetBtn.addEventListener('click', resetOverviewView);
                }

                const wikilinksBtn = document.getElementById('wikilinks-toggle-btn');
                if (wikilinksBtn) {
                    wikilinksBtn.addEventListener('click', function() {
                        toggleWikilinks();
                    });
                }

                // Double-click on blank stage to reset view
                plotEl.on('plotly_doubleclick', function() {
                    resetOverviewView();
                });

                // Sync wikilinks network when folder legend visibility changes (single-click or double-click)
                plotEl.on('plotly_restyle', function(eventData) {
                    if (!isWikilinksVisible || isUpdatingWikilinks) return;
                    const updates = Array.isArray(eventData) ? eventData[0] : null;
                    if (!updates || !Object.prototype.hasOwnProperty.call(updates, 'visible')) return;
                    refreshWikilinksNetwork(plotEl);
                    refreshHubHalos(plotEl);
                    updateFocusLinks(plotEl);
                });

                // Handle Locate Note and Wikilinks messages
                window.addEventListener('message', function(event) {
                    const data = event.data;
                    if (!data) return;
                    if (data.type === 'km_locate_note' && data.path) {
                        locateNoteOnMap(data.path);
                    } else if (data.type === 'km_toggle_wikilinks') {
                        toggleWikilinks();
                    }
                });

                function removeRadarTrace(plotEl) {
                    if (!plotEl || !plotEl.data) return;
                    const existingIdx = plotEl.data.findIndex(t => t.name === '__radar_probe__');
                    if (existingIdx !== -1) {
                        Plotly.deleteTraces(plotEl, existingIdx);
                    }
                }

                function removeSearchSpotlight(plotEl) {
                    if (!plotEl || !plotEl.data) return;
                    const existingIdx = plotEl.data.findIndex(t => t.name === '__search_spotlight__');
                    if (existingIdx !== -1) {
                        Plotly.deleteTraces(plotEl, existingIdx);
                    }
                }

                function locateNoteOnMap(targetPath) {
                    if (!plotEl || !ALL_POINTS || ALL_POINTS.length === 0) return;
                    const cleanTarget = targetPath.split('\\\\').join('/');
                    const pt = ALL_POINTS.find(p => p.path.split('\\\\').join('/') === cleanTarget);
                    if (!pt) {
                        console.warn('[Knowledge Topography] Note not found on map:', targetPath);
                        return;
                    }

                    if (window.__km3d && window.__km3d.isActive()) {
                        selectedNotePath = cleanTarget;
                        window.__km3d.focusNote(pt);
                    } else {
                        const span = 0.28;
                        Plotly.relayout(plotEl, {
                            'xaxis.range': [pt.x - span, pt.x + span],
                            'yaxis.range': [pt.y - span, pt.y + span]
                        });

                        removeRadarTrace(plotEl);
                        const currentStyleKey = (selectEl ? selectEl.value : null) || INITIAL_STYLE;
                        const curTheme = THEMES_DATA[currentStyleKey] || THEMES_DATA['shanshui'];
                        const accentColor = curTheme.accent_color || '#D9534F';

                        const radarTrace = {
                            name: '__radar_probe__',
                            type: 'scatter',
                            x: [pt.x, pt.x],
                            y: [pt.y, pt.y],
                            mode: 'markers',
                            showlegend: false,
                            hoverinfo: 'skip',
                            marker: {
                                size: [32, 12],
                                color: [accentColor, accentColor],
                                opacity: [0.35, 1.0],
                                line: {
                                    width: [2.5, 2],
                                    color: ['#FFFFFF', '#FFFFFF']
                                }
                            }
                        };
                        Plotly.addTraces(plotEl, radarTrace);
                        selectedNotePath = cleanTarget;
                        updateFocusLinks(plotEl);
                    }

                    // 3. Find summit domain
                    let summitDomain = '未分类区域';
                    const cluster = CLUSTERS_DATA.find(c => c.id === pt.clusterId);
                    if (cluster && cluster.domain) {
                        summitDomain = cluster.domain;
                    }

                    // 4. Calculate Top-3 Nearest Semantic Neighbors (主打)
                    const neighbors = ALL_POINTS
                        .filter(p => normalizePath(p.path) !== cleanTarget)
                        .map(p => {
                            const dx = p.x - pt.x;
                            const dy = p.y - pt.y;
                            return {
                                path: p.path,
                                title: p.title,
                                dist: Math.sqrt(dx * dx + dy * dy)
                            };
                        })
                        .sort((a, b) => a.dist - b.dist)
                        .slice(0, 3);

                    // 5. Calculate Connected Wikilinks (双向链接)
                    const outgoingSet = new Set();
                    const incomingSet = new Set();
                    for (let i = 0; i < ALL_LINKS.length; i++) {
                        const link = ALL_LINKS[i];
                        const s = normalizePath(link.s);
                        const t = normalizePath(link.t);
                        if (s === cleanTarget && t !== cleanTarget) {
                            outgoingSet.add(t);
                        }
                        if (t === cleanTarget && s !== cleanTarget) {
                            incomingSet.add(s);
                        }
                    }

                    const allConnected = new Set([...outgoingSet, ...incomingSet]);
                    const connectedList = [];
                    allConnected.forEach(function(p) {
                        const isOut = outgoingSet.has(p);
                        const isIn = incomingSet.has(p);
                        let type = 'out';
                        let label = IS_ZH ? '↗ 出链' : '↗ Out';
                        if (isOut && isIn) {
                            type = 'bi';
                            label = IS_ZH ? '⇄ 互链' : '⇄ Both';
                        } else if (isIn) {
                            type = 'in';
                            label = IS_ZH ? '↙ 反链' : '↙ In';
                        }

                        const ptObj = PATH_COORD_MAP.get(p);
                        let title = ptObj ? ptObj.title : '';
                        if (!title) {
                            const lastPart = p.split('/').pop() || p;
                            title = lastPart.endsWith('.md') ? lastPart.slice(0, -3) : lastPart;
                        }

                        connectedList.push({
                            path: p,
                            title: title,
                            type: type,
                            label: label
                        });
                    });

                    // 6. Update and Show Radar HUD
                    if (hudEl) {
                        const noteTitleEl = document.getElementById('hud-note-title');
                        const peakDomainEl = document.getElementById('hud-peak-domain');
                        const neighborsEl = document.getElementById('hud-neighbors');
                        const wikilinksEl = document.getElementById('hud-wikilinks');
                        const wikilinksCountEl = document.getElementById('hud-wikilinks-count');

                        if (noteTitleEl) noteTitleEl.textContent = pt.title || pt.path.split('/').pop();
                        if (peakDomainEl) {
                            peakDomainEl.textContent = summitDomain;
                        }

                        // A. Semantic Neighbors (主打)
                        if (neighborsEl) {
                            neighborsEl.innerHTML = '';
                            neighbors.forEach(n => {
                                const item = document.createElement('a');
                                item.className = 'hud-neighbor-item';
                                const openUrl = 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(n.path);
                                item.href = openUrl;
                                item.title = n.path;

                                const titleSpan = document.createElement('span');
                                titleSpan.className = 'hud-neighbor-title';
                                titleSpan.textContent = n.title;

                                const distSpan = document.createElement('span');
                                distSpan.className = 'hud-neighbor-dist';
                                const simPct = Math.max(10, Math.round((1 - n.dist / 0.5) * 100));
                                distSpan.textContent = '~' + simPct + '%';

                                item.appendChild(titleSpan);
                                item.appendChild(distSpan);

                                item.addEventListener('click', function(e) {
                                    e.preventDefault();
                                    try {
                                        if (window.parent && window.parent !== window) {
                                            window.parent.postMessage({ type: 'km_open_note', url: openUrl }, '*');
                                        } else {
                                            window.location.href = openUrl;
                                        }
                                    } catch(err) {
                                        window.location.href = openUrl;
                                    }
                                });

                                neighborsEl.appendChild(item);
                            });
                        }

                        // B. Wikilinks Network (双向链接)
                        if (wikilinksCountEl) {
                            wikilinksCountEl.textContent = connectedList.length + (IS_ZH ? ' 篇关联' : ' linked');
                        }

                        if (wikilinksEl) {
                            wikilinksEl.innerHTML = '';
                            if (connectedList.length === 0) {
                                const emptyEl = document.createElement('div');
                                emptyEl.className = 'hud-empty-hint';
                                emptyEl.textContent = IS_ZH ? '暂无双链引用 (孤岛笔记)' : 'No wikilinks (Island note)';
                                wikilinksEl.appendChild(emptyEl);
                            } else {
                                connectedList.forEach(function(item) {
                                    const linkEl = document.createElement('a');
                                    linkEl.className = 'hud-link-item';
                                    const openUrl = 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(item.path);
                                    linkEl.href = openUrl;
                                    linkEl.title = item.path;

                                    const titleSpan = document.createElement('span');
                                    titleSpan.className = 'hud-link-title';
                                    titleSpan.textContent = item.title;

                                    const badgeSpan = document.createElement('span');
                                    badgeSpan.className = 'hud-link-badge hud-link-' + item.type;
                                    badgeSpan.textContent = item.label;

                                    linkEl.appendChild(titleSpan);
                                    linkEl.appendChild(badgeSpan);

                                    linkEl.addEventListener('click', function(e) {
                                        e.preventDefault();
                                        try {
                                            if (window.parent && window.parent !== window) {
                                                window.parent.postMessage({ type: 'km_open_note', url: openUrl }, '*');
                                            } else {
                                                window.location.href = openUrl;
                                            }
                                        } catch(err) {
                                            window.location.href = openUrl;
                                        }
                                    });

                                    wikilinksEl.appendChild(linkEl);
                                });
                            }
                        }

                        hudEl.classList.add('active');
                        if (window.innerWidth <= 1020) {
                            setPanelExpanded(false);
                        }
                    }
                }

                // ==========================================
                // Semantic Topographic Search (语义寻山)
                // ==========================================
                let lastSearchResults = null;
                let lastSelectedResultIndex = 0;

                const searchInput = document.getElementById('search-input');
                const searchSubmitBtn = document.getElementById('search-submit-btn');
                const searchClearBtn = document.getElementById('search-clear-btn');
                const searchToggleBtn = document.getElementById('search-toggle-btn');
                const searchResultsPanel = document.getElementById('search-results-panel');
                const searchStatusBar = document.getElementById('search-status-bar');
                const searchResultsList = document.getElementById('search-results-list');

                function setPanelExpanded(expanded) {
                    if (!searchResultsPanel) return;
                    if (expanded) {
                        if (window.innerWidth <= 1020 && hudEl) {
                            hudEl.classList.remove('active');
                        }
                        searchResultsPanel.classList.add('active');
                        if (searchToggleBtn) {
                            searchToggleBtn.classList.remove('search-toggle-collapsed');
                            searchToggleBtn.title = IS_ZH ? '收起搜索结果' : 'Collapse results';
                        }
                    } else {
                        searchResultsPanel.classList.remove('active');
                        if (searchToggleBtn) {
                            searchToggleBtn.classList.add('search-toggle-collapsed');
                            searchToggleBtn.title = IS_ZH ? '展开搜索结果' : 'Expand results';
                        }
                    }
                }

                function triggerSearch() {
                    if (!searchInput) return;
                    const query = searchInput.value.trim();
                    if (!query) return;

                    if (searchStatusBar && searchResultsPanel && searchResultsList) {
                        setPanelExpanded(true);
                        searchStatusBar.style.display = 'flex';
                        searchStatusBar.innerHTML = '<span style="display:inline-block; font-size:13px; animation: spin 1s linear infinite;">🧭</span> ' + (IS_ZH ? '正在理解并寻山...' : 'Searching terrain...');
                        searchResultsList.innerHTML = '';
                    }

                    if (window.parent && window.parent !== window) {
                        window.parent.postMessage({ type: 'km_search_query', query: query }, '*');
                    }
                }

                function closeSearch() {
                    setPanelExpanded(false);
                    removeSearchSpotlight(plotEl);
                    clearSearchRankBadges();
                    lastSearchResults = null;
                    lastSelectedResultIndex = 0;
                    if (window.__km3d && window.__km3d.isActive()) {
                        window.__km3d.onSearchResults(null);
                    }
                    if (searchToggleBtn) searchToggleBtn.style.display = 'none';
                }

                if (searchInput) {
                    searchInput.addEventListener('keydown', function(e) {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            triggerSearch();
                        } else if (e.key === 'Escape') {
                            setPanelExpanded(false);
                        }
                    });

                    searchInput.addEventListener('input', function() {
                        if (searchClearBtn) {
                            searchClearBtn.style.display = searchInput.value ? 'flex' : 'none';
                        }
                    });

                    searchInput.addEventListener('focus', function() {
                        if (lastSearchResults && lastSearchResults.length > 0) {
                            setPanelExpanded(true);
                        }
                    });

                    searchInput.addEventListener('click', function() {
                        if (lastSearchResults && lastSearchResults.length > 0) {
                            setPanelExpanded(true);
                        }
                    });
                }

                if (searchSubmitBtn) {
                    searchSubmitBtn.addEventListener('click', triggerSearch);
                }

                if (searchToggleBtn) {
                    searchToggleBtn.addEventListener('click', function(e) {
                        e.stopPropagation();
                        if (!lastSearchResults || lastSearchResults.length === 0) return;
                        const isExpanded = searchResultsPanel && searchResultsPanel.classList.contains('active');
                        setPanelExpanded(!isExpanded);
                    });
                }

                if (searchClearBtn) {
                    searchClearBtn.addEventListener('click', function() {
                        if (searchInput) {
                            searchInput.value = '';
                            searchClearBtn.style.display = 'none';
                        }
                        closeSearch();
                    });
                }

                window.addEventListener('message', function(event) {
                    const data = event.data;
                    if (!data) return;

                    if (data.type === 'km_focus_search') {
                        if (searchInput) {
                            searchInput.focus();
                            searchInput.select();
                        }
                    } else if (data.type === 'km_search_results') {
                        if (!searchResultsPanel || !searchStatusBar || !searchResultsList) return;

                        if (data.error) {
                            setPanelExpanded(true);
                            searchStatusBar.style.display = 'flex';
                            searchStatusBar.textContent = data.error;
                            searchResultsList.innerHTML = '';
                            lastSearchResults = null;
                            lastSelectedResultIndex = 0;
                            removeSearchSpotlight(plotEl);
                            clearSearchRankBadges();
                            if (window.__km3d && window.__km3d.isActive()) {
                                window.__km3d.onSearchResults(null);
                            }
                            if (searchToggleBtn) searchToggleBtn.style.display = 'none';
                            return;
                        }

                        const results = data.results || [];
                        lastSearchResults = results;
                        lastSelectedResultIndex = 0;
                        if (results.length === 0) {
                            setPanelExpanded(true);
                            searchStatusBar.style.display = 'flex';
                            searchStatusBar.textContent = IS_ZH ? '地貌中未探寻到相关山峰' : 'No related summits found';
                            searchResultsList.innerHTML = '';
                            removeSearchSpotlight(plotEl);
                            clearSearchRankBadges();
                            if (window.__km3d && window.__km3d.isActive()) {
                                window.__km3d.onSearchResults(null);
                            }
                            if (searchToggleBtn) searchToggleBtn.style.display = 'none';
                            return;
                        }

                        if (searchToggleBtn) {
                            searchToggleBtn.style.display = 'flex';
                        }
                        setPanelExpanded(true);

                        searchStatusBar.style.display = 'flex';
                        searchStatusBar.innerHTML = (IS_ZH ? '探寻到 ' : 'Found ') + results.length + (IS_ZH ? ' 处相关山脉知识' : ' summits');
                        searchResultsList.innerHTML = '';

                        const currentStyleKey = (selectEl ? selectEl.value : null) || INITIAL_STYLE;
                        const curTheme = THEMES_DATA[currentStyleKey] || THEMES_DATA['shanshui'];
                        const accentColor = curTheme.accent_color || '#D9534F';

                        removeSearchSpotlight(plotEl);
                        const visiblePathSet = getVisiblePathSet(plotEl);
                        const visibleEntries = [];
                        for (let i = 0; i < results.length; i++) {
                            const r = results[i];
                            if (!r || !r.path) continue;
                            if (visiblePathSet && !visiblePathSet.has(normalizePath(r.path))) continue;
                            visibleEntries.push({ result: r, index: i });
                        }
                        const spotlightTrace = {
                            name: '__search_spotlight__',
                            type: 'scatter',
                            x: visibleEntries.map(function(e) { return e.result.x; }),
                            y: visibleEntries.map(function(e) { return e.result.y; }),
                            mode: 'markers',
                            showlegend: false,
                            hoverinfo: 'none',
                            customdata: visibleEntries.map(function(e) { return 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(e.result.path); }),
                            marker: {
                                size: visibleEntries.map(function(e) { return e.index === 0 ? 28 : Math.max(16, Math.round((e.result.similarityPercent || 50) * 0.28)); }),
                                color: accentColor,
                                opacity: visibleEntries.map(function(e) { return e.index === 0 ? 0.56 : 0.42; }),
                                line: {
                                    width: visibleEntries.map(function(e) { return e.index === 0 ? 2 : 1.5; }),
                                    color: '#FFFFFF'
                                }
                            }
                        };
                        Plotly.addTraces(plotEl, spotlightTrace);
                        rebuildSearchRankBadges(results, 0);
                        if (window.__km3d && window.__km3d.isActive()) {
                            window.__km3d.onSearchResults(results);
                        }

                        // 2. Render item list
                        results.forEach(function(item, index) {
                            const itemEl = document.createElement('div');
                            itemEl.className = 'search-result-item' + (index === 0 ? ' selected' : '');
                            itemEl.innerHTML = \`
                                <div class="search-item-top">
                                    <span class="search-item-title" title="\${item.title}">\${item.title}</span>
                                    <span class="search-item-badge">\${item.similarityPercent}% \${IS_ZH ? '匹配' : ''}</span>
                                </div>
                                <div class="search-item-bottom">
                                    <span class="search-item-domain">⛰️ \${item.clusterDomain}</span>
                                    <span class="search-item-folder">\${item.folder}</span>
                                </div>
                            \`;

                            itemEl.addEventListener('click', function() {
                                const prevSelected = searchResultsList.querySelector('.selected');
                                if (prevSelected) prevSelected.classList.remove('selected');
                                itemEl.classList.add('selected');
                                lastSelectedResultIndex = index;
                                setSelectedSearchRankIndex(index);
                                locateNoteOnMap(item.path);
                            });

                            itemEl.addEventListener('dblclick', function() {
                                const url = 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(item.path);
                                if (window.parent && window.parent !== window) {
                                    window.parent.postMessage({ type: 'km_open_note', url: url }, '*');
                                }
                            });

                            searchResultsList.appendChild(itemEl);
                        });

                        // 3. Automatically locate Top 1 match
                        locateNoteOnMap(results[0].path);
                    }
                });

                // ==========================================
                // Geological Evolution History (时光滑块)
                // ==========================================
                if (SHOW_TIME_SLIDER && ALL_POINTS && ALL_POINTS.length > 0) {
                    const timeCapsule = document.getElementById('time-slider-capsule');
                    const timeToggleBtn = document.getElementById('time-toggle-btn');
                    const timePlayBtn = document.getElementById('time-play-btn');
                    const timePlayIcon = document.getElementById('time-play-icon');
                    const timeResetBtn = document.getElementById('time-reset-btn');
                    const timeSliderInput = document.getElementById('time-range-input');
                    const currentDateEl = document.getElementById('time-current-date');
                    const countBadgeEl = document.getElementById('time-count-badge');
                    const minLabelEl = document.getElementById('time-min-label');
                    const maxLabelEl = document.getElementById('time-max-label');

                    // 1. Sort points chronologically
                    const SORTED_POINTS = ALL_POINTS.slice().sort(function(a, b) {
                        return (a.ctime || 0) - (b.ctime || 0);
                    });
                    const totalNotes = SORTED_POINTS.length;

                    // 2. Pre-index points by folder
                    const FOLDER_POINTS_MAP = {};
                    UNIQUE_FOLDERS.forEach(function(f) {
                        FOLDER_POINTS_MAP[f] = ALL_POINTS.filter(function(p) { return (p.folder || '/') === f; });
                    });

                    // 3. Grid coordinates for fast dynamic KDE (80x80)
                    const TIME_GRID_W = 80;
                    const TIME_GRID_H = 80;
                    const TIME_GRID_MIN = GRID_BOUNDS[0];
                    const TIME_GRID_MAX = GRID_BOUNDS[1];
                    const TIME_STEP = (TIME_GRID_MAX - TIME_GRID_MIN) / (TIME_GRID_W - 1);

                    const timeXRange = [];
                    for (let i = 0; i < TIME_GRID_W; i++) timeXRange.push(TIME_GRID_MIN + i * TIME_STEP);
                    const timeYRange = [];
                    for (let i = 0; i < TIME_GRID_H; i++) timeYRange.push(TIME_GRID_MIN + i * TIME_STEP);

                    function computeDynamicKDE(activePoints) {
                        const grid = Array.from({ length: TIME_GRID_H }, function() {
                            return new Float32Array(TIME_GRID_W);
                        });
                        if (!activePoints || activePoints.length === 0) return grid;

                        const bw = Math.min(0.055, Math.max(0.04, 0.16 / Math.pow(Math.max(activePoints.length, 3), 0.15)));
                        const twoSigmaSq = 2 * bw * bw;
                        const radius = Math.ceil(bw * 2.5 / TIME_STEP);

                        for (let p = 0; p < activePoints.length; p++) {
                            const pt = activePoints[p];
                            const gx = Math.round((pt.x - TIME_GRID_MIN) / TIME_STEP);
                            const gy = Math.round((pt.y - TIME_GRID_MIN) / TIME_STEP);
                            const minI = Math.max(0, gy - radius);
                            const maxI = Math.min(TIME_GRID_H - 1, gy + radius);
                            const minJ = Math.max(0, gx - radius);
                            const maxJ = Math.min(TIME_GRID_W - 1, gx + radius);

                            for (let i = minI; i <= maxI; i++) {
                                const dy = TIME_GRID_MIN + i * TIME_STEP - pt.y;
                                const dySq = dy * dy;
                                for (let j = minJ; j <= maxJ; j++) {
                                    const dx = TIME_GRID_MIN + j * TIME_STEP - pt.x;
                                    grid[i][j] += Math.exp(-(dx * dx + dySq) / twoSigmaSq);
                                }
                            }
                        }

                        // Normalize to [0, 1]
                        let maxVal = 0;
                        for (let i = 0; i < TIME_GRID_H; i++) {
                            for (let j = 0; j < TIME_GRID_W; j++) {
                                if (grid[i][j] > maxVal) maxVal = grid[i][j];
                            }
                        }
                        if (maxVal > 0) {
                            for (let i = 0; i < TIME_GRID_H; i++) {
                                for (let j = 0; j < TIME_GRID_W; j++) {
                                    grid[i][j] = grid[i][j] / maxVal;
                                }
                            }
                        }
                        return grid;
                    }

                    function formatNoteDate(ts) {
                        if (!ts || isNaN(ts) || ts <= 0) return '早期探索';
                        const d = new Date(ts);
                        const y = d.getFullYear();
                        const m = String(d.getMonth() + 1).padStart(2, '0');
                        const day = String(d.getDate()).padStart(2, '0');
                        return y + '-' + m + '-' + day;
                    }

                    // Setup slider min and max
                    if (timeSliderInput) {
                        timeSliderInput.min = '1';
                        timeSliderInput.max = String(totalNotes);
                        timeSliderInput.value = String(totalNotes);
                    }
                    if (minLabelEl && totalNotes > 0) {
                        minLabelEl.textContent = formatNoteDate(SORTED_POINTS[0].ctime);
                    }
                    if (maxLabelEl) {
                        maxLabelEl.textContent = '最新';
                    }
                    if (countBadgeEl) {
                        countBadgeEl.textContent = totalNotes + ' 篇 (100%)';
                    }

                    function applyTimeStep(stepCount) {
                        if (!plotEl || !plotEl.data) return;
                        hideNodeHoverCard();
                        const count = Math.max(1, Math.min(totalNotes, stepCount));

                        if (count >= totalNotes) {
                            if (currentDateEl) currentDateEl.textContent = '今日地貌 (当前最新)';
                            if (countBadgeEl) countBadgeEl.textContent = totalNotes + ' 篇 (100%)';

                            currentDensityGrid = INITIAL_DENSITY_GRID;
                            const curKeyFull = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
                            const curThemeFull = THEMES_DATA[curKeyFull] || THEMES_DATA['shanshui'];
                            const minorIdxFull = plotEl.data.findIndex(function(t) { return t.name === '__minor_contours__'; });
                            const majorIdxFull = plotEl.data.findIndex(function(t) { return t.name === '__major_contours__'; });
                            const cIndicesFull = [];
                            if (minorIdxFull !== -1) cIndicesFull.push(minorIdxFull);
                            if (majorIdxFull !== -1) cIndicesFull.push(majorIdxFull);
                            if (cIndicesFull.length > 0) {
                                Plotly.restyle(plotEl, {
                                    z: cIndicesFull.map(function() { return INITIAL_DENSITY_GRID; }),
                                    x: cIndicesFull.map(function() { return INITIAL_X_RANGE; }),
                                    y: cIndicesFull.map(function() { return INITIAL_Y_RANGE; })
                                }, cIndicesFull);
                            }
                            Plotly.relayout(plotEl, { images: buildHillshadeImageLayout(INITIAL_DENSITY_GRID, curThemeFull) });

                            const fIndices = [];
                            const xArr = [], yArr = [], tArr = [], cArr = [];
                            for (let i = 0; i < UNIQUE_FOLDERS.length; i++) {
                                const f = UNIQUE_FOLDERS[i];
                                const tIdx = plotEl.data.findIndex(function(tr) { return tr.name === f; });
                                if (tIdx === -1) continue;
                                const pts = FOLDER_POINTS_MAP[f] || [];
                                fIndices.push(tIdx);
                                xArr.push(pts.map(function(p) { return p.x; }));
                                yArr.push(pts.map(function(p) { return p.y; }));
                                tArr.push(pts.map(function(p) { return p.title; }));
                                cArr.push(pts.map(function(p) {
                                    return 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(p.path);
                                }));
                            }
                            Plotly.restyle(plotEl, { x: xArr, y: yArr, text: tArr, customdata: cArr }, fIndices);

                            if (typeof window.__kmUpdatePeakVisibility === 'function') {
                                window.__kmUpdatePeakVisibility(null);
                            }
                            window.__currentActivePathSet = null;
                            refreshHubHalos(plotEl);
                            refreshWikilinksNetwork(plotEl);
                            updateFocusLinks(plotEl);
                            updateSearchSpotlight2D(plotEl);
                            updateSearchRankPositionsNow();
                            if (window.__km3d && window.__km3d.isActive()) {
                                window.__km3d.onTimeUpdate(INITIAL_DENSITY_GRID, null, null);
                            }
                            return;
                        }

                        const activePoints = SORTED_POINTS.slice(0, count);
                        const latestActivePt = activePoints[activePoints.length - 1];
                        const cutoffTime = latestActivePt.ctime || 0;

                        if (currentDateEl) currentDateEl.textContent = formatNoteDate(cutoffTime);
                        if (countBadgeEl) {
                            const pct = Math.round((count / totalNotes) * 100);
                            countBadgeEl.textContent = count + ' / ' + totalNotes + ' 篇 (' + pct + '%)';
                        }

                        const dynamicGrid = computeDynamicKDE(activePoints);
                        currentDensityGrid = dynamicGrid;
                        const curKeySlice = (document.getElementById('style-select') ? document.getElementById('style-select').value : null) || INITIAL_STYLE;
                        const curThemeSlice = THEMES_DATA[curKeySlice] || THEMES_DATA['shanshui'];
                        const minorIdxSlice = plotEl.data.findIndex(function(t) { return t.name === '__minor_contours__'; });
                        const majorIdxSlice = plotEl.data.findIndex(function(t) { return t.name === '__major_contours__'; });
                        const cIndicesSlice = [];
                        if (minorIdxSlice !== -1) cIndicesSlice.push(minorIdxSlice);
                        if (majorIdxSlice !== -1) cIndicesSlice.push(majorIdxSlice);
                        if (cIndicesSlice.length > 0) {
                            Plotly.restyle(plotEl, {
                                z: cIndicesSlice.map(function() { return dynamicGrid; }),
                                x: cIndicesSlice.map(function() { return timeXRange; }),
                                y: cIndicesSlice.map(function() { return timeYRange; })
                            }, cIndicesSlice);
                        }
                        Plotly.relayout(plotEl, { images: buildHillshadeImageLayout(dynamicGrid, curThemeSlice) });

                        const activePathSet = new Set(activePoints.map(function(p) { return normalizePath(p.path); }));
                        window.__currentActivePathSet = activePathSet;
                        const fIndices = [];
                        const xArr = [], yArr = [], tArr = [], cArr = [];
                        for (let i = 0; i < UNIQUE_FOLDERS.length; i++) {
                            const f = UNIQUE_FOLDERS[i];
                            const tIdx = plotEl.data.findIndex(function(tr) { return tr.name === f; });
                            if (tIdx === -1) continue;
                            const pts = (FOLDER_POINTS_MAP[f] || []).filter(function(p) {
                                return activePathSet.has(normalizePath(p.path));
                            });
                            fIndices.push(tIdx);
                            xArr.push(pts.map(function(p) { return p.x; }));
                            yArr.push(pts.map(function(p) { return p.y; }));
                            tArr.push(pts.map(function(p) { return p.title; }));
                            cArr.push(pts.map(function(p) {
                                return 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(p.path);
                            }));
                        }
                        Plotly.restyle(plotEl, { x: xArr, y: yArr, text: tArr, customdata: cArr }, fIndices);

                        if (typeof window.__kmUpdatePeakVisibility === 'function') {
                            window.__kmUpdatePeakVisibility(activePoints);
                        }
                        refreshHubHalos(plotEl);
                        refreshWikilinksNetwork(plotEl);
                        updateFocusLinks(plotEl);
                        updateSearchSpotlight2D(plotEl);
                        updateSearchRankPositionsNow();
                        if (window.__km3d && window.__km3d.isActive()) {
                            window.__km3d.onTimeUpdate(dynamicGrid, activePathSet, activePoints);
                        }
                    }

                    // Animation & Playback State
                    let isPlaying = false;
                    let playTimer = null;
                    let rafSchedule = null;

                    function scheduleTimeStep(val) {
                        if (rafSchedule) cancelAnimationFrame(rafSchedule);
                        rafSchedule = requestAnimationFrame(function() {
                            applyTimeStep(val);
                        });
                    }

                    function startPlay() {
                        if (isPlaying) return;
                        isPlaying = true;
                        if (timePlayIcon) timePlayIcon.textContent = '⏸';
                        let curVal = parseInt(timeSliderInput.value, 10);
                        if (curVal >= totalNotes) {
                            curVal = Math.min(3, totalNotes);
                            timeSliderInput.value = String(curVal);
                            applyTimeStep(curVal);
                        }

                        const stepSize = Math.max(1, Math.floor(totalNotes / 75));
                        playTimer = setInterval(function() {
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

                    function stopPlay() {
                        isPlaying = false;
                        if (timePlayIcon) timePlayIcon.textContent = '▶';
                        if (playTimer) {
                            clearInterval(playTimer);
                            playTimer = null;
                        }
                    }

                    if (timePlayBtn) {
                        timePlayBtn.addEventListener('click', function() {
                            if (isPlaying) {
                                stopPlay();
                            } else {
                                startPlay();
                            }
                        });
                    }

                    if (timeSliderInput) {
                        timeSliderInput.addEventListener('input', function(e) {
                            stopPlay();
                            const val = parseInt(e.target.value, 10);
                            scheduleTimeStep(val);
                        });
                    }

                    if (timeResetBtn) {
                        timeResetBtn.addEventListener('click', function() {
                            stopPlay();
                            timeSliderInput.value = String(totalNotes);
                            applyTimeStep(totalNotes);
                        });
                    }

                    if (timeToggleBtn && timeCapsule) {
                        timeToggleBtn.addEventListener('click', function() {
                            const isMin = timeCapsule.classList.toggle('minimized');
                            timeToggleBtn.setAttribute('aria-expanded', isMin ? 'false' : 'true');
                        });
                    }
                }

                window.__kmHost = {
                    getCurrentTheme: function() {
                        const k = (selectEl ? selectEl.value : null) || INITIAL_STYLE;
                        return THEMES_DATA[k] || THEMES_DATA['shanshui'];
                    },
                    getCurrentDensityGrid: function() { return currentDensityGrid; },
                    getVisibleFoldersSet: function() { return visibleFoldersSet; },
                    getActiveTimePathSet: function() { return window.__currentActivePathSet || null; },
                    getPeakVisibleFlags: function() { return peakVisibleFlags; },
                    isWikilinksVisible: function() { return isWikilinksVisible; },
                    getSelectedNotePath: function() { return selectedNotePath; },
                    getHoveredNotePath: function() { return hoveredNotePath; },
                    getSearchResults: function() { return lastSearchResults; },
                    getSelectedSearchResultIndex: function() { return lastSelectedResultIndex; },
                    syncSearchListSelection: function(idx) {
                        lastSelectedResultIndex = idx;
                        if (!searchResultsList) return;
                        const prevSelected = searchResultsList.querySelector('.selected');
                        if (prevSelected) prevSelected.classList.remove('selected');
                        const items = searchResultsList.querySelectorAll('.search-result-item');
                        if (items[idx]) {
                            items[idx].classList.add('selected');
                            if (typeof items[idx].scrollIntoView === 'function') {
                                items[idx].scrollIntoView({ block: 'nearest' });
                            }
                        }
                    },
                    setHoveredPath: function(path) {
                        hoveredNotePath = path;
                        updateFocusLinks(plotEl);
                    },
                    setSelectedPath: function(path) {
                        selectedNotePath = path;
                        updateFocusLinks(plotEl);
                    },
                    openNoteUrl: function(url) {
                        try {
                            if (window.parent && window.parent !== window) {
                                window.parent.postMessage({ type: 'km_open_note', url: url }, '*');
                            } else {
                                window.location.href = url;
                            }
                        } catch (e) {
                            window.location.href = url;
                        }
                    },
                    locateNote: locateNoteOnMap,
                    get2DRange: function() {
                        if (!plotEl || !plotEl._fullLayout || !plotEl._fullLayout.xaxis || !plotEl._fullLayout.yaxis) return null;
                        return {
                            xr: plotEl._fullLayout.xaxis.range.slice(),
                            yr: plotEl._fullLayout.yaxis.range.slice()
                        };
                    },
                    sync2DRange: function(xr, yr) {
                        if (!plotEl) return;
                        Plotly.relayout(plotEl, { 'xaxis.range': xr, 'yaxis.range': yr }).then(function() {
                            updateFocusLinks(plotEl);
                            refreshWikilinksNetwork(plotEl);
                            schedulePeakPositionUpdate();
                        });
                    },
                    schedulePeakUpdate: schedulePeakPositionUpdate,
                    updatePeakPositionsNow: updatePeakPositionsNow,
                    showNodeHoverCard: showNodeHoverCard,
                    positionNodeHoverCard: positionNodeHoverCard,
                    hideNodeHoverCard: hideNodeHoverCard,
                    closeHud: function() {
                        if (hudEl) hudEl.classList.remove('active');
                        resetRadarHudPosition();
                    }
                };
            });
        });
${map3dRuntimeScript}
    </script>
</body>
</html>`;
	}
}
