import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import zlib from "node:zlib";
import esbuild from "esbuild";

const require = createRequire(import.meta.url);
const repoRoot = process.cwd();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "km-verify-"));

const checks = [];

function recordCheck(gate, name, status, measured, target, details = "") {
	checks.push({ gate, name, status, measured, target, details });
	const tag = status.padEnd(4);
	const detailSuffix = details ? ` | ${details}` : "";
	console.log(`[${tag}] [${gate}] ${name}: ${measured} (target: ${target})${detailSuffix}`);
}

function fmtBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB (${bytes} B)`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} B)`;
}

function gzipLen(data) {
	const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
	return zlib.gzipSync(buf, { level: 9 }).length;
}

function walkFiles(dirPath) {
	if (!fs.existsSync(dirPath)) return [];
	const out = [];
	const stack = [dirPath];
	while (stack.length > 0) {
		const cur = stack.pop();
		const entries = fs.readdirSync(cur, { withFileTypes: true });
		for (const entry of entries) {
			const full = path.join(cur, entry.name);
			if (entry.isDirectory()) {
				stack.push(full);
			} else if (entry.isFile()) {
				out.push({ path: full, size: fs.statSync(full).size });
			}
		}
	}
	return out;
}

function listGitFiles(args) {
	const raw = execFileSync("git", args, { cwd: repoRoot, encoding: "buffer" });
	const rels = raw.toString("utf8").split("\0").filter(Boolean);
	let totalBytes = 0;
	let totalGzipBytes = 0;
	let count = 0;
	for (const rel of rels) {
		const full = path.join(repoRoot, rel);
		if (fs.existsSync(full) && fs.statSync(full).isFile()) {
			const buf = fs.readFileSync(full);
			totalBytes += buf.length;
			totalGzipBytes += gzipLen(buf);
			count += 1;
		}
	}
	return { count, totalBytes, totalGzipBytes };
}

