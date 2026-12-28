import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const repoRoot = process.cwd();
const DEFAULT_VAULT_PATH = process.env.OBSIDIAN_BENCH_VAULT || "";
const DEFAULT_SCENARIOS = [
	"disabled",
	"before-visible",
	"after-visible",
	"before-background",
	"after-background",
	"before-sidebar",
	"after-sidebar",
];
const ALL_SCENARIOS = [
	...DEFAULT_SCENARIOS,
	"before-sidebar-collapsed",
	"after-sidebar-collapsed",
];
const VALID_SCENARIOS = new Set(ALL_SCENARIOS);
const OBSIDIAN_CANDIDATES = [
	process.env.OBSIDIAN_EXE || "",
	path.join(process.env.LOCALAPPDATA || "", "Programs", "Obsidian", "Obsidian.exe"),
	path.join(process.env.LOCALAPPDATA || "", "Obsidian", "Obsidian.exe"),
	"C:\\Program Files\\Obsidian\\Obsidian.exe",
];

function parseArgs(argv) {
	const opts = {
		vault: DEFAULT_VAULT_PATH,
		obsidian: "",
		runs: 3,
		scenarios: [...DEFAULT_SCENARIOS],
		compareRef: "HEAD",
		jsonOut: "",
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--vault" && i + 1 < argv.length) {
			opts.vault = argv[++i];
		} else if (arg === "--obsidian" && i + 1 < argv.length) {
			opts.obsidian = argv[++i];
		} else if (arg === "--runs" && i + 1 < argv.length) {
			const n = Number.parseInt(argv[++i], 10);
			if (!Number.isInteger(n) || n <= 0) {
				throw new Error(`Invalid --runs value: ${argv[i]}`);
			}
			opts.runs = n;
		} else if (arg === "--scenarios" && i + 1 < argv.length) {
			const list = argv[++i]
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean);
			if (list.length === 0) {
				throw new Error("Empty --scenarios list");
			}
			for (const s of list) {
				if (!VALID_SCENARIOS.has(s)) {
					throw new Error(`Unknown scenario "${s}". Valid: ${ALL_SCENARIOS.join(", ")}`);
				}
			}
			opts.scenarios = list;
		} else if (arg === "--compare-ref" && i + 1 < argv.length) {
			opts.compareRef = argv[++i];
		} else if (arg === "--json-out" && i + 1 < argv.length) {
			opts.jsonOut = argv[++i];
		} else if (arg === "--help" || arg === "-h") {
			printUsage();
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	return opts;
}

function printUsage() {
	console.log(
		[
			"Usage: node scripts/benchmark-obsidian-startup.mjs [options]",
			"  --vault <path>        Source vault path (or set OBSIDIAN_BENCH_VAULT)",
			"  --obsidian <path>     Path to Obsidian.exe (or set OBSIDIAN_EXE)",
			"  --runs <n>            Number of interleaved runs per scenario (default: 3)",
			"  --scenarios <csv>     Comma-separated scenarios",
			"  --compare-ref <ref>   Git ref for before-state main.js (default: HEAD)",
			"  --json-out <path>     Write full JSON report to file",
		].join("\n")
	);
}

function resolveObsidianExe(explicitPath) {
	if (explicitPath) {
		if (!fs.existsSync(explicitPath)) {
			throw new Error(`Obsidian executable not found: ${explicitPath}`);
		}
		return explicitPath;
	}
	for (const candidate of OBSIDIAN_CANDIDATES) {
		if (candidate && fs.existsSync(candidate)) {
			return candidate;
		}
	}
	throw new Error("Could not locate Obsidian.exe. Pass --obsidian <path>.");
}

function getFreePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close((err) => {
				if (err) reject(err);
				else resolve(port);
			});
		});
	});
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function copyVaultMarkdownFiles(srcRoot, dstRoot) {
	const skippedDirs = new Set([".obsidian", ".git", ".trash", "node_modules"]);
	let noteCount = 0;
	let sampleNoteRelPath = "";
	const stack = [""];
	while (stack.length > 0) {
		const relDir = stack.pop();
		const srcDir = relDir ? path.join(srcRoot, relDir) : srcRoot;
		const dstDir = relDir ? path.join(dstRoot, relDir) : dstRoot;
		const entries = fs.readdirSync(srcDir, { withFileTypes: true });
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (skippedDirs.has(entry.name)) continue;
				const nextRel = relDir ? path.join(relDir, entry.name) : entry.name;
				stack.push(nextRel);
			} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
				const srcFile = path.join(srcDir, entry.name);
				const dstFile = path.join(dstDir, entry.name);
				fs.mkdirSync(dstDir, { recursive: true });
				fs.copyFileSync(srcFile, dstFile);
				const st = fs.statSync(srcFile);
				try {
					fs.utimesSync(dstFile, st.atime, st.mtime);
				} catch {
					void 0;
				}
				const relPosix = (relDir ? path.join(relDir, entry.name) : entry.name).split(path.sep).join("/");
				if (!sampleNoteRelPath) {
					sampleNoteRelPath = relPosix;
				}
				noteCount += 1;
			}
		}
	}
	return { noteCount, sampleNoteRelPath };
}

function copyFileIfExists(src, dst) {
	if (!fs.existsSync(src)) return false;
	fs.mkdirSync(path.dirname(dst), { recursive: true });
	fs.copyFileSync(src, dst);
	return true;
}

function stageBenchmarkEnvironment(sourceVault, beforeMainJs, afterMainJs) {
	if (!fs.existsSync(sourceVault)) {
		throw new Error(`Source vault does not exist: ${sourceVault}`);
	}
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-obs-startup-bench-"));
	const vaultDir = path.join(tmpRoot, "vault");
	const userDataDir = path.join(tmpRoot, "userdata");
	fs.mkdirSync(vaultDir, { recursive: true });
	fs.mkdirSync(userDataDir, { recursive: true });

	const { noteCount, sampleNoteRelPath } = copyVaultMarkdownFiles(sourceVault, vaultDir);
	if (!sampleNoteRelPath) {
		throw new Error(`No markdown files found in vault: ${sourceVault}`);
	}

	const obsidianDir = path.join(vaultDir, ".obsidian");
	const pluginDstDir = path.join(obsidianDir, "plugins", "knowledge-topography");
	fs.mkdirSync(pluginDstDir, { recursive: true });

	fs.writeFileSync(
		path.join(obsidianDir, "app.json"),
		JSON.stringify({ debugStartupTime: true }, null, 2),
		"utf8"
	);
	fs.writeFileSync(
		path.join(obsidianDir, "core-plugins.json"),
		JSON.stringify(
			[
				"file-explorer",
				"global-search",
				"switcher",
				"graph",
				"backlink",
				"page-preview",
				"outline",
				"word-count",
			],
			null,
			2
		),
		"utf8"
	);

	const pluginSrcDir = path.join(sourceVault, ".obsidian", "plugins", "knowledge-topography");
	const pluginFiles = [
		"manifest.json",
		"styles.css",
		"local_runner.js",
		"local_tokenizer.js",
		"map_state.json",
		"cache.idx",
		"cache.bin",
	];
	for (const fileName of pluginFiles) {
		const copied = copyFileIfExists(path.join(pluginSrcDir, fileName), path.join(pluginDstDir, fileName));
		if (!copied && (fileName === "manifest.json" || fileName === "styles.css")) {
			copyFileIfExists(path.join(repoRoot, fileName), path.join(pluginDstDir, fileName));
		}
	}

	const srcDataPath = path.join(pluginSrcDir, "data.json");
	let sanitizedData = {};
	if (fs.existsSync(srcDataPath)) {
		try {
			sanitizedData = JSON.parse(fs.readFileSync(srcDataPath, "utf8"));
		} catch {
			sanitizedData = {};
		}
	}
	if (sanitizedData && typeof sanitizedData === "object") {
		sanitizedData.apiKey = "";
		sanitizedData.llmApiKey = "";
	}
	fs.writeFileSync(path.join(pluginDstDir, "data.json"), JSON.stringify(sanitizedData, null, 2), "utf8");

	fs.writeFileSync(
		path.join(userDataDir, "obsidian.json"),
		JSON.stringify({
			vaults: {
				kmbench000000001: {
					path: vaultDir,
					ts: Date.now(),
					open: true,
				},
			},
		}),
		"utf8"
	);

	return {
		tmpRoot,
		vaultDir,
		userDataDir,
		obsidianDir,
		pluginDstDir,
		noteCount,
		sampleNoteRelPath,
		beforeMainJs,
		afterMainJs,
	};
}

