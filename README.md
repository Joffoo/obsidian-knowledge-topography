# Obsidian Knowledge Topography (知识地貌)

<div align="center">
<img src="docs/github-social-preview.png" alt="Knowledge Topography — banner">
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

**Knowledge Topography**（知识地貌）是一款专为 Obsidian 打造的语义等高线地形图插件。它通过高维文本嵌入向量（Embeddings）、纯 TypeScript **FastUMAP** 后台降维与二维高斯核密度估计（2D Gaussian KDE），在**全原生双层 Canvas 2D + WebGL2 3D 引擎**（零 Plotly、零 iframe、零 CDN）中将你的个人笔记库渲染为层叠起伏的 **80 层等高线地貌全景图**，并支持**像素级对齐的 2D ⇄ 3D 立体地形**无缝切换——直观揭示思维的语义聚集、知识山峦（Peaks）与概念峡谷。

> 🚀 **v0.2.0 重大架构重构**：从第一性原理出发彻底移除 Plotly、`wasm/` 与所有重型生产依赖（`dependencies: {}`），采用原生 Canvas 2D / WebGL2 3D 双引擎与 Shadow DOM 直挂、Int8 / Float16 二进制量化向量缓存、`MapState v2` 紧凑存储及 Web Worker 增量降维。仓库与实际笔记库插件目录体积降至原体积的 ~**1**% 以下，同时实现像素级对齐的 2D ⇄ 3D 过渡与零冷启动磁盘读取。

### 📸 实景预览

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-3d-shanshui.webp" alt="宋代青绿山水 3D 立体视图" width="100%">
      <br><sub><b>宋代青绿山水 · 3D 立体地形视图</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-3d-blueprint.webp" alt="普鲁士工程蓝图 3D 立体视图" width="100%">
      <br><sub><b>普鲁士工程蓝图 · 深色 3D 地形视角</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-search-hud.webp" alt="语义寻山与右侧可拖拽详情卡" width="100%">
      <br><sub><b>语义寻山 · <code>#1–#N</code> 徽标与右侧可拖拽详情卡</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-hover-links.webp" alt="统一悬停预览卡与双链方向弧线" width="100%">
      <br><sub><b>统一悬停预览卡 · 蓝出链 / 绿反链 / 金互链弧线</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/preview-theme-menu.webp" alt="定制毛玻璃主题切换菜单" width="84%">
  <br><sub><b>定制毛玻璃主题菜单</b>：7 套内置主题均附带三色色卡、中英文副标与键盘导航</sub>
</p>

### ✨ 核心特性

