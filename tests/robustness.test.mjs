import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const repoRoot = process.cwd();
let tmpRoot;
let mod;
let prevWindow;
let hasPrevWindow = false;
let noticeMessages = [];
let mockRequestUrlImpl = async () => {
	throw new Error("Unexpected requestUrl call");
};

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

function makeTFile(filePath, opts = {}) {
	const file = new mod.TFile();
	file.path = filePath;
	const parts = filePath.split("/");
	const base = parts[parts.length - 1];
	file.basename = base.endsWith(".md") ? base.slice(0, -3) : base;
	file.extension = base.includes(".") ? base.split(".").pop() : "";
	const parentPath = parts.length > 1 ? parts.slice(0, -1).join("/") : "/";
	file.parent = { path: parentPath };
	if ("stat" in opts) {
		file.stat = opts.stat;
	} else {
		file.stat = { ctime: 1700000000000, mtime: 1700000001000, size: 120 };
	}
	return file;
}

function makeApp({ files = [], contents = new Map(), readFn = null, caches = new Map(), resolvedLinks = {}, adapter = createMemoryAdapter() } = {}) {
	const fileByPath = new Map(files.map((f) => [f.path, f]));
	return {
		vault: {
			adapter,
			configDir: ".obsidian",
			getName: () => "TestVault",
			getMarkdownFiles: () => files,
			getAbstractFileByPath: (p) => fileByPath.get(p) ?? null,
			read: async (file) => {
				if (readFn) return await readFn(file);
				if (contents.has(file.path)) return contents.get(file.path);
				const err = new Error(`ENOENT: no such file or directory, open '${file.path}'`);
				err.code = "ENOENT";
				throw err;
			},
		},
		metadataCache: {
			resolvedLinks,
			getFileCache: (file) => caches.get(file.path) ?? null,
		},
		workspace: {
			getLeavesOfType: () => [],
			getActiveFile: () => null,
			getLeaf: () => null,
			revealLeaf: async () => {},
			on: () => ({}),
		},
	};
}

