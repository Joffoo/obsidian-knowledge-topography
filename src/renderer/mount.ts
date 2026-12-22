import { mountKnowledgeMap } from "./app2d";
import { parseCssColor } from "./hillshade";
import {
	CompactBootstrapData,
	RendererBootstrapData,
	RendererHostCallbacks,
	RendererMountHandle,
	RendererTheme,
} from "./types";

function escapeHtml(value: string): string {
	return String(value || "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function rgbaStr(hex: string, alpha: number): string {
	const c = parseCssColor(hex);
	return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha})`;
}

function contrastFg(hex: string): string {
	const c = parseCssColor(hex);
	const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
	return lum > 170 ? "#061524" : "#FFFFFF";
}

export function buildRuntimeThemeCssVars(theme: RendererTheme): Record<string, string> {
	const isDark = !!theme.is_dark;
	const accentSoft = rgbaStr(theme.accent_color, isDark ? 0.2 : 0.12);
	const accentBorder = rgbaStr(theme.accent_color, isDark ? 0.45 : 0.34);
	const accentFg = contrastFg(theme.accent_color);
	if (isDark) {
		return {
			"--km-bg": theme.bg_color,
			"--km-ink": theme.ink_color,
			"--km-secondary": theme.secondary_color,
			"--km-accent": theme.accent_color,
			"--km-accent-fg": accentFg,
			"--km-accent-soft": accentSoft,
			"--km-accent-border": accentBorder,
			"--km-glass-bg": "rgba(14, 19, 30, 0.72)",
			"--km-glass-bg-strong": "rgba(12, 17, 27, 0.9)",
			"--km-glass-border": "rgba(255, 255, 255, 0.14)",
			"--km-glass-shadow": "0 8px 28px rgba(0, 0, 0, 0.38)",
			"--km-text": theme.ink_color,
			"--km-text-muted": "rgba(226, 236, 248, 0.74)",
			"--km-text-faint": "rgba(226, 236, 248, 0.48)",
			"--km-control-bg": "rgba(255, 255, 255, 0.08)",
			"--km-control-border": "rgba(255, 255, 255, 0.16)",
			"--km-item-bg": "rgba(255, 255, 255, 0.05)",
			"--km-item-hover": "rgba(255, 255, 255, 0.12)",
			"--km-divider": "rgba(255, 255, 255, 0.16)",
			"--km-thumb-border": "#0F172A",
			"--km-option-bg": "#111827",
			"--km-option-color": "#F1F5F9",
			"--km-scrollbar": "rgba(255, 255, 255, 0.22)",
			"--km-link-out-fg": "#7DD3FC",
			"--km-link-out-bg": "rgba(56, 189, 248, 0.18)",
			"--km-link-in-fg": "#6EE7B7",
			"--km-link-in-bg": "rgba(52, 211, 153, 0.18)",
			"--km-link-bi-fg": "#FCD34D",
			"--km-link-bi-bg": "rgba(251, 191, 36, 0.18)",
			"--km-paper-opacity": String(theme.paper_texture_opacity),
			"--km-font": theme.font_family_web,
			"--km-color-scheme": "dark",
		};
	}
	const lightTint =
		theme.id === "davinci"
			? "248, 241, 224"
			: theme.id === "shanshui"
			? "248, 245, 238"
			: theme.id === "matcha"
			? "249, 247, 239"
			: "255, 255, 255";
	return {
		"--km-bg": theme.bg_color,
		"--km-ink": theme.ink_color,
		"--km-secondary": theme.secondary_color,
		"--km-accent": theme.accent_color,
		"--km-accent-fg": accentFg,
		"--km-accent-soft": accentSoft,
		"--km-accent-border": accentBorder,
		"--km-glass-bg": `rgba(${lightTint}, 0.84)`,
		"--km-glass-bg-strong": `rgba(${lightTint}, 0.94)`,
		"--km-glass-border": "rgba(20, 24, 28, 0.12)",
		"--km-glass-shadow": "0 8px 26px rgba(15, 23, 42, 0.1)",
		"--km-text": theme.ink_color,
		"--km-text-muted": rgbaStr(theme.ink_color, 0.72),
		"--km-text-faint": rgbaStr(theme.ink_color, 0.46),
		"--km-control-bg": "rgba(20, 24, 28, 0.05)",
		"--km-control-border": "rgba(20, 24, 28, 0.12)",
		"--km-item-bg": "rgba(20, 24, 28, 0.035)",
		"--km-item-hover": "rgba(20, 24, 28, 0.08)",
		"--km-divider": "rgba(20, 24, 28, 0.14)",
		"--km-thumb-border": "#FFFFFF",
		"--km-option-bg": theme.bg_color,
		"--km-option-color": theme.ink_color,
		"--km-scrollbar": "rgba(20, 24, 28, 0.18)",
		"--km-link-out-fg": "#1D5E8F",
		"--km-link-out-bg": "rgba(29, 94, 143, 0.12)",
		"--km-link-in-fg": "#2C6B4B",
		"--km-link-in-bg": "rgba(44, 107, 75, 0.12)",
		"--km-link-bi-fg": "#9A6700",
		"--km-link-bi-bg": "rgba(154, 103, 0, 0.13)",
		"--km-paper-opacity": String(theme.paper_texture_opacity),
		"--km-font": theme.font_family_web,
		"--km-color-scheme": "light",
	};
}

export function normalizeThemeCustomCss(css: string | undefined): string {
	if (!css) return "";
	return css.replace(/body::before/g, ":host::before, body::before");
}

function defaultTitleFromPath(path: string): string {
	const clean = path.split("\\").join("/");
	const base = clean.slice(clean.lastIndexOf("/") + 1);
	return base.endsWith(".md") ? base.slice(0, -3) : base;
}

export function decodeBootstrapData(
	raw: RendererBootstrapData | CompactBootstrapData
): RendererBootstrapData {
	if (!("v" in raw) || raw.v !== 2) {
		const full = raw as RendererBootstrapData;
		for (const key of Object.keys(full.themesData)) {
			const th = full.themesData[key];
			if (!th.css_vars || Object.keys(th.css_vars).length === 0) {
				th.css_vars = buildRuntimeThemeCssVars(th);
			}
		}
		return full;
	}

	const themesData: Record<string, RendererTheme> = {};
	for (const key of Object.keys(raw.th)) {
		const src = raw.th[key];
		const th: RendererTheme = {
			...src,
			css_vars: src.css_vars || {},
		};
		if (Object.keys(th.css_vars).length === 0) {
			th.css_vars = buildRuntimeThemeCssVars(th);
		}
		themesData[key] = th;
	}

	const folders = raw.fd;
	const allPoints = raw.pt.map((tuple) => {
		const path = tuple[0];
		const folderIdx = tuple[1];
		return {
			path,
			title: tuple[6] || defaultTitleFromPath(path),
			folder: folders[folderIdx] || "/",
			x: tuple[2],
			y: tuple[3],
			clusterId: tuple[4],
			ctime: tuple[5] > 0 ? tuple[5] * 1000 : 0,
		};
	});

	const clustersData = raw.cl.map((c) => ({
		id: c[0],
		domain: c[1],
		x: c[2],
		y: c[3],
		firstCtime: c[4] > 0 ? c[4] * 1000 : 0,
	}));

	const allLinks: Array<{ s: string; t: string }> = [];
	const lk = raw.lk;
	for (let i = 0; i + 1 < lk.length; i += 2) {
		const src = allPoints[lk[i]];
		const tgt = allPoints[lk[i + 1]];
		if (src && tgt) {
			allLinks.push({ s: src.path, t: tgt.path });
		}
	}

	return {
		vaultName: raw.vn,
		isZh: raw.zh === 1,
		initialStyle: raw.st,
		themesData,
		peaksData: clustersData.map((c) => ({ x: c.x, y: c.y })),
		themesLabels: clustersData.map((c) => c.domain),
		allPoints,
		clustersData,
		gridBounds: raw.gb,
		uniqueFolders: folders,
		showTimeSlider: raw.ts === 1,
		allLinks,
	};
}

function buildSwatchGradient(bg: string, mid: string, acc: string): string {
	return `linear-gradient(135deg, ${bg} 0%, ${bg} 38%, ${mid} 38%, ${mid} 72%, ${acc} 72%, ${acc} 100%)`;
}

export function buildMapDomMarkup(data: RendererBootstrapData): string {
	const isZh = data.isZh;
	const styleKey = data.themesData[data.initialStyle]
		? data.initialStyle
		: Object.keys(data.themesData)[0];
	const theme = data.themesData[styleKey];
	const brandTitle = theme.brand_title_format.replace("{vault_name}", data.vaultName.toUpperCase());
	const brandSubtitle = theme.brand_subtitle || "";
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

	const entries = Object.entries(data.themesData);
	const styleOptionsHtml = entries
		.map(
			([k, v]) =>
				`<option value="${k}" ${k === styleKey ? "selected" : ""}>${escapeHtml(v.name)}</option>`
		)
		.join("");

	const styleDropdownOptionsHtml = entries
		.map(([k, v]) => {
			const swatchBg = buildSwatchGradient(v.swatch_bg, v.swatch_mid, v.swatch_accent);
			const isSelected = k === styleKey;
			const subHtml = v.subtitle_name
				? `<span class="style-option-sub">${escapeHtml(v.subtitle_name)}</span>`
				: "";
			return `<button type="button" class="style-dropdown-option${isSelected ? " is-selected" : ""}" role="option" aria-selected="${isSelected ? "true" : "false"}" data-style-key="${k}" tabindex="-1"><span class="style-swatch style-swatch-option" style="background: ${swatchBg};" aria-hidden="true"></span><span class="style-option-text"><span class="style-option-primary">${escapeHtml(v.display_name || v.name)}</span>${subHtml}</span><svg class="style-option-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg></button>`;
		})
		.join("");

	const activeSwatch = buildSwatchGradient(
		theme.swatch_bg,
		theme.swatch_mid,
		theme.swatch_accent
	);

	const timeSliderHtml = data.showTimeSlider
		? `<div id="time-slider-capsule" class="minimized">
<button id="time-toggle-btn" class="time-capsule-toggle" title="折叠/展开时光轴" aria-expanded="false">
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"></path><path d="M5 2h14"></path><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"></path><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"></path></svg>
</button>
<div id="time-capsule-content" class="time-capsule-body">
<button id="time-play-btn" class="time-btn time-play-btn" title="播放造山演化 (Play Time-lapse)"><span id="time-play-icon">▶</span></button>
<div class="time-center-block">
<div class="time-header-meta"><span id="time-current-date" class="time-date-text">今日地貌</span><span id="time-count-badge" class="time-badge">全部笔记 (100%)</span></div>
<div class="time-track-wrapper"><span id="time-min-label" class="time-bound-label">--</span><input type="range" id="time-range-input" class="time-slider" min="1" max="100" value="100" step="1"><span id="time-max-label" class="time-bound-label">最新</span></div>
</div>
<button id="time-reset-btn" class="time-btn time-reset-btn" title="回归最新地貌 (Present Day)">最新</button>
</div></div>`
		: "";

	return `<div id="brand-container"><div id="brand">${escapeHtml(brandTitle)}</div><div id="brand-sub">${escapeHtml(brandSubtitle)}</div></div>
<div id="search-capsule-container">
<div id="search-capsule">
<span class="search-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg></span>
<input type="text" id="search-input" placeholder="${searchPlaceholder}" autocomplete="off" spellcheck="false" />
<button id="search-clear-btn" class="search-btn" title="${clearBtnTitle}" style="display:none;">✕</button>
<button id="search-submit-btn" class="search-btn" title="${searchBtnTitle}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg></button>
<button id="search-toggle-btn" class="search-btn" title="${toggleBtnTitle}" style="display:none;"><svg id="search-toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg></button>
</div>
<div id="search-results-panel"><div id="search-status-bar" style="display:none;"></div><div id="search-results-list"></div></div>
</div>
<div id="style-switcher-capsule">
<button id="reset-view-btn" class="capsule-btn" title="回归全貌视图 (Reset Overview)">⟲</button>
<button id="wikilinks-toggle-btn" class="capsule-btn" title="${wikilinksBtnTitle}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg></button>
<div class="capsule-divider"></div>
<div id="view-mode-toggle" class="view-mode-segmented" role="group" aria-label="View Mode">
<button type="button" id="mode-2d-btn" class="view-mode-btn is-active" data-mode="2d" aria-pressed="true" title="${mode2dTitle}" aria-label="${mode2dTitle}">2D</button>
<button type="button" id="mode-25d-btn" class="view-mode-btn" data-mode="25d" aria-pressed="false" title="${mode3dTitle}" aria-label="${mode3dTitle}">3D</button>
</div>
<div class="capsule-divider"></div>
<div id="style-dropdown" class="style-dropdown">
<button type="button" id="style-dropdown-trigger" class="style-dropdown-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="style-dropdown-menu" title="切换地貌视觉风格">
<span class="style-swatch" id="style-dropdown-swatch" style="background: ${activeSwatch};" aria-hidden="true"></span>
<span id="style-dropdown-label" class="style-dropdown-label">${escapeHtml(theme.display_name || theme.name)}</span>
<svg class="style-dropdown-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
</button>
<div id="style-dropdown-menu" class="style-dropdown-menu" role="listbox" aria-label="视觉风格">${styleDropdownOptionsHtml}</div>
</div>
<select id="style-select" class="sr-only-select" aria-hidden="true" tabindex="-1">${styleOptionsHtml}</select>
</div>
<div id="radar-hud">
<div class="hud-header">
<span class="hud-drag-grip" aria-hidden="true"><svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.25"></circle><circle cx="7.5" cy="2.5" r="1.25"></circle><circle cx="2.5" cy="7" r="1.25"></circle><circle cx="7.5" cy="7" r="1.25"></circle><circle cx="2.5" cy="11.5" r="1.25"></circle><circle cx="7.5" cy="11.5" r="1.25"></circle></svg></span>
<div class="hud-header-title"><span>📍</span><span id="hud-note-title">--</span></div>
<button class="hud-close-btn" id="hud-close" title="关闭探针卡片">✕</button>
</div>
<div class="hud-body">
<div class="hud-row"><span class="hud-label">${summitDomainLabel}</span><span class="hud-value" id="hud-peak-domain">--</span></div>
<div class="hud-section"><div class="hud-section-header"><span class="hud-section-title">${semanticNeighborsTitle}</span><span class="hud-section-badge">${semanticNeighborsBadge}</span></div><div class="hud-neighbors-list" id="hud-neighbors"></div></div>
<div class="hud-section"><div class="hud-section-header"><span class="hud-section-title">${wikilinksSectionTitle}</span><span class="hud-section-badge" id="hud-wikilinks-count">0</span></div><div class="hud-wikilinks-list" id="hud-wikilinks"></div></div>
</div></div>
${timeSliderHtml}
<div id="folder-filter-bar" role="toolbar" aria-label="Folder Filter"></div>
<div id="main-stage">
<div id="map-plot" class="km-map-layer"></div>
<div id="map-plot-3d" class="km-map-layer"></div>
<div id="paper-texture-overlay"></div>
<svg id="peak-leaders-layer"></svg>
<div id="peak-badges-layer"></div>
<div id="search-rank-layer"></div>
<svg id="km-hover-arcs"></svg>
<div id="km-node-hover-ring"></div>
<div id="km-node-hover-tooltip"></div>
</div>`;
}