- 🏔️ **全原生 80 层微地形等高线**：自研双层原生 **Canvas 2D 渲染引擎**（Marching Squares 等高线提取 + 256-LUT 山体阴影着色 + 空间网格加速命中），彻底告别 Plotly 与 iframe 沙箱。
- 🧊 **原生 WebGL2 3D 立体地形与像素级 2D ⇄ 3D 过渡**（Interactive 3D Terrain）：直接挂载于 Obsidian Shadow DOM，一键从平面等高线平滑隆起为立体山脉；彻底隐藏坐标墙、刻度与网格，呈现干净的艺术浮雕。通过统一正交/透视视距匹配与 GPU 驱动高程参数，2D ⇄ 3D 切换实现**像素级对齐的无缝隆起与压平**（`t = 0` 峰标最大偏差 `1 px`），并支持 WebGL 上下文复用与退出资源回收。
- 🪶 **1% 极致容量与零冷启动开销**：零生产依赖（`dependencies: {}`），彻底移除 `plotly.min.js`（`4.85 MB`）与静态 `wasm/`（`82.27 MB`）；`onload()` **零磁盘读取**，关闭视图 30 秒自动释放内存；内置 `MapState v2` 紧凑序列化（按需计算密度矩阵）与 **Int8 / Float16 二进制量化向量缓存**（`cache.idx` + `cache.bin`，自动从旧版 `cache.json` 无损迁移，支持零常驻向量缓冲的流式检索）。
- ⚡ **高速增量测绘流水线**：内置纯 TypeScript **FastUMAP + 内联 Web Worker** 后台降维（不阻塞主线程，`< 15%` 笔记变更自动增量锚定投影，并在降维前对文档向量副本执行 **Mean Centering** 均值中心化以降低长文 Hubness 偏差）、可分离 1D 高斯二维 KDE、缓存优先两阶段索引与批量并发 API 向量请求；支持 **章节分段聚合**（默认：短笔记 ≤ 800 字单块直出，长笔记按 `H1`–`H3` 切分并附带面包屑标题最多 4 块加权平均池化 + L2 归一化，零正文时回退标题大纲）与 **单段截断** 双策略，内置增强 Markdown 清洗（保留代码块语义摘要，不注入 `tags` 与目录）；本地离线模式采用纯 TS 分词器（`local_tokenizer.js`）+ 常驻守护进程（`local_runner.js`，自动读取 `config.json` 与 `1_Pooling/config.json` 对齐 `cls` / `mean` / `max` / `mean_sqrt_len` 池化并将默认序列上限从 96 放宽至 `512` token）+ 首次运行按需下载的轻量 ONNX 运行时（`ort-runtime/`）；缓存 `profileKey` 自动联动策略版本、字数预算与本地序列上限。
- 🪟 **2D / 3D 统一悬停预览卡与双链方向弧线**：鼠标悬停任意节点时，在 2D 与 3D 视图中均弹出完全一致的毛玻璃预览卡（标题、目录色点、所属山峰、双链数及搜索匹配度），并投射弯曲的双链弧线（**蓝色** = 出链、**绿色** = 反链、**金色** = 互链）。
- 🔍 **语义寻山与统一排名徽标**（Semantic Search & `#1`–`#N` Badges）：左上角悬浮搜索胶囊支持自然语言检索全库，输出匹配度与所属山脉，并在 2D 与 3D 地图上通过统一的投影徽标 `#1`–`#N` 同步标注（单击定位、双击打开笔记）。
- 🎯 **防遮挡左右布局与可拖拽详情卡**（Draggable Radar HUD）：搜索列表固定在左侧，节点详情卡（Radar HUD）默认停靠于右上工具栏下方，彻底避免面板遮挡；按住标题栏六点把手即可在视口内自由拖拽让位，窄屏下双向自动折叠避让。卡片同时展示相似度最高的 **Top-3 语义近邻**与关联**双向链接**（标注 `↗ 出链`、`↙ 反链`、`⇄ 互链`），点击条目即可打开对应笔记。
- ⏳ **时光演变与地质造山回放**（Timeline Slider）：屏幕顶部常驻可折叠的「时光演变」灵动岛控制器，支持拖动时间轴或一键播放知识库造山运动。笔记散点、等高线（及 3D 地形）与双链连线实时同步涌现（增量 `80×80` KDE `< 1 ms/帧`），支持 YAML 前置属性自定义时间字段。
- 🕸️ **双链网络连线与图例/时间轴联动**：一键叠加双链引用网络（`切换双链网络连线`），实时与**底部目录筛选栏**（单击显隐、双击隔离单目录）及**时光演变滑块**取交集，只保留两端均可见节点之间的连线。
- 🎨 **定制毛玻璃主题切换菜单**（7 套手工美学主题）：内置圆角毛玻璃下拉面板，提供三色色卡预览、当前选中勾标、完整键盘导航（`↑` / `↓` / `Home` / `End` / `Enter` / `Esc`）与偏好持久化：
  - **宋代青绿山水**（Shanshui）：文人界画设色、矿物石青石绿渐变与朱砂印章山标。
  - **普鲁士工程蓝图**（Blueprint）：坐标网格底纹、工程图纸准心与严谨测量质感。
  - **深空韦伯星云**（Stellar）：深邃宇宙星图感、恒星光芒标记。
  - **瑞士国际主义**（Swiss Minimal）：现代主义网格系统、极简黑白方块与理性排版。
  - **和纸苔藓若竹**（Matcha & Bamboo）：枯山水苔庭意境、禅意圆环与自然呼吸感。
  - **文艺复兴手稿**（Da Vinci）：达芬奇羊皮纸复古棕褐手稿风。
  - **现代极夜深蓝**（Contemporary）：合成雷达暗色系与现代数字化界面。
