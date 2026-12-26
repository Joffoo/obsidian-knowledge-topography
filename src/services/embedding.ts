import { App, RequestUrlParam, RequestUrlResponse, requestUrl } from "obsidian";
import { t } from "../i18n";
import { KnowledgeMapSettings, NoteItem } from "../types";
import { ensureLocalRuntime } from "./localRuntime";

export const DEFAULT_LOCAL_MAX_SEQ_LEN = 512;

export interface EmbeddingServiceOptions {
	requestUrlFn?: typeof requestUrl;
	requestTimeoutMs?: number;
	backoffBaseMs?: number;
	localMaxSeqLen?: number;
}

class ApiHttpError extends Error {
	readonly status: number;

	constructor(status: number, detail: string) {
		super(`HTTP ${status}${detail}`);
		this.name = "ApiHttpError";
		this.status = status;
	}
}

function isFiniteVector(value: unknown): value is number[] {
	return (
		Array.isArray(value) &&
		value.length > 0 &&
		value.every((v) => typeof v === "number" && Number.isFinite(v))
	);
}

export interface EmbeddingProgressCallback {
	(current: number, total: number, message: string): void;
}

interface FsModule {
	existsSync(path: string): boolean;
	writeFileSync(path: string, data: string, encoding: string): void;
	unlinkSync(path: string): void;
}

interface PathModule {
	join(...segments: string[]): string;
}

interface ByteChunkLike {
	toString(encoding?: string): string;
}

interface NodeErrnoLike {
	code?: string;
	message?: string;
}

interface ChildProcess {
	stdin: {
		write(data: string, cb?: (err?: Error | null) => void): boolean;
	};
	stdout: { on(event: string, cb: (chunk: ByteChunkLike) => void): void };
	stderr: { on(event: string, cb: (chunk: ByteChunkLike) => void): void };
	on(event: "error", cb: (err: NodeErrnoLike) => void): void;
	on(event: "close", cb: (code: number) => void): void;
	kill(): void;
	removeAllListeners?(): void;
}

interface CpModule {
	spawn(cmd: string, args: string[], opts: object): ChildProcess;
}

interface ProgressMsg {
	id?: number;
	type: "progress";
	current: number;
	total: number;
	remainSec: number;
	title: string;
}
interface VectorMsg {
	id?: number;
	type: "vector";
	path: string;
	vector: number[];
}
interface StatusMsg {
	id?: number;
	type: "status";
	message: string;
}
interface DoneMsg {
	id?: number;
	type: "done";
	count: number;
}
interface ErrorMsg {
	id?: number;
	type: "error";
	message: string;
}
interface StartMsg {
	id?: number;
	type: "start";
	total: number;
}
type RunnerMsg = ProgressMsg | VectorMsg | StatusMsg | DoneMsg | ErrorMsg | StartMsg;

interface PendingDaemonRequest {
	results: Map<string, number[]>;
	total: number;
	onProgress?: EmbeddingProgressCallback;
	resolve: (results: Map<string, number[]>) => void;
	reject: (err: Error) => void;
}

class DaemonCrashError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DaemonCrashError";
	}
}

