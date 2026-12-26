import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const require = createRequire(import.meta.url);
const repoRoot = process.cwd();
const runnerPath = path.join(repoRoot, "local_runner.js");
const runner = require(runnerPath);

function withTempDir(fn) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "km-local-runner-test-"));
	try {
		return fn(dir);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

function writeJson(filePath, obj) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, JSON.stringify(obj), "utf8");
}

function assertCloseArray(actual, expected, eps = 1e-5) {
	assert.equal(actual.length, expected.length);
	for (let i = 0; i < expected.length; i++) {
		assert.ok(
			Math.abs(actual[i] - expected[i]) <= eps,
			`index ${i}: expected ${expected[i]}, got ${actual[i]}`
		);
	}
}

test("DEFAULT_MAX_SEQ_LEN is 512", () => {
	assert.equal(runner.DEFAULT_MAX_SEQ_LEN, 512);
});

test("detectPoolingMode handles cls, mean, max, mean_sqrt_len, and fallbacks", () => {
	assert.equal(runner.detectPoolingMode(null), "mean");
	assert.equal(runner.detectPoolingMode({}), "mean");
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_cls_token: true, pooling_mode_mean_tokens: false }),
		"cls"
	);
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_cls_token: true, pooling_mode_mean_tokens: true }),
		"mean"
	);
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_max_tokens: true, pooling_mode_mean_tokens: false }),
		"max"
	);
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_max_tokens: true, pooling_mode_mean_tokens: true }),
		"mean"
	);
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_mean_sqrt_len_tokens: true, pooling_mode_mean_tokens: false }),
		"mean_sqrt_len"
	);
	assert.equal(
		runner.detectPoolingMode({ pooling_mode_mean_tokens: true }),
		"mean"
	);
});

test("readModelConfig reads config.json and 1_Pooling/config.json with safe fallbacks", () => {
	withTempDir((dir) => {
		const clsDir = path.join(dir, "cls-model");
		writeJson(path.join(clsDir, "config.json"), { max_position_embeddings: 1024 });
		writeJson(path.join(clsDir, "1_Pooling", "config.json"), {
			pooling_mode_cls_token: true,
			pooling_mode_mean_tokens: false,
		});
		assert.deepEqual(runner.readModelConfig(clsDir), {
			maxPositionEmbeddings: 1024,
			poolingMode: "cls",
		});

		const maxDir = path.join(dir, "max-model");
		writeJson(path.join(maxDir, "config.json"), { max_position_embeddings: 256 });
		writeJson(path.join(maxDir, "1_Pooling", "config.json"), {
			pooling_mode_max_tokens: true,
		});
		assert.deepEqual(runner.readModelConfig(maxDir), {
			maxPositionEmbeddings: 256,
			poolingMode: "max",
		});

		const sqrtDir = path.join(dir, "sqrt-model");
		writeJson(path.join(sqrtDir, "config.json"), { max_position_embeddings: 512 });
		writeJson(path.join(sqrtDir, "1_Pooling", "config.json"), {
			pooling_mode_mean_sqrt_len_tokens: true,
		});
		assert.deepEqual(runner.readModelConfig(sqrtDir), {
			maxPositionEmbeddings: 512,
			poolingMode: "mean_sqrt_len",
		});

		const meanDir = path.join(dir, "mean-model");
		writeJson(path.join(meanDir, "config.json"), { max_position_embeddings: 0 });
		writeJson(path.join(meanDir, "1_Pooling", "config.json"), {
			pooling_mode_mean_tokens: true,
		});
		assert.deepEqual(runner.readModelConfig(meanDir), {
			maxPositionEmbeddings: null,
			poolingMode: "mean",
		});

		const emptyDir = path.join(dir, "empty-model");
		fs.mkdirSync(emptyDir, { recursive: true });
		assert.deepEqual(runner.readModelConfig(emptyDir), {
			maxPositionEmbeddings: null,
			poolingMode: "mean",
		});

		const corruptDir = path.join(dir, "corrupt-model");
		fs.mkdirSync(path.join(corruptDir, "1_Pooling"), { recursive: true });
		fs.writeFileSync(path.join(corruptDir, "config.json"), "{bad", "utf8");
		fs.writeFileSync(path.join(corruptDir, "1_Pooling", "config.json"), "{bad", "utf8");
		assert.deepEqual(runner.readModelConfig(corruptDir), {
			maxPositionEmbeddings: null,
			poolingMode: "mean",
		});
	});
});