function createObsidianMockPlugin() {
	const mockCode = `
export class Plugin {
	constructor(app, manifest) {
		this.app = app;
		this.manifest = manifest;
	}
	addStatusBarItem() { return { setText() {} }; }
	registerView() {}
	addRibbonIcon() {}
	addCommand() {}
	registerEvent() {}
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
		this.contentEl = { empty() {}, createDiv() { return this; } };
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
export function requestUrl(params) { return globalThis.__kmTestRequestUrl(params); }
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

before(async () => {
	hasPrevWindow = "window" in globalThis;
	prevWindow = globalThis.window;
	globalThis.window = {
		setTimeout: globalThis.setTimeout.bind(globalThis),
		clearTimeout: globalThis.clearTimeout.bind(globalThis),
	};
	globalThis.__kmTestNotices = noticeMessages;
	globalThis.__kmTestRequestUrl = (params) => mockRequestUrlImpl(params);

	tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-robustness-test-"));
	const entryPath = path.join(tmpRoot, "entry.ts");
	const outPath = path.join(tmpRoot, "bundle.mjs");
	fs.writeFileSync(
		entryPath,
		`
import { TFile } from "obsidian";
import PluginDefault, { serializeMapStateV2, deserializeMapState, hasReusableClusterNames } from ${JSON.stringify(path.join(repoRoot, "src/main.ts"))};
import { VaultIndexer, resolveNoteTimestamp, EMBEDDING_PASSAGE_VERSION, buildNoteEmbeddingPayload } from ${JSON.stringify(path.join(repoRoot, "src/services/indexer.ts"))};
import { EmbeddingCacheManager, buildEmbeddingProfileKey } from ${JSON.stringify(path.join(repoRoot, "src/services/cache.ts"))};
import { EmbeddingService, DEFAULT_LOCAL_MAX_SEQ_LEN } from ${JSON.stringify(path.join(repoRoot, "src/services/embedding.ts"))};
import { SpatialComputer, computeRowMean, meanCenterAndNormalizeRows } from ${JSON.stringify(path.join(repoRoot, "src/services/spatial.ts"))};
import { projectIncremental } from ${JSON.stringify(path.join(repoRoot, "src/services/fastUmap.ts"))};
import { DEFAULT_SETTINGS } from ${JSON.stringify(path.join(repoRoot, "src/types.ts"))};
export {
	TFile,
	PluginDefault,
	serializeMapStateV2,
	deserializeMapState,
	hasReusableClusterNames,
	VaultIndexer,
	resolveNoteTimestamp,
	EMBEDDING_PASSAGE_VERSION,
	buildNoteEmbeddingPayload,
	EmbeddingCacheManager,
	buildEmbeddingProfileKey,
	EmbeddingService,
	DEFAULT_LOCAL_MAX_SEQ_LEN,
	SpatialComputer,
	computeRowMean,
	meanCenterAndNormalizeRows,
	projectIncremental,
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

after(() => {
	if (hasPrevWindow) {
		globalThis.window = prevWindow;
	} else {
		delete globalThis.window;
	}
	delete globalThis.__kmTestNotices;
	delete globalThis.__kmTestRequestUrl;
	if (tmpRoot) {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("VaultIndexer.readSnippetsForNotes skips missing ENOENT files and records errors", async () => {
	const files = [
		makeTFile("00-Inbox/DoNotTouch-Photobook/prompts/ab-selection-log.md"),
		makeTFile("Notes/alpha.md"),
		makeTFile("Notes/beta.md"),
		makeTFile("Notes/gamma.md"),
	];
	const contents = new Map([
		["Notes/alpha.md", "Alpha content about knowledge graphs"],
		["Notes/beta.md", "Beta content about semantic search"],
		["Notes/gamma.md", "Gamma content about topography"],
	]);
	const app = makeApp({ files, contents });
	const indexer = new mod.VaultIndexer(app, { ...mod.DEFAULT_SETTINGS });
	const metas = indexer.scanMetadata();

	const skipped = [];
	const items = await indexer.readSnippetsForNotes(metas, undefined, (p) => skipped.push(p));

	assert.equal(items.length, 3);
	assert.deepEqual(items.map((i) => i.path), ["Notes/alpha.md", "Notes/beta.md", "Notes/gamma.md"]);
	assert.deepEqual(skipped, ["00-Inbox/DoNotTouch-Photobook/prompts/ab-selection-log.md"]);
	assert.equal(typeof indexer.getLastReadErrors, "function");
	const errs = indexer.getLastReadErrors();
	assert.equal(errs.length, 1);
	assert.equal(errs[0].path, "00-Inbox/DoNotTouch-Photobook/prompts/ab-selection-log.md");
	assert.match(errs[0].reason, /ENOENT/);
});

test("VaultIndexer.extractNoteMetadata returns cached tags and empty snippet on ENOENT", async () => {
	const missingFile = makeTFile("00-Inbox/missing.md");
	const caches = new Map([[missingFile.path, { tags: [{ tag: "#ai" }] }]]);
	const app = makeApp({ files: [missingFile], contents: new Map(), caches });
	const indexer = new mod.VaultIndexer(app, { ...mod.DEFAULT_SETTINGS });

	const meta = await indexer.extractNoteMetadata(missingFile);

	assert.deepEqual(meta, { tags: ["ai"], snippet: "" });
});

test("resolveNoteTimestamp and scanMetadata tolerate missing file.stat", () => {
	const fileWithoutStat = makeTFile("Notes/no-stat.md", { stat: undefined });
	const app = makeApp({ files: [fileWithoutStat] });
	const ts = mod.resolveNoteTimestamp(app, fileWithoutStat, "date");
	assert.ok(Number.isFinite(ts) && ts > 0);

	const indexer = new mod.VaultIndexer(app, { ...mod.DEFAULT_SETTINGS });
	const metas = indexer.scanMetadata();
	assert.equal(metas.length, 1);
	assert.ok(Number.isFinite(metas[0].ctime) && metas[0].ctime > 0);
	assert.equal(metas[0].mtime, 0);
	assert.equal(metas[0].size, 0);
});

test("VaultIndexer.scanMetadata excludes folders specified with Windows backslashes", () => {
	const files = [
		makeTFile("00-Inbox/DoNotTouch-Photobook/prompts/ab-selection-log.md"),
		makeTFile("_templates/sub/a.md"),
		makeTFile("Notes/keep.md"),
	];
	const app = makeApp({ files });
	const indexer = new mod.VaultIndexer(app, {
		...mod.DEFAULT_SETTINGS,
		excludedFolders: "00-Inbox\\DoNotTouch-Photobook, _templates\\sub",
	});
	const metas = indexer.scanMetadata();
	assert.deepEqual(metas.map((m) => m.path), ["Notes/keep.md"]);
});

test("EmbeddingCacheManager.load resets cache when cache.bin is truncated", async () => {
	const adapter = createMemoryAdapter();
	const app = makeApp({ adapter });
	const plugin = { manifest: { dir: "plugin" } };
	const profileKey = mod.buildEmbeddingProfileKey({ ...mod.DEFAULT_SETTINGS });

	const writer = new mod.EmbeddingCacheManager(app, plugin, "int8");
	await writer.load();
	writer.ensureProfile(profileKey);
	for (let i = 0; i < 5; i++) {
		writer.set(`Notes/n${i}.md`, {
			path: `Notes/n${i}.md`,
			title: `n${i}`,
			folder: "Notes",
			mtime: 1000 + i,
			ctime: 1000 + i,
			vector: [1, i * 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
		});
	}
	await writer.save("int8");

	const fullBin = adapter.binaryFiles.get("plugin/cache.bin");
	adapter.binaryFiles.set("plugin/cache.bin", fullBin.slice(0, Math.floor(fullBin.byteLength / 2)));

	const reader = new mod.EmbeddingCacheManager(app, plugin, "int8");
	await reader.load();

	assert.equal(reader.size(), 0);
	assert.equal(reader.getDimension(), null);
	assert.equal(reader.hasValid("Notes/n0.md", 1000, profileKey), false);
});

test("EmbeddingCacheManager.load handles corrupt index with null dimension and rebuilds cleanly", async () => {
	const adapter = createMemoryAdapter();
	const app = makeApp({ adapter });
	const plugin = { manifest: { dir: "plugin" } };
	const profileKey = mod.buildEmbeddingProfileKey({ ...mod.DEFAULT_SETTINGS });

	adapter.textFiles.set(
		"plugin/cache.idx",
		JSON.stringify({
			version: 3,
			profileKey,
			dimension: null,
			precision: "int8",
			folders: ["Notes"],
			entries: [["a", 0, 1000, 1000]],
		})
	);
	adapter.binaryFiles.set("plugin/cache.bin", new ArrayBuffer(0));

	const cm = new mod.EmbeddingCacheManager(app, plugin, "int8");
	await cm.load();
	assert.equal(cm.size(), 0);
	assert.deepEqual(await cm.loadVectorsForCompute(), []);

	cm.ensureProfile(profileKey);
	cm.set("Notes/a.md", {
		path: "Notes/a.md",
		title: "a",
		folder: "Notes",
		mtime: 2000,
		ctime: 2000,
		vector: [1, 0, 0, 0],
	});
	await cm.save("int8");

	const reloaded = new mod.EmbeddingCacheManager(app, plugin, "int8");
	await reloaded.load();
	assert.equal(reloaded.size(), 1);
	assert.equal(reloaded.hasValid("Notes/a.md", 2000, profileKey), true);
});

test("EmbeddingService rejects hanging API requests on timeout and cancel immediately", async () => {
	const app = makeApp();
	const settings = {
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
	};
	const note = {
		path: "Notes/timeout.md",
		title: "timeout",
		folder: "Notes",
		mtime: 1,
		ctime: 1,
		size: 10,
		contentSnippet: "content",
	};

	const timeoutService = new mod.EmbeddingService(app, settings, {
		requestUrlFn: () => new Promise(() => {}),
		requestTimeoutMs: 40,
		backoffBaseMs: 5,
	});
	const t0 = Date.now();
	await assert.rejects(() => timeoutService.computeEmbeddings([note]), /超时/);
	await assert.rejects(() => timeoutService.computeQueryEmbedding("hello"), /超时/);
	assert.ok(Date.now() - t0 < 1500);

	const cancelService = new mod.EmbeddingService(app, settings, {
		requestUrlFn: () => new Promise(() => {}),
		requestTimeoutMs: 5000,
		backoffBaseMs: 5,
	});
	const c0 = Date.now();
	const pending = cancelService.computeEmbeddings([note]);
	setTimeout(() => cancelService.cancel(), 20);
	await assert.rejects(() => pending, /用户取消了计算任务/);
	assert.ok(Date.now() - c0 < 1000);
});

test("EmbeddingService splits batch on HTTP 413, truncates single long note on HTTP 400, and fails fast on HTTP 401", async () => {
	const app = makeApp();
	const settings = {
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
	};
	const makeNote = (idx, snippet = "hello world") => ({
		path: `Notes/n${idx}.md`,
		title: `n${idx}`,
		folder: "Notes",
		mtime: idx,
		ctime: idx,
		size: snippet.length,
		contentSnippet: snippet,
	});

	const service413 = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async (params) => {
			const payload = JSON.parse(params.body);
			if (payload.input.length > 2) {
				return { status: 413, text: "payload too large", headers: {}, json: { message: "payload too large" } };
			}
			return {
				status: 200,
				text: "",
				headers: {},
				json: { data: payload.input.map((txt, index) => ({ index, embedding: [txt.length, index + 1] })) },
			};
		},
	});
	const res413 = await service413.computeEmbeddings([makeNote(1), makeNote(2), makeNote(3), makeNote(4), makeNote(5)]);
	assert.equal(res413.size, 5);
	for (let i = 1; i <= 5; i++) {
		assert.ok(res413.has(`Notes/n${i}.md`));
	}

	const service400 = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async (params) => {
			const payload = JSON.parse(params.body);
			if (payload.input.some((txt) => txt.length > 400)) {
				return { status: 400, text: "input too long", headers: {}, json: { message: "input too long" } };
			}
			return {
				status: 200,
				text: "",
				headers: {},
				json: { data: payload.input.map((txt, index) => ({ index, embedding: [1, txt.length] })) },
			};
		},
	});
	const res400 = await service400.computeEmbeddings([
		makeNote(1, "short text"),
		makeNote(2, "x".repeat(1000)),
		makeNote(3, "another short note"),
	]);
	assert.equal(res400.size, 3);
	assert.ok(res400.get("Notes/n2.md")[1] <= 400);

	let calls401 = 0;
	const service401 = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async () => {
			calls401++;
			return { status: 401, text: "unauthorized", headers: {}, json: { message: "unauthorized" } };
		},
	});
	await assert.rejects(
		() => service401.computeEmbeddings([makeNote(1), makeNote(2), makeNote(3), makeNote(4)]),
		/HTTP 401/
	);
	assert.equal(calls401, 1);
});

