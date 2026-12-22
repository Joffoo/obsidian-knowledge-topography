import { ThemeConfig } from "../types";

export function buildThemeCssVars(theme: ThemeConfig): Record<string, string> {
	const isDark = theme.isDark;
	const accentSoft = hexToRgba(theme.accentColor, isDark ? 0.2 : 0.12);
	const accentBorder = hexToRgba(theme.accentColor, isDark ? 0.45 : 0.34);
	const accentFg = getContrastTextColor(theme.accentColor);

	if (isDark) {
		return {
			"--km-bg": theme.bgColor,
			"--km-ink": theme.inkColor,
			"--km-secondary": theme.secondaryColor,
			"--km-accent": theme.accentColor,
			"--km-accent-fg": accentFg,
			"--km-accent-soft": accentSoft,
			"--km-accent-border": accentBorder,
			"--km-glass-bg": "rgba(14, 19, 30, 0.72)",
			"--km-glass-bg-strong": "rgba(12, 17, 27, 0.9)",
			"--km-glass-border": "rgba(255, 255, 255, 0.14)",
			"--km-glass-shadow": "0 8px 28px rgba(0, 0, 0, 0.38)",
			"--km-text": theme.inkColor,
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
			"--km-paper-opacity": String(theme.paperTextureOpacity),
			"--km-font": theme.fontFamily,
			"--km-color-scheme": "dark",
		};
	}

	const lightTint = theme.id === "davinci" ? "248, 241, 224" : theme.id === "shanshui" ? "248, 245, 238" : theme.id === "matcha" ? "249, 247, 239" : "255, 255, 255";
	return {
		"--km-bg": theme.bgColor,
		"--km-ink": theme.inkColor,
		"--km-secondary": theme.secondaryColor,
		"--km-accent": theme.accentColor,
		"--km-accent-fg": accentFg,
		"--km-accent-soft": accentSoft,
		"--km-accent-border": accentBorder,
		"--km-glass-bg": `rgba(${lightTint}, 0.84)`,
		"--km-glass-bg-strong": `rgba(${lightTint}, 0.94)`,
		"--km-glass-border": "rgba(20, 24, 28, 0.12)",
		"--km-glass-shadow": "0 8px 26px rgba(15, 23, 42, 0.1)",
		"--km-text": theme.inkColor,
		"--km-text-muted": hexToRgba(theme.inkColor, 0.72),
		"--km-text-faint": hexToRgba(theme.inkColor, 0.46),
		"--km-control-bg": "rgba(20, 24, 28, 0.05)",
		"--km-control-border": "rgba(20, 24, 28, 0.12)",
		"--km-item-bg": "rgba(20, 24, 28, 0.035)",
		"--km-item-hover": "rgba(20, 24, 28, 0.08)",
		"--km-divider": "rgba(20, 24, 28, 0.14)",
		"--km-thumb-border": "#FFFFFF",
		"--km-option-bg": theme.bgColor,
		"--km-option-color": theme.inkColor,
		"--km-scrollbar": "rgba(20, 24, 28, 0.18)",
		"--km-link-out-fg": "#1D5E8F",
		"--km-link-out-bg": "rgba(29, 94, 143, 0.12)",
		"--km-link-in-fg": "#2C6B4B",
		"--km-link-in-bg": "rgba(44, 107, 75, 0.12)",
		"--km-link-bi-fg": "#9A6700",
		"--km-link-bi-bg": "rgba(154, 103, 0, 0.13)",
		"--km-paper-opacity": String(theme.paperTextureOpacity),
		"--km-font": theme.fontFamily,
		"--km-color-scheme": "light",
	};
}

function getContrastTextColor(hex: string): string {
	const cleaned = hex.replace("#", "").trim();
	const normalized = cleaned.length === 3
		? cleaned.split("").map((ch) => ch + ch).join("")
		: cleaned;
	if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
		return "#FFFFFF";
	}
	const r = parseInt(normalized.slice(0, 2), 16);
	const g = parseInt(normalized.slice(2, 4), 16);
	const b = parseInt(normalized.slice(4, 6), 16);
	const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	return lum > 170 ? "#061524" : "#FFFFFF";
}

export function hexToRgba(hex: string, alpha: number): string {
	const cleaned = hex.replace("#", "").trim();
	const normalized = cleaned.length === 3
		? cleaned.split("").map((ch) => ch + ch).join("")
		: cleaned;
	if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
		return `rgba(128, 128, 128, ${alpha})`;
	}
	const r = parseInt(normalized.slice(0, 2), 16);
	const g = parseInt(normalized.slice(2, 4), 16);
	const b = parseInt(normalized.slice(4, 6), 16);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function buildRootVarsCss(theme: ThemeConfig): string {
	const vars = buildThemeCssVars(theme);
	return Object.entries(vars)
		.map(([k, v]) => `            ${k}: ${v};`)
		.join("\n");
}