test("resolveMaxSeqLen clamps against max_position_embeddings and defaults to 512", () => {
	assert.equal(runner.resolveMaxSeqLen(undefined, null), 512);
	assert.equal(runner.resolveMaxSeqLen(undefined, 256), 256);
	assert.equal(runner.resolveMaxSeqLen(undefined, 1024), 512);
	assert.equal(runner.resolveMaxSeqLen(128, 512), 128);
	assert.equal(runner.resolveMaxSeqLen(1024, 512), 512);
	assert.equal(runner.resolveMaxSeqLen(768.9, 1024), 768);
	assert.equal(runner.resolveMaxSeqLen(768.9, null), 768);
	assert.equal(runner.resolveMaxSeqLen(-10, 512), 512);
	assert.equal(runner.resolveMaxSeqLen(0, 512), 512);
	assert.equal(runner.resolveMaxSeqLen(0.5, 512), 512);
	assert.equal(runner.resolveMaxSeqLen(Number.NaN, 512), 512);
	assert.equal(runner.resolveMaxSeqLen(Number.POSITIVE_INFINITY, 1024), 512);
	assert.equal(runner.resolveMaxSeqLen(128, -5), 128);
	assert.equal(runner.resolveMaxSeqLen(128, 256.5), 128);
});

test("poolHiddenStates supports cls, mean, max, mean_sqrt_len with mask padding and zero mask", () => {
	const hiddenDim = 3;
	const seqLen = 4;
	const rawData = new Float32Array([
		1, -2, 3,
		5, -1, 1,
		99, 99, 99,
		-50, 50, 50,
		-4, -6, -8,
		-2, -9, -1,
		100, 100, 100,
		100, 100, 100,
	]);
	const rawMask = new Int32Array([
		1, 1, 0, 0,
		1, 1, 0, 0,
	]);

	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 0, seqLen, hiddenDim, "cls"),
		[1, -2, 3]
	);
	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 1, seqLen, hiddenDim, "cls"),
		[-4, -6, -8]
	);

	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 0, seqLen, hiddenDim, "mean"),
		[3, -1.5, 2]
	);
	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 1, seqLen, hiddenDim, "mean"),
		[-3, -7.5, -4.5]
	);

	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 0, seqLen, hiddenDim, "max"),
		[5, -1, 3]
	);
	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 1, seqLen, hiddenDim, "max"),
		[-2, -6, -1]
	);

	const sqrt2 = Math.sqrt(2);
	assertCloseArray(
		runner.poolHiddenStates(rawData, rawMask, 0, seqLen, hiddenDim, "mean_sqrt_len"),
		[6 / sqrt2, -3 / sqrt2, 4 / sqrt2]
	);

	const zeroMask = new Int32Array([0, 0, 0, 0]);
	assertCloseArray(
		runner.poolHiddenStates(rawData, zeroMask, 0, seqLen, hiddenDim, "mean"),
		[0, 0, 0]
	);
	assertCloseArray(
		runner.poolHiddenStates(rawData, zeroMask, 0, seqLen, hiddenDim, "max"),
		[0, 0, 0]
	);
	assertCloseArray(
		runner.poolHiddenStates(rawData, zeroMask, 0, seqLen, hiddenDim, "mean_sqrt_len"),
		[0, 0, 0]
	);

	const masked3Data = new Float32Array([
		1, 2, 3,
		3, 4, 5,
		5, 6, 7,
		99, 99, 99,
	]);
	const mask3 = new Int32Array([1, 1, 1, 0]);
	const sqrt3 = Math.sqrt(3);
	assertCloseArray(
		runner.poolHiddenStates(masked3Data, mask3, 0, seqLen, hiddenDim, "mean_sqrt_len"),
		[9 / sqrt3, 12 / sqrt3, 15 / sqrt3]
	);
});

test("formatEmbedText omits leading newline when title is empty", () => {
	assert.equal(runner.formatEmbedText({ title: "", text: "search query" }), "search query");
	assert.equal(runner.formatEmbedText({ text: "search query" }), "search query");
	assert.equal(runner.formatEmbedText({ title: "Note Title", text: "Note Body" }), "Note Title\nNote Body");
	assert.equal(runner.formatEmbedText({ title: "Only Title", text: "" }), "Only Title\n");
	assert.equal(runner.formatEmbedText({ title: "", text: "" }), "");
	assert.equal(runner.formatEmbedText({}), "");
});

