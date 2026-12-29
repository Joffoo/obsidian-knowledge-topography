import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const repoRoot = process.cwd();

function findEdgeExecutable() {
	const candidates = [
		"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) return candidate;
	}
	return null;
}

class CdpClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
		this.listeners = new Map();
		this.closed = false;
	}

	async connect() {
		await new Promise((resolve, reject) => {
			const onOpen = () => {
				this.ws.removeEventListener("error", onErr);
				this.ws.removeEventListener("close", onCloseEarly);
				resolve();
			};
			const onErr = (err) => {
				this.ws.removeEventListener("open", onOpen);
				this.ws.removeEventListener("close", onCloseEarly);
				reject(err instanceof Error ? err : new Error("WebSocket connection error"));
			};
			const onCloseEarly = () => {
				this.ws.removeEventListener("open", onOpen);
				this.ws.removeEventListener("error", onErr);
				reject(new Error("WebSocket closed before opening"));
			};
			this.ws.addEventListener("open", onOpen, { once: true });
			this.ws.addEventListener("error", onErr, { once: true });
			this.ws.addEventListener("close", onCloseEarly, { once: true });
		});
		const rejectAll = (reason) => {
			this.closed = true;
			for (const { reject } of this.pending.values()) {
				reject(new Error(reason));
			}
			this.pending.clear();
		};
		this.ws.addEventListener("close", () => rejectAll("WebSocket closed"));
		this.ws.addEventListener("error", () => rejectAll("WebSocket error"));
		this.ws.addEventListener("message", (event) => {
			const msg = JSON.parse(String(event.data));
			if (msg.id !== undefined && this.pending.has(msg.id)) {
				const { resolve, reject } = this.pending.get(msg.id);
				this.pending.delete(msg.id);
				if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
				else resolve(msg.result);
			} else if (msg.method) {
				const arr = this.listeners.get(msg.method);
				if (arr) for (const fn of arr) fn(msg.params);
			}
		});
	}

	on(method, fn) {
		if (!this.listeners.has(method)) this.listeners.set(method, []);
		this.listeners.get(method).push(fn);
	}

	send(method, params = {}) {
		if (this.closed) {
			return Promise.reject(new Error("WebSocket already closed"));
		}
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			try {
				this.ws.send(JSON.stringify({ id, method, params }));
			} catch (err) {
				this.pending.delete(id);
				reject(err instanceof Error ? err : new Error(String(err)));
			}
		});
	}

	async evaluate(expression) {
		const res = await this.send("Runtime.evaluate", {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (res.exceptionDetails) {
			throw new Error(res.exceptionDetails.text || "JS evaluation exception");
		}
		return res.result?.value;
	}

	close() {
		this.closed = true;
		try {
			this.ws.close();
		} catch {
			return;
		}
	}
}

function buildTestMapData() {
	const baseTime = 1700000000000;
	const points = [
		{
			path: "Alpha/First.md",
			title: "First Note",
			folder: "Alpha",
			x: 0.25,
			y: 0.35,
			clusterId: 0,
			ctime: baseTime,
			tags: ["a"],
		},
		{
			path: "Alpha/Second.md",
			title: "Second Note",
			folder: "Alpha",
			x: 0.28,
			y: 0.37,
			clusterId: 0,
			ctime: baseTime + 60000,
			tags: ["a"],
		},
		{
			path: "Beta/Third.md",
			title: "Third Note",
			folder: "Beta",
			x: 0.72,
			y: 0.65,
			clusterId: 1,
			ctime: baseTime + 120000,
			tags: ["b"],
		},
		{
			path: "Beta/Fourth.md",
			title: "Fourth Note",
			folder: "Beta",
			x: 0.74,
			y: 0.66,
			clusterId: 1,
			ctime: baseTime + 180000,
			tags: ["b"],
		},
	];
	const clusters = [
		{ id: 0, domain: "Alpha Summit", x: 0.26, y: 0.36, notes: [], firstCtime: baseTime },
		{ id: 1, domain: "Beta Peak", x: 0.73, y: 0.655, notes: [], firstCtime: baseTime + 120000 },
	];
	const links = [
		{ source: "Alpha/First.md", target: "Alpha/Second.md" },
		{ source: "Alpha/Second.md", target: "Alpha/First.md" },
		{ source: "Alpha/First.md", target: "Beta/Third.md" },
		{ source: "Beta/Fourth.md", target: "Alpha/First.md" },
	];
	return {
		points,
		clusters,
		links,
		densityGrid: Array.from({ length: 40 }, () => new Array(40).fill(0.2)),
		gridWidth: 40,
		gridHeight: 40,
		gridBounds: [-0.15, 1.15],
		generatedAt: baseTime + 240000,
	};
}

let edgePath = null;
let tmpRoot = null;
let server = null;
let baseUrl = "";
let edgeProc = null;
let cdp = null;
const consoleErrors = [];
const pageErrors = [];

before(async () => {
	edgePath = findEdgeExecutable();
	if (!edgePath) return;

	tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-renderer-e2e-"));
	const [jsResult, cssResult, factoryJsResult] = await Promise.all([
		esbuild.build({
			entryPoints: [path.join(repoRoot, "src/renderer/standaloneEntry.ts")],
			bundle: true,
			format: "iife",
			target: "es2020",
			minify: true,
			write: false,
			logLevel: "silent",
		}),
		esbuild.build({
			entryPoints: [path.join(repoRoot, "src/renderer/styles.css")],
			bundle: true,
			minify: true,
			write: false,
			logLevel: "silent",
		}),
		esbuild.build({
			entryPoints: [path.join(repoRoot, "src/renderer/standaloneEntry.ts")],
			bundle: true,
			format: "iife",
			globalName: "__kmR",
			target: "es2020",
			minify: true,
			write: false,
			logLevel: "silent",
		}),
	]);
	const rendererJs = jsResult.outputFiles[0].text;
	const rendererCss = cssResult.outputFiles[0].text;
	const factoryRendererJs = factoryJsResult.outputFiles[0].text;

	const helperEntry = path.join(tmpRoot, "helper-entry.ts");
	const helperOut = path.join(tmpRoot, "helper.mjs");
	const factoryHelperOut = path.join(tmpRoot, "factory-helper.mjs");
	fs.writeFileSync(
		helperEntry,
		`export { HtmlMapGenerator } from ${JSON.stringify(path.join(repoRoot, "src/services/htmlGenerator.ts"))};\n`,
		"utf8"
	);
	await Promise.all([
		esbuild.build({
			entryPoints: [helperEntry],
			bundle: true,
			format: "esm",
			platform: "node",
			target: "es2020",
			outfile: helperOut,
			define: {
				__KM_RENDERER_JS__: JSON.stringify(rendererJs),
				__KM_RENDERER_CSS__: JSON.stringify(rendererCss),
				__KM_UMAP_WORKER_JS__: JSON.stringify(""),
			},
			logLevel: "silent",
		}),
		esbuild.build({
			entryPoints: [helperEntry],
			bundle: true,
			format: "esm",
			platform: "node",
			target: "es2020",
			minify: true,
			treeShaking: true,
			outfile: factoryHelperOut,
			plugins: [
				{
					name: "km-renderer-factory",
					setup(build) {
						build.onLoad({ filter: /[\\/]src[\\/]renderer[\\/]factory\.ts$/ }, () => ({
							contents: `export function RENDERER_FACTORY(){${factoryRendererJs};return __kmR.mountKnowledgeMapInShadow}\nexport function getDefaultShadowMount(){return RENDERER_FACTORY()}`,
							loader: "js",
						}));
					},
				},
			],
			define: {
				__KM_RENDERER_JS__: '""',
				__KM_RENDERER_CSS__: JSON.stringify(rendererCss),
				__KM_UMAP_WORKER_JS__: JSON.stringify(""),
			},
			logLevel: "silent",
		}),
	]);
	const { HtmlMapGenerator } = await import(pathToFileURL(helperOut).href);
	const { HtmlMapGenerator: FactoryHtmlMapGenerator } = await import(pathToFileURL(factoryHelperOut).href);

	const mapData = buildTestMapData();
	const standaloneHtml = HtmlMapGenerator.generate({
		vaultName: "TestVault",
		initialStyle: "shanshui",
		mapData,
		showTimeSlider: true,
		locale: "zh",
	});
	const factoryStandaloneHtml = FactoryHtmlMapGenerator.generate({
		vaultName: "FactoryVault",
		initialStyle: "shanshui",
		mapData,
		showTimeSlider: true,
		locale: "zh",
	});
	const standaloneMinimizedHudHiddenHtml = HtmlMapGenerator.generate({
		vaultName: "TestVault",
		initialStyle: "shanshui",
		mapData,
		showTimeSlider: true,
		locale: "zh",
		initialHudHidden: true,
		initialToolbarCollapsed: true,
	});
	const bootstrapJson = JSON.stringify(
		HtmlMapGenerator.buildBootstrapData({
			vaultName: "ShadowVault",
			initialStyle: "shanshui",
			mapData,
			showTimeSlider: true,
			locale: "zh",
		})
	);
	const shadowHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>html,body,#host{margin:0;width:100vw;height:100vh;overflow:hidden;}</style></head><body><div id="host"></div><script>${rendererJs.replace(/<\/(script)/gi, "<\\/$1")}</script><script>window.__kmRendererCss = ${JSON.stringify(rendererCss)};window.__kmShadowBootstrap = ${bootstrapJson};window.__kmShadowHandle = window.__KM_MOUNT_IN_SHADOW__(document.getElementById("host"), window.__kmShadowBootstrap, { onSearchQuery: () => new Promise((resolve) => { window.__resolvePendingSearch = resolve; }) }, window.__kmRendererCss);</script></body></html>`;

	server = http.createServer((req, res) => {
		res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
		if (req.url === "/shadow") {
			res.end(shadowHtml);
		} else if (req.url === "/factory-standalone") {
			res.end(factoryStandaloneHtml);
		} else if (req.url === "/standalone-minimized-hud-hidden") {
			res.end(standaloneMinimizedHudHiddenHtml);
		} else {
			res.end(standaloneHtml);
		}
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = server.address().port;
	baseUrl = `http://127.0.0.1:${port}`;

	const userDataDir = path.join(tmpRoot, "edge-profile");
	fs.mkdirSync(userDataDir, { recursive: true });
	edgeProc = spawn(
		edgePath,
		[
			"--headless=new",
			"--disable-gpu-sandbox",
			"--no-sandbox",
			"--enable-webgl",
			"--use-gl=angle",
			"--use-angle=swiftshader",
			"--enable-unsafe-swiftshader",
			"--ignore-gpu-blocklist",
			"--remote-debugging-port=0",
			`--user-data-dir=${userDataDir}`,
			"about:blank",
		],
		{ stdio: ["ignore", "pipe", "pipe"] }
	);

	const wsEndpoint = await new Promise((resolve, reject) => {
		let stderr = "";
		const timeout = setTimeout(
			() => reject(new Error(`Timed out waiting for Edge DevTools URL: ${stderr.slice(0, 300)}`)),
			12000
		);
		const onData = (chunk) => {
			stderr += chunk.toString("utf8");
			const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
			if (m) {
				clearTimeout(timeout);
				resolve(m[1]);
			}
		};
		edgeProc.stderr.on("data", onData);
		edgeProc.stdout.on("data", onData);
		edgeProc.on("exit", (code) => {
			clearTimeout(timeout);
			reject(new Error(`Edge exited early with code ${code}: ${stderr.slice(0, 300)}`));
		});
	});

	const browserUrl = new URL(wsEndpoint);
	const targetsRes = await fetch(`http://${browserUrl.host}/json/list`);
	const targets = await targetsRes.json();
	const pageTarget = targets.find((t) => t.type === "page") || targets[0];
	cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
	await cdp.connect();

	cdp.on("Runtime.consoleAPICalled", (p) => {
		if (p.type === "error") {
			consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
		}
	});
	cdp.on("Runtime.exceptionThrown", (p) => {
		pageErrors.push(p.exceptionDetails?.text || "unknown exception");
	});

	await cdp.send("Page.enable");
	await cdp.send("Runtime.enable");
	await cdp.send("Emulation.setDeviceMetricsOverride", {
		width: 1280,
		height: 800,
		deviceScaleFactor: 1,
		mobile: false,
	});
});

after(async () => {
	const procExitPromise =
		edgeProc && edgeProc.exitCode === null
			? new Promise((resolve) => {
					const timer = setTimeout(() => resolve(false), 3000);
					edgeProc.once("exit", () => {
						clearTimeout(timer);
						resolve(true);
					});
				})
			: Promise.resolve(true);

	if (cdp) {
		try {
			await Promise.race([
				cdp.send("Browser.close"),
				new Promise((resolve) => setTimeout(resolve, 1000)),
			]);
		} catch {
			void 0;
		}
		cdp.close();
	}
	if (edgeProc && edgeProc.exitCode === null && !edgeProc.killed) {
		try {
			edgeProc.kill();
		} catch {
			void 0;
		}
	}
	const cleanExit = await procExitPromise;
	if (!cleanExit && edgeProc && edgeProc.pid && edgeProc.exitCode === null) {
		try {
			if (process.platform === "win32") {
				execFileSync("taskkill", ["/PID", String(edgeProc.pid), "/T", "/F"], { stdio: "ignore" });
			} else {
				edgeProc.kill("SIGKILL");
			}
		} catch {
			void 0;
		}
	}
	if (server) {
		server.close();
	}
	if (tmpRoot) {
		try {
			fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
		} catch {
			void 0;
		}
	}
});

async function loadPage(route) {
	consoleErrors.length = 0;
	pageErrors.length = 0;
	await cdp.send("Page.navigate", { url: `${baseUrl}${route}` });
	for (let i = 0; i < 40; i++) {
		try {
			const ready = await cdp.evaluate(`(() => {
				if (document.readyState !== "complete") return false;
				const host = document.getElementById("host");
				if (host) return !!(host.shadowRoot && host.shadowRoot.getElementById("main-stage"));
				return !!document.getElementById("main-stage");
			})()`);
			if (ready) return;
		} catch {
			void 0;
		}
		await new Promise((resolve) => setTimeout(resolve, 125));
	}
}

test("standalone and shadow mounts expose landmarks and hide search controls via .is-hidden", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	const checkScript = (inShadow) => `(() => {
		const root = ${inShadow ? 'document.getElementById("host").shadowRoot' : "document"};
		const ids = [
			"brand",
			"search-capsule",
			"style-switcher-capsule",
			"radar-hud",
			"time-slider-capsule",
			"folder-filter-bar",
			"main-stage",
		];
		const missing = ids.filter((id) => !root.getElementById(id));
		const hasBrandSub = !!root.getElementById("brand-sub");
		const hasCanvas = !!root.querySelector("#map-plot canvas");
		const hiddenIds = ["search-clear-btn", "search-toggle-btn", "search-status-bar"];
		const hiddenStates = hiddenIds.map((id) => {
			const el = root.getElementById(id);
			return {
				id,
				hasClass: !!el && el.classList.contains("is-hidden"),
				display: el ? getComputedStyle(el).display : null,
				inlineStyle: el ? el.getAttribute("style") : null,
			};
		});
		return { missing, hasBrandSub, hasCanvas, hiddenStates };
	})()`;

	await loadPage("/");
	const standalone = await cdp.evaluate(checkScript(false));
	assert.deepEqual(standalone.missing, []);
	assert.equal(standalone.hasBrandSub, false);
	assert.equal(standalone.hasCanvas, true);
	for (const st of standalone.hiddenStates) {
		assert.equal(st.hasClass, true, `standalone #${st.id} should have .is-hidden`);
		assert.equal(st.display, "none", `standalone #${st.id} should be display:none`);
		assert.equal(st.inlineStyle, null, `standalone #${st.id} should have no inline style attribute`);
	}
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);

	await loadPage("/shadow");
	const shadow = await cdp.evaluate(checkScript(true));
	assert.deepEqual(shadow.missing, []);
	assert.equal(shadow.hasBrandSub, false);
	assert.equal(shadow.hasCanvas, true);
	for (const st of shadow.hiddenStates) {
		assert.equal(st.hasClass, true, `shadow #${st.id} should have .is-hidden`);
		assert.equal(st.display, "none", `shadow #${st.id} should be display:none`);
		assert.equal(st.inlineStyle, null, `shadow #${st.id} should have no inline style attribute`);
	}
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("theme switching updates custom style text and peak badge DOM structures", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const results = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		const selectTheme = (key) => {
			const opt = sr.querySelector('.style-dropdown-option[data-style-key="' + key + '"]');
			opt.click();
			const badge = sr.querySelector(".km-peak-badge");
			const marker = badge.querySelector(".km-peak-marker");
			const label = badge.querySelector(".km-peak-label");
			const dot = badge.querySelector(".km-peak-dot");
			const styleText = sr.getElementById("theme-custom-style").textContent || "";
			return {
				key,
				badgeType: badge.getAttribute("data-badge-type"),
				markerText: marker ? marker.textContent : "",
				labelText: label ? label.textContent : "",
				hasDot: !!dot,
				hasBrandSub: !!sr.getElementById("brand-sub"),
				styleText,
			};
		};
		return [
			selectTheme("shanshui"),
			selectTheme("swiss"),
			selectTheme("stellar"),
			selectTheme("blueprint"),
			selectTheme("contemporary"),
		];
	})()`);

	const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
	for (const r of results) {
		assert.equal(r.hasBrandSub, false);
	}
	assert.equal(byKey.swiss.badgeType, "swiss_box");
	assert.equal(byKey.swiss.labelText, "ALPHA SUMMIT");
	assert.ok(byKey.swiss.styleText.includes("#E60000"));
	assert.equal(byKey.stellar.badgeType, "star");
	assert.ok(byKey.stellar.markerText.startsWith("✦ "));
	assert.equal(byKey.blueprint.badgeType, "crosshair");
	assert.equal(byKey.blueprint.labelText, "ALPHA SUMMIT");
	assert.ok(byKey.blueprint.styleText.includes(":host::before"));
	assert.equal(byKey.contemporary.badgeType, "hud_dot");
	assert.equal(byKey.contemporary.hasDot, true);
	assert.equal(byKey.contemporary.labelText, "ALPHA SUMMIT");
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("displaced peak badges render SVG leader lines and circles in SVG namespace", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const leaders = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		window.__kmHost.sync2DRange([0.259, 0.76], [0.0, 0.362]);
		window.__kmHost.updatePeakPositionsNow();
		const layer = sr.getElementById("peak-leaders-layer");
		return Array.from(layer.children).map((el) => ({
			tag: el.tagName,
			ns: el.namespaceURI,
		}));
	})()`);

	assert.ok(leaders.length >= 2);
	assert.ok(leaders.some((el) => el.tag === "line" && el.ns === "http://www.w3.org/2000/svg"));
	assert.ok(leaders.some((el) => el.tag === "circle" && el.ns === "http://www.w3.org/2000/svg"));
});

