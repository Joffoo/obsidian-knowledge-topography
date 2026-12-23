function isTokenizerJson(val: unknown): val is TokenizerJson {
	if (typeof val !== "object" || val === null) {
		return false;
	}
	const record = val as Record<string, unknown>;
	return typeof record.model === "object" && record.model !== null && !Array.isArray(record.model);
}

export interface TokenizerAddedToken {
	id: number;
	content: string;
	single_word?: boolean;
	lstrip?: boolean;
	rstrip?: boolean;
	normalized?: boolean;
	special?: boolean;
}

export interface NormalizerConfig {
	type: string;
	clean_text?: boolean;
	handle_chinese_chars?: boolean;
	strip_accents?: boolean | null;
	lowercase?: boolean;
	strip_left?: boolean;
	strip_right?: boolean;
	pattern?: { String?: string; Regex?: string };
	content?: string;
	prepend?: string;
	normalizers?: NormalizerConfig[];
	precompiled_charsmap?: string;
}

export interface PreTokenizerConfig {
	type: string;
	replacement?: string;
	add_prefix_space?: boolean;
	prepend_scheme?: "always" | "first" | "never";
	split?: boolean;
	behavior?: string;
	individual_digits?: boolean;
	use_regex?: boolean;
	pattern?: { String?: string; Regex?: string };
	invert?: boolean;
	pretokenizers?: PreTokenizerConfig[];
}

export interface TemplatePiece {
	SpecialToken?: { id: string; type_id?: number };
	Sequence?: { id: string; type_id?: number };
}

export interface PostProcessorConfig {
	type: string;
	single?: TemplatePiece[];
	special_tokens?: Record<string, { id?: string; ids?: number[]; tokens?: string[] }>;
	cls?: [string, number];
	sep?: [string, number];
	processors?: PostProcessorConfig[];
}

export type TokenizerModelConfig = {
	type?: string;
	vocab?: Record<string, number> | Array<[string, number]>;
	merges?: Array<string | [string, string]>;
	unk_token?: string | null;
	unk_id?: number;
	continuing_subword_prefix?: string | null;
	end_of_word_suffix?: string | null;
	max_input_chars_per_word?: number;
	byte_fallback?: boolean;
	fuse_unk?: boolean;
};

export interface TokenizerJson {
	version?: string;
	truncation?: { max_length?: number; strategy?: string; direction?: string } | null;
	padding?: { pad_id?: number; pad_token?: string; pad_type_id?: number; direction?: string } | null;
	added_tokens?: TokenizerAddedToken[];
	normalizer?: NormalizerConfig | null;
	pre_tokenizer?: PreTokenizerConfig | null;
	post_processor?: PostProcessorConfig | null;
	model: TokenizerModelConfig;
}

export interface EncodeOptions {
	maxLength?: number;
	max_length?: number;
	truncation?: boolean;
	padding?: boolean;
	addSpecialTokens?: boolean;
}

export interface SingleEncoding {
	input_ids: number[];
	attention_mask: number[];
	token_type_ids: number[];
}

export interface BatchTensorInt32 {
	data: Int32Array;
	dims: [number, number];
}

export interface BatchTensorUint8 {
	data: Uint8Array;
	dims: [number, number];
}

export interface BatchEncoding {
	input_ids: BatchTensorInt32;
	attention_mask: BatchTensorUint8;
	token_type_ids: BatchTensorInt32;
	batchSize: number;
	seqLen: number;
}

interface UnigramTrieNode {
	id: number;
	children: Map<string, UnigramTrieNode>;
}

const GPT2_PRETOKENIZE_RE = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
const PUNCTUATION_RE = /\p{P}/u;
const WHITESPACE_RE = /\s/u;
const UTF8_ENCODER = new TextEncoder();

function isChineseChar(cp: number): boolean {
	return (
		(cp >= 0x4e00 && cp <= 0x9fff) ||
		(cp >= 0x3400 && cp <= 0x4dbf) ||
		(cp >= 0x20000 && cp <= 0x2a6df) ||
		(cp >= 0x2a700 && cp <= 0x2b73f) ||
		(cp >= 0x2b740 && cp <= 0x2b81f) ||
		(cp >= 0x2b820 && cp <= 0x2ceaf) ||
		(cp >= 0xf900 && cp <= 0xfaff) ||
		(cp >= 0x2f800 && cp <= 0x2fa1f)
	);
}

function isControlChar(cp: number): boolean {
	if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
		return false;
	}
	return (cp >= 0x00 && cp <= 0x1f) || (cp >= 0x7f && cp <= 0x9f);
}

function isAsciiPunctuation(cp: number): boolean {
	return (
		(cp >= 33 && cp <= 47) ||
		(cp >= 58 && cp <= 64) ||
		(cp >= 91 && cp <= 96) ||
		(cp >= 123 && cp <= 126)
	);
}

