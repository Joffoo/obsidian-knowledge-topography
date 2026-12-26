const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { pathToFileURL } = require("url");
const { Tokenizer } = require("./local_tokenizer.js");

if (process.platform === "win32") {
	if (process.stdout._handle && process.stdout._handle.setBlocking) {
		process.stdout._handle.setBlocking(true);
	}
}

const DEFAULT_IDLE_MS = 60000;
const DEFAULT_BATCH_SIZE = 8;
const DEFAULT_MAX_SEQ_LEN = 512;

let cachedOrt = null;
let cachedRuntimeDir = "";
let cachedModelDir = "";
let cachedTokenizer = null;
let cachedSession = null;
let cachedPoolingMode = "mean";
let cachedMaxPositionEmbeddings = null;

function emit(obj, reqId) {
	const payload = reqId !== undefined ? Object.assign({ id: reqId }, obj) : obj;
	process.stdout.write(JSON.stringify(payload) + "\n");
}

function emitError(err, reqId, useStderr) {
	const message = err && err.message ? err.message : String(err);
	const payload = reqId !== undefined ? { id: reqId, type: "error", message } : { type: "error", message };
	if (useStderr) {
		process.stderr.write(JSON.stringify(payload) + "\n");
	} else {
		process.stdout.write(JSON.stringify(payload) + "\n");
	}
}

function resolveRuntimeDir(request) {
	if (request.runtimeDir) {
		return request.runtimeDir;
	}
	const pluginDir = request.pluginDir || __dirname;
	return path.join(pluginDir, "ort-runtime");
}

function ensureOrt(runtimeDir) {
	if (cachedOrt && cachedRuntimeDir === runtimeDir) {
		return cachedOrt;
	}
	const ortNodePath = path.join(runtimeDir, "ort.node.min.js");
	if (!fs.existsSync(ortNodePath)) {
		throw new Error(`ort.node.min.js not found in ${runtimeDir}`);
	}
	const ort = require(ortNodePath);
	const cpuCount = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
	ort.env.wasm.wasmPaths = pathToFileURL(runtimeDir).href.replace(/\/?$/, "/");
	ort.env.wasm.numThreads = Math.min(4, Math.max(1, cpuCount));
	ort.env.wasm.proxy = false;
	globalThis[Symbol.for("onnxruntime")] = ort;
	cachedOrt = ort;
	cachedRuntimeDir = runtimeDir;
	return ort;
}

function findOnnxModelFile(modelDir) {
	const candidates = [
		path.join(modelDir, "onnx", "model_quantized.onnx"),
		path.join(modelDir, "model_quantized.onnx"),
		path.join(modelDir, "onnx", "model_int8.onnx"),
		path.join(modelDir, "model_int8.onnx"),
		path.join(modelDir, "onnx", "model.onnx"),
		path.join(modelDir, "model.onnx"),
	];
	for (let i = 0; i < candidates.length; i++) {
		if (fs.existsSync(candidates[i])) {
			return candidates[i];
		}
	}
	return "";
}

