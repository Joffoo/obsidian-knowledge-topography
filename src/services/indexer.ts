import { App, TFile } from "obsidian";
import { EmbeddingSegment, EmbeddingStrategy, NoteItem, KnowledgeMapSettings } from "../types";

export const EMBEDDING_PASSAGE_VERSION = "v2-hchunk4";

const CODE_STOPWORDS = new Set([
	"const", "let", "var", "function", "return", "export", "import", "from", "default",
	"class", "extends", "new", "this", "super", "true", "false", "null", "undefined",
	"if", "else", "for", "while", "switch", "case", "break", "continue", "try", "catch",
	"finally", "throw", "async", "await", "def", "self", "none", "pass", "lambda",
	"print", "echo", "set", "get", "int", "float", "str", "bool", "void", "public",
	"private", "static", "final", "string", "number", "boolean", "object", "array",
	"type", "interface", "enum", "struct", "impl", "pub", "mut", "use", "mod", "fn",
	"in", "of", "and", "or", "not", "is", "as", "to", "do", "with", "yield", "elif",
]);

interface ExtractedHeading {
	level: number;
	text: string;
}

export interface NoteEmbeddingPayload {
	contentSnippet: string;
	embeddingSegments: EmbeddingSegment[];
}

export function parseFrontmatterBlock(raw: string): { frontmatter: string; body: string } {
	const match = raw.match(/^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/);
	if (!match) {
		return { frontmatter: "", body: raw };
	}
	return {
		frontmatter: match[1] ?? "",
		body: raw.slice(match[0].length),
	};
}