test("EmbeddingService.computeQueryEmbedding retries transient 503 and rejects non-JSON 200 cleanly", async () => {
	const app = makeApp();
	const settings = {
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
	};

	let attempts = 0;
	const retryService = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async () => {
			attempts++;
			if (attempts === 1) {
				return { status: 503, text: "service unavailable", headers: {}, json: { message: "busy" } };
			}
			return { status: 200, text: "", headers: {}, json: { data: [{ embedding: [0.1, 0.2, 0.3] }] } };
		},
	});
	const vec = await retryService.computeQueryEmbedding("test");
	assert.deepEqual(vec, [0.1, 0.2, 0.3]);
	assert.equal(attempts, 2);

	const htmlService = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async () => ({
			status: 200,
			text: "<html>bad gateway</html>",
			headers: {},
			get json() {
				throw new SyntaxError("Unexpected token '<'");
			},
		}),
	});
	await assert.rejects(() => htmlService.computeQueryEmbedding("test"), /API 返回向量格式异常/);
});

test("deserializeMapState rejects corrupt base64, invalid bounds, and oversized grids while preserving valid round-trip", () => {
	const validMapData = {
		points: [
			{ path: "A/one.md", title: "one", folder: "A", x: 0.2, y: 0.3, clusterId: 0, ctime: 1700000000000 },
			{ path: "A/two.md", title: "two", folder: "A", x: 0.4, y: 0.5, clusterId: 0, ctime: 1700000060000 },
			{ path: "B/three.md", title: "three", folder: "B", x: 0.8, y: 0.7, clusterId: 1, ctime: 1700000120000 },
		],
		clusters: [
			{ id: 0, x: 0.3, y: 0.4, density: 0.9, domain: "Alpha", badge: "1", notes: [], firstCtime: 1700000000000 },
			{ id: 1, x: 0.8, y: 0.7, density: 0.7, domain: "Beta", badge: "2", notes: [], firstCtime: 1700000120000 },
		],
		densityGrid: [[0]],
		gridWidth: 160,
		gridHeight: 160,
		gridBounds: [-0.15, 1.15],
		minX: -0.15,
		maxX: 1.15,
		minY: -0.15,
		maxY: 1.15,
		timestamp: 1700000120000,
		links: [{ source: "A/one.md", target: "B/three.md" }],
	};
	const serialized = mod.serializeMapStateV2(validMapData);

	assert.equal(mod.deserializeMapState({ ...serialized, coordsB64: "!!!not-base64!!!" }), null);
	assert.equal(mod.deserializeMapState({ ...serialized, gridBounds: [Number.NaN, 1.15] }), null);
	assert.equal(mod.deserializeMapState({ ...serialized, gridBounds: [1, 1] }), null);
	assert.equal(mod.deserializeMapState({ ...serialized, pointBounds: [0, Number.NaN, 0, 1] }), null);
	assert.equal(mod.deserializeMapState({ ...serialized, gridWidth: 999999 }), null);

	const restored = mod.deserializeMapState(serialized);
	assert.ok(restored);
	assert.equal(restored.points.length, 3);
	assert.equal(restored.links.length, 1);
	assert.ok(Math.abs(restored.points[0].x - 0.2) < 0.001);
});

test("SpatialComputer.computeMapDataAsync reprojects NaN anchor coordinates and projectIncremental stays finite on zero vector", async () => {
	const cachedList = [
		{ path: "A/1.md", title: "1", folder: "A", mtime: 1, ctime: 1, vector: [1, 0, 0, 0] },
		{ path: "A/2.md", title: "2", folder: "A", mtime: 1, ctime: 1, vector: [0.9, 0.1, 0, 0] },
		{ path: "A/3.md", title: "3", folder: "A", mtime: 1, ctime: 1, vector: [0, 1, 0, 0] },
		{ path: "A/4.md", title: "4", folder: "A", mtime: 1, ctime: 1, vector: [0, 0.9, 0.1, 0] },
		{ path: "A/5.md", title: "5", folder: "A", mtime: 1, ctime: 1, vector: [0, 0, 1, 0] },
		{ path: "A/6.md", title: "6", folder: "A", mtime: 1, ctime: 1, vector: [0, 0, 0.9, 0.1] },
		{ path: "A/7.md", title: "7", folder: "A", mtime: 1, ctime: 1, vector: [0, 0, 0, 1] },
		{ path: "A/8.md", title: "8", folder: "A", mtime: 1, ctime: 1, vector: [0.1, 0, 0, 0.9] },
	];
	const previousMapData = {
		points: cachedList.map((c, idx) => ({
			path: c.path,
			title: c.title,
			folder: c.folder,
			x: idx === 0 ? Number.NaN : 0.1 + idx * 0.1,
			y: 0.2 + (idx % 4) * 0.2,
			clusterId: 0,
			ctime: 1,
		})),
		clusters: [{ id: 0, x: 0.5, y: 0.5, density: 1, domain: "A", badge: "1", notes: [], firstCtime: 1 }],
		densityGrid: [[1]],
		gridWidth: 160,
		gridHeight: 160,
		gridBounds: [-0.15, 1.15],
		minX: -0.15,
		maxX: 1.15,
		minY: -0.15,
		maxY: 1.15,
		timestamp: 1,
	};
	const spatial = new mod.SpatialComputer();
	const res = await spatial.computeMapDataAsync(cachedList, 24, {
		previousMapData,
		disableWorker: true,
	});
	for (const pt of res.points) {
		assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `Expected finite coords for ${pt.path}`);
	}

	const existingVectors = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
	const existingCoords = new Float32Array([0.1, 0.1, 0.5, 0.8, 0.9, 0.2]);
	const zeroQuery = new Float32Array([0, 0, 0, 0]);
	const projected = mod.projectIncremental(existingVectors, existingCoords, 3, zeroQuery, 1, 4, { k: 2 });
	assert.ok(Number.isFinite(projected[0]) && projected[0] >= 0 && projected[0] <= 1);
	assert.ok(Number.isFinite(projected[1]) && projected[1] >= 0 && projected[1] <= 1);
});

