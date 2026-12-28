import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const repoRoot = process.cwd();
let tmpRoot;
let mod;
let prevWindow;
let hasPrevWindow = false;
let noticeMessages = [];
const activePlugins = [];

function createMemoryAdapter({ onRead } = {}) {
	const textFiles = new Map();
	const binaryFiles = new Map();
	const readCalls = [];
	return {
		textFiles,
		binaryFiles,
		readCalls,
		async exists(p) {
			return textFiles.has(p) || binaryFiles.has(p);
		},
		async read(p) {
			readCalls.push(p);
			if (onRead) {
				const override = await onRead(p, textFiles);
				if (override !== undefined) {
					return override;
				}
			}
			if (!textFiles.has(p)) {
				const err = new Error(`ENOENT: no such file or directory, open '${p}'`);
				err.code = "ENOENT";
				throw err;
			}
			return textFiles.get(p);
		},
		async readBinary(p) {
			if (!binaryFiles.has(p)) {
				const err = new Error(`ENOENT: no such file or directory, open '${p}'`);
				err.code = "ENOENT";
				throw err;
			}
			return binaryFiles.get(p).slice(0);
		},
		async write(p, data) {
			textFiles.set(p, String(data));
		},
		async writeBinary(p, data) {
			binaryFiles.set(p, data.slice(0));
		},
		async remove(p) {
			textFiles.delete(p);
			binaryFiles.delete(p);
		},
		async stat(p) {
			if (binaryFiles.has(p)) return { size: binaryFiles.get(p).byteLength, mtime: 0, ctime: 0 };
			if (textFiles.has(p)) return { size: Buffer.byteLength(textFiles.get(p), "utf8"), mtime: 0, ctime: 0 };
			return null;
		},
	};
}

function makeMockElement(initialWidth = 800, initialHeight = 600) {
	const classes = new Set();
	const el = {
		clientWidth: initialWidth,
		clientHeight: initialHeight,
		children: [],
		textContent: "",
		empty() {
			this.children = [];
			this.textContent = "";
		},
		addClass(...clsNames) {
			for (const name of clsNames) {
				for (const part of String(name).split(/\s+/)) {
					if (part) classes.add(part);
				}
			}
		},
		removeClass(...clsNames) {
			for (const name of clsNames) {
				for (const part of String(name).split(/\s+/)) {
					if (part) classes.delete(part);
				}
			}
		},
		hasClass(clsName) {
			return classes.has(clsName);
		},
		createDiv(opts = {}) {
			const child = makeMockElement(this.clientWidth, this.clientHeight);
			if (opts && opts.cls) child.addClass(opts.cls);
			if (opts && opts.text !== undefined) child.textContent = String(opts.text);
			this.children.push(child);
			return child;
		},
		createEl(_tag, opts = {}) {
			const child = makeMockElement(this.clientWidth, this.clientHeight);
			if (opts && opts.cls) child.addClass(opts.cls);
			if (opts && opts.text !== undefined) child.textContent = String(opts.text);
			this.children.push(child);
			return child;
		},
		createSpan(opts = {}) {
			return this.createEl("span", opts);
		},
		setCssStyles() {},
		addEventListener() {},
		getBoundingClientRect() {
			return { width: this.clientWidth, height: this.clientHeight };
		},
	};
	return el;
}

function makeTFile(filePath, opts = {}) {
	const file = new mod.TFile();
	file.path = filePath;
	const parts = filePath.split("/");
	const base = parts[parts.length - 1];
	file.basename = base.endsWith(".md") ? base.slice(0, -3) : base;
	file.extension = base.includes(".") ? base.split(".").pop() : "";
	const parentPath = parts.length > 1 ? parts.slice(0, -1).join("/") : "/";
	file.parent = { path: parentPath };
	file.stat = "stat" in opts ? opts.stat : { ctime: 1700000000000, mtime: 1700000001000, size: 120 };
	return file;
}

