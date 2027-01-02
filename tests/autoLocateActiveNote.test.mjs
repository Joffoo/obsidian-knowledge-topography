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

function makeMarkdownLeaf(file) {
	return {
		view: {
			file,
		},
	};
}

function makeApp({ files = [], adapter = createMemoryAdapter(), layoutReady = true, initialActiveFile = null } = {}) {
	const fileByPath = new Map(files.map((f) => [f.path, f]));
	const listeners = new Map();
	const layoutReadyCallbacks = [];
	const leavesByType = new Map();
	let lastActiveFile = initialActiveFile;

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
		setLeavesForType(viewType, leaves) {
			leavesByType.set(viewType, leaves);
		},
		getLeavesOfType(viewType) {
			return leavesByType.get(viewType) ?? [];
		},
		getActiveFile() {
			return lastActiveFile;
		},
		activateLeaf(leaf) {
			if (leaf && leaf.view && leaf.view.file instanceof mod.TFile) {
				lastActiveFile = leaf.view.file;
			}
			workspace.emit("active-leaf-change", leaf ?? null);
		},
		openFile(file) {
			lastActiveFile = file ?? null;
			workspace.emit("file-open", file ?? null);
		},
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
		this.commandsById = new Map();
	}
	addStatusBarItem() { return { setText() {} }; }
	registerView() {}
	addRibbonIcon() {}
	addCommand(cmd) {
		this.commandsById.set(cmd.id, cmd);
		return cmd;
	}
	registerEvent(ref) { this._events.push(ref); }
	addSettingTab() {}
	async loadData() { return globalThis.__kmTestStoredData ?? null; }
	async saveData() {}
}
export class Notice {
	constructor() {}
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
			disposed: false,
		};
		mounts.push(record);
		return {
			locateNote(p) {
				record.locatedPaths.push(p);
			},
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
	const plugin = new mod.PluginDefault(app, { id: "knowledge-topography", dir: ".obsidian/plugins/knowledge-topography" });
	activePlugins.push(plugin);
	await plugin.onload();
	return plugin;
}

async function mountMapView(app, plugin) {
	const adapter = app.vault.adapter;
	const statePath = ".obsidian/plugins/knowledge-topography/map_state.json";
	await adapter.write(statePath, JSON.stringify(mod.serializeMapStateV2(buildSampleMapData())));

	const contentEl = makeMockElement(800, 600);
	const mapLeaf = { app, containerEl: contentEl, contentEl, view: null };
	const view = new mod.KnowledgeMapView(mapLeaf, plugin);
	mapLeaf.view = view;
	app.workspace.setLeavesForType(mod.KNOWLEDGE_MAP_VIEW_TYPE, [mapLeaf]);

	await view.onOpen();
	await plugin.ensureMapStateLoaded();
	await view.render();
	return { mapLeaf, view };
}