test("KnowledgeMapPlugin.generateMap succeeds when notes vanish in Stage 1 and Stage 4 and reports skipped count", async () => {
	noticeMessages.length = 0;
	const files = [
		makeTFile("00-Inbox/DoNotTouch-Photobook/prompts/ab-selection-log.md"),
		makeTFile("Notes/n1.md"),
		makeTFile("Notes/n2.md"),
		makeTFile("Notes/n3.md"),
		makeTFile("Notes/n4.md"),
	];
	const readCounts = new Map();
	const adapter = createMemoryAdapter();
	const app = makeApp({
		files,
		adapter,
		readFn: async (file) => {
			const count = (readCounts.get(file.path) ?? 0) + 1;
			readCounts.set(file.path, count);
			if (file.path === files[0].path) {
				const err = new Error(`ENOENT: no such file or directory, open '${file.path}'`);
				err.code = "ENOENT";
				throw err;
			}
			if (file.path === files[1].path && count >= 2) {
				const err = new Error(`ENOENT: no such file or directory, open '${file.path}'`);
				err.code = "ENOENT";
				throw err;
			}
			return `Content for ${file.basename} about knowledge topography and notes`;
		},
	});
	const plugin = new mod.PluginDefault(app, { dir: "plugin", id: "knowledge-topography", name: "Knowledge Topography", version: "0.2.5" });
	plugin.loadData = async () => ({
		...mod.DEFAULT_SETTINGS,
		locale: "zh",
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
		llmBaseUrl: "",
		llmApiKey: "",
	});
	await plugin.onload();
	plugin.embeddingService = new mod.EmbeddingService(app, plugin.settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async (params) => {
			const payload = JSON.parse(params.body);
			return {
				status: 200,
				text: "",
				headers: {},
				json: {
					data: payload.input.map((_txt, idx) => ({
						index: idx,
						embedding: [
							idx === 0 ? 1 : 0.1,
							idx === 1 ? 1 : 0.1,
							idx === 2 ? 1 : 0.1,
							idx === 3 ? 1 : 0.1,
							0.2,
							0.3,
							0.4,
							0.5,
						],
					})),
				},
			};
		},
	});

	await plugin.generateMap(false);

	const mapData = plugin.getMapData();
	assert.ok(mapData);
	assert.equal(mapData.points.length, 4);
	assert.equal(mapData.points.some((p) => p.path === files[0].path), false);
	assert.equal(plugin.lastErrorStack, "");
	assert.equal(plugin.cacheManager.getMeta(files[0].path), undefined);
	assert.ok(noticeMessages.some((m) => m.includes("跳过") && m.includes("1")));
	plugin.onunload();
});

test("KnowledgeMapPlugin.renameSummitsOnly succeeds when a cluster representative note is missing on disk", async () => {
	noticeMessages.length = 0;
	const missingRep = makeTFile("Notes/vanished-rep.md");
	const intactNote = makeTFile("Notes/intact.md");
	const adapter = createMemoryAdapter();
	const caches = new Map([[missingRep.path, { tags: [{ tag: "#摄影" }] }]]);
	const app = makeApp({
		files: [missingRep, intactNote],
		contents: new Map([[intactNote.path, "关于摄影构图和光影的笔记"]]),
		caches,
		adapter,
	});
	const plugin = new mod.PluginDefault(app, { dir: "plugin", id: "knowledge-topography", name: "Knowledge Topography", version: "0.2.5" });
	plugin.loadData = async () => ({
		...mod.DEFAULT_SETTINGS,
		locale: "zh",
		llmBaseUrl: "",
		llmApiKey: "",
	});
	await plugin.onload();
	const mapData = {
		points: [
			{ path: missingRep.path, title: "vanished-rep", folder: "Notes", x: 0.2, y: 0.2, clusterId: 0, ctime: 1700000000000 },
			{ path: intactNote.path, title: "intact", folder: "Notes", x: 0.3, y: 0.3, clusterId: 0, ctime: 1700000001000 },
		],
		clusters: [
			{ id: 0, x: 0.25, y: 0.25, density: 1, domain: "领域 1", badge: "1", notes: [], firstCtime: 1700000000000 },
		],
		densityGrid: [[1]],
		gridWidth: 160,
		gridHeight: 160,
		gridBounds: [-0.15, 1.15],
		minX: -0.15,
		maxX: 1.15,
		minY: -0.15,
		maxY: 1.15,
		timestamp: 1700000001000,
	};
	await adapter.write("plugin/map_state.json", JSON.stringify(mod.serializeMapStateV2(mapData)));

	await plugin.renameSummitsOnly();

	const updated = plugin.getMapData();
	assert.ok(updated);
	assert.equal(updated.clusters[0].domain, "摄影");
	plugin.onunload();
});