test("daemon stdio handles ping, missing model error, and shutdown cleanly", async () => {
	const missingDir = path.join(os.tmpdir(), `km-nonexistent-model-${Date.now()}`);
	const result = await new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [runnerPath, "--daemon", "--idle-ms", "10000"], {
			stdio: ["pipe", "pipe", "pipe"],
		});
		const messages = [];
		let buffer = "";
		let stderr = "";
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`Daemon test timed out. stderr=${stderr}`));
		}, 5000);

		const waitForMessage = (predicate) =>
			new Promise((res) => {
				const existing = messages.find(predicate);
				if (existing) {
					res(existing);
					return;
				}
				const interval = setInterval(() => {
					const found = messages.find(predicate);
					if (found) {
						clearInterval(interval);
						res(found);
					}
				}, 10);
			});

		child.stdout.on("data", (chunk) => {
			buffer += chunk.toString("utf8");
			let nl;
			while ((nl = buffer.indexOf("\n")) !== -1) {
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (line) {
					messages.push(JSON.parse(line));
				}
			}
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk.toString("utf8");
		});
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on("exit", (code) => {
			clearTimeout(timer);
			resolve({ code, messages, stderr });
		});

		(async () => {
			child.stdin.write(JSON.stringify({ id: 1, type: "ping" }) + "\n");
			await waitForMessage((m) => m.id === 1 && m.type === "pong");
			child.stdin.write(
				JSON.stringify({
					id: 2,
					type: "embed",
					modelDir: missingDir,
					notes: [{ path: "a.md", title: "", text: "hello" }],
				}) + "\n"
			);
			await waitForMessage((m) => m.id === 2 && m.type === "error");
			child.stdin.write(JSON.stringify({ id: 3, type: "ping" }) + "\n");
			await waitForMessage((m) => m.id === 3 && m.type === "pong");
			child.stdin.write(JSON.stringify({ id: 4, type: "shutdown" }) + "\n");
		})().catch((err) => {
			clearTimeout(timer);
			child.kill("SIGKILL");
			reject(err);
		});
	});

	assert.equal(result.code, 0);
	const pong1 = result.messages.find((m) => m.id === 1);
	const err2 = result.messages.find((m) => m.id === 2);
	const pong3 = result.messages.find((m) => m.id === 3);
	const bye4 = result.messages.find((m) => m.id === 4);
	assert.equal(pong1.type, "pong");
	assert.equal(err2.type, "error");
	assert.match(err2.message, /Model directory not found/);
	assert.equal(pong3.type, "pong");
	assert.equal(pong3.pid, pong1.pid);
	assert.equal(bye4.type, "bye");
});

test("embedding.ts exports DEFAULT_LOCAL_MAX_SEQ_LEN aligned with local_runner.js", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "km-emb-const-test-"));
	try {
		const mockPath = path.join(dir, "obsidian-mock.mjs");
		fs.writeFileSync(
			mockPath,
			`export function requestUrl() { return Promise.reject(new Error("unused")); }
export function getLanguage() { return "zh"; }
export const Platform = { isDesktop: true, isDesktopApp: true, isMobile: false };
`,
			"utf8"
		);
		const outPath = path.join(dir, "embedding.mjs");
		await esbuild.build({
			entryPoints: [path.join(repoRoot, "src/services/embedding.ts")],
			bundle: true,
			format: "esm",
			platform: "node",
			target: "es2020",
			outfile: outPath,
			plugins: [
				{
					name: "mock-obsidian",
					setup(build) {
						build.onResolve({ filter: /^obsidian$/ }, () => ({ path: mockPath }));
					},
				},
			],
			external: ["node:*", "fs", "path", "os", "child_process", "url", "crypto", "http", "https"],
			logLevel: "silent",
		});
		const embMod = await import(pathToFileURL(outPath).href);
		assert.equal(embMod.DEFAULT_LOCAL_MAX_SEQ_LEN, runner.DEFAULT_MAX_SEQ_LEN);
		assert.equal(embMod.DEFAULT_LOCAL_MAX_SEQ_LEN, 512);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
