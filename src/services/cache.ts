import { App, Plugin } from "obsidian";
import { CachedEmbedding, EmbeddingCacheStore, KnowledgeMapSettings } from "../types";

export interface CacheProfileCheckResult {
	reset: boolean;
	previousCount: number;
	reason?: "legacy" | "profile-changed" | "mixed-dimensions";
}

export function buildEmbeddingProfileKey(settings: KnowledgeMapSettings): string {
	if (settings.embeddingMode === "local-path") {
		const normalizedPath = settings.localModelPath.trim().replace(/\\/g, "/").replace(/\/+$/, "");
		return `local-path::${normalizedPath}`;
	}
	const normalizedUrl = settings.apiBaseUrl.trim().replace(/\/+$/, "");
	const normalizedModel = settings.embeddingModelName.trim();
	return `openai-api::${normalizedUrl}::${normalizedModel}`;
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

export class EmbeddingCacheManager {
	private app: App;
	private plugin: Plugin;
	private cache: Map<string, CachedEmbedding> = new Map();
	private cacheFilePath: string;
	private profileKey: string | null = null;
	private dimension: number | null = null;

	constructor(app: App, plugin: Plugin) {
		this.app = app;
		this.plugin = plugin;
		this.cacheFilePath = `${this.plugin.manifest.dir}/cache.json`;
	}

	async load(): Promise<void> {
		try {
			if (await this.app.vault.adapter.exists(this.cacheFilePath)) {
				const content = await this.app.vault.adapter.read(this.cacheFilePath);
				const parsed: unknown = JSON.parse(content);
				this.cache.clear();
				this.profileKey = null;
				this.dimension = null;
				if (!isPlainObject(parsed)) {
					return;
				}
				if (parsed.version === 2 && isPlainObject(parsed.entries)) {
					this.profileKey = typeof parsed.profileKey === "string" ? parsed.profileKey : null;
					this.dimension =
						typeof parsed.dimension === "number" && Number.isFinite(parsed.dimension) && parsed.dimension > 0
							? parsed.dimension
							: null;
					for (const [k, v] of Object.entries(parsed.entries)) {
						if (isPlainObject(v) && isValidEmbeddingVector(v.vector)) {
							this.cache.set(k, v as unknown as CachedEmbedding);
						}
					}
					return;
				}
				for (const [k, v] of Object.entries(parsed)) {
					if (isPlainObject(v) && isValidEmbeddingVector(v.vector)) {
						this.cache.set(k, v as unknown as CachedEmbedding);
					}
				}
			}
		} catch (e) {
			console.warn("[Knowledge Map] Failed to load cache, initializing empty cache", e);
			this.cache.clear();
			this.profileKey = null;
			this.dimension = null;
		}
	}

	async save(): Promise<void> {
		try {
			const entries: Record<string, CachedEmbedding> = {};
			for (const [k, v] of this.cache.entries()) {
				entries[k] = v;
			}
			const payload: EmbeddingCacheStore = {
				version: 2,
				profileKey: this.profileKey,
				dimension: this.dimension,
				entries,
			};
			await this.app.vault.adapter.write(this.cacheFilePath, JSON.stringify(payload));
		} catch (e) {
			console.error("[Knowledge Map] Failed to save cache", e);
		}
	}

	getProfileKey(): string | null {
		return this.profileKey;
	}

	getDimension(): number | null {
		return this.dimension;
	}

	resetForProfile(profileKey: string): void {
		this.cache.clear();
		this.profileKey = profileKey;
		this.dimension = null;
	}

	ensureProfile(profileKey: string): CacheProfileCheckResult {
		const previousCount = this.cache.size;
		if (previousCount === 0) {
			this.profileKey = profileKey;
			this.dimension = null;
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
		let expectedDim = this.dimension;
		for (const item of this.cache.values()) {
			if (!isValidEmbeddingVector(item.vector)) {
				this.resetForProfile(profileKey);
				return { reset: true, previousCount, reason: "mixed-dimensions" };
			}
			if (expectedDim === null) {
				expectedDim = item.vector.length;
			} else if (item.vector.length !== expectedDim) {
				this.resetForProfile(profileKey);
				return { reset: true, previousCount, reason: "mixed-dimensions" };
			}
		}
		this.dimension = expectedDim;
		return { reset: false, previousCount };
	}

	get(path: string): CachedEmbedding | undefined {
		return this.cache.get(path);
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
		this.cache.set(path, item);
	}

	hasValid(path: string, mtime: number, profileKey?: string): boolean {
		if (profileKey !== undefined && this.profileKey !== profileKey) return false;
		const item = this.cache.get(path);
		if (!item) return false;
		if (item.mtime !== mtime || !isValidEmbeddingVector(item.vector)) return false;
		if (this.dimension !== null && item.vector.length !== this.dimension) return false;
		return true;
	}

	pruneMissingPaths(existingPaths: Set<string>): number {
		let deleted = 0;
		for (const path of Array.from(this.cache.keys())) {
			if (!existingPaths.has(path)) {
				this.cache.delete(path);
				deleted++;
			}
		}
		if (this.cache.size === 0) {
			this.dimension = null;
		}
		return deleted;
	}

	remove(path: string): void {
		this.cache.delete(path);
		if (this.cache.size === 0) {
			this.dimension = null;
		}
	}

	async clear(): Promise<void> {
		this.cache.clear();
		this.profileKey = null;
		this.dimension = null;
		if (await this.app.vault.adapter.exists(this.cacheFilePath)) {
			await this.app.vault.adapter.remove(this.cacheFilePath);
		}
	}

	size(): number {
		return this.cache.size;
	}

	getAll(): CachedEmbedding[] {
		return Array.from(this.cache.values());
	}
}