test("generateMap sends heading-breadcrumb chunks without tags/folder, retains code-heavy and heading-only notes, skips empty notes, and pools one vector per note", async () => {
	assert.equal(mod.EMBEDDING_PASSAGE_VERSION, "v2-hchunk4");
	noticeMessages.length = 0;

	const folderSecret = "SECRET_FOLDER_ALPHA_999";
	const tagSecret = "SECRET_TAG_BETA_888";

	const longNoteFile = makeTFile(`${folderSecret}/long-architecture.md`);
	const codeNoteFile = makeTFile(`${folderSecret}/code-snippet.md`);
	const outlineNoteFile = makeTFile(`${folderSecret}/outline-only.md`);
	const emptyNoteFile = makeTFile(`${folderSecret}/truly-empty.md`);

	const pad = (label, targetLen = 400) => `${label} `.repeat(Math.ceil(targetLen / (label.length + 1))).slice(0, targetLen).trim();
	const longNoteContent = [
		"---",
		`tags: [${tagSecret}]`,
		"date: 2025-01-01",
		"---",
		"%% hidden obsidian comment %%",
		"<!-- hidden html comment -->",
		"# long-architecture",
		`Overview intro paragraph. ${pad("intro", 420)}`,
		"## Ingestion Stage",
		`Pipeline collects raw documents. ${pad("ingestion", 420)}`,
		"## Middle Retrieval",
		`Vector quantization and MIDDLE_MARKER_XYZ accelerate lookup. ${pad("retrieval", 420)}`,
		"## Evaluation Metrics",
		`Recall and NDCG verify ranking stability. ${pad("metrics", 320)}`,
		"## Tail Synthesis",
		`Final TAIL_CONCEPT_QUANTUM_777 drives downstream mapping. ${pad("tail", 520)}`,
	].join("\r\n");

	const codeNoteContent = [
		"---",
		`tags: [${tagSecret}]`,
		"---",
		"```typescript",
		"export function computeVectorProjection(sourceMatrix: number[], targetDim: number) {",
		"  return sourceMatrix.slice(0, targetDim);",
		"}",
		"```",
	].join("\n");

	const outlineNoteContent = [
		"# outline-only",
		"## Core Principles",
		"### Modular Isolation",
		"## Deployment Checklist",
	].join("\n");

	const emptyNoteContent = [
		"---",
		`tags: [${tagSecret}]`,
		"---",
		"%% only comment %%",
		"   ",
		"<!-- only html -->",
	].join("\n");

	const files = [longNoteFile, codeNoteFile, outlineNoteFile, emptyNoteFile];
	const contents = new Map([
		[longNoteFile.path, longNoteContent],
		[codeNoteFile.path, codeNoteContent],
		[outlineNoteFile.path, outlineNoteContent],
		[emptyNoteFile.path, emptyNoteContent],
	]);
	const caches = new Map([
		[longNoteFile.path, { tags: [{ tag: `#${tagSecret}` }], frontmatter: { tags: [tagSecret] } }],
		[codeNoteFile.path, { tags: [{ tag: `#${tagSecret}` }], frontmatter: { tags: [tagSecret] } }],
		[outlineNoteFile.path, { tags: [{ tag: `#${tagSecret}` }] }],
		[emptyNoteFile.path, { tags: [{ tag: `#${tagSecret}` }] }],
	]);

	const adapter = createMemoryAdapter();
	const app = makeApp({ files, contents, caches, adapter });
	const plugin = new mod.PluginDefault(app, {
		dir: "plugin",
		id: "knowledge-topography",
		name: "Knowledge Topography",
		version: "0.2.5",
	});
	plugin.loadData = async () => ({
		...mod.DEFAULT_SETTINGS,
		locale: "zh",
		maxCharsPerNote: 1000,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
		llmBaseUrl: "",
		llmApiKey: "",
	});
	await plugin.onload();

	const capturedInputs = [];
	const embedForText = (txt) => {
		const isTail = txt.includes("TAIL_CONCEPT_QUANTUM_777");
		const isMid = txt.includes("MIDDLE_MARKER_XYZ");
		const isCode = txt.includes("[code:typescript");
		const isOutline = txt.includes("Core Principles / Modular Isolation / Deployment Checklist");
		return [
			isTail ? 1.0 : 0.05,
			isMid ? 1.0 : 0.05,
			isCode ? 1.0 : 0.05,
			isOutline ? 1.0 : 0.05,
			0.1,
			0.1,
		];
	};

	plugin.embeddingService = new mod.EmbeddingService(app, plugin.settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async (params) => {
			const payload = JSON.parse(params.body);
			for (const inp of payload.input) {
				capturedInputs.push(inp);
			}
			return {
				status: 200,
				text: "",
				headers: {},
				json: {
					data: payload.input.map((inp, index) => ({
						index,
						embedding: embedForText(inp),
					})),
				},
			};
		},
	});

	await plugin.generateMap(false);

	const mapData = plugin.getMapData();
	assert.ok(mapData);
	assert.equal(mapData.points.length, 3);
	assert.equal(mapData.points.some((p) => p.path === emptyNoteFile.path), false);
	assert.equal(mapData.points.some((p) => p.path === codeNoteFile.path), true);
	assert.equal(mapData.points.some((p) => p.path === outlineNoteFile.path), true);
	assert.equal(plugin.cacheManager.size(), 3);

	assert.ok(capturedInputs.length >= 6);
	for (const inp of capturedInputs) {
		assert.equal(inp.includes(folderSecret), false, `folder leaked into embedding input: ${inp}`);
		assert.equal(inp.includes(tagSecret), false, `tag leaked into embedding input: ${inp}`);
		assert.equal(inp.includes("hidden obsidian comment"), false);
		assert.equal(inp.includes("hidden html comment"), false);
	}

	assert.ok(
		capturedInputs.some((inp) => inp.includes("long-architecture > Middle Retrieval") && inp.includes("MIDDLE_MARKER_XYZ"))
	);
	assert.ok(
		capturedInputs.some((inp) => inp.includes("long-architecture > Tail Synthesis") && inp.includes("TAIL_CONCEPT_QUANTUM_777"))
	);
	assert.ok(
		capturedInputs.some((inp) => inp.includes("[code:typescript") && inp.includes("computeVectorProjection"))
	);
	assert.ok(
		capturedInputs.some((inp) => inp.includes("Core Principles / Modular Isolation / Deployment Checklist"))
	);

	const searchResults = await plugin.searchTopography("TAIL_CONCEPT_QUANTUM_777");
	assert.ok(searchResults.length > 0);
	assert.equal(searchResults[0].path, longNoteFile.path);

	const cachedVectors = await plugin.cacheManager.loadVectorsForCompute();
	const longCached = cachedVectors.find((c) => c.path === longNoteFile.path);
	assert.ok(longCached);
	const normSq = longCached.vector.reduce((s, v) => s + v * v, 0);
	assert.ok(Math.abs(Math.sqrt(normSq) - 1) < 0.05);

	plugin.onunload();
});

test("buildNoteEmbeddingPayload enforces clean markdown stripping and zero tag/folder leakage", () => {
	const raw = [
		"---",
		"tags: [private-tag]",
		"---",
		"> [!info] Callout Title",
		"> Callout text with [link](https://example.com/secret) and **bold** and <b>html</b>",
		"| ColA | ColB |",
		"| --- | --- |",
		"| val1 | val2 |",
		"---",
		"Visit https://example.org/bare-url for details.",
	].join("\r\n");

	const payload = mod.buildNoteEmbeddingPayload(raw, "TestDoc", 600);
	assert.ok(payload.contentSnippet.includes("Callout Title"));
	assert.ok(payload.contentSnippet.includes("val1 val2"));
	assert.equal(payload.contentSnippet.includes("private-tag"), false);
	assert.equal(payload.contentSnippet.includes("[!info]"), false);
	assert.equal(payload.contentSnippet.includes("https://"), false);
	assert.equal(payload.contentSnippet.includes("<b>"), false);
	assert.equal(payload.embeddingSegments.length, 1);
	assert.equal(payload.embeddingSegments[0].title, "TestDoc");
	assert.equal(payload.embeddingSegments[0].weight, 1.0);
});

