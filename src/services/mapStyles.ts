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

	const lightTint =
		theme.id === "davinci"
			? "248, 241, 224"
			: theme.id === "shanshui"
			? "248, 245, 238"
			: theme.id === "matcha"
			? "249, 247, 239"
			: "255, 255, 255";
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
	const normalized =
		cleaned.length === 3
			? cleaned
					.split("")
					.map((ch) => ch + ch)
					.join("")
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
	const normalized =
		cleaned.length === 3
			? cleaned
					.split("")
					.map((ch) => ch + ch)
					.join("")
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