function createRng(seed) {
	let s = seed | 0;
	if (s === 0) s = 0x6d2b79f5;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function gaussianRand(rng) {
	const u1 = Math.max(1e-12, rng());
	const u2 = rng();
	return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function generateSyntheticDataset(count, dim, clusterCount, avgLinksPerNote, seed) {
	const rng = createRng(seed);
	const centers = [];
	const centers2d = [];
	for (let c = 0; c < clusterCount; c++) {
		const vec = new Float32Array(dim);
		let normSq = 0;
		for (let d = 0; d < dim; d++) {
			const v = gaussianRand(rng);
			vec[d] = v;
			normSq += v * v;
		}
		const inv = 1 / Math.sqrt(normSq);
		for (let d = 0; d < dim; d++) vec[d] *= inv;
		centers.push(vec);

		const angle = (c / clusterCount) * Math.PI * 2;
		const radius = 0.28 + 0.04 * ((c % 2) * 2 - 1);
		centers2d.push([0.5 + Math.cos(angle) * radius, 0.5 + Math.sin(angle) * radius]);
	}

	const folders = [];
	for (let c = 0; c < clusterCount; c++) {
		folders.push(`Topic-${String(c + 1).padStart(2, "0")}`);
	}

	const baseTime = 1700000000000;
	const vectors = new Array(count);
	const points = new Array(count);
	const clusterIds = new Int32Array(count);

	for (let i = 0; i < count; i++) {
		const cid = i % clusterCount;
		clusterIds[i] = cid;
		const center = centers[cid];
		const vec = new Array(dim);
		let normSq = 0;
		for (let d = 0; d < dim; d++) {
			const v = center[d] + gaussianRand(rng) * 0.035;
			vec[d] = v;
			normSq += v * v;
		}
		const inv = 1 / Math.sqrt(normSq);
		for (let d = 0; d < dim; d++) vec[d] *= inv;
		vectors[i] = vec;

		const [cx, cy] = centers2d[cid];
		const x = Math.min(0.98, Math.max(0.02, cx + gaussianRand(rng) * 0.065));
		const y = Math.min(0.98, Math.max(0.02, cy + gaussianRand(rng) * 0.065));
		const folder = folders[cid];
		const title = `Note-${String(i + 1).padStart(5, "0")}`;
		const mtime = baseTime + i * 60000;
		points[i] = {
			path: `${folder}/${title}.md`,
			title,
			folder,
			x,
			y,
			clusterId: cid,
			ctime: mtime,
			tags: [`tag-${cid}`],
		};
	}

	const links = [];
	const totalTargetLinks = Math.round((count * avgLinksPerNote) / 2);
	for (let i = 0; i < totalTargetLinks; i++) {
		const si = Math.floor(rng() * count);
		const sameCluster = rng() < 0.72;
		let ti;
		if (sameCluster) {
			const step = 1 + Math.floor(rng() * Math.max(1, Math.floor(count / clusterCount)));
			ti = (si + step * clusterCount) % count;
		} else {
			ti = Math.floor(rng() * count);
		}
		if (ti === si) ti = (si + 1) % count;
		links.push({ source: points[si].path, target: points[ti].path });
	}

	const clusters = [];
	for (let c = 0; c < clusterCount; c++) {
		const [cx, cy] = centers2d[c];
		clusters.push({
			id: c,
			domain: `Cluster ${c + 1}`,
			x: cx,
			y: cy,
			notes: [],
			firstCtime: baseTime + c * 60000,
		});
	}

	const mapData = {
		points,
		clusters,
		links,
		densityGrid: Array.from({ length: 160 }, () => new Array(160).fill(0)),
		gridWidth: 160,
		gridHeight: 160,
		gridBounds: [-0.15, 1.15],
		generatedAt: baseTime + count * 60000,
	};

	return { vectors, centers, clusterIds, mapData, points, links, clusters, folders };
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
export class Notice { constructor() {} }
export class TFile {}
export class TFolder {}
export function getLanguage() { return "zh"; }
export class ItemView { constructor(leaf) { this.leaf = leaf; this.contentEl = { empty() {}, createDiv() { return this; } }; } }
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
export class Setting { constructor() {} setName() { return this; } setDesc() { return this; } addText() { return this; } addDropdown() { return this; } addToggle() { return this; } addSlider() { return this; } addButton() { return this; } }
export class Modal { constructor() {} }
export class WorkspaceLeaf {}
export const Platform = { isDesktop: true, isDesktopApp: true, isMobile: false };
export function normalizePath(p) { return String(p || "").replace(/\\\\/g, "/"); }
export function requestUrl() { return Promise.reject(new Error("network disabled")); }
export function arrayBufferToBase64(buf) { return Buffer.from(buf).toString("base64"); }
export function base64ToArrayBuffer(b64) { const b = Buffer.from(b64, "base64"); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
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

async function buildRendererAssets() {
	const [jsResult, cssResult, workerResult] = await Promise.all([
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
			entryPoints: [path.join(repoRoot, "src/services/umapWorker.ts")],
			bundle: true,
			format: "iife",
			target: "es2020",
			minify: true,
			write: false,
			logLevel: "silent",
		}),
	]);
	return {
		js: jsResult.outputFiles[0].text,
		css: cssResult.outputFiles[0].text,
		workerJs: workerResult.outputFiles[0].text,
	};
}

async function buildHarnessModule(rendererAssets) {
	const entryPath = path.join(tmpRoot, "harness-entry.ts");
	const outPath = path.join(tmpRoot, "harness.mjs");
	const entryCode = `
import PluginDefault, { serializeMapStateV2, deserializeMapState } from ${JSON.stringify(path.join(repoRoot, "src/main.ts"))};
import { EmbeddingCacheManager, buildEmbeddingProfileKey } from ${JSON.stringify(path.join(repoRoot, "src/services/cache.ts"))};
import { computeDensityGrid } from ${JSON.stringify(path.join(repoRoot, "src/services/spatial.ts"))};
import { fitFastUmap, projectIncremental, flattenVectors } from ${JSON.stringify(path.join(repoRoot, "src/services/fastUmap.ts"))};
import { HtmlMapGenerator } from ${JSON.stringify(path.join(repoRoot, "src/services/htmlGenerator.ts"))};
import { VaultIndexer } from ${JSON.stringify(path.join(repoRoot, "src/services/indexer.ts"))};
import { renderHillshadePixels, sampleColorscale } from ${JSON.stringify(path.join(repoRoot, "src/renderer/hillshade.ts"))};
import { IncrementalKdeGrid } from ${JSON.stringify(path.join(repoRoot, "src/renderer/canvas2d.ts"))};
import { THEMES } from ${JSON.stringify(path.join(repoRoot, "src/services/themes.ts"))};
import { DEFAULT_SETTINGS } from ${JSON.stringify(path.join(repoRoot, "src/types.ts"))};
export {
	PluginDefault,
	serializeMapStateV2,
	deserializeMapState,
	EmbeddingCacheManager,
	buildEmbeddingProfileKey,
	computeDensityGrid,
	fitFastUmap,
	projectIncremental,
	flattenVectors,
	HtmlMapGenerator,
	VaultIndexer,
	renderHillshadePixels,
	sampleColorscale,
	IncrementalKdeGrid,
	THEMES,
	DEFAULT_SETTINGS,
};
`;
	fs.writeFileSync(entryPath, entryCode, "utf8");
	await esbuild.build({
		entryPoints: [entryPath],
		bundle: true,
		format: "esm",
		platform: "node",
		target: "es2020",
		outfile: outPath,
		plugins: [createObsidianMockPlugin()],
		define: {
			__KM_RENDERER_JS__: JSON.stringify(rendererAssets.js),
			__KM_RENDERER_CSS__: JSON.stringify(rendererAssets.css),
			__KM_UMAP_WORKER_JS__: JSON.stringify(rendererAssets.workerJs),
		},
		external: ["node:*", "fs", "path", "os", "child_process", "readline", "url", "crypto", "http", "https", "stream", "util", "events", "buffer"],
		logLevel: "silent",
	});
	return await import(pathToFileURL(outPath).href);
}

function createMemoryAdapter() {
	const textFiles = new Map();
	const binaryFiles = new Map();
	const reads = [];
	return {
		reads,
		clearReads() { reads.length = 0; },
		textFiles,
		binaryFiles,
		async exists(p) {
			return textFiles.has(p) || binaryFiles.has(p);
		},
		async read(p) {
			reads.push(p);
			if (!textFiles.has(p)) throw new Error(`Missing text file: ${p}`);
			return textFiles.get(p);
		},
		async readBinary(p) {
			reads.push(p);
			if (!binaryFiles.has(p)) throw new Error(`Missing binary file: ${p}`);
			const src = binaryFiles.get(p);
			return src.slice(0);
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

function computeExactKde(points, gridW, gridH, bounds) {
	const [gridMin, gridMax] = bounds;
	const bw = Math.min(0.055, Math.max(0.04, 0.16 / Math.pow(Math.max(points.length, 1), 0.15)));
	const invTwoBwSq = 1 / (2 * bw * bw);
	const stepX = (gridMax - gridMin) / (gridW - 1);
	const stepY = (gridMax - gridMin) / (gridH - 1);
	const out = new Float64Array(gridW * gridH);
	const px = new Float64Array(points.length);
	const py = new Float64Array(points.length);
	for (let p = 0; p < points.length; p++) {
		px[p] = points[p].x;
		py[p] = points[p].y;
	}
	const cutoff = bw * 3.5;
	const cutoffSq = cutoff * cutoff;
	const xs = new Float64Array(gridW);
	for (let x = 0; x < gridW; x++) xs[x] = gridMin + x * stepX;

	for (let y = 0; y < gridH; y++) {
		const gy = gridMin + y * stepY;
		const rowOff = y * gridW;
		for (let p = 0; p < points.length; p++) {
			const dy = gy - py[p];
			if (dy > cutoff || dy < -cutoff) continue;
			const dySq = dy * dy;
			const pxx = px[p];
			const xMinIdx = Math.max(0, Math.floor((pxx - cutoff - gridMin) / stepX));
			const xMaxIdx = Math.min(gridW - 1, Math.ceil((pxx + cutoff - gridMin) / stepX));
			for (let x = xMinIdx; x <= xMaxIdx; x++) {
				const dx = xs[x] - pxx;
				const dSq = dx * dx + dySq;
				if (dSq <= cutoffSq) {
					out[rowOff + x] += Math.exp(-dSq * invTwoBwSq);
				}
			}
		}
	}

	let maxVal = 0;
	for (let i = 0; i < out.length; i++) if (out[i] > maxVal) maxVal = out[i];
	if (maxVal > 0) {
		const inv = 1 / maxVal;
		for (let i = 0; i < out.length; i++) out[i] *= inv;
	}
	return out;
}

function compareGrids(sepGrid, refFlat, gridW, gridH) {
	let sumSq = 0;
	let maxSep = -1;
	let sepPeak = [0, 0];
	let maxRef = -1;
	let refPeak = [0, 0];
	for (let y = 0; y < gridH; y++) {
		const row = sepGrid[y];
		const base = y * gridW;
		for (let x = 0; x < gridW; x++) {
			const a = row[x];
			const b = refFlat[base + x];
			const diff = a - b;
			sumSq += diff * diff;
			if (a > maxSep) {
				maxSep = a;
				sepPeak = [x, y];
			}
			if (b > maxRef) {
				maxRef = b;
				refPeak = [x, y];
			}
		}
	}
	const rmse = Math.sqrt(sumSq / (gridW * gridH));
	const peakDist = Math.hypot(sepPeak[0] - refPeak[0], sepPeak[1] - refPeak[1]);
	return { rmse, peakDist };
}

function computeTrustworthiness(highDimFlat, lowDimFlat, n, dim, k) {
	const highRank = new Array(n);
	for (let i = 0; i < n; i++) {
		const dists = [];
		const iOff = i * dim;
		for (let j = 0; j < n; j++) {
			if (i === j) continue;
			let dot = 0;
			const jOff = j * dim;
			for (let d = 0; d < dim; d++) dot += highDimFlat[iOff + d] * highDimFlat[jOff + d];
			dists.push([1 - dot, j]);
		}
		dists.sort((a, b) => a[0] - b[0]);
		const rankArr = new Int32Array(n);
		for (let r = 0; r < dists.length; r++) rankArr[dists[r][1]] = r + 1;
		highRank[i] = rankArr;
	}

	let sumPenalty = 0;
	for (let i = 0; i < n; i++) {
		const ix = lowDimFlat[i * 2];
		const iy = lowDimFlat[i * 2 + 1];
		const dists = [];
		for (let j = 0; j < n; j++) {
			if (i === j) continue;
			const dx = ix - lowDimFlat[j * 2];
			const dy = iy - lowDimFlat[j * 2 + 1];
			dists.push([dx * dx + dy * dy, j]);
		}
		dists.sort((a, b) => a[0] - b[0]);
		const ranks = highRank[i];
		for (let r = 0; r < k; r++) {
			const j = dists[r][1];
			const origRank = ranks[j];
			if (origRank > k) {
				sumPenalty += origRank - k;
			}
		}
	}
	const normFactor = 2 / (n * k * (2 * n - 3 * k - 1));
	return 1 - normFactor * sumPenalty;
}

function naiveRenderHillshade(grid, theme, size, sampleColorscaleFn) {
	const parseColor = (str) => {
		const raw = String(str || "").trim();
		if (raw.toLowerCase().startsWith("rgb")) {
			const parts = raw.slice(raw.indexOf("(") + 1, raw.indexOf(")")).split(",").map(parseFloat);
			return [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts[3] ?? 1];
		}
		const hex = raw.replace("#", "");
		const norm = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
		return [parseInt(norm.slice(0, 2), 16), parseInt(norm.slice(2, 4), 16), parseInt(norm.slice(4, 6), 16), 1];
	};
	const gh = grid.length;
	const gw = grid[0].length;
	const field = new Float32Array(size * size);
	const invSpan = 1 / (size - 1);
	for (let py = 0; py < size; py++) {
		const v = 1 - py * invSpan;
		for (let px = 0; px < size; px++) {
			const u = px * invSpan;
			const gx = Math.max(0, Math.min(gw - 1, u * (gw - 1)));
			const gy = Math.max(0, Math.min(gh - 1, v * (gh - 1)));
			const x0 = Math.floor(gx);
			const y0 = Math.floor(gy);
			const x1 = Math.min(gw - 1, x0 + 1);
			const y1 = Math.min(gh - 1, y0 + 1);
			const fx = gx - x0;
			const fy = gy - y0;
			const top = grid[y0][x0] + (grid[y0][x1] - grid[y0][x0]) * fx;
			const bot = grid[y1][x0] + (grid[y1][x1] - grid[y1][x0]) * fx;
			field[py * size + px] = top + (bot - top) * fy;
		}
	}
	const out = new Uint8ClampedArray(size * size * 4);
	const bg = parseColor(theme.bg_color);
	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			const z = field[py * size + px];
			const idx = (py * size + px) * 4;
			if (z < 0.008) {
				out[idx] = bg[0];
				out[idx + 1] = bg[1];
				out[idx + 2] = bg[2];
				out[idx + 3] = 0;
				continue;
			}
			const c = sampleColorscaleFn(theme.colorscale, z);
			out[idx] = Math.round(c[0]);
			out[idx + 1] = Math.round(c[1]);
			out[idx + 2] = Math.round(c[2]);
			out[idx + 3] = Math.round(c[3] * 255);
		}
	}
	return out;
}

async function runGate1(rendererAssets) {
	console.log("\n=== Gate 1: Typecheck & Hygiene ===");
	let tscOk = false;
	let tscOut = "";
	try {
		const tscBin = path.join(repoRoot, "node_modules", "typescript", "bin", "tsc");
		execFileSync(process.execPath, [tscBin, "--noEmit", "--inlineSourceMap"], {
			cwd: repoRoot,
			encoding: "utf8",
			stdio: "pipe",
		});
		tscOk = true;
	} catch (err) {
		tscOut = `${err.stdout || ""}${err.stderr || ""}`.trim().slice(0, 400);
	}
	recordCheck("Gate1", "TypeScript check (tsc --noEmit --inlineSourceMap)", tscOk ? "PASS" : "FAIL", tscOk ? "exit 0" : "non-zero exit", "exit 0", tscOut);

	const srcFiles = walkFiles(path.join(repoRoot, "src"));
	const forbiddenPatterns = [
		{ name: "Plotly", re: /\bPlotly\b/g },
		{ name: "plotly.min.js", re: /plotly\.min\.js/gi },
		{ name: "cdn.plot.ly", re: /cdn\.plot\.ly/gi },
		{ name: "fonts.googleapis.com", re: /fonts\.googleapis\.com/gi },
		{ name: "<iframe", re: /<iframe\b/gi },
		{ name: "srcdoc", re: /\bsrcdoc\b/gi },
		{ name: "window.parent.postMessage", re: /window\.parent\.postMessage/g },
		{ name: "plotlyColorscale", re: /plotlyColorscale/g },
		{ name: "plotly_colorscale", re: /plotly_colorscale/g },
		{ name: "localPlotlyUrl", re: /localPlotlyUrl/g },
	];
	const hits = [];
	for (const f of srcFiles) {
		const content = fs.readFileSync(f.path, "utf8");
		for (const pat of forbiddenPatterns) {
			pat.re.lastIndex = 0;
			const m = content.match(pat.re);
			if (m && m.length > 0) {
				hits.push(`${path.relative(repoRoot, f.path)}:${pat.name}(${m.length})`);
			}
		}
	}
	recordCheck(
		"Gate1",
		"Static hygiene scan (src/)",
		hits.length === 0 ? "PASS" : "FAIL",
		`${hits.length} forbidden matches`,
		"0 forbidden matches",
		hits.length ? hits.join(", ") : "0 legacy Plotly field-name refs"
	);

	const metaRes = await esbuild.build({
		entryPoints: [path.join(repoRoot, "src/main.ts")],
		bundle: true,
		format: "cjs",
		target: "es2020",
		minify: true,
		treeShaking: true,
		metafile: true,
		write: false,
		logLevel: "silent",
		define: {
			__KM_RENDERER_JS__: JSON.stringify(rendererAssets.js),
			__KM_RENDERER_CSS__: JSON.stringify(rendererAssets.css),
			__KM_UMAP_WORKER_JS__: JSON.stringify(rendererAssets.workerJs),
		},
		external: [
			"obsidian",
			"electron",
			"@codemirror/autocomplete",
			"@codemirror/collab",
			"@codemirror/commands",
			"@codemirror/language",
			"@codemirror/lint",
			"@codemirror/search",
			"@codemirror/state",
			"@codemirror/view",
			"@lezer/common",
			"@lezer/highlight",
			"@lezer/lr",
			...require("node:module").builtinModules,
		],
	});
	const metaInputs = Object.keys(metaRes.metafile.inputs);
	const forbiddenDeps = ["umap-js", "ml-matrix", "ml-levenberg-marquardt"];
	const bundledForbidden = metaInputs.filter((p) => forbiddenDeps.some((d) => p.includes(d)));
	const mainJsText = fs.readFileSync(path.join(repoRoot, "main.js"), "utf8");
	const stringMatches = forbiddenDeps.filter((d) => mainJsText.includes(d));
	recordCheck(
		"Gate1",
		"Esbuild metafile excludes umap-js/ml-matrix/ml-levenberg-marquardt",
		bundledForbidden.length === 0 && stringMatches.length === 0 ? "PASS" : "FAIL",
		`inputs=${bundledForbidden.length}, strings=${stringMatches.length}`,
		"0 bytes",
		`total bundled inputs=${metaInputs.length}`
	);
}

function runGate2(rendererAssets) {
	console.log("\n=== Gate 2: Capacity ===");
	const tracked = listGitFiles(["ls-files", "-z"]);
	const untracked = listGitFiles(["ls-files", "--others", "--exclude-standard", "-z"]);
	const futureTotal = tracked.totalBytes + untracked.totalBytes;
	const futureGzipTotal = tracked.totalGzipBytes + untracked.totalGzipBytes;
	const repoGzipLimit = 1.0 * 1024 * 1024;
	const repoRawLimit = 1.6 * 1024 * 1024;
	recordCheck(
		"Gate2",
		"Future tracked repo total (vs 97.6 MB baseline)",
		futureGzipTotal <= repoGzipLimit && futureTotal <= repoRawLimit ? "PASS" : "FAIL",
		`gzip=${fmtBytes(futureGzipTotal)}, raw=${fmtBytes(futureTotal)}`,
		"gzip <= 1.00 MB, raw <= 1.60 MB",
		`tracked=${fmtBytes(tracked.totalBytes)} (${tracked.count} files), untracked=${fmtBytes(untracked.totalBytes)} (${untracked.count} files)`
	);

	const mainJsPath = path.join(repoRoot, "main.js");
	const mainJsBuf = fs.readFileSync(mainJsPath);
	const mainJsBytes = mainJsBuf.length;
	const mainJsGzip = gzipLen(mainJsBuf);
	const mainGzipLimit = 120 * 1024;
	const rJsBytes = Buffer.byteLength(rendererAssets.js, "utf8");
	const rCssBytes = Buffer.byteLength(rendererAssets.css, "utf8");
	const wJsBytes = Buffer.byteLength(rendererAssets.workerJs, "utf8");
	const coreApprox = mainJsBytes - rJsBytes - rCssBytes - wJsBytes;
	recordCheck(
		"Gate2",
		"main.js gzip size (and raw)",
		mainJsGzip <= mainGzipLimit ? "PASS" : "FAIL",
		`gzip=${fmtBytes(mainJsGzip)}, raw=${fmtBytes(mainJsBytes)}`,
		"<= 120.00 KB (122,880 B) gzip",
		`rendererJS=${fmtBytes(rJsBytes)}, rendererCSS=${fmtBytes(rCssBytes)}, workerJS=${fmtBytes(wJsBytes)}, core~${fmtBytes(coreApprox)}`
	);

	const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
	const prodDeps = Object.keys(pkg.dependencies || {});
	const nmDir = path.join(repoRoot, "node_modules");
	const nmFiles = walkFiles(nmDir);
	const nmBytes = nmFiles.reduce((s, f) => s + f.size, 0);
	const heavyPkgs = ["@huggingface/transformers", "onnxruntime-node", "onnxruntime-web", "sharp", "umap-js"];
	const presentHeavy = heavyPkgs.filter((p) => fs.existsSync(path.join(nmDir, ...p.split("/"))));
	recordCheck(
		"Gate2",
		"Production dependencies & heavy packages absent",
		prodDeps.length === 0 && presentHeavy.length === 0 ? "PASS" : "FAIL",
		`prodDeps=${prodDeps.length}, node_modules=${fmtBytes(nmBytes)}`,
		"0 prod deps, 0 heavy pkgs",
		`baseline node_modules=651.06 MB, presentHeavy=${presentHeavy.length}`
	);

	const plotlyExists = fs.existsSync(path.join(repoRoot, "plotly.min.js"));
	const wasmExists = fs.existsSync(path.join(repoRoot, "wasm"));
	recordCheck(
		"Gate2",
		"plotly.min.js & wasm/ removed",
		!plotlyExists && !wasmExists ? "PASS" : "FAIL",
		`plotly.min.js=${plotlyExists}, wasm/=${wasmExists}`,
		"both false"
	);
}

async function runGate3(h) {
	console.log("\n=== Gate 3: Storage & Cold-Start Memory ===");
	const scales = [
		{ n: 500, mapLimit: 35 * 1024, cacheLimit: 0.85 * 1024 * 1024, htmlGzipLimit: 100 * 1024 },
		{ n: 2000, mapLimit: 130 * 1024, cacheLimit: 3.3 * 1024 * 1024, htmlGzipLimit: 120 * 1024 },
		{ n: 5000, mapLimit: 320 * 1024, cacheLimit: 8.2 * 1024 * 1024, htmlGzipLimit: 180 * 1024 },
	];
	const dim = 1536;
	let ds5000 = null;
	let cacheAdapter5000 = null;

	for (const sc of scales) {
		const ds = generateSyntheticDataset(sc.n, dim, Math.max(6, Math.min(18, Math.round(sc.n / 250))), 4, 100 + sc.n);
		if (sc.n === 5000) ds5000 = ds;

		const v2 = h.serializeMapStateV2(ds.mapData);
		const v2Json = JSON.stringify(v2);
		const v2Bytes = Buffer.byteLength(v2Json, "utf8");
		const v2Gzip = gzipLen(v2Json);
		const restored = h.deserializeMapState(JSON.parse(v2Json));
		let maxCoordErr = 0;
		for (let i = 0; i < sc.n; i++) {
			const ex = Math.abs(restored.points[i].x - ds.points[i].x);
			const ey = Math.abs(restored.points[i].y - ds.points[i].y);
			if (ex > maxCoordErr) maxCoordErr = ex;
			if (ey > maxCoordErr) maxCoordErr = ey;
		}
		const mapOk = v2Bytes <= sc.mapLimit && maxCoordErr <= 0.00002;
		recordCheck(
			"Gate3",
			`map_state v2 (${sc.n} notes)`,
			mapOk ? "PASS" : "FAIL",
			`raw=${fmtBytes(v2Bytes)}, gzip=${fmtBytes(v2Gzip)}, maxCoordErr=${maxCoordErr.toFixed(6)}`,
			`<= ${(sc.mapLimit / 1024).toFixed(0)} KB, err <= 0.00002`
		);

		const adapter = createMemoryAdapter();
		if (sc.n === 5000) cacheAdapter5000 = adapter;
		const app = { vault: { adapter } };
		const plugin = { manifest: { dir: "plugin" } };
		const cm = new h.EmbeddingCacheManager(app, plugin, "int8");
		await cm.load();
		const profileKey = h.buildEmbeddingProfileKey({ ...h.DEFAULT_SETTINGS });
		cm.ensureProfile(profileKey);
		for (let i = 0; i < sc.n; i++) {
			const p = ds.points[i];
			cm.set(p.path, {
				path: p.path,
				title: p.title,
				folder: p.folder,
				mtime: p.ctime,
				ctime: p.ctime,
				vector: ds.vectors[i],
			});
		}
		await cm.save("int8");
		const idxBytes = Buffer.byteLength(adapter.textFiles.get("plugin/cache.idx") || "", "utf8");
		const binBytes = adapter.binaryFiles.get("plugin/cache.bin")?.byteLength || 0;
		const totalCacheBytes = idxBytes + binBytes;
		recordCheck(
			"Gate3",
			`cache.idx + cache.bin int8 (${sc.n}x${dim}D)`,
			totalCacheBytes <= sc.cacheLimit ? "PASS" : "FAIL",
			`total=${fmtBytes(totalCacheBytes)} (idx=${fmtBytes(idxBytes)}, bin=${fmtBytes(binBytes)})`,
			`<= ${(sc.cacheLimit / (1024 * 1024)).toFixed(2)} MB`
		);

		const html = h.HtmlMapGenerator.generate({
			vaultName: "BenchmarkVault",
			initialStyle: "shanshui",
			mapData: ds.mapData,
			showTimeSlider: true,
			locale: "zh",
		});
		const htmlRawBytes = Buffer.byteLength(html, "utf8");
		const htmlGzipBytes = gzipLen(html);
		recordCheck(
			"Gate3",
			`Standalone HTML (${sc.n} notes)`,
			htmlGzipBytes <= sc.htmlGzipLimit ? "PASS" : "FAIL",
			`gzip=${fmtBytes(htmlGzipBytes)}, raw=${fmtBytes(htmlRawBytes)}`,
			`<= ${(sc.htmlGzipLimit / 1024).toFixed(0)} KB gzip`
		);
	}

	const coldScript = path.join(tmpRoot, "cold-start-check.mjs");
	const coldCode = `
import { PluginDefault, serializeMapStateV2 } from ${JSON.stringify(pathToFileURL(path.join(tmpRoot, "harness.mjs")).href)};
const reads = [];
const textFiles = new Map();
const binaryFiles = new Map();
textFiles.set("plugin/cache.idx", JSON.stringify({ version: 3, profileKey: "p", dimension: 1536, precision: "int8", folders: ["/"], entries: [] }));
binaryFiles.set("plugin/cache.bin", new ArrayBuffer(0));
textFiles.set("plugin/cache.json", "{}");
textFiles.set("plugin/map_state.json", "{}");
const adapter = {
	async exists(p) { return textFiles.has(p) || binaryFiles.has(p); },
	async read(p) { reads.push(p); return textFiles.get(p); },
	async readBinary(p) { reads.push(p); return binaryFiles.get(p); },
	async write(p, d) { textFiles.set(p, String(d)); },
	async writeBinary(p, d) { binaryFiles.set(p, d); },
	async remove(p) { textFiles.delete(p); binaryFiles.delete(p); },
};
const app = {
	vault: { adapter },
	workspace: {
		on() { return {}; },
		getActiveFile() { return null; },
		getLeavesOfType() { return []; },
	},
};
const plugin = new PluginDefault(app, { dir: "plugin", id: "km", name: "KM", version: "0.1.10" });
if (typeof global.gc === "function") global.gc();
const heapBefore = process.memoryUsage().heapUsed;
await plugin.onload();
if (typeof global.gc === "function") global.gc();
const heapAfter = process.memoryUsage().heapUsed;
const forbiddenReads = reads.filter((p) => /cache\\.idx|cache\\.bin|cache\\.json|map_state\\.json/.test(p));
plugin.mapData = { points: [{ path: "a.md" }], clusters: [], links: [], densityGrid: [[0]], gridWidth: 1, gridHeight: 1, gridBounds: [0, 1], generatedAt: 1 };
plugin.mapStateLoaded = true;
plugin.releaseMemory();
const releasedCleanly = plugin.mapData === null && plugin.mapStateLoaded === false && !plugin.cacheManager.isLoaded();
console.log(JSON.stringify({ heapDelta: heapAfter - heapBefore, forbiddenReads, releasedCleanly, totalReads: reads.length }));
`;
	fs.writeFileSync(coldScript, coldCode, "utf8");
	const coldOut = execFileSync(process.execPath, ["--expose-gc", coldScript], { encoding: "utf8" }).trim();
	const coldMetrics = JSON.parse(coldOut);
	const coldOk = coldMetrics.forbiddenReads.length === 0 && coldMetrics.heapDelta < 100 * 1024 && coldMetrics.releasedCleanly;
	recordCheck(
		"Gate3",
		"Cold-start onload() & releaseMemory()",
		coldOk ? "PASS" : "FAIL",
		`reads=${coldMetrics.forbiddenReads.length}, heapDelta=${fmtBytes(coldMetrics.heapDelta)}, releasedCleanly=${coldMetrics.releasedCleanly}`,
		"0 forbidden reads, heapDelta < 100 KB, clean release"
	);

	return { ds5000, cacheAdapter5000 };
}

async function runGate4(h, ds5000, cacheAdapter5000) {
	console.log("\n=== Gate 4: Math & Search Accuracy ===");

	const kdeSizes = [500, 2000, 5000, 10000];
	const gridW = 160;
	const gridH = 160;
	const bounds = [-0.15, 1.15];
	let maxRmse = 0;
	let maxPeakDist = 0;
	let ms10k = 0;
	const kdeParts = [];

	for (const n of kdeSizes) {
		const rng = createRng(700 + n);
		const pts = new Array(n);
		for (let i = 0; i < n; i++) {
			const c = i % 6;
			const a = (c / 6) * Math.PI * 2;
			pts[i] = {
				path: `${i}.md`,
				title: `${i}`,
				folder: "/",
				x: Math.min(0.98, Math.max(0.02, 0.5 + Math.cos(a) * 0.25 + gaussianRand(rng) * 0.06)),
				y: Math.min(0.98, Math.max(0.02, 0.5 + Math.sin(a) * 0.25 + gaussianRand(rng) * 0.06)),
				clusterId: c,
			};
		}
		h.computeDensityGrid(pts, gridW, gridH, bounds);
		const t0 = performance.now();
		const sep = h.computeDensityGrid(pts, gridW, gridH, bounds);
		const dt = performance.now() - t0;
		const ref = computeExactKde(pts, gridW, gridH, bounds);
		const { rmse, peakDist } = compareGrids(sep, ref, gridW, gridH);
		if (rmse > maxRmse) maxRmse = rmse;
		if (peakDist > maxPeakDist) maxPeakDist = peakDist;
		if (n === 10000) ms10k = dt;
		kdeParts.push(`${n}:${dt.toFixed(2)}ms/rmse=${rmse.toFixed(5)}/pd=${peakDist.toFixed(2)}`);
	}
	const kdeOk = ms10k < 15 && maxRmse < 0.002 && maxPeakDist <= 1;
	recordCheck(
		"Gate4",
		"Separable 2D KDE (160x160 vs exact Math.exp)",
		kdeOk ? "PASS" : "FAIL",
		`10k=${ms10k.toFixed(2)}ms, maxRMSE=${maxRmse.toFixed(5)}, maxPeakDist=${maxPeakDist.toFixed(2)}`,
		"10k < 15ms, RMSE < 0.002, peakDist <= 1",
		kdeParts.join("; ")
	);

	const dim = 1536;
	const app = { vault: { adapter: cacheAdapter5000 } };
	const plugin = { manifest: { dir: "plugin" } };
	const cm = new h.EmbeddingCacheManager(app, plugin, "int8");
	await cm.load();
	const binBuf = cacheAdapter5000.binaryFiles.get("plugin/cache.bin");
	const binView = new DataView(binBuf);
	const binInt8 = new Int8Array(binBuf);
	const rowBytes = 4 + dim;

	const rngQ = createRng(999);
	const queries = [];
	for (let q = 0; q < 20; q++) {
		const center = ds5000.centers[q % ds5000.centers.length];
		const qv = new Array(dim);
		let ns = 0;
		for (let d = 0; d < dim; d++) {
			const v = center[d] + gaussianRand(rngQ) * 0.03;
			qv[d] = v;
			ns += v * v;
		}
		const inv = 1 / Math.sqrt(ns);
		for (let d = 0; d < dim; d++) qv[d] *= inv;
		queries.push(qv);
	}

	let recallHits = 0;
	let recallTotal = 0;
	let maxCosErr = 0;

	for (let q = 0; q < queries.length; q++) {
		const qv = queries[q];
		const exact = new Array(ds5000.points.length);
		for (let i = 0; i < ds5000.points.length; i++) {
			let dot = 0;
			const dv = ds5000.vectors[i];
			for (let d = 0; d < dim; d++) dot += qv[d] * dv[d];
			exact[i] = { path: ds5000.points[i].path, sim: dot };

			const off = i * rowBytes;
			const scale = binView.getFloat32(off, true);
			let qdot = 0;
			const dataStart = off + 4;
			for (let d = 0; d < dim; d++) qdot += qv[d] * binInt8[dataStart + d];
			const err = Math.abs(qdot * scale - dot);
			if (err > maxCosErr) maxCosErr = err;
		}
		exact.sort((a, b) => b.sim - a.sim);
		const top8Exact = new Set(exact.slice(0, 8).map((e) => e.path));
		const res = await cm.streamSearch(qv, null, 8);
		for (const hit of res.hits) {
			if (top8Exact.has(hit.path)) recallHits += 1;
		}
		recallTotal += 8;
	}
	const recallPct = (recallHits / recallTotal) * 100;
	const zeroRetainedHeap = !Object.keys(cm).some((k) => {
		const val = cm[k];
		return val instanceof ArrayBuffer || val instanceof Int8Array || val instanceof Float32Array;
	});
	const searchOk = recallPct >= 98 && maxCosErr < 0.002 && zeroRetainedHeap;
	recordCheck(
		"Gate4",
		"Int8 streamSearch (5,000x1536D, 20 queries)",
		searchOk ? "PASS" : "FAIL",
		`Recall@8=${recallPct.toFixed(2)}%, maxCosErr=${maxCosErr.toFixed(6)}, zeroRetainedBuf=${zeroRetainedHeap}`,
		"Recall@8 >= 98%, err < 0.002, zero retained"
	);

	const umapDs = generateSyntheticDataset(1000, dim, 8, 2, 4242);
	const flat1000 = h.flattenVectors(umapDs.vectors, dim);
	const tU0 = performance.now();
	const coords1000 = h.fitFastUmap(flat1000, 1000, dim, { seed: 42 });
	const umapMs = performance.now() - tU0;
	const trust = computeTrustworthiness(flat1000, coords1000, 1000, dim, 15);
	const umapOk = trust >= 0.9 && umapMs < 400;
	recordCheck(
		"Gate4",
		"fastUmap full (1,000x1536D)",
		umapOk ? "PASS" : "FAIL",
		`trust(k=15)=${trust.toFixed(4)}, time=${umapMs.toFixed(2)}ms`,
		"trust >= 0.90, time < 400ms"
	);

	const anchorCount = 950;
	const newCount = 50;
	const anchorVecs = flat1000.subarray(0, anchorCount * dim);
	const anchorCoords = new Float32Array(coords1000.subarray(0, anchorCount * 2));
	const anchorCoordsBefore = new Float32Array(anchorCoords);
	const newVecs = flat1000.subarray(anchorCount * dim, 1000 * dim);

	const tICold0 = performance.now();
	h.projectIncremental(anchorVecs, new Float32Array(anchorCoords), anchorCount, newVecs, newCount, dim, { seed: 1337 });
	const incColdMs = performance.now() - tICold0;
	const tI0 = performance.now();
	const incCoords = h.projectIncremental(anchorVecs, anchorCoords, anchorCount, newVecs, newCount, dim, { seed: 1337 });
	const incMs = performance.now() - tI0;
	let maxAnchorDisp = 0;
	for (let i = 0; i < anchorCoords.length; i++) {
		const d = Math.abs(anchorCoords[i] - anchorCoordsBefore[i]);
		if (d > maxAnchorDisp) maxAnchorDisp = d;
	}
	const centroids = new Map();
	const counts = new Map();
	for (let i = 0; i < anchorCount; i++) {
		const cid = umapDs.clusterIds[i];
		if (!centroids.has(cid)) {
			centroids.set(cid, [0, 0]);
			counts.set(cid, 0);
		}
		const c = centroids.get(cid);
		c[0] += anchorCoords[i * 2];
		c[1] += anchorCoords[i * 2 + 1];
		counts.set(cid, counts.get(cid) + 1);
	}
	for (const [cid, c] of centroids.entries()) {
		const cnt = counts.get(cid);
		c[0] /= cnt;
		c[1] /= cnt;
	}
	let correctCluster = 0;
	for (let i = 0; i < newCount; i++) {
		const trueCid = umapDs.clusterIds[anchorCount + i];
		const px = incCoords[i * 2];
		const py = incCoords[i * 2 + 1];
		let bestCid = -1;
		let bestDist = Infinity;
		for (const [cid, c] of centroids.entries()) {
			const dist = Math.hypot(px - c[0], py - c[1]);
			if (dist < bestDist) {
				bestDist = dist;
				bestCid = cid;
			}
		}
		if (bestCid === trueCid) correctCluster += 1;
	}
	const clusterAcc = (correctCluster / newCount) * 100;
	const incOk = maxAnchorDisp === 0 && clusterAcc >= 95 && incMs < 20;
	recordCheck(
		"Gate4",
		"fastUmap incremental (50/950, 1536D)",
		incOk ? "PASS" : "FAIL",
		`anchorDisp=${maxAnchorDisp}, clusterAcc=${clusterAcc.toFixed(1)}%, time=${incMs.toFixed(2)}ms`,
		"disp === 0, acc >= 95%, time < 20ms",
		`coldFirstRun=${incColdMs.toFixed(2)}ms`
	);

	const { Tokenizer } = require(path.join(repoRoot, "local_tokenizer.js"));
	const wpTok = Tokenizer.fromJson({
		model: {
			type: "WordPiece",
			unk_token: "[UNK]",
			continuing_subword_prefix: "##",
			vocab: { "[PAD]": 0, "[UNK]": 1, "[CLS]": 2, "[SEP]": 3, hello: 4, world: 5, play: 6, "##ing": 7, "知": 8, "识": 9 },
		},
		normalizer: { type: "BertNormalizer", lowercase: true, handle_chinese_chars: true },
		pre_tokenizer: { type: "BertPreTokenizer" },
		post_processor: {
			type: "TemplateProcessing",
			single: [{ SpecialToken: { id: "[CLS]", type_id: 0 } }, { Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "[SEP]", type_id: 0 } }],
			special_tokens: { "[CLS]": { id: "[CLS]", ids: [2] }, "[SEP]": { id: "[SEP]", ids: [3] } },
		},
	});
	const wpEnc = wpTok.encode("Hello playing 知识");
	const wpOk = JSON.stringify(wpEnc.input_ids) === JSON.stringify([2, 4, 6, 7, 8, 9, 3]);

	const bpeTok = Tokenizer.fromJson({
		model: {
			type: "BPE",
			unk_token: "<unk>",
			vocab: { "<unk>": 0, h: 1, e: 2, l: 3, o: 4, he: 5, ll: 6, hell: 7, hello: 8, "Ġ": 9 },
			merges: ["h e", "l l", "he ll", "hell o"],
		},
		pre_tokenizer: { type: "WhitespaceSplit" },
	});
	const bpeEnc = bpeTok.encode("hello");
	const bpeOk = JSON.stringify(bpeEnc.input_ids) === JSON.stringify([8]);

	const uniTok = Tokenizer.fromJson({
		model: {
			type: "Unigram",
			unk_id: 0,
			vocab: [["<unk>", 0], ["\u2581hello", -1.0], ["\u2581", -2.0], ["h", -5.0], ["e", -5.0], ["l", -5.0], ["o", -5.0]],
		},
		pre_tokenizer: { type: "Metaspace", replacement: "\u2581", add_prefix_space: true },
	});
	const uniEnc = uniTok.encode("hello");
	const uniOk = JSON.stringify(uniEnc.input_ids) === JSON.stringify([1]);
	recordCheck(
		"Gate4",
		"Tokenizer (local_tokenizer.js) WP/BPE/Unigram",
		wpOk && bpeOk && uniOk ? "PASS" : "FAIL",
		`WP=${wpOk}, BPE=${bpeOk}, Unigram=${uniOk}`,
		"all true"
	);

	const daemonResult = await new Promise((resolve) => {
		const runnerPath = path.join(repoRoot, "local_runner.js");
		const tStart = performance.now();
		const child = spawn(process.execPath, [runnerPath, "--daemon", "--idle-ms", "500"], {
			stdio: ["pipe", "pipe", "pipe"],
		});
		const lines = [];
		let buf = "";
		child.stdout.on("data", (chunk) => {
			buf += chunk.toString("utf8");
			let nl;
			while ((nl = buf.indexOf("\n")) !== -1) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				if (line) lines.push(JSON.parse(line));
			}
		});
		child.stdin.write(JSON.stringify({ id: 1, type: "ping" }) + "\n");
		setTimeout(() => {
			if (!child.killed) child.stdin.write(JSON.stringify({ id: 2, type: "ping" }) + "\n");
		}, 120);
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			resolve({ ok: false, lines, exitCode: -1, elapsedMs: performance.now() - tStart });
		}, 4000);
		child.on("exit", (code) => {
			clearTimeout(timer);
			resolve({ ok: true, lines, exitCode: code, elapsedMs: performance.now() - tStart });
		});
	});
	const pongs = daemonResult.lines.filter((m) => m.type === "pong");
	const samePid = pongs.length === 2 && pongs[0].pid === pongs[1].pid;
	const exitedByIdle = daemonResult.ok && daemonResult.exitCode === 0 && daemonResult.elapsedMs >= 450 && daemonResult.elapsedMs < 3500;
	recordCheck(
		"Gate4",
		"local_runner.js daemon PID reuse & idle exit",
		samePid && exitedByIdle ? "PASS" : "FAIL",
		`pongs=${pongs.length}, samePid=${samePid}, exit=${daemonResult.exitCode}, elapsed=${daemonResult.elapsedMs.toFixed(0)}ms`,
		"2 pongs same PID, exit 0 on idle"
	);
}