export function summarizeCodeBlock(langRaw: string, codeBody: string): string {
	const lang = (langRaw || "code").trim().split(/\s+/)[0].replace(/[^A-Za-z0-9_+#.-]/g, "").slice(0, 16) || "code";
	const lines = codeBody.split(/\r?\n/);
	const meaningfulLines: string[] = [];
	const identifiers: string[] = [];
	const seenIds = new Set<string>();

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (/^(\/\/|#|\/\*|\*|\*\/|<!--|--|;)/.test(trimmed)) continue;
		if (meaningfulLines.length < 2) {
			meaningfulLines.push(trimmed.replace(/\s+/g, " "));
		}
		const idMatches = trimmed.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || [];
		for (const id of idMatches) {
			const lower = id.toLowerCase();
			if (CODE_STOPWORDS.has(lower) || seenIds.has(lower)) continue;
			seenIds.add(lower);
			identifiers.push(id);
			if (identifiers.length >= 10) break;
		}
		if (identifiers.length >= 10 && meaningfulLines.length >= 2) break;
	}

	let detail = "";
	if (identifiers.length > 0) {
		detail = identifiers.join(" ");
	}
	if (meaningfulLines.length > 0) {
		const firstLine = meaningfulLines[0].slice(0, 72);
		detail = detail ? `${firstLine} | ${detail}` : firstLine;
	}
	const combined = detail ? `[code:${lang} ${detail}]` : `[code:${lang}]`;
	return combined.length > 120 ? `${combined.slice(0, 119)}]` : combined;
}

export function stripInlineMarkdown(line: string): string {
	let s = line;
	s = s.replace(/!\[\[[^\]]*\]\]/g, " ");
	s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
	s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
	s = s.replace(/\[\[([^\]]+)#([^\]]+)\]\]/g, "$1 $2");
	s = s.replace(/\[\[([^\]]+)\]\]/g, "$1");
	s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
	s = s.replace(/`([^`]+)`/g, "$1");
	s = s.replace(/https?:\/\/\S+/g, " ");
	s = s.replace(/\*\*|__|~~|==/g, "");
	s = s.replace(/(^|\s)\*(\S[^*]*?)\*(\s|$|[,.!?;:，。！？；：])/g, "$1$2$3");
	s = s.replace(/<[^>]+>/g, " ");
	s = s.replace(/\s+/g, " ").trim();
	return s;
}

export function cleanBodyEnhanced(raw: string): { lines: string[]; headings: ExtractedHeading[] } {
	const { body } = parseFrontmatterBlock(raw);
	let text = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	text = text.replace(/%%[\s\S]*?%%/g, "\n");
	text = text.replace(/<!--[\s\S]*?-->/g, "\n");

	const stubPlaceholders: string[] = [];
	const fenceRe = /(^|\n)(```+|~~~+)([^\n]*)\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;
	text = text.replace(fenceRe, (_match: string, lead: string, _fence: string, info: string, codeBody: string) => {
		const stub = summarizeCodeBlock(info, codeBody);
		const idx = stubPlaceholders.length;
		stubPlaceholders.push(stub);
		return `${lead}\u0000CODE${idx}\u0000\n`;
	});

	const lines = text.split("\n");
	const outLines: string[] = [];
	const headings: ExtractedHeading[] = [];
	const seenHeadings = new Set<string>();

	for (const rawLine of lines) {
		const trimmed = rawLine.trim();
		if (!trimmed) {
			outLines.push("");
			continue;
		}
		if (/^(\*\*\*+|---+|___+)$/.test(trimmed)) {
			continue;
		}
		if (/^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed)) {
			continue;
		}

		const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
		if (headingMatch) {
			const level = headingMatch[1].length;
			const hText = stripInlineMarkdown(headingMatch[2]).replace(/\s+#+$/, "").trim();
			if (hText.length > 0) {
				if (level <= 3) {
					const normKey = hText.toLowerCase();
					if (!seenHeadings.has(normKey)) {
						seenHeadings.add(normKey);
						headings.push({ level, text: hText });
					}
				}
				outLines.push(`\u0000H${level}\u0000${hText}`);
			}
			continue;
		}

		let line = rawLine;
		line = line.replace(/^\s*(?:>\s*)+\[![^\]]+\][+-]?\s*/, "");
		line = line.replace(/^\s*(?:>\s*)+/, "");
		if (line.includes("|") && /^\|?.*\|.*\|?$/.test(line.trim())) {
			const cells = line.split("|").map((c) => c.trim()).filter((c) => c.length > 0);
			line = cells.join(" ");
		}
		line = line.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "");
		line = line.replace(/^\s*[-*+]\s+/, "");
		line = line.replace(/^\s*\d+[.)]\s+/, "");
		line = stripInlineMarkdown(line);
		line = line.replace(/\u0000CODE(\d+)\u0000/g, (_match: string, idxStr: string) => stubPlaceholders[Number(idxStr)] || "");
		line = line.replace(/\s+/g, " ").trim();
		if (line.length > 0) {
			outLines.push(line);
		}
	}

	return { lines: outLines, headings };
}

export function truncateCleanly(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	const sliced = text.slice(0, maxChars);
	const boundary = Math.max(
		sliced.lastIndexOf("。"),
		sliced.lastIndexOf("！"),
		sliced.lastIndexOf("？"),
		sliced.lastIndexOf(". "),
		sliced.lastIndexOf("; "),
		sliced.lastIndexOf("；"),
		sliced.lastIndexOf(" ")
	);
	if (boundary >= Math.floor(maxChars * 0.65)) {
		return sliced.slice(0, boundary + 1).trim();
	}
	return sliced.trim();
}