export function buildMapBaseCss(): string {
	return `
        body, html {
            margin: 0;
            padding: 0;
            width: 100%;
            height: 100%;
            background-color: var(--km-bg);
            color: var(--km-text);
            color-scheme: var(--km-color-scheme);
            overflow: hidden;
            position: relative;
            font-family: var(--km-font);
            transition: background-color 0.35s ease, color 0.35s ease;
            user-select: none;
        }
        #main-stage {
            position: relative;
            width: 100%;
            height: 100%;
            display: block;
            overflow: hidden;
        }
        .plotly-graph-div {
            width: 100% !important;
            height: 100% !important;
        }
        #map-plot {
            position: absolute;
            inset: 0;
            z-index: 2;
            opacity: 1;
            transition: opacity 0.24s ease;
        }
        #map-plot.is-dimmed {
            opacity: 0;
            pointer-events: none;
        }
        #map-plot.is-hovering-note .nsewdrag {
            cursor: pointer !important;
        }
        #map-plot-3d {
            position: absolute;
            inset: 0;
            z-index: 3;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.24s ease;
            cursor: grab;
        }
        #map-plot-3d.is-active {
            opacity: 1;
            pointer-events: auto;
        }
        #map-plot-3d.is-hovering-note {
            cursor: pointer;
        }
        #map-plot-3d.is-dragging {
            cursor: grabbing;
        }
        #km-hover-arcs {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 14;
            overflow: visible;
        }
        #km-node-hover-ring {
            position: absolute;
            top: 0;
            left: 0;
            width: 20px;
            height: 20px;
            margin-left: -10px;
            margin-top: -10px;
            border-radius: 50%;
            border: 2px solid var(--km-accent);
            background: var(--km-accent-soft);
            box-shadow: 0 0 0 3px var(--km-accent-soft);
            pointer-events: none;
            z-index: 22;
            opacity: 0;
            transition: opacity 0.12s ease;
            will-change: transform, opacity;
        }
        #km-node-hover-ring.is-visible {
            opacity: 1;
        }
        #km-node-hover-tooltip {
            position: absolute;
            top: 0;
            left: 0;
            max-width: 280px;
            padding: 9px 12px;
            border-radius: 10px;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid var(--km-glass-border);
            box-shadow: var(--km-glass-shadow);
            color: var(--km-text);
            font-family: var(--km-font);
            pointer-events: none;
            z-index: 48;
            opacity: 0;
            transition: opacity 0.12s ease;
            will-change: transform, opacity;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        #km-node-hover-tooltip.is-visible {
            opacity: 1;
        }
        .km-node-tt-title {
            font-size: 12.5px;
            font-weight: 600;
            line-height: 1.35;
            word-break: break-word;
            color: var(--km-text);
        }
        .km-node-tt-meta {
            font-size: 11px;
            color: var(--km-text-muted);
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 6px;
        }
        .km-node-tt-dot {
            width: 7px;
            height: 7px;
            border-radius: 50%;
            flex-shrink: 0;
        }
        .km-node-tt-links {
            font-size: 10.5px;
            color: var(--km-accent);
            font-weight: 600;
        }
        .km-node-tt-match {
            font-size: 10px;
            font-weight: 600;
            padding: 1px 6px;
            border-radius: 999px;
            background: var(--km-accent-soft);
            color: var(--km-accent);
            border: 1px solid var(--km-accent-border);
        }
        .km-node-tt-hint {
            font-size: 10px;
            color: var(--km-text-faint);
            letter-spacing: 0.3px;
            margin-top: 1px;
        }
        body[data-view-mode="25d"] #paper-texture-overlay {
            opacity: calc(var(--km-paper-opacity) * 0.45);
        }
        #paper-texture-overlay {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 6;
            mix-blend-mode: multiply;
            opacity: var(--km-paper-opacity);
            background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220' viewBox='0 0 220 220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0.18'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E");
            background-size: 220px 220px;
            transition: opacity 0.35s ease;
        }
        #brand-container {
            position: absolute;
            top: 28px;
            left: 36px;
            pointer-events: none;
            z-index: 100;
            display: flex;
            flex-direction: column;
            gap: 5px;
            transition: opacity 0.3s ease;
        }
        #brand {
            font-size: 16px;
            letter-spacing: 6px;
            color: var(--km-ink);
            font-weight: 600;
            transition: color 0.3s ease;
        }
        #brand-sub {
            font-size: 10px;
            letter-spacing: 2.8px;
            color: var(--km-secondary);
            opacity: 0.8;
            text-transform: uppercase;
            transition: color 0.3s ease;
        }
        #search-capsule-container {
            position: absolute;
            top: 76px;
            left: 36px;
            z-index: 1000;
            display: flex;
            flex-direction: column;
            gap: 8px;
            pointer-events: auto;
        }
        #search-capsule {
            display: flex;
            align-items: center;
            gap: 7px;
            background: var(--km-glass-bg);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid var(--km-glass-border);
            border-radius: 24px;
            padding: 6px 12px;
            box-shadow: var(--km-glass-shadow);
            width: 268px;
            color: var(--km-text);
            transition: width 0.28s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.3s ease, border-color 0.25s ease, box-shadow 0.25s ease;
        }
        #search-capsule:focus-within {
            width: 324px;
            border-color: var(--km-accent);
        }
        .search-icon {
            display: flex;
            align-items: center;
            justify-content: center;
            color: var(--km-text-muted);
            flex-shrink: 0;
        }
        #search-input {
            flex: 1;
            background: transparent;
            border: none;
            outline: none;
            font-size: 12px;
            font-family: inherit;
            color: var(--km-text);
            min-width: 0;
        }
        #search-input::placeholder {
            color: var(--km-text-faint);
            font-size: 11px;
        }
        .search-btn {
            background: transparent;
            border: none;
            outline: none;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 3px;
            border-radius: 50%;
            color: var(--km-text-muted);
            transition: color 0.2s ease, transform 0.2s ease, background-color 0.2s ease;
            flex-shrink: 0;
        }
        .search-btn:hover {
            color: var(--km-text);
            background: var(--km-item-hover);
            transform: scale(1.06);
        }
        #search-toggle-icon {
            transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .search-toggle-collapsed #search-toggle-icon {
            transform: rotate(180deg);
        }
        #search-results-panel {
            display: none;
            flex-direction: column;
            width: 324px;
            max-height: 380px;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid var(--km-glass-border);
            border-radius: 16px;
            box-shadow: var(--km-glass-shadow);
            color: var(--km-text);
            overflow: hidden;
            animation: searchFadeIn 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }
        #search-results-panel.active {
            display: flex;
        }
        @keyframes searchFadeIn {
            from { opacity: 0; transform: translateY(-6px); }
            to { opacity: 1; transform: translateY(0); }
        }
        @keyframes spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
        #search-status-bar {
            padding: 9px 14px;
            font-size: 11px;
            color: var(--km-text-muted);
            border-bottom: 1px solid var(--km-divider);
            display: flex;
            align-items: center;
            gap: 6px;
        }
        #search-results-list {
            overflow-y: auto;
            max-height: 320px;
            padding: 6px;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        #search-results-list::-webkit-scrollbar,
        .hud-body::-webkit-scrollbar,
        .hud-wikilinks-list::-webkit-scrollbar {
            width: 4px;
        }
        #search-results-list::-webkit-scrollbar-thumb,
        .hud-body::-webkit-scrollbar-thumb,
        .hud-wikilinks-list::-webkit-scrollbar-thumb {
            background: var(--km-scrollbar);
            border-radius: 4px;
        }
        .search-result-item {
            display: flex;
            flex-direction: column;
            gap: 3px;
            padding: 8px 10px;
            border-radius: 10px;
            cursor: pointer;
            background: transparent;
            transition: background-color 0.18s ease, transform 0.18s ease;
        }
        .search-result-item:hover,
        .search-result-item.selected {
            background: var(--km-item-hover);
            transform: translateX(2px);
        }
        .search-item-top {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
        }
        .search-item-title {
            font-size: 12px;
            font-weight: 600;
            color: var(--km-text);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .search-item-badge {
            font-size: 10px;
            font-weight: 700;
            padding: 1px 6px;
            border-radius: 10px;
            background: var(--km-accent-soft);
            color: var(--km-accent);
            flex-shrink: 0;
            border: 1px solid var(--km-accent-border);
        }
        .search-item-bottom {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 10px;
            color: var(--km-text-muted);
        }
        .search-item-domain {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            max-width: 180px;
        }
        .search-item-folder {
            font-family: monospace;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            max-width: 100px;
        }
        #style-switcher-capsule {
            position: absolute;
            top: 26px;
            right: 32px;
            z-index: 1020;
            display: flex;
            align-items: center;
            gap: 7px;
            background: var(--km-glass-bg);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid var(--km-glass-border);
            border-radius: 999px;
            padding: 5px 12px;
            color: var(--km-text);
            box-shadow: var(--km-glass-shadow);
            transition: background-color 0.3s ease, border-color 0.3s ease, box-shadow 0.25s ease;
        }
        #style-switcher-capsule:hover {
            box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
        }
        .capsule-btn {
            background: transparent;
            border: none;
            outline: none;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 13px;
            width: 26px;
            height: 26px;
            padding: 0;
            color: var(--km-text-muted);
            border-radius: 999px;
            transition: color 0.2s ease, background-color 0.2s ease, transform 0.2s ease;
        }
        .capsule-btn:hover {
            color: var(--km-text);
            background: var(--km-item-hover);
        }
        .capsule-btn[aria-pressed="true"] {
            color: var(--km-accent);
            background: var(--km-accent-soft);
        }
        .view-mode-segmented {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            padding: 2px;
            border-radius: 999px;
            background: var(--km-control-bg);
            border: 1px solid var(--km-control-border);
        }
        .view-mode-btn {
            background: transparent;
            border: none;
            outline: none;
            cursor: pointer;
            font-family: 'JetBrains Mono', 'Inter', monospace;
            font-size: 10.5px;
            font-weight: 600;
            line-height: 1;
            padding: 4px 9px;
            border-radius: 999px;
            color: var(--km-text-muted);
            transition: background-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;
        }
        .view-mode-btn:hover {
            color: var(--km-text);
        }
        .view-mode-btn.is-active {
            background: var(--km-accent);
            color: var(--km-accent-fg);
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22);
        }
        .scatterlayer .trace.lines path {
            pointer-events: none !important;
        }
        .capsule-divider {
            width: 1px;
            height: 14px;
            background: var(--km-divider);
            margin: 0 1px;
        }
        .capsule-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            color: var(--km-text-muted);
            font-size: 13px;
            user-select: none;
        }
        .sr-only-select {
            display: none;
        }
        .style-dropdown {
            position: static;
            display: inline-flex;
            align-items: center;
        }
        .style-dropdown-trigger {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            height: 28px;
            padding: 0 8px 0 6px;
            border: none;
            outline: none;
            border-radius: 999px;
            background: transparent;
            color: var(--km-text);
            font-family: inherit;
            font-size: 12px;
            font-weight: 500;
            line-height: 1;
            cursor: pointer;
            white-space: nowrap;
            transition: background-color 0.2s ease, color 0.25s ease;
        }
        .style-dropdown-trigger:hover,
        .style-dropdown.is-open .style-dropdown-trigger {
            background: var(--km-item-hover);
        }
        .style-dropdown-trigger:focus-visible {
            outline: 2px solid var(--km-accent);
            outline-offset: 2px;
        }
        .style-swatch {
            width: 14px;
            height: 14px;
            border-radius: 50%;
            flex-shrink: 0;
            display: inline-block;
            box-shadow: 0 0 0 1px rgba(20, 24, 28, 0.24), inset 0 0 0 0.5px rgba(255, 255, 255, 0.45);
        }
        body[data-dark="true"] .style-swatch {
            box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3), inset 0 0 0 0.5px rgba(255, 255, 255, 0.16);
        }
        .style-swatch-option {
            width: 16px;
            height: 16px;
        }
        .style-dropdown-label {
            line-height: 1.2;
            white-space: nowrap;
        }
        .style-dropdown-chevron {
            color: var(--km-text-muted);
            flex-shrink: 0;
            transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), color 0.2s ease;
        }
        .style-dropdown.is-open .style-dropdown-chevron {
            transform: rotate(180deg);
            color: var(--km-accent);
        }
        .style-dropdown-menu {
            position: absolute;
            top: calc(100% + 10px);
            right: 0;
            min-width: 248px;
            max-width: calc(100vw - 40px);
            max-height: min(380px, calc(100vh - 96px));
            overflow-y: auto;
            box-sizing: border-box;
            padding: 6px;
            border-radius: 14px;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid var(--km-glass-border);
            box-shadow: 0 14px 36px rgba(15, 23, 42, 0.16), 0 2px 8px rgba(15, 23, 42, 0.08);
            display: flex;
            flex-direction: column;
            gap: 2px;
            z-index: 1030;
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transform: translateY(-6px) scale(0.98);
            transform-origin: top right;
            transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.16s, background-color 0.25s ease, border-color 0.25s ease;
        }
        body[data-dark="true"] .style-dropdown-menu {
            box-shadow: 0 16px 40px rgba(0, 0, 0, 0.52), 0 2px 10px rgba(0, 0, 0, 0.32);
        }
        .style-dropdown.is-open .style-dropdown-menu {
            opacity: 1;
            visibility: visible;
            pointer-events: auto;
            transform: translateY(0) scale(1);
            transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s, background-color 0.25s ease, border-color 0.25s ease;
        }
        .style-dropdown-menu::-webkit-scrollbar {
            width: 4px;
        }
        .style-dropdown-menu::-webkit-scrollbar-thumb {
            background: var(--km-scrollbar);
            border-radius: 4px;
        }
        .style-dropdown-option {
            width: 100%;
            box-sizing: border-box;
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 8px 10px;
            border: 1px solid transparent;
            outline: none;
            border-radius: 10px;
            background: transparent;
            color: var(--km-text);
            font-family: inherit;
            text-align: left;
            cursor: pointer;
            transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
        }
        .style-dropdown-option:hover {
            background: var(--km-item-hover);
        }
        .style-dropdown-option:focus-visible {
            background: var(--km-item-hover);
            border-color: var(--km-accent);
        }
        .style-dropdown-option.is-selected {
            background: var(--km-accent-soft);
            border-color: var(--km-accent-border);
        }
        .style-dropdown-option.is-selected:focus-visible {
            border-color: var(--km-accent);
        }
        .style-option-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
            flex: 1;
            min-width: 0;
        }
        .style-option-primary {
            font-size: 12px;
            font-weight: 600;
            line-height: 1.25;
            color: var(--km-text);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .style-option-sub {
            font-size: 10px;
            line-height: 1.2;
            letter-spacing: 0.25px;
            color: var(--km-text-muted);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .style-option-check {
            flex-shrink: 0;
            color: var(--km-accent);
            opacity: 0;
            transition: opacity 0.15s ease;
        }
        .style-dropdown-option.is-selected .style-option-check {
            opacity: 1;
        }
        .stamp-box {
            border: 1.5px solid var(--km-accent);
            color: var(--km-accent);
            padding: 1px 4px;
            font-weight: 700;
            border-radius: 2px;
            background: var(--km-glass-bg-strong);
            font-size: 10px;
        }
        .peak-pill-card {
            display: inline-flex;
            align-items: center;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(8px);
            -webkit-backdrop-filter: blur(8px);
            border: 1px solid var(--km-glass-border);
            border-radius: 20px;
            padding: 3px 10px 3px 8px;
            box-shadow: var(--km-glass-shadow);
            pointer-events: none;
            user-select: none;
            white-space: nowrap;
        }
        .peak-domain-name {
            font-weight: 700;
            font-size: 12px;
            letter-spacing: 1.2px;
            color: var(--km-text);
        }
        #peak-leaders-layer {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 25;
            overflow: visible;
        }
        #peak-badges-layer {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 30;
            overflow: hidden;
        }
        #search-rank-layer {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
            z-index: 35;
            overflow: hidden;
        }
        .km-search-rank-badge {
            position: absolute;
            left: 0;
            top: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 24px;
            height: 19px;
            padding: 0 6px;
            box-sizing: border-box;
            border-radius: 999px;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            border: 1.25px solid var(--km-accent-border);
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
            color: var(--km-accent);
            font-family: 'JetBrains Mono', 'Inter', monospace;
            font-size: 10.5px;
            font-weight: 700;
            font-variant-numeric: tabular-nums;
            line-height: 1;
            letter-spacing: 0.01em;
            white-space: nowrap;
            pointer-events: auto;
            cursor: pointer;
            transform: translate3d(-9999px, -9999px, 0);
            transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
            will-change: transform;
            z-index: 1;
            user-select: none;
        }
        .km-search-rank-badge:hover {
            border-color: var(--km-accent);
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
            z-index: 8;
        }
        .km-search-rank-badge.is-selected {
            background: var(--km-accent);
            color: var(--km-accent-fg);
            border: 1.5px solid #FFFFFF;
            box-shadow: 0 0 0 2px var(--km-accent-soft), 0 4px 14px rgba(0, 0, 0, 0.32);
            z-index: 10;
        }
        .km-search-rank-badge.is-offscreen {
            visibility: hidden;
            opacity: 0 !important;
            pointer-events: none !important;
            transition: none !important;
        }
        .km-peak-badge {
            position: absolute;
            left: 0;
            top: 0;
            display: inline-flex;
            align-items: center;
            gap: 7px;
            padding: 4px 11px 4px 6px;
            border-radius: 999px;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            border: 1px solid var(--km-glass-border);
            box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
            color: var(--km-text);
            font-family: var(--km-font);
            font-size: 12px;
            line-height: 1;
            white-space: nowrap;
            pointer-events: auto;
            cursor: pointer;
            transform: translate3d(-9999px, -9999px, 0);
            transition: opacity 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
            will-change: transform;
        }
        .km-peak-badge:hover {
            border-color: var(--km-accent);
            box-shadow: 0 6px 22px rgba(0, 0, 0, 0.22);
            z-index: 40;
        }
        .km-peak-marker {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            line-height: 1;
            font-size: 10px;
            font-weight: 700;
            box-sizing: border-box;
        }
        .km-peak-label {
            display: inline-flex;
            align-items: center;
            line-height: 1.15;
            font-size: 12px;
            font-weight: 600;
            letter-spacing: 0.08em;
            color: var(--km-text);
            transform: translateY(0.5px);
        }
        .km-peak-badge[data-badge-type="stamp"] {
            border-radius: 4px;
            padding: 4px 11px 4px 5px;
            background: rgba(248, 244, 236, 0.9);
            border-color: rgba(158, 42, 43, 0.28);
            box-shadow: 0 3px 12px rgba(28, 35, 33, 0.12);
        }
        .km-peak-badge[data-badge-type="stamp"] .km-peak-marker {
            min-width: 19px;
            height: 19px;
            padding: 0 4px;
            border: 1.5px solid var(--km-accent);
            border-radius: 2px;
            color: var(--km-accent);
            background: rgba(158, 42, 43, 0.07);
            font-size: 11px;
        }
        .km-peak-badge[data-badge-type="stamp"] .km-peak-label {
            letter-spacing: 0.14em;
            font-weight: 700;
            transform: translateY(0px);
        }
        .km-peak-badge[data-badge-type="swiss_box"] {
            border-radius: 2px;
            padding: 3px 11px 3px 3px;
            background: rgba(255, 255, 255, 0.94);
            border: 1px solid rgba(17, 17, 17, 0.16);
            box-shadow: 0 3px 10px rgba(0, 0, 0, 0.08);
        }
        .km-peak-badge[data-badge-type="swiss_box"] .km-peak-marker {
            height: 20px;
            min-width: 22px;
            padding: 0 5px;
            border-radius: 1px;
            background: var(--km-accent);
            color: #FFFFFF;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.04em;
        }
        .km-peak-badge[data-badge-type="swiss_box"] .km-peak-label {
            font-weight: 700;
            letter-spacing: 0.09em;
            color: #111111;
            transform: translateY(-0.5px);
        }
        .km-peak-badge[data-badge-type="crosshair"] {
            border-radius: 2px;
            padding: 4px 11px 4px 6px;
            background: rgba(7, 21, 38, 0.86);
            border: 1px solid rgba(120, 184, 240, 0.36);
            box-shadow: 0 0 0 1px rgba(0, 229, 255, 0.08), 0 6px 18px rgba(0, 0, 0, 0.35);
            position: absolute;
        }
        .km-peak-badge[data-badge-type="crosshair"]::before,
        .km-peak-badge[data-badge-type="crosshair"]::after {
            content: "";
            position: absolute;
            width: 6px;
            height: 6px;
            border-color: var(--km-accent);
            border-style: solid;
            pointer-events: none;
        }
        .km-peak-badge[data-badge-type="crosshair"]::before {
            top: -1px;
            left: -1px;
            border-width: 1.5px 0 0 1.5px;
        }
        .km-peak-badge[data-badge-type="crosshair"]::after {
            right: -1px;
            bottom: -1px;
            border-width: 0 1.5px 1.5px 0;
        }
        .km-peak-badge[data-badge-type="crosshair"] .km-peak-marker {
            height: 18px;
            padding: 0 5px;
            border: 1px solid rgba(0, 229, 255, 0.65);
            background: rgba(0, 229, 255, 0.12);
            color: var(--km-accent);
            font-family: 'JetBrains Mono', 'SF Mono', 'Consolas', monospace;
            font-size: 9.5px;
            letter-spacing: 0.04em;
        }
        .km-peak-badge[data-badge-type="crosshair"] .km-peak-label {
            letter-spacing: 0.08em;
            color: #E2F1FF;
            font-size: 11.5px;
        }
        .km-peak-badge[data-badge-type="star"] {
            border-radius: 999px;
            padding: 4px 12px 4px 8px;
            background: rgba(16, 8, 28, 0.86);
            border: 1px solid rgba(192, 132, 252, 0.34);
            box-shadow: 0 0 16px rgba(192, 132, 252, 0.18), 0 6px 18px rgba(0, 0, 0, 0.42);
        }
        .km-peak-badge[data-badge-type="star"] .km-peak-marker {
            color: var(--km-accent);
            text-shadow: 0 0 8px rgba(244, 63, 94, 0.72);
            font-size: 10px;
            letter-spacing: 0.04em;
            gap: 3px;
        }
        .km-peak-badge[data-badge-type="star"] .km-peak-label {
            color: #F3E8FF;
            letter-spacing: 0.1em;
        }
        .km-peak-badge[data-badge-type="zen_circle"] {
            border-radius: 999px;
            padding: 4px 12px 4px 5px;
            background: rgba(249, 247, 239, 0.92);
            border: 1px solid rgba(78, 110, 88, 0.28);
            box-shadow: 0 3px 12px rgba(36, 51, 40, 0.1);
        }
        .km-peak-badge[data-badge-type="zen_circle"] .km-peak-marker {
            width: 20px;
            height: 20px;
            border-radius: 50%;
            border: 1.2px solid var(--km-secondary);
            color: var(--km-secondary);
            background: rgba(78, 110, 88, 0.08);
            font-size: 10px;
        }
        .km-peak-badge[data-badge-type="zen_circle"] .km-peak-label {
            letter-spacing: 0.12em;
            color: #243328;
        }
        .km-peak-badge[data-badge-type="roman_circle"] {
            border-radius: 6px;
            padding: 4px 12px 4px 5px;
            background: rgba(248, 241, 224, 0.92);
            border: 1px solid rgba(150, 90, 40, 0.34);
            box-shadow: 0 3px 12px rgba(78, 52, 46, 0.14);
        }
        .km-peak-badge[data-badge-type="roman_circle"] .km-peak-marker {
            min-width: 24px;
            height: 24px;
            padding: 0 5px;
            border-radius: 50%;
            border: 1px solid var(--km-accent);
            box-shadow: inset 0 0 0 1.5px rgba(248, 241, 224, 0.92), inset 0 0 0 2.5px rgba(150, 90, 40, 0.36);
            color: var(--km-accent);
            font-size: 9px;
            letter-spacing: 0.01em;
        }
        .km-peak-badge[data-badge-type="roman_circle"] .km-peak-label {
            letter-spacing: 0.1em;
            color: #4E342E;
        }
        .km-peak-badge[data-badge-type="hud_dot"] {
            border-radius: 999px;
            padding: 4px 12px 4px 9px;
            background: rgba(10, 14, 22, 0.86);
            border: 1px solid rgba(148, 163, 184, 0.28);
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
        }
        .km-peak-badge[data-badge-type="hud_dot"] .km-peak-marker {
            gap: 5px;
            color: var(--km-accent);
            font-family: 'Inter', monospace;
            font-size: 10px;
            letter-spacing: 0.06em;
        }
        .km-peak-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: var(--km-accent);
            box-shadow: 0 0 8px var(--km-accent);
            flex-shrink: 0;
        }
        .km-peak-badge[data-badge-type="hud_dot"] .km-peak-label {
            color: #F8FAFC;
            letter-spacing: 0.08em;
        }
        .km-peak-badge.is-hidden {
            opacity: 0;
            pointer-events: none;
        }
        .km-peak-badge.is-offscreen {
            visibility: hidden;
            opacity: 0 !important;
            pointer-events: none !important;
            transition: none !important;
        }
        #radar-hud {
            position: absolute;
            top: 76px;
            right: 32px;
            bottom: auto;
            left: auto;
            z-index: 1000;
            width: 316px;
            max-width: calc(100vw - 64px);
            max-height: calc(100vh - 168px);
            box-sizing: border-box;
            background: var(--km-glass-bg-strong);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid var(--km-glass-border);
            border-radius: 16px;
            padding: 14px 16px;
            box-shadow: var(--km-glass-shadow);
            font-size: 12px;
            color: var(--km-text);
            display: none;
            flex-direction: column;
            gap: 10px;
            transition: background-color 0.3s ease, border-color 0.3s ease, color 0.3s ease, opacity 0.25s ease, transform 0.25s ease;
            transform: translateX(8px);
            opacity: 0;
            pointer-events: auto;
        }
        #radar-hud.active {
            display: flex;
            opacity: 1;
            transform: translateX(0);
        }
        #radar-hud.is-dragging {
            transition: none;
            z-index: 1015;
        }
        #radar-hud.is-dragging .hud-header {
            cursor: grabbing;
        }
        .hud-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-weight: 700;
            font-size: 13px;
            letter-spacing: 0.4px;
            border-bottom: 1px solid var(--km-divider);
            padding-bottom: 8px;
            cursor: grab;
            user-select: none;
            touch-action: none;
            flex-shrink: 0;
        }
        .hud-drag-grip {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            color: var(--km-text-faint);
            flex-shrink: 0;
            opacity: 0.72;
            transition: color 0.2s ease, opacity 0.2s ease;
        }
        .hud-header:hover .hud-drag-grip {
            color: var(--km-text-muted);
            opacity: 1;
        }
        .hud-header-title {
            display: flex;
            align-items: center;
            gap: 6px;
            flex: 1;
            min-width: 0;
            overflow: hidden;
        }
        #hud-note-title {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .hud-close-btn {
            background: transparent;
            border: none;
            cursor: pointer;
            font-size: 13px;
            color: var(--km-text-muted);
            padding: 3px 6px;
            border-radius: 6px;
            flex-shrink: 0;
            transition: color 0.2s ease, background-color 0.2s ease;
        }
        .hud-close-btn:hover {
            color: var(--km-text);
            background: var(--km-item-hover);
        }
        .hud-body {
            display: flex;
            flex-direction: column;
            gap: 10px;
            line-height: 1.45;
            overflow-y: auto;
            flex: 1;
            min-height: 0;
            padding-right: 2px;
        }
        .hud-row {
            display: flex;
            align-items: baseline;
            gap: 6px;
        }
        .hud-label {
            font-size: 11px;
            color: var(--km-text-muted);
            flex-shrink: 0;
        }
        .hud-value {
            font-weight: 600;
            color: var(--km-accent);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .hud-section {
            display: flex;
            flex-direction: column;
            gap: 5px;
        }
        .hud-section-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
        }
        .hud-section-title {
            font-size: 11px;
            font-weight: 600;
            color: var(--km-text);
            opacity: 0.9;
            display: flex;
            align-items: center;
            gap: 4px;
        }
        .hud-section-badge {
            font-size: 10px;
            color: var(--km-text-faint);
            font-family: monospace;
        }
        .hud-neighbors-list,
        .hud-wikilinks-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .hud-wikilinks-list {
            max-height: 120px;
            overflow-y: auto;
            padding-right: 2px;
        }
        .hud-neighbor-item,
        .hud-link-item {
            display: flex;
            align-items: center;
            justify-content: space-between;
            background: var(--km-item-bg);
            border: 1px solid transparent;
            border-radius: 7px;
            padding: 5px 8px;
            cursor: pointer;
            transition: background-color 0.2s ease, border-color 0.2s ease, transform 0.15s ease;
            text-decoration: none;
            color: var(--km-text);
        }
        .hud-neighbor-item:hover,
        .hud-link-item:hover {
            background: var(--km-item-hover);
            border-color: var(--km-glass-border);
            transform: translateX(2px);
        }
        .hud-neighbor-title,
        .hud-link-title {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 11px;
            flex: 1;
        }
        .hud-neighbor-dist {
            font-size: 10px;
            color: var(--km-text-faint);
            font-family: monospace;
            margin-left: 6px;
            flex-shrink: 0;
        }
        .hud-link-badge {
            font-size: 10px;
            padding: 1px 6px;
            border-radius: 4px;
            margin-left: 6px;
            flex-shrink: 0;
            font-weight: 500;
        }
        .hud-link-out {
            color: var(--km-link-out-fg);
            background: var(--km-link-out-bg);
        }
        .hud-link-in {
            color: var(--km-link-in-fg);
            background: var(--km-link-in-bg);
        }
        .hud-link-bi {
            color: var(--km-link-bi-fg);
            background: var(--km-link-bi-bg);
        }
        .hud-empty-hint {
            font-size: 10px;
            color: var(--km-text-faint);
            padding: 4px 6px;
            font-style: italic;
        }
        #time-slider-capsule {
            position: absolute;
            top: 24px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 1000;
            display: flex;
            align-items: center;
            background: var(--km-glass-bg);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid var(--km-glass-border);
            border-radius: 999px;
            padding: 5px 12px 5px 6px;
            max-width: 460px;
            overflow: hidden;
            color: var(--km-text);
            box-shadow: var(--km-glass-shadow);
            transition: background-color 0.3s ease, border-color 0.3s ease, padding 0.28s cubic-bezier(0.16, 1, 0.3, 1), gap 0.28s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s ease;
            user-select: none;
            gap: 8px;
        }
        #time-slider-capsule.minimized {
            padding: 5px;
            gap: 0;
        }
        .time-capsule-toggle {
            background: transparent;
            border: none;
            cursor: pointer;
            color: var(--km-text);
            font-size: 14px;
            width: 30px;
            height: 30px;
            padding: 0;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            opacity: 0.85;
            transition: transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, color 0.2s ease;
        }
        .time-capsule-toggle:hover {
            opacity: 1;
            background: var(--km-item-hover);
            transform: scale(1.06);
        }
        #time-slider-capsule:not(.minimized) .time-capsule-toggle {
            color: var(--km-accent);
            background: var(--km-accent-soft);
            opacity: 1;
        }
        .time-capsule-body {
            display: flex;
            align-items: center;
            gap: 12px;
            max-width: 410px;
            opacity: 1;
            overflow: hidden;
            transition: max-width 0.32s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
        }
        #time-slider-capsule.minimized .time-capsule-body {
            max-width: 0;
            opacity: 0;
            pointer-events: none;
        }
        .time-btn {
            background: var(--km-control-bg);
            border: 1px solid var(--km-control-border);
            color: var(--km-text);
            border-radius: 50%;
            width: 30px;
            height: 30px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            font-size: 12px;
            transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease, transform 0.18s ease;
            flex-shrink: 0;
        }
        .time-btn:hover {
            background: var(--km-accent);
            color: var(--km-accent-fg);
            border-color: var(--km-accent);
            transform: scale(1.05);
        }
        .time-reset-btn {
            border-radius: 999px;
            width: auto;
            height: 28px;
            padding: 0 11px;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.4px;
        }
        .time-center-block {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 240px;
        }
        .time-header-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            font-size: 11px;
            line-height: 1.2;
            color: var(--km-text);
        }
        .time-date-text {
            font-weight: 600;
            letter-spacing: 0.4px;
        }
        .time-badge {
            font-size: 10px;
            color: var(--km-text-muted);
            font-family: monospace;
        }
        .time-track-wrapper {
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .time-bound-label {
            font-size: 9px;
            color: var(--km-text-faint);
            font-family: monospace;
            white-space: nowrap;
        }
        .time-slider {
            -webkit-appearance: none;
            appearance: none;
            width: 100%;
            height: 4px;
            border-radius: 2px;
            background: var(--km-divider);
            outline: none;
            cursor: pointer;
            transition: background-color 0.2s ease;
        }
        .time-slider::-webkit-slider-thumb {
            -webkit-appearance: none;
            appearance: none;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background: var(--km-accent);
            border: 2px solid var(--km-thumb-border);
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
            cursor: pointer;
            transition: transform 0.15s ease, background-color 0.2s ease;
        }
        .time-slider::-webkit-slider-thumb:hover {
            transform: scale(1.22);
        }
        #folder-filter-bar {
            position: absolute;
            bottom: 20px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 950;
            display: flex;
            align-items: center;
            gap: 4px;
            max-width: calc(100vw - 40px);
            overflow-x: auto;
            scrollbar-width: none;
            background: var(--km-glass-bg);
            backdrop-filter: blur(18px);
            -webkit-backdrop-filter: blur(18px);
            border: 1px solid var(--km-glass-border);
            border-radius: 999px;
            padding: 5px 8px;
            box-shadow: var(--km-glass-shadow);
            transition: background-color 0.3s ease, border-color 0.3s ease;
        }
        #folder-filter-bar::-webkit-scrollbar {
            display: none;
        }
        .folder-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 11px;
            border-radius: 999px;
            border: 1px solid transparent;
            background: transparent;
            color: var(--km-text);
            font-family: inherit;
            font-size: 11.5px;
            font-weight: 500;
            line-height: 1;
            white-space: nowrap;
            cursor: pointer;
            flex-shrink: 0;
            transition: background-color 0.2s ease, border-color 0.2s ease, opacity 0.2s ease, color 0.2s ease;
        }
        .folder-pill:hover {
            background: var(--km-item-hover);
        }
        .folder-pill.is-isolated {
            background: var(--km-accent-soft);
            border-color: var(--km-accent-border);
        }
        .folder-pill.is-hidden {
            opacity: 0.38;
        }
        .folder-pill.is-hidden .folder-pill-name {
            text-decoration: line-through;
        }
        .folder-pill-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            flex-shrink: 0;
            box-shadow: 0 0 0 1px rgba(128, 128, 128, 0.28);
        }
        .folder-pill-name {
            line-height: 1.15;
        }
        .folder-pill-count {
            font-size: 10px;
            font-family: 'JetBrains Mono', monospace;
            color: var(--km-text-faint);
            line-height: 1;
        }
        @media (max-width: 1020px) {
            #brand-container {
                top: 18px;
                left: 20px;
                max-width: calc(100vw - 410px);
            }
            #brand {
                font-size: 13px;
                letter-spacing: 3px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            #brand-sub {
                font-size: 8.5px;
                letter-spacing: 1.5px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            #search-capsule-container {
                top: 62px;
                left: 20px;
            }
            #search-capsule {
                width: 212px;
            }
            #style-switcher-capsule {
                top: 16px;
                right: 20px;
                padding: 4px 8px;
                gap: 5px;
            }
            .style-dropdown-trigger {
                height: 26px;
                padding: 0 6px 0 5px;
                gap: 5px;
                font-size: 11px;
            }
            .style-dropdown-label {
                max-width: 96px;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .style-dropdown-menu {
                top: calc(100% + 8px);
                right: 0;
                min-width: 224px;
                max-width: calc(100vw - 40px);
            }
            #time-slider-capsule {
                top: 62px;
                left: auto;
                right: 20px;
                transform: none;
            }
            #time-slider-capsule:not(.minimized) {
                top: 62px;
                left: auto;
                right: 20px;
                transform: none;
                max-width: calc(100vw - 264px);
            }
            #time-slider-capsule:not(.minimized) .time-center-block {
                min-width: 164px;
            }
            #radar-hud {
                top: 112px;
                right: 20px;
                left: auto;
                bottom: auto;
                width: min(316px, calc(100vw - 40px));
                max-height: calc(100vh - 188px);
            }
            #folder-filter-bar {
                bottom: 16px;
                padding: 4px 6px;
            }
            .folder-pill {
                padding: 4px 9px;
                font-size: 11px;
            }
        }
    `;
}