function makeApp({
	files = [],
	resolvedLinks = {},
	adapter = createMemoryAdapter(),
	layoutReady = true,
	caches = new Map(),
} = {}) {
	const fileByPath = new Map(files.map((f) => [f.path, f]));
	const getFileCalls = [];
	const listeners = new Map();
	const layoutReadyCallbacks = [];
	const workspace = {
		layoutReady,
		onLayoutReady(cb) {
			if (workspace.layoutReady) {
				cb();
			} else {
				layoutReadyCallbacks.push(cb);
			}
		},
		triggerLayoutReady() {
			workspace.layoutReady = true;
			while (layoutReadyCallbacks.length > 0) {
				const cb = layoutReadyCallbacks.shift();
				cb();
			}
		},
		on(eventName, cb) {
			if (!listeners.has(eventName)) {
				listeners.set(eventName, new Set());
			}
			const ref = { eventName, cb };
			listeners.get(eventName).add(ref);
			return ref;
		},
		offref(ref) {
			if (!ref || !ref.eventName) return;
			const bucket = listeners.get(ref.eventName);
			if (bucket) {
				bucket.delete(ref);
			}
		},
		emit(eventName, ...args) {
			const bucket = listeners.get(eventName);
			if (!bucket) return;
			for (const ref of [...bucket]) {
				ref.cb(...args);
			}
		},
		getLeavesOfType: () => [],
		getActiveFile: () => null,
		getLeaf: () => null,
		revealLeaf: async () => {},
		openLinkText: async () => {},
	};
	return {
		getFileCalls,
		vault: {
			adapter,
			configDir: ".obsidian",
			getName: () => "TestVault",
			getMarkdownFiles: () => files,
			getAbstractFileByPath(p) {
				getFileCalls.push(p);
				return fileByPath.get(p) ?? null;
			},
			read: async () => "",
		},
		metadataCache: {
			resolvedLinks,
			getFileCache: (file) => caches.get(file.path) ?? null,
		},
		workspace,
	};
}

function createObsidianMockPlugin() {
	const mockCode = `
export class Plugin {
	constructor(app, manifest) {
		this.app = app;
		this.manifest = manifest;
		this._events = [];
	}
	addStatusBarItem() { return { setText() {} }; }
	registerView() {}
	addRibbonIcon() {}
	addCommand() {}
	registerEvent(ref) { this._events.push(ref); }
	addSettingTab() {}
	async loadData() { return null; }
	async saveData() {}
}
export class Notice {
	constructor(message) {
		globalThis.__kmTestNotices.push(String(message));
	}
}
export class TFile {}
export class TFolder {}
export function getLanguage() { return "zh"; }
export class ItemView {
	constructor(leaf) {
		this.leaf = leaf;
		this.app = leaf.app;
		this.containerEl = leaf.containerEl;
		this.contentEl = leaf.contentEl;
		this._actions = [];
		this._events = [];
	}
	addAction(icon, title, cb) {
		const action = { icon, title, cb };
		this._actions.push(action);
		return action;
	}
	registerEvent(ref) {
		this._events.push(ref);
	}
	unload() {
		for (const ref of this._events) {
			if (this.app && this.app.workspace && this.app.workspace.offref) {
				this.app.workspace.offref(ref);
			}
		}
		this._events = [];
	}
}
export class PluginSettingTab {
	constructor(app, plugin) {
		this.app = app;
		this.plugin = plugin;
	}
}
export class Setting {
	setName() { return this; }
	setDesc() { return this; }
	addText() { return this; }
	addDropdown() { return this; }
	addToggle() { return this; }
	addSlider() { return this; }
	addButton() { return this; }
}
export class Modal {}
export class WorkspaceLeaf {}
export const Platform = { isDesktop: true, isDesktopApp: true, isMobile: false };
export function normalizePath(p) { return String(p || "").replace(/\\\\/g, "/"); }
export function requestUrl() { throw new Error("Unexpected requestUrl call"); }
export function arrayBufferToBase64(buf) { return Buffer.from(buf).toString("base64"); }
export function base64ToArrayBuffer(b64) {
	const b = Buffer.from(b64, "base64");
	return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
`;
	const mockPath = path.join(tmpRoot, "obsidian-mock.mjs");
	fs.writeFileSync(mockPath, mockCode, "utf8");
	return {
		name: "mock-obsidian",
		setup(build) {
			build.onResolve({ filter: /^obsidian$/ }, () => ({ path: mockPath }));
		},
	};
}