- 🏷️ **自适应山峰识别与流式 AI 领域命名**（Streaming AI Summit Naming）：
  - 采用自适应带宽核密度与局部非极大值抑制（NMS）锚定知识高地，支持 OpenAI 兼容接口、DeepSeek、本地 Ollama（`127.0.0.1`）等；
  - **流式 SSE + 双阶段看门狗**：拆解首包建连超时（15s）与流空闲超时（30s），原生兼容推理/思考模型（支持 `reasoning_content` 与 `<think>` 剥离），支持一键取消及 CORS 自动回退；
  - **透明降级与独立刷新**：大模型失败时给出明确告警，兜底采用跨山峰 TF-IDF 本地命名；当笔记变动 `< 15%` 进行增量更新时，自动复用已有山峰名称并跳过大模型调用与未变动笔记的重复读取；命令面板提供 `全量重排知识地图` 与 `仅重新命名山峰`，支持手动全量重排或独立改名。
- ⚡ **灵活的双模向量引擎**：支持 **OpenAI 兼容在线接口**（Ollama、SiliconFlow、DeepSeek、OpenAI）与 **本地离线 ONNX 模型**（如 `bge-m3`、`jina-embeddings-v2`），并支持在**章节分段聚合**与**单段截断**两种采样策略间自由切换，内置连通性与 TTFB 流式探测诊断。
- 🌐 **双语原生支持（i18n）与独立 HTML 导出**：设置与视图支持**简体中文** / **English** 切换与自动跟随；可导出完全自包含的交互式网页（零 CDN / 零 Google Fonts），脱离 Obsidian 亦可在任意浏览器探索。
- 🔒 **严格隐私与零外部遥测**：计算全在本地或你指定的 API 服务完成，无任何行为跟踪、遥测或第三方云端依赖。

### 📊 容量与性能基准（v0.1.10 → v0.2.0）

| 指标 | 重构前（v0.1.10） | 重构后（v0.2.0） | 变化 |
| :--- | :--- | :--- | :--- |
| **仓库总体积**（含文档与资源） | `97.60 MB` | **1.40 MB** raw（`~739 KB` gzip） | 降至 **1.43**%（raw） |
| **开发依赖** `node_modules/` | `651.06 MB` | **40.33 MB**（`0` 个生产依赖） | 降至 **6.19**% |
| **内置渲染依赖** `plotly.min.js` | `4.85 MB` | **0 B**（原生 Canvas 2D + WebGL2） | **彻底移除** |
| **插件主包** `main.js` | — | **91.01 KB** gzip（`289.89 KB` raw；`v0.2.7` 为 **99.50 KB** gzip / `317.41 KB` raw） | 含完整 2D/3D 引擎、Worker 与分段聚合 |
| **实际笔记库插件目录**（746 篇笔记） | `661 MB`（5,051 文件） | **1.12 MB**（9 文件，0 子目录） | 降至 **0.17**% |
| **地图状态** `map_state.json` | `2.07 MB`（v1，746 篇） | **37.16 KB**（v2，合成 500 篇 `17.64 KB`） | -**98.17**%（坐标误差 `< 1e-5`） |
| **向量缓存**（Int8 量化） | `15.6 MB`（`cache.json`） | ~**791 KB**（`cache.idx` + `cache.bin`） | ~-**95**%（`Recall@8 = 99.38%`） |
| **冷启动** `onload()` 磁盘读取 | 读取缓存与状态 | **0 次** | 视图按需加载 + 30s 空闲释放 |
| **可分离 2D KDE / 增量时间轴** | 全量矩阵重算 | 10k 篇 **3.46 ms** / **0.946 ms/帧** | 实时流畅造山回放 |

### 🖱️ 交互操作速查