test("hover card escapes XSS payloads and sets dot color safely", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const payload = `<img src=x onerror="window.__xss=1">`;
	const card = await cdp.evaluate(`(() => {
		window.__xss = 0;
		const sr = document.getElementById("host").shadowRoot;
		window.__kmHost.showNodeHoverCard(
			{
				path: "Alpha/First.md",
				title: ${JSON.stringify(payload)},
				folder: "Alpha",
				x: 0.25,
				y: 0.35,
				clusterId: 0,
				ctime: 1700000000000,
			},
			300,
			300,
			window.__kmHost.getCurrentTheme(),
			88
		);
		const tip = sr.getElementById("km-node-hover-tooltip");
		const titleEl = tip.querySelector(".km-node-tt-title");
		const dotEl = tip.querySelector(".km-node-tt-dot");
		return {
			xss: window.__xss,
			imgCount: tip.querySelectorAll("img").length,
			titleText: titleEl ? titleEl.textContent : "",
			dotBg: dotEl ? dotEl.style.backgroundColor : "",
		};
	})()`);

	assert.equal(card.xss, 0);
	assert.equal(card.imgCount, 0);
	assert.equal(card.titleText, payload);
	assert.ok(card.dotBg.length > 0);
});

test("search loading spinner and results escape XSS payloads safely", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const payload = `<img src=x onerror="window.__xssSearch=1"><script>window.__xssSearch=2</script>`;
	const outcome = await cdp.evaluate(`(() => {
		window.__xssSearch = 0;
		const sr = document.getElementById("host").shadowRoot;
		const input = sr.getElementById("search-input");
		input.value = "topology";
		sr.getElementById("search-submit-btn").click();
		const statusBar = sr.getElementById("search-status-bar");
		const hasSpinner = !!statusBar.querySelector(".search-status-spinner");

		window.__kmShadowHandle.applySearchResults([
			{
				path: "Alpha/First.md",
				title: ${JSON.stringify(payload)},
				folder: "Alpha",
				clusterDomain: ${JSON.stringify(payload)},
				x: 0.25,
				y: 0.35,
				similarityPercent: 95,
			},
		]);
		const list = sr.getElementById("search-results-list");
		const titleEl = list.querySelector(".search-item-title");
		return {
			hasSpinner,
			xss: window.__xssSearch,
			imgCount: list.querySelectorAll("img").length,
			scriptCount: list.querySelectorAll("script").length,
			titleText: titleEl ? titleEl.textContent : "",
			statusText: statusBar.textContent || "",
		};
	})()`);

	assert.equal(outcome.hasSpinner, true);
	assert.equal(outcome.xss, 0);
	assert.equal(outcome.imgCount, 0);
	assert.equal(outcome.scriptCount, 0);
	assert.equal(outcome.titleText, payload);
	assert.ok(outcome.statusText.includes("1"));
});