function isPunctuationChar(ch: string): boolean {
	const cp = ch.codePointAt(0);
	if (cp === undefined) return false;
	if (isAsciiPunctuation(cp)) return true;
	return PUNCTUATION_RE.test(ch);
}

function buildByteToUnicode(): string[] {
	const bs: number[] = [];
	for (let i = 33; i <= 126; i++) bs.push(i);
	for (let i = 161; i <= 172; i++) bs.push(i);
	for (let i = 174; i <= 255; i++) bs.push(i);
	const cs = bs.slice();
	let n = 0;
	for (let b = 0; b < 256; b++) {
		if (!bs.includes(b)) {
			bs.push(b);
			cs.push(256 + n);
			n += 1;
		}
	}
	const table = new Array<string>(256);
	for (let i = 0; i < bs.length; i++) {
		table[bs[i]] = String.fromCharCode(cs[i]);
	}
	return table;
}

const BYTE_TO_UNICODE = buildByteToUnicode();

function applyBertNormalizer(text: string, config: NormalizerConfig): string {
	const cleanText = config.clean_text !== false;
	const handleChinese = config.handle_chinese_chars !== false;
	const lowercase = config.lowercase !== false;
	const stripAccents = config.strip_accents ?? lowercase;

	let out = "";
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cleanText) {
			if (cp === 0 || cp === 0xfffd || isControlChar(cp)) {
				continue;
			}
			if (WHITESPACE_RE.test(ch)) {
				out += " ";
				continue;
			}
		}
		if (handleChinese && isChineseChar(cp)) {
			out += ` ${ch} `;
		} else {
			out += ch;
		}
	}

	if (lowercase) {
		out = out.toLowerCase();
	}
	if (stripAccents) {
		out = out.normalize("NFD").replace(/\p{Mn}/gu, "");
	}
	return out;
}

function applyPatternReplace(text: string, config: NormalizerConfig): string {
	const content = config.content ?? "";
	if (config.pattern?.String !== undefined) {
		return text.split(config.pattern.String).join(content);
	}
	if (config.pattern?.Regex !== undefined) {
		const re = new RegExp(config.pattern.Regex, "gu");
		return text.replace(re, content);
	}
	return text;
}

function normalizeText(text: string, config: NormalizerConfig | null | undefined): string {
	if (!config) return text;
	switch (config.type) {
		case "Sequence": {
			let cur = text;
			const list = config.normalizers ?? [];
			for (let i = 0; i < list.length; i++) {
				cur = normalizeText(cur, list[i]);
			}
			return cur;
		}
		case "BertNormalizer":
			return applyBertNormalizer(text, config);
		case "NFKC":
			return text.normalize("NFKC");
		case "NFC":
			return text.normalize("NFC");
		case "NFD":
			return text.normalize("NFD");
		case "NFKD":
			return text.normalize("NFKD");
		case "Lowercase":
			return text.toLowerCase();
		case "StripAccents":
			return text.normalize("NFD").replace(/\p{Mn}/gu, "");
		case "Strip": {
			let cur = text;
			if (config.strip_left) cur = cur.trimStart();
			if (config.strip_right) cur = cur.trimEnd();
			return cur;
		}
		case "Replace":
			return applyPatternReplace(text, config);
		case "Prepend":
			return `${config.prepend ?? ""}${text}`;
		case "Precompiled":
			return text.normalize("NFKC");
		default:
			return text;
	}
}

function bertPreTokenizePiece(piece: string): string[] {
	const out: string[] = [];
	let current = "";
	for (const ch of piece) {
		if (WHITESPACE_RE.test(ch)) {
			if (current) {
				out.push(current);
				current = "";
			}
		} else if (isPunctuationChar(ch)) {
			if (current) {
				out.push(current);
				current = "";
			}
			out.push(ch);
		} else {
			current += ch;
		}
	}
	if (current) {
		out.push(current);
	}
	return out;
}

