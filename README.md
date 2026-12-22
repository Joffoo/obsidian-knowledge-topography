# Obsidian Knowledge Topography (知识地貌)

<div align="center">
<img src="docs/hero.webp" alt="Knowledge Topography — 7 themes preview" width="860">
<br>

> 🗺️ **把你的 Obsidian 知识库，画成一张起伏的语义等高线地图**
> *Draw your Obsidian vault as a living semantic topographic landscape*

</div>

[![Release](https://img.shields.io/github/v/release/Joffoo/obsidian-knowledge-topography?style=flat-square)](https://github.com/Joffoo/obsidian-knowledge-topography/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![Obsidian Downloads](https://img.shields.io/badge/Obsidian-Community%20Plugin-7952b3.svg?style=flat-square)](https://obsidian.md/plugins)

[中文说明](#-中文说明) | [English Documentation](#-english-documentation)

---

## 🇨🇳 中文说明

**Knowledge Topography (知识地貌)** 是一款专为 Obsidian 打造的语义等高线地形图插件。它通过高维文本嵌入向量（Embeddings）、UMAP 降维流形学习以及二维高斯核密度估计（2D Gaussian KDE），将你的个人笔记库渲染为层叠起伏的 **80 层等高线地貌全景图**，并支持 **2D ⇄ 3D 立体地形视图**无缝切换——直观揭示思维的语义聚集、知识山峦（Peaks）与概念峡谷。

### 📸 实景预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-3d-shanshui.png" alt="宋代青绿山水 3D 立体视图" width="100%">
      <br><sub><b>宋代青绿山水 · 3D 立体地形视图</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-3d-blueprint.png" alt="普鲁士工程蓝图 3D 立体视图" width="100%">
      <br><sub><b>普鲁士工程蓝图 · 深色 3D 地形视角</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-search-hud.png" alt="语义寻山与右侧可拖拽详情卡" width="100%">
      <br><sub><b>语义寻山 · <code>#1–#N</code> 徽标与右侧可拖拽详情卡</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-hover-links.png" alt="统一悬停预览卡与双链方向弧线" width="100%">
      <br><sub><b>统一悬停预览卡 · 蓝出链 / 绿反链 / 金互链弧线</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/preview-theme-menu.png" alt="定制毛玻璃主题切换菜单" width="84%">
  <br><sub><b>定制毛玻璃主题菜单</b>：7 套内置主题均附带三色色卡、中英文副标与键盘导航</sub>
</p>

### ✨ 核心特性

- 🏔️ **80 层微地形等高线**：平滑细腻的高阶等高线算法，将抽象的笔记密度转化为生动的地理海拔与连绵山脉。
- 🧊 **2D ⇄ 3D 立体地形视图 (Interactive 3D Terrain)**：一键从平面等高线平滑隆起为 WebGL 立体山脉；彻底隐藏 3D 坐标墙、刻度与网格，呈现纯净的艺术浮雕。支持自由旋转倾仰（带安全俯仰限位防翻底）、平移、缩放与鸟瞰复位，切回 2D 时平滑压平并自动释放 WebGL 资源。
- 🪟 **2D / 3D 统一悬停预览卡与双链方向弧线**：鼠标悬停任意节点时，在 2D 与 3D 视图中均弹出完全一致的毛玻璃预览卡（标题、目录色点、所属山峰、双链数及搜索匹配度），并投射弯曲的双链弧线（**蓝色** = 出链、**绿色** = 反链、**金色** = 互链）。
- 🔍 **语义寻山与统一排名徽标 (Semantic Search & `#1`–`#N` Badges)**：左上角悬浮搜索胶囊支持自然语言检索全库，输出匹配度与所属山脉，并在 2D 与 3D 地图上通过统一的投影徽标 **`#1`–`#N`** 同步标注（单击定位、双击打开笔记）。
- 🎯 **防遮挡左右布局与可拖拽详情卡 (Draggable Radar HUD)**：搜索列表固定在左侧，节点详情卡（Radar HUD）默认停靠于右上工具栏下方，彻底避免面板遮挡；按住标题栏六点把手即可在视口内自由拖拽让位，窄屏下双向自动折叠避让。卡片同时展示相似度最高的 **Top-3 语义近邻**与关联**双向链接**（标注 `↗ 出链`、`↙ 反链`、`⇄ 互链`），点击条目即可打开对应笔记。
- ⏳ **时光演变与地质造山回放 (Timeline Slider)**：屏幕顶部常驻可折叠的「时光演变」灵动岛控制器，支持拖动时间轴或一键播放知识库造山运动。笔记散点、等高线（及 3D 地形）与双链连线实时同步涌现，支持 YAML 前置属性自定义时间字段。
- 🕸️ **双链网络连线与图例/时间轴联动**：一键叠加双链引用网络（`切换双链网络连线`），实时与**底部目录筛选栏**（单击显隐、双击隔离单目录）及**时光演变滑块**取交集，只保留两端均可见节点之间的连线。
- 🎨 **定制毛玻璃主题切换菜单（7 套手工美学主题）**：内置圆角毛玻璃下拉面板，提供三色色卡预览、当前选中勾标、完整键盘导航（`↑` / `↓` / `Home` / `End` / `Enter` / `Esc`）与偏好持久化：
  - **宋代青绿山水 (Shanshui)**：文人界画设色、矿物石青石绿渐变与朱砂印章山标。
  - **普鲁士工程蓝图 (Blueprint)**：坐标网格底纹、工程图纸准心与严谨测量质感。
  - **深空韦伯星云 (Stellar)**：深邃宇宙星图感、恒星光芒标记。
  - **瑞士国际主义 (Swiss Minimal)**：现代主义网格系统、极简黑白方块与理性排版。
  - **和纸苔藓若竹 (Matcha & Bamboo)**：枯山水苔庭意境、禅意圆环与自然呼吸感。
  - **文艺复兴手稿 (Da Vinci)**：达芬奇羊皮纸复古棕褐手稿风。
  - **现代极夜深蓝 (Contemporary)**：合成雷达暗色系与现代数字化界面。
- 🏷️ **自适应山峰识别与流式 AI 领域命名 (Streaming AI Summit Naming)**：
  - 采用自适应带宽核密度与局部非极大值抑制（NMS）锚定知识高地，支持 OpenAI 兼容接口、DeepSeek、本地 Ollama（`127.0.0.1`）等；
  - **流式 SSE + 双阶段看门狗**：拆解首包建连超时（15s）与流空闲超时（30s），原生兼容推理/思考模型（支持 `reasoning_content` 与 `<think>` 剥离），支持一键取消及 CORS 自动回退；
  - **透明降级与独立刷新**：大模型失败时给出明确告警，兜底采用跨山峰 TF-IDF 本地命名；命令面板提供 **`仅重新命名山峰`**，无需重算 UMAP。
- ⚡ **灵活的双模向量引擎**：支持 **OpenAI 兼容在线接口**（Ollama、SiliconFlow、DeepSeek、OpenAI）与 **本地离线 ONNX 模型**（如 `bge-m3`、`jina-embeddings-v2`），并内置连通性与 TTFB 流式探测诊断。
- 🌐 **双语原生支持 (i18n) & 独立 HTML 导出**：设置与视图支持**简体中文** / **English** 切换与自动跟随；可导出完全自包含的交互式网页，脱离 Obsidian 亦可在任意浏览器探索。
- 🔒 **严格隐私与零外部遥测**：计算全在本地或你指定的 API 服务完成，无任何行为跟踪、遥测或第三方云端依赖。

### 🖱️ 交互操作速查

| 场景 / 元素 | 操作方式 | 效果说明 |
| :--- | :--- | :--- |
| **2D 空白画布** | 左键拖拽 / 滚轮 / 双击空白处 | 平移视角 / 缩放 / 回归全貌（亦可点击右上角 `⟲`） |
| **3D 立体地形** | 左键拖拽 | 旋转与倾仰视角（带安全俯仰限位，防翻底） |
| **3D 立体地形** | 右键拖拽 或 `Shift + 左键拖拽` | 水平平移地形观察中心 |
| **3D 立体地形** | 鼠标滚轮 / 双击空白处或点 `⟲` | 平滑缩放视距 / 丝滑回归默认鸟瞰视角 |
| **普通笔记散点（2D/3D）** | 悬停 / **单击** | 弹出统一预览卡与双链弧线 / 直接在 Obsidian 打开笔记（3D 内置防误触阈值） |
| **山峰铭牌（2D/3D）** | **单击** | 平滑缩放或飞向聚焦至该知识山脉 |
| **搜索结果列表** | **单击** / **双击** | 定位并刷新右侧详情卡 / 直接打开对应笔记 |
| **地图 `#1`–`#N` 排名徽标** | 悬停 / **单击** / **双击** | 预览卡片与弧线 / 定位同步列表与详情卡 / 直接打开笔记 |
| **右侧详情卡（Radar HUD）** | 拖拽标题栏六点把手 / 点击列表项 | 视口内自由移动让位 / 直接打开近邻或双链笔记 |
| **底部目录筛选栏** | **单击** / **双击** | 切换该目录显隐 / 单独隔离该目录（再双击恢复全部） |
| **主题切换下拉菜单** | `↑` / `↓` / `Enter` / `Esc` | 键盘快速浏览并切换 7 套主题，自动保存偏好 |

### 🚀 安装方式

#### 方式一：官方社区插件市场（推荐）
1. 打开 Obsidian **设置** → **第三方插件**。
2. 关闭 **安全模式**。
3. 点击 **浏览** 并搜索 `Knowledge Topography`。
4. 点击 **安装** 并 **启用**。

#### 方式二：通过 BRAT 测试版安装
1. 安装 [BRAT 插件](https://github.com/TfTHacker/obsidian-4rw-brat)。
2. 在 BRAT 中添加测试仓库：`Joffoo/obsidian-knowledge-topography`。

#### 方式三：手动安装
1. 前往最新的 [GitHub Releases](https://github.com/Joffoo/obsidian-knowledge-topography/releases) 页面。
2. 下载 `main.js`、`manifest.json` 与 `styles.css` 这 3 个文件。
3. 在你的笔记库中，进入 `<配置目录>/plugins/`（默认通常为 `.obsidian/plugins/`）并新建文件夹 `knowledge-topography`。
4. 将下载的 3 个文件放入该文件夹中。
5. 重新加载 Obsidian 并在设置中启用插件。

### 🛠️ 快速上手与设置说明

1. 点击左侧边栏的 **地图图标**，或在命令面板中运行 `打开地图`（`Open Map`）。
2. 首次使用请进入 **插件设置 (Knowledge Topography)**：
   - **界面语言 (Language)**：选择 `自动跟随系统 (Auto)`、`简体中文` 或 `English`。
   - **测绘引擎 (Mapping Engine)**：
     - 选择 `在线服务` 并填写服务地址（如 Ollama 或云端 API）与模型名称（如 `text-embedding-3-small` / `bge-m3`），轻点 **测试连接** 确保通畅。
     - 或选择 `本地离线` 并指定包含 ONNX 模型的本地文件夹路径。
   - **山峰命名 (Summit Naming)**：（可选）配置对话大语言模型（如 `gpt-4o-mini`、`deepseek-chat` 或带思考链的推理模型）与 API Key（本地 `localhost` / `127.0.0.1` 可留空），点击 **测试连接** 确认首包探测通过。
   - **收录范围 (Included Scope)**：按需配置要排除的文件夹与每篇笔记读取字数（推荐 600）。
   - **动态交互 (Dynamic Interaction)** & **缓存数据 (Cached Data)**：按需开启随选聚焦、时光演变滑块、自定义日期属性，或清理本地向量缓存。
3. 点击视图中的 **生成地图** 按钮。
4. 地图生成后即可探索地貌，常用命令面板命令：
   - `打开地图` / `重新测绘`：打开或重新计算全库地形图。
   - `仅重新命名山峰`：保留现有地貌与坐标，仅重新运行 AI 山峰命名并刷新视图与导出 HTML。
   - `在知识地貌中搜索` / `切换双链网络连线`：快速聚焦语义搜索框或切换双链网络叠加显示。

### ⚙️ 环境要求

- **Obsidian 版本**：v1.8.7 或更高版本。
- **运行平台**：桌面端（macOS、Windows、Linux），因涉及流形降维矩阵运算与本地运行支撑，暂不支持移动端。

---

## 🌐 English Documentation

**Knowledge Topography** transforms your Obsidian vault into an interactive semantic landscape. Using high-dimensional embeddings, UMAP dimensionality reduction, and 2D Gaussian Kernel Density Estimation (KDE), it renders your notes as an **80-level topographic contour map** with a seamless **2D ⇄ 3D terrain view** — revealing conceptual mountain ranges, thematic peaks, and hidden valleys of thought.

### 📸 Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-3d-shanshui.png" alt="Shanshui 3D terrain view" width="100%">
      <br><sub><b>Shanshui · 3D Oblique Terrain View</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-3d-blueprint.png" alt="Blueprint dark 3D terrain view" width="100%">
      <br><sub><b>Blueprint · Dark 3D Terrain Perspective</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-search-hud.png" alt="Semantic search and draggable Radar HUD" width="100%">
      <br><sub><b>Semantic Search · <code>#1–#N</code> Badges &amp; Draggable Radar HUD</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-hover-links.png" alt="Unified hover preview card and wikilink arcs" width="100%">
      <br><sub><b>Unified Hover Card · Outgoing / Incoming / Mutual Arcs</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/preview-theme-menu.png" alt="Custom frosted-glass theme dropdown" width="84%">
  <br><sub><b>Custom Frosted-Glass Theme Switcher</b>: 7 handcrafted themes with 3-band swatches &amp; keyboard navigation</sub>
</p>

### ✨ Features

- 🏔️ **80-Level Topographic Contours**: Smooth, high-precision contour lines reflecting note semantic density across your vault.
- 🧊 **Interactive 2D ⇄ 3D Terrain View**: Smoothly uplift the flat map into a WebGL 3D relief with all axes, grids, and walls completely hidden. Orbit with pitch clamping, pan, zoom, and reset to bird's-eye view; switching back to 2D flattens smoothly and disposes WebGL resources.
- 🪟 **Unified 2D / 3D Hover Preview & Directional Wikilink Arcs**: Hovering any note displays the same glassmorphic card in both 2D and 3D (title, folder dot, summit domain, link count, search match %) with curved directional arcs (**blue** = outgoing, **green** = incoming, **gold** = bidirectional).
- 🔍 **Unified Semantic Search & `#1`–`#N` Rank Badges**: Natural-language search across your vault renders matching projected **`#1`–`#N`** badges identically in both 2D and 3D (click to locate, double-click to open).
- 🎯 **Non-Overlapping Layout & Draggable Radar HUD**: Search results stay on the left while the Radar HUD docks cleanly on the right below the toolbar capsule. Drag the 6-dot header grip anywhere inside the viewport (narrow viewports mutually collapse automatically). Lists **Top-3 semantic neighbors** and connected **wikilinks** (`↗`, `↙`, `⇄`).
- ⏳ **Chronological Evolution Timeline**: Collapsible top-center capsule to scrub through dates or play an orogeny time-lapse synchronizing notes, contours/3D surface, and wikilinks (with optional YAML date field).
- 🕸️ **Synchronized Wikilinks Overlay**: Intersects dynamically with both the **bottom folder filter bar** (click to toggle, double-click to isolate) and the **timeline slider**.
- 🎨 **Custom Frosted-Glass Theme Dropdown (7 Themes)**: 3-band palette swatches, active checkmark, keyboard support (`↑` / `↓` / `Home` / `End` / `Enter` / `Esc`), and persistent selection across: **Shanshui**, **Blueprint**, **Stellar**, **Swiss Minimal**, **Matcha & Bamboo**, **Da Vinci**, and **Contemporary**.
- 🏷️ **Streaming AI Summit Naming**: NMS peak detection + OpenAI-compatible LLM naming (including DeepSeek & local Ollama) with SSE streaming, dual-stage watchdog (15s TTFB / 30s idle), reasoning-model `<think>` stripping, explicit error notices, cross-cluster TF-IDF fallback, and `Rename Summits Only` command.
- ⚡ **Dual Embedding Engines**: Supports **OpenAI-compatible APIs** and **offline local ONNX models** (`bge-m3`, `jina-embeddings-v2`) with built-in connectivity & TTFB diagnostics.
- 🌐 **Native Bilingual UI (i18n) & Standalone HTML Export**: Full **English** and **Simplified Chinese** support, plus self-contained interactive HTML export.
- 🔒 **Zero Telemetry & Strict Privacy**: All processing runs locally or against your configured endpoint only.

### 🖱️ Interaction Cheatsheet

| Surface / Control | Gesture | Action |
| :--- | :--- | :--- |
| **2D Blank Canvas** | Drag / Scroll / Double-click | Pan / Zoom / Reset overview (or click `⟲`) |
| **3D Terrain** | Left-drag | Orbit & tilt camera (pitch-clamped to prevent flip-under) |
| **3D Terrain** | Right-drag or `Shift + left-drag` | Pan terrain center |
| **3D Terrain** | Scroll / Double-click blank or `⟲` | Zoom distance / Reset to default bird's-eye angle |
| **Note Dot (2D/3D)** | Hover / **Single-click** | Unified preview card & arcs / Open note in Obsidian |
| **Peak Badge (2D/3D)** | **Single-click** | Smoothly zoom or fly camera to summit |
| **Search Result Item** | **Single-click** / **Double-click** | Locate & update HUD / Open note in Obsidian |
| **`#1`–`#N` Map Badge** | Hover / **Single-click** / **Double-click** | Preview / Locate & sync / Open note in Obsidian |
| **Radar HUD** | Drag 6-dot header grip / Click row | Reposition within viewport / Open neighbor or wikilink |
| **Folder Filter Bar** | **Single-click** / **Double-click** | Toggle folder visibility / Isolate single folder |
| **Theme Dropdown** | `↑` / `↓` / `Enter` / `Esc` | Navigate & apply theme (persisted automatically) |

### 🚀 Installation

#### Via Community Plugins (Recommended)
1. Open **Obsidian Settings** → **Community plugins**.
2. Turn off **Restricted mode**.
3. Click **Browse** and search for `Knowledge Topography`.
4. Click **Install**, then **Enable**.

#### Via BRAT
1. Install the [BRAT plugin](https://github.com/TfTHacker/obsidian-4rw-brat).
2. Add beta plugin: `Joffoo/obsidian-knowledge-topography`.

#### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/Joffoo/obsidian-knowledge-topography/releases).
2. In your vault, navigate to `<config-dir>/plugins/` (usually `.obsidian/plugins/`) and create a folder named `knowledge-topography`.
3. Place the downloaded files inside that folder.
4. Reload Obsidian and enable the plugin in settings.

### 🛠️ Getting Started & Configuration

1. Click the **Map icon** on the left ribbon or run `Open Map` (`打开地图`) from the Command Palette.
2. Go to **Plugin Settings (Knowledge Topography)**:
   - **Language**: Choose `Auto (System Default)`, `English`, or `简体中文`.
   - **Mapping Engine**:
     - Choose `Online Service` and enter your server URL (e.g. Ollama or cloud endpoint) and embedding model name (e.g., `text-embedding-3-small`), then click **Test Link**.
     - Or choose `Local Offline` and specify the local directory containing your ONNX model.
   - **Summit Naming**: (Optional) Configure a chat completion model (including reasoning/thinking models, `gpt-4o-mini`, `deepseek-chat`, or local `localhost` / `127.0.0.1` endpoints) to automatically generate summit domain names, then click **Test Link** to verify TTFB and model routing.
   - **Included Scope**: Customize folders to exclude and per-note sample length (recommended: 600).
   - **Dynamic Interaction** & **Cached Data**: Toggle focus-on-note, timeline slider, custom frontmatter date property, or clear cached embeddings.
3. Click **Generate Map** in the view panel.
4. Explore your knowledge landscape! Useful Command Palette commands:
   - `Open Map` / `Remap Topography`: Open or rebuild the full vault topography.
   - `Rename Summits Only`: Re-run AI summit naming directly on the existing layout and refresh both the view and exported HTML.
   - `Search in Knowledge Topography` / `Toggle Wikilinks Network`: Jump straight to semantic search or toggle wikilink connections.

### ⚙️ Requirements & Compatibility

- **Obsidian**: v1.8.7 or higher.
- **Platform**: Desktop only (macOS, Windows, Linux). Requires desktop environment for spatial matrix computations and local rendering.

---

### 📄 License

This project is licensed under the [MIT License](LICENSE).
