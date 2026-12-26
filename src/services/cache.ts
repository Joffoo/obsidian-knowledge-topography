import { App, Plugin } from "obsidian";
import {
	CacheIndexEntry,
	CachePrecision,
	CachedEmbedding,
	EmbeddingCacheIndex,
	KnowledgeMapSettings,
} from "../types";
import { DEFAULT_LOCAL_MAX_SEQ_LEN } from "./embedding";
import { EMBEDDING_PASSAGE_VERSION } from "./indexer";

export interface CacheProfileCheckResult {
	reset: boolean;
	previousCount: number;
	reason?: "legacy" | "profile-changed" | "mixed-dimensions";
}

export interface CacheEntryMeta {
	path: string;
	title: string;
	folder: string;
	mtime: number;
	ctime: number;
	binIndex: number;
}

export interface BinarySearchHit {
	path: string;
	title: string;
	folder: string;
	similarity: number;
}

export interface BinarySearchResult {
	hits: BinarySearchHit[];
	comparedCount: number;
	dimensionMismatch: boolean;
}

const float32Scratch = new Float32Array(1);
const uint32Scratch = new Uint32Array(float32Scratch.buffer);

export function float32ToFloat16(value: number): number {
	if (!Number.isFinite(value)) {
		if (Number.isNaN(value)) return 0;
		return value < 0 ? 0xfc00 : 0x7c00;
	}
	float32Scratch[0] = value;
	const x = uint32Scratch[0];
	const sign = (x >>> 16) & 0x8000;
	let exp = ((x >>> 23) & 0xff) - 127 + 15;
	let mant = x & 0x7fffff;

	if (exp <= 0) {
		if (exp < -10) return sign;
		mant |= 0x800000;
		const shift = 14 - exp;
		const round = (mant >>> (shift - 1)) & 1;
		const sticky = (mant & ((1 << (shift - 1)) - 1)) !== 0 ? 1 : 0;
		let halfMant = mant >>> shift;
		if (round && (sticky || (halfMant & 1))) {
			halfMant += 1;
		}
		return sign | halfMant;
	}

	if (exp >= 31) {
		return sign | 0x7c00;
	}

	const roundBit = (mant >>> 12) & 1;
	const stickyBits = mant & 0xfff;
	let halfMant = mant >>> 13;
	if (roundBit && (stickyBits !== 0 || (halfMant & 1))) {
		halfMant += 1;
		if (halfMant === 0x400) {
			halfMant = 0;
			exp += 1;
			if (exp >= 31) {
				return sign | 0x7c00;
			}
		}
	}
	return sign | (exp << 10) | halfMant;
}

export function float16ToFloat32(half: number): number {
	const sign = (half & 0x8000) << 16;
	let exp = (half >>> 10) & 0x1f;
	let mant = half & 0x3ff;

	if (exp === 0) {
		if (mant === 0) {
			uint32Scratch[0] = sign;
			return float32Scratch[0];
		}
		exp = 1;
		while ((mant & 0x400) === 0) {
			mant <<= 1;
			exp -= 1;
		}
		mant &= 0x3ff;
		uint32Scratch[0] = sign | ((exp + 127 - 15) << 23) | (mant << 13);
		return float32Scratch[0];
	}

	if (exp === 31) {
		uint32Scratch[0] = sign | 0x7f800000 | (mant << 13);
		return float32Scratch[0];
	}

	uint32Scratch[0] = sign | ((exp + 127 - 15) << 23) | (mant << 13);
	return float32Scratch[0];
}

export function getRowByteLength(dimension: number, precision: CachePrecision): number {
	return precision === "float16" ? dimension * 2 : 4 + dimension;
}

export function normalizeVector(vector: number[]): Float32Array {
	const len = vector.length;
	const out = new Float32Array(len);
	let normSq = 0;
	for (let i = 0; i < len; i++) {
		const v = vector[i];
		normSq += v * v;
	}
	if (normSq <= 0 || !Number.isFinite(normSq)) {
		return out;
	}
	const invNorm = 1 / Math.sqrt(normSq);
	for (let i = 0; i < len; i++) {
		out[i] = vector[i] * invNorm;
	}
	return out;
}