function splitWithBehavior(
	piece: string,
	matches: Array<[number, number]>,
	behavior: string
): string[] {
	if (matches.length === 0) return piece ? [piece] : [];
	const mode = behavior.toLowerCase();
	const parts: string[] = [];
	let cursor = 0;

	if (mode === "contiguous") {
		const merged: Array<[number, number]> = [];
		for (const [s, e] of matches) {
			if (merged.length > 0 && merged[merged.length - 1][1] === s) {
				merged[merged.length - 1][1] = e;
			} else {
				merged.push([s, e]);
			}
		}
		matches = merged;
	}

	if (mode === "merged_with_next" || mode === "mergedwithnext") {
		const fused: string[] = [];
		let pending = "";
		let cursorNext = 0;
		for (const [start, end] of matches) {
			const before = piece.slice(cursorNext, start);
			const matchStr = piece.slice(start, end);
			cursorNext = end;
			if (before) {
				fused.push(pending + before);
				pending = "";
			}
			pending += matchStr;
		}
		const tailNext = piece.slice(cursorNext);
		if (tailNext) {
			fused.push(pending + tailNext);
		} else if (pending) {
			fused.push(pending);
		}
		return fused.filter((s) => s.length > 0);
	}

	for (const [start, end] of matches) {
		const before = piece.slice(cursor, start);
		const matchStr = piece.slice(start, end);
		cursor = end;

		if (mode === "removed") {
			if (before) parts.push(before);
		} else if (mode === "merged_with_previous" || mode === "mergedwithprevious") {
			if (before) {
				parts.push(before + matchStr);
			} else if (parts.length > 0) {
				parts[parts.length - 1] += matchStr;
			} else if (matchStr) {
				parts.push(matchStr);
			}
		} else {
			if (before) parts.push(before);
			if (matchStr) parts.push(matchStr);
		}
	}

	const tail = piece.slice(cursor);
	if (tail) {
		parts.push(tail);
	}

	return parts.filter((s) => s.length > 0);
}

function preTokenizePunctuation(piece: string, behavior: string): string[] {
	const matches: Array<[number, number]> = [];
	let idx = 0;
	for (const ch of piece) {
		if (isPunctuationChar(ch)) {
			matches.push([idx, idx + ch.length]);
		}
		idx += ch.length;
	}
	return splitWithBehavior(piece, matches, behavior);
}

function preTokenizeDigits(piece: string, individual: boolean): string[] {
	const out: string[] = [];
	const re = individual ? /[0-9]/g : /[0-9]+/g;
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(piece)) !== null) {
		if (m.index > last) out.push(piece.slice(last, m.index));
		out.push(m[0]);
		last = m.index + m[0].length;
	}
	if (last < piece.length) out.push(piece.slice(last));
	return out.filter((s) => s.length > 0);
}

function preTokenizeMetaspace(
	piece: string,
	config: PreTokenizerConfig,
	isFirstPiece: boolean
): string[] {
	const replacement = config.replacement ?? "\u2581";
	const scheme =
		config.prepend_scheme ??
		(config.add_prefix_space === false ? "never" : "always");
	const shouldSplit = config.split !== false;

	let replaced = piece.replace(/\s/gu, replacement);
	if (!replaced) return [];

	const shouldPrepend =
		scheme === "always" || (scheme === "first" && isFirstPiece);
	if (shouldPrepend && !replaced.startsWith(replacement)) {
		replaced = replacement + replaced;
	}

	if (!shouldSplit) {
		return [replaced];
	}

	const out: string[] = [];
	let current = "";
	for (let i = 0; i < replaced.length; ) {
		if (replaced.startsWith(replacement, i)) {
			if (current) {
				out.push(current);
			}
			current = replacement;
			i += replacement.length;
		} else {
			current += replaced[i];
			i += 1;
		}
	}
	if (current) {
		out.push(current);
	}
	return out;
}

function bytesToGpt2Unicode(str: string): string {
	const bytes = UTF8_ENCODER.encode(str);
	let out = "";
	for (let i = 0; i < bytes.length; i++) {
		out += BYTE_TO_UNICODE[bytes[i]];
	}
	return out;
}

function preTokenizeByteLevel(
	piece: string,
	config: PreTokenizerConfig,
	isFirstPiece: boolean
): string[] {
	let target = piece;
	if (config.add_prefix_space && isFirstPiece && target.length > 0 && !target.startsWith(" ")) {
		target = " " + target;
	}
	const pieces =
		config.use_regex === false
			? (target ? [target] : [])
			: (target.match(GPT2_PRETOKENIZE_RE) ?? []);
	return pieces.map(bytesToGpt2Unicode);
}

function preTokenizeSplit(piece: string, config: PreTokenizerConfig): string[] {
	const behavior = config.behavior ?? "Isolated";
	const matches: Array<[number, number]> = [];
	if (config.pattern?.String !== undefined && config.pattern.String.length > 0) {
		const needle = config.pattern.String;
		let pos = 0;
		while ((pos = piece.indexOf(needle, pos)) !== -1) {
			matches.push([pos, pos + needle.length]);
			pos += needle.length;
		}
	} else if (config.pattern?.Regex !== undefined) {
		const re = new RegExp(config.pattern.Regex, "gu");
		let m: RegExpExecArray | null;
		while ((m = re.exec(piece)) !== null) {
			if (m[0].length === 0) {
				re.lastIndex += 1;
				continue;
			}
			matches.push([m.index, m.index + m[0].length]);
		}
	}

	if (config.invert) {
		const inverted: Array<[number, number]> = [];
		let cur = 0;
		for (const [s, e] of matches) {
			if (s > cur) inverted.push([cur, s]);
			cur = e;
		}
		if (cur < piece.length) inverted.push([cur, piece.length]);
		return splitWithBehavior(piece, inverted, behavior);
	}
	return splitWithBehavior(piece, matches, behavior);
}

