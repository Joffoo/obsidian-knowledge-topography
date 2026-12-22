import { ThemeConfig } from "../types";

export const THEMES: Record<string, ThemeConfig> = {
	shanshui: {
		id: "shanshui",
		name: "宋代青绿山水 (Shanshui)",
		bgColor: "#ECE7DE",
		inkColor: "#1C2321",
		secondaryColor: "#5C6764",
		accentColor: "#9E2A2B",
		contourLevels: 28,
		contourAlpha: 0.65,
		contourLineAlpha: 0.28,
		contourLineWidth: 0.5,
		contourLineColorRgb: "28, 35, 33",
		majorContourEvery: 5,
		majorContourWidth: 0.95,
		majorContourAlpha: 0.38,
		minorContourWidth: 0.42,
		minorContourAlpha: 0.14,
		hillshadeStrength: 0.28,
		paperTextureOpacity: 0.045,
		cmapColors: ["#ECE7DE", "#A3C1AD", "#5B8A72", "#235789", "#1C2321"],
		plotlyColorscale: [
			[0.0, "rgba(236, 231, 222, 0.0)"],
			[0.12, "rgba(214, 222, 214, 0.32)"],
			[0.36, "rgba(163, 193, 173, 0.48)"],
			[0.64, "rgba(91, 138, 114, 0.62)"],
			[0.86, "rgba(44, 96, 128, 0.72)"],
			[1.0, "rgba(32, 62, 74, 0.78)"]
		],
		scatterPalette: [
			"#9E2A2B", "#235789", "#3B6E59", "#C4843E", "#774936",
			"#3A5A40", "#6A4C93", "#1982C4", "#5F8D29", "#C9404A",
			"#B56B45", "#463F3A", "#2E4057", "#6B5CA5", "#9B6D2E"
		],
		scatterEdgeColor: "#FBF8F1",
		fontFamily: "'Songti SC', 'STSong', 'Noto Serif SC', 'SimSun', serif",
		peakMarkers: ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"],
		peakBadgeType: "stamp",
		brandTitleFormat: "{vault_name} · 知识千里江山图",
		brandSubtitle: "高维语义叠嶂 · 文人界画图卷",
		htmlCustomCss: `
			#brand {
				letter-spacing: 7px;
				font-family: 'Songti SC', 'STSong', 'Noto Serif SC', 'SimSun', serif;
				font-weight: 600;
				color: rgba(28, 35, 33, 0.82);
			}
		`,
		isDark: false,
	},
	blueprint: {
		id: "blueprint",
		name: "普鲁士工程蓝图 (Blueprint)",
		bgColor: "#0A192F",
		inkColor: "#E2F1FF",
		secondaryColor: "#78B8F0",
		accentColor: "#00E5FF",
		contourLevels: 26,
		contourAlpha: 0.7,
		contourLineAlpha: 0.28,
		contourLineWidth: 0.55,
		contourLineColorRgb: "148, 214, 255",
		majorContourEvery: 5,
		majorContourWidth: 1.0,
		majorContourAlpha: 0.42,
		minorContourWidth: 0.42,
		minorContourAlpha: 0.14,
		hillshadeStrength: 0.3,
		paperTextureOpacity: 0,
		cmapColors: ["#071526", "#133E68", "#0E7490", "#06B6D4", "#CFEFFF"],
		plotlyColorscale: [
			[0.0, "rgba(10, 25, 47, 0.0)"],
			[0.15, "rgba(19, 62, 104, 0.36)"],
			[0.42, "rgba(14, 116, 144, 0.56)"],
			[0.72, "rgba(6, 182, 212, 0.72)"],
			[1.0, "rgba(186, 234, 255, 0.84)"]
		],
		scatterPalette: [
			"#00F0FF", "#60A5FA", "#34D399", "#FBBF24", "#F472B6",
			"#A78BFA", "#FB7185", "#38BDF8", "#2DD4BF", "#FDE047",
			"#E2E8F0", "#818CF8", "#C084FC", "#4ADE80", "#F87171"
		],
		scatterEdgeColor: "#071526",
		fontFamily: "'JetBrains Mono', 'SF Mono', 'Consolas', monospace",
		peakMarkers: [
			"SEC-01", "SEC-02", "SEC-03", "SEC-04", "SEC-05",
			"SEC-06", "SEC-07", "SEC-08", "SEC-09", "SEC-10"
		],
		peakBadgeType: "crosshair",
		brandTitleFormat: "{vault_name} // SYSTEM SCHEMATIC",
		brandSubtitle: "TOPOLOGICAL DENSITY MAP · SPECIFICATION V2.0",
		htmlCustomCss: `
			body::before {
				content: "";
				position: absolute;
				top: 0; left: 0; width: 100vw; height: 100vh;
				background-image:
					linear-gradient(rgba(148, 214, 255, 0.04) 1px, transparent 1px),
					linear-gradient(90deg, rgba(148, 214, 255, 0.04) 1px, transparent 1px);
				background-size: 32px 32px;
				pointer-events: none;
				z-index: 4;
			}
			#brand {
				letter-spacing: 5px;
				font-family: 'JetBrains Mono', 'Consolas', monospace;
				font-size: 14px;
				color: #82C5F8;
				opacity: 0.92;
			}
		`,
		hasGridPattern: true,
		isDark: true,
	},
	stellar: {
		id: "stellar",
		name: "深空韦伯星云 (Stellar)",
		bgColor: "#040208",
		inkColor: "#F3E8FF",
		secondaryColor: "#C084FC",
		accentColor: "#F43F5E",
		contourLevels: 26,
		contourAlpha: 0.7,
		contourLineAlpha: 0.24,
		contourLineWidth: 0.45,
		contourLineColorRgb: "233, 213, 255",
		majorContourEvery: 5,
		majorContourWidth: 0.9,
		majorContourAlpha: 0.34,
		minorContourWidth: 0.38,
		minorContourAlpha: 0.11,
		hillshadeStrength: 0.26,
		paperTextureOpacity: 0,
		cmapColors: ["#0A0612", "#3B0764", "#831843", "#DB2777", "#FDE68A"],
		plotlyColorscale: [
			[0.0, "rgba(4, 2, 8, 0.0)"],
			[0.15, "rgba(59, 7, 100, 0.35)"],
			[0.45, "rgba(131, 24, 67, 0.56)"],
			[0.76, "rgba(219, 39, 119, 0.70)"],
			[1.0, "rgba(253, 230, 138, 0.84)"]
		],
		scatterPalette: [
			"#38BDF8", "#818CF8", "#E879F9", "#FB7185", "#FB923C",
			"#FDE047", "#A78BFA", "#2DD4BF", "#4ADE80", "#F472B6",
			"#E0E7FF", "#C084FC", "#F43F5E", "#34D399", "#60A5FA"
		],
		scatterEdgeColor: "#0A0612",
		fontFamily: "'Inter', 'Space Grotesk', -apple-system, sans-serif",
		peakMarkers: [
			"α-ORI", "β-CYG", "γ-CAS", "δ-SCO", "ε-PEG",
			"ζ-TAU", "η-UMA", "θ-AUR", "ι-LEO", "κ-AQL"
		],
		peakBadgeType: "star",
		brandTitleFormat: "{vault_name} // CELESTIAL DEEP FIELD",
		brandSubtitle: "INTERSTELLAR SEMANTIC NEBULA SURVEY",
		htmlCustomCss: `
			#brand {
				letter-spacing: 6px;
				font-family: 'Inter', -apple-system, sans-serif;
				font-weight: 300;
				color: #D8B4FE;
				opacity: 0.88;
				text-shadow: 0 0 12px rgba(192, 132, 252, 0.35);
			}
		`,
		isDark: true,
	},
	swiss: {
		id: "swiss",
		name: "瑞士国际主义 (Swiss Minimal)",
		bgColor: "#F8F8F8",
		inkColor: "#111111",
		secondaryColor: "#525252",
		accentColor: "#E60000",
		contourLevels: 22,
		contourAlpha: 0.65,
		contourLineAlpha: 0.32,
		contourLineWidth: 0.55,
		contourLineColorRgb: "17, 17, 17",
		majorContourEvery: 4,
		majorContourWidth: 1.05,
		majorContourAlpha: 0.44,
		minorContourWidth: 0.45,
		minorContourAlpha: 0.14,
		hillshadeStrength: 0.3,
		paperTextureOpacity: 0,
		cmapColors: ["#F2F2F2", "#DFDFDF", "#C2C2C2", "#9F9F9F", "#7E7E7E"],
		plotlyColorscale: [
			[0.0, "rgba(248, 248, 248, 0.0)"],
			[0.15, "rgba(235, 235, 235, 0.32)"],
			[0.42, "rgba(208, 208, 208, 0.50)"],
			[0.72, "rgba(176, 176, 176, 0.64)"],
			[0.90, "rgba(148, 148, 148, 0.74)"],
			[1.0, "rgba(126, 126, 126, 0.80)"]
		],
		scatterPalette: [
			"#E60000", "#111111", "#2B5B84", "#4A4A4A", "#9E2A2B",
			"#262626", "#B30000", "#D63031", "#595959", "#333333",
			"#737373", "#1A1A1A", "#FF3838", "#666666", "#3D3D3D"
		],
		scatterEdgeColor: "#FFFFFF",
		fontFamily: "'Helvetica Neue', Arial, 'Inter', -apple-system, sans-serif",
		peakMarkers: ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"],
		peakBadgeType: "swiss_box",
		brandTitleFormat: "{vault_name} · KARTOGRAPHIE",
		brandSubtitle: "INTERNATIONALE TYPOGRAFIE & ORDNUNG",
		htmlCustomCss: `
			#brand {
				letter-spacing: 5px;
				font-family: 'Helvetica Neue', Arial, sans-serif;
				font-weight: 800;
				color: #111111;
				border-left: 3px solid #E60000;
				padding-left: 12px;
				opacity: 0.94;
			}
			#brand-sub {
				padding-left: 15px;
			}
		`,
		isDark: false,
	},
	matcha: {
		id: "matcha",
		name: "和纸苔藓若竹 (Matcha & Bamboo)",
		bgColor: "#F6F4EB",
		inkColor: "#243328",
		secondaryColor: "#4E6E58",
		accentColor: "#B86B35",
		contourLevels: 24,
		contourAlpha: 0.65,
		contourLineAlpha: 0.28,
		contourLineWidth: 0.45,
		contourLineColorRgb: "36, 51, 40",
		majorContourEvery: 5,
		majorContourWidth: 0.95,
		majorContourAlpha: 0.36,
		minorContourWidth: 0.4,
		minorContourAlpha: 0.13,
		hillshadeStrength: 0.26,
		paperTextureOpacity: 0.045,
		cmapColors: ["#E6EAE2", "#B5C6A8", "#7E997B", "#4F6B54", "#324938"],
		plotlyColorscale: [
			[0.0, "rgba(246, 244, 235, 0.0)"],
			[0.15, "rgba(226, 231, 222, 0.32)"],
			[0.42, "rgba(176, 195, 165, 0.48)"],
			[0.72, "rgba(112, 138, 111, 0.64)"],
			[1.0, "rgba(50, 73, 56, 0.78)"]
		],
		scatterPalette: [
			"#2D4739", "#B86B35", "#588157", "#8B4E3C", "#4A5759",
			"#606C38", "#BC6C25", "#3A5A40", "#6B705C", "#839788",
			"#735D78", "#9C6644", "#283618", "#5E6B5C", "#4D705F"
		],
		scatterEdgeColor: "#FBF9F2",
		fontFamily: "'Yu Mincho', 'Hiragino Mincho ProN', 'STSong', 'Noto Serif SC', serif",
		peakMarkers: ["壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖", "拾"],
		peakBadgeType: "zen_circle",
		brandTitleFormat: "{vault_name} · 知識の庭園",
		brandSubtitle: "ZEN GARDEN TOPOGRAPHY · 苔庭地勢図",
		htmlCustomCss: `
			#brand {
				letter-spacing: 7px;
				font-family: 'Yu Mincho', 'STSong', 'Noto Serif SC', serif;
				font-weight: 500;
				color: #243328;
				opacity: 0.86;
			}
		`,
		isDark: false,
	},
	davinci: {
		id: "davinci",
		name: "文艺复兴手稿 (Da Vinci)",
		bgColor: "#F4ECD8",
		inkColor: "#4E342E",
		secondaryColor: "#7E6053",
		accentColor: "#965A28",
		contourLevels: 24,
		contourAlpha: 0.62,
		contourLineAlpha: 0.3,
		contourLineWidth: 0.5,
		contourLineColorRgb: "78, 52, 46",
		majorContourEvery: 5,
		majorContourWidth: 0.95,
		majorContourAlpha: 0.4,
		minorContourWidth: 0.42,
		minorContourAlpha: 0.14,
		hillshadeStrength: 0.28,
		paperTextureOpacity: 0.052,
		cmapColors: ["#F4ECD8", "#EBDEC1", "#DCC394", "#B0804C", "#5C3B2C"],
		plotlyColorscale: [
			[0.0, "rgba(244, 236, 216, 0.0)"],
			[0.12, "rgba(235, 222, 193, 0.28)"],
			[0.35, "rgba(220, 195, 148, 0.46)"],
			[0.65, "rgba(176, 128, 76, 0.60)"],
			[0.88, "rgba(122, 79, 45, 0.72)"],
			[1.0, "rgba(92, 59, 44, 0.78)"]
		],
		scatterPalette: [
			"#8B4513", "#2F524B", "#A0522D", "#4E342E", "#556B2F",
			"#6B4E37", "#46637A", "#9E3A2B", "#6B8E23", "#7F5539",
			"#5F4B32", "#3A5A6B", "#7C4D25", "#5C4033", "#8A5A44"
		],
		scatterEdgeColor: "#FBF5E6",
		fontFamily: "'Times New Roman', 'Baskerville', 'STSong', 'Noto Serif SC', serif",
		peakMarkers: ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"],
		peakBadgeType: "roman_circle",
		brandTitleFormat: "{vault_name} CARTOGRAPHY",
		brandSubtitle: "RENAISSANCE CODEX & TOPOLOGY",
		htmlCustomCss: `
			#brand {
				letter-spacing: 8px;
				font-family: 'Times New Roman', 'Baskerville', 'STSong', serif;
				text-transform: uppercase;
				color: rgba(78, 52, 46, 0.86);
			}
		`,
		isDark: false,
	},
	contemporary: {
		id: "contemporary",
		name: "现代极夜深蓝 (Contemporary)",
		bgColor: "#05070B",
		inkColor: "#F8FAFC",
		secondaryColor: "#94A3B8",
		accentColor: "#00E5FF",
		contourLevels: 24,
		contourAlpha: 0.65,
		contourLineAlpha: 0.24,
		contourLineWidth: 0.5,
		contourLineColorRgb: "148, 224, 255",
		majorContourEvery: 5,
		majorContourWidth: 0.92,
		majorContourAlpha: 0.34,
		minorContourWidth: 0.38,
		minorContourAlpha: 0.11,
		hillshadeStrength: 0.28,
		paperTextureOpacity: 0,
		cmapColors: ["#08101E", "#0A3A78", "#008CE6", "#00D4FF"],
		plotlyColorscale: [
			[0.0, "rgba(5, 7, 11, 0.0)"],
			[0.15, "rgba(10, 34, 86, 0.34)"],
			[0.44, "rgba(0, 108, 214, 0.54)"],
			[0.75, "rgba(0, 178, 238, 0.68)"],
			[1.0, "rgba(102, 238, 255, 0.82)"]
		],
		scatterPalette: [
			"#38BDF8", "#818CF8", "#C084FC", "#F472B6", "#FB7185",
			"#34D399", "#4ADE80", "#A3E635", "#FACC15", "#FB923C",
			"#2DD4BF", "#60A5FA", "#A78BFA", "#E879F9", "#F43F5E"
		],
		scatterEdgeColor: "#05070B",
		fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
		peakMarkers: ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"],
		peakBadgeType: "hud_dot",
		brandTitleFormat: "{vault_name} CONTOUR",
		brandSubtitle: "SYNTHETIC RADAR & DENSITY ATLAS",
		htmlCustomCss: `
			#brand {
				letter-spacing: 10px;
				font-family: 'Inter', -apple-system, sans-serif;
				font-weight: 300;
				color: #F1F5F9;
				opacity: 0.82;
			}
		`,
		isDark: true,
	},
};

export function getTheme(id: string): ThemeConfig {
	return THEMES[id] || THEMES["shanshui"];
}