function buildSampleMapData() {
	return {
		points: [
			{ path: "Notes/alpha.md", title: "alpha", folder: "Notes", x: 0.2, y: 0.3, clusterId: 0, ctime: 1700000000000 },
			{ path: "Notes/beta.md", title: "beta", folder: "Notes", x: 0.6, y: 0.7, clusterId: 0, ctime: 1700000100000 },
			{ path: "Notes/gamma.md", title: "gamma", folder: "Notes", x: 0.8, y: 0.4, clusterId: 1, ctime: 1700000200000 },
		],
		clusters: [
			{ id: 0, x: 0.4, y: 0.5, density: 0.9, domain: "Core", badge: "C", notes: [], firstCtime: 1700000000000 },
			{ id: 1, x: 0.8, y: 0.4, density: 0.6, domain: "Edge", badge: "E", notes: [], firstCtime: 1700000200000 },
		],
		densityGrid: [[0.1, 0.2], [0.3, 0.4]],
		gridWidth: 160,
		gridHeight: 160,
		gridBounds: [-0.15, 1.15],
		minX: -0.15,
		maxX: 1.15,
		minY: -0.15,
		maxY: 1.15,
		timestamp: 1700000500000,
		links: [{ source: "Notes/alpha.md", target: "Notes/beta.md" }],
	};
}

function createFakeShadowMountTracker() {
	const mounts = [];
	const fn = (_mountEl, bootstrapData) => {
		const record = {
			bootstrapData,
			locatedPaths: [],
			focusSearchCalls: 0,
			toggleWikilinksCalls: 0,
			disposed: false,
		};
		mounts.push(record);
		return {
			locateNote(p) {
				record.locatedPaths.push(p);
			},
			focusSearch() {
				record.focusSearchCalls += 1;
			},
			toggleWikilinks() {
				record.toggleWikilinksCalls += 1;
			},
			applySearchResults() {},
			dispose() {
				record.disposed = true;
			},
		};
	};
	return { mounts, getShadowMount: () => fn };
}

async function createLoadedPlugin(app) {
	const plugin = new mod.PluginDefault(app, { id: "knowledge-topography", dir: ".obsidian/plugins/knowledge-topography" });
	activePlugins.push(plugin);
	await plugin.onload();
	return plugin;
}

function flushEventLoop(ms = 25) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

before(async () => {
	hasPrevWindow = "window" in globalThis;
	prevWindow = globalThis.window;
	globalThis.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
	};
	globalThis.__kmTestNotices = noticeMessages;

	tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-startup-perf-test-"));
	const entryPath = path.join(tmpRoot, "entry.ts");
	const outPath = path.join(tmpRoot, "bundle.mjs");
	fs.writeFileSync(
		entryPath,
		`
import { TFile } from "obsidian";
import PluginDefault, { serializeMapStateV2, deserializeMapState } from ${JSON.stringify(path.join(repoRoot, "src/main.ts"))};
import { KnowledgeMapView } from ${JSON.stringify(path.join(repoRoot, "src/views/KnowledgeMapView.ts"))};
import { HtmlMapGenerator } from ${JSON.stringify(path.join(repoRoot, "src/services/htmlGenerator.ts"))};
import { DEFAULT_SETTINGS } from ${JSON.stringify(path.join(repoRoot, "src/types.ts"))};
export {
	TFile,
	PluginDefault,
	serializeMapStateV2,
	deserializeMapState,
	KnowledgeMapView,
	HtmlMapGenerator,
	DEFAULT_SETTINGS,
};
`,
		"utf8"
	);
	await esbuild.build({
		entryPoints: [entryPath],
		bundle: true,
		format: "esm",
		platform: "node",
		target: "es2020",
		outfile: outPath,
		plugins: [createObsidianMockPlugin()],
		define: {
			__KM_RENDERER_JS__: '""',
			__KM_RENDERER_CSS__: '""',
			__KM_UMAP_WORKER_JS__: '""',
		},
		external: ["node:*", "fs", "path", "os", "child_process", "readline", "url", "crypto", "http", "https", "stream", "util", "events", "buffer"],
		logLevel: "silent",
	});
	mod = await import(pathToFileURL(outPath).href);
});

afterEach(() => {
	while (activePlugins.length > 0) {
		const plugin = activePlugins.pop();
		plugin.onunload();
	}
});