function applyPreTokenizer(
	pieces: string[],
	config: PreTokenizerConfig | null | undefined
): string[] {
	if (!config) return pieces.filter((s) => s.length > 0);
	if (config.type === "Sequence") {
		let cur = pieces;
		const list = config.pretokenizers ?? [];
		for (let i = 0; i < list.length; i++) {
			cur = applyPreTokenizer(cur, list[i]);
		}
		return cur;
	}

	const out: string[] = [];
	for (let i = 0; i < pieces.length; i++) {
		const p = pieces[i];
		if (!p) continue;
		switch (config.type) {
			case "BertPreTokenizer":
				out.push(...bertPreTokenizePiece(p));
				break;
			case "Whitespace":
				out.push(...(p.match(/\w+|[^\w\s]+/gu) ?? []));
				break;
			case "WhitespaceSplit":
				out.push(...p.split(/\s+/u).filter((s) => s.length > 0));
				break;
			case "Punctuation":
				out.push(...preTokenizePunctuation(p, config.behavior ?? "Isolated"));
				break;
			case "Digits":
				out.push(...preTokenizeDigits(p, Boolean(config.individual_digits)));
				break;
			case "Metaspace":
				out.push(...preTokenizeMetaspace(p, config, i === 0));
				break;
			case "ByteLevel":
				out.push(...preTokenizeByteLevel(p, config, i === 0));
				break;
			case "Split":
				out.push(...preTokenizeSplit(p, config));
				break;
			default:
				out.push(p);
				break;
		}
	}
	return out;
}

export class Tokenizer {
	private modelType: "WordPiece" | "BPE" | "Unigram";
	private vocab: Map<string, number> = new Map();
	private idToToken: Map<number, string> = new Map();
	private addedTokens: TokenizerAddedToken[] = [];
	private addedTokenMap: Map<string, TokenizerAddedToken> = new Map();
	private normalizer: NormalizerConfig | null = null;
	private preTokenizer: PreTokenizerConfig | null = null;
	private postProcessor: PostProcessorConfig | null = null;

	private unkToken = "[UNK]";
	private unkId = 0;
	private padToken = "[PAD]";
	private padId = 0;
	private padTypeId = 0;
	private defaultMaxLength = 512;

	private continuingSubwordPrefix = "##";
	private endOfWordSuffix = "";
	private maxInputCharsPerWord = 100;
	private byteFallback = false;
	private fuseUnk = false;

	private bpeMerges: Map<string, number> = new Map();
	private bpeCache: Map<string, string[]> = new Map();
	private bpeCacheLimit = 10000;

	private unigramScores: Float64Array = new Float64Array(0);
	private unigramTrie: UnigramTrieNode = { id: -1, children: new Map() };
	private unigramUnkPenalty = -10;

	private templateBefore: Array<{ id: number; typeId: number }> = [];
	private templateAfter: Array<{ id: number; typeId: number }> = [];
	private sequenceTypeId = 0;