before(async () => {
	hasPrevWindow = "window" in globalThis;
	prevWindow = globalThis.window;
	globalThis.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
	};
	globalThis.__kmTestStoredData = null;

	tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-auto-locate-test-"));
	const entryPath = path.join(tmpRoot, "entry.ts");
	const outPath = path.join(tmpRoot, "bundle.mjs");
	fs.writeFileSync(
		entryPath,
		`
import { TFile } from "obsidian";
import PluginDefault, { serializeMapStateV2 } from ${JSON.stringify(path.join(repoRoot, "src/main.ts"))};
import { KnowledgeMapView, KNOWLEDGE_MAP_VIEW_TYPE } from ${JSON.stringify(path.join(repoRoot, "src/views/KnowledgeMapView.ts"))};
import { HtmlMapGenerator } from ${JSON.stringify(path.join(repoRoot, "src/services/htmlGenerator.ts"))};
export {
	TFile,
	PluginDefault,
	serializeMapStateV2,
	KnowledgeMapView,
	KNOWLEDGE_MAP_VIEW_TYPE,
	HtmlMapGenerator,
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
});

after(() => {
	if (hasPrevWindow) {
		globalThis.window = prevWindow;
	} else {
		delete globalThis.window;
	}
	delete globalThis.__kmTestStoredData;
	if (tmpRoot) {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("Slice 1: focusing map leaf and clicking back to the same note does not re-locate", async () => {
	const alphaFile = makeTFile("Notes/alpha.md");
	const app = makeApp({ files: [alphaFile], layoutReady: true });
	const plugin = await createLoadedPlugin(app);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		const { mapLeaf, view } = await mountMapView(app, plugin);
		const alphaLeaf = makeMarkdownLeaf(alphaFile);

		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		app.workspace.activateLeaf(mapLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Slice 2: note already open at startup does not spuriously locate on first focus back", async () => {
	const alphaFile = makeTFile("Notes/alpha.md");
	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		const appDeferred = makeApp({
			files: [alphaFile],
			layoutReady: false,
			initialActiveFile: alphaFile,
		});
		const pluginDeferred = await createLoadedPlugin(appDeferred);
		appDeferred.workspace.triggerLayoutReady();
		const mounted1 = await mountMapView(appDeferred, pluginDeferred);
		const alphaLeaf1 = makeMarkdownLeaf(alphaFile);

		appDeferred.workspace.activateLeaf(mounted1.mapLeaf);
		appDeferred.workspace.activateLeaf(alphaLeaf1);
		assert.deepEqual(tracker.mounts[0].locatedPaths, []);
		await mounted1.view.onClose();

		const appImmediate = makeApp({
			files: [alphaFile],
			layoutReady: true,
			initialActiveFile: alphaFile,
		});
		const pluginImmediate = await createLoadedPlugin(appImmediate);
		const mounted2 = await mountMapView(appImmediate, pluginImmediate);
		const alphaLeaf2 = makeMarkdownLeaf(alphaFile);

		appImmediate.workspace.activateLeaf(mounted2.mapLeaf);
		appImmediate.workspace.activateLeaf(alphaLeaf2);
		assert.deepEqual(tracker.mounts[1].locatedPaths, []);
		await mounted2.view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Slice 3: switching to a different note via leaf switch or same-leaf file-open locates once and ignores non-md", async () => {
	const alphaFile = makeTFile("Notes/alpha.md");
	const betaFile = makeTFile("Notes/beta.md");
	const pngFile = makeTFile("Assets/diagram.png");
	const app = makeApp({ files: [alphaFile, betaFile, pngFile], layoutReady: true });
	const plugin = await createLoadedPlugin(app);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		const { view } = await mountMapView(app, plugin);
		const alphaLeaf = makeMarkdownLeaf(alphaFile);
		const betaLeaf = makeMarkdownLeaf(betaFile);

		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		app.workspace.openFile(betaFile);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/beta.md"]);

		app.workspace.activateLeaf(betaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/beta.md"]);

		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/beta.md", "Notes/alpha.md"]);

		app.workspace.openFile(pngFile);
		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/beta.md", "Notes/alpha.md"]);

		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Slice 4: closing all notes resets tracking while transient file-open null keeps it", async () => {
	const alphaFile = makeTFile("Notes/alpha.md");
	const app = makeApp({ files: [alphaFile], layoutReady: true });
	const plugin = await createLoadedPlugin(app);

	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		const { view } = await mountMapView(app, plugin);
		const alphaLeaf = makeMarkdownLeaf(alphaFile);

		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		app.workspace.emit("file-open", null);
		app.workspace.activateLeaf(alphaLeaf);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		app.workspace.openFile(null);
		app.workspace.openFile(alphaFile);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/alpha.md"]);

		await view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});

test("Slice 5: locate-active-note always locates and syncs tracking while autoLocateActiveNote=false suppresses auto locate", async () => {
	const alphaFile = makeTFile("Notes/alpha.md");
	const betaFile = makeTFile("Notes/beta.md");
	const tracker = createFakeShadowMountTracker();
	const origGetShadowMount = mod.HtmlMapGenerator.getShadowMount;
	mod.HtmlMapGenerator.getShadowMount = tracker.getShadowMount;
	try {
		const app1 = makeApp({ files: [alphaFile], layoutReady: true });
		const plugin1 = await createLoadedPlugin(app1);
		const mounted1 = await mountMapView(app1, plugin1);
		const alphaLeaf1 = makeMarkdownLeaf(alphaFile);
		const cmd1 = plugin1.commandsById.get("locate-active-note");

		assert.equal(cmd1.checkCallback(true), false);
		app1.workspace.activateLeaf(alphaLeaf1);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md"]);

		assert.equal(cmd1.checkCallback(true), true);
		assert.equal(cmd1.checkCallback(false), true);
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/alpha.md"]);

		app1.workspace.activateLeaf(mounted1.mapLeaf);
		app1.workspace.activateLeaf(alphaLeaf1);
		assert.deepEqual(tracker.mounts[0].locatedPaths, ["Notes/alpha.md", "Notes/alpha.md"]);
		await mounted1.view.onClose();

		const app2 = makeApp({ files: [alphaFile, betaFile], layoutReady: true });
		const plugin2 = await createLoadedPlugin(app2, { autoLocateActiveNote: false });
		const mounted2 = await mountMapView(app2, plugin2);
		const alphaLeaf2 = makeMarkdownLeaf(alphaFile);
		const betaLeaf2 = makeMarkdownLeaf(betaFile);
		const cmd2 = plugin2.commandsById.get("locate-active-note");

		app2.workspace.activateLeaf(alphaLeaf2);
		app2.workspace.openFile(betaFile);
		app2.workspace.activateLeaf(betaLeaf2);
		assert.deepEqual(tracker.mounts[1].locatedPaths, []);

		cmd2.checkCallback(false);
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.deepEqual(tracker.mounts[1].locatedPaths, ["Notes/beta.md"]);

		plugin2.settings.autoLocateActiveNote = true;
		app2.workspace.activateLeaf(mounted2.mapLeaf);
		app2.workspace.activateLeaf(betaLeaf2);
		assert.deepEqual(tracker.mounts[1].locatedPaths, ["Notes/beta.md"]);
		await mounted2.view.onClose();
	} finally {
		mod.HtmlMapGenerator.getShadowMount = origGetShadowMount;
	}
});