function readJsonIfExists(filePath) {
	if (!fs.existsSync(filePath)) {
		return null;
	}
	try {
		return JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch {
		return null;
	}
}

function detectPoolingMode(poolingConfig) {
	if (!poolingConfig || typeof poolingConfig !== "object") {
		return "mean";
	}
	if (poolingConfig.pooling_mode_cls_token === true && !poolingConfig.pooling_mode_mean_tokens) {
		return "cls";
	}
	if (poolingConfig.pooling_mode_max_tokens === true && !poolingConfig.pooling_mode_mean_tokens) {
		return "max";
	}
	if (poolingConfig.pooling_mode_mean_sqrt_len_tokens === true) {
		return "mean_sqrt_len";
	}
	return "mean";
}

function readModelConfig(modelDir) {
	const configJson = readJsonIfExists(path.join(modelDir, "config.json"));
	const rawMaxPos = configJson && typeof configJson === "object" ? configJson.max_position_embeddings : null;
	const maxPositionEmbeddings = Number.isInteger(rawMaxPos) && rawMaxPos > 0 ? rawMaxPos : null;
	const poolingConfig = readJsonIfExists(path.join(modelDir, "1_Pooling", "config.json"));
	const poolingMode = detectPoolingMode(poolingConfig);
	return { maxPositionEmbeddings, poolingMode };
}

function resolveMaxSeqLen(requestMaxLength, modelMaxPos) {
	const floored = typeof requestMaxLength === "number" && Number.isFinite(requestMaxLength) && requestMaxLength > 0
		? Math.floor(requestMaxLength)
		: 0;
	const requested = floored > 0 ? floored : DEFAULT_MAX_SEQ_LEN;
	if (Number.isInteger(modelMaxPos) && modelMaxPos > 0) {
		return Math.min(requested, modelMaxPos);
	}
	return requested;
}

function formatEmbedText(item) {
	const title = item && item.title ? item.title : "";
	const text = item && item.text ? item.text : "";
	return title ? `${title}\n${text}` : text;
}

function poolHiddenStates(rawData, rawMask, batchIndex, seqLen, hiddenDim, poolingMode, out) {
	const pooled = out && out.length === hiddenDim ? out : new Float32Array(hiddenDim);
	const bOffset = batchIndex * seqLen;

	if (poolingMode === "cls") {
		const clsOffset = bOffset * hiddenDim;
		for (let d = 0; d < hiddenDim; d++) {
			pooled[d] = rawData[clsOffset + d];
		}
		return pooled;
	}

	if (poolingMode === "max") {
		let hasActive = false;
		for (let s = 0; s < seqLen; s++) {
			if (rawMask[bOffset + s] === 0) continue;
			const tokenOffset = (bOffset + s) * hiddenDim;
			if (!hasActive) {
				for (let d = 0; d < hiddenDim; d++) {
					pooled[d] = rawData[tokenOffset + d];
				}
				hasActive = true;
			} else {
				for (let d = 0; d < hiddenDim; d++) {
					const v = rawData[tokenOffset + d];
					if (v > pooled[d]) {
						pooled[d] = v;
					}
				}
			}
		}
		if (!hasActive) {
			pooled.fill(0);
		}
		return pooled;
	}

	pooled.fill(0);
	let maskSum = 0;
	for (let s = 0; s < seqLen; s++) {
		if (rawMask[bOffset + s] === 0) continue;
		maskSum += 1;
		const tokenOffset = (bOffset + s) * hiddenDim;
		for (let d = 0; d < hiddenDim; d++) {
			pooled[d] += rawData[tokenOffset + d];
		}
	}
	if (maskSum > 0) {
		const inv = poolingMode === "mean_sqrt_len" ? 1 / Math.sqrt(maskSum) : 1 / maskSum;
		for (let d = 0; d < hiddenDim; d++) {
			pooled[d] *= inv;
		}
	}
	return pooled;
}

async function ensureModelLoaded(modelDir, runtimeDir, reqId) {
	if (!modelDir || !fs.existsSync(modelDir)) {
		throw new Error(`Model directory not found: ${modelDir}`);
	}

	const ort = ensureOrt(runtimeDir);

	if (cachedModelDir === modelDir && cachedTokenizer && cachedSession) {
		return {
			ort,
			tokenizer: cachedTokenizer,
			session: cachedSession,
			poolingMode: cachedPoolingMode,
			maxPositionEmbeddings: cachedMaxPositionEmbeddings,
		};
	}

	const tokenizerPath = path.join(modelDir, "tokenizer.json");
	if (!fs.existsSync(tokenizerPath)) {
		throw new Error(`tokenizer.json not found in ${modelDir}`);
	}

	const { poolingMode, maxPositionEmbeddings } = readModelConfig(modelDir);

	emit({ type: "status", message: "正在加载分词器..." }, reqId);
	const tokenizerRaw = fs.readFileSync(tokenizerPath, "utf8");
	const tokenizer = Tokenizer.fromJson(tokenizerRaw);

	const selectedOnnx = findOnnxModelFile(modelDir);
	if (!selectedOnnx) {
		throw new Error(`在目录 ${modelDir} 中未找到可用的 ONNX 模型文件 (model_quantized.onnx 或 model.onnx)`);
	}

	emit({ type: "status", message: `正在加载 ONNX 权重 (${path.basename(selectedOnnx)})...` }, reqId);
	const modelBuffer = fs.readFileSync(selectedOnnx);
	const session = await ort.InferenceSession.create(modelBuffer);

	if (cachedSession && typeof cachedSession.release === "function") {
		try {
			await cachedSession.release();
		} catch {
		}
	}

	cachedModelDir = modelDir;
	cachedTokenizer = tokenizer;
	cachedSession = session;
	cachedPoolingMode = poolingMode;
	cachedMaxPositionEmbeddings = maxPositionEmbeddings;
	return { ort, tokenizer, session, poolingMode, maxPositionEmbeddings };
}

function normalizeVector(pooled, hiddenDim) {
	let normSq = 0;
	for (let d = 0; d < hiddenDim; d++) {
		const v = pooled[d];
		normSq += v * v;
	}
	const norm = Math.sqrt(normSq) || 1;
	const vector = new Array(hiddenDim);
	for (let d = 0; d < hiddenDim; d++) {
		vector[d] = Number((pooled[d] / norm).toFixed(6));
	}
	return vector;
}

async function runEmbedRequest(request, reqId) {
	const notes = Array.isArray(request.notes) ? request.notes : [];
	const total = notes.length;
	if (total === 0) {
		emit({ type: "done", count: 0 }, reqId);
		return;
	}

	const modelDir = request.modelDir;
	const runtimeDir = resolveRuntimeDir(request);
	const { ort, tokenizer, session, poolingMode, maxPositionEmbeddings } = await ensureModelLoaded(modelDir, runtimeDir, reqId);

	const batchSize = typeof request.batchSize === "number" && request.batchSize > 0
		? Math.floor(request.batchSize)
		: DEFAULT_BATCH_SIZE;
	const maxSeqLen = resolveMaxSeqLen(request.maxLength, maxPositionEmbeddings);

	emit({ type: "start", total }, reqId);

	const prepared = new Array(total);
	for (let i = 0; i < total; i++) {
		const item = notes[i];
		const text = formatEmbedText(item);
		prepared[i] = { item, text, approxLen: text.length };
	}
	prepared.sort((a, b) => a.approxLen - b.approxLen);

	const needsTokenTypeIds = Array.isArray(session.inputNames) && session.inputNames.includes("token_type_ids");
	const startTime = Date.now();
	let processedCount = 0;

	for (let i = 0; i < total; i += batchSize) {
		const end = Math.min(i + batchSize, total);
		const bSize = end - i;
		const texts = new Array(bSize);
		for (let b = 0; b < bSize; b++) {
			texts[b] = prepared[i + b].text;
		}

		const enc = tokenizer.encodeBatch(texts, {
			padding: true,
			truncation: true,
			max_length: maxSeqLen,
		});

		const seqLen = enc.seqLen;
		const rawIds = enc.input_ids.data;
		const rawMask = enc.attention_mask.data;
		const elemCount = rawIds.length;

		const inputIdsArray = new BigInt64Array(elemCount);
		const attentionMaskArray = new BigInt64Array(elemCount);
		for (let k = 0; k < elemCount; k++) {
			inputIdsArray[k] = BigInt(rawIds[k]);
			attentionMaskArray[k] = BigInt(rawMask[k]);
		}

		const feeds = {
			input_ids: new ort.Tensor("int64", inputIdsArray, [bSize, seqLen]),
			attention_mask: new ort.Tensor("int64", attentionMaskArray, [bSize, seqLen]),
		};

		if (needsTokenTypeIds) {
			const rawTypeIds = enc.token_type_ids.data;
			const tokenTypeIdsArray = new BigInt64Array(elemCount);
			for (let k = 0; k < elemCount; k++) {
				tokenTypeIdsArray[k] = BigInt(rawTypeIds[k]);
			}
			feeds.token_type_ids = new ort.Tensor("int64", tokenTypeIdsArray, [bSize, seqLen]);
		}

		const ortResults = await session.run(feeds);
		const outputTensor = ortResults[session.outputNames[0]];
		const dims = outputTensor.dims;
		const rawData = outputTensor.data;

		if (dims.length === 2) {
			const hiddenDim = dims[1];
			const pooled = new Float32Array(hiddenDim);
			for (let b = 0; b < bSize; b++) {
				const offset = b * hiddenDim;
				for (let d = 0; d < hiddenDim; d++) {
					pooled[d] = rawData[offset + d];
				}
				const item = prepared[i + b].item;
				emit({ type: "vector", path: item.path, vector: normalizeVector(pooled, hiddenDim) }, reqId);
			}
		} else {
			const hiddenDim = dims[2];
			const pooled = new Float32Array(hiddenDim);
			for (let b = 0; b < bSize; b++) {
				poolHiddenStates(rawData, rawMask, b, seqLen, hiddenDim, poolingMode, pooled);
				const item = prepared[i + b].item;
				emit({ type: "vector", path: item.path, vector: normalizeVector(pooled, hiddenDim) }, reqId);
			}
		}

		processedCount += bSize;
		const lastItem = prepared[end - 1].item;
		const elapsedSec = (Date.now() - startTime) / 1000;
		const rate = processedCount > 0 ? elapsedSec / processedCount : 0.2;
		const remainSec = Math.max(0, Math.round((total - processedCount) * rate));

		emit(
			{
				type: "progress",
				current: processedCount,
				total,
				remainSec,
				title: lastItem.title,
				path: lastItem.path,
			},
			reqId
		);
	}

	emit({ type: "done", count: total }, reqId);
}

function parseIdleMs(args) {
	const idx = args.indexOf("--idle-ms");
	if (idx !== -1 && args[idx + 1]) {
		const val = Number(args[idx + 1]);
		if (Number.isFinite(val) && val > 0) {
			return Math.floor(val);
		}
	}
	return DEFAULT_IDLE_MS;
}

function runDaemon(idleMs) {
	let idleTimer = null;
	let activeCount = 0;
	let shuttingDown = false;
	let queue = Promise.resolve();

	const clearIdleTimer = () => {
		if (idleTimer !== null) {
			clearTimeout(idleTimer);
			idleTimer = null;
		}
	};

	const resetIdleTimer = () => {
		clearIdleTimer();
		if (shuttingDown || activeCount > 0) return;
		idleTimer = setTimeout(() => {
			shuttingDown = true;
			rl.close();
			process.exit(0);
		}, idleMs);
	};

	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Infinity,
	});

	const handleLine = (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;

		let req;
		try {
			req = JSON.parse(trimmed);
		} catch (err) {
			emitError(new Error(`Invalid JSON request: ${err.message}`), undefined, false);
			resetIdleTimer();
			return;
		}

		const reqId = req.id;
		const reqType = req.type || "embed";

		if (reqType === "ping") {
			emit({ type: "pong", pid: process.pid, modelDir: cachedModelDir || null }, reqId);
			resetIdleTimer();
			return;
		}

		if (reqType === "shutdown") {
			shuttingDown = true;
			clearIdleTimer();
			emit({ type: "bye", pid: process.pid }, reqId);
			rl.close();
			process.exit(0);
			return;
		}

		if (reqType === "embed") {
			activeCount += 1;
			clearIdleTimer();
			queue = queue
				.then(() => runEmbedRequest(req, reqId))
				.catch((err) => {
					emitError(err, reqId, false);
				})
				.finally(() => {
					activeCount -= 1;
					resetIdleTimer();
				});
			return;
		}

		emitError(new Error(`Unknown request type: ${reqType}`), reqId, false);
		resetIdleTimer();
	};

	rl.on("line", handleLine);
	rl.on("close", () => {
		if (activeCount === 0) {
			clearIdleTimer();
			process.exit(0);
		}
	});

	resetIdleTimer();
}