function encodeVectorRow(
	vector: number[],
	precision: CachePrecision,
	binView: DataView,
	binInt8: Int8Array,
	rowOffset: number
): void {
	const dim = vector.length;
	const norm = normalizeVector(vector);

	if (precision === "float16") {
		for (let i = 0; i < dim; i++) {
			binView.setUint16(rowOffset + i * 2, float32ToFloat16(norm[i]), true);
		}
		return;
	}

	let maxAbs = 0;
	for (let i = 0; i < dim; i++) {
		const a = Math.abs(norm[i]);
		if (a > maxAbs) maxAbs = a;
	}

	const dataStart = rowOffset + 4;
	if (maxAbs <= 0) {
		binView.setFloat32(rowOffset, 0, true);
		for (let i = 0; i < dim; i++) {
			binInt8[dataStart + i] = 0;
		}
		return;
	}

	const quantStep = maxAbs / 127;
	let qNormSq = 0;
	for (let i = 0; i < dim; i++) {
		let q = Math.round(norm[i] / quantStep);
		if (q > 127) q = 127;
		else if (q < -127) q = -127;
		binInt8[dataStart + i] = q;
		qNormSq += q * q;
	}
	const effectiveScale = qNormSq > 0 ? 1 / Math.sqrt(qNormSq) : 0;
	binView.setFloat32(rowOffset, effectiveScale, true);
}

function encodeIndexEntry(
	path: string,
	title: string,
	folder: string,
	mtime: number,
	ctime: number,
	folders: string[],
	folderIds: Map<string, number>
): CacheIndexEntry {
	const normalizedFolder = folder || "/";
	let folderId = folderIds.get(normalizedFolder);
	if (folderId === undefined) {
		folderId = folders.length;
		folders.push(normalizedFolder);
		folderIds.set(normalizedFolder, folderId);
	}
	const inferredPath = normalizedFolder === "/" ? `${title}.md` : `${normalizedFolder}/${title}.md`;
	if (path === inferredPath) {
		return [title, folderId, mtime, ctime];
	}
	return [title, folderId, mtime, ctime, path];
}

function decodeVectorRow(
	binView: DataView,
	binInt8: Int8Array,
	rowOffset: number,
	dim: number,
	precision: CachePrecision
): number[] {
	const out = new Array<number>(dim);
	if (precision === "float16") {
		for (let i = 0; i < dim; i++) {
			out[i] = float16ToFloat32(binView.getUint16(rowOffset + i * 2, true));
		}
		return out;
	}

	const scale = binView.getFloat32(rowOffset, true);
	if (scale === 0) {
		out.fill(0);
		return out;
	}
	const dataStart = rowOffset + 4;
	for (let i = 0; i < dim; i++) {
		out[i] = binInt8[dataStart + i] * scale;
	}
	return out;
}

function scoreNormalizedRow(
	normQuery: Float32Array,
	binView: DataView,
	binInt8: Int8Array,
	rowOffset: number,
	dim: number,
	precision: CachePrecision
): number {
	if (precision === "float16") {
		let dot = 0;
		for (let i = 0; i < dim; i++) {
			dot += float16ToFloat32(binView.getUint16(rowOffset + i * 2, true)) * normQuery[i];
		}
		return dot;
	}

	const scale = binView.getFloat32(rowOffset, true);
	if (scale === 0) return 0;
	const dataStart = rowOffset + 4;
	let sum = 0;
	for (let i = 0; i < dim; i++) {
		sum += binInt8[dataStart + i] * normQuery[i];
	}
	return sum * scale;
}

function insertTopK(hits: BinarySearchHit[], candidate: BinarySearchHit, topK: number): void {
	if (topK <= 0) return;
	if (hits.length === topK && candidate.similarity <= hits[topK - 1].similarity) {
		return;
	}
	let pos = hits.length;
	while (pos > 0 && candidate.similarity > hits[pos - 1].similarity) {
		pos--;
	}
	hits.splice(pos, 0, candidate);
	if (hits.length > topK) {
		hits.length = topK;
	}
}

