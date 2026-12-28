import { mountKnowledgeMap } from "./app2d";
import { createDomEl } from "./dom";
import { parseCssColor } from "./hillshade";
import {
	CompactBootstrapData,
	RendererBootstrapData,
	RendererHostCallbacks,
	RendererMountHandle,
	RendererTheme,
} from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";

function createEl<K extends keyof HTMLElementTagNameMap>(
	doc: Document,
	tag: K,
	attrs?: Record<string, string>,
	text?: string
): HTMLElementTagNameMap[K] {
	const el = createDomEl(doc, tag);
	if (attrs) {
		for (const [k, v] of Object.entries(attrs)) {
			el.setAttribute(k, v);
		}
	}
	if (text !== undefined) {
		el.textContent = text;
	}
	return el;
}

function createSvgIcon(
	doc: Document,
	width: number,
	height: number,
	viewBox: string,
	attrs: Record<string, string>,
	children: Array<{ tag: string; attrs: Record<string, string> }>
): SVGSVGElement {
	const svg = doc.createElementNS(SVG_NS, "svg");
	svg.setAttribute("width", String(width));
	svg.setAttribute("height", String(height));
	svg.setAttribute("viewBox", viewBox);
	for (const [k, v] of Object.entries(attrs)) {
		svg.setAttribute(k, v);
	}
	for (const child of children) {
		const node = doc.createElementNS(SVG_NS, child.tag);
		for (const [k, v] of Object.entries(child.attrs)) {
			node.setAttribute(k, v);
		}
		svg.appendChild(node);
	}
	return svg;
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
		initialViewMode: raw.vm === "25d" ? "25d" : "2d",
		initialWikilinksVisible: raw.wl === 1,
		initialSearchCollapsed: raw.sc === 1,
		initialHudHidden: raw.hh === 1,
		initialToolbarCollapsed: raw.tc === 1,
		initialCamera3d:
			Array.isArray(raw.cam) &&
			raw.cam.length === 6 &&
			raw.cam.every((n) => typeof n === "number" && Number.isFinite(n))
				? {
						azimuth: raw.cam[0],
						elevation: raw.cam[1],
						distance: raw.cam[2],
						zRatio: raw.cam[3],
						cx: raw.cam[4],
						cy: raw.cam[5],
				  }
				: null,
	};
}

function buildSwatchGradient(bg: string, mid: string, acc: string): string {
	return `linear-gradient(135deg, ${bg} 0%, ${bg} 38%, ${mid} 38%, ${mid} 72%, ${acc} 72%, ${acc} 100%)`;
}