| 场景 / 元素 | 操作方式 | 效果说明 |
| :--- | :--- | :--- |
| **2D 空白画布** | 左键拖拽 / 滚轮 / 双击空白处 | 平移视角 / 缩放 / 回归全貌（亦可点击右上角 `⟲`） |
| **3D 立体地形** | 左键拖拽 | 旋转与倾仰视角（带安全俯仰限位，防翻底） |
| **3D 立体地形** | 右键拖拽 或 `Shift + 左键拖拽` | 水平平移地形观察中心 |
| **3D 立体地形** | 鼠标滚轮 / 双击空白处或点 `⟲` | 平滑缩放视距 / 丝滑回归默认鸟瞰视角 |
| **普通笔记散点**（2D/3D） | 悬停 / **单击** | 弹出统一预览卡与双链弧线 / 直接在 Obsidian 打开笔记（3D 内置防误触阈值） |
| **山峰铭牌**（2D/3D） | **单击** | 平滑缩放或飞向聚焦至该知识山脉 |
| **搜索结果列表** | **单击** / **双击** | 定位并刷新右侧详情卡 / 直接打开对应笔记 |
| **地图 `#1`–`#N` 排名徽标** | 悬停 / **单击** / **双击** | 预览卡片与弧线 / 定位同步列表与详情卡 / 直接打开笔记 |
| **右侧详情卡**（Radar HUD） | 拖拽标题栏六点把手 / 点击列表项 | 视口内自由移动让位 / 直接打开近邻或双链笔记 |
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
2. 在线 API 模式及标准 Obsidian 社区插件 / Release 下载仅需 `main.js`、`manifest.json` 与 `styles.css` 这 3 个文件。如需启用**本地离线 ONNX** 模式，请另行从仓库根目录直接下载 [`local_runner.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_runner.js) 与 [`local_tokenizer.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_tokenizer.js)（首次启用本地离线模式时，插件会从 jsDelivr `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/` 按需下载官方 `onnxruntime-web` 运行时文件：`ort-wasm-simd-threaded.wasm`、`ort-wasm-simd-threaded.mjs`、`ort.node.min.js`）。
3. 在你的笔记库中，进入 `<配置目录>/plugins/`（默认通常为 `.obsidian/plugins/`）并新建文件夹 `knowledge-topography`。
4. 将下载的文件放入该文件夹中。
5. 重新加载 Obsidian 并在设置中启用插件。

### 🛠️ 快速上手与设置说明

1. 点击左侧边栏的 **地图图标**，或在命令面板中运行 `打开地图`（`Open Map`）。
2. 首次使用请进入 **插件设置**（Knowledge Topography）：
   - **界面语言**（Language）：选择 `自动跟随系统 (Auto)`、`简体中文` 或 `English`。
   - **测绘引擎**（Mapping Engine）：
     - 选择 `在线服务` 并填写服务地址（如 Ollama 或云端 API）与模型名称（如 `text-embedding-3-small` / `bge-m3`），轻点 **测试连接** 确保通畅。
     - 或选择 `本地离线` 并指定包含 ONNX 模型的本地文件夹路径（需从仓库根目录放置 [`local_runner.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_runner.js) 与 [`local_tokenizer.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_tokenizer.js)；首次启用本地离线模式时，插件会从 jsDelivr `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/` 按需下载官方 `onnxruntime-web` 运行时：`ort-wasm-simd-threaded.wasm`、`ort-wasm-simd-threaded.mjs`、`ort.node.min.js`）。
   - **山峰命名**（Summit Naming）：（可选）配置对话大语言模型（如 `gpt-4o-mini`、`deepseek-chat` 或带思考链的推理模型）与 API Key（本地 `localhost` / `127.0.0.1` 可留空），点击 **测试连接** 确认首包探测通过。
   - **收录范围**（Included Scope）：按需配置要排除的文件夹、**采样策略**（可选 `章节分段聚合（精度优先，推荐）` 或 `单段截断（速度优先）`——前者稍慢但语义距离更精确，后者更快且请求更少，切换后自动重置缓存）以及**读取字数**（每篇笔记的结构化章节采样预算，默认 600，修改后自动重算缓存）。
   - **动态交互**（Dynamic Interaction）与**缓存数据**（Cached Data）：按需开启随选聚焦、时光演变滑块、自定义日期属性，选择向量缓存量化精度（默认 `Int8`，可选 `Float16`；旧版 `cache.json` 会自动无损迁移），或清理本地向量缓存。