test("buildNoteEmbeddingPayload keeps short multi-heading notes in one chunk and splits long notes", () => {
	const shortRaw = [
		"# ShortNote",
		"## Background",
		"Short overview paragraph explaining the concept briefly.",
		"## Method",
		"Simple two-step procedure used in daily notes.",
		"## Takeaway",
		"One concise conclusion sentence to remember.",
	].join("\n");

	const shortPayload = mod.buildNoteEmbeddingPayload(shortRaw, "ShortNote", 1000);
	assert.equal(shortPayload.embeddingSegments.length, 1);
	assert.equal(shortPayload.embeddingSegments[0].title, "ShortNote");
	assert.equal(shortPayload.embeddingSegments[0].weight, 1.0);
	assert.ok(shortPayload.embeddingSegments[0].text.includes("Background"));
	assert.ok(shortPayload.embeddingSegments[0].text.includes("Method"));
	assert.ok(shortPayload.embeddingSegments[0].text.includes("Takeaway"));
	assert.ok(shortPayload.embeddingSegments[0].text.includes("concise conclusion"));
	assert.equal(shortPayload.embeddingSegments[0].text.includes("ShortNote >"), false);

	const pad = (label, len) => `${label} `.repeat(Math.ceil(len / (label.length + 1))).slice(0, len).trim();
	const longRaw = [
		"# LongNote",
		"## Opening",
		pad("opening", 320),
		"## Middle",
		pad("middle", 320),
		"## Ending",
		pad("ending", 320),
	].join("\n");

	const longPayload = mod.buildNoteEmbeddingPayload(longRaw, "LongNote", 1000);
	assert.equal(longPayload.embeddingSegments.length, 3);
	assert.equal(longPayload.embeddingSegments[0].weight, 1.5);
	assert.equal(longPayload.embeddingSegments[1].weight, 1.0);
	assert.equal(longPayload.embeddingSegments[2].weight, 1.0);
	assert.ok(longPayload.embeddingSegments[1].title.includes("LongNote > Middle"));
	assert.ok(longPayload.embeddingSegments[2].title.includes("LongNote > Ending"));

	const singlePayload = mod.buildNoteEmbeddingPayload(longRaw, "LongNote", 1000, "single-pass");
	assert.equal(singlePayload.embeddingSegments.length, 1);
	assert.equal(singlePayload.embeddingSegments[0].title, "LongNote");
	assert.equal(singlePayload.embeddingSegments[0].weight, 1.0);
	assert.ok(singlePayload.embeddingSegments[0].text.length <= 1000);
});

test("EmbeddingService throws clear error on mixed chunk dimensions for the same note", async () => {
	const app = makeApp();
	const settings = {
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "test-model",
	};
	const note = {
		path: "Notes/mixed-dim.md",
		title: "mixed-dim",
		folder: "Notes",
		mtime: 1,
		ctime: 1,
		size: 100,
		contentSnippet: "summary",
		embeddingSegments: [
			{ title: "mixed-dim > A", text: "first chunk", weight: 1.5 },
			{ title: "mixed-dim > B", text: "second chunk", weight: 1.0 },
		],
	};
	const svc = new mod.EmbeddingService(app, settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async () => ({
			status: 200,
			text: "",
			headers: {},
			json: {
				data: [
					{ index: 0, embedding: [1, 0, 0] },
					{ index: 1, embedding: [0, 1] },
				],
			},
		}),
	});
	await assert.rejects(() => svc.computeEmbeddings([note]), /混合向量维度/);
});

test("SpatialComputer.computeMapData and meanCenterAndNormalizeRows handle identical and zero vectors without NaN or input mutation", () => {
	const input = new Float32Array([
		1, 2, 3,
		1, 2, 3,
		1, 2, 3,
	]);
	const snapshot = new Float32Array(input);
	const mean = mod.computeRowMean(input, 3, 3);
	const centered = mod.meanCenterAndNormalizeRows(input, 3, 3, mean);
	assert.deepEqual(Array.from(input), Array.from(snapshot));
	for (let i = 0; i < centered.length; i++) {
		assert.ok(Number.isFinite(centered[i]));
	}
	const rowNorm = Math.hypot(centered[0], centered[1], centered[2]);
	assert.ok(Math.abs(rowNorm - 1) < 1e-5);

	const zeros = new Float32Array(6);
	const centeredZeros = mod.meanCenterAndNormalizeRows(zeros, 2, 3);
	for (let i = 0; i < centeredZeros.length; i++) {
		assert.equal(centeredZeros[i], 0);
	}

	const identicalCached = [
		{ path: "A/1.md", title: "1", folder: "A", mtime: 1, ctime: 1, vector: [0.5, 0.5, 0.5, 0.5] },
		{ path: "A/2.md", title: "2", folder: "A", mtime: 1, ctime: 1, vector: [0.5, 0.5, 0.5, 0.5] },
		{ path: "A/3.md", title: "3", folder: "A", mtime: 1, ctime: 1, vector: [0.5, 0.5, 0.5, 0.5] },
		{ path: "A/4.md", title: "4", folder: "A", mtime: 1, ctime: 1, vector: [0.5, 0.5, 0.5, 0.5] },
	];
	const rawCopy = identicalCached.map((c) => [...c.vector]);
	const spatial = new mod.SpatialComputer();
	const mapData = spatial.computeMapData(identicalCached, 24);
	assert.equal(mapData.points.length, 4);
	for (const pt of mapData.points) {
		assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
	}
	for (let i = 0; i < identicalCached.length; i++) {
		assert.deepEqual(identicalCached[i].vector, rawCopy[i]);
	}
});