	private constructor(json: TokenizerJson) {
		this.normalizer = json.normalizer ?? null;
		this.preTokenizer = json.pre_tokenizer ?? null;
		this.postProcessor = json.post_processor ?? null;

		if (json.truncation?.max_length && json.truncation.max_length > 0) {
			this.defaultMaxLength = json.truncation.max_length;
		}

		const model = json.model;
		if (model.type === "WordPiece" || model.type === "BPE" || model.type === "Unigram") {
			this.modelType = model.type;
		} else if (Array.isArray(model.vocab)) {
			this.modelType = "Unigram";
		} else if (model.merges) {
			this.modelType = "BPE";
		} else {
			this.modelType = "WordPiece";
		}

		this.byteFallback = Boolean(model.byte_fallback);
		this.fuseUnk = Boolean(model.fuse_unk);
		if (typeof model.max_input_chars_per_word === "number") {
			this.maxInputCharsPerWord = model.max_input_chars_per_word;
		}
		if (model.continuing_subword_prefix !== undefined && model.continuing_subword_prefix !== null) {
			this.continuingSubwordPrefix = model.continuing_subword_prefix;
		} else if (this.modelType === "BPE") {
			this.continuingSubwordPrefix = "";
		}
		if (model.end_of_word_suffix) {
			this.endOfWordSuffix = model.end_of_word_suffix;
		}

		if (this.modelType === "Unigram") {
			this.initUnigram(model);
		} else {
			this.initDictVocab(model);
			if (this.modelType === "BPE") {
				this.initBpeMerges(model.merges ?? []);
			}
		}

		if (Array.isArray(json.added_tokens)) {
			for (let i = 0; i < json.added_tokens.length; i++) {
				const at = json.added_tokens[i];
				if (!at || typeof at.content !== "string" || typeof at.id !== "number") continue;
				this.addedTokens.push(at);
				this.addedTokenMap.set(at.content, at);
				if (!this.vocab.has(at.content)) {
					this.vocab.set(at.content, at.id);
				}
				this.idToToken.set(at.id, at.content);
			}
			this.addedTokens.sort((a, b) => b.content.length - a.content.length);
		}

		if (model.unk_token) {
			this.unkToken = model.unk_token;
			const resolved = this.vocab.get(this.unkToken);
			if (resolved !== undefined) this.unkId = resolved;
		} else if (typeof model.unk_id === "number") {
			this.unkId = model.unk_id;
			this.unkToken = this.idToToken.get(this.unkId) ?? "<unk>";
		} else {
			const fallbackUnk = this.vocab.get("[UNK]") ?? this.vocab.get("<unk>");
			if (fallbackUnk !== undefined) {
				this.unkId = fallbackUnk;
				this.unkToken = this.idToToken.get(fallbackUnk) ?? "[UNK]";
			}
		}

		if (json.padding) {
			if (typeof json.padding.pad_token === "string") {
				this.padToken = json.padding.pad_token;
			}
			if (typeof json.padding.pad_id === "number") {
				this.padId = json.padding.pad_id;
			} else {
				this.padId = this.vocab.get(this.padToken) ?? 0;
			}
			if (typeof json.padding.pad_type_id === "number") {
				this.padTypeId = json.padding.pad_type_id;
			}
		} else {
			const padCandidate =
				this.vocab.get("[PAD]") ??
				this.vocab.get("<pad>") ??
				this.vocab.get("<|endoftext|>");
			if (padCandidate !== undefined) {
				this.padId = padCandidate;
				this.padToken = this.idToToken.get(padCandidate) ?? "[PAD]";
			}
		}

		this.initPostProcessor(this.postProcessor);
	}

	static fromJson(input: string | TokenizerJson): Tokenizer {
		const raw: unknown = typeof input === "string" ? JSON.parse(input) : input;
		if (!isTokenizerJson(raw)) {
			throw new Error("Invalid tokenizer.json: missing model definition");
		}
		return new Tokenizer(raw);
	}

	getVocabSize(): number {
		return this.vocab.size;
	}

	getPadId(): number {
		return this.padId;
	}

	getUnkId(): number {
		return this.unkId;
	}

	getModelType(): "WordPiece" | "BPE" | "Unigram" {
		return this.modelType;
	}

	idToTokenString(id: number): string | undefined {
		return this.idToToken.get(id);
	}

	tokenToId(token: string): number | undefined {
		return this.vocab.get(token);
	}

	private initDictVocab(model: TokenizerModelConfig): void {
		const raw = model.vocab;
		if (!raw || Array.isArray(raw)) return;
		const keys = Object.keys(raw);
		for (let i = 0; i < keys.length; i++) {
			const k = keys[i];
			const id = raw[k];
			this.vocab.set(k, id);
			this.idToToken.set(id, k);
		}
	}

	private initBpeMerges(merges: Array<string | [string, string]>): void {
		for (let i = 0; i < merges.length; i++) {
			const entry = merges[i];
			if (Array.isArray(entry) && entry.length >= 2) {
				this.bpeMerges.set(`${entry[0]}\0${entry[1]}`, i);
			} else if (typeof entry === "string") {
				const sep = entry.indexOf(" ");
				if (sep !== -1) {
					const left = entry.slice(0, sep);
					const right = entry.slice(sep + 1);
					this.bpeMerges.set(`${left}\0${right}`, i);
				}
			}
		}
	}

	private initUnigram(model: TokenizerModelConfig): void {
		const entries = Array.isArray(model.vocab) ? model.vocab : [];
		this.unigramScores = new Float64Array(entries.length);
		let minScore = Infinity;

		for (let i = 0; i < entries.length; i++) {
			const token = entries[i][0];
			const score = entries[i][1];
			this.vocab.set(token, i);
			this.idToToken.set(i, token);
			this.unigramScores[i] = score;
			if (Number.isFinite(score) && score < minScore) {
				minScore = score;
			}
			const chars = Array.from(token);
			if (chars.length === 0) continue;
			let node = this.unigramTrie;
			for (let j = 0; j < chars.length; j++) {
				const ch = chars[j];
				let next = node.children.get(ch);
				if (!next) {
					next = { id: -1, children: new Map() };
					node.children.set(ch, next);
				}
				node = next;
			}
			node.id = i;
		}

		this.unigramUnkPenalty = (Number.isFinite(minScore) ? minScore : 0) - 10.0;
	}