3. 点击视图中的 **生成地图** 按钮。
4. 地图生成后即可探索地貌，完整命令面板命令（共 7 项）：

| 中文命令 | English Command | 说明 |
| :--- | :--- | :--- |
| `打开地图` | `Open Map` | 打开或切换至知识地貌视图。 |
| `重新测绘` | `Remap Topography` | 日常刷新地图（也是视图右上角 🔄 按钮的默认行为）。变动比例 `< 15%` 时走增量更新，仅计算新增/修改笔记的向量与位置，直接复用现有山峰名称且不调用大语言模型；变动 `≥ 15%`、首次建图或更换向量/采样配置时自动转为全量重排并重新命名。 |
| `全量重排知识地图` | `Rebuild & Re-layout Full Map` | 强制对全库重新运行 FastUMAP 空间布局、重新识别山峰并调用大语言模型起名（未改动笔记仍复用本地向量缓存）。 |
| `仅重新命名山峰` | `Rename Summits Only` | 保持现有地形与笔记坐标不变，仅重新运行 AI 山峰命名并刷新视图。 |
| `定位笔记` | `Locate Note` | 在知识地貌图中定位并聚焦当前打开的 Markdown 笔记。 |
| `在知识地貌中搜索` | `Search in Knowledge Topography` | 打开地图并直接聚焦左上角语义搜索框。 |
| `切换双链网络连线` | `Toggle Wikilinks Network` | 在已打开的地图视图中一键显示或隐藏笔记间的双链连线。 |

### ⚙️ 环境要求

- **Obsidian 版本**：v1.8.7 或更高版本。
- **运行平台**：桌面端（macOS、Windows、Linux），因涉及流形降维矩阵运算与本地运行支撑，暂不支持移动端。

---

## 🌐 English Documentation

**Knowledge Topography** transforms your Obsidian vault into an interactive semantic landscape. Using high-dimensional embeddings, a pure-TypeScript **FastUMAP** background worker, and separable 2D Gaussian Kernel Density Estimation (KDE), it renders your notes inside a **native dual-layer Canvas 2D + WebGL2 3D engine** (zero Plotly, zero iframe, zero CDN) as an **80-level topographic contour map** with a **pixel-locked 2D ⇄ 3D terrain transition** — revealing conceptual mountain ranges, thematic peaks, and hidden valleys of thought.

> 🚀 **v0.2.0 Major Overhaul**: Rebuilt from first principles to cut repository and vault plugin footprint down to ~**1**% or less. Zero production dependencies (`dependencies: {}`), native Canvas 2D / WebGL2 mounted directly in Shadow DOM, Int8 / Float16 binary quantized vector cache, compact `MapState v2` storage, inline Web Worker incremental UMAP, and zero disk reads on `onload()`.

### 📸 Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-3d-shanshui.webp" alt="Shanshui 3D terrain view" width="100%">
      <br><sub><b>Shanshui · 3D Oblique Terrain View</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-3d-blueprint.webp" alt="Blueprint dark 3D terrain view" width="100%">
      <br><sub><b>Blueprint · Dark 3D Terrain Perspective</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/preview-search-hud.webp" alt="Semantic search and draggable Radar HUD" width="100%">
      <br><sub><b>Semantic Search · <code>#1–#N</code> Badges &amp; Draggable Radar HUD</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/preview-hover-links.webp" alt="Unified hover preview card and wikilink arcs" width="100%">
      <br><sub><b>Unified Hover Card · Outgoing / Incoming / Mutual Arcs</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/preview-theme-menu.webp" alt="Custom frosted-glass theme dropdown" width="84%">
  <br><sub><b>Custom Frosted-Glass Theme Switcher</b>: 7 handcrafted themes with 3-band swatches &amp; keyboard navigation</sub>
</p>

### ✨ Features