test("2D and 3D focus arcs render SVG paths and polygons in SVG namespace", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const arcs2d = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		window.__kmShadowHandle.locateNote("Alpha/First.md");
		const layer = sr.getElementById("km-hover-arcs");
		return Array.from(layer.children).map((el) => ({ tag: el.tagName, ns: el.namespaceURI }));
	})()`);

	assert.ok(arcs2d.some((el) => el.tag === "path" && el.ns === "http://www.w3.org/2000/svg"));
	assert.ok(arcs2d.some((el) => el.tag === "polygon" && el.ns === "http://www.w3.org/2000/svg"));

	const arcs3d = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		sr.getElementById("mode-25d-btn").click();
		return new Promise((resolve) => setTimeout(() => {
			window.__km3d.renderHoverArcsForNote("Alpha/First.md");
			const layer = sr.getElementById("km-hover-arcs");
			resolve(Array.from(layer.children).map((el) => ({ tag: el.tagName, ns: el.namespaceURI })));
		}, 500));
	})()`);

	assert.ok(arcs3d.some((el) => el.tag === "path" && el.ns === "http://www.w3.org/2000/svg"));
	assert.ok(arcs3d.some((el) => el.tag === "polygon" && el.ns === "http://www.w3.org/2000/svg"));
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("search controls toggle visibility via CSS classes for input, error, empty, results, and clear", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const states = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		const input = sr.getElementById("search-input");
		const clearBtn = sr.getElementById("search-clear-btn");
		const toggleBtn = sr.getElementById("search-toggle-btn");
		const statusBar = sr.getElementById("search-status-bar");
		const snap = () => ({
			clearDisplay: getComputedStyle(clearBtn).display,
			clearHasStyle: clearBtn.getAttribute("style") !== null,
			toggleDisplay: getComputedStyle(toggleBtn).display,
			toggleHasStyle: toggleBtn.getAttribute("style") !== null,
			statusDisplay: getComputedStyle(statusBar).display,
			statusHasStyle: statusBar.getAttribute("style") !== null,
			inputValue: input.value,
		});

		input.value = "note";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		const afterType = snap();

		window.__kmShadowHandle.applySearchResults(null, "boom");
		const afterError = snap();

		window.__kmShadowHandle.applySearchResults([]);
		const afterEmpty = snap();

		window.__kmShadowHandle.applySearchResults([
			{
				path: "Alpha/First.md",
				title: "First Note",
				folder: "Alpha",
				clusterDomain: "Alpha Summit",
				x: 0.25,
				y: 0.35,
				similarityPercent: 92,
			},
		]);
		const afterResults = snap();

		clearBtn.click();
		const afterClear = snap();

		return { afterType, afterError, afterEmpty, afterResults, afterClear };
	})()`);

	assert.notEqual(states.afterType.clearDisplay, "none");
	assert.equal(states.afterType.clearHasStyle, false);

	assert.equal(states.afterError.statusDisplay, "flex");
	assert.equal(states.afterError.toggleDisplay, "none");
	assert.equal(states.afterError.statusHasStyle, false);
	assert.equal(states.afterError.toggleHasStyle, false);

	assert.equal(states.afterEmpty.statusDisplay, "flex");
	assert.equal(states.afterEmpty.toggleDisplay, "none");
	assert.equal(states.afterEmpty.statusHasStyle, false);
	assert.equal(states.afterEmpty.toggleHasStyle, false);

	assert.equal(states.afterResults.statusDisplay, "flex");
	assert.equal(states.afterResults.toggleDisplay, "flex");
	assert.equal(states.afterResults.statusHasStyle, false);
	assert.equal(states.afterResults.toggleHasStyle, false);

	assert.equal(states.afterClear.inputValue, "");
	assert.equal(states.afterClear.clearDisplay, "none");
	assert.equal(states.afterClear.toggleDisplay, "none");
	assert.equal(states.afterClear.clearHasStyle, false);
	assert.equal(states.afterClear.toggleHasStyle, false);
});

test("radar HUD drags using .is-positioned CSS custom properties and resets on close", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const hudState = await cdp.evaluate(`(() => {
		const sr = document.getElementById("host").shadowRoot;
		window.__kmShadowHandle.locateNote("Alpha/First.md");
		const hud = sr.getElementById("radar-hud");
		const header = hud.querySelector(".hud-header");
		const closeBtn = sr.getElementById("hud-close");
		const before = hud.getBoundingClientRect();
		const headerRect = header.getBoundingClientRect();

		const startX = headerRect.left + headerRect.width / 2;
		const startY = headerRect.top + headerRect.height / 2;
		header.dispatchEvent(new PointerEvent("pointerdown", {
			pointerId: 1,
			pointerType: "mouse",
			button: 0,
			clientX: startX,
			clientY: startY,
			bubbles: true,
			cancelable: true,
		}));
		window.dispatchEvent(new PointerEvent("pointermove", {
			pointerId: 1,
			pointerType: "mouse",
			clientX: startX - 180,
			clientY: startY + 120,
			bubbles: true,
			cancelable: true,
		}));
		window.dispatchEvent(new PointerEvent("pointerup", {
			pointerId: 1,
			pointerType: "mouse",
			clientX: startX - 180,
			clientY: startY + 120,
			bubbles: true,
			cancelable: true,
		}));

		const afterDrag = {
			hasPositioned: hud.classList.contains("is-positioned"),
			leftProp: hud.style.getPropertyValue("--km-hud-left"),
			topProp: hud.style.getPropertyValue("--km-hud-top"),
			left: hud.getBoundingClientRect().left,
			top: hud.getBoundingClientRect().top,
			beforeLeft: before.left,
			beforeTop: before.top,
		};

		closeBtn.click();
		const afterClose = {
			hasPositioned: hud.classList.contains("is-positioned"),
			leftProp: hud.style.getPropertyValue("--km-hud-left"),
			topProp: hud.style.getPropertyValue("--km-hud-top"),
			hasActive: hud.classList.contains("active"),
		};

		return { afterDrag, afterClose };
	})()`);

	assert.equal(hudState.afterDrag.hasPositioned, true);
	assert.ok(hudState.afterDrag.leftProp.endsWith("px"));
	assert.ok(hudState.afterDrag.topProp.endsWith("px"));
	assert.ok(Math.abs(hudState.afterDrag.left - hudState.afterDrag.beforeLeft) > 50);
	assert.ok(Math.abs(hudState.afterDrag.top - hudState.afterDrag.beforeTop) > 50);

	assert.equal(hudState.afterClose.hasPositioned, false);
	assert.equal(hudState.afterClose.leftProp, "");
	assert.equal(hudState.afterClose.topProp, "");
	assert.equal(hudState.afterClose.hasActive, false);
});

test("minified single-copy renderer factory boots standalone HTML cleanly", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/factory-standalone");
	const state = await cdp.evaluate(`(() => {
		const stage = document.getElementById("main-stage");
		const canvas = document.querySelector("#map-plot canvas");
		const brand = document.getElementById("brand");
		return {
			hasStage: !!stage,
			hasCanvas: !!canvas && canvas.width > 0 && canvas.height > 0,
			brandText: brand ? brand.textContent : "",
		};
	})()`);

	assert.equal(state.hasStage, true);
	assert.equal(state.hasCanvas, true);
	assert.ok(state.brandText.includes("FACTORYVAULT"));
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("shadow mount succeeds when Obsidian Node.prototype.createEl is present", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	for (let i = 0; i < 20; i++) {
		const ready = await cdp.evaluate(`typeof window.__KM_MOUNT_IN_SHADOW__ === "function"`);
		if (ready) break;
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	const result = await cdp.evaluate(`(() => {
		const origCreateEl = Node.prototype.createEl;
		Node.prototype.createEl = function(tag) {
			const el = document.createElement(tag);
			this.appendChild(el);
			return el;
		};
		try {
			const host = document.createElement("div");
			host.style.width = "800px";
			host.style.height = "600px";
			document.body.appendChild(host);
			const handle = window.__KM_MOUNT_IN_SHADOW__(host, window.__kmShadowBootstrap);
			const ok = !!host.shadowRoot && !!host.shadowRoot.getElementById("main-stage");
			if (handle && typeof handle.destroy === "function") handle.destroy();
			host.remove();
			return { ok, error: null };
		} catch (err) {
			return { ok: false, error: err && err.message ? err.message : String(err) };
		} finally {
			if (origCreateEl === undefined) {
				delete Node.prototype.createEl;
			} else {
				Node.prototype.createEl = origCreateEl;
			}
		}
	})()`);

	assert.equal(result.error, null);
	assert.equal(result.ok, true);
});

test("search-collapse-btn minimizes and expands search capsule and focusSearch auto-expands", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const state = await cdp.evaluate(`(async () => {
		const sr = document.getElementById("host").shadowRoot;
		const host = document.getElementById("host");
		const container = sr.getElementById("search-capsule-container");
		const capsule = sr.getElementById("search-capsule");
		const collapseBtn = sr.getElementById("search-collapse-btn");
		const hudBtn = sr.getElementById("hud-visibility-btn");
		const input = sr.getElementById("search-input");
		const resultsPanel = sr.getElementById("search-results-panel");

		window.__kmShadowHandle.applySearchResults([
			{
				path: "Alpha/First.md",
				title: "First Note",
				folder: "Alpha",
				clusterDomain: "Alpha Summit",
				x: 0.25,
				y: 0.35,
				similarityPercent: 90,
			},
		]);
		const initial = {
			minimized: container.classList.contains("is-minimized"),
			expandedAttr: collapseBtn.getAttribute("aria-expanded"),
			inputDisplay: getComputedStyle(input).display,
			panelActive: resultsPanel.classList.contains("active"),
		};

		collapseBtn.click();
		void capsule.offsetWidth;
		const collapseDeadline = performance.now() + 2000;
		while (performance.now() < collapseDeadline) {
			if (capsule.getBoundingClientRect().width <= 42) break;
			await new Promise((resolve) => setTimeout(resolve, 40));
		}
		const afterCollapse = {
			minimized: container.classList.contains("is-minimized"),
			expandedAttr: collapseBtn.getAttribute("aria-expanded"),
			inputDisplay: getComputedStyle(input).display,
			panelActive: resultsPanel.classList.contains("active"),
			panelDisplay: getComputedStyle(resultsPanel).display,
			capsuleWidth: capsule.getBoundingClientRect().width,
			capsuleHeight: capsule.getBoundingClientRect().height,
		};

		collapseBtn.click();
		const afterExpand = {
			minimized: container.classList.contains("is-minimized"),
			expandedAttr: collapseBtn.getAttribute("aria-expanded"),
			inputDisplay: getComputedStyle(input).display,
			focused: sr.activeElement === input,
		};

		collapseBtn.click();
		hudBtn.click();
		const minimizedBeforeFocusSearch = container.classList.contains("is-minimized");
		const hudHiddenBeforeFocusSearch = host.getAttribute("data-hud-hidden");
		window.__kmShadowHandle.focusSearch();
		const afterFocusSearch = {
			minimizedBeforeFocusSearch,
			hudHiddenBeforeFocusSearch,
			hudHidden: host.getAttribute("data-hud-hidden"),
			minimized: container.classList.contains("is-minimized"),
			expandedAttr: collapseBtn.getAttribute("aria-expanded"),
			inputDisplay: getComputedStyle(input).display,
			focused: sr.activeElement === input,
		};

		return { initial, afterCollapse, afterExpand, afterFocusSearch };
	})()`);

	assert.equal(state.initial.minimized, false);
	assert.equal(state.initial.expandedAttr, "true");
	assert.notEqual(state.initial.inputDisplay, "none");
	assert.equal(state.initial.panelActive, true);

	assert.equal(state.afterCollapse.minimized, true);
	assert.equal(state.afterCollapse.expandedAttr, "false");
	assert.equal(state.afterCollapse.inputDisplay, "none");
	assert.equal(state.afterCollapse.panelActive, false);
	assert.equal(state.afterCollapse.panelDisplay, "none");
	assert.ok(state.afterCollapse.capsuleWidth <= 42, JSON.stringify(state.afterCollapse));
	assert.ok(state.afterCollapse.capsuleHeight <= 42, JSON.stringify(state.afterCollapse));

	assert.equal(state.afterExpand.minimized, false);
	assert.equal(state.afterExpand.expandedAttr, "true");
	assert.notEqual(state.afterExpand.inputDisplay, "none");
	assert.equal(state.afterExpand.focused, true);

	assert.equal(state.afterFocusSearch.minimizedBeforeFocusSearch, true);
	assert.equal(state.afterFocusSearch.hudHiddenBeforeFocusSearch, "true");
	assert.equal(state.afterFocusSearch.hudHidden, "false");
	assert.equal(state.afterFocusSearch.minimized, false);
	assert.equal(state.afterFocusSearch.expandedAttr, "true");
	assert.notEqual(state.afterFocusSearch.inputDisplay, "none");
	assert.equal(state.afterFocusSearch.focused, true);
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("hud-visibility-btn hides and restores floating HUD controls while remaining clickable", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	const runCheck = (inShadow) => `(() => {
		const host = ${inShadow ? 'document.getElementById("host")' : "document.body"};
		const root = ${inShadow ? "host.shadowRoot" : "document"};
		const btn = root.getElementById("hud-visibility-btn");
		if (window.__kmHost && typeof window.__kmHost.locateNote === "function") {
			window.__kmHost.locateNote("Alpha/First.md");
		}
		const ids = [
			"brand-container",
			"search-capsule-container",
			"time-slider-capsule",
			"folder-filter-bar",
			"radar-hud",
			"style-dropdown",
		];
		const readDisplays = () =>
			Object.fromEntries(ids.map((id) => [id, getComputedStyle(root.getElementById(id)).display]));

		const before = {
			hudHiddenAttr: host.getAttribute("data-hud-hidden"),
			pressed: btn.getAttribute("aria-pressed"),
			displays: readDisplays(),
		};

		btn.click();
		const btnRect = btn.getBoundingClientRect();
		const capsuleStyle = getComputedStyle(root.getElementById("style-switcher-capsule"));
		const hidden = {
			hudHiddenAttr: host.getAttribute("data-hud-hidden"),
			pressed: btn.getAttribute("aria-pressed"),
			btnDisplay: getComputedStyle(btn).display,
			btnWidth: btnRect.width,
			btnHeight: btnRect.height,
			capsulePaddingTop: capsuleStyle.paddingTop,
			capsulePaddingRight: capsuleStyle.paddingRight,
			capsulePaddingBottom: capsuleStyle.paddingBottom,
			capsulePaddingLeft: capsuleStyle.paddingLeft,
			capsuleColumnGap: capsuleStyle.columnGap,
			capsuleRowGap: capsuleStyle.rowGap,
			displays: readDisplays(),
		};

		btn.click();
		const restored = {
			hudHiddenAttr: host.getAttribute("data-hud-hidden"),
			pressed: btn.getAttribute("aria-pressed"),
			displays: readDisplays(),
		};

		return { before, hidden, restored };
	})()`;

	await loadPage("/shadow");
	const shadowRes = await cdp.evaluate(runCheck(true));
	assert.equal(shadowRes.before.hudHiddenAttr, "false");
	assert.equal(shadowRes.before.pressed, "false");
	assert.equal(shadowRes.hidden.hudHiddenAttr, "true");
	assert.equal(shadowRes.hidden.pressed, "true");
	assert.notEqual(shadowRes.hidden.btnDisplay, "none");
	assert.ok(shadowRes.hidden.btnWidth > 0 && shadowRes.hidden.btnHeight > 0);
	assert.equal(shadowRes.hidden.capsulePaddingTop, "4px");
	assert.equal(shadowRes.hidden.capsulePaddingRight, "4px");
	assert.equal(shadowRes.hidden.capsulePaddingBottom, "4px");
	assert.equal(shadowRes.hidden.capsulePaddingLeft, "4px");
	assert.equal(shadowRes.hidden.capsuleColumnGap, "0px");
	assert.equal(shadowRes.hidden.capsuleRowGap, "0px");
	for (const [id, disp] of Object.entries(shadowRes.hidden.displays)) {
		assert.equal(disp, "none", `shadow #${id} should be hidden when data-hud-hidden="true"`);
	}
	assert.equal(shadowRes.restored.hudHiddenAttr, "false");
	assert.equal(shadowRes.restored.pressed, "false");
	for (const [id, disp] of Object.entries(shadowRes.restored.displays)) {
		assert.notEqual(disp, "none", `shadow #${id} should be restored`);
	}

	await loadPage("/");
	const standaloneRes = await cdp.evaluate(runCheck(false));
	assert.equal(standaloneRes.hidden.hudHiddenAttr, "true");
	assert.equal(standaloneRes.hidden.pressed, "true");
	assert.notEqual(standaloneRes.hidden.btnDisplay, "none");
	assert.equal(standaloneRes.hidden.capsulePaddingTop, "4px");
	assert.equal(standaloneRes.hidden.capsulePaddingRight, "4px");
	assert.equal(standaloneRes.hidden.capsulePaddingBottom, "4px");
	assert.equal(standaloneRes.hidden.capsulePaddingLeft, "4px");
	assert.equal(standaloneRes.hidden.capsuleColumnGap, "0px");
	assert.equal(standaloneRes.hidden.capsuleRowGap, "0px");
	for (const [id, disp] of Object.entries(standaloneRes.hidden.displays)) {
		assert.equal(disp, "none", `standalone #${id} should be hidden when data-hud-hidden="true"`);
	}
	assert.equal(standaloneRes.restored.hudHiddenAttr, "false");
	for (const [id, disp] of Object.entries(standaloneRes.restored.displays)) {
		assert.notEqual(disp, "none", `standalone #${id} should be restored`);
	}
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("bootstrap sc: 1 and hh: 1 initialize collapsed/hidden states without firing mount callbacks", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const outcome = await cdp.evaluate(`(() => {
		const bootHost = document.createElement("div");
		bootHost.style.width = "1024px";
		bootHost.style.height = "720px";
		document.body.appendChild(bootHost);

		const searchEvents = [];
		const hudEvents = [];
		const handle = window.__KM_MOUNT_IN_SHADOW__(
			bootHost,
			{ ...window.__kmShadowBootstrap, sc: 1, hh: 1 },
			{
				onSearchCollapseChange: (collapsed) => searchEvents.push(collapsed),
				onHudVisibilityChange: (hidden) => hudEvents.push(hidden),
			},
			window.__kmRendererCss
		);

		const sr = bootHost.shadowRoot;
		const searchContainer = sr.getElementById("search-capsule-container");
		const searchCollapseBtn = sr.getElementById("search-collapse-btn");
		const hudBtn = sr.getElementById("hud-visibility-btn");
		const searchInput = sr.getElementById("search-input");
		const brandContainer = sr.getElementById("brand-container");

		const onMount = {
			hudHiddenAttr: bootHost.getAttribute("data-hud-hidden"),
			hudPressed: hudBtn.getAttribute("aria-pressed"),
			searchMinimized: searchContainer.classList.contains("is-minimized"),
			searchExpanded: searchCollapseBtn.getAttribute("aria-expanded"),
			brandDisplay: getComputedStyle(brandContainer).display,
			searchInputDisplay: getComputedStyle(searchInput).display,
			searchEvents: searchEvents.slice(),
			hudEvents: hudEvents.slice(),
		};

		hudBtn.click();
		searchCollapseBtn.click();
		const afterClicks = {
			hudHiddenAttr: bootHost.getAttribute("data-hud-hidden"),
			searchMinimized: searchContainer.classList.contains("is-minimized"),
			brandDisplay: getComputedStyle(brandContainer).display,
			searchInputDisplay: getComputedStyle(searchInput).display,
			searchEvents: searchEvents.slice(),
			hudEvents: hudEvents.slice(),
		};

		handle.dispose();
		bootHost.remove();
		return { onMount, afterClicks };
	})()`);

	assert.equal(outcome.onMount.hudHiddenAttr, "true");
	assert.equal(outcome.onMount.hudPressed, "true");
	assert.equal(outcome.onMount.searchMinimized, true);
	assert.equal(outcome.onMount.searchExpanded, "false");
	assert.equal(outcome.onMount.brandDisplay, "none");
	assert.equal(outcome.onMount.searchInputDisplay, "none");
	assert.deepEqual(outcome.onMount.searchEvents, []);
	assert.deepEqual(outcome.onMount.hudEvents, []);

	assert.equal(outcome.afterClicks.hudHiddenAttr, "false");
	assert.equal(outcome.afterClicks.searchMinimized, false);
	assert.notEqual(outcome.afterClicks.brandDisplay, "none");
	assert.notEqual(outcome.afterClicks.searchInputDisplay, "none");
	assert.deepEqual(outcome.afterClicks.hudEvents, [false]);
	assert.deepEqual(outcome.afterClicks.searchEvents, [false]);
	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("bootstrap vm: 25d and wl: 1 mount directly into 3D with wikilinks and interactive toggles fire callbacks", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const outcome = await cdp.evaluate(`(async () => {
		const bootHost = document.createElement("div");
		bootHost.style.width = "1024px";
		bootHost.style.height = "720px";
		document.body.appendChild(bootHost);

		const viewModeEvents = [];
		const wikilinkEvents = [];
		const handle = window.__KM_MOUNT_IN_SHADOW__(
			bootHost,
			{ ...window.__kmShadowBootstrap, vm: "25d", wl: 1 },
			{
				onViewModeChange: (mode) => viewModeEvents.push(mode),
				onWikilinksChange: (visible) => wikilinkEvents.push(visible),
			},
			window.__kmRendererCss
		);

		const sr = bootHost.shadowRoot;
		const plot3d = sr.getElementById("map-plot-3d");
		const plot2d = sr.getElementById("map-plot");
		const mode2dBtn = sr.getElementById("mode-2d-btn");
		const mode25dBtn = sr.getElementById("mode-25d-btn");
		const wikilinksBtn = sr.getElementById("wikilinks-toggle-btn");

		const onMount = {
			viewModeAttr: bootHost.getAttribute("data-view-mode"),
			plot3dActive: plot3d.classList.contains("is-active"),
			plot2dDimmed: plot2d.classList.contains("is-dimmed"),
			mode25dActive: mode25dBtn.classList.contains("is-active"),
			mode25dPressed: mode25dBtn.getAttribute("aria-pressed"),
			mode2dActive: mode2dBtn.classList.contains("is-active"),
			mode2dPressed: mode2dBtn.getAttribute("aria-pressed"),
			wikilinksPressed: wikilinksBtn.getAttribute("aria-pressed"),
			km3dActive: window.__km3d.isActive(),
			km3dTransitioning: window.__km3d.isTransitioning(),
			hostWikilinks: window.__kmHost.isWikilinksVisible(),
			viewModeEvents: viewModeEvents.slice(),
			wikilinkEvents: wikilinkEvents.slice(),
		};

		wikilinksBtn.click();
		const afterWikiOff = {
			wikilinksPressed: wikilinksBtn.getAttribute("aria-pressed"),
			hostWikilinks: window.__kmHost.isWikilinksVisible(),
			wikilinkEvents: wikilinkEvents.slice(),
		};

		wikilinksBtn.click();
		const afterWikiOn = {
			wikilinksPressed: wikilinksBtn.getAttribute("aria-pressed"),
			hostWikilinks: window.__kmHost.isWikilinksVisible(),
			wikilinkEvents: wikilinkEvents.slice(),
		};

		mode2dBtn.click();
		await new Promise((resolve) => setTimeout(resolve, 680));
		const after2dClick = {
			viewModeAttr: bootHost.getAttribute("data-view-mode"),
			mode2dActive: mode2dBtn.classList.contains("is-active"),
			mode25dActive: mode25dBtn.classList.contains("is-active"),
			km3dActive: window.__km3d.isActive(),
			viewModeEvents: viewModeEvents.slice(),
		};

		mode25dBtn.click();
		await new Promise((resolve) => setTimeout(resolve, 800));
		const after25dClick = {
			viewModeAttr: bootHost.getAttribute("data-view-mode"),
			mode2dActive: mode2dBtn.classList.contains("is-active"),
			mode25dActive: mode25dBtn.classList.contains("is-active"),
			km3dActive: window.__km3d.isActive(),
			viewModeEvents: viewModeEvents.slice(),
		};

		handle.dispose();
		bootHost.remove();
		return { onMount, afterWikiOff, afterWikiOn, after2dClick, after25dClick };
	})()`);

	assert.equal(outcome.onMount.viewModeAttr, "25d");
	assert.equal(outcome.onMount.plot3dActive, true);
	assert.equal(outcome.onMount.plot2dDimmed, true);
	assert.equal(outcome.onMount.mode25dActive, true);
	assert.equal(outcome.onMount.mode25dPressed, "true");
	assert.equal(outcome.onMount.mode2dActive, false);
	assert.equal(outcome.onMount.mode2dPressed, "false");
	assert.equal(outcome.onMount.wikilinksPressed, "true");
	assert.equal(outcome.onMount.km3dActive, true);
	assert.equal(outcome.onMount.km3dTransitioning, false);
	assert.equal(outcome.onMount.hostWikilinks, true);
	assert.deepEqual(outcome.onMount.viewModeEvents, []);
	assert.deepEqual(outcome.onMount.wikilinkEvents, []);

	assert.equal(outcome.afterWikiOff.wikilinksPressed, "false");
	assert.equal(outcome.afterWikiOff.hostWikilinks, false);
	assert.deepEqual(outcome.afterWikiOff.wikilinkEvents, [false]);

	assert.equal(outcome.afterWikiOn.wikilinksPressed, "true");
	assert.equal(outcome.afterWikiOn.hostWikilinks, true);
	assert.deepEqual(outcome.afterWikiOn.wikilinkEvents, [false, true]);

	assert.equal(outcome.after2dClick.viewModeAttr, "2d");
	assert.equal(outcome.after2dClick.mode2dActive, true);
	assert.equal(outcome.after2dClick.mode25dActive, false);
	assert.equal(outcome.after2dClick.km3dActive, false);
	assert.deepEqual(outcome.after2dClick.viewModeEvents, ["2d"]);

	assert.equal(outcome.after25dClick.viewModeAttr, "25d");
	assert.equal(outcome.after25dClick.mode2dActive, false);
	assert.equal(outcome.after25dClick.mode25dActive, true);
	assert.equal(outcome.after25dClick.km3dActive, true);
	assert.deepEqual(outcome.after25dClick.viewModeEvents, ["2d", "25d"]);

	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("style-capsule-collapse-btn minimizes toolbar into a circle and bootstrap tc: 1 restores it", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const outcome = await cdp.evaluate(`(async () => {
		const measure = (root) => {
			const capsule = root.getElementById("style-switcher-capsule");
			const rect = capsule.getBoundingClientRect();
			const btn = root.getElementById("style-capsule-collapse-btn");
			const resetBtn = root.getElementById("reset-view-btn");
			return {
				minimized: capsule.classList.contains("is-minimized"),
				width: Math.round(rect.width),
				height: Math.round(rect.height),
				expanded: btn.getAttribute("aria-expanded"),
				resetVisible: resetBtn.getBoundingClientRect().width > 0,
			};
		};

		const clickHost = document.createElement("div");
		clickHost.style.width = "1024px";
		clickHost.style.height = "720px";
		document.body.appendChild(clickHost);
		const collapseEvents = [];
		const handle = window.__KM_MOUNT_IN_SHADOW__(
			clickHost,
			window.__kmShadowBootstrap,
			{ onToolbarCollapseChange: (collapsed) => collapseEvents.push(collapsed) },
			window.__kmRendererCss
		);
		const sr = clickHost.shadowRoot;
		const before = measure(sr);
		sr.getElementById("style-capsule-collapse-btn").click();
		const collapsed = measure(sr);
		sr.getElementById("style-capsule-collapse-btn").click();
		const expanded = measure(sr);
		handle.dispose();
		clickHost.remove();

		const bootHost = document.createElement("div");
		bootHost.style.width = "1024px";
		bootHost.style.height = "720px";
		document.body.appendChild(bootHost);
		const bootEvents = [];
		const bootHandle = window.__KM_MOUNT_IN_SHADOW__(
			bootHost,
			{ ...window.__kmShadowBootstrap, tc: 1 },
			{ onToolbarCollapseChange: (collapsed) => bootEvents.push(collapsed) },
			window.__kmRendererCss
		);
		const bootState = measure(bootHost.shadowRoot);
		bootHandle.dispose();
		bootHost.remove();

		return { before, collapsed, expanded, collapseEvents, bootState, bootEvents };
	})()`);

	assert.equal(outcome.before.minimized, false);
	assert.equal(outcome.before.expanded, "true");
	assert.equal(outcome.before.resetVisible, true);

	assert.equal(outcome.collapsed.minimized, true);
	assert.equal(outcome.collapsed.width, 38);
	assert.equal(outcome.collapsed.height, 38);
	assert.equal(outcome.collapsed.expanded, "false");
	assert.equal(outcome.collapsed.resetVisible, false);
	assert.deepEqual(outcome.collapseEvents, [true, false]);

	assert.equal(outcome.expanded.minimized, false);
	assert.equal(outcome.expanded.resetVisible, true);

	assert.equal(outcome.bootState.minimized, true);
	assert.equal(outcome.bootState.width, 38);
	assert.equal(outcome.bootState.height, 38);
	assert.deepEqual(outcome.bootEvents, []);

	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("bootstrap cam restores zoomed 3D camera on mount and wheel zoom emits persisted camera state", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const outcome = await cdp.evaluate(`(async () => {
		const mountWithCam = (cam, cameraEvents) => {
			const bootHost = document.createElement("div");
			bootHost.style.width = "1024px";
			bootHost.style.height = "720px";
			document.body.appendChild(bootHost);
			const handle = window.__KM_MOUNT_IN_SHADOW__(
				bootHost,
				{ ...window.__kmShadowBootstrap, vm: "25d", cam },
				{ onCamera3dChange: (state) => cameraEvents.push(state) },
				window.__kmRendererCss
			);
			return { bootHost, handle };
		};

		const zoomedCam = [0.6, 0.7, 0.9, 0.36, 0.2, -0.1];
		const firstEvents = [];
		const first = mountWithCam(zoomedCam, firstEvents);
		const restoredState = window.__km3d.getCameraState();
		const eventsAfterMount = firstEvents.slice();

		const plot3d = first.bootHost.shadowRoot.getElementById("map-plot-3d");
		plot3d.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
		const zoomedState = window.__km3d.getCameraState();
		await new Promise((resolve) => setTimeout(resolve, 450));
		const emitted = firstEvents[firstEvents.length - 1] || null;

		first.handle.dispose();
		first.bootHost.remove();

		let secondState = null;
		if (emitted) {
			const secondEvents = [];
			const second = mountWithCam(
				[emitted.azimuth, emitted.elevation, emitted.distance, emitted.zRatio, emitted.cx, emitted.cy],
				secondEvents
			);
			secondState = window.__km3d.getCameraState();
			second.handle.dispose();
			second.bootHost.remove();
		}

		return { restoredState, eventsAfterMount, zoomedState, emitted, secondState };
	})()`);

	assert.equal(outcome.restoredState.distance, 0.9);
	assert.equal(outcome.restoredState.azimuthDeg, 34);
	assert.equal(outcome.restoredState.elevationDeg, 40);
	assert.deepEqual(outcome.restoredState.center, { x: 0.2, y: -0.1 });
	assert.deepEqual(outcome.eventsAfterMount, []);

	assert.ok(outcome.zoomedState.distance < 0.9);
	assert.ok(outcome.emitted, "wheel zoom should emit a camera state after debounce");
	assert.ok(Math.abs(outcome.emitted.distance - outcome.zoomedState.distance) < 0.001);
	assert.ok(outcome.secondState, "emitted state should be re-mountable");
	assert.equal(outcome.secondState.distance, outcome.zoomedState.distance);
	assert.equal(outcome.secondState.azimuthDeg, outcome.zoomedState.azimuthDeg);
	assert.equal(outcome.secondState.elevationDeg, outcome.zoomedState.elevationDeg);
	assert.deepEqual(outcome.secondState.center, outcome.zoomedState.center);

	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});

test("minimized toolbar with hidden HUD keeps hud-visibility-btn visible and clickable", async (t) => {
	if (!edgePath) {
		t.skip("msedge.exe not found");
		return;
	}

	await loadPage("/shadow");
	const shadowOutcome = await cdp.evaluate(`(() => {
		const bootHost = document.createElement("div");
		bootHost.style.width = "1024px";
		bootHost.style.height = "720px";
		document.body.appendChild(bootHost);

		const handle = window.__KM_MOUNT_IN_SHADOW__(
			bootHost,
			{ ...window.__kmShadowBootstrap, tc: 1, hh: 1 },
			{},
			window.__kmRendererCss
		);
		const sr = bootHost.shadowRoot;
		const capsule = sr.getElementById("style-switcher-capsule");
		const hudBtn = sr.getElementById("hud-visibility-btn");
		const collapseBtn = sr.getElementById("style-capsule-collapse-btn");
		const hudBtnRect = hudBtn.getBoundingClientRect();
		const before = {
			hudHiddenAttr: bootHost.getAttribute("data-hud-hidden"),
			minimized: capsule.classList.contains("is-minimized"),
			btnDisplay: getComputedStyle(hudBtn).display,
			btnWidth: hudBtnRect.width,
			btnHeight: hudBtnRect.height,
		};

		hudBtn.click();
		const collapseRect = collapseBtn.getBoundingClientRect();
		const after = {
			hudHiddenAttr: bootHost.getAttribute("data-hud-hidden"),
			collapseWidth: collapseRect.width,
			collapseHeight: collapseRect.height,
		};

		handle.dispose();
		bootHost.remove();
		return { before, after };
	})()`);

	assert.equal(shadowOutcome.before.hudHiddenAttr, "true");
	assert.equal(shadowOutcome.before.minimized, true);
	assert.equal(shadowOutcome.before.btnDisplay, "flex");
	assert.ok(shadowOutcome.before.btnWidth > 0 && shadowOutcome.before.btnHeight > 0);
	assert.equal(shadowOutcome.after.hudHiddenAttr, "false");
	assert.ok(shadowOutcome.after.collapseWidth > 0 && shadowOutcome.after.collapseHeight > 0);

	await loadPage("/standalone-minimized-hud-hidden");
	const standaloneOutcome = await cdp.evaluate(`(() => {
		const capsule = document.getElementById("style-switcher-capsule");
		const hudBtn = document.getElementById("hud-visibility-btn");
		const collapseBtn = document.getElementById("style-capsule-collapse-btn");
		const hudBtnRect = hudBtn.getBoundingClientRect();
		const before = {
			hudHiddenAttr: document.body.getAttribute("data-hud-hidden"),
			minimized: capsule.classList.contains("is-minimized"),
			btnDisplay: getComputedStyle(hudBtn).display,
			btnWidth: hudBtnRect.width,
			btnHeight: hudBtnRect.height,
		};

		hudBtn.click();
		const collapseRect = collapseBtn.getBoundingClientRect();
		const after = {
			hudHiddenAttr: document.body.getAttribute("data-hud-hidden"),
			collapseWidth: collapseRect.width,
			collapseHeight: collapseRect.height,
		};

		return { before, after };
	})()`);

	assert.equal(standaloneOutcome.before.hudHiddenAttr, "true");
	assert.equal(standaloneOutcome.before.minimized, true);
	assert.equal(standaloneOutcome.before.btnDisplay, "flex");
	assert.ok(standaloneOutcome.before.btnWidth > 0 && standaloneOutcome.before.btnHeight > 0);
	assert.equal(standaloneOutcome.after.hudHiddenAttr, "false");
	assert.ok(standaloneOutcome.after.collapseWidth > 0 && standaloneOutcome.after.collapseHeight > 0);

	assert.deepEqual(consoleErrors, []);
	assert.deepEqual(pageErrors, []);
});