	private resolveSpecialTokenId(
		tokenKey: string,
		specialMap?: Record<string, { id?: string; ids?: number[]; tokens?: string[] }>
	): number | undefined {
		const spec = specialMap?.[tokenKey];
		if (spec?.ids && spec.ids.length > 0) {
			return spec.ids[0];
		}
		if (spec?.tokens && spec.tokens.length > 0) {
			const resolved = this.vocab.get(spec.tokens[0]);
			if (resolved !== undefined) return resolved;
		}
		return this.vocab.get(tokenKey);
	}

	private initPostProcessor(config: PostProcessorConfig | null): void {
		if (!config) return;
		if (config.type === "Sequence") {
			const list = config.processors ?? [];
			for (let i = 0; i < list.length; i++) {
				if (list[i].type === "TemplateProcessing" || list[i].type === "BertProcessing" || list[i].type === "RobertaProcessing") {
					this.initPostProcessor(list[i]);
				}
			}
			return;
		}

		if (config.type === "BertProcessing" || config.type === "RobertaProcessing") {
			this.templateBefore = [];
			this.templateAfter = [];
			if (config.cls) {
				this.templateBefore.push({ id: config.cls[1], typeId: 0 });
			}
			if (config.sep) {
				this.templateAfter.push({ id: config.sep[1], typeId: 0 });
			}
			return;
		}

		if (config.type === "TemplateProcessing" && Array.isArray(config.single)) {
			const before: Array<{ id: number; typeId: number }> = [];
			const after: Array<{ id: number; typeId: number }> = [];
			let seenSequence = false;

			for (let i = 0; i < config.single.length; i++) {
				const piece = config.single[i];
				if (piece.Sequence) {
					seenSequence = true;
					this.sequenceTypeId = piece.Sequence.type_id ?? 0;
				} else if (piece.SpecialToken) {
					const tid = this.resolveSpecialTokenId(piece.SpecialToken.id, config.special_tokens);
					if (tid !== undefined) {
						const entry = { id: tid, typeId: piece.SpecialToken.type_id ?? 0 };
						if (seenSequence) {
							after.push(entry);
						} else {
							before.push(entry);
						}
					}
				}
			}

			this.templateBefore = before;
			this.templateAfter = after;
		}
	}

	private splitByAddedTokens(text: string): Array<{ text: string; addedId: number | null }> {
		if (this.addedTokens.length === 0 || text.length === 0) {
			return [{ text, addedId: null }];
		}

		const result: Array<{ text: string; addedId: number | null }> = [];
		let pos = 0;
		let normalStart = 0;

		while (pos < text.length) {
			let matched: TokenizerAddedToken | null = null;
			for (let i = 0; i < this.addedTokens.length; i++) {
				const cand = this.addedTokens[i];
				if (cand.content.length === 0) continue;
				if (text.startsWith(cand.content, pos)) {
					if (cand.single_word) {
						const prevChar = pos > 0 ? text[pos - 1] : "";
						const nextPos = pos + cand.content.length;
						const nextChar = nextPos < text.length ? text[nextPos] : "";
						const prevWord = prevChar !== "" && /[\p{L}\p{N}_]/u.test(prevChar);
						const nextWord = nextChar !== "" && /[\p{L}\p{N}_]/u.test(nextChar);
						if (prevWord || nextWord) continue;
					}
					matched = cand;
					break;
				}
			}

			if (matched) {
				let seg = text.slice(normalStart, pos);
				if (matched.lstrip) seg = seg.trimEnd();
				if (seg.length > 0) result.push({ text: seg, addedId: null });
				result.push({ text: matched.content, addedId: matched.id });
				pos += matched.content.length;
				if (matched.rstrip) {
					while (pos < text.length && WHITESPACE_RE.test(text[pos])) {
						pos += 1;
					}
				}
				normalStart = pos;
			} else {
				pos += 1;
			}
		}

		if (normalStart < text.length) {
			result.push({ text: text.slice(normalStart), addedId: null });
		}
		return result;
	}

	private encodeWordPiece(word: string): number[] {
		if (word.length > this.maxInputCharsPerWord) {
			return [this.unkId];
		}

		const exact = this.vocab.get(word);
		if (exact !== undefined) {
			return [exact];
		}

		const ids: number[] = [];
		let start = 0;
		const len = word.length;
		while (start < len) {
			let end = len;
			let foundId: number | undefined;
			while (end > start) {
				const substr = start === 0
					? word.slice(start, end)
					: this.continuingSubwordPrefix + word.slice(start, end);
				const candId = this.vocab.get(substr);
				if (candId !== undefined) {
					foundId = candId;
					break;
				}
				end -= 1;
			}
			if (foundId === undefined) {
				return [this.unkId];
			}
			ids.push(foundId);
			start = end;
		}
		return ids;
	}