- 🏔️ **Native 80-Level Topographic Contours**: Dual-layer **Canvas 2D engine** with Marching Squares contours, 256-LUT hillshading, and spatial-grid hit testing — zero Plotly and zero iframe overhead.
- 🧊 **Native WebGL2 3D Terrain & Pixel-Locked 2D ⇄ 3D Transition**: Mounted directly inside Obsidian's Shadow DOM. Smoothly uplifts the flat map into a sculpted 3D relief with all axes, grids, and walls completely hidden. Camera-matched projection and GPU-driven elevation keep peak badges pixel-aligned across the handoff (`maxErr = 1 px` at `t = 0`), with WebGL context reuse and clean disposal.
- 🪶 **1% Capacity Footprint & Zero Cold-Start Disk Reads**: Zero production dependencies (`dependencies: {}`); removed `plotly.min.js` (`4.85 MB`) and static `wasm/` (`82.27 MB`). `onload()` performs **0 disk reads** and releases memory 30s after closing the view. Uses compact `MapState v2` storage (density grid computed on demand) and an **Int8 / Float16 binary quantized vector cache** (`cache.idx` + `cache.bin`, auto-migrated from legacy `cache.json`, zero retained vector buffer via `streamSearch()`).
- ⚡ **Fast Incremental Pipeline**: Pure-TypeScript **FastUMAP + inline Web Worker** (non-blocking UI; automatic incremental anchor projection when `< 15%` of notes change; document-only **Mean Centering** before UMAP to reduce length-hubness without mutating raw cache or search queries), separable 1D Gaussian 2D KDE, cache-first two-phase vault indexing, and batched concurrent API embeddings. Supports dual sampling strategies: **Section Pooling** (default: short notes <= 800 chars stay as 1 chunk, long notes split by `H1`–`H3` headings with breadcrumb prefixes up to 4 chunks, weighted mean pooled & L2-normalized, with heading-outline fallback) and **Head Truncation**, paired with enhanced Markdown cleaning (compact code-block stubs, zero `tags`/`folder` injection). Local offline mode uses a pure-TS tokenizer (`local_tokenizer.js`), persistent NDJSON daemon (`local_runner.js`, auto-reading `config.json` and `1_Pooling/config.json` for `cls`/`mean`/`max`/`mean_sqrt_len` pooling with default sequence cap raised from 96 to `512` tokens), and an on-demand lightweight ONNX runtime (`ort-runtime/`). Cache `profileKey` versions strategy, sample budget, and local sequence cap.
- 🪟 **Unified 2D / 3D Hover Preview & Directional Wikilink Arcs**: Hovering any note displays the same glassmorphic card in both 2D and 3D (title, folder dot, summit domain, link count, search match %) with curved directional arcs (**blue** = outgoing, **green** = incoming, **gold** = bidirectional).
- 🔍 **Unified Semantic Search & `#1`–`#N` Rank Badges**: Natural-language search across your vault renders matching projected `#1`–`#N` badges identically in both 2D and 3D (click to locate, double-click to open).
- 🎯 **Non-Overlapping Layout & Draggable Radar HUD**: Search results stay on the left while the Radar HUD docks cleanly on the right below the toolbar capsule. Drag the 6-dot header grip anywhere inside the viewport (narrow viewports mutually collapse automatically). Lists **Top-3 semantic neighbors** and connected **wikilinks** (`↗`, `↙`, `⇄`).
- ⏳ **Chronological Evolution Timeline**: Collapsible top-center capsule to scrub through dates or play an orogeny time-lapse synchronizing notes, contours/3D surface, and wikilinks (`80×80` incremental KDE `< 1 ms/frame`, optional YAML date field).
- 🕸️ **Synchronized Wikilinks Overlay**: Intersects dynamically with both the **bottom folder filter bar** (click to toggle, double-click to isolate) and the **timeline slider**.
- 🎨 **Custom Frosted-Glass Theme Dropdown** (7 Themes): 3-band palette swatches, active checkmark, keyboard support (`↑` / `↓` / `Home` / `End` / `Enter` / `Esc`), and persistent selection across: **Shanshui**, **Blueprint**, **Stellar**, **Swiss Minimal**, **Matcha & Bamboo**, **Da Vinci**, and **Contemporary**.
- 🏷️ **Streaming AI Summit Naming**: NMS peak detection + OpenAI-compatible LLM naming (including DeepSeek & local Ollama) with SSE streaming, dual-stage watchdog (15s TTFB / 30s idle), reasoning-model `<think>` stripping, explicit error notices, and cross-cluster TF-IDF fallback. Incremental updates (`< 15%` changed notes) automatically reuse existing summit names without calling the LLM or re-reading unchanged notes, while `Rebuild & Re-layout Full Map` and `Rename Summits Only` remain available in the Command Palette.
- ⚡ **Dual Embedding Engines**: Supports **OpenAI-compatible APIs** and **offline local ONNX models** (`bge-m3`, `jina-embeddings-v2`) with selectable **Section Pooling** or **Head Truncation** sampling strategies, plus built-in connectivity & TTFB diagnostics.
- 🌐 **Native Bilingual UI (i18n) & Standalone HTML Export**: Full **English** and **Simplified Chinese** support, plus self-contained interactive HTML export (zero CDN / zero Google Fonts).
- 🔒 **Zero Telemetry & Strict Privacy**: All processing runs locally or against your configured endpoint only.