function getProcessEnv(): Record<string, string | undefined> {
	if (typeof window === "undefined") {
		return {};
	}
	return (window as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function getElectronModule<T>(name: string): T | null {
	if (typeof window !== "undefined") {
		const win = window as unknown as Record<string, unknown>;
		if (typeof win["require"] === "function") {
			return (win["require"] as (n: string) => T)(name);
		}
	}
	return null;
}

export class EmbeddingService {
	private static readonly API_BATCH_SIZE = 64;
	private static readonly API_CONCURRENCY = 3;
	private static readonly API_MAX_RETRIES = 3;
	private static readonly API_BACKOFF_BASE_MS = 500;
	private static readonly DEFAULT_REQUEST_TIMEOUT_MS = 60000;
	private static readonly MAX_STDERR_CHARS = 16384;
	private static readonly DAEMON_IDLE_MS = 60000;
	private app: App;
	private settings: KnowledgeMapSettings;
	private readonly requestUrlFn: typeof requestUrl;
	private readonly requestTimeoutMs: number;
	private readonly backoffBaseMs: number;
	private readonly localMaxSeqLen?: number;
	private shouldCancel = false;
	private daemonProcess: ChildProcess | null = null;
	private daemonPluginDir = "";
	private daemonStdoutBuffer = "";
	private daemonStderrData = "";
	private daemonNextId = 1;
	private pendingDaemonRequests: Map<number, PendingDaemonRequest> = new Map();
	private cancelWaiters: Set<() => void> = new Set();

	constructor(app: App, settings: KnowledgeMapSettings, options: EmbeddingServiceOptions = {}) {
		this.app = app;
		this.settings = settings;
		this.requestUrlFn = options.requestUrlFn ?? requestUrl;
		this.requestTimeoutMs = options.requestTimeoutMs ?? EmbeddingService.DEFAULT_REQUEST_TIMEOUT_MS;
		this.backoffBaseMs = options.backoffBaseMs ?? EmbeddingService.API_BACKOFF_BASE_MS;
		this.localMaxSeqLen = options.localMaxSeqLen;
	}

	updateSettings(settings: KnowledgeMapSettings): void {
		this.settings = settings;
	}

	cancel(): void {
		this.shouldCancel = true;
		for (const wake of Array.from(this.cancelWaiters)) {
			wake();
		}
		this.cancelWaiters.clear();
		this.terminateDaemon(new Error("用户取消了计算任务。"));
	}

	dispose(): void {
		this.cancel();
	}

	private terminateDaemon(reason?: Error): void {
		const proc = this.daemonProcess;
		this.daemonProcess = null;
		this.daemonPluginDir = "";
		this.daemonStdoutBuffer = "";
		this.daemonStderrData = "";

		if (proc) {
			try {
				proc.removeAllListeners?.();
			} catch {
				void 0;
			}
			try {
				proc.kill();
			} catch {
				void 0;
			}
		}

		const pending = Array.from(this.pendingDaemonRequests.values());
		this.pendingDaemonRequests.clear();
		const err = reason ?? new DaemonCrashError("本地推理守护进程已退出。");
		for (let i = 0; i < pending.length; i++) {
			pending[i].reject(err);
		}
	}

	private async executeRequestUrlWithTimeout(
		params: RequestUrlParam,
		timeoutMs: number,
		allowCancel: boolean
	): Promise<RequestUrlResponse> {
		if (allowCancel && this.shouldCancel) {
			throw new Error("用户取消了计算任务。");
		}
		let timer: number | null = null;
		let cancelWake: (() => void) | null = null;
		const racers: Array<Promise<RequestUrlResponse>> = [this.requestUrlFn(params)];

		if (timeoutMs > 0) {
			racers.push(
				new Promise<RequestUrlResponse>((_resolve, reject) => {
					const sec = Math.max(1, Math.ceil(timeoutMs / 1000));
					timer = window.setTimeout(() => {
						reject(new Error(`请求超时 (${sec}s)`));
					}, timeoutMs);
				})
			);
		}

		if (allowCancel) {
			racers.push(
				new Promise<RequestUrlResponse>((_resolve, reject) => {
					cancelWake = () => reject(new Error("用户取消了计算任务。"));
					this.cancelWaiters.add(cancelWake);
				})
			);
		}

		try {
			return await Promise.race(racers);
		} finally {
			if (timer !== null) {
				window.clearTimeout(timer);
			}
			if (cancelWake !== null) {
				this.cancelWaiters.delete(cancelWake);
			}
		}
	}

	private readResponseJson(response: RequestUrlResponse): Record<string, unknown> | null {
		try {
			const parsed = response.json as unknown;
			if (parsed && typeof parsed === "object") {
				return parsed as Record<string, unknown>;
			}
		} catch {
			return null;
		}
		return null;
	}

	private formatHttpErrorDetail(response: RequestUrlResponse): string {
		const errJson = this.readResponseJson(response);
		if (errJson?.message) {
			return ` (${String(errJson.message)})`;
		}
		if (errJson?.error && typeof errJson.error === "object") {
			const nested = (errJson.error as Record<string, unknown>).message;
			if (nested) return ` (${String(nested)})`;
		}
		if (response.text) {
			return ` (${response.text.slice(0, 120)})`;
		}
		return "";
	}

	async testConnection(): Promise<{ success: boolean; message: string; dim?: number }> {
		if (this.settings.embeddingMode === "local-path") {
			const fsModule = getElectronModule<FsModule>("fs");
			if (!fsModule) return { success: false, message: "仅桌面端支持本地文件系统。" };
			if (!this.settings.localModelPath) return { success: false, message: "请先填写本地模型目录绝对路径。" };
			if (!fsModule.existsSync(this.settings.localModelPath)) return { success: false, message: `模型路径不存在: ${this.settings.localModelPath}` };
			return { success: true, message: "本地模型路径有效！" };
		}

		if (!this.settings.apiBaseUrl) {
			return { success: false, message: "请填写接口地址 (API Base URL)。" };
		}
		if (!this.settings.embeddingModelName) {
			return { success: false, message: "请填写模型名称 (Model Name)。" };
		}

		const baseUrl = this.settings.apiBaseUrl.replace(/\/+$/, "");
		const endpoint = `${baseUrl}/embeddings`;

		try {
			const headers: Record<string, string> = { "Content-Type": "application/json" };
			if (this.settings.apiKey) {
				headers["Authorization"] = `Bearer ${this.settings.apiKey}`;
			}

			const response = await this.executeRequestUrlWithTimeout(
				{
					url: endpoint,
					method: "POST",
					headers: headers,
					body: JSON.stringify({
						input: ["Ping test"],
						model: this.settings.embeddingModelName,
					}),
					throw: false,
				},
				Math.min(this.requestTimeoutMs, 20000),
				false
			);

			if (response.status !== 200) {
				const errDetail = this.formatHttpErrorDetail(response);
				return { success: false, message: `HTTP ${response.status}${errDetail}` };
			}

			const data = this.readResponseJson(response) as { data?: { embedding?: unknown }[] } | null;
			if (!data?.data || !Array.isArray(data.data) || !isFiniteVector(data.data[0]?.embedding)) {
				return { success: false, message: `返回格式异常: ${JSON.stringify(data).slice(0, 150)}` };
			}

			const dim = data.data[0].embedding.length;
			return { success: true, message: `连接成功！向量维度: ${dim}`, dim };
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			return { success: false, message: `连接失败: ${msg}` };
		}
	}

	private static readonly CHUNK_PATH_SEP = "\u0000kmchunk\u0000";

	private static l2NormalizeVector(vec: number[]): number[] | null {
		let sumSq = 0;
		for (let i = 0; i < vec.length; i++) {
			sumSq += vec[i] * vec[i];
		}
		const norm = Math.sqrt(sumSq);
		if (!Number.isFinite(norm) || norm <= 1e-12) {
			return null;
		}
		const invNorm = 1 / norm;
		const out = new Array<number>(vec.length);
		for (let i = 0; i < vec.length; i++) {
			out[i] = vec[i] * invNorm;
		}
		return out;
	}

	private poolChunkVectors(
		chunksByNote: Array<{ notePath: string; chunks: Array<{ path: string; weight: number }> }>,
		rawResults: Map<string, number[]>
	): Map<string, number[]> {
		const pooledResults = new Map<string, number[]>();
		for (let i = 0; i < chunksByNote.length; i++) {
			const entry = chunksByNote[i];
			let expectedDim = 0;
			let acc: Float64Array | null = null;
			let validCount = 0;

			for (let j = 0; j < entry.chunks.length; j++) {
				const chunkInfo = entry.chunks[j];
				const rawVec = rawResults.get(chunkInfo.path);
				if (!rawVec || !isFiniteVector(rawVec)) {
					continue;
				}
				const unitVec = EmbeddingService.l2NormalizeVector(rawVec);
				if (!unitVec) {
					continue;
				}
				if (acc === null) {
					expectedDim = unitVec.length;
					acc = new Float64Array(expectedDim);
				} else if (unitVec.length !== expectedDim) {
					throw new Error(
						`同一笔记的不同分块返回了混合向量维度（${expectedDim} 与 ${unitVec.length}）: ${entry.notePath}`
					);
				}
				const w = chunkInfo.weight;
				for (let d = 0; d < expectedDim; d++) {
					acc[d] += unitVec[d] * w;
				}
				validCount++;
			}

			if (validCount === 0 || acc === null) {
				continue;
			}
			let pooledSumSq = 0;
			for (let d = 0; d < expectedDim; d++) {
				pooledSumSq += acc[d] * acc[d];
			}
			const pooledNorm = Math.sqrt(pooledSumSq);
			if (!Number.isFinite(pooledNorm) || pooledNorm <= 1e-12) {
				continue;
			}
			const invNorm = 1 / pooledNorm;
			const normalized = new Array<number>(expectedDim);
			for (let d = 0; d < expectedDim; d++) {
				normalized[d] = acc[d] * invNorm;
			}
			pooledResults.set(entry.notePath, normalized);
		}
		return pooledResults;
	}

	async computeEmbeddings(
		notes: NoteItem[],
		onProgress?: EmbeddingProgressCallback
	): Promise<Map<string, number[]>> {
		this.shouldCancel = false;
		const results = new Map<string, number[]>();
		if (notes.length === 0) return results;

		const flattened: NoteItem[] = [];
		const chunksByNote: Array<{ notePath: string; chunks: Array<{ path: string; weight: number }> }> = [];

		for (let i = 0; i < notes.length; i++) {
			const note = notes[i];
			const noteChunks: Array<{ path: string; weight: number }> = [];
			if (note.embeddingSegments && note.embeddingSegments.length > 0) {
				for (let idx = 0; idx < note.embeddingSegments.length; idx++) {
					const seg = note.embeddingSegments[idx];
					const chunkPath = `${note.path}${EmbeddingService.CHUNK_PATH_SEP}${idx}`;
					const weight = Number.isFinite(seg.weight) && seg.weight > 0 ? seg.weight : 1;
					flattened.push({
						path: chunkPath,
						title: seg.title,
						folder: note.folder,
						mtime: note.mtime,
						ctime: note.ctime,
						size: seg.text.length,
						contentSnippet: seg.text,
					});
					noteChunks.push({ path: chunkPath, weight });
				}
			} else {
				const chunkPath = `${note.path}${EmbeddingService.CHUNK_PATH_SEP}0`;
				flattened.push({
					path: chunkPath,
					title: note.title,
					folder: note.folder,
					mtime: note.mtime,
					ctime: note.ctime,
					size: note.size,
					contentSnippet: note.contentSnippet,
				});
				noteChunks.push({ path: chunkPath, weight: 1 });
			}
			chunksByNote.push({ notePath: note.path, chunks: noteChunks });
		}

		const rawResults =
			this.settings.embeddingMode === "openai-api"
				? await this.computeViaApi(flattened, onProgress)
				: await this.computeViaLocalPath(flattened, onProgress);

		return this.poolChunkVectors(chunksByNote, rawResults);
	}

	async computeQueryEmbedding(query: string): Promise<number[]> {
		const trimmed = query.trim();
		if (!trimmed) {
			throw new Error("搜索内容不能为空。");
		}

		if (this.settings.embeddingMode === "openai-api") {
			if (!this.settings.apiBaseUrl) {
				throw new Error("请先填写服务地址 (API Base URL)。");
			}
			if (!this.settings.embeddingModelName) {
				throw new Error("请先填写模型名称 (Model Name)。");
			}

			const baseUrl = this.settings.apiBaseUrl.replace(/\/+$/, "");
			const endpoint = `${baseUrl}/embeddings`;
			const headers: Record<string, string> = { "Content-Type": "application/json" };
			if (this.settings.apiKey) {
				headers["Authorization"] = `Bearer ${this.settings.apiKey}`;
			}

			const maxRetries = 2;
			for (let attempt = 0; attempt <= maxRetries; attempt++) {
				let retryDelayMs: number | null = null;
				try {
					const response = await this.executeRequestUrlWithTimeout(
						{
							url: endpoint,
							method: "POST",
							headers: headers,
							body: JSON.stringify({
								input: [trimmed],
								model: this.settings.embeddingModelName,
							}),
							throw: false,
						},
						Math.min(this.requestTimeoutMs, 20000),
						false
					);

					if (response.status === 200) {
						const data = this.readResponseJson(response) as { data?: { embedding?: unknown }[] } | null;
						if (!data?.data || !Array.isArray(data.data) || !isFiniteVector(data.data[0]?.embedding)) {
							throw new Error("API 返回向量格式异常。");
						}
						return data.data[0].embedding;
					}

					const httpError = new ApiHttpError(response.status, this.formatHttpErrorDetail(response));
					const retryableStatus = response.status === 429 || response.status >= 500;
					if (!retryableStatus || attempt >= maxRetries) {
						throw httpError;
					}
					const retryAfterMs = this.parseRetryAfterMs(response.headers);
					retryDelayMs = retryAfterMs !== null ? retryAfterMs : this.backoffBaseMs * Math.pow(2, attempt);
				} catch (err: unknown) {
					const errorObj = err instanceof Error ? err : new Error(String(err));
					const isNonRetryableHttp =
						errorObj instanceof ApiHttpError &&
						errorObj.status !== 429 &&
						errorObj.status < 500;
					const isFormatError = errorObj.message.startsWith("API 返回向量格式异常");
					if (isNonRetryableHttp || isFormatError || attempt >= maxRetries) {
						throw errorObj;
					}
					if (retryDelayMs === null) {
						retryDelayMs = this.backoffBaseMs * Math.pow(2, attempt);
					}
				}
				await this.waitWithCancel(retryDelayMs ?? this.backoffBaseMs * Math.pow(2, attempt));
			}
			throw new Error("请求重试次数已耗尽。");
		} else {
			if (this.pendingDaemonRequests.size === 0) {
				this.shouldCancel = false;
			}
			const dummyNote: NoteItem = {
				path: "__query__",
				title: "",
				folder: "",
				mtime: 0,
				ctime: 0,
				size: 0,
				contentSnippet: trimmed,
			};
			const resMap = await this.computeViaLocalPath([dummyNote]);
			const vec = resMap.get("__query__");
			if (!vec || vec.length === 0) {
				throw new Error("本地模型未返回查询向量。");
			}
			return vec;
		}
	}

	private parseRetryAfterMs(headers?: Record<string, string>): number | null {
		if (!headers) return null;
		for (const key of Object.keys(headers)) {
			if (key.toLowerCase() === "retry-after") {
				const raw = headers[key]?.trim();
				if (!raw) return null;
				const seconds = Number(raw);
				if (Number.isFinite(seconds) && seconds >= 0) {
					return Math.ceil(seconds * 1000);
				}
				return null;
			}
		}
		return null;
	}

	private waitWithCancel(ms: number): Promise<void> {
		if (this.shouldCancel || ms <= 0) {
			return Promise.resolve();
		}
		return new Promise<void>((resolve) => {
			let settled = false;
			const finish = (): void => {
				if (settled) return;
				settled = true;
				window.clearTimeout(timer);
				this.cancelWaiters.delete(finish);
				resolve();
			};
			const timer = window.setTimeout(finish, ms);
			this.cancelWaiters.add(finish);
		});
	}

	private async fetchApiBatchWithRetry(
		endpoint: string,
		headers: Record<string, string>,
		batch: NoteItem[]
	): Promise<Array<{ path: string; vector: number[] }>> {
		const inputs = batch.map((n) => (n.title ? `${n.title}\n${n.contentSnippet}` : n.contentSnippet));
		const body = JSON.stringify({
			input: inputs,
			model: this.settings.embeddingModelName,
		});
		const maxRetries = EmbeddingService.API_MAX_RETRIES;

		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			if (this.shouldCancel) {
				throw new Error("用户取消了计算任务。");
			}

			let retryDelayMs: number | null = null;

			try {
				const response = await this.executeRequestUrlWithTimeout(
					{
						url: endpoint,
						method: "POST",
						headers,
						body,
						throw: false,
					},
					this.requestTimeoutMs,
					true
				);

				if (this.shouldCancel) {
					throw new Error("用户取消了计算任务。");
				}

				if (response.status === 200) {
					const data = this.readResponseJson(response) as { data?: Array<{ index?: number; embedding?: unknown }> } | null;
					if (!data?.data || !Array.isArray(data.data)) {
						throw new Error(`API 返回格式异常: ${JSON.stringify(data).slice(0, 200)}`);
					}
					const entries: Array<{ path: string; vector: number[] }> = [];
					const indexed = new Map<number, number[]>();
					let hasIndices = true;
					for (let j = 0; j < data.data.length; j++) {
						const itemData = data.data[j];
						if (typeof itemData?.index === "number" && isFiniteVector(itemData.embedding)) {
							indexed.set(itemData.index, itemData.embedding);
						} else {
							hasIndices = false;
						}
					}
					for (let j = 0; j < batch.length; j++) {
						const rawEmbedding = hasIndices ? indexed.get(j) : data.data[j]?.embedding;
						if (isFiniteVector(rawEmbedding)) {
							entries.push({ path: batch[j].path, vector: rawEmbedding });
						}
					}
					return entries;
				}

				const httpError = new ApiHttpError(response.status, this.formatHttpErrorDetail(response));
				const retryableStatus = response.status === 429 || response.status >= 500;
				if (!retryableStatus || attempt >= maxRetries) {
					throw httpError;
				}

				const retryAfterMs = this.parseRetryAfterMs(response.headers);
				retryDelayMs = retryAfterMs !== null
					? retryAfterMs
					: this.backoffBaseMs * Math.pow(2, attempt);
			} catch (err: unknown) {
				if (this.shouldCancel) {
					throw new Error("用户取消了计算任务。");
				}
				const errorObj = err instanceof Error ? err : new Error(String(err));
				const isNonRetryableHttp =
					errorObj instanceof ApiHttpError &&
					errorObj.status !== 429 &&
					errorObj.status < 500;
				const isFormatError = errorObj.message.startsWith("API 返回格式异常");
				if (isNonRetryableHttp || isFormatError || attempt >= maxRetries) {
					throw errorObj;
				}
				if (retryDelayMs === null) {
					retryDelayMs = this.backoffBaseMs * Math.pow(2, attempt);
				}
			}

			await this.waitWithCancel(retryDelayMs ?? this.backoffBaseMs * Math.pow(2, attempt));
			if (this.shouldCancel) {
				throw new Error("用户取消了计算任务。");
			}
		}

		throw new Error("请求重试次数已耗尽。");
	}

	private async computeApiBatchAdaptive(
		endpoint: string,
		headers: Record<string, string>,
		batch: NoteItem[],
		alreadyTruncated = false
	): Promise<Array<{ path: string; vector: number[] }>> {
		try {
			return await this.fetchApiBatchWithRetry(endpoint, headers, batch);
		} catch (err: unknown) {
			if (this.shouldCancel) {
				throw new Error("用户取消了计算任务。");
			}
			const isSplitEligible =
				err instanceof ApiHttpError && (err.status === 400 || err.status === 413);
			if (!isSplitEligible) {
				throw err;
			}
			if (batch.length > 1) {
				const mid = Math.ceil(batch.length / 2);
				const left = await this.computeApiBatchAdaptive(endpoint, headers, batch.slice(0, mid));
				const right = await this.computeApiBatchAdaptive(endpoint, headers, batch.slice(mid));
				return [...left, ...right];
			}
			if (!alreadyTruncated && batch.length === 1) {
				const item = batch[0];
				const combinedLen = (item.title ? `${item.title}\n${item.contentSnippet}` : item.contentSnippet).length;
				if (combinedLen > 256) {
					const truncated: NoteItem = {
						...item,
						title: item.title.slice(0, 80),
						contentSnippet: item.contentSnippet.slice(0, 200),
					};
					return await this.computeApiBatchAdaptive(endpoint, headers, [truncated], true);
				}
			}
			throw err;
		}
	}

	private async computeViaApi(
		notes: NoteItem[],
		onProgress?: EmbeddingProgressCallback
	): Promise<Map<string, number[]>> {
		const results = new Map<string, number[]>();
		const total = notes.length;
		const batchSize = EmbeddingService.API_BATCH_SIZE;
		const baseUrl = this.settings.apiBaseUrl.replace(/\/+$/, "");
		const endpoint = `${baseUrl}/embeddings`;
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (this.settings.apiKey) {
			headers["Authorization"] = `Bearer ${this.settings.apiKey}`;
		}

		const batches: NoteItem[][] = [];
		for (let i = 0; i < total; i += batchSize) {
			batches.push(notes.slice(i, i + batchSize));
		}

		const batchResults: Array<Array<{ path: string; vector: number[] }>> = new Array<Array<{ path: string; vector: number[] }>>(batches.length);
		let nextBatchIndex = 0;
		let completedNotes = 0;
		const errorState: { fatal: Error | null } = { fatal: null };
		const workerCount = Math.min(EmbeddingService.API_CONCURRENCY, batches.length);

		if (onProgress) {
			onProgress(0, total, `正在请求向量 API (0/${total})...`);
		}

		const worker = async (): Promise<void> => {
			while (!this.shouldCancel && !errorState.fatal) {
				const batchIdx = nextBatchIndex++;
				if (batchIdx >= batches.length) {
					break;
				}
				const batch = batches[batchIdx];
				try {
					const entries = await this.computeApiBatchAdaptive(endpoint, headers, batch);
					if (this.shouldCancel || errorState.fatal) {
						return;
					}
					batchResults[batchIdx] = entries;
					completedNotes += batch.length;
					if (onProgress) {
						onProgress(
							completedNotes,
							total,
							`正在请求向量 API (${completedNotes}/${total})...`
						);
					}
				} catch (err: unknown) {
					if (!errorState.fatal) {
						const msg = err instanceof Error ? err.message : String(err);
						if (!this.shouldCancel) {
							console.error("[Knowledge Map] API 嵌入失败:", err);
						}
						errorState.fatal = new Error(
							msg === "用户取消了计算任务。" ? msg : `API 向量计算失败: ${msg}`
						);
					}
					return;
				}
			}
		};

		await Promise.all(Array.from({ length: workerCount }, () => worker()));

		if (this.shouldCancel) {
			throw new Error("用户取消了计算任务。");
		}
		if (errorState.fatal) {
			throw errorState.fatal;
		}

		for (let b = 0; b < batchResults.length; b++) {
			const entries = batchResults[b];
			if (!entries) continue;
			for (let j = 0; j < entries.length; j++) {
				results.set(entries[j].path, entries[j].vector);
			}
		}

		if (onProgress) {
			onProgress(total, total, `向量计算完成 (${total}/${total})`);
		}
		return results;
	}

	private ensureDaemon(
		cpModule: CpModule,
		pluginDir: string,
		runnerScript: string
	): ChildProcess {
		if (this.daemonProcess && this.daemonPluginDir === pluginDir) {
			return this.daemonProcess;
		}

		if (this.daemonProcess) {
			this.terminateDaemon(new DaemonCrashError("插件目录变更，重启守护进程。"));
		}

		const child = cpModule.spawn(
			"node",
			[runnerScript, "--daemon", "--idle-ms", String(EmbeddingService.DAEMON_IDLE_MS)],
			{
				cwd: pluginDir,
				windowsHide: true,
				env: { ...getProcessEnv(), NODE_NO_WARNINGS: "1" },
			}
		);

		this.daemonProcess = child;
		this.daemonPluginDir = pluginDir;
		this.daemonStdoutBuffer = "";
		this.daemonStderrData = "";

		child.stdout.on("data", (chunk: ByteChunkLike) => {
			if (this.daemonProcess !== child) return;
			this.daemonStdoutBuffer += chunk.toString("utf8");
			const lines = this.daemonStdoutBuffer.split("\n");
			this.daemonStdoutBuffer = lines.pop() ?? "";

			for (let i = 0; i < lines.length; i++) {
				const trimmed = lines[i].trim();
				if (!trimmed) continue;
				let msg: RunnerMsg;
				try {
					msg = JSON.parse(trimmed) as RunnerMsg;
				} catch {
					continue;
				}
				const reqId = typeof msg.id === "number" ? msg.id : -1;
				const pending = this.pendingDaemonRequests.get(reqId);
				if (!pending) continue;

				if (msg.type === "progress") {
					const remainMsg = msg.remainSec > 0 ? ` (预计剩余 ${msg.remainSec} 秒)` : "";
					if (pending.onProgress) {
						pending.onProgress(
							msg.current,
							msg.total,
							`本地推理中 (${msg.current}/${msg.total})${remainMsg}: ${msg.title}`
						);
					}
				} else if (msg.type === "vector") {
					pending.results.set(msg.path, msg.vector);
				} else if (msg.type === "status") {
					if (pending.onProgress) {
						pending.onProgress(0, pending.total, msg.message);
					}
				} else if (msg.type === "done") {
					this.pendingDaemonRequests.delete(reqId);
					if (pending.onProgress) {
						pending.onProgress(
							pending.total,
							pending.total,
							`本地推理完成 (${pending.results.size}/${pending.total})`
						);
					}
					pending.resolve(pending.results);
				} else if (msg.type === "error") {
					this.pendingDaemonRequests.delete(reqId);
					pending.reject(new Error(`本地模型推理失败: ${msg.message || "未知错误"}`));
				}
			}
		});

		child.stderr.on("data", (chunk: ByteChunkLike) => {
			if (this.daemonProcess !== child) return;
			this.daemonStderrData += chunk.toString("utf8");
			if (this.daemonStderrData.length > EmbeddingService.MAX_STDERR_CHARS) {
				this.daemonStderrData = this.daemonStderrData.slice(-EmbeddingService.MAX_STDERR_CHARS);
			}
		});

		child.on("error", (err: NodeErrnoLike) => {
			if (this.daemonProcess !== child) return;
			this.daemonProcess = null;
			this.daemonPluginDir = "";
			const message = err.code === "ENOENT"
				? "系统未检测到 Node.js 运行时命令 (node)。请确认系统已安装 Node.js 或切换至 API 向量模式。"
				: `本地子进程启动失败: ${err.message ?? "unknown error"}`;
			const pending = Array.from(this.pendingDaemonRequests.values());
			this.pendingDaemonRequests.clear();
			const wrapped = err.code === "ENOENT" ? new Error(message) : new DaemonCrashError(message);
			for (let i = 0; i < pending.length; i++) {
				pending[i].reject(wrapped);
			}
		});

		child.on("close", (code: number) => {
			if (this.daemonProcess !== child) return;
			const stderrSnapshot = this.daemonStderrData.trim();
			this.daemonProcess = null;
			this.daemonPluginDir = "";
			this.daemonStdoutBuffer = "";
			this.daemonStderrData = "";

			const pending = Array.from(this.pendingDaemonRequests.values());
			this.pendingDaemonRequests.clear();
			if (pending.length === 0) return;

			if (this.shouldCancel) {
				const cancelErr = new Error("用户取消了计算任务。");
				for (let i = 0; i < pending.length; i++) {
					pending[i].reject(cancelErr);
				}
				return;
			}

			let errDetail = stderrSnapshot;
			try {
				const parsedErr = JSON.parse(errDetail) as Record<string, unknown>;
				if (parsedErr.message) errDetail = String(parsedErr.message);
			} catch {
				void 0;
			}
			const crashErr = new DaemonCrashError(
				`本地模型推理失败 (退出码 ${code}): ${errDetail || "守护进程意外退出"}`
			);
			for (let i = 0; i < pending.length; i++) {
				pending[i].reject(crashErr);
			}
		});

		return child;
	}

	private sendDaemonEmbedRequest(
		child: ChildProcess,
		modelDir: string,
		runtimeDir: string,
		pluginDir: string,
		notes: NoteItem[],
		onProgress?: EmbeddingProgressCallback,
		maxLength?: number
	): Promise<Map<string, number[]>> {
		const reqId = this.daemonNextId++;
		const results = new Map<string, number[]>();
		const payload: Record<string, unknown> = {
			id: reqId,
			type: "embed",
			modelDir,
			runtimeDir,
			pluginDir,
			notes: notes.map((n) => ({
				path: n.path,
				title: n.title,
				text: n.contentSnippet,
			})),
		};
		if (typeof maxLength === "number" && Number.isFinite(maxLength) && Math.floor(maxLength) > 0) {
			payload.maxLength = Math.floor(maxLength);
		}

		return new Promise<Map<string, number[]>>((resolve, reject) => {
			this.pendingDaemonRequests.set(reqId, {
				results,
				total: notes.length,
				onProgress,
				resolve,
				reject,
			});

			try {
				child.stdin.write(JSON.stringify(payload) + "\n", (err) => {
					if (err) {
						const pending = this.pendingDaemonRequests.get(reqId);
						if (pending) {
							this.pendingDaemonRequests.delete(reqId);
							pending.reject(new DaemonCrashError(`写入守护进程失败: ${err.message}`));
						}
					}
				});
			} catch (err: unknown) {
				this.pendingDaemonRequests.delete(reqId);
				const msg = err instanceof Error ? err.message : String(err);
				reject(new DaemonCrashError(`写入守护进程失败: ${msg}`));
			}
		});
	}

	private async computeViaLocalPath(
		notes: NoteItem[],
		onProgress?: EmbeddingProgressCallback,
		maxLength?: number
	): Promise<Map<string, number[]>> {
		const localPath = this.settings.localModelPath.trim().replace(/\\/g, "/");
		if (!localPath) {
			throw new Error("未配置本地模型路径！请在插件设置中指定包含 ONNX 模型的文件夹路径。");
		}

		const fsModule = getElectronModule<FsModule>("fs");
		const pathModule = getElectronModule<PathModule>("path");
		const cpModule = getElectronModule<CpModule>("child_process");

		if (!fsModule || !pathModule || !cpModule) {
			throw new Error("无法访问底层 Node.js 进程系统，请确认在 Obsidian 桌面端运行。");
		}

		if (!fsModule.existsSync(localPath)) {
			throw new Error(`指定的本地模型路径不存在: ${localPath}`);
		}

		const configDir = this.app.vault.configDir;
		const pluginDir = pathModule.join(
			(this.app.vault.adapter as { basePath?: string }).basePath ?? "",
			configDir,
			"plugins",
			"knowledge-topography"
		);
		const runnerScript = pathModule.join(pluginDir, "local_runner.js");

		if (!fsModule.existsSync(runnerScript)) {
			throw new Error(`本地推理脚本丢失: ${runnerScript}`);
		}

		const loc = t(this.settings.locale);
		if (onProgress) {
			onProgress(0, notes.length, loc.local_runtime_checking);
		}

		const runtimeDir = await ensureLocalRuntime(
			pluginDir,
			(fileName, fileIndex, fileCount, receivedBytes) => {
				if (onProgress) {
					const mb = (receivedBytes / (1024 * 1024)).toFixed(1);
					onProgress(0, notes.length, loc.local_runtime_downloading(fileName, fileIndex, fileCount, mb));
				}
			},
			() => this.shouldCancel
		);

		if (this.shouldCancel) {
			throw new Error("用户取消了计算任务。");
		}

		const maxAttempts = 2;
		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			if (this.shouldCancel) {
				throw new Error("用户取消了计算任务。");
			}
			if (onProgress && !this.daemonProcess) {
				onProgress(0, notes.length, loc.local_daemon_starting);
			}
			const child = this.ensureDaemon(cpModule, pluginDir, runnerScript);
			try {
				return await this.sendDaemonEmbedRequest(
					child,
					localPath,
					runtimeDir,
					pluginDir,
					notes,
					onProgress,
					maxLength ?? this.localMaxSeqLen
				);
			} catch (err: unknown) {
				if (this.shouldCancel) {
					throw new Error("用户取消了计算任务。");
				}
				const isCrash = err instanceof DaemonCrashError;
				if (!isCrash || attempt >= maxAttempts - 1) {
					throw err;
				}
				this.terminateDaemon();
			}
		}

		throw new Error("本地模型推理失败。");
	}
}