function buildWorkspaceJson(mode, sampleNoteRelPath) {
	const title = path.basename(sampleNoteRelPath, ".md");
	const mdLeaf = {
		id: "md-leaf",
		type: "leaf",
		state: {
			type: "markdown",
			state: {
				file: sampleNoteRelPath,
				mode: "source",
				source: false,
			},
			icon: "lucide-file",
			title,
		},
	};
	if (mode === "disabled") {
		return {
			main: {
				id: "main-split",
				type: "split",
				children: [
					{
						id: "main-tabs",
						type: "tabs",
						children: [mdLeaf],
						currentTab: 0,
					},
				],
				direction: "vertical",
			},
			active: "md-leaf",
			lastOpenFiles: [sampleNoteRelPath],
		};
	}
	const kmLeaf = {
		id: "km-leaf",
		type: "leaf",
		state: {
			type: "knowledge-map-view",
			state: {},
			icon: "map",
			title: "Knowledge Topography",
		},
	};
	if (mode === "sidebar" || mode === "sidebar-collapsed") {
		return {
			main: {
				id: "main-split",
				type: "split",
				children: [
					{
						id: "main-tabs",
						type: "tabs",
						children: [mdLeaf],
						currentTab: 0,
					},
				],
				direction: "vertical",
			},
			right: {
				id: "right-split",
				type: "split",
				children: [
					{
						id: "right-tabs",
						type: "tabs",
						children: [kmLeaf],
						currentTab: 0,
					},
				],
				direction: "horizontal",
				width: 420,
				collapsed: mode === "sidebar-collapsed",
			},
			active: "md-leaf",
			lastOpenFiles: [sampleNoteRelPath],
		};
	}
	const isVisible = mode === "visible";
	return {
		main: {
			id: "main-split",
			type: "split",
			children: [
				{
					id: "main-tabs",
					type: "tabs",
					children: [kmLeaf, mdLeaf],
					currentTab: isVisible ? 0 : 1,
				},
			],
			direction: "vertical",
		},
		active: isVisible ? "km-leaf" : "md-leaf",
		lastOpenFiles: [sampleNoteRelPath],
	};
}

function applyScenarioFiles(env, scenario) {
	const isDisabled = scenario === "disabled";
	const communityPlugins = isDisabled ? [] : ["knowledge-topography"];
	fs.writeFileSync(
		path.join(env.obsidianDir, "community-plugins.json"),
		JSON.stringify(communityPlugins, null, 2),
		"utf8"
	);

	if (!isDisabled) {
		const isBefore = scenario.startsWith("before-");
		fs.writeFileSync(
			path.join(env.pluginDstDir, "main.js"),
			isBefore ? env.beforeMainJs : env.afterMainJs,
			"utf8"
		);
	}

	let wsMode = "disabled";
	if (scenario.endsWith("-visible")) wsMode = "visible";
	else if (scenario.endsWith("-background")) wsMode = "background";
	else if (scenario.endsWith("-sidebar")) wsMode = "sidebar";
	else if (scenario.endsWith("-sidebar-collapsed")) wsMode = "sidebar-collapsed";
	fs.writeFileSync(
		path.join(env.obsidianDir, "workspace.json"),
		JSON.stringify(buildWorkspaceJson(wsMode, env.sampleNoteRelPath), null, 2),
		"utf8"
	);
}

class CdpClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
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
			}
		});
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
			void 0;
		}
	}
}

async function waitForCdpTarget(port, proc, timeoutMs = 20000) {
	const deadline = performance.now() + timeoutMs;
	let lastErr = "";
	while (performance.now() < deadline) {
		if (proc.exitCode !== null) {
			throw new Error(`Obsidian exited early with code ${proc.exitCode}`);
		}
		try {
			const res = await fetch(`http://127.0.0.1:${port}/json/list`);
			if (res.ok) {
				const targets = await res.json();
				const pageTarget =
					targets.find((t) => t.type === "page" && String(t.url || "").startsWith("app://obsidian.md")) ||
					targets.find((t) => t.type === "page" && !String(t.url || "").startsWith("devtools://"));
				if (pageTarget?.webSocketDebuggerUrl) {
					return pageTarget.webSocketDebuggerUrl;
				}
			}
		} catch (err) {
			lastErr = err instanceof Error ? err.message : String(err);
		}
		await sleep(30);
	}
	throw new Error(`Timed out waiting for Obsidian CDP target on port ${port}${lastErr ? `: ${lastErr}` : ""}`);
}

