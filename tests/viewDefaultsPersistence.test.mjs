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
const activePlugins = [];

function createMemoryAdapter() {
	const textFiles = new Map();
	const binaryFiles = new Map();
	return {
		textFiles,
		binaryFiles,
		async exists(p) {
			return textFiles.has(p) || binaryFiles.has(p);
		},
		async read(p) {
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

function makeTFile(filePath) {
	const file = new mod.TFile();
	file.path = filePath;
	const parts = filePath.split("/");
	const base = parts[parts.length - 1];
	file.basename = base.endsWith(".md") ? base.slice(0, -3) : base;
	file.extension = base.includes(".") ? base.split(".").pop() : "";
	const parentPath = parts.length > 1 ? parts.slice(0, -1).join("/") : "/";
	file.parent = { path: parentPath };
	file.stat = { ctime: 1700000000000, mtime: 1700000001000, size: 120 };
	return file;
}

function makeApp({ files = [], adapter = createMemoryAdapter(), layoutReady = true } = {}) {
	const fileByPath = new Map(files.map((f) => [f.path, f]));
	const listeners = new Map();
	const workspace = {
		layoutReady,
		onLayoutReady(cb) {
			if (workspace.layoutReady) cb();
		},
		on(eventName, cb) {
			if (!listeners.has(eventName)) listeners.set(eventName, new Set());
			const ref = { eventName, cb };
			listeners.get(eventName).add(ref);
			return ref;
		},
		offref(ref) {
			if (!ref || !ref.eventName) return;
			const bucket = listeners.get(ref.eventName);
			if (bucket) bucket.delete(ref);
		},
		getLeavesOfType: () => [],
		getActiveFile: () => null,
		getLeaf: () => null,
		revealLeaf: async () => {},
		openLinkText: async () => {},
	};
	return {
		vault: {
			adapter,
			configDir: ".obsidian",
			getName: () => "TestVault",
			getMarkdownFiles: () => files,
			getAllLoadedFiles: () => [],
			getAbstractFileByPath: (p) => fileByPath.get(p) ?? null,
			read: async () => "",
		},
		metadataCache: {
			resolvedLinks: {},
			getFileCache: () => null,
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
	async loadData() { return globalThis.__kmTestStoredData ?? null; }
	async saveData(data) {
		globalThis.__kmTestSaveCalls.push(JSON.parse(JSON.stringify(data)));
		globalThis.__kmTestStoredData = JSON.parse(JSON.stringify(data));
	}
}
export class Notice {
	constructor() {}
}
export class TFile {}
export class TFolder {}
export function getLanguage() { return "en"; }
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
	setHeading() { return this; }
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
	const fn = (_mountEl, bootstrapData, callbacks) => {
		const record = {
			bootstrapData,
			callbacks,
			disposed: false,
		};
		mounts.push(record);
		return {
			locateNote() {},
			focusSearch() {},
			toggleWikilinks() {},
			applySearchResults() {},
			dispose() {
				record.disposed = true;
			},
		};
	};
	return { mounts, getShadowMount: () => fn };
}

async function createLoadedPlugin(app, storedData = null) {
	globalThis.__kmTestStoredData = storedData;
	globalThis.__kmTestSaveCalls = [];
	const plugin = new mod.PluginDefault(app, { id: "knowledge-topography", dir: ".obsidian/plugins/knowledge-topography" });
	activePlugins.push(plugin);
	await plugin.onload();
	return plugin;
}

before(async () => {
	hasPrevWindow = "window" in globalThis;
	prevWindow = globalThis.window;
	globalThis.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
	};
	globalThis.__kmTestStoredData = null;
	globalThis.__kmTestSaveCalls = [];

	tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-view-defaults-test-"));
	const entryPath = path.join(tmpRoot, "entry.ts");
	const outPath = path.join(tmpRoot, "bundle.mjs");
	fs.writeFileSync(
		entryPath,
		`
import { TFile } from "obsidian";
import PluginDefault, { serializeMapStateV2 } from ${JSON.stringify(path.join(repoRoot, "src/main.ts"))};
import { KnowledgeMapView } from ${JSON.stringify(path.join(repoRoot, "src/views/KnowledgeMapView.ts"))};
import { KnowledgeMapSettingTab } from ${JSON.stringify(path.join(repoRoot, "src/settings.ts"))};
import { HtmlMapGenerator } from ${JSON.stringify(path.join(repoRoot, "src/services/htmlGenerator.ts"))};
import { DEFAULT_SETTINGS } from ${JSON.stringify(path.join(repoRoot, "src/types.ts"))};
export {
	TFile,
	PluginDefault,
	serializeMapStateV2,
	KnowledgeMapView,
	KnowledgeMapSettingTab,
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
	globalThis.__kmTestStoredData = null;
	globalThis.__kmTestSaveCalls = [];
});

after(() => {
	if (hasPrevWindow) {
		globalThis.window = prevWindow;
	} else {
		delete globalThis.window;
	}
	delete globalThis.__kmTestStoredData;
	delete globalThis.__kmTestSaveCalls;
	if (tmpRoot) {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("loadSettings applies defaults and normalizes defaultViewMode and boolean flags", async () => {
	const app = makeApp();
	const pluginDefault = await createLoadedPlugin(app, null);
	assert.equal(pluginDefault.settings.defaultViewMode, "2d");
	assert.equal(pluginDefault.settings.defaultShowWikilinks, false);
	assert.equal(pluginDefault.settings.defaultSearchCollapsed, false);
	assert.equal(pluginDefault.settings.defaultHudHidden, false);

	const pluginRestored = await createLoadedPlugin(app, {
		defaultViewMode: "25d",
		defaultShowWikilinks: true,
		defaultSearchCollapsed: true,
		defaultHudHidden: true,
	});
	assert.equal(pluginRestored.settings.defaultViewMode, "25d");
	assert.equal(pluginRestored.settings.defaultShowWikilinks, true);
	assert.equal(pluginRestored.settings.defaultSearchCollapsed, true);
	assert.equal(pluginRestored.settings.defaultHudHidden, true);

	const pluginNormalized = await createLoadedPlugin(app, {
		defaultViewMode: "invalid-mode",
		defaultShowWikilinks: 1,
		defaultSearchCollapsed: 0,
		defaultHudHidden: null,
		camera3dState: { azimuth: "bad", elevation: 0.7, distance: 0.9, zRatio: 0.36, cx: 0, cy: 0 },
	});
	assert.equal(pluginNormalized.settings.defaultViewMode, "2d");
	assert.equal(pluginNormalized.settings.defaultShowWikilinks, true);
	assert.equal(pluginNormalized.settings.defaultSearchCollapsed, false);
	assert.equal(pluginNormalized.settings.defaultHudHidden, false);
	assert.equal(pluginNormalized.settings.camera3dState, null);
});

test("KnowledgeMapView.render encodes persisted defaults and saves callback changes across restart", async () => {
	const adapter = createMemoryAdapter();
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const files = [
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const app = makeApp({ files, adapter });
	const plugin1 = await createLoadedPlugin(app, null);

	const contentEl1 = makeMockElement(1024, 768);
	const view1 = new mod.KnowledgeMapView({ app, containerEl: contentEl1, contentEl: contentEl1 }, plugin1);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		await view1.onOpen();
		await plugin1.ensureMapStateLoaded();
		await view1.render();

		assert.equal(tracker.mounts.length, 1);
		const boot1 = tracker.mounts[0].bootstrapData;
		assert.equal(boot1.vm, "2d");
		assert.equal(boot1.wl, 0);
		assert.equal(boot1.sc, 0);
		assert.equal(boot1.hh, 0);

		const cb1 = tracker.mounts[0].callbacks;
		cb1.onViewModeChange("25d");
		cb1.onWikilinksChange(true);
		cb1.onSearchCollapseChange(true);
		cb1.onHudVisibilityChange(true);
		const cameraState = { azimuth: 0.6, elevation: 0.7, distance: 0.9, zRatio: 0.36, cx: 0.2, cy: -0.1 };
		cb1.onCamera3dChange(cameraState);
		await new Promise((resolve) => setTimeout(resolve, 10));

		assert.equal(plugin1.settings.defaultViewMode, "25d");
		assert.equal(plugin1.settings.defaultShowWikilinks, true);
		assert.equal(plugin1.settings.defaultSearchCollapsed, true);
		assert.equal(plugin1.settings.defaultHudHidden, true);
		assert.deepEqual(plugin1.settings.camera3dState, cameraState);
		assert.equal(globalThis.__kmTestSaveCalls.length, 5);
		const lastSaved = globalThis.__kmTestSaveCalls[globalThis.__kmTestSaveCalls.length - 1];
		assert.equal(lastSaved.defaultViewMode, "25d");
		assert.equal(lastSaved.defaultShowWikilinks, true);
		assert.equal(lastSaved.defaultSearchCollapsed, true);
		assert.equal(lastSaved.defaultHudHidden, true);
		assert.deepEqual(lastSaved.camera3dState, cameraState);

		const exportedPath = await plugin1.exportStandaloneHtml();
		const exportedHtml = await adapter.read(exportedPath);
		assert.ok(exportedHtml.includes('data-view-mode="25d"'));
		assert.ok(exportedHtml.includes('data-hud-hidden="true"'));

		await view1.onClose();

		const plugin2 = new mod.PluginDefault(app, { id: "knowledge-topography", dir: ".obsidian/plugins/knowledge-topography" });
		activePlugins.push(plugin2);
		await plugin2.onload();
		const contentEl2 = makeMockElement(1024, 768);
		const view2 = new mod.KnowledgeMapView({ app, containerEl: contentEl2, contentEl: contentEl2 }, plugin2);
		await view2.onOpen();
		await plugin2.ensureMapStateLoaded();
		await view2.render();

		assert.equal(tracker.mounts.length, 2);
		const boot2 = tracker.mounts[1].bootstrapData;
		assert.equal(boot2.vm, "25d");
		assert.equal(boot2.wl, 1);
		assert.equal(boot2.sc, 1);
		assert.equal(boot2.hh, 1);
		assert.deepEqual(boot2.cam, [0.6, 0.7, 0.9, 0.36, 0.2, -0.1]);

		await view2.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("KnowledgeMapSettingTab exposes view defaults in getSettingDefinitions", async () => {
	const app = makeApp();
	const plugin = await createLoadedPlugin(app, null);
	const tab = new mod.KnowledgeMapSettingTab(app, plugin);
	const defs = tab.getSettingDefinitions();
	const interactionGroup = defs.find((d) => d && d.type === "group" && d.heading === "Dynamic Interaction");
	assert.ok(interactionGroup);
	const itemNames = interactionGroup.items.map((item) => item.name);
	assert.ok(itemNames.includes("Default View Mode"));
	assert.ok(itemNames.includes("Default Show Wikilinks"));
	assert.ok(itemNames.includes("Default Collapse Search Box"));
	assert.ok(itemNames.includes("Default Hide Floating Controls"));
});