async function runGate5(h, ds5000, cacheAdapter5000) {
	console.log("\n=== Gate 5: Performance ===");

	const profileKey = h.buildEmbeddingProfileKey({ ...h.DEFAULT_SETTINGS });
	let snippetReads = 0;
	const files = ds5000.points.map((pt, idx) => ({
		path: pt.path,
		basename: pt.title,
		extension: "md",
		parent: { path: pt.folder },
		stat: { mtime: idx === 2500 ? pt.ctime + 5000 : pt.ctime, ctime: pt.ctime, size: 120 },
	}));
	const mockApp = {
		vault: {
			adapter: cacheAdapter5000,
			getMarkdownFiles() { return files; },
			async read() { snippetReads += 1; return "Updated synthetic markdown content for benchmark."; },
		},
		metadataCache: {
			getFileCache() { return { tags: [], frontmatter: {} }; },
		},
	};
	const cm = new h.EmbeddingCacheManager(mockApp, { manifest: { dir: "plugin" } }, "int8");
	await cm.load();
	const indexer = new h.VaultIndexer(mockApp, { ...h.DEFAULT_SETTINGS });

	const tScan0 = performance.now();
	const metas = indexer.scanMetadata();
	const toCompute = [];
	for (const m of metas) {
		if (!cm.hasValid(m.path, m.mtime, profileKey)) {
			toCompute.push(m);
		}
	}
	const scanAndCheckMs = performance.now() - tScan0;
	await indexer.readSnippetsForNotes(toCompute);

	const tJoin0 = performance.now();
	const joined = await cm.loadVectorsForCompute();
	const joinMs = performance.now() - tJoin0;
	recordCheck(
		"Gate5",
		"Cache-first 1-modified-out-of-5,000",
		snippetReads === 1 ? "PASS" : "FAIL",
		`reads=${snippetReads}, scanAndCheck=${scanAndCheckMs.toFixed(2)}ms, join=${joinMs.toFixed(2)}ms, loaded=${joined.length}`,
		"reads === 1"
	);

	const grid = h.computeDensityGrid(ds5000.points.slice(0, 1000), 160, 160, [-0.15, 1.15]);
	const theme = h.THEMES.shanshui;
	const rtTheme = {
		bg_color: theme.bgColor,
		hillshade_strength: theme.hillshadeStrength,
		is_dark: theme.isDark,
		colorscale: theme.colorscale,
	};
	const target = new Uint8ClampedArray(280 * 280 * 4);
	h.renderHillshadePixels(grid, rtTheme, target, 280);
	const tLut0 = performance.now();
	for (let r = 0; r < 5; r++) h.renderHillshadePixels(grid, rtTheme, target, 280);
	const lutMs = (performance.now() - tLut0) / 5;

	naiveRenderHillshade(grid, rtTheme, 280, h.sampleColorscale);
	const tNaive0 = performance.now();
	for (let r = 0; r < 5; r++) naiveRenderHillshade(grid, rtTheme, 280, h.sampleColorscale);
	const naiveMs = (performance.now() - tNaive0) / 5;
	const speedup = naiveMs / Math.max(0.001, lutMs);
	recordCheck(
		"Gate5",
		"Hillshade 256-LUT (280x280) vs naive parseCssColor",
		lutMs < naiveMs ? "PASS" : "FAIL",
		`lut=${lutMs.toFixed(2)}ms, naive=${naiveMs.toFixed(2)}ms, speedup=${speedup.toFixed(2)}x`,
		"LUT faster than naive"
	);

	const sorted = [...ds5000.points.slice(0, 2000)].sort((a, b) => (a.ctime || 0) - (b.ctime || 0));
	const incKde = new h.IncrementalKdeGrid([-0.15, 1.15], 80, 80);
	const frames = 20;
	const tKde0 = performance.now();
	for (let f = 1; f <= frames; f++) {
		const count = Math.round((sorted.length * f) / frames);
		incKde.update(sorted, count);
	}
	const avgFrameMs = (performance.now() - tKde0) / frames;
	recordCheck(
		"Gate5",
		"Incremental 80x80 timeline KDE avg frame",
		avgFrameMs < 1.5 ? "PASS" : "FAIL",
		`${avgFrameMs.toFixed(3)} ms/frame`,
		"< 1.5 ms/frame"
	);
}