test("buildEmbeddingProfileKey versions passage strategy, maxCharsPerNote, and local maxSeqLen, and changing maxCharsPerNote resets cache in generateMap", async () => {
	noticeMessages.length = 0;
	const apiKey600 = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1/",
		embeddingModelName: "embed-model",
		maxCharsPerNote: 600,
	});
	const apiKey1200 = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		embeddingModelName: "embed-model",
		maxCharsPerNote: 1200,
	});
	const apiKeyZero = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		embeddingModelName: "embed-model",
		maxCharsPerNote: 0,
	});
	const apiKeyTiny = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		embeddingModelName: "embed-model",
		maxCharsPerNote: 10,
	});
	const localKey600 = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "local-path",
		localModelPath: "E:\\Models\\jina\\",
		maxCharsPerNote: 600,
	});

	assert.equal(apiKey600, `openai-api::https://example.invalid/v1::embed-model::${mod.EMBEDDING_PASSAGE_VERSION}::mode=pool::chars=600`);
	assert.equal(apiKey1200, `openai-api::https://example.invalid/v1::embed-model::${mod.EMBEDDING_PASSAGE_VERSION}::mode=pool::chars=1200`);
	assert.equal(apiKeyZero, apiKey600);
	assert.equal(apiKeyTiny, `openai-api::https://example.invalid/v1::embed-model::${mod.EMBEDDING_PASSAGE_VERSION}::mode=pool::chars=50`);
	assert.notEqual(apiKey600, apiKey1200);
	assert.equal(
		localKey600,
		`local-path::E:/Models/jina::${mod.EMBEDDING_PASSAGE_VERSION}::mode=pool::chars=600::seq=${mod.DEFAULT_LOCAL_MAX_SEQ_LEN}`
	);
	const apiKeySingle1200 = mod.buildEmbeddingProfileKey({
		...mod.DEFAULT_SETTINGS,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		embeddingModelName: "embed-model",
		embeddingStrategy: "single-pass",
		maxCharsPerNote: 1200,
	});
	assert.equal(
		apiKeySingle1200,
		`openai-api::https://example.invalid/v1::embed-model::${mod.EMBEDDING_PASSAGE_VERSION}::mode=single::chars=1200`
	);
	assert.notEqual(apiKey1200, apiKeySingle1200);

	const pad = (label, len) => `${label} `.repeat(Math.ceil(len / (label.length + 1))).slice(0, len).trim();
	const files = [
		makeTFile("Notes/doc1.md"),
		makeTFile("Notes/doc2.md"),
		makeTFile("Notes/doc3.md"),
	];
	const contents = new Map([
		[files[0].path, `# Doc1\n## Intro\n${pad("alpha", 1100)}\n## Tail\n${pad("omega", 300)}`],
		[files[1].path, `# Doc2\n## Intro\n${pad("beta", 1100)}\n## Tail\n${pad("sigma", 300)}`],
		[files[2].path, `# Doc3\n## Intro\n${pad("gamma", 1100)}\n## Tail\n${pad("theta", 300)}`],
	]);
	const adapter = createMemoryAdapter();
	const app = makeApp({ files, contents, adapter });
	const plugin = new mod.PluginDefault(app, {
		dir: "plugin",
		id: "knowledge-topography",
		name: "Knowledge Topography",
		version: "0.2.5",
	});
	plugin.loadData = async () => ({
		...mod.DEFAULT_SETTINGS,
		locale: "zh",
		maxCharsPerNote: 600,
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "embed-model",
		llmBaseUrl: "",
		llmApiKey: "",
	});
	await plugin.onload();

	const recordedBatches = [];
	const createMockEmbeddingService = () =>
		new mod.EmbeddingService(app, plugin.settings, {
			requestTimeoutMs: 2000,
			backoffBaseMs: 5,
			requestUrlFn: async (params) => {
				const payload = JSON.parse(params.body);
				recordedBatches.push(payload.input);
				return {
					status: 200,
					text: "",
					headers: {},
					json: {
						data: payload.input.map((inp, index) => ({
							index,
							embedding: [inp.length / 1000, index + 1, plugin.settings.maxCharsPerNote / 600, 0.5],
						})),
					},
				};
			},
		});

	plugin.embeddingService = createMockEmbeddingService();
	await plugin.generateMap(false);
	const firstRunInputs = recordedBatches.flat();
	assert.equal(firstRunInputs.length, 6);
	assert.equal(plugin.cacheManager.size(), 3);
	for (const f of files) {
		assert.equal(plugin.cacheManager.hasValid(f.path, f.stat.mtime, apiKey600), true);
	}

	recordedBatches.length = 0;
	await plugin.generateMap(false);
	assert.equal(recordedBatches.flat().length, 0);

	recordedBatches.length = 0;
	noticeMessages.length = 0;
	plugin.settings.maxCharsPerNote = 1200;
	plugin.indexer.updateSettings(plugin.settings);
	plugin.embeddingService.updateSettings(plugin.settings);

	await plugin.generateMap(false);
	const rerunInputs = recordedBatches.flat();
	assert.equal(rerunInputs.length, 6);
	assert.ok(Math.max(...rerunInputs.map((s) => s.length)) > Math.max(...firstRunInputs.map((s) => s.length)));
	assert.equal(plugin.cacheManager.size(), 3);
	for (const f of files) {
		assert.equal(plugin.cacheManager.hasValid(f.path, f.stat.mtime, apiKey600), false);
		assert.equal(plugin.cacheManager.hasValid(f.path, f.stat.mtime, apiKey1200), true);
	}
	assert.ok(noticeMessages.some((m) => m.includes("向量模型变更") || m.includes("重置缓存")));

	const persistedIdx = JSON.parse(await adapter.read("plugin/cache.idx"));
	assert.equal(persistedIdx.profileKey, apiKey1200);

	recordedBatches.length = 0;
	noticeMessages.length = 0;
	plugin.settings.embeddingStrategy = "single-pass";
	plugin.indexer.updateSettings(plugin.settings);
	plugin.embeddingService.updateSettings(plugin.settings);

	await plugin.generateMap(false);
	const singleRunInputs = recordedBatches.flat();
	assert.equal(singleRunInputs.length, 3);
	assert.equal(plugin.cacheManager.size(), 3);
	for (const f of files) {
		assert.equal(plugin.cacheManager.hasValid(f.path, f.stat.mtime, apiKey1200), false);
		assert.equal(plugin.cacheManager.hasValid(f.path, f.stat.mtime, apiKeySingle1200), true);
	}
	const persistedSingleIdx = JSON.parse(await adapter.read("plugin/cache.idx"));
	assert.equal(persistedSingleIdx.profileKey, apiKeySingle1200);

	plugin.onunload();
});

test("hasReusableClusterNames distinguishes placeholder names from real summit names", () => {
	assert.equal(mod.hasReusableClusterNames([]), false);
	assert.equal(
		mod.hasReusableClusterNames([
			{ id: 0, x: 0.2, y: 0.2, density: 1, domain: "", badge: "1", notes: [] },
		]),
		false
	);
	assert.equal(
		mod.hasReusableClusterNames([
			{ id: 0, x: 0.2, y: 0.2, density: 1, domain: "   ", badge: "1", notes: [] },
		]),
		false
	);
	assert.equal(
		mod.hasReusableClusterNames([
			{ id: 0, x: 0.2, y: 0.2, density: 1, domain: "领域 1", badge: "1", notes: [] },
		]),
		false
	);
	assert.equal(
		mod.hasReusableClusterNames([
			{ id: 0, x: 0.2, y: 0.2, density: 1, domain: "系统设计", badge: "1", notes: [] },
			{ id: 1, x: 0.8, y: 0.8, density: 1, domain: "Peak 2", badge: "2", notes: [] },
		]),
		false
	);
	assert.equal(
		mod.hasReusableClusterNames([
			{ id: 0, x: 0.2, y: 0.2, density: 1, domain: "系统设计", badge: "1", notes: [] },
			{ id: 1, x: 0.8, y: 0.8, density: 1, domain: "Coffee Craft", badge: "2", notes: [] },
		]),
		true
	);
});