export function buildMapDomElements(doc: Document, data: RendererBootstrapData): HTMLElement[] {
	const isZh = data.isZh;
	const styleKey = data.themesData[data.initialStyle]
		? data.initialStyle
		: Object.keys(data.themesData)[0];
	const theme = data.themesData[styleKey];
	const brandTitle = theme.brand_title_format.replace("{vault_name}", data.vaultName.toUpperCase());
	const searchPlaceholder = isZh ? "输入内容语义寻山..." : "Semantic search in topography...";
	const searchBtnTitle = isZh ? "搜索" : "Search";
	const clearBtnTitle = isZh ? "清空" : "Clear";
	const toggleBtnTitle = isZh ? "展开/收起结果" : "Toggle results";
	const wikilinksBtnTitle = isZh ? "显示双链网络" : "Show Wikilinks Network";
	const initialSearchCollapsed = !!data.initialSearchCollapsed;
	const initialHudHidden = !!data.initialHudHidden;
	const initialToolbarCollapsed = !!data.initialToolbarCollapsed;
	const toolbarCollapseTitle = isZh
		? initialToolbarCollapsed
			? "展开工具条"
			: "收起工具条"
		: initialToolbarCollapsed
		? "Expand toolbar"
		: "Collapse toolbar";
	const searchCollapseTitle = isZh
		? initialSearchCollapsed
			? "展开搜索框"
			: "收起搜索框"
		: initialSearchCollapsed
		? "Expand search"
		: "Collapse search";
	const hudVisibilityTitle = isZh
		? initialHudHidden
			? "显示浮层工具"
			: "隐藏浮层工具"
		: initialHudHidden
		? "Show floating controls"
		: "Hide floating controls";
	const mode2dTitle = isZh ? "切换至 2D 等高线视角" : "Switch to 2D Contour View";
	const mode3dTitle = isZh ? "切换至 3D 地形视角" : "Switch to 3D Terrain View";
	const semanticNeighborsTitle = isZh ? "🧭 语义近邻" : "🧭 Semantic Neighbors";
	const semanticNeighborsBadge = isZh ? "Top 3 隐式相似" : "Top 3 Proximity";
	const wikilinksSectionTitle = isZh ? "🔗 双向链接" : "🔗 Wikilinks Network";
	const summitDomainLabel = isZh ? "所属山峰:" : "Summit Domain:";

	const rootEls: HTMLElement[] = [];

	const brandContainer = createEl(doc, "div", { id: "brand-container" });
	brandContainer.appendChild(createEl(doc, "div", { id: "brand" }, brandTitle));
	rootEls.push(brandContainer);

	const searchCapsuleContainer = createEl(
		doc,
		"div",
		initialSearchCollapsed
			? { id: "search-capsule-container", class: "is-minimized" }
			: { id: "search-capsule-container" }
	);
	const searchCapsule = createEl(doc, "div", { id: "search-capsule" });
	const searchCollapseBtn = createEl(doc, "button", {
		type: "button",
		id: "search-collapse-btn",
		class: "search-icon search-collapse-btn",
		"aria-expanded": initialSearchCollapsed ? "false" : "true",
		title: searchCollapseTitle,
	});
	searchCollapseBtn.appendChild(
		createSvgIcon(
			doc,
			13,
			13,
			"0 0 24 24",
			{
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.2",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[
				{ tag: "circle", attrs: { cx: "11", cy: "11", r: "8" } },
				{ tag: "line", attrs: { x1: "21", y1: "21", x2: "16.65", y2: "16.65" } },
			]
		)
	);
	const searchInput = createEl(doc, "input", {
		type: "text",
		id: "search-input",
		placeholder: searchPlaceholder,
		autocomplete: "off",
		spellcheck: "false",
	});
	const searchClearBtn = createEl(
		doc,
		"button",
		{
			id: "search-clear-btn",
			class: "search-btn is-hidden",
			title: clearBtnTitle,
		},
		"✕"
	);
	const searchSubmitBtn = createEl(doc, "button", {
		id: "search-submit-btn",
		class: "search-btn",
		title: searchBtnTitle,
	});
	searchSubmitBtn.appendChild(
		createSvgIcon(
			doc,
			12,
			12,
			"0 0 24 24",
			{
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.5",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[{ tag: "polyline", attrs: { points: "9 18 15 12 9 6" } }]
		)
	);
	const searchToggleBtn = createEl(doc, "button", {
		id: "search-toggle-btn",
		class: "search-btn is-hidden",
		title: toggleBtnTitle,
	});
	searchToggleBtn.appendChild(
		createSvgIcon(
			doc,
			12,
			12,
			"0 0 24 24",
			{
				id: "search-toggle-icon",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.5",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[{ tag: "polyline", attrs: { points: "18 15 12 9 6 15" } }]
		)
	);
	searchCapsule.append(searchCollapseBtn, searchInput, searchClearBtn, searchSubmitBtn, searchToggleBtn);
	const searchResultsPanel = createEl(doc, "div", { id: "search-results-panel" });
	searchResultsPanel.appendChild(createEl(doc, "div", { id: "search-status-bar", class: "is-hidden" }));
	searchResultsPanel.appendChild(createEl(doc, "div", { id: "search-results-list" }));
	searchCapsuleContainer.append(searchCapsule, searchResultsPanel);
	rootEls.push(searchCapsuleContainer);

	const styleSwitcherCapsule = createEl(
		doc,
		"div",
		initialToolbarCollapsed
			? { id: "style-switcher-capsule", class: "is-minimized" }
			: { id: "style-switcher-capsule" }
	);
	const toolbarCollapseBtn = createEl(doc, "button", {
		type: "button",
		id: "style-capsule-collapse-btn",
		class: "capsule-btn style-capsule-collapse",
		"aria-expanded": initialToolbarCollapsed ? "false" : "true",
		title: toolbarCollapseTitle,
	});
	toolbarCollapseBtn.appendChild(
		createSvgIcon(
			doc,
			13,
			13,
			"0 0 24 24",
			{
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.2",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[{ tag: "path", attrs: { d: "M15 18l-6-6 6-6" } }]
		)
	);
	styleSwitcherCapsule.appendChild(toolbarCollapseBtn);
	styleSwitcherCapsule.appendChild(
		createEl(
			doc,
			"button",
			{
				id: "reset-view-btn",
				class: "capsule-btn",
				title: "回归全貌视图 (Reset Overview)",
			},
			"⟲"
		)
	);
	const wikilinksBtn = createEl(doc, "button", {
		id: "wikilinks-toggle-btn",
		class: "capsule-btn",
		"aria-pressed": data.initialWikilinksVisible ? "true" : "false",
		title: wikilinksBtnTitle,
	});
	wikilinksBtn.appendChild(
		createSvgIcon(
			doc,
			13,
			13,
			"0 0 24 24",
			{
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.2",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[
				{
					tag: "path",
					attrs: { d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" },
				},
				{
					tag: "path",
					attrs: { d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" },
				},
			]
		)
	);
	styleSwitcherCapsule.appendChild(wikilinksBtn);
	const hudVisibilityBtn = createEl(doc, "button", {
		type: "button",
		id: "hud-visibility-btn",
		class: "capsule-btn",
		"aria-pressed": initialHudHidden ? "true" : "false",
		title: hudVisibilityTitle,
	});
	hudVisibilityBtn.appendChild(
		createSvgIcon(
			doc,
			13,
			13,
			"0 0 24 24",
			{
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.1",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
			},
			[
				{ tag: "path", attrs: { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" } },
				{ tag: "circle", attrs: { cx: "12", cy: "12", r: "3" } },
				{ tag: "line", attrs: { class: "hud-eye-slash", x1: "2", y1: "2", x2: "22", y2: "22" } },
			]
		)
	);
	styleSwitcherCapsule.appendChild(hudVisibilityBtn);
	styleSwitcherCapsule.appendChild(createEl(doc, "div", { class: "capsule-divider" }));

	const viewModeToggle = createEl(doc, "div", {
		id: "view-mode-toggle",
		class: "view-mode-segmented",
		role: "group",
		"aria-label": "View Mode",
	});
	viewModeToggle.appendChild(
		createEl(
			doc,
			"button",
			{
				type: "button",
				id: "mode-2d-btn",
				class: "view-mode-btn is-active",
				"data-mode": "2d",
				"aria-pressed": "true",
				title: mode2dTitle,
				"aria-label": mode2dTitle,
			},
			"2D"
		)
	);
	viewModeToggle.appendChild(
		createEl(
			doc,
			"button",
			{
				type: "button",
				id: "mode-25d-btn",
				class: "view-mode-btn",
				"data-mode": "25d",
				"aria-pressed": "false",
				title: mode3dTitle,
				"aria-label": mode3dTitle,
			},
			"3D"
		)
	);
	styleSwitcherCapsule.appendChild(viewModeToggle);
	styleSwitcherCapsule.appendChild(createEl(doc, "div", { class: "capsule-divider" }));

	const styleDropdown = createEl(doc, "div", { id: "style-dropdown", class: "style-dropdown" });
	const styleDropdownTrigger = createEl(doc, "button", {
		type: "button",
		id: "style-dropdown-trigger",
		class: "style-dropdown-trigger",
		"aria-haspopup": "listbox",
		"aria-expanded": "false",
		"aria-controls": "style-dropdown-menu",
		title: "切换地貌视觉风格",
	});
	const activeSwatch = buildSwatchGradient(theme.swatch_bg, theme.swatch_mid, theme.swatch_accent);
	const triggerSwatch = createEl(doc, "span", {
		class: "style-swatch",
		id: "style-dropdown-swatch",
		"aria-hidden": "true",
	});
	triggerSwatch.style.background = activeSwatch;
	styleDropdownTrigger.appendChild(triggerSwatch);
	styleDropdownTrigger.appendChild(
		createEl(
			doc,
			"span",
			{ id: "style-dropdown-label", class: "style-dropdown-label" },
			theme.display_name || theme.name
		)
	);
	styleDropdownTrigger.appendChild(
		createSvgIcon(
			doc,
			12,
			12,
			"0 0 24 24",
			{
				class: "style-dropdown-chevron",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.2",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
				"aria-hidden": "true",
			},
			[{ tag: "polyline", attrs: { points: "6 9 12 15 18 9" } }]
		)
	);

	const styleDropdownMenu = createEl(doc, "div", {
		id: "style-dropdown-menu",
		class: "style-dropdown-menu",
		role: "listbox",
		"aria-label": "视觉风格",
	});
	const styleSelect = createEl(doc, "select", {
		id: "style-select",
		class: "sr-only-select",
		"aria-hidden": "true",
		tabindex: "-1",
	});

	const entries = Object.entries(data.themesData);
	for (const [k, v] of entries) {
		const isSelected = k === styleKey;
		const optionEl = createEl(doc, "option", { value: k }, v.name);
		if (isSelected) {
			optionEl.selected = true;
		}
		styleSelect.appendChild(optionEl);

		const optBtn = createEl(doc, "button", {
			type: "button",
			class: `style-dropdown-option${isSelected ? " is-selected" : ""}`,
			role: "option",
			"aria-selected": isSelected ? "true" : "false",
			"data-style-key": k,
			tabindex: "-1",
		});
		const swatchSpan = createEl(doc, "span", {
			class: "style-swatch style-swatch-option",
			"aria-hidden": "true",
		});
		swatchSpan.style.background = buildSwatchGradient(v.swatch_bg, v.swatch_mid, v.swatch_accent);
		const textSpan = createEl(doc, "span", { class: "style-option-text" });
		textSpan.appendChild(createEl(doc, "span", { class: "style-option-primary" }, v.display_name || v.name));
		if (v.subtitle_name) {
			textSpan.appendChild(createEl(doc, "span", { class: "style-option-sub" }, v.subtitle_name));
		}
		const checkIcon = createSvgIcon(
			doc,
			14,
			14,
			"0 0 24 24",
			{
				class: "style-option-check",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.6",
				"stroke-linecap": "round",
				"stroke-linejoin": "round",
				"aria-hidden": "true",
			},
			[{ tag: "polyline", attrs: { points: "20 6 9 17 4 12" } }]
		);
		optBtn.append(swatchSpan, textSpan, checkIcon);
		styleDropdownMenu.appendChild(optBtn);
	}

	styleDropdown.append(styleDropdownTrigger, styleDropdownMenu);
	styleSwitcherCapsule.append(styleDropdown, styleSelect);
	rootEls.push(styleSwitcherCapsule);

	const radarHud = createEl(doc, "div", { id: "radar-hud" });
	const hudHeader = createEl(doc, "div", { class: "hud-header" });
	const hudDragGrip = createEl(doc, "span", { class: "hud-drag-grip", "aria-hidden": "true" });
	hudDragGrip.appendChild(
		createSvgIcon(doc, 10, 14, "0 0 10 14", { fill: "currentColor" }, [
			{ tag: "circle", attrs: { cx: "2.5", cy: "2.5", r: "1.25" } },
			{ tag: "circle", attrs: { cx: "7.5", cy: "2.5", r: "1.25" } },
			{ tag: "circle", attrs: { cx: "2.5", cy: "7", r: "1.25" } },
			{ tag: "circle", attrs: { cx: "7.5", cy: "7", r: "1.25" } },
			{ tag: "circle", attrs: { cx: "2.5", cy: "11.5", r: "1.25" } },
			{ tag: "circle", attrs: { cx: "7.5", cy: "11.5", r: "1.25" } },
		])
	);
	const hudHeaderTitle = createEl(doc, "div", { class: "hud-header-title" });
	hudHeaderTitle.appendChild(createEl(doc, "span", undefined, "📍"));
	hudHeaderTitle.appendChild(createEl(doc, "span", { id: "hud-note-title" }, "--"));
	const hudCloseBtn = createEl(
		doc,
		"button",
		{ class: "hud-close-btn", id: "hud-close", title: "关闭探针卡片" },
		"✕"
	);
	hudHeader.append(hudDragGrip, hudHeaderTitle, hudCloseBtn);

	const hudBody = createEl(doc, "div", { class: "hud-body" });
	const hudRow = createEl(doc, "div", { class: "hud-row" });
	hudRow.appendChild(createEl(doc, "span", { class: "hud-label" }, summitDomainLabel));
	hudRow.appendChild(createEl(doc, "span", { class: "hud-value", id: "hud-peak-domain" }, "--"));

	const neighborsSection = createEl(doc, "div", { class: "hud-section" });
	const neighborsHeader = createEl(doc, "div", { class: "hud-section-header" });
	neighborsHeader.appendChild(createEl(doc, "span", { class: "hud-section-title" }, semanticNeighborsTitle));
	neighborsHeader.appendChild(createEl(doc, "span", { class: "hud-section-badge" }, semanticNeighborsBadge));
	neighborsSection.append(
		neighborsHeader,
		createEl(doc, "div", { class: "hud-neighbors-list", id: "hud-neighbors" })
	);

	const wikilinksSection = createEl(doc, "div", { class: "hud-section" });
	const wikilinksHeader = createEl(doc, "div", { class: "hud-section-header" });
	wikilinksHeader.appendChild(createEl(doc, "span", { class: "hud-section-title" }, wikilinksSectionTitle));
	wikilinksHeader.appendChild(createEl(doc, "span", { class: "hud-section-badge", id: "hud-wikilinks-count" }, "0"));
	wikilinksSection.append(
		wikilinksHeader,
		createEl(doc, "div", { class: "hud-wikilinks-list", id: "hud-wikilinks" })
	);

	hudBody.append(hudRow, neighborsSection, wikilinksSection);
	radarHud.append(hudHeader, hudBody);
	rootEls.push(radarHud);

	if (data.showTimeSlider) {
		const timeCapsule = createEl(doc, "div", { id: "time-slider-capsule", class: "minimized" });
		const timeToggleBtn = createEl(doc, "button", {
			id: "time-toggle-btn",
			class: "time-capsule-toggle",
			title: "折叠/展开时光轴",
			"aria-expanded": "false",
		});
		timeToggleBtn.appendChild(
			createSvgIcon(
				doc,
				14,
				14,
				"0 0 24 24",
				{
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "2",
					"stroke-linecap": "round",
					"stroke-linejoin": "round",
				},
				[
					{ tag: "path", attrs: { d: "M5 22h14" } },
					{ tag: "path", attrs: { d: "M5 2h14" } },
					{ tag: "path", attrs: { d: "M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" } },
					{ tag: "path", attrs: { d: "M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" } },
				]
			)
		);
		const timeBody = createEl(doc, "div", { id: "time-capsule-content", class: "time-capsule-body" });
		const timePlayBtn = createEl(doc, "button", {
			id: "time-play-btn",
			class: "time-btn time-play-btn",
			title: "播放造山演化 (Play Time-lapse)",
		});
		timePlayBtn.appendChild(createEl(doc, "span", { id: "time-play-icon" }, "▶"));
		const timeCenterBlock = createEl(doc, "div", { class: "time-center-block" });
		const timeHeaderMeta = createEl(doc, "div", { class: "time-header-meta" });
		timeHeaderMeta.appendChild(createEl(doc, "span", { id: "time-current-date", class: "time-date-text" }, "今日地貌"));
		timeHeaderMeta.appendChild(createEl(doc, "span", { id: "time-count-badge", class: "time-badge" }, "全部笔记 (100%)"));
		const timeTrackWrapper = createEl(doc, "div", { class: "time-track-wrapper" });
		timeTrackWrapper.appendChild(createEl(doc, "span", { id: "time-min-label", class: "time-bound-label" }, "--"));
		timeTrackWrapper.appendChild(
			createEl(doc, "input", {
				type: "range",
				id: "time-range-input",
				class: "time-slider",
				min: "1",
				max: "100",
				value: "100",
				step: "1",
			})
		);
		timeTrackWrapper.appendChild(createEl(doc, "span", { id: "time-max-label", class: "time-bound-label" }, "最新"));
		timeCenterBlock.append(timeHeaderMeta, timeTrackWrapper);
		const timeResetBtn = createEl(
			doc,
			"button",
			{
				id: "time-reset-btn",
				class: "time-btn time-reset-btn",
				title: "回归最新地貌 (Present Day)",
			},
			"最新"
		);
		timeBody.append(timePlayBtn, timeCenterBlock, timeResetBtn);
		timeCapsule.append(timeToggleBtn, timeBody);
		rootEls.push(timeCapsule);
	}

	rootEls.push(
		createEl(doc, "div", {
			id: "folder-filter-bar",
			role: "toolbar",
			"aria-label": "Folder Filter",
		})
	);

	const mainStage = createEl(doc, "div", { id: "main-stage" });
	mainStage.appendChild(createEl(doc, "div", { id: "map-plot", class: "km-map-layer" }));
	mainStage.appendChild(createEl(doc, "div", { id: "map-plot-3d", class: "km-map-layer" }));
	mainStage.appendChild(createEl(doc, "div", { id: "paper-texture-overlay" }));
	const peakLeadersSvg = doc.createElementNS(SVG_NS, "svg");
	peakLeadersSvg.setAttribute("id", "peak-leaders-layer");
	mainStage.appendChild(peakLeadersSvg);
	mainStage.appendChild(createEl(doc, "div", { id: "peak-badges-layer" }));
	mainStage.appendChild(createEl(doc, "div", { id: "search-rank-layer" }));
	const hoverArcsSvg = doc.createElementNS(SVG_NS, "svg");
	hoverArcsSvg.setAttribute("id", "km-hover-arcs");
	mainStage.appendChild(hoverArcsSvg);
	mainStage.appendChild(createEl(doc, "div", { id: "km-node-hover-ring" }));
	mainStage.appendChild(createEl(doc, "div", { id: "km-node-hover-tooltip" }));
	rootEls.push(mainStage);

	return rootEls;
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
	hostEl.setAttribute("data-view-mode", data.initialViewMode === "25d" ? "25d" : "2d");
	hostEl.setAttribute("data-hud-hidden", data.initialHudHidden ? "true" : "false");
	for (const [k, v] of Object.entries(vars)) {
		hostEl.style.setProperty(k, v);
	}

	const ownerDoc = hostEl.ownerDocument;
	const shadow = hostEl.shadowRoot || hostEl.attachShadow({ mode: "open" });
	const baseStyleEl = createDomEl(ownerDoc, "style");
	baseStyleEl.textContent = `:host,:root{${varsCss}display:block;width:100%;height:100%;position:relative;overflow:hidden;}${rendererCss}`;
	const customStyleEl = createDomEl(ownerDoc, "style");
	customStyleEl.id = "theme-custom-style";
	customStyleEl.textContent = normalizeThemeCustomCss(theme.html_custom_css);
	const domElements = buildMapDomElements(ownerDoc, data);
	shadow.replaceChildren(baseStyleEl, customStyleEl, ...domElements);

	return mountKnowledgeMap(shadow, data, callbacks);
}