### 📊 Capacity & Performance Benchmarks (v0.1.10 → v0.2.0)

| Metric | Before (v0.1.10) | After (v0.2.0) | Delta |
| :--- | :--- | :--- | :--- |
| **Tracked Repo Total** | `97.60 MB` | **1.40 MB** raw (`~739 KB` gzip) | **1.43**% of baseline (raw) |
| **Dev** `node_modules/` | `651.06 MB` | **40.33 MB** (`0` prod deps) | **6.19**% of baseline |
| **Bundled** `plotly.min.js` | `4.85 MB` | **0 B** (native Canvas 2D + WebGL2) | **Removed** |
| **Plugin Bundle** `main.js` | — | **91.01 KB** gzip (`289.89 KB` raw; `v0.2.7`: **99.50 KB** gzip / `317.41 KB` raw) | Includes 2D/3D engine, Worker & Section Pooling |
| **Real Vault Plugin Folder** (746 notes) | `661 MB` (5,051 files) | **1.12 MB** (9 files, 0 dirs) | **0.17**% of baseline |
| **Map State** `map_state.json` | `2.07 MB` (v1, 746 notes) | **37.16 KB** (v2; 500 synthetic: `17.64 KB`) | -**98.17**% (coord err `< 1e-5`) |
| **Vector Cache** (Int8 quantized) | `15.6 MB` (`cache.json`) | ~**791 KB** (`cache.idx` + `cache.bin`) | ~-**95**% (`Recall@8 = 99.38%`) |
| **Cold-Start** `onload()` Disk Reads | Reads cache & state | **0 reads** | On-demand load + 30s idle free |
| **Separable 2D KDE / Timeline** | Full matrix recompute | 10k notes **3.46 ms** / **0.946 ms/frame** | Smooth live time-lapse |

### 🖱️ Interaction Cheatsheet