after(() => {
	if (hasPrevWindow) {
		globalThis.window = prevWindow;
	} else {
		delete globalThis.window;
	}
	delete globalThis.__kmTestNotices;
	if (tmpRoot) {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("Seam 1: onOpen defers map_state load and mount until layoutReady fires and yields to event loop", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const leaf = { app, containerEl: contentEl, contentEl };
	const view = new mod.KnowledgeMapView(leaf, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		assert.equal(adapter.readCalls.length, 0);
		assert.equal(tracker.mounts.length, 0);

		app.workspace.triggerLayoutReady();
		assert.equal(tracker.mounts.length, 0);

		await flushEventLoop();
		assert.equal(adapter.readCalls.filter((p) => p === statePath).length, 1);
		assert.equal(tracker.mounts.length, 1);
		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 1: onOpen skips loading and mounting while hidden until visible and resized or workspace changes", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, adapter, layoutReady: true });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(0, 0);
	const leaf = { app, containerEl: contentEl, contentEl };
	const view = new mod.KnowledgeMapView(leaf, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		await flushEventLoop();
		assert.equal(adapter.readCalls.length, 0);
		assert.equal(tracker.mounts.length, 0);

		contentEl.clientWidth = 900;
		contentEl.clientHeight = 700;
		view.onResize();
		await flushEventLoop();
		assert.equal(adapter.readCalls.filter((p) => p === statePath).length, 1);
		assert.equal(tracker.mounts.length, 1);
		await view.onClose();

		const hiddenEl = makeMockElement(0, 0);
		const app2 = makeApp({ files, adapter, layoutReady: true });
		adapter.readCalls.length = 0;
		const plugin2 = await createLoadedPlugin(app2);
		const view2 = new mod.KnowledgeMapView({ app: app2, containerEl: hiddenEl, contentEl: hiddenEl }, plugin2);
		await view2.onOpen();
		await flushEventLoop();
		assert.equal(adapter.readCalls.length, 0);
		assert.equal(tracker.mounts.length, 1);

		hiddenEl.clientWidth = 640;
		hiddenEl.clientHeight = 480;
		app2.workspace.emit("active-leaf-change");
		await flushEventLoop();
		assert.equal(adapter.readCalls.filter((p) => p === statePath).length, 1);
		assert.equal(tracker.mounts.length, 2);
		await view2.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 1: onClose cancels pending deferred load and in-flight ensureMapStateLoaded before mount", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const app = makeApp({ adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const view = new mod.KnowledgeMapView({ app, containerEl: contentEl, contentEl }, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		await view.onClose();
		app.workspace.triggerLayoutReady();
		await flushEventLoop();
		assert.equal(adapter.readCalls.length, 0);
		assert.equal(tracker.mounts.length, 0);

		let releaseRead;
		const pendingAdapter = createMemoryAdapter({
			onRead: async (p, textFiles) => {
				if (p === statePath) {
					await new Promise((resolve) => {
						releaseRead = resolve;
					});
					return textFiles.get(p);
				}
				return undefined;
			},
		});
		await pendingAdapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));
		const app2 = makeApp({ adapter: pendingAdapter, layoutReady: true });
		const plugin2 = await createLoadedPlugin(app2);
		const contentEl2 = makeMockElement(800, 600);
		const view2 = new mod.KnowledgeMapView({ app: app2, containerEl: contentEl2, contentEl: contentEl2 }, plugin2);
		await view2.onOpen();
		await flushEventLoop();
		assert.equal(typeof releaseRead, "function");

		await view2.onClose();
		releaseRead();
		await flushEventLoop();
		assert.equal(tracker.mounts.length, 0);
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 1: locateNote and focusSearch called before deferred mount replay once render completes", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const view = new mod.KnowledgeMapView({ app, containerEl: contentEl, contentEl }, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		assert.equal(view.locateNote("Notes/alpha.md"), false);
		assert.equal(view.focusSearch(), false);
		assert.equal(tracker.mounts.length, 0);

		app.workspace.triggerLayoutReady();
		await flushEventLoop();
		assert.equal(tracker.mounts.length, 1);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);
		assert.equal(tracker.mounts[0].focusSearchCalls, 1);
		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 2: deserializeMapState skips KDE densityGrid recomputation on v2 payload", () => {
	const sample = buildSampleMapData();
	const v2 = mod.serializeMapStateV2(sample);
	const restored = mod.deserializeMapState(v2);

	assert.ok(restored);
	assert.deepEqual(restored.densityGrid, []);
	assert.equal(restored.points.length, 3);
	assert.equal(restored.points[0].path, "Notes/alpha.md");
	assert.equal(restored.clusters.length, 2);
	assert.equal(restored.clusters[0].domain, "Core");
	assert.deepEqual(restored.links, [{ source: "Notes/alpha.md", target: "Notes/beta.md" }]);
});

test("Seam 2: loadMapState avoids getAbstractFileByPath pass and preserves deserialized ctime", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	const sample = buildSampleMapData();
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(sample)));

	const files = [
		makeTFile("Notes/alpha.md", { stat: { ctime: 1800000000000, mtime: 1800000001000, size: 120 } }),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, adapter });
	const plugin = await createLoadedPlugin(app);
	await plugin.loadMapState();

	assert.equal(app.getFileCalls.length, 0);
	const loaded = plugin.getMapData();
	assert.ok(loaded);
	assert.equal(loaded.points[0].ctime, 1700000000000);
	assert.equal(loaded.points[1].ctime, 1700000100000);
	assert.equal(loaded.points[2].ctime, 1700000200000);
});