	private bpeMergeWord(word: string): string[] {
		const cached = this.bpeCache.get(word);
		if (cached) return cached;

		const chars = Array.from(word);
		if (chars.length === 0) return [];

		let symbols = chars.map((ch, idx) => {
			let s = ch;
			if (idx > 0 && this.continuingSubwordPrefix) {
				s = this.continuingSubwordPrefix + s;
			}
			if (idx === chars.length - 1 && this.endOfWordSuffix) {
				s = s + this.endOfWordSuffix;
			}
			return s;
		});

		while (symbols.length > 1) {
			let bestRank = Infinity;
			let bestLeft = "";
			let bestRight = "";

			for (let i = 0; i < symbols.length - 1; i++) {
				const rank = this.bpeMerges.get(`${symbols[i]}\0${symbols[i + 1]}`);
				if (rank !== undefined && rank < bestRank) {
					bestRank = rank;
					bestLeft = symbols[i];
					bestRight = symbols[i + 1];
				}
			}

			if (bestRank === Infinity) {
				break;
			}

			const merged: string[] = [];
			let i = 0;
			while (i < symbols.length) {
				if (i < symbols.length - 1 && symbols[i] === bestLeft && symbols[i + 1] === bestRight) {
					merged.push(bestLeft + bestRight);
					i += 2;
				} else {
					merged.push(symbols[i]);
					i += 1;
				}
			}
			symbols = merged;
		}

		if (this.bpeCache.size >= this.bpeCacheLimit) {
			this.bpeCache.clear();
		}
		this.bpeCache.set(word, symbols);
		return symbols;
	}

	private encodeBpe(word: string): number[] {
		const symbols = this.bpeMergeWord(word);
		const ids: number[] = [];
		for (let i = 0; i < symbols.length; i++) {
			const id = this.vocab.get(symbols[i]);
			if (id !== undefined) {
				ids.push(id);
			} else if (this.byteFallback) {
				const bytes = UTF8_ENCODER.encode(symbols[i]);
				let mappedAny = false;
				for (let b = 0; b < bytes.length; b++) {
					const hex = bytes[b].toString(16).toUpperCase().padStart(2, "0");
					const byteId = this.vocab.get(`<0x${hex}>`);
					if (byteId !== undefined) {
						ids.push(byteId);
						mappedAny = true;
					} else {
						ids.push(this.unkId);
						mappedAny = true;
					}
				}
				if (!mappedAny) ids.push(this.unkId);
			} else {
				ids.push(this.unkId);
			}
		}
		return ids;
	}

	private encodeUnigramWithOffsets(piece: string): number[] {
		const chars = Array.from(piece);
		const n = chars.length;
		if (n === 0) return [];

		const bestScore = new Float64Array(n + 1);
		bestScore.fill(-Infinity);
		bestScore[0] = 0;

		const prevIndex = new Int32Array(n + 1);
		prevIndex.fill(-1);
		const prevId = new Int32Array(n + 1);
		prevId.fill(this.unkId);

		for (let i = 0; i < n; i++) {
			const baseScore = bestScore[i];
			if (baseScore === -Infinity) continue;

			let node = this.unigramTrie;
			let hasSingleCharMatch = false;

			for (let j = i; j < n; j++) {
				const next = node.children.get(chars[j]);
				if (!next) break;
				node = next;
				if (node.id >= 0) {
					if (j === i) hasSingleCharMatch = true;
					const cand = baseScore + this.unigramScores[node.id];
					if (cand > bestScore[j + 1]) {
						bestScore[j + 1] = cand;
						prevIndex[j + 1] = i;
						prevId[j + 1] = node.id;
					}
				}
			}

			if (!hasSingleCharMatch) {
				const cand = baseScore + this.unigramUnkPenalty;
				if (cand > bestScore[i + 1]) {
					bestScore[i + 1] = cand;
					prevIndex[i + 1] = i;
					prevId[i + 1] = this.unkId;
				}
			}
		}

		const spans: Array<{ id: number; start: number; end: number }> = [];
		let cur = n;
		while (cur > 0) {
			const prev = prevIndex[cur];
			spans.push({ id: prevId[cur], start: prev, end: cur });
			cur = prev;
		}
		spans.reverse();

		const out: number[] = [];
		for (let i = 0; i < spans.length; i++) {
			const span = spans[i];
			if (span.id === this.unkId && this.byteFallback) {
				const sub = chars.slice(span.start, span.end).join("");
				const bytes = UTF8_ENCODER.encode(sub);
				let allPresent = true;
				const byteIds: number[] = [];
				for (let b = 0; b < bytes.length; b++) {
					const hex = bytes[b].toString(16).toUpperCase().padStart(2, "0");
					const bId = this.vocab.get(`<0x${hex}>`);
					if (bId === undefined) {
						allPresent = false;
						break;
					}
					byteIds.push(bId);
				}
				if (allPresent && byteIds.length > 0) {
					out.push(...byteIds);
					continue;
				}
			}
			if (this.fuseUnk && span.id === this.unkId && out.length > 0 && out[out.length - 1] === this.unkId) {
				continue;
			}
			out.push(span.id);
		}
		return out;
	}