async function terminateSpawnedObsidian(proc, cdp) {
	const exited =
		proc && proc.exitCode === null
			? new Promise((resolve) => {
					const timer = setTimeout(() => resolve(false), 5000);
					proc.once("exit", () => {
						clearTimeout(timer);
						resolve(true);
					});
				})
			: Promise.resolve(true);

	if (cdp) {
		try {
			await Promise.race([cdp.send("Browser.close"), sleep(1000)]);
		} catch {
			void 0;
		}
		cdp.close();
	}
	const cleanExit = await exited;
	if (!cleanExit && proc && proc.pid && proc.exitCode === null) {
		try {
			if (process.platform === "win32") {
				execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
			} else {
				proc.kill("SIGKILL");
			}
		} catch {
			void 0;
		}
	}
}

async function launchIsolatedObsidian(obsidianExe, userDataDir, vaultDir) {
	const port = await getFreePort();
	const tSpawn = performance.now();
	const proc = spawn(
		obsidianExe,
		[`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`, vaultDir],
		{ stdio: ["ignore", "pipe", "pipe"] }
	);
	let stderr = "";
	proc.stderr.on("data", (chunk) => {
		if (stderr.length < 4096) stderr += chunk.toString("utf8");
	});
	try {
		const wsUrl = await waitForCdpTarget(port, proc, 25000);
		const cdp = new CdpClient(wsUrl);
		await cdp.connect();
		await cdp.send("Runtime.enable");
		return { proc, cdp, tSpawn, getStderr: () => stderr };
	} catch (err) {
		await terminateSpawnedObsidian(proc, null);
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`${msg}${stderr ? ` | stderr: ${stderr.trim()}` : ""}`);
	}
}

async function runWarmupBootstrap(obsidianExe, env) {
	applyScenarioFiles(env, "disabled");
	fs.writeFileSync(
		path.join(env.obsidianDir, "community-plugins.json"),
		JSON.stringify(["knowledge-topography"], null, 2),
		"utf8"
	);
	fs.writeFileSync(path.join(env.pluginDstDir, "main.js"), env.afterMainJs, "utf8");

	const session = await launchIsolatedObsidian(obsidianExe, env.userDataDir, env.vaultDir);
	try {
		const deadline = performance.now() + 25000;
		let ready = false;
		while (performance.now() < deadline) {
			ready = Boolean(
				await session.cdp.evaluate(`Boolean(window.app && window.app.workspace && window.app.workspace.layoutReady)`)
			);
			if (ready) break;
			await sleep(50);
		}
		if (!ready) {
			throw new Error("Warmup run did not reach workspace.layoutReady within 25s");
		}
		await sleep(300);

		const trustDeadline = performance.now() + 8000;
		let trustStatus = null;
		while (performance.now() < trustDeadline) {
			trustStatus = await session.cdp.evaluate(`(async () => {
				const app = window.app;
				if (!app || !app.plugins) return { ok: false, reason: "app.plugins missing" };
				const isLoadedNow = () => Boolean(app.plugins.plugins && app.plugins.plugins["knowledge-topography"]);
				if (!isLoadedNow()) {
					const modalBtns = Array.from(document.querySelectorAll(".modal-container button"));
					for (const btn of modalBtns) {
						const txt = (btn.textContent || "").trim();
						if (/turn on|trust|enable|开启|信任|启用/i.test(txt)) {
							btn.click();
						}
					}
					if (typeof app.plugins.setEnable === "function") {
						await app.plugins.setEnable(true);
					}
					if (typeof app.plugins.enablePluginAndSave === "function") {
						await app.plugins.enablePluginAndSave("knowledge-topography");
					}
				}
				const enabled = Boolean(app.plugins.enabledPlugins && app.plugins.enabledPlugins.has("knowledge-topography"));
				const loaded = isLoadedNow();
				const modalTitle = document.querySelector(".modal-container .modal-title")?.textContent || "";
				const buttons = Array.from(document.querySelectorAll(".modal-container button")).map((b) => (b.textContent || "").trim());
				return { ok: enabled && loaded, enabled, loaded, modalTitle, buttons };
			})()`);
			if (trustStatus?.ok) break;
			await sleep(200);
		}

		if (!trustStatus?.ok) {
			throw new Error(`Warmup failed to enable plugin: ${JSON.stringify(trustStatus)}`);
		}
		await sleep(300);
	} finally {
		await terminateSpawnedObsidian(session.proc, session.cdp);
		await sleep(500);
	}
}