export function buildEmbeddingProfileKey(settings: KnowledgeMapSettings): string {
	const maxChars = Math.max(50, Math.floor(settings.maxCharsPerNote || 600));
	const strategy = settings.embeddingStrategy === "single-pass" ? "single" : "pool";
	if (settings.embeddingMode === "local-path") {
		const normalizedPath = settings.localModelPath.trim().replace(/\\/g, "/").replace(/\/+$/, "");
		return `local-path::${normalizedPath}::${EMBEDDING_PASSAGE_VERSION}::mode=${strategy}::chars=${maxChars}::seq=${DEFAULT_LOCAL_MAX_SEQ_LEN}`;
	}
	const normalizedUrl = settings.apiBaseUrl.trim().replace(/\/+$/, "");
	const normalizedModel = settings.embeddingModelName.trim();
	return `openai-api::${normalizedUrl}::${normalizedModel}::${EMBEDDING_PASSAGE_VERSION}::mode=${strategy}::chars=${maxChars}`;
}

export function isValidEmbeddingVector(vector: unknown): vector is number[] {
	return (
		Array.isArray(vector) &&
		vector.length > 0 &&
		vector.every((v) => typeof v === "number" && Number.isFinite(v))
	);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCachePrecision(value: unknown): value is CachePrecision {
	return value === "int8" || value === "float16";
}

export class EmbeddingCacheManager {
	private app: App;
	private plugin: Plugin;
	private entries: Map<string, CacheEntryMeta> = new Map();
	private pendingVectors: Map<string, number[]> = new Map();
	private indexFilePath: string;
	private binFilePath: string;
	private legacyCacheFilePath: string;
	private profileKey: string | null = null;
	private dimension: number | null = null;
	private precision: CachePrecision;
	private defaultPrecision: CachePrecision;
	private binEntryCount = 0;
	private loaded = false;
	private dirty = false;

	constructor(app: App, plugin: Plugin, defaultPrecision: CachePrecision = "int8") {
		this.app = app;
		this.plugin = plugin;
		this.defaultPrecision = defaultPrecision;
		this.precision = defaultPrecision;
		const dir = this.plugin.manifest.dir;
		this.indexFilePath = `${dir}/cache.idx`;
		this.binFilePath = `${dir}/cache.bin`;
		this.legacyCacheFilePath = `${dir}/cache.json`;
	}

	private resetInMemoryState(): void {
		this.entries.clear();
		this.pendingVectors.clear();
		this.profileKey = null;
		this.dimension = null;
		this.precision = this.defaultPrecision;
		this.binEntryCount = 0;
		this.dirty = false;
	}

	async load(): Promise<void> {
		this.resetInMemoryState();

		try {
			const adapter = this.app.vault.adapter;
			const hasIndex = await adapter.exists(this.indexFilePath);
			const hasBin = await adapter.exists(this.binFilePath);

			if (hasIndex && hasBin) {
				const content = await adapter.read(this.indexFilePath);
				const parsed: unknown = JSON.parse(content);
				this.applyParsedIndex(parsed);
				if (this.entries.size > 0) {
					if (this.dimension === null || this.dimension <= 0) {
						console.warn("[Knowledge Map] Cache index missing valid dimension, resetting cache");
						this.resetInMemoryState();
						return;
					}
					const expectedBytes = this.binEntryCount * getRowByteLength(this.dimension, this.precision);
					const binValid = await this.verifyFileSize(this.binFilePath, expectedBytes);
					if (!binValid) {
						console.warn("[Knowledge Map] Cache binary size mismatch, resetting cache");
						this.resetInMemoryState();
						return;
					}
				}
				return;
			}

			if (await adapter.exists(this.legacyCacheFilePath)) {
				await this.migrateFromLegacyJson();
			}
		} catch (e) {
			console.warn("[Knowledge Map] Failed to load cache, initializing empty cache", e);
			this.resetInMemoryState();
		} finally {
			this.loaded = true;
		}
	}

	private applyParsedIndex(parsed: unknown): void {
		if (!isPlainObject(parsed) || parsed.version !== 3 || !Array.isArray(parsed.entries)) {
			return;
		}
		const precision: CachePrecision = isCachePrecision(parsed.precision)
			? parsed.precision
			: this.defaultPrecision;
		const dimension =
			typeof parsed.dimension === "number" &&
			Number.isInteger(parsed.dimension) &&
			parsed.dimension > 0
				? parsed.dimension
				: null;
		const profileKey = typeof parsed.profileKey === "string" ? parsed.profileKey : null;

		const folders = Array.isArray(parsed.folders)
			? parsed.folders.map((f) => (typeof f === "string" && f ? f : "/"))
			: null;

		let validCount = 0;
		for (let i = 0; i < parsed.entries.length; i++) {
			const rawRow: unknown = parsed.entries[i];
			if (!Array.isArray(rawRow) || rawRow.length < 4) continue;
			const row: unknown[] = rawRow;
			let path: string;
			let title: string;
			let folder: string;
			let mtime: number;
			let ctime: number;

			if (folders !== null && typeof row[1] === "number") {
				title = typeof row[0] === "string" ? row[0] : "";
				folder = folders[row[1]] ?? "/";
				mtime = typeof row[2] === "number" && Number.isFinite(row[2]) ? row[2] : 0;
				ctime = typeof row[3] === "number" && Number.isFinite(row[3]) ? row[3] : 0;
				path =
					typeof row[4] === "string" && row[4]
						? row[4]
						: folder === "/"
							? `${title}.md`
							: `${folder}/${title}.md`;
			} else {
				path = typeof row[0] === "string" ? row[0] : "";
				title = typeof row[1] === "string" ? row[1] : "";
				folder = typeof row[2] === "string" && row[2] ? row[2] : "/";
				mtime = typeof row[3] === "number" && Number.isFinite(row[3]) ? row[3] : 0;
				ctime = typeof row[4] === "number" && Number.isFinite(row[4]) ? row[4] : 0;
			}
			if (!path) continue;

			this.entries.set(path, {
				path,
				title,
				folder,
				mtime,
				ctime,
				binIndex: i,
			});
			validCount++;
		}

		this.profileKey = profileKey;
		this.dimension = validCount > 0 ? dimension : null;
		this.precision = precision;
		this.binEntryCount = parsed.entries.length;
	}

	private async verifyFileSize(path: string, expectedBytes: number): Promise<boolean> {
		const adapter = this.app.vault.adapter;
		if (typeof adapter.stat === "function") {
			const info = await adapter.stat(path);
			if (info && typeof info.size === "number") {
				return info.size === expectedBytes;
			}
		}
		const buf = await adapter.readBinary(path);
		return buf.byteLength === expectedBytes;
	}

	private async migrateFromLegacyJson(): Promise<void> {
		const adapter = this.app.vault.adapter;
		const content = await adapter.read(this.legacyCacheFilePath);
		const parsed: unknown = JSON.parse(content);
		if (!isPlainObject(parsed)) {
			return;
		}

		let profileKey: string | null = null;
		let expectedDim: number | null = null;
		let rawEntries: Record<string, unknown>;

		if (parsed.version === 2 && isPlainObject(parsed.entries)) {
			profileKey = typeof parsed.profileKey === "string" ? parsed.profileKey : null;
			expectedDim =
				typeof parsed.dimension === "number" &&
				Number.isInteger(parsed.dimension) &&
				parsed.dimension > 0
					? parsed.dimension
					: null;
			rawEntries = parsed.entries;
		} else {
			rawEntries = parsed;
		}

		const validItems: CachedEmbedding[] = [];
		for (const [key, value] of Object.entries(rawEntries)) {
			if (!isPlainObject(value) || !isValidEmbeddingVector(value.vector)) continue;
			if (expectedDim === null) {
				expectedDim = value.vector.length;
			} else if (value.vector.length !== expectedDim) {
				continue;
			}
			const path = typeof value.path === "string" && value.path ? value.path : key;
			const title = typeof value.title === "string" ? value.title : "";
			const folder = typeof value.folder === "string" && value.folder ? value.folder : "/";
			const mtime = typeof value.mtime === "number" && Number.isFinite(value.mtime) ? value.mtime : 0;
			const ctime = typeof value.ctime === "number" && Number.isFinite(value.ctime) ? value.ctime : 0;
			validItems.push({ path, title, folder, mtime, ctime, vector: value.vector });
		}

		if (validItems.length === 0 || expectedDim === null) {
			return;
		}

		const targetPrecision = this.defaultPrecision;
		const rowBytes = getRowByteLength(expectedDim, targetPrecision);
		const binBuffer = new ArrayBuffer(validItems.length * rowBytes);
		const binView = new DataView(binBuffer);
		const binInt8 = new Int8Array(binBuffer);
		const folders: string[] = [];
		const folderIds = new Map<string, number>();
		const indexEntries: CacheIndexEntry[] = new Array<CacheIndexEntry>(validItems.length);
		const nextMetaMap = new Map<string, CacheEntryMeta>();

		for (let i = 0; i < validItems.length; i++) {
			const item = validItems[i];
			const folder = item.folder || "/";
			const ctime = item.ctime || 0;
			encodeVectorRow(item.vector, targetPrecision, binView, binInt8, i * rowBytes);
			indexEntries[i] = encodeIndexEntry(
				item.path,
				item.title,
				folder,
				item.mtime,
				ctime,
				folders,
				folderIds
			);
			nextMetaMap.set(item.path, {
				path: item.path,
				title: item.title,
				folder,
				mtime: item.mtime,
				ctime,
				binIndex: i,
			});
		}

		const indexPayload: EmbeddingCacheIndex = {
			version: 3,
			profileKey,
			dimension: expectedDim,
			precision: targetPrecision,
			folders,
			entries: indexEntries,
		};
		const indexJson = JSON.stringify(indexPayload);

		await adapter.writeBinary(this.binFilePath, binBuffer);
		await adapter.write(this.indexFilePath, indexJson);

		const binVerified = await this.verifyFileSize(this.binFilePath, binBuffer.byteLength);
		const idxExists = await adapter.exists(this.indexFilePath);
		if (!binVerified || !idxExists) {
			throw new Error("Binary cache migration verification failed");
		}
		const idxText = await adapter.read(this.indexFilePath);
		const idxCheck: unknown = JSON.parse(idxText);
		if (
			!isPlainObject(idxCheck) ||
			idxCheck.version !== 3 ||
			!Array.isArray(idxCheck.entries) ||
			idxCheck.entries.length !== validItems.length
		) {
			throw new Error("Binary cache index verification failed");
		}

		await adapter.remove(this.legacyCacheFilePath);

		this.entries = nextMetaMap;
		this.pendingVectors.clear();
		this.profileKey = profileKey;
		this.dimension = expectedDim;
		this.precision = targetPrecision;
		this.binEntryCount = validItems.length;
		this.dirty = false;
	}

	isLoaded(): boolean {
		return this.loaded;
	}

	unload(): void {
		this.entries.clear();
		this.pendingVectors.clear();
		this.profileKey = null;
		this.dimension = null;
		this.binEntryCount = 0;
		this.dirty = false;
		this.loaded = false;
	}

	releaseVectors(): void {
		return;
	}

	async save(targetPrecision?: CachePrecision): Promise<void> {
		const adapter = this.app.vault.adapter;
		const nextPrecision = targetPrecision ?? this.precision;
		this.defaultPrecision = nextPrecision;

		try {
			if (this.entries.size === 0 || this.dimension === null) {
				this.pendingVectors.clear();
				this.binEntryCount = 0;
				this.precision = nextPrecision;
				this.dirty = false;
				if (await adapter.exists(this.indexFilePath)) {
					await adapter.remove(this.indexFilePath);
				}
				if (await adapter.exists(this.binFilePath)) {
					await adapter.remove(this.binFilePath);
				}
				return;
			}

			const dim = this.dimension;
			const oldPrecision = this.precision;
			const oldRowBytes = getRowByteLength(dim, oldPrecision);
			const newRowBytes = getRowByteLength(dim, nextPrecision);

			let needsOldBin = false;
			for (const meta of this.entries.values()) {
				if (!this.pendingVectors.has(meta.path) && meta.binIndex >= 0 && meta.binIndex < this.binEntryCount) {
					needsOldBin = true;
					break;
				}
			}

			let oldBinBuffer: ArrayBuffer | null = null;
			let oldBinView: DataView | null = null;
			let oldBinBytes: Uint8Array | null = null;
			let oldBinInt8: Int8Array | null = null;

			if (needsOldBin) {
				if (await adapter.exists(this.binFilePath)) {
					const loaded = await adapter.readBinary(this.binFilePath);
					if (loaded.byteLength === this.binEntryCount * oldRowBytes) {
						oldBinBuffer = loaded;
						oldBinView = new DataView(loaded);
						oldBinBytes = new Uint8Array(loaded);
						oldBinInt8 = new Int8Array(loaded);
					} else {
						console.warn("[Knowledge Map] Existing cache binary size mismatch during save; dropping unbacked entries");
					}
				} else {
					console.warn("[Knowledge Map] Existing cache binary missing during save; dropping unbacked entries");
				}
			}

			const keptMetas: CacheEntryMeta[] = [];
			for (const meta of this.entries.values()) {
				const hasPending = this.pendingVectors.has(meta.path);
				const hasOld =
					oldBinBuffer !== null &&
					meta.binIndex >= 0 &&
					meta.binIndex < this.binEntryCount;
				if (hasPending || hasOld) {
					keptMetas.push(meta);
				}
			}

			if (keptMetas.length === 0) {
				this.entries.clear();
				this.pendingVectors.clear();
				this.dimension = null;
				this.binEntryCount = 0;
				this.precision = nextPrecision;
				this.dirty = false;
				if (await adapter.exists(this.indexFilePath)) {
					await adapter.remove(this.indexFilePath);
				}
				if (await adapter.exists(this.binFilePath)) {
					await adapter.remove(this.binFilePath);
				}
				return;
			}

			const newBinBuffer = new ArrayBuffer(keptMetas.length * newRowBytes);
			const newBinView = new DataView(newBinBuffer);
			const newBinBytes = new Uint8Array(newBinBuffer);
			const newBinInt8 = new Int8Array(newBinBuffer);
			const folders: string[] = [];
			const folderIds = new Map<string, number>();
			const indexEntries: CacheIndexEntry[] = new Array<CacheIndexEntry>(keptMetas.length);
			const nextMetaMap = new Map<string, CacheEntryMeta>();

			for (let outIdx = 0; outIdx < keptMetas.length; outIdx++) {
				const meta = keptMetas[outIdx];
				const dstOffset = outIdx * newRowBytes;
				const pending = this.pendingVectors.get(meta.path);

				if (pending) {
					encodeVectorRow(pending, nextPrecision, newBinView, newBinInt8, dstOffset);
				} else if (oldBinBytes && oldBinView && oldBinInt8) {
					const srcOffset = meta.binIndex * oldRowBytes;
					if (nextPrecision === oldPrecision) {
						newBinBytes.set(
							oldBinBytes.subarray(srcOffset, srcOffset + oldRowBytes),
							dstOffset
						);
					} else {
						const decoded = decodeVectorRow(oldBinView, oldBinInt8, srcOffset, dim, oldPrecision);
						encodeVectorRow(decoded, nextPrecision, newBinView, newBinInt8, dstOffset);
					}
				}

				indexEntries[outIdx] = encodeIndexEntry(
					meta.path,
					meta.title,
					meta.folder,
					meta.mtime,
					meta.ctime,
					folders,
					folderIds
				);
				nextMetaMap.set(meta.path, {
					path: meta.path,
					title: meta.title,
					folder: meta.folder,
					mtime: meta.mtime,
					ctime: meta.ctime,
					binIndex: outIdx,
				});
			}

			const indexPayload: EmbeddingCacheIndex = {
				version: 3,
				profileKey: this.profileKey,
				dimension: dim,
				precision: nextPrecision,
				folders,
				entries: indexEntries,
			};

			await adapter.writeBinary(this.binFilePath, newBinBuffer);
			await adapter.write(this.indexFilePath, JSON.stringify(indexPayload));

			this.entries = nextMetaMap;
			this.pendingVectors.clear();
			this.binEntryCount = keptMetas.length;
			this.precision = nextPrecision;
			this.dirty = false;
		} catch (e) {
			console.error("[Knowledge Map] Failed to save cache", e);
			throw e;
		}
	}

	async streamSearch(
		queryVector: number[],
		validPaths: Set<string> | null,
		topK = 8
	): Promise<BinarySearchResult> {
		if (!isValidEmbeddingVector(queryVector)) {
			return { hits: [], comparedCount: 0, dimensionMismatch: true };
		}
		if (this.entries.size === 0 || this.dimension === null) {
			return { hits: [], comparedCount: 0, dimensionMismatch: false };
		}
		if (queryVector.length !== this.dimension) {
			return { hits: [], comparedCount: 0, dimensionMismatch: true };
		}

		const dim = this.dimension;
		const normQuery = normalizeVector(queryVector);
		const hits: BinarySearchHit[] = [];
		let comparedCount = 0;

		const diskEntries: CacheEntryMeta[] = [];
		for (const meta of this.entries.values()) {
			if (validPaths !== null && !validPaths.has(meta.path)) continue;
			const pending = this.pendingVectors.get(meta.path);
			if (pending) {
				if (pending.length !== dim) {
					return { hits: [], comparedCount, dimensionMismatch: true };
				}
				const normDoc = normalizeVector(pending);
				let dot = 0;
				for (let i = 0; i < dim; i++) {
					dot += normDoc[i] * normQuery[i];
				}
				comparedCount++;
				insertTopK(
					hits,
					{ path: meta.path, title: meta.title, folder: meta.folder, similarity: dot },
					topK
				);
			} else if (meta.binIndex >= 0 && meta.binIndex < this.binEntryCount) {
				diskEntries.push(meta);
			}
		}

		if (diskEntries.length > 0) {
			const adapter = this.app.vault.adapter;
			if (!(await adapter.exists(this.binFilePath))) {
				return { hits, comparedCount, dimensionMismatch: true };
			}
			const precision = this.precision;
			const rowBytes = getRowByteLength(dim, precision);
			const binBuffer = await adapter.readBinary(this.binFilePath);
			if (binBuffer.byteLength !== this.binEntryCount * rowBytes) {
				return { hits, comparedCount, dimensionMismatch: true };
			}
			const binView = new DataView(binBuffer);
			const binInt8 = new Int8Array(binBuffer);

			for (let i = 0; i < diskEntries.length; i++) {
				const meta = diskEntries[i];
				const sim = scoreNormalizedRow(
					normQuery,
					binView,
					binInt8,
					meta.binIndex * rowBytes,
					dim,
					precision
				);
				comparedCount++;
				insertTopK(
					hits,
					{ path: meta.path, title: meta.title, folder: meta.folder, similarity: sim },
					topK
				);
			}
		}

		return { hits, comparedCount, dimensionMismatch: false };
	}

	async loadVectorsForCompute(allowedPaths?: Set<string>): Promise<CachedEmbedding[]> {
		if (this.entries.size === 0 || this.dimension === null) {
			return [];
		}

		const dim = this.dimension;
		const precision = this.precision;
		const rowBytes = getRowByteLength(dim, precision);
		const requested: CacheEntryMeta[] = [];
		let needsDiskRead = false;

		for (const meta of this.entries.values()) {
			if (allowedPaths !== undefined && !allowedPaths.has(meta.path)) continue;
			requested.push(meta);
			if (!this.pendingVectors.has(meta.path) && meta.binIndex >= 0 && meta.binIndex < this.binEntryCount) {
				needsDiskRead = true;
			}
		}

		let binView: DataView | null = null;
		let binInt8: Int8Array | null = null;
		if (needsDiskRead) {
			const adapter = this.app.vault.adapter;
			if (await adapter.exists(this.binFilePath)) {
				const binBuffer = await adapter.readBinary(this.binFilePath);
				if (binBuffer.byteLength === this.binEntryCount * rowBytes) {
					binView = new DataView(binBuffer);
					binInt8 = new Int8Array(binBuffer);
				}
			}
		}

		const result: CachedEmbedding[] = [];
		for (let i = 0; i < requested.length; i++) {
			const meta = requested[i];
			const pending = this.pendingVectors.get(meta.path);
			let vector: number[] | null = null;
			if (pending) {
				vector = pending.slice();
			} else if (binView && binInt8 && meta.binIndex >= 0 && meta.binIndex < this.binEntryCount) {
				vector = decodeVectorRow(binView, binInt8, meta.binIndex * rowBytes, dim, precision);
			}
			if (vector) {
				result.push({
					path: meta.path,
					title: meta.title,
					folder: meta.folder,
					mtime: meta.mtime,
					ctime: meta.ctime,
					vector,
				});
			}
		}

		return result;
	}

	getProfileKey(): string | null {
		return this.profileKey;
	}

	getDimension(): number | null {
		return this.dimension;
	}

	getPrecision(): CachePrecision {
		return this.precision;
	}

	setDefaultPrecision(precision: CachePrecision): void {
		this.defaultPrecision = precision;
	}

	isDirty(): boolean {
		return this.dirty;
	}

	getMeta(path: string): CacheEntryMeta | undefined {
		return this.entries.get(path);
	}

	resetForProfile(profileKey: string): void {
		this.entries.clear();
		this.pendingVectors.clear();
		this.profileKey = profileKey;
		this.dimension = null;
		this.binEntryCount = 0;
		this.dirty = true;
	}

	ensureProfile(profileKey: string): CacheProfileCheckResult {
		const previousCount = this.entries.size;
		if (previousCount === 0) {
			this.profileKey = profileKey;
			this.dimension = null;
			this.binEntryCount = 0;
			return { reset: false, previousCount: 0 };
		}
		if (this.profileKey === null) {
			this.resetForProfile(profileKey);
			return { reset: true, previousCount, reason: "legacy" };
		}
		if (this.profileKey !== profileKey) {
			this.resetForProfile(profileKey);
			return { reset: true, previousCount, reason: "profile-changed" };
		}
		if (this.dimension === null || this.dimension <= 0) {
			this.resetForProfile(profileKey);
			return { reset: true, previousCount, reason: "mixed-dimensions" };
		}
		return { reset: false, previousCount };
	}

	set(path: string, item: CachedEmbedding): void {
		if (!isValidEmbeddingVector(item.vector)) {
			throw new Error(`Invalid embedding vector for ${path}`);
		}
		if (this.dimension === null) {
			this.dimension = item.vector.length;
		} else if (item.vector.length !== this.dimension) {
			throw new Error(
				`Embedding dimension mismatch for ${path}: expected ${this.dimension}, got ${item.vector.length}`
			);
		}
		this.entries.set(path, {
			path,
			title: item.title,
			folder: item.folder || "/",
			mtime: item.mtime,
			ctime: item.ctime || 0,
			binIndex: -1,
		});
		this.pendingVectors.set(path, item.vector);
		this.dirty = true;
	}

	hasValid(path: string, mtime: number, profileKey?: string): boolean {
		if (profileKey !== undefined && this.profileKey !== profileKey) return false;
		const meta = this.entries.get(path);
		if (!meta || meta.mtime !== mtime) return false;
		if (this.pendingVectors.has(path)) return true;
		return (
			meta.binIndex >= 0 &&
			meta.binIndex < this.binEntryCount &&
			this.dimension !== null &&
			this.dimension > 0
		);
	}

	pruneMissingPaths(existingPaths: Set<string>): number {
		let deleted = 0;
		for (const path of Array.from(this.entries.keys())) {
			if (!existingPaths.has(path)) {
				this.entries.delete(path);
				this.pendingVectors.delete(path);
				deleted++;
			}
		}
		if (deleted > 0) {
			this.dirty = true;
		}
		if (this.entries.size === 0) {
			this.dimension = null;
			this.binEntryCount = 0;
		}
		return deleted;
	}

	remove(path: string): void {
		const existed = this.entries.delete(path);
		this.pendingVectors.delete(path);
		if (existed) {
			this.dirty = true;
		}
		if (this.entries.size === 0) {
			this.dimension = null;
			this.binEntryCount = 0;
		}
	}

	async clear(): Promise<void> {
		this.entries.clear();
		this.pendingVectors.clear();
		this.profileKey = null;
		this.dimension = null;
		this.binEntryCount = 0;
		this.dirty = false;
		const adapter = this.app.vault.adapter;
		if (await adapter.exists(this.indexFilePath)) {
			await adapter.remove(this.indexFilePath);
		}
		if (await adapter.exists(this.binFilePath)) {
			await adapter.remove(this.binFilePath);
		}
		if (await adapter.exists(this.legacyCacheFilePath)) {
			await adapter.remove(this.legacyCacheFilePath);
		}
	}

	size(): number {
		return this.entries.size;
	}
}
