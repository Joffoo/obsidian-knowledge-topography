import { requestUrl } from "obsidian";

export const ORT_RUNTIME_VERSION = "1.30.0";
export const ORT_RUNTIME_DIR_NAME = "ort-runtime";
export const ORT_RUNTIME_FILES = [
	"ort.node.min.js",
	"ort-wasm-simd-threaded.mjs",
	"ort-wasm-simd-threaded.wasm",
] as const;

const ORT_CDN_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_RUNTIME_VERSION}/dist`;

export interface LocalRuntimeStatus {
	ready: boolean;
	runtimeDir: string;
	existingFiles: string[];
	missingFiles: string[];
}

export interface LocalRuntimeProgressCallback {
	(fileName: string, fileIndex: number, fileCount: number, receivedBytes: number, totalBytes: number): void;
}

interface FsStats {
	size: number;
}

interface WriteStreamLike {
	write(chunk: Uint8Array): boolean;
	end(cb?: () => void): void;
	destroy(err?: Error): void;
	on(event: string, cb: (arg?: unknown) => void): void;
}

interface FsModule {
	existsSync(p: string): boolean;
	mkdirSync(p: string, opts?: { recursive?: boolean }): void;
	statSync(p: string): FsStats;
	writeFileSync(p: string, data: Uint8Array): void;
	renameSync(oldPath: string, newPath: string): void;
	unlinkSync(p: string): void;
	createWriteStream(p: string): WriteStreamLike;
}

interface PathModule {
	join(...segments: string[]): string;
}

interface IncomingMessageLike {
	statusCode?: number;
	headers: Record<string, string | string[] | undefined>;
	on(event: "data", cb: (chunk: Uint8Array) => void): void;
	on(event: "end", cb: () => void): void;
	on(event: "error", cb: (err: Error) => void): void;
	resume(): void;
	destroy(err?: Error): void;
}

interface RequestLike {
	on(event: "error", cb: (err: Error) => void): void;
	destroy(err?: Error): void;
}

interface HttpsModule {
	get(url: string, cb: (res: IncomingMessageLike) => void): RequestLike;
}

function getNodeModule<T>(name: string): T | null {
	if (typeof window !== "undefined") {
		const win = window as unknown as Record<string, unknown>;
		if (typeof win["require"] === "function") {
			return (win["require"] as (n: string) => T)(name);
		}
	}
	if (typeof require === "function") {
		try {
			return require(name) as T;
		} catch {
			return null;
		}
	}
	return null;
}

function isFileValid(fsModule: FsModule, filePath: string): boolean {
	try {
		if (!fsModule.existsSync(filePath)) return false;
		const stat = fsModule.statSync(filePath);
		return stat.size > 0;
	} catch {
		return false;
	}
}

export function getLocalRuntimeDir(pluginDir: string): string {
	const pathModule = getNodeModule<PathModule>("path");
	if (pathModule) {
		return pathModule.join(pluginDir, ORT_RUNTIME_DIR_NAME);
	}
	const trimmed = pluginDir.replace(/[\\/]+$/, "");
	return `${trimmed}/${ORT_RUNTIME_DIR_NAME}`;
}

export function getLocalRuntimeStatus(pluginDir: string): LocalRuntimeStatus {
	const fsModule = getNodeModule<FsModule>("fs");
	const pathModule = getNodeModule<PathModule>("path");
	const runtimeDir = getLocalRuntimeDir(pluginDir);

	if (!fsModule || !pathModule) {
		return {
			ready: false,
			runtimeDir,
			existingFiles: [],
			missingFiles: [...ORT_RUNTIME_FILES],
		};
	}

	const existingFiles: string[] = [];
	const missingFiles: string[] = [];

	for (let i = 0; i < ORT_RUNTIME_FILES.length; i++) {
		const name = ORT_RUNTIME_FILES[i];
		const fullPath = pathModule.join(runtimeDir, name);
		if (isFileValid(fsModule, fullPath)) {
			existingFiles.push(name);
		} else {
			missingFiles.push(name);
		}
	}

	return {
		ready: missingFiles.length === 0,
		runtimeDir,
		existingFiles,
		missingFiles,
	};
}

function downloadViaHttps(
	httpsModule: HttpsModule,
	fsModule: FsModule,
	url: string,
	tmpPath: string,
	fileName: string,
	fileIndex: number,
	fileCount: number,
	onProgress?: LocalRuntimeProgressCallback,
	isCancelled?: () => boolean,
	redirectCount = 0
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (isCancelled && isCancelled()) {
			reject(new Error("用户取消了计算任务。"));
			return;
		}
		if (redirectCount > 5) {
			reject(new Error(`Too many redirects while downloading ${fileName}`));
			return;
		}

		let settled = false;
		const fail = (err: Error): void => {
			if (settled) return;
			settled = true;
			try {
				if (fsModule.existsSync(tmpPath)) {
					fsModule.unlinkSync(tmpPath);
				}
			} catch {
			}
			reject(err);
		};

		const req = httpsModule.get(url, (res) => {
			const status = res.statusCode ?? 0;
			const locationHeader = res.headers["location"];
			const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
			if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && location) {
				res.resume();
				const nextUrl = location.startsWith("http") ? location : new URL(location, url).toString();
				downloadViaHttps(
					httpsModule,
					fsModule,
					nextUrl,
					tmpPath,
					fileName,
					fileIndex,
					fileCount,
					onProgress,
					isCancelled,
					redirectCount + 1
				).then(
					() => {
						if (!settled) {
							settled = true;
							resolve();
						}
					},
					fail
				);
				return;
			}

			if (status !== 200) {
				res.resume();
				fail(new Error(`HTTP ${status} downloading ${fileName}`));
				return;
			}

			const lenHeader = res.headers["content-length"];
			const lenStr = Array.isArray(lenHeader) ? lenHeader[0] : lenHeader;
			const totalBytes = lenStr ? Number(lenStr) || 0 : 0;
			let receivedBytes = 0;
			const stream = fsModule.createWriteStream(tmpPath);

			stream.on("error", (err) => {
				res.destroy();
				fail(err instanceof Error ? err : new Error(String(err)));
			});

			res.on("data", (chunk) => {
				if (isCancelled && isCancelled()) {
					res.destroy();
					stream.destroy();
					req.destroy();
					fail(new Error("用户取消了计算任务。"));
					return;
				}
				receivedBytes += chunk.byteLength;
				stream.write(chunk);
				if (onProgress) {
					onProgress(fileName, fileIndex, fileCount, receivedBytes, totalBytes);
				}
			});

			res.on("error", (err) => {
				stream.destroy();
				fail(err);
			});

			res.on("end", () => {
				if (settled) return;
				stream.end(() => {
					if (settled) return;
					if (receivedBytes <= 0 || !isFileValid(fsModule, tmpPath)) {
						fail(new Error(`Downloaded empty file: ${fileName}`));
						return;
					}
					settled = true;
					resolve();
				});
			});
		});

		req.on("error", (err) => {
			fail(err);
		});
	});
}

async function downloadFile(
	fsModule: FsModule,
	url: string,
	targetPath: string,
	fileName: string,
	fileIndex: number,
	fileCount: number,
	onProgress?: LocalRuntimeProgressCallback,
	isCancelled?: () => boolean
): Promise<void> {
	const tmpPath = `${targetPath}.${Date.now()}.tmp`;
	const httpsModule = getNodeModule<HttpsModule>("https");

	if (httpsModule) {
		await downloadViaHttps(
			httpsModule,
			fsModule,
			url,
			tmpPath,
			fileName,
			fileIndex,
			fileCount,
			onProgress,
			isCancelled
		);
	} else {
		if (isCancelled && isCancelled()) {
			throw new Error("用户取消了计算任务。");
		}
		const response = await requestUrl({
			url,
			method: "GET",
			throw: false,
		});
		if (response.status !== 200) {
			throw new Error(`HTTP ${response.status} downloading ${fileName}`);
		}
		const data = new Uint8Array(response.arrayBuffer);
		if (data.byteLength <= 0) {
			throw new Error(`Downloaded empty file: ${fileName}`);
		}
		fsModule.writeFileSync(tmpPath, data);
		if (onProgress) {
			onProgress(fileName, fileIndex, fileCount, data.byteLength, data.byteLength);
		}
	}

	if (isCancelled && isCancelled()) {
		try {
			if (fsModule.existsSync(tmpPath)) {
				fsModule.unlinkSync(tmpPath);
			}
		} catch {
		}
		throw new Error("用户取消了计算任务。");
	}

	if (fsModule.existsSync(targetPath)) {
		try {
			fsModule.unlinkSync(targetPath);
		} catch {
		}
	}
	fsModule.renameSync(tmpPath, targetPath);
}

export async function ensureLocalRuntime(
	pluginDir: string,
	onProgress?: LocalRuntimeProgressCallback,
	isCancelled?: () => boolean
): Promise<string> {
	const fsModule = getNodeModule<FsModule>("fs");
	const pathModule = getNodeModule<PathModule>("path");
	if (!fsModule || !pathModule) {
		throw new Error("无法访问底层文件系统，请确认在 Obsidian 桌面端运行。");
	}

	const status = getLocalRuntimeStatus(pluginDir);
	if (status.ready) {
		return status.runtimeDir;
	}

	if (!fsModule.existsSync(status.runtimeDir)) {
		fsModule.mkdirSync(status.runtimeDir, { recursive: true });
	}

	const missing = status.missingFiles;
	for (let i = 0; i < missing.length; i++) {
		if (isCancelled && isCancelled()) {
			throw new Error("用户取消了计算任务。");
		}
		const fileName = missing[i];
		const url = `${ORT_CDN_BASE}/${fileName}`;
		const targetPath = pathModule.join(status.runtimeDir, fileName);
		await downloadFile(
			fsModule,
			url,
			targetPath,
			fileName,
			i + 1,
			missing.length,
			onProgress,
			isCancelled
		);
	}

	const verify = getLocalRuntimeStatus(pluginDir);
	if (!verify.ready) {
		throw new Error(`本地 ONNX 运行时文件不完整: ${verify.missingFiles.join(", ")}`);
	}
	return verify.runtimeDir;
}
