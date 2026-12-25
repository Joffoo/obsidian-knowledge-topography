import { App, TFile } from "obsidian";
import { NoteItem, KnowledgeMapSettings } from "../types";

export interface NoteMetadata {
	file: TFile;
	path: string;
	title: string;
	folder: string;
	mtime: number;
	ctime: number;
	size: number;
	tags: string[];
}

export function resolveNoteTimestamp(app: App, file: TFile, yamlField?: string): number {
	const field = yamlField?.trim();
	if (field) {
		const fileCache = app.metadataCache.getFileCache(file);
		const rawVal: unknown = fileCache?.frontmatter?.[field];
		if (rawVal !== undefined && rawVal !== null) {
			if (typeof rawVal === "number") {
				const ms = rawVal < 10000000000 ? rawVal * 1000 : rawVal;
				if (ms > 0) return ms;
			}
			const parsed = Date.parse(String(rawVal).trim());
			if (!isNaN(parsed) && parsed > 0) {
				return parsed;
			}
		}
	}

	const statCtime = file.stat?.ctime ?? 0;
	const statMtime = file.stat?.mtime ?? 0;
	return statCtime > 0 ? statCtime : (statMtime || Date.now());
}

export interface NoteReadError {
	path: string;
	reason: string;
}

export class VaultIndexer {
	private app: App;
	private settings: KnowledgeMapSettings;
	private lastReadErrors: NoteReadError[] = [];

	constructor(app: App, settings: KnowledgeMapSettings) {
		this.app = app;
		this.settings = settings;
	}

	updateSettings(settings: KnowledgeMapSettings): void {
		this.settings = settings;
	}

	getLastReadErrors(): ReadonlyArray<NoteReadError> {
		return this.lastReadErrors;
	}

	scanMetadata(
		onProgress?: (current: number, total: number, message: string) => void
	): NoteMetadata[] {
		const files = this.app.vault.getMarkdownFiles();
		const excludedList = this.parseExcludedFolders();
		const result: NoteMetadata[] = [];
		const total = files.length;

		for (let i = 0; i < total; i++) {
			const file = files[i];

			if (onProgress && (i % 200 === 0 || i === total - 1)) {
				onProgress(i + 1, total, `正在扫描笔记元数据 (${i + 1}/${total}): ${file.basename}`);
			}

			if (this.isExcluded(file.path, excludedList)) {
				continue;
			}

			const folderName = file.parent && file.parent.path ? file.parent.path : "/";
			const ctime = resolveNoteTimestamp(this.app, file, this.settings.timeFrontmatterKey);
			const tags = this.extractTagsFromCache(file);

			result.push({
				file,
				path: file.path,
				title: file.basename,
				folder: folderName,
				mtime: file.stat?.mtime ?? 0,
				ctime,
				size: file.stat?.size ?? 0,
				tags,
			});
		}

		if (onProgress) {
			onProgress(total, total, `元数据扫描完成，共发现 ${result.length} 篇候选笔记`);
		}

		return result;
	}

	async extractSnippetForFile(file: TFile): Promise<string> {
		const text = await this.app.vault.read(file);
		const cleanContent = this.cleanMarkdown(text);
		return cleanContent.slice(0, this.settings.maxCharsPerNote);
	}

	async readSnippetsForNotes(
		notes: NoteMetadata[],
		onProgress?: (current: number, total: number, message: string) => void,
		onFileError?: (path: string, err: unknown) => void
	): Promise<NoteItem[]> {
		const result: NoteItem[] = [];
		const total = notes.length;
		this.lastReadErrors = [];

		for (let i = 0; i < total; i++) {
			const meta = notes[i];

			if (onProgress && (i % 10 === 0 || i === total - 1)) {
				onProgress(i + 1, total, `正在读取与清洗笔记 (${i + 1}/${total}): ${meta.title}`);
			}

			let snippet = "";
			try {
				snippet = await this.extractSnippetForFile(meta.file);
			} catch (err: unknown) {
				const reason = err instanceof Error ? err.message : String(err);
				this.lastReadErrors.push({ path: meta.path, reason });
				onFileError?.(meta.path, err);
				console.warn("[Knowledge Map] 跳过不可读笔记:", meta.path, err);
				continue;
			}

			if (snippet.trim().length === 0) {
				continue;
			}

			result.push({
				path: meta.path,
				title: meta.title,
				folder: meta.folder,
				mtime: meta.mtime,
				ctime: meta.ctime,
				size: meta.size,
				contentSnippet: snippet,
				tags: meta.tags,
			});
		}

		if (onProgress && total > 0) {
			onProgress(total, total, `笔记读取完成，共筛选出 ${result.length} 篇有效笔记`);
		}

		return result;
	}

	async scanNotes(
		onProgress?: (current: number, total: number, message: string) => void
	): Promise<NoteItem[]> {
		const metas = this.scanMetadata();
		return await this.readSnippetsForNotes(metas, onProgress);
	}

	async extractNoteMetadata(file: TFile): Promise<{ tags: string[]; snippet: string }> {
		let snippet = "";
		try {
			snippet = await this.extractSnippetForFile(file);
		} catch (err: unknown) {
			console.warn("[Knowledge Map] 读取代表笔记摘要失败，已降级为空摘要:", file.path, err);
		}
		const tags = this.extractTagsFromCache(file);
		return { tags, snippet };
	}

	private extractTagsFromCache(file: TFile): string[] {
		const fileCache = this.app.metadataCache.getFileCache(file);
		const rawTags: string[] = [];
		if (fileCache?.tags) {
			for (const t of fileCache.tags) {
				if (t.tag) rawTags.push(t.tag);
			}
		}
		if (fileCache?.frontmatter?.tags) {
			const fmTags: unknown = fileCache.frontmatter.tags;
			if (Array.isArray(fmTags)) {
				for (const t of fmTags) rawTags.push(String(t));
			} else if (typeof fmTags === "string") {
				for (const t of fmTags.split(/[\s,]+/)) if (t.trim()) rawTags.push(t.trim());
			}
		}
		return Array.from(
			new Set(rawTags.map((t) => t.replace(/^#/, "").trim()))
		).filter((t) => t.length > 0).slice(0, 5);
	}

	private parseExcludedFolders(): string[] {
		return this.settings.excludedFolders
			.split(/[,，\n\r]+/)
			.map((s) => s.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))
			.filter((s) => s.length > 0);
	}

	private isExcluded(path: string, excludedList: string[]): boolean {
		const cleanPath = path.replace(/\\/g, "/").replace(/^\/+/, "");
		for (const ex of excludedList) {
			if (!ex) continue;
			if (cleanPath === ex || cleanPath.startsWith(ex + "/") || cleanPath.includes("/" + ex + "/")) {
				return true;
			}
		}
		return false;
	}

	private cleanMarkdown(raw: string): string {
		let text = raw;

		if (text.startsWith("---")) {
			const endIdx = text.indexOf("\n---", 3);
			if (endIdx !== -1) {
				text = text.slice(endIdx + 4);
			}
		}

		text = text.replace(/```[\s\S]*?```/g, " ");
		text = text.replace(/`[^`]+`/g, " ");
		text = text.replace(/!\[\[.*?\]\]/g, " ");
		text = text.replace(/!\[.*?\]\(.*?\)/g, " ");
		text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
		text = text.replace(/\[\[([^\]]+)\]\]/g, "$1");
		text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
		text = text.replace(/^#+\s+/gm, " ");
		text = text.replace(/\s+/g, " ").trim();

		return text;
	}
}