function parseStartupBreakdown(text) {
	if (!text) return null;
	const result = {};
	const totalMatch = text.match(/Total startup time:\s*([\d,]+)\s*ms/i) || text.match(/总启动时间[：:]\s*([\d,]+)\s*ms/i);
	if (totalMatch) {
		result.totalMs = Number(totalMatch[1].replace(/,/g, ""));
	}
	const secMatch = !totalMatch ? text.match(/(?:Total startup time|总启动时间)[：:]\s*([\d.]+)\s*s/i) : null;
	if (secMatch) {
		result.totalMs = Math.round(Number(secMatch[1]) * 1000);
	}
	const wsMatch = text.match(/Workspace:\s*([\d,]+)\s*ms/i) || text.match(/工作区[：:]\s*([\d,]+)\s*ms/i);
	if (wsMatch) {
		result.workspaceMs = Number(wsMatch[1].replace(/,/g, ""));
	}
	const cpMatch = text.match(/Community plugins:\s*([\d,]+)\s*ms/i) || text.match(/第三方插件[：:]\s*([\d,]+)\s*ms/i);
	if (cpMatch) {
		result.communityPluginsMs = Number(cpMatch[1].replace(/,/g, ""));
	}
	const kmMatch = text.match(/knowledge-topography:\s*([\d,]+)\s*ms/i) || text.match(/Knowledge Topography:\s*([\d,]+)\s*ms/i);
	if (kmMatch) {
		result.pluginMs = Number(kmMatch[1].replace(/,/g, ""));
	}
	return Object.keys(result).length > 0 ? result : null;
}

