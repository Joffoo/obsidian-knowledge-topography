import { getLanguage } from "obsidian";
import { LocaleMode } from "./types";

export function resolveLocale(mode: LocaleMode): "zh" | "en" {
	if (mode === "zh") return "zh";
	if (mode === "en") return "en";

	// Auto detection from Obsidian environment
	try {
		const lang = getLanguage();
		if (typeof lang === "string" && lang.toLowerCase().startsWith("zh")) {
			return "zh";
		}
	} catch {
		// Fallback
	}
	return "en";
}

export const STRINGS = {
	zh: {
		// Settings Tab
		settings_title: "知识地貌",
		lang_name: "界面语言",
		lang_desc: "选择插件显示的语言。",
		lang_auto: "自动跟随系统 (Auto)",
		lang_zh: "简体中文",
		lang_en: "English",

		// Section 1
		sec_engine: "测绘引擎",
		mode_name: "运行方式",
		mode_desc: "选择在本地设备运行或使用在线服务。",
		opt_local: "本地离线",
		opt_api: "在线服务",
		local_path_name: "模型路径",
		local_path_desc: "本地模型存放的文件夹完整路径。",
		local_path_holder: "如：D:/models/bge-m3",
		api_url_name: "服务地址",
		api_url_desc: "提供计算服务的网址，如 Ollama。",
		api_key_name: "访问密钥",
		api_key_desc: "服务商的 API Key，本地运行留空。",
		model_name: "模型名称",
		model_desc: "所选服务对应的模型代号。",

		// Section 2
		sec_peak: "山峰命名",
		sec_peak_desc: "用 AI 自动为各个知识山峰起名字。",
		llm_url_name: "服务地址",
		llm_url_desc: "用于山峰命名的 AI 接口网址。",
		llm_key_name: "访问密钥",
		llm_key_desc: "AI 服务的 API Key，本地可留空。",
		llm_model_name: "模型名称",
		llm_model_desc: "负责为山峰起名的对话模型代号。",
		test_name: "连接测试",
		test_desc: "检查 AI 服务是否可以正常连接。",
		test_btn: "测试连接",
		test_testing: "正在验证...",
		test_ok: "连接成功！模型响应: ",
		test_fail: "连接失败: ",

		// Section 3
		sec_scan: "收录范围",
		ignore_name: "排除目录",
		ignore_desc: "不用生成地图的文件夹，用逗号隔开。",
		ignore_holder: "如：Templates, Attachments",
		ignore_quick_add_name: "快速排除",
		ignore_quick_add_desc: "直接从库里选择要排除的文件夹。",
		ignore_quick_add_btn: "加入排除",
		ignore_added_notice: "已添加排除目录",
		ignore_already_exists: "已在排除列表中",
		strategy_name: "采样策略",
		strategy_desc: "单段截断更快、请求更少；章节分段聚合稍慢，但语义距离更精确（切换后自动重算缓存）。",
		strategy_single: "单段截断（速度优先）",
		strategy_pooling: "章节分段聚合（精度优先，推荐）",
		sample_name: "读取字数",
		sample_desc: "控制每篇笔记的结构化章节采样预算（默认 600，修改后将自动重算缓存）。",

		// Section 4
		sec_interaction: "动态交互",
		radar_toggle_name: "随选聚焦",
		radar_toggle_desc: "打开笔记时，地图自动找到并放大它。",
		time_slider_toggle_name: "时光演变",
		time_slider_toggle_desc: "在顶部展示时间轴，回放笔记生成历程。",
		time_field_name: "日期属性",
		time_field_desc: "填 date 等属性名，留空直接按创建时间。",
		default_view_mode_name: "默认视角",
		default_view_mode_desc: "打开地图时默认进入 2D 等高线或 3D 地形视角。",
		opt_view_2d: "2D 等高线",
		opt_view_25d: "3D 地形",
		default_wikilinks_name: "默认显示双链网络",
		default_wikilinks_desc: "打开地图时默认显示笔记之间的双链连线。",
		default_search_collapsed_name: "默认收起搜索框",
		default_search_collapsed_desc: "打开地图时将语义搜索框收起为图标按钮。",
		default_hud_hidden_name: "默认隐藏浮层工具",
		default_hud_hidden_desc: "打开地图时默认隐藏浮动控件，仅保留右上角恢复按钮。",

		// Section 5
		sec_data: "缓存数据",
		cache_precision_name: "缓存量化精度",
		cache_precision_desc: "Int8 将磁盘缓存压缩约 8 倍（5,000 篇 1536 维约 7.7 MB），检索精度几乎无损；Float16 为无损半精度（约 15.4 MB）。切换后将在下次建图或保存缓存时生效。",
		cache_precision_int8: "Int8 量化（推荐，体积小）",
		cache_precision_float16: "Float16 半精度（无损，体积翻倍）",
		cache_name: "本地缓存",
		cache_desc: (n: number) => `已保存 ${n} 篇计算结果，改动时省时省力。`,
		cache_desc_unloaded: "尚未加载缓存索引，正在读取元数据...",
		clear_btn: "清空缓存",
		clear_notice: "已清空所有缓存，下次将完整重新计算。",
		notice_cache_auto_reset: "检测到向量模型变更或缓存维度异常，已自动重置缓存并全量重新测绘。",

		// View & Commands
		ribbon_tooltip: "打开地图",
		cmd_open: "打开地图",
		cmd_rebuild: "重新测绘",
		cmd_rebuild_full: "全量重排知识地图",
		cmd_locate: "定位笔记",
		notice_not_in_map: "当前笔记尚未收录于知识地貌中，请重新测绘地图。",
		hud_current_loc: "当前笔记",
		hud_peak_domain: "所在山脉",
		hud_neighbors: "相关笔记",
		empty_title: "尚未生成地貌",
		empty_desc: "轻点下方按钮，生成你的知识等高线地图。",
		btn_build: "生成地图",
		btn_cancel: "取消",
		err_title: "生成失败",
		btn_retry: "重新生成",
		notice_html_opened: "已在浏览器中打开知识地貌 HTML。",
		progress_unit: "篇",
		stage_scan: "读取笔记",
		stage_embed: "分析内容",
		stage_spatial: "绘制地势",
		stage_peaks: "山峰命名",
		local_runtime_checking: "正在检查本地 ONNX 运行时...",
		local_runtime_downloading: (file: string, index: number, total: number, mb: string) =>
			`正在按需下载本地运行时 (${index}/${total}): ${file} (${mb} MB)...`,
		local_runtime_ready: "本地 ONNX 运行时已就绪。",
		local_daemon_starting: "正在启动本地推理常驻引擎...",

		// Search
		search_placeholder: "输入内容语义寻山...",
		search_btn: "搜索",
		search_searching: "正在理解并寻山...",
		search_no_results: "未探寻到相关知识山峰",
		search_not_built: "请先生成地貌图后再搜索",
		search_cache_mismatch: "当前向量模型与地图缓存不一致，请先重新测绘地图后再搜索。",
		cmd_search: "在知识地貌中搜索",
		search_match: "匹配度",

		// Wikilinks Network
		wikilinks_btn: "显示双链网络",
		cmd_toggle_wikilinks: "切换双链网络连线",

		// Summit Naming & Streaming Diagnostics
		cmd_rename_summits: "仅重新命名山峰",
		notice_rename_requires_map: "请先生成知识地貌图，再重新命名山峰。",
		notice_busy: "知识地貌正在计算中，请稍候或先取消当前任务。",
		stage_rename_peaks: "山峰命名 · 独立刷新",
		llm_stage_connecting: "正在连接大模型服务...",
		llm_stage_fallback_transport: "检测到跨域限制，切换兼容模式请求大模型...",
		llm_stage_thinking: (model: string, chars: number, sec: number) =>
			`模型 ${model} 思考中（已生成 ${chars} 字 · ${sec}s）...`,
		llm_stage_generating: (model: string, chars: number, sec: number) =>
			`模型 ${model} 正在输出山峰命名（${chars} 字 · ${sec}s）...`,
		notice_rename_ok: (count: number, model: string, sec: string) =>
			`✅ 已更新 ${count} 座山峰命名（模型: ${model}，耗时 ${sec}s）。`,
		notice_rename_fallback: (reason: string) =>
			`⚠️ 山峰 AI 命名失败（${reason}），已使用本地兜底命名。`,
		notice_map_ok_llm_fallback: (count: number, reason: string) =>
			`⚠️ 地图已生成（收录 ${count} 篇），但山峰 AI 命名失败（${reason}），当前已使用本地兜底命名。`,
		notice_map_ok_llm_partial: (count: number, fallbackCount: number, reason: string) =>
			`⚠️ 地图已生成（收录 ${count} 篇），有 ${fallbackCount} 座山峰回退为本地命名（${reason}）。`,
		notice_map_ok_incremental: (count: number) =>
			`✅ 知识地图已增量更新！共收录 ${count} 篇笔记。`,
		notice_skipped_unreadable: (count: number) =>
			`（已跳过 ${count} 篇不可读或已删除笔记）`,
	},
	en: {
		// Settings Tab
		settings_title: "Knowledge Topography",
		lang_name: "Language",
		lang_desc: "Select display language for settings and UI.",
		lang_auto: "Auto (System Default)",
		lang_zh: "简体中文 (Chinese)",
		lang_en: "English",

		// Section 1
		sec_engine: "Mapping Engine",
		mode_name: "Run Mode",
		mode_desc: "Run locally on device or use online service.",
		opt_local: "Local Offline",
		opt_api: "Online Service",
		local_path_name: "Model Path",
		local_path_desc: "Full path to the local model folder.",
		local_path_holder: "e.g. D:/models/bge-m3",
		api_url_name: "Server URL",
		api_url_desc: "Service endpoint URL, e.g. Ollama.",
		api_key_name: "API Key",
		api_key_desc: "API key. Leave blank for local Ollama.",
		model_name: "Model Name",
		model_desc: "Model identifier for the selected service.",

		// Section 2
		sec_peak: "Summit Naming",
		sec_peak_desc: "Use AI to name topographic summits.",
		llm_url_name: "Server URL",
		llm_url_desc: "API endpoint URL for summit naming.",
		llm_key_name: "API Key",
		llm_key_desc: "API key for the chat model.",
		llm_model_name: "Model Name",
		llm_model_desc: "Model identifier for summit naming.",
		test_name: "Test Link",
		test_desc: "Verify if the AI connection works.",
		test_btn: "Test Link",
		test_testing: "Verifying...",
		test_ok: "Connected! Model response: ",
		test_fail: "Connection failed: ",

		// Section 3
		sec_scan: "Included Scope",
		ignore_name: "Exclude Folders",
		ignore_desc: "Folders to skip, separated by commas.",
		ignore_holder: "e.g. Templates, Attachments",
		ignore_quick_add_name: "Quick Exclude",
		ignore_quick_add_desc: "Pick a folder from vault to exclude.",
		ignore_quick_add_btn: "Exclude",
		ignore_added_notice: "Added to excluded folders",
		ignore_already_exists: "is already in the list",
		strategy_name: "Sampling Strategy",
		strategy_desc: "Head truncation is faster with fewer requests; Section Pooling is slower but yields more accurate semantic distances (switching resets cache).",
		strategy_single: "Head Truncation (Speed First)",
		strategy_pooling: "Section Pooling (Accuracy First, Recommended)",
		sample_name: "Sample Length",
		sample_desc: "Structured section sampling budget per note (default: 600; changing resets cache).",

		// Section 4
		sec_interaction: "Dynamic Interaction",
		radar_toggle_name: "Focus on Note",
		radar_toggle_desc: "Automatically pan and focus map on active note.",
		time_slider_toggle_name: "Timeline Slider",
		time_slider_toggle_desc: "Show interactive timeline slider at top.",
		time_field_name: "Date Property",
		time_field_desc: "Frontmatter key (e.g. date). Empty = file creation time.",
		default_view_mode_name: "Default View Mode",
		default_view_mode_desc: "Choose whether the map opens in 2D contour or 3D terrain mode.",
		opt_view_2d: "2D Contour",
		opt_view_25d: "3D Terrain",
		default_wikilinks_name: "Default Show Wikilinks",
		default_wikilinks_desc: "Show the wikilink network overlay by default when opening the map.",
		default_search_collapsed_name: "Default Collapse Search Box",
		default_search_collapsed_desc: "Minimize the semantic search capsule to an icon button on open.",
		default_hud_hidden_name: "Default Hide Floating Controls",
		default_hud_hidden_desc: "Hide floating HUD widgets on open, keeping only the top-right restore toggle.",

		// Section 5
		sec_data: "Cached Data",
		cache_precision_name: "Vector Cache Precision",
		cache_precision_desc: "Int8 shrinks disk cache by ~8× (~7.7 MB for 5,000 × 1536D) with near-identical recall; Float16 stores lossless half-precision (~15.4 MB). Applies on next map build or cache save.",
		cache_precision_int8: "Int8 Quantized (Recommended, Compact)",
		cache_precision_float16: "Float16 Half-Precision (Lossless, 2× Size)",
		cache_name: "Local Cache",
		cache_desc: (n: number) => `${n} notes cached. Skips re-computation.`,
		cache_desc_unloaded: "Cache index not yet loaded; reading metadata...",
		clear_btn: "Clear Cache",
		clear_notice: "Cleared all cache. Will re-analyze on next build.",
		notice_cache_auto_reset: "Embedding model change or cache mismatch detected; resetting cache for a clean rebuild.",

		// View & Commands
		ribbon_tooltip: "Open Map",
		cmd_open: "Open Map",
		cmd_rebuild: "Remap Topography",
		cmd_rebuild_full: "Rebuild & Re-layout Full Map",
		cmd_locate: "Locate Note",
		notice_not_in_map: "Note not found in the current topography map. Try rebuilding the map.",
		hud_current_loc: "Current Note",
		hud_peak_domain: "Summit Ridge",
		hud_neighbors: "Related Notes",
		empty_title: "Landscape Not Built",
		empty_desc: "Click below to render your notes as a topographic map.",
		btn_build: "Generate Map",
		btn_cancel: "Cancel",
		err_title: "Build Failed",
		btn_retry: "Try Again",
		notice_html_opened: "Opened topography HTML in browser.",
		progress_unit: "notes",
		stage_scan: "Reading Notes",
		stage_embed: "Analyzing Notes",
		stage_spatial: "Plotting Contours",
		stage_peaks: "Naming Summits",
		local_runtime_checking: "Checking local ONNX runtime...",
		local_runtime_downloading: (file: string, index: number, total: number, mb: string) =>
			`Downloading local runtime (${index}/${total}): ${file} (${mb} MB)...`,
		local_runtime_ready: "Local ONNX runtime is ready.",
		local_daemon_starting: "Starting local inference daemon...",

		// Search
		search_placeholder: "Search landscape semantically...",
		search_btn: "Search",
		search_searching: "Searching terrain...",
		search_no_results: "No relevant summits found",
		search_not_built: "Please build map first",
		search_cache_mismatch: "Current embedding model does not match cached map vectors. Please rebuild the map before searching.",
		cmd_search: "Search in Knowledge Topography",
		search_match: "Match",

		// Wikilinks Network
		wikilinks_btn: "Show Wikilinks Network",
		cmd_toggle_wikilinks: "Toggle Wikilinks Network",

		// Summit Naming & Streaming Diagnostics
		cmd_rename_summits: "Rename Summits Only",
		notice_rename_requires_map: "Please generate the topography map first before renaming summits.",
		notice_busy: "A topography task is already running. Please wait or cancel it first.",
		stage_rename_peaks: "Summit Naming",
		llm_stage_connecting: "Connecting to LLM service...",
		llm_stage_fallback_transport: "CORS restricted; switching to compatibility request mode...",
		llm_stage_thinking: (model: string, chars: number, sec: number) =>
			`Model ${model} thinking (${chars} chars · ${sec}s)...`,
		llm_stage_generating: (model: string, chars: number, sec: number) =>
			`Model ${model} generating summit names (${chars} chars · ${sec}s)...`,
		notice_rename_ok: (count: number, model: string, sec: string) =>
			`✅ Updated ${count} summit names (model: ${model}, ${sec}s).`,
		notice_rename_fallback: (reason: string) =>
			`⚠️ AI summit naming failed (${reason}); applied local fallback names.`,
		notice_map_ok_llm_fallback: (count: number, reason: string) =>
			`⚠️ Map built (${count} notes), but AI summit naming failed (${reason}); applied local fallback names.`,
		notice_map_ok_llm_partial: (count: number, fallbackCount: number, reason: string) =>
			`⚠️ Map built (${count} notes); ${fallbackCount} summits fell back to local names (${reason}).`,
		notice_map_ok_incremental: (count: number) =>
			`✅ Topography incrementally updated (${count} notes).`,
		notice_skipped_unreadable: (count: number) =>
			` (skipped ${count} unreadable/missing notes)`,
	},
};

export type TranslationMap = typeof STRINGS.zh;

export function t(mode: LocaleMode): TranslationMap {
	const locale = resolveLocale(mode);
	return STRINGS[locale] || STRINGS.en;
}