test("Seam 2: loadMapState loads legacy v1 state and migrates map_state.json to compact v2 in background", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	const legacyV1 = buildSampleMapData();
	await adapter.write(statePath, JSON.stringify(legacyV1));

	const app = makeApp({ adapter });
	const plugin = await createLoadedPlugin(app);
	await plugin.loadMapState();

	const loaded = plugin.getMapData();
	assert.ok(loaded);
	assert.equal(loaded.points.length, 3);
	assert.deepEqual(loaded.densityGrid, []);

	await flushEventLoop();
	const migratedRaw = JSON.parse(await adapter.read(statePath));
	assert.equal(migratedRaw.version, 2);
	const restored = mod.deserializeMapState(migratedRaw);
	assert.ok(restored);
	assert.equal(restored.points.length, 3);
	assert.deepEqual(restored.links, [{ source: "Notes/alpha.md", target: "Notes/beta.md" }]);
});

test("Seam 3: view.render preserves persisted links when metadataCache.resolvedLinks is empty", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, resolvedLinks: {}, adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const view = new mod.KnowledgeMapView({ app, containerEl: contentEl, contentEl }, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		await plugin.ensureMapStateLoaded();
		await view.render();

		assert.equal(tracker.mounts.length, 1);
		const boot = tracker.mounts[0].bootstrapData;
		assert.equal(boot.lk.length, 2);
		assert.equal(boot.pt[boot.lk[0]][0], "Notes/alpha.md");
		assert.equal(boot.pt[boot.lk[1]][0], "Notes/beta.md");
		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 3: view.render refreshes links from populated resolvedLinks even when note links become empty", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const resolvedLinks = {
		"Notes/alpha.md": {},
		"Notes/beta.md": { "Notes/gamma.md": 1 },
	};
	const app = makeApp({ files, resolvedLinks, adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const view = new mod.KnowledgeMapView({ app, containerEl: contentEl, contentEl }, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		await plugin.ensureMapStateLoaded();
		await view.render();

		assert.equal(tracker.mounts.length, 1);
		const boot = tracker.mounts[0].bootstrapData;
		assert.equal(boot.lk.length, 2);
		assert.equal(boot.pt[boot.lk[0]][0], "Notes/beta.md");
		assert.equal(boot.pt[boot.lk[1]][0], "Notes/gamma.md");
		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Seam 3: ensureMapStateLoaded plus view.render resolves file timestamps at most once per point", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, resolvedLinks: {}, adapter, layoutReady: false });
	const plugin = await createLoadedPlugin(app);
	const contentEl = makeMockElement(800, 600);
	const view = new mod.KnowledgeMapView({ app, containerEl: contentEl, contentEl }, plugin);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view.onOpen();
		await plugin.ensureMapStateLoaded();
		await view.render();

		assert.equal(app.getFileCalls.length, 3);
		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});