async function runSingleTimedTrial(obsidianExe, env, scenario) {
	applyScenarioFiles(env, scenario);
	const expectEnabled = scenario !== "disabled";
	const session = await launchIsolatedObsidian(obsidianExe, env.userDataDir, env.vaultDir);
	try {
		const deadline = performance.now() + 30000;
		let layoutState = null;
		while (performance.now() < deadline) {
			const snap = await session.cdp.evaluate(`(() => {
				const app = window.app;
				const ready = Boolean(app && app.workspace && app.workspace.layoutReady);
				if (!ready) return null;
				const plugin = app.plugins && app.plugins.plugins ? app.plugins.plugins["knowledge-topography"] : null;
				const leaves = app.workspace.getLeavesOfType ? app.workspace.getLeavesOfType("knowledge-map-view") : [];
				const mounts = Array.from(document.querySelectorAll(".knowledge-map-mount"));
				const hasCanvas = mounts.some((m) => Boolean(m.shadowRoot && m.shadowRoot.querySelector("#map-plot canvas")));
				const firstRect = mounts[0] ? mounts[0].getBoundingClientRect() : null;
				return {
					rendererLayoutReadyMs: performance.now(),
					pluginLoaded: Boolean(plugin),
					kmLeavesCount: leaves.length,
					canvasReadyAtLayoutReady: hasCanvas,
					mapStateLoadedAtLayoutReady: Boolean(plugin && typeof plugin.getMapData === "function" && plugin.getMapData()),
					rightCollapsed: Boolean(app.workspace.rightSplit && app.workspace.rightSplit.collapsed),
					mountRect: firstRect ? { width: Math.round(firstRect.width), height: Math.round(firstRect.height) } : null,
				};
			})()`);
			if (snap) {
				layoutState = snap;
				break;
			}
			await sleep(25);
		}
		if (!layoutState) {
			throw new Error(`Scenario ${scenario} did not reach workspace.layoutReady within 30s`);
		}
		const wallLayoutReadyMs = performance.now() - session.tSpawn;
		if (layoutState.pluginLoaded !== expectEnabled) {
			throw new Error(
				`Scenario ${scenario} expected pluginLoaded=${expectEnabled}, got ${layoutState.pluginLoaded}`
			);
		}

		let canvasReadyAfterLayoutMs = null;
		let postMountRect = layoutState.mountRect;
		let startupNoticeText = "";
		let startupModalText = "";
		const expectsCanvas = scenario.endsWith("-visible") || scenario.endsWith("-sidebar");
		const postWindowMs = expectsCanvas ? 5000 : 800;
		const postDeadline = performance.now() + postWindowMs;
		while (performance.now() < postDeadline) {
			const postSnap = await session.cdp.evaluate(`(() => {
				const mounts = Array.from(document.querySelectorAll(".knowledge-map-mount"));
				const hasCanvas = mounts.some((m) => Boolean(m.shadowRoot && m.shadowRoot.querySelector("#map-plot canvas")));
				const firstRect = mounts[0] ? mounts[0].getBoundingClientRect() : null;
				const notices = Array.from(document.querySelectorAll(".notice-container .notice, .notice"));
				let matchedNoticeText = "";
				for (const n of notices) {
					const txt = (n.textContent || "").trim();
					if (/startup|启动/i.test(txt)) {
						matchedNoticeText = txt;
						if (!document.querySelector(".modal-container .modal-content") && typeof n.click === "function") {
							n.click();
						}
						break;
					}
				}
				const modalEl = document.querySelector(".modal-container .modal-content");
				const modalText = modalEl ? (modalEl.textContent || "").trim() : "";
				return {
					hasCanvas,
					mountRect: firstRect ? { width: Math.round(firstRect.width), height: Math.round(firstRect.height) } : null,
					matchedNoticeText,
					modalText,
				};
			})()`);

			if (postSnap.mountRect) {
				postMountRect = postSnap.mountRect;
			}
			if (canvasReadyAfterLayoutMs === null && postSnap.hasCanvas) {
				canvasReadyAfterLayoutMs = performance.now() - session.tSpawn - wallLayoutReadyMs;
			}
			if (postSnap.matchedNoticeText && !startupNoticeText) {
				startupNoticeText = postSnap.matchedNoticeText;
			}
			if (postSnap.modalText && !startupModalText) {
				startupModalText = postSnap.modalText;
			}
			if (expectsCanvas && (layoutState.canvasReadyAtLayoutReady || canvasReadyAfterLayoutMs !== null)) {
				break;
			}
			await sleep(50);
		}

		const parsed = parseStartupBreakdown(startupModalText) || parseStartupBreakdown(startupNoticeText);
		return {
			scenario,
			wallLayoutReadyMs: Math.round(wallLayoutReadyMs),
			rendererLayoutReadyMs: Math.round(layoutState.rendererLayoutReadyMs),
			pluginLoaded: layoutState.pluginLoaded,
			kmLeavesCount: layoutState.kmLeavesCount,
			rightCollapsed: layoutState.rightCollapsed,
			mountRect: postMountRect,
			canvasReadyAtLayoutReady: layoutState.canvasReadyAtLayoutReady,
			mapStateLoadedAtLayoutReady: layoutState.mapStateLoadedAtLayoutReady,
			canvasReadyAfterLayoutMs: canvasReadyAfterLayoutMs !== null ? Math.round(canvasReadyAfterLayoutMs) : null,
			officialTotalMs: parsed?.totalMs ?? null,
			officialWorkspaceMs: parsed?.workspaceMs ?? null,
			officialCommunityPluginsMs: parsed?.communityPluginsMs ?? null,
			officialPluginMs: parsed?.pluginMs ?? null,
			startupNoticeText,
		};
	} finally {
		await terminateSpawnedObsidian(session.proc, session.cdp);
		await sleep(500);
	}
}

function summarizeValues(values) {
	const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
	if (nums.length === 0) return null;
	const sum = nums.reduce((a, b) => a + b, 0);
	const mid = Math.floor(nums.length / 2);
	const median = nums.length % 2 === 1 ? nums[mid] : Math.round((nums[mid - 1] + nums[mid]) / 2);
	return {
		median,
		mean: Math.round(sum / nums.length),
		min: nums[0],
		max: nums[nums.length - 1],
	};
}

function fmtStat(stat) {
	if (!stat) return "n/a";
	return `${stat.median}ms (avg ${stat.mean}, ${stat.min}-${stat.max})`;
}