async function runOneShot(args) {
	let inputData = null;
	const inputArgIndex = args.indexOf("--input");

	if (inputArgIndex !== -1 && args[inputArgIndex + 1]) {
		const inputFilePath = args[inputArgIndex + 1];
		if (!fs.existsSync(inputFilePath)) {
			emitError(new Error(`Input file not found: ${inputFilePath}`), undefined, true);
			process.exit(1);
		}
		inputData = JSON.parse(fs.readFileSync(inputFilePath, "utf8"));
	} else {
		const chunks = [];
		for await (const chunk of process.stdin) {
			chunks.push(chunk);
		}
		const fullStr = Buffer.concat(chunks).toString("utf8");
		inputData = JSON.parse(fullStr);
	}

	await runEmbedRequest(inputData, undefined);
}

async function main() {
	const args = process.argv.slice(2);
	if (args.includes("--daemon")) {
		const idleMs = parseIdleMs(args);
		runDaemon(idleMs);
		return;
	}
	await runOneShot(args);
}

module.exports = {
	DEFAULT_MAX_SEQ_LEN,
	detectPoolingMode,
	readModelConfig,
	resolveMaxSeqLen,
	formatEmbedText,
	poolHiddenStates,
	normalizeVector,
};

if (require.main === module) {
	main().catch((err) => {
		emitError(err, undefined, true);
		process.exit(1);
	});
}