function buildHeadingChunksFromCleaned(
	lines: string[],
	headings: ExtractedHeading[],
	title: string,
	maxChunks: number,
	maxChunkChars: number
): EmbeddingSegment[] {
	const titleNorm = title.trim().toLowerCase();
	const headingStack: ExtractedHeading[] = [];
	const sections: Array<{ breadcrumb: string; text: string; order: number }> = [];
	let currentBreadcrumb = title;
	let currentLines: string[] = [];

	const pushSection = (): void => {
		const text = currentLines.join("\n").replace(/\n+/g, "\n").trim();
		currentLines = [];
		if (!text) return;
		const flat = text.replace(/\s+/g, " ").trim();
		if (flat.toLowerCase() === titleNorm) return;
		sections.push({
			breadcrumb: currentBreadcrumb,
			text: flat,
			order: sections.length,
		});
	};

	for (const line of lines) {
		if (!line) continue;
		const hMatch = line.match(/^\u0000H([1-6])\u0000(.*)$/);
		if (hMatch) {
			const level = Number(hMatch[1]);
			const hText = hMatch[2].trim();
			if (level <= 3) {
				pushSection();
				while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
					headingStack.pop();
				}
				if (hText.toLowerCase() !== titleNorm) {
					headingStack.push({ level, text: hText });
				}
				const pathParts = title ? [title, ...headingStack.map((s) => s.text)] : headingStack.map((s) => s.text);
				currentBreadcrumb = pathParts.join(" > ");
			} else if (hText.toLowerCase() !== titleNorm) {
				currentLines.push(hText);
			}
			continue;
		}
		currentLines.push(line);
	}
	pushSection();

	if (sections.length === 0) {
		const outlineItems = headings
			.map((h) => h.text.trim())
			.filter((t) => t.length > 0 && t.toLowerCase() !== titleNorm);
		if (outlineItems.length === 0) {
			return [];
		}
		const outlineText = truncateCleanly(outlineItems.join(" / "), maxChunkChars);
		return [{ title, text: outlineText, weight: 1.0 }];
	}

	const combinedLines: string[] = [];
	for (const line of lines) {
		if (!line) continue;
		const hMatch = line.match(/^\u0000H([1-6])\u0000(.*)$/);
		if (hMatch) {
			const hText = hMatch[2].trim();
			if (hText.length > 0 && hText.toLowerCase() !== titleNorm) {
				combinedLines.push(hText);
			}
			continue;
		}
		if (line.toLowerCase() !== titleNorm) {
			combinedLines.push(line);
		}
	}
	const fullText = combinedLines.join("\n").trim();
	const singleChunkLimit = Math.min(maxChunkChars, 800);
	if (fullText.length > 0 && fullText.length <= singleChunkLimit) {
		return [{ title, text: fullText, weight: 1.0 }];
	}

	const proseScore = (sec: { text: string }): number => {
		const codePenalty = (sec.text.match(/\[code:/g) || []).length * 40;
		const effectiveLen = Math.max(20, sec.text.length - codePenalty * 0.5);
		return Math.log1p(effectiveLen);
	};

	const formatChunkText = (text: string): string => {
		if (text.length <= maxChunkChars) return text;
		const leadLen = Math.floor(maxChunkChars * 0.65);
		const tailLen = Math.max(0, maxChunkChars - leadLen - 1);
		return `${truncateCleanly(text, leadLen)}\n${text.slice(text.length - tailLen).trim()}`;
	};

	if (sections.length <= maxChunks) {
		return sections.map((sec, idx) => ({
			title: sec.breadcrumb,
			text: formatChunkText(sec.text),
			weight: idx === 0 ? 1.5 : 1.0,
		}));
	}

	const selected = new Set<number>([0]);
	const remainingCount = maxChunks - 1;
	const tailStart = 1;
	const span = sections.length - tailStart;

	for (let b = 0; b < remainingCount; b++) {
		const bStart = tailStart + Math.floor((b * span) / remainingCount);
		const bEnd = tailStart + Math.floor(((b + 1) * span) / remainingCount);
		let bestIdx = -1;
		let bestScore = -1;
		for (let idx = bStart; idx < Math.max(bStart + 1, bEnd) && idx < sections.length; idx++) {
			if (selected.has(idx)) continue;
			const s = proseScore(sections[idx]);
			if (s > bestScore) {
				bestScore = s;
				bestIdx = idx;
			}
		}
		if (bestIdx !== -1) {
			selected.add(bestIdx);
		}
	}

	if (selected.size < maxChunks) {
		const rest = sections
			.map((sec, idx) => ({ idx, score: proseScore(sec) }))
			.filter((x) => !selected.has(x.idx))
			.sort((a, b) => b.score - a.score);
		for (const item of rest) {
			if (selected.size >= maxChunks) break;
			selected.add(item.idx);
		}
	}

	const ordered = Array.from(selected).sort((a, b) => a - b);
	return ordered.map((idx, pos) => ({
		title: sections[idx].breadcrumb,
		text: formatChunkText(sections[idx].text),
		weight: pos === 0 ? 1.5 : 1.0,
	}));
}