	private encodePreToken(piece: string): number[] {
		if (this.modelType === "WordPiece") {
			return this.encodeWordPiece(piece);
		}
		if (this.modelType === "BPE") {
			return this.encodeBpe(piece);
		}
		return this.encodeUnigramWithOffsets(piece);
	}

	encodeContentIds(text: string): number[] {
		const segments = this.splitByAddedTokens(text);
		const ids: number[] = [];

		for (let s = 0; s < segments.length; s++) {
			const seg = segments[s];
			if (seg.addedId !== null) {
				ids.push(seg.addedId);
				continue;
			}
			const normalized = normalizeText(seg.text, this.normalizer);
			if (!normalized) continue;
			const preTokens = applyPreTokenizer([normalized], this.preTokenizer);
			for (let p = 0; p < preTokens.length; p++) {
				const piece = preTokens[p];
				if (!piece) continue;
				ids.push(...this.encodePreToken(piece));
			}
		}

		return ids;
	}

	encode(text: string, options?: EncodeOptions): SingleEncoding {
		const maxLength = options?.maxLength ?? options?.max_length ?? this.defaultMaxLength;
		const truncation = options?.truncation !== false;
		const addSpecial = options?.addSpecialTokens !== false;

		let contentIds = this.encodeContentIds(text);
		const specialCount = addSpecial ? this.templateBefore.length + this.templateAfter.length : 0;

		if (truncation && maxLength > 0) {
			const maxContent = Math.max(0, maxLength - specialCount);
			if (contentIds.length > maxContent) {
				contentIds = contentIds.slice(0, maxContent);
			}
		}

		const inputIds: number[] = [];
		const tokenTypeIds: number[] = [];

		if (addSpecial) {
			for (let i = 0; i < this.templateBefore.length; i++) {
				inputIds.push(this.templateBefore[i].id);
				tokenTypeIds.push(this.templateBefore[i].typeId);
			}
		}

		for (let i = 0; i < contentIds.length; i++) {
			inputIds.push(contentIds[i]);
			tokenTypeIds.push(this.sequenceTypeId);
		}

		if (addSpecial) {
			for (let i = 0; i < this.templateAfter.length; i++) {
				inputIds.push(this.templateAfter[i].id);
				tokenTypeIds.push(this.templateAfter[i].typeId);
			}
		}

		const attentionMask = new Array<number>(inputIds.length).fill(1);
		return {
			input_ids: inputIds,
			attention_mask: attentionMask,
			token_type_ids: tokenTypeIds,
		};
	}

	encodeBatch(texts: string[], options?: EncodeOptions): BatchEncoding {
		const batchSize = texts.length;
		const encoded: SingleEncoding[] = new Array<SingleEncoding>(batchSize);
		let seqLen = 0;

		for (let i = 0; i < batchSize; i++) {
			const single = this.encode(texts[i], options);
			encoded[i] = single;
			if (single.input_ids.length > seqLen) {
				seqLen = single.input_ids.length;
			}
		}

		const total = batchSize * seqLen;
		const inputIds = new Int32Array(total);
		const attentionMask = new Uint8Array(total);
		const tokenTypeIds = new Int32Array(total);

		if (this.padId !== 0) {
			inputIds.fill(this.padId);
		}
		if (this.padTypeId !== 0) {
			tokenTypeIds.fill(this.padTypeId);
		}

		for (let b = 0; b < batchSize; b++) {
			const row = encoded[b];
			const offset = b * seqLen;
			const len = row.input_ids.length;
			for (let s = 0; s < len; s++) {
				inputIds[offset + s] = row.input_ids[s];
				attentionMask[offset + s] = row.attention_mask[s];
				tokenTypeIds[offset + s] = row.token_type_ids[s];
			}
		}

		return {
			input_ids: { data: inputIds, dims: [batchSize, seqLen] },
			attention_mask: { data: attentionMask, dims: [batchSize, seqLen] },
			token_type_ids: { data: tokenTypeIds, dims: [batchSize, seqLen] },
			batchSize,
			seqLen,
		};
	}
}