| Surface / Control | Gesture | Action |
| :--- | :--- | :--- |
| **2D Blank Canvas** | Drag / Scroll / Double-click | Pan / Zoom / Reset overview (or click `⟲`) |
| **3D Terrain** | Left-drag | Orbit & tilt camera (pitch-clamped to prevent flip-under) |
| **3D Terrain** | Right-drag or `Shift + left-drag` | Pan terrain center |
| **3D Terrain** | Scroll / Double-click blank or `⟲` | Zoom distance / Reset to default bird's-eye angle |
| **Note Dot** (2D/3D) | Hover / **Single-click** | Unified preview card & arcs / Open note in Obsidian |
| **Peak Badge** (2D/3D) | **Single-click** | Smoothly zoom or fly camera to summit |
| **Search Result Item** | **Single-click** / **Double-click** | Locate & update HUD / Open note in Obsidian |
| `#1`–`#N` **Map Badge** | Hover / **Single-click** / **Double-click** | Preview / Locate & sync / Open note in Obsidian |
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
1. Standard Obsidian Community Plugin and GitHub Release downloads include only `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/Joffoo/obsidian-knowledge-topography/releases) (all that Online API mode requires). If you enable **Local Offline ONNX** mode, download [`local_runner.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_runner.js) and [`local_tokenizer.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_tokenizer.js) directly from the repository root (the first time Local Offline mode is enabled, the plugin downloads the official `onnxruntime-web` runtime files—`ort-wasm-simd-threaded.wasm`, `ort-wasm-simd-threaded.mjs`, and `ort.node.min.js`—on demand from jsDelivr at `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/`).
2. In your vault, navigate to `<config-dir>/plugins/` (usually `.obsidian/plugins/`) and create a folder named `knowledge-topography`.
3. Place the downloaded files inside that folder.
4. Reload Obsidian and enable the plugin in settings.

### 🛠️ Getting Started & Configuration

1. Click the **Map icon** on the left ribbon or run `Open Map` (`打开地图`) from the Command Palette.
2. Go to **Plugin Settings** (Knowledge Topography):
   - **Language**: Choose `Auto (System Default)`, `English`, or `简体中文`.
   - **Mapping Engine**:
     - Choose `Online Service` and enter your server URL (e.g. Ollama or cloud endpoint) and embedding model name (e.g., `text-embedding-3-small`), then click **Test Link**.
     - Or choose `Local Offline` and specify the local directory containing your ONNX model (requires [`local_runner.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_runner.js) and [`local_tokenizer.js`](https://raw.githubusercontent.com/Joffoo/obsidian-knowledge-topography/main/local_tokenizer.js) from the repository root; when Local Offline mode is enabled for the first time, the plugin downloads the official `onnxruntime-web` runtime files `ort-wasm-simd-threaded.wasm`, `ort-wasm-simd-threaded.mjs`, and `ort.node.min.js` on demand from jsDelivr at `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/`).
   - **Summit Naming**: (Optional) Configure a chat completion model (including reasoning/thinking models, `gpt-4o-mini`, `deepseek-chat`, or local `localhost` / `127.0.0.1` endpoints) to automatically generate summit domain names, then click **Test Link** to verify TTFB and model routing.
   - **Included Scope**: Customize folders to exclude, **Sampling Strategy** (`Section Pooling (Accuracy First, Recommended)` or `Head Truncation (Speed First)` — head truncation is faster with fewer requests, while section pooling is slightly slower with higher semantic precision; switching resets cache), and **Sample Length** (structured section sampling budget per note, default: 600; changing resets cache).
   - **Dynamic Interaction** & **Cached Data**: Toggle focus-on-note, timeline slider, custom frontmatter date property, choose vector cache precision (`Int8` default or `Float16`; legacy `cache.json` migrates automatically), or clear cached embeddings.
3. Click **Generate Map** in the view panel.
4. Explore your knowledge landscape! Complete Command Palette commands (7 total):

| English Command | 中文命令 | Description |
| :--- | :--- | :--- |
| `Open Map` | `打开地图` | Open or switch to the Knowledge Topography view. |
| `Remap Topography` | `重新测绘` | Default daily refresh (also triggered by the view's top-right 🔄 button). When `< 15%` of notes changed, runs incremental projection and reuses existing summit names with zero LLM calls; automatically runs full re-layout & naming when changes are `>= 15%`, on first build, or after embedding/sampling profile changes. |
| `Rebuild & Re-layout Full Map` | `全量重排知识地图` | Forces a full FastUMAP re-layout, peak re-detection, and LLM summit naming across the vault (unchanged note vectors are still reused from cache). |
| `Rename Summits Only` | `仅重新命名山峰` | Keeps the current terrain and coordinates, and only re-runs AI summit naming. |
| `Locate Note` | `定位笔记` | Opens the map and focuses the currently active Markdown note. |
| `Search in Knowledge Topography` | `在知识地貌中搜索` | Opens the map and focuses the semantic search box. |
| `Toggle Wikilinks Network` | `切换双链网络连线` | Toggles the wikilink network overlay in the active map view. |

### ⚙️ Requirements & Compatibility

- **Obsidian**: v1.8.7 or higher.
- **Platform**: Desktop only (macOS, Windows, Linux). Requires desktop environment for spatial matrix computations and local rendering.

---

### 📄 License

This project is licensed under the [MIT License](LICENSE).