export function buildHeadingChunks(
	raw: string,
	title: string,
	maxChunks = 4,
	maxChunkChars = 1500
): EmbeddingSegment[] {
	const { lines, headings } = cleanBodyEnhanced(raw);
	return buildHeadingChunksFromCleaned(lines, headings, title, maxChunks, maxChunkChars);
}

export function buildNoteEmbeddingPayload(
	raw: string,
	title: string,
	maxCharsPerNote: number,
	strategy: EmbeddingStrategy = "section-pooling"
): NoteEmbeddingPayload {
	const normalizedBudget = Math.max(50, Math.floor(maxCharsPerNote || 600));
	const maxChunks = normalizedBudget < 300 ? 2 : 4;
	const maxChunkChars = Math.max(250, Math.min(1500, Math.round(normalizedBudget * 1.5)));

	const { lines, headings } = cleanBodyEnhanced(raw);

	const proseParts: string[] = [];
	for (const line of lines) {
		if (!line || line.startsWith("\u0000H")) continue;
		proseParts.push(line);
	}
	const proseText = proseParts.join(" ").replace(/\s+/g, " ").trim();
	const titleNorm = title.trim().toLowerCase();
	const outlineText = headings
		.map((h) => h.text.trim())
		.filter((t) => t.length > 0 && t.toLowerCase() !== titleNorm)
		.join(" / ");

	let contentSnippet = "";
	if (proseText.length > 0) {
		contentSnippet = truncateCleanly(proseText, normalizedBudget);
	} else if (outlineText.length > 0) {
		contentSnippet = truncateCleanly(outlineText, normalizedBudget);
	}

	const embeddingSegments = strategy === "single-pass"
		? (contentSnippet.length > 0 ? [{ title, text: contentSnippet, weight: 1.0 }] : [])
		: buildHeadingChunksFromCleaned(lines, headings, title, maxChunks, maxChunkChars);

	return {
		contentSnippet,
		embeddingSegments,
	};
}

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

	async extractEmbeddingPayloadForFile(file: TFile): Promise<NoteEmbeddingPayload> {
		const text = await this.app.vault.read(file);
		return buildNoteEmbeddingPayload(
			text,
			file.basename,
			this.settings.maxCharsPerNote,
			this.settings.embeddingStrategy ?? "section-pooling"
		);
	}

	async extractSnippetForFile(file: TFile): Promise<string> {
		const payload = await this.extractEmbeddingPayloadForFile(file);
		return payload.contentSnippet;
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

			let payload: NoteEmbeddingPayload;
			try {
				payload = await this.extractEmbeddingPayloadForFile(meta.file);
			} catch (err: unknown) {
				const reason = err instanceof Error ? err.message : String(err);
				this.lastReadErrors.push({ path: meta.path, reason });
				onFileError?.(meta.path, err);
				console.warn("[Knowledge Map] 跳过不可读笔记:", meta.path, err);
				continue;
			}

			if (
				payload.contentSnippet.trim().length === 0 &&
				payload.embeddingSegments.length === 0
			) {
				continue;
			}

			result.push({
				path: meta.path,
				title: meta.title,
				folder: meta.folder,
				mtime: meta.mtime,
				ctime: meta.ctime,
				size: meta.size,
				contentSnippet: payload.contentSnippet,
				embeddingSegments: payload.embeddingSegments,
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
}