export function mountKnowledgeMapInShadow(
	hostEl: HTMLElement,
	rawData: RendererBootstrapData | CompactBootstrapData,
	callbacks: RendererHostCallbacks = {},
	rendererCss = ""
): RendererMountHandle {
	const data = decodeBootstrapData(rawData);
	const theme =
		data.themesData[data.initialStyle] ||
		data.themesData.shanshui ||
		Object.values(data.themesData)[0];
	const vars = theme.css_vars || buildRuntimeThemeCssVars(theme);
	const varsCss = Object.entries(vars)
		.map(([k, v]) => `${k}:${v};`)
		.join("");

	hostEl.setAttribute("data-theme", theme.id);
	hostEl.setAttribute("data-dark", theme.is_dark ? "true" : "false");
	hostEl.setAttribute("data-view-mode", "2d");
	for (const [k, v] of Object.entries(vars)) {
		hostEl.style.setProperty(k, v);
	}

	const shadow = hostEl.shadowRoot || hostEl.attachShadow({ mode: "open" });
	shadow.innerHTML = `<style>:host,:root{${varsCss}display:block;width:100%;height:100%;position:relative;overflow:hidden;}${rendererCss}</style><style id="theme-custom-style">${normalizeThemeCustomCss(theme.html_custom_css)}</style>${buildMapDomMarkup(data)}`;

	return mountKnowledgeMap(shadow, data, callbacks);
}