async function cleanupDir(dirPath) {
	for (let i = 0; i < 6; i++) {
		try {
			fs.rmSync(dirPath, { recursive: true, force: true });
			return;
		} catch {
			await sleep(250);
		}
	}
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (!opts.vault) {
		throw new Error("Source vault path is required. Pass --vault <path> or set OBSIDIAN_BENCH_VAULT.");
	}
	const obsidianExe = resolveObsidianExe(opts.obsidian);
	const beforeMainJs = execFileSync("git", ["show", `${opts.compareRef}:main.js`], {
		cwd: repoRoot,
		encoding: "utf8",
		maxBuffer: 20 * 1024 * 1024,
	});
	const afterMainJs = fs.readFileSync(path.join(repoRoot, "main.js"), "utf8");

	const env = stageBenchmarkEnvironment(opts.vault, beforeMainJs, afterMainJs);
	console.log(`Staged isolated vault copy (${env.noteCount} markdown notes) at ${env.tmpRoot}`);
	console.log(`Using Obsidian: ${obsidianExe}`);
	console.log(`Scenarios: ${opts.scenarios.join(", ")} | Runs per scenario: ${opts.runs}`);

	try {
		console.log("Running untimed warmup/trust bootstrap...");
		await runWarmupBootstrap(obsidianExe, env);

		const results = [];
		for (let run = 1; run <= opts.runs; run++) {
			for (const scenario of opts.scenarios) {
				process.stdout.write(`Run ${run}/${opts.runs} [${scenario}]... `);
				const rec = await runSingleTimedTrial(obsidianExe, env, scenario);
				results.push({ run, ...rec });
				console.log(
					`wall=${rec.wallLayoutReadyMs}ms, renderer=${rec.rendererLayoutReadyMs}ms, canvasAtReady=${rec.canvasReadyAtLayoutReady}, canvasPost=${rec.canvasReadyAfterLayoutMs ?? "none"}, officialTotal=${rec.officialTotalMs ?? "n/a"}ms`
				);
			}
		}

		const summary = {};
		for (const scenario of opts.scenarios) {
			const rows = results.filter((r) => r.scenario === scenario);
			summary[scenario] = {
				wallLayoutReady: summarizeValues(rows.map((r) => r.wallLayoutReadyMs)),
				rendererLayoutReady: summarizeValues(rows.map((r) => r.rendererLayoutReadyMs)),
				officialTotal: summarizeValues(rows.map((r) => r.officialTotalMs)),
				officialWorkspace: summarizeValues(rows.map((r) => r.officialWorkspaceMs)),
				officialCommunityPlugins: summarizeValues(rows.map((r) => r.officialCommunityPluginsMs)),
				officialPlugin: summarizeValues(rows.map((r) => r.officialPluginMs)),
				canvasReadyAtLayoutRate: `${rows.filter((r) => r.canvasReadyAtLayoutReady).length}/${rows.length}`,
				canvasAfterLayout: summarizeValues(rows.map((r) => r.canvasReadyAfterLayoutMs)),
			};
		}

		console.log("\n=== Benchmark Summary ===");
		for (const scenario of opts.scenarios) {
			const s = summary[scenario];
			console.log(
				[
					`${scenario}:`,
					`wall=${fmtStat(s.wallLayoutReady)}`,
					`renderer=${fmtStat(s.rendererLayoutReady)}`,
					`officialTotal=${fmtStat(s.officialTotal)}`,
					`workspace=${fmtStat(s.officialWorkspace)}`,
					`plugin=${fmtStat(s.officialPlugin)}`,
					`canvasAtReady=${s.canvasReadyAtLayoutRate}`,
					`canvasPost=${fmtStat(s.canvasAfterLayout)}`,
				].join(" | ")
			);
		}

		const disabledWall = summary.disabled?.wallLayoutReady?.median;
		if (typeof disabledWall === "number") {
			console.log("\n=== Overhead vs Disabled (Median Wall layoutReady) ===");
			for (const scenario of opts.scenarios) {
				if (scenario === "disabled") continue;
				const med = summary[scenario]?.wallLayoutReady?.median;
				if (typeof med === "number") {
					const diff = med - disabledWall;
					console.log(`${scenario}: ${diff >= 0 ? "+" : ""}${diff}ms vs disabled`);
				}
			}
		}

		if (opts.jsonOut) {
			const outAbs = path.resolve(opts.jsonOut);
			fs.mkdirSync(path.dirname(outAbs), { recursive: true });
			fs.writeFileSync(
				outAbs,
				JSON.stringify(
					{
						vault: opts.vault,
						noteCount: env.noteCount,
						compareRef: opts.compareRef,
						runs: opts.runs,
						summary,
						results,
					},
					null,
					2
				),
				"utf8"
			);
			console.log(`Saved JSON report to ${outAbs}`);
		}
	} finally {
		await cleanupDir(env.tmpRoot);
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