function findEdgeExecutable() {
	const candidates = [
		"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	];
	for (const c of candidates) {
		if (fs.existsSync(c)) return c;
	}
	return null;
}

class CdpClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
		this.listeners = new Map();
	}

	async connect() {
		await new Promise((resolve, reject) => {
			this.ws.addEventListener("open", resolve, { once: true });
			this.ws.addEventListener("error", reject, { once: true });
		});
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
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.ws.send(JSON.stringify({ id, method, params }));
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
		try {
			this.ws.close();
		} catch {
		}
	}
}

async function runGate6(h, rendererAssets) {
	console.log("\n=== Gate 6: Headless Edge Visual & Offline Smoke ===");
	const edgePath = findEdgeExecutable();
	if (!edgePath) {
		recordCheck("Gate6", "Headless Edge 2D/3D multi-theme & Shadow DOM", "SKIP", "msedge.exe not found", "Edge installed");
		return;
	}

	const ds300 = generateSyntheticDataset(300, 32, 6, 4, 2026);
	const html = h.HtmlMapGenerator.generate({
		vaultName: "SmokeVault",
		initialStyle: "shanshui",
		mapData: ds300.mapData,
		showTimeSlider: true,
		locale: "zh",
	});
	const bootstrapJson = JSON.stringify(
		h.HtmlMapGenerator.buildBootstrapData({
			vaultName: "ShadowVault",
			initialStyle: "shanshui",
			mapData: ds300.mapData,
			showTimeSlider: true,
			locale: "zh",
		})
	);
	const shadowHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>html,body,#host{margin:0;width:100vw;height:100vh;overflow:hidden;}</style></head><body><div id="host"></div><script>${rendererAssets.js.replace(/<\/(script)/gi, "<\\/$1")}</script><script>window.__kmShadowHandle = window.__KM_MOUNT_IN_SHADOW__(document.getElementById("host"), ${bootstrapJson}, {}, ${JSON.stringify(rendererAssets.css)});</script></body></html>`;

	const server = http.createServer((req, res) => {
		if (req.url === "/shadow") {
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
			res.end(shadowHtml);
			return;
		}
		res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
		res.end(html);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = server.address().port;
	const baseUrl = `http://127.0.0.1:${port}`;
	const userDataDir = path.join(tmpRoot, "edge-profile");
	fs.mkdirSync(userDataDir, { recursive: true });

	const edgeProc = spawn(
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

	let cdp = null;
	try {
		const wsEndpoint = await new Promise((resolve, reject) => {
			let stderr = "";
			const timeout = setTimeout(() => reject(new Error(`Timed out waiting for Edge DevTools URL: ${stderr.slice(0, 300)}`)), 12000);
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

		const consoleErrors = [];
		const pageErrors = [];
		const externalRequests = [];

		cdp.on("Runtime.consoleAPICalled", (p) => {
			if (p.type === "error") {
				const msg = (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
				consoleErrors.push(msg);
			}
		});
		cdp.on("Runtime.exceptionThrown", (p) => {
			pageErrors.push(p.exceptionDetails?.text || "unknown exception");
		});
		cdp.on("Network.requestWillBeSent", (p) => {
			const url = p.request?.url || "";
			if ((url.startsWith("http://") || url.startsWith("https://")) && !url.startsWith(baseUrl)) {
				externalRequests.push(url);
			}
		});

		await cdp.send("Page.enable");
		await cdp.send("Runtime.enable");
		await cdp.send("Network.enable");
		await cdp.send("Emulation.setDeviceMetricsOverride", {
			width: 1280,
			height: 800,
			deviceScaleFactor: 1,
			mobile: false,
		});

		await cdp.send("Page.navigate", { url: `${baseUrl}/` });
		await new Promise((r) => setTimeout(r, 800));

		const themes = ["shanshui", "swiss", "blueprint"];
		const matrix = [];

		for (const th of themes) {
			const r2d = await cdp.evaluate(`
				(() => {
					const opt = document.querySelector('.style-dropdown-option[data-style-key="${th}"]');
					if (opt) opt.click();
					const b2 = document.getElementById("mode-2d-btn");
					if (b2) b2.click();
					return new Promise((resolve) => setTimeout(() => {
						const c2 = document.querySelector("#map-plot canvas");
						resolve({
							theme: document.body.getAttribute("data-theme"),
							has2dCanvas: !!c2 && c2.width > 0 && c2.height > 0,
						});
					}, 220));
				})()
			`);
			const r3d = await cdp.evaluate(`
				(() => {
					const b3 = document.getElementById("mode-25d-btn");
					if (b3) b3.click();
					return new Promise((resolve) => setTimeout(() => {
						const c3 = document.querySelector("#map-plot-3d canvas");
						let isWebgl2 = false;
						if (c3) {
							try {
								const gl2 = c3.getContext("webgl2");
								isWebgl2 = !!gl2 && typeof WebGL2RenderingContext !== "undefined" && gl2 instanceof WebGL2RenderingContext;
							} catch {}
						}
						resolve({
							has3dCanvas: !!c3 && c3.width > 0 && c3.height > 0,
							isWebgl2,
							km3dActive: !!window.__km3d,
						});
					}, 450));
				})()
			`);
			matrix.push(`${th}(2d=${r2d.theme === th && r2d.has2dCanvas},3d=${r3d.has3dCanvas},webgl2=${r3d.isWebgl2})`);
			if (r2d.theme !== th || !r2d.has2dCanvas || !r3d.has3dCanvas || !r3d.isWebgl2) {
				pageErrors.push(`Matrix failed for ${th}: ${JSON.stringify({ r2d, r3d })}`);
			}
		}

		await cdp.send("Page.navigate", { url: `${baseUrl}/shadow` });
		await new Promise((r) => setTimeout(r, 600));
		const shadowCheck = await cdp.evaluate(`
			(() => {
				const host = document.getElementById("host");
				const sr = host && host.shadowRoot;
				if (!sr) return { ok: false, reason: "missing shadowRoot" };
				const c2 = sr.querySelector("#map-plot canvas");
				const iframes = sr.querySelectorAll("iframe").length + document.querySelectorAll("iframe").length;
				return {
					ok: !!c2 && c2.width > 0 && c2.height > 0 && iframes === 0,
					hasCanvas: !!c2,
					canvasW: c2 ? c2.width : 0,
					iframes,
				};
			})()
		`);

		const smokeOk =
			consoleErrors.length === 0 &&
			pageErrors.length === 0 &&
			externalRequests.length === 0 &&
			shadowCheck.ok;
		recordCheck(
			"Gate6",
			"Headless Edge 2D/3D (shanshui/swiss/blueprint) + offline",
			consoleErrors.length === 0 && pageErrors.length === 0 && externalRequests.length === 0 ? "PASS" : "FAIL",
			`consoleErr=${consoleErrors.length}, pageErr=${pageErrors.length}, extReq=${externalRequests.length}`,
			"0 errors, 0 external reqs, WebGL2 active",
			matrix.join(", ")
		);
		recordCheck(
			"Gate6",
			"Shadow DOM mount test (zero iframe)",
			shadowCheck.ok ? "PASS" : "FAIL",
			`ok=${shadowCheck.ok}, canvasW=${shadowCheck.canvasW}, iframes=${shadowCheck.iframes}`,
			"canvas rendered, 0 iframes"
		);
		if (!smokeOk) {
			if (consoleErrors.length) console.log("  Console errors:", consoleErrors);
			if (pageErrors.length) console.log("  Page errors:", pageErrors);
			if (externalRequests.length) console.log("  External requests:", externalRequests);
		}
	} catch (err) {
		recordCheck("Gate6", "Headless Edge visual smoke", "FAIL", String(err.message || err), "0 errors");
	} finally {
		if (cdp) {
			try {
				await cdp.send("Browser.close");
			} catch {
			}
			cdp.close();
		}
		if (edgeProc.exitCode === null && !edgeProc.killed) {
			const exited = new Promise((resolve) => {
				const t = setTimeout(() => {
					try {
						edgeProc.kill("SIGKILL");
					} catch {
					}
					resolve();
				}, 3000);
				edgeProc.once("exit", () => {
					clearTimeout(t);
					resolve();
				});
			});
			try {
				edgeProc.kill();
			} catch {
			}
			await exited;
		}
		server.close();
	}
}

function cleanupTmpDir() {
	try {
		fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
	} catch {
	}
}

async function main() {
	try {
		const rendererAssets = await buildRendererAssets();
		const harness = await buildHarnessModule(rendererAssets);

		await runGate1(rendererAssets);
		runGate2(rendererAssets);
		const { ds5000, cacheAdapter5000 } = await runGate3(harness);
		await runGate4(harness, ds5000, cacheAdapter5000);
		await runGate5(harness, ds5000, cacheAdapter5000);
		await runGate6(harness, rendererAssets);

		const passCount = checks.filter((c) => c.status === "PASS").length;
		const failCount = checks.filter((c) => c.status === "FAIL").length;
		const skipCount = checks.filter((c) => c.status === "SKIP").length;

		console.log("\n=== Summary ===");
		console.log(`Total checks: ${checks.length} | PASS: ${passCount} | FAIL: ${failCount} | SKIP: ${skipCount}`);
		console.log(JSON.stringify({ summary: { total: checks.length, pass: passCount, fail: failCount, skip: skipCount }, checks }, null, 2));

		if (failCount > 0) {
			process.exitCode = 1;
		}
	} finally {
		cleanupTmpDir();
	}
}

main().catch((err) => {
	console.error(err);
	cleanupTmpDir();
	process.exit(1);
});