test("incremental generateMap reuses summit names and skips LLM/unchanged reads, while full rebuild and placeholder names invoke LLM", async () => {
	noticeMessages.length = 0;

	const initialNotes = [
		["Notes/arch1.md", "System architecture microservices load balancing"],
		["Notes/arch2.md", "Distributed consensus Raft and Paxos notes"],
		["Notes/arch3.md", "Event driven architecture and message queues"],
		["Notes/arch4.md", "Database sharding replication and indexing"],
		["Notes/know1.md", "Knowledge graph ontology and semantic linking"],
		["Notes/know2.md", "Zettelkasten evergreen note taking workflow"],
		["Notes/know3.md", "Information retrieval BM25 and dense vectors"],
		["Notes/know4.md", "Cognitive mapping and concept clustering"],
	];

	const files = initialNotes.map(([p], idx) =>
		makeTFile(p, { stat: { ctime: 1700000000000 + idx * 1000, mtime: 1700000001000 + idx * 1000, size: 120 } })
	);
	const contents = new Map(initialNotes);
	const readPaths = [];
	const adapter = createMemoryAdapter();
	const app = makeApp({
		files,
		contents,
		adapter,
		readFn: async (file) => {
			readPaths.push(file.path);
			if (!contents.has(file.path)) {
				const err = new Error(`ENOENT: no such file or directory, open '${file.path}'`);
				err.code = "ENOENT";
				throw err;
			}
			return contents.get(file.path);
		},
	});
	app.vault.getAbstractFileByPath = (p) => files.find((f) => f.path === p) ?? null;

	const plugin = new mod.PluginDefault(app, {
		dir: "plugin",
		id: "knowledge-topography",
		name: "Knowledge Topography",
		version: "0.2.5",
	});
	plugin.loadData = async () => ({
		...mod.DEFAULT_SETTINGS,
		locale: "zh",
		embeddingMode: "openai-api",
		apiBaseUrl: "https://example.invalid/v1",
		apiKey: "test-key",
		embeddingModelName: "embed-model",
		llmBaseUrl: "https://example.invalid/v1",
		llmApiKey: "test-llm-key",
		llmModelName: "test-llm",
	});
	await plugin.onload();

	const deterministicVec = (txt) => {
		const isArch = txt.includes("arch") || txt.includes("System") || txt.includes("Distributed") || txt.includes("Event") || txt.includes("Database");
		if (isArch) {
			return [0.95, 0.05, 0.1, 0.1];
		}
		return [0.05, 0.95, 0.1, 0.1];
	};

	plugin.embeddingService = new mod.EmbeddingService(app, plugin.settings, {
		requestTimeoutMs: 2000,
		backoffBaseMs: 5,
		requestUrlFn: async (params) => {
			const payload = JSON.parse(params.body);
			return {
				status: 200,
				text: "",
				headers: {},
				json: {
					data: payload.input.map((inp, index) => ({
						index,
						embedding: deterministicVec(inp),
					})),
				},
			};
		},
	});

	let llmCalls = 0;
	let llmDomainPool = ["系统架构", "知识工程", "数据拓扑", "语义检索"];
	plugin.llmSynthesizer.synthesizeDomains = async (clusterSamples) => {
		llmCalls += 1;
		const domains = new Map();
		clusterSamples.forEach((sample, idx) => {
			domains.set(sample.clusterId, llmDomainPool[idx % llmDomainPool.length]);
		});
		return {
			domains,
			source: "llm",
			model: "test-llm",
			usedStreaming: false,
			isReasoningModel: false,
			totalMs: 12,
			llmCount: domains.size,
			fallbackCount: 0,
		};
	};

	try {
		await plugin.generateMap(false);
		assert.equal(llmCalls, 1);
		const firstMap = plugin.getMapData();
		assert.ok(firstMap);
		assert.equal(firstMap.points.length, 8);
		assert.ok(firstMap.clusters.length > 0);
		const initialDomainsByClusterId = new Map(firstMap.clusters.map((c) => [c.id, c.domain]));
		for (const domain of initialDomainsByClusterId.values()) {
			assert.ok(llmDomainPool.includes(domain));
		}

		const note9 = makeTFile("Notes/arch5.md", {
			stat: { ctime: 1700000010000, mtime: 1700000011000, size: 120 },
		});
		files.push(note9);
		contents.set(note9.path, "System architecture service mesh and observability");
		llmCalls = 0;
		readPaths.length = 0;
		noticeMessages.length = 0;

		await plugin.generateMap(false);
		assert.equal(llmCalls, 0);
		assert.deepEqual(readPaths, [note9.path]);
		const incMap = plugin.getMapData();
		assert.ok(incMap);
		assert.equal(incMap.points.length, 9);
		for (const cluster of incMap.clusters) {
			assert.equal(cluster.domain, initialDomainsByClusterId.get(cluster.id));
		}
		assert.ok(noticeMessages.some((m) => m.includes("知识地图已增量更新") && !m.includes("复用原有山峰名称")));

		llmCalls = 0;
		await plugin.generateMap(true);
		assert.equal(llmCalls, 1);

		const savedMap = plugin.getMapData();
		assert.ok(savedMap);
		savedMap.clusters.forEach((c, idx) => {
			c.domain = `领域 ${idx + 1}`;
		});
		await plugin.saveMapState(savedMap);

		const note10 = makeTFile("Notes/know5.md", {
			stat: { ctime: 1700000020000, mtime: 1700000021000, size: 120 },
		});
		files.push(note10);
		contents.set(note10.path, "Knowledge graph embeddings and semantic clustering");
		llmCalls = 0;
		llmDomainPool = ["分布式架构", "语义知识图谱", "认知拓扑", "智能检索"];

		await plugin.generateMap(false);
		assert.equal(llmCalls, 1);
		const placeholderResolvedMap = plugin.getMapData();
		assert.ok(placeholderResolvedMap);
		assert.equal(placeholderResolvedMap.points.length, 10);
		for (const cluster of placeholderResolvedMap.clusters) {
			assert.equal(/^(?:领域|Peak)\s*\d+$/i.test(cluster.domain), false);
			assert.ok(llmDomainPool.includes(cluster.domain));
		}
	} finally {
		plugin.onunload();
	}
});
