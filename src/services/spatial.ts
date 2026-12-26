import { CachedEmbedding, MapData, PeakCluster, Point2D } from "../types";
import { fitFastUmap, projectIncremental } from "./fastUmap";

const INCREMENTAL_DRIFT_THRESHOLD = 0.15;

export interface ComputeMapOptions {
	previousMapData?: MapData | null;
	changedPaths?: ReadonlySet<string>;
	forceFullRebuild?: boolean;
	onProgress?: (percent: number, message: string) => void;
	signal?: AbortSignal;
	nEpochs?: number;
	seed?: number;
	disableWorker?: boolean;
}

export interface ComputeMapResult extends MapData {
	layoutMode: "full" | "incremental";
	changedRatio: number;
	elapsedMs: number;
}

type WorkerResponse =
	| { type: "progress"; percent: number; message: string }
	| { type: "result"; mode: "full" | "incremental"; coords: Float32Array; elapsedMs: number }
	| { type: "error"; message: string };

function createAbortError(): Error {
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

function canUseBlobWorker(): boolean {
	return (
		typeof Worker !== "undefined" &&
		typeof Blob !== "undefined" &&
		typeof URL !== "undefined" &&
		typeof URL.createObjectURL === "function" &&
		typeof URL.revokeObjectURL === "function" &&
		typeof __KM_UMAP_WORKER_JS__ === "string" &&
		__KM_UMAP_WORKER_JS__.length > 0
	);
}

function runInBlobWorker(
	payload: Record<string, unknown>,
	transferables: Transferable[],
	onProgress?: (percent: number, message: string) => void,
	signal?: AbortSignal
): Promise<{ coords: Float32Array; elapsedMs: number } | null> {
	if (!canUseBlobWorker()) {
		return Promise.resolve(null);
	}
	if (signal?.aborted) {
		return Promise.reject(createAbortError());
	}

	let blobUrl = "";
	let worker: Worker;
	try {
		const blob = new Blob([__KM_UMAP_WORKER_JS__], { type: "text/javascript" });
		blobUrl = URL.createObjectURL(blob);
		worker = new Worker(blobUrl);
	} catch {
		if (blobUrl) URL.revokeObjectURL(blobUrl);
		return Promise.resolve(null);
	}

	return new Promise((resolve, reject) => {
		let settled = false;

		const cleanup = () => {
			if (signal) {
				signal.removeEventListener("abort", onAbort);
			}
			try {
				worker.terminate();
			} catch {
				void 0;
			}
			if (blobUrl) {
				try {
					URL.revokeObjectURL(blobUrl);
				} catch {
					void 0;
				}
				blobUrl = "";
			}
		};

		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(createAbortError());
		};

		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}

		worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
			if (settled) return;
			const msg = event.data;
			if (!msg) return;
			if (msg.type === "progress") {
				onProgress?.(msg.percent, msg.message);
				return;
			}
			if (msg.type === "result") {
				settled = true;
				cleanup();
				resolve({ coords: msg.coords, elapsedMs: msg.elapsedMs });
				return;
			}
			if (msg.type === "error") {
				settled = true;
				cleanup();
				reject(new Error(msg.message));
			}
		};

		worker.onerror = (event: ErrorEvent) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Error(event.message || "UMAP Worker execution failed."));
		};

		try {
			worker.postMessage(payload, transferables);
		} catch (err: unknown) {
			if (settled) return;
			settled = true;
			cleanup();
			reject(err instanceof Error ? err : new Error(String(err)));
		}
	});
}

function validateCachedVectors(cachedList: CachedEmbedding[]): number {
	if (cachedList.length < 3) {
		throw new Error("笔记数量不足（至少需要 3 篇有效笔记）以计算知识地貌。");
	}
	const expectedDim = cachedList[0]?.vector?.length ?? 0;
	if (expectedDim <= 0) {
		throw new Error("缓存中存在空向量，请清空缓存后重新生成。");
	}
	for (const item of cachedList) {
		const actualDim = Array.isArray(item.vector) ? item.vector.length : 0;
		if (actualDim !== expectedDim) {
			throw new Error(
				`检测到混合向量维度（${expectedDim} 与 ${actualDim}），请清空缓存后重新生成。`
			);
		}
		for (let d = 0; d < actualDim; d++) {
			if (!Number.isFinite(item.vector[d])) {
				throw new Error(`检测到无效向量数值（${item.path}），请清空缓存后重新生成。`);
			}
		}
	}
	return expectedDim;
}

function validateCoords(coords: Float32Array, count: number): void {
	if (coords.length < count * 2) {
		throw new Error("空间降维产生了不完整的坐标数据，请清空缓存后重新生成。");
	}
	for (let i = 0; i < count * 2; i++) {
		if (!Number.isFinite(coords[i])) {
			throw new Error("空间降维产生了无效坐标，请清空缓存后重新生成。");
		}
	}
}

function packRows(items: CachedEmbedding[], dim: number): Float32Array {
	const out = new Float32Array(items.length * dim);
	for (let i = 0; i < items.length; i++) {
		const vec = items[i].vector;
		const base = i * dim;
		for (let d = 0; d < dim; d++) {
			out[base + d] = vec[d];
		}
	}
	return out;
}

export function computeRowMean(
	vectors: Float32Array,
	count: number,
	dim: number
): Float32Array {
	const mean = new Float32Array(dim);
	if (count <= 0 || dim <= 0) {
		return mean;
	}
	const acc = new Float64Array(dim);
	for (let i = 0; i < count; i++) {
		const base = i * dim;
		for (let d = 0; d < dim; d++) {
			acc[d] += vectors[base + d];
		}
	}
	const invCount = 1 / count;
	for (let d = 0; d < dim; d++) {
		mean[d] = acc[d] * invCount;
	}
	return mean;
}

export function meanCenterAndNormalizeRows(
	vectors: Float32Array,
	count: number,
	dim: number,
	providedMean?: Float32Array
): Float32Array {
	const mean = providedMean ?? computeRowMean(vectors, count, dim);
	const out = new Float32Array(count * dim);
	for (let i = 0; i < count; i++) {
		const base = i * dim;
		let sumSq = 0;
		for (let d = 0; d < dim; d++) {
			const v = vectors[base + d] - mean[d];
			out[base + d] = v;
			sumSq += v * v;
		}
		const norm = Math.sqrt(sumSq);
		if (Number.isFinite(norm) && norm >= 1e-12) {
			const invNorm = 1 / norm;
			for (let d = 0; d < dim; d++) {
				out[base + d] *= invNorm;
			}
		} else {
			let rawSumSq = 0;
			for (let d = 0; d < dim; d++) {
				const raw = vectors[base + d];
				rawSumSq += raw * raw;
			}
			const rawNorm = Math.sqrt(rawSumSq);
			if (Number.isFinite(rawNorm) && rawNorm >= 1e-12) {
				const invRawNorm = 1 / rawNorm;
				for (let d = 0; d < dim; d++) {
					out[base + d] = vectors[base + d] * invRawNorm;
				}
			} else {
				for (let d = 0; d < dim; d++) {
					out[base + d] = 0;
				}
			}
		}
	}
	return out;
}

function buildGaussianKernel1D(sigmaGrid: number): { kernel: Float32Array; radius: number } {
	const radius = Math.max(1, Math.ceil(sigmaGrid * 3.5));
	const kernel = new Float32Array(radius * 2 + 1);
	const invTwoSigmaSq = 1 / (2 * sigmaGrid * sigmaGrid);
	for (let k = -radius; k <= radius; k++) {
		kernel[k + radius] = Math.exp(-(k * k) * invTwoSigmaSq);
	}
	return { kernel, radius };
}

export function computeDensityGrid(
	points: Point2D[],
	gridW = 160,
	gridH = 160,
	gridBounds: [number, number] = [-0.15, 1.15]
): number[][] {
	if (gridW <= 0 || gridH <= 0) {
		return [];
	}
	const densityGrid: number[][] = Array.from({ length: gridH }, () =>
		new Array<number>(gridW).fill(0)
	);
	if (points.length === 0) {
		return densityGrid;
	}

	const [gridMin, gridMax] = gridBounds;
	const bandwidth = Math.min(0.055, Math.max(0.04, 0.16 / Math.pow(Math.max(points.length, 1), 0.15)));
	const stepX = gridW > 1 ? (gridMax - gridMin) / (gridW - 1) : 1;
	const stepY = gridH > 1 ? (gridMax - gridMin) / (gridH - 1) : 1;
	const invStepX = 1 / stepX;
	const invStepY = 1 / stepY;

	const totalCells = gridW * gridH;
	const bin = new Float32Array(totalCells);

	for (let p = 0; p < points.length; p++) {
		const pt = points[p];
		const fx = (pt.x - gridMin) * invStepX;
		const fy = (pt.y - gridMin) * invStepY;
		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		if (x0 < -1 || x0 >= gridW || y0 < -1 || y0 >= gridH) {
			continue;
		}
		const wx = fx - x0;
		const wy = fy - y0;
		const wx0 = 1 - wx;
		const wy0 = 1 - wy;

		if (y0 >= 0 && y0 < gridH) {
			const row0 = y0 * gridW;
			if (x0 >= 0 && x0 < gridW) {
				bin[row0 + x0] += wx0 * wy0;
			}
			const x1 = x0 + 1;
			if (x1 >= 0 && x1 < gridW) {
				bin[row0 + x1] += wx * wy0;
			}
		}
		const y1 = y0 + 1;
		if (y1 >= 0 && y1 < gridH) {
			const row1 = y1 * gridW;
			if (x0 >= 0 && x0 < gridW) {
				bin[row1 + x0] += wx0 * wy;
			}
			const x1 = x0 + 1;
			if (x1 >= 0 && x1 < gridW) {
				bin[row1 + x1] += wx * wy;
			}
		}
	}

	const { kernel: kernelX, radius: kRadX } = buildGaussianKernel1D(bandwidth * invStepX);
	const { kernel: kernelY, radius: kRadY } = buildGaussianKernel1D(bandwidth * invStepY);

	const tmp = new Float32Array(totalCells);
	for (let y = 0; y < gridH; y++) {
		const row = y * gridW;
		for (let x = 0; x < gridW; x++) {
			const v = bin[row + x];
			if (v === 0) continue;
			const xStart = x - kRadX > 0 ? x - kRadX : 0;
			const xEnd = x + kRadX < gridW - 1 ? x + kRadX : gridW - 1;
			const kOffset = kRadX - x;
			for (let nx = xStart; nx <= xEnd; nx++) {
				tmp[row + nx] += v * kernelX[nx + kOffset];
			}
		}
	}

	const out = new Float32Array(totalCells);
	for (let y = 0; y < gridH; y++) {
		const srcRow = y * gridW;
		const yStart = y - kRadY > 0 ? y - kRadY : 0;
		const yEnd = y + kRadY < gridH - 1 ? y + kRadY : gridH - 1;
		for (let ny = yStart; ny <= yEnd; ny++) {
			const kw = kernelY[ny - y + kRadY];
			const dstRow = ny * gridW;
			for (let x = 0; x < gridW; x++) {
				const v = tmp[srcRow + x];
				if (v !== 0) {
					out[dstRow + x] += v * kw;
				}
			}
		}
	}

	let maxVal = 0;
	for (let idx = 0; idx < totalCells; idx++) {
		if (out[idx] > maxVal) {
			maxVal = out[idx];
		}
	}

	if (maxVal > 0) {
		const invMax = 1 / maxVal;
		for (let y = 0; y < gridH; y++) {
			const row = densityGrid[y];
			const base = y * gridW;
			for (let x = 0; x < gridW; x++) {
				row[x] = out[base + x] * invMax;
			}
		}
	}

	return densityGrid;
}

function buildClustersFromDensity(
	points2D: Point2D[],
	densityGrid: number[][],
	gridW: number,
	gridH: number,
	gridMin: number,
	gridMax: number
): PeakCluster[] {
	const step = (gridMax - gridMin) / (gridW - 1);
	const candidatePeaks: { x: number; y: number; val: number }[] = [];
	const r = 3;
	for (let i = r; i < gridH - r; i++) {
		for (let j = r; j < gridW - r; j++) {
			const val = densityGrid[i][j];
			if (val < 0.12) continue;

			let isMax = true;
			for (let di = -r; di <= r && isMax; di++) {
				for (let dj = -r; dj <= r && isMax; dj++) {
					if (di === 0 && dj === 0) continue;
					const neighbor = densityGrid[i + di][j + dj];
					if (neighbor > val || (neighbor === val && (di < 0 || (di === 0 && dj < 0)))) {
						isMax = false;
					}
				}
			}
			if (isMax) {
				candidatePeaks.push({ x: gridMin + j * step, y: gridMin + i * step, val });
			}
		}
	}

	candidatePeaks.sort((a, b) => b.val - a.val);

	const mergeDist = points2D.length < 500 ? 0.09 : 0.085;
	const maxPeaks = points2D.length < 500 ? 6 : 8;
	const selectedPeaks: { x: number; y: number; val: number }[] = [];

	for (const p of candidatePeaks) {
		if (!selectedPeaks.some((sp) => Math.hypot(p.x - sp.x, p.y - sp.y) < mergeDist)) {
			selectedPeaks.push(p);
		}
		if (selectedPeaks.length >= maxPeaks) break;
	}

	if (selectedPeaks.length === 0) {
		selectedPeaks.push({ x: 0.5, y: 0.5, val: 1.0 });
	}

	const clusters: PeakCluster[] = selectedPeaks.map((p, idx) => ({
		id: idx,
		x: p.x,
		y: p.y,
		density: p.val,
		domain: `领域 ${idx + 1}`,
		badge: String(idx + 1),
		notes: [],
	}));

	for (const pt of points2D) {
		let closestDist = Infinity;
		let closestId = 0;
		for (let k = 0; k < clusters.length; k++) {
			const c = clusters[k];
			const d = Math.hypot(pt.x - c.x, pt.y - c.y);
			if (d < closestDist) {
				closestDist = d;
				closestId = k;
			}
		}
		pt.clusterId = closestId;
		clusters[closestId].notes.push(pt);
	}

	finalizeClusters(clusters);
	return clusters;
}

function reusePreviousClusters(
	points2D: Point2D[],
	previousClusters: PeakCluster[],
	prevPointByPath: Map<string, Point2D>,
	anchorMask: Uint8Array,
	densityGrid: number[][],
	gridW: number,
	gridH: number,
	gridMin: number,
	gridMax: number
): PeakCluster[] {
	const stepX = gridW > 1 ? (gridMax - gridMin) / (gridW - 1) : 1;
	const stepY = gridH > 1 ? (gridMax - gridMin) / (gridH - 1) : 1;

	const clusters: PeakCluster[] = previousClusters.map((c) => {
		const gx = Math.min(gridW - 1, Math.max(0, Math.round((c.x - gridMin) / stepX)));
		const gy = Math.min(gridH - 1, Math.max(0, Math.round((c.y - gridMin) / stepY)));
		return {
			id: c.id,
			x: c.x,
			y: c.y,
			density: densityGrid[gy]?.[gx] ?? c.density,
			domain: c.domain,
			badge: c.badge,
			notes: [],
		};
	});

	const clusterById = new Map<number, PeakCluster>();
	for (const c of clusters) {
		clusterById.set(c.id, c);
	}

	for (let i = 0; i < points2D.length; i++) {
		const pt = points2D[i];
		if (anchorMask[i] === 1) {
			const prev = prevPointByPath.get(pt.path);
			const preserved = prev ? clusterById.get(prev.clusterId) : undefined;
			if (preserved) {
				pt.clusterId = preserved.id;
				preserved.notes.push(pt);
				continue;
			}
		}
		let closestDist = Infinity;
		let closestCluster = clusters[0];
		for (let k = 0; k < clusters.length; k++) {
			const c = clusters[k];
			const d = Math.hypot(pt.x - c.x, pt.y - c.y);
			if (d < closestDist) {
				closestDist = d;
				closestCluster = c;
			}
		}
		pt.clusterId = closestCluster.id;
		closestCluster.notes.push(pt);
	}

	finalizeClusters(clusters);
	return clusters;
}

function finalizeClusters(clusters: PeakCluster[]): void {
	for (const c of clusters) {
		c.notes.sort((a, b) => {
			const distA = Math.hypot(a.x - c.x, a.y - c.y);
			const distB = Math.hypot(b.x - c.x, b.y - c.y);
			return distA - distB;
		});
		c.firstCtime =
			c.notes.length > 0 ? Math.min(...c.notes.map((n) => n.ctime ?? Infinity)) : 0;
	}
}

export class SpatialComputer {
	private buildResult(
		points2D: Point2D[],
		layoutMode: "full" | "incremental",
		changedRatio: number,
		elapsedMs: number,
		previousClusters?: PeakCluster[],
		prevPointByPath?: Map<string, Point2D>,
		anchorMask?: Uint8Array
	): ComputeMapResult {
		const gridPad = 0.15;
		const gridMin = -gridPad;
		const gridMax = 1.0 + gridPad;
		const gridW = 160;
		const gridH = 160;
		const densityGrid = computeDensityGrid(points2D, gridW, gridH, [gridMin, gridMax]);

		const clusters =
			layoutMode === "incremental" &&
			previousClusters &&
			previousClusters.length > 0 &&
			prevPointByPath &&
			anchorMask
				? reusePreviousClusters(
						points2D,
						previousClusters,
						prevPointByPath,
						anchorMask,
						densityGrid,
						gridW,
						gridH,
						gridMin,
						gridMax
					)
				: buildClustersFromDensity(points2D, densityGrid, gridW, gridH, gridMin, gridMax);

		return {
			points: points2D,
			clusters,
			densityGrid,
			gridWidth: gridW,
			gridHeight: gridH,
			gridBounds: [gridMin, gridMax],
			minX: gridMin,
			maxX: gridMax,
			minY: gridMin,
			maxY: gridMax,
			timestamp: Date.now(),
			layoutMode,
			changedRatio,
			elapsedMs,
		};
	}

	computeMapData(
		cachedList: CachedEmbedding[],
		_themeLevels: number = 24
	): MapData {
		const dim = validateCachedVectors(cachedList);
		const count = cachedList.length;
		const rawVectors = packRows(cachedList, dim);
		const vectors = meanCenterAndNormalizeRows(rawVectors, count, dim);
		const nNeighbors = Math.min(15, Math.max(2, Math.floor(count / 3)));
		const start = typeof performance !== "undefined" ? performance.now() : Date.now();
		const coords = fitFastUmap(vectors, count, dim, { nNeighbors });
		const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
		validateCoords(coords, count);

		const points2D: Point2D[] = new Array<Point2D>(count);
		for (let idx = 0; idx < count; idx++) {
			const item = cachedList[idx];
			points2D[idx] = {
				path: item.path,
				title: item.title,
				folder: item.folder || "/",
				x: coords[idx * 2],
				y: coords[idx * 2 + 1],
				clusterId: 0,
				ctime: item.ctime || item.mtime || Date.now(),
			};
		}
		return this.buildResult(points2D, "full", 1, elapsedMs);
	}

	async computeMapDataAsync(
		cachedList: CachedEmbedding[],
		_themeLevels: number = 24,
		options: ComputeMapOptions = {}
	): Promise<ComputeMapResult> {
		if (options.signal?.aborted) {
			throw createAbortError();
		}

		const dim = validateCachedVectors(cachedList);
		const count = cachedList.length;
		const previousMapData = options.forceFullRebuild ? null : options.previousMapData ?? null;
		const changedPaths = options.changedPaths;
		const shouldAbort = () => Boolean(options.signal?.aborted);

		if (previousMapData && previousMapData.points.length >= 3) {
			const prevPointByPath = new Map<string, Point2D>();
			for (const pt of previousMapData.points) {
				prevPointByPath.set(pt.path, pt);
			}

			const currentPaths = new Set<string>();
			const anchors: CachedEmbedding[] = [];
			const targets: CachedEmbedding[] = [];
			const anchorMask = new Uint8Array(count);

			for (let i = 0; i < count; i++) {
				const item = cachedList[i];
				currentPaths.add(item.path);
				const prev = prevPointByPath.get(item.path);
				const isAnchor =
					Boolean(prev && Number.isFinite(prev.x) && Number.isFinite(prev.y)) &&
					!changedPaths?.has(item.path);
				if (isAnchor) {
					anchors.push(item);
					anchorMask[i] = 1;
				} else {
					targets.push(item);
				}
			}

			let deletedCount = 0;
			for (const prevPath of prevPointByPath.keys()) {
				if (!currentPaths.has(prevPath)) deletedCount++;
			}

			const totalDenom = Math.max(previousMapData.points.length, count, 1);
			const changedRatio = (targets.length + deletedCount) / totalDenom;

			if (anchors.length >= 3 && changedRatio < INCREMENTAL_DRIFT_THRESHOLD) {
				const start = typeof performance !== "undefined" ? performance.now() : Date.now();
				let targetCoords = new Float32Array(targets.length * 2);
				let elapsedMs = 0;

				if (targets.length > 0) {
					const allRawVectors = packRows(cachedList, dim);
					const corpusMean = computeRowMean(allRawVectors, count, dim);
					const rawExistingVectors = packRows(anchors, dim);
					const existingVectors = meanCenterAndNormalizeRows(
						rawExistingVectors,
						anchors.length,
						dim,
						corpusMean
					);
					const existingCoords = new Float32Array(anchors.length * 2);
					for (let i = 0; i < anchors.length; i++) {
						const prev = prevPointByPath.get(anchors[i].path)!;
						existingCoords[i * 2] = prev.x;
						existingCoords[i * 2 + 1] = prev.y;
					}
					const rawNewVectors = packRows(targets, dim);
					const newVectors = meanCenterAndNormalizeRows(
						rawNewVectors,
						targets.length,
						dim,
						corpusMean
					);
					const k = Math.min(12, Math.max(2, anchors.length));

					let workerRes: { coords: Float32Array; elapsedMs: number } | null = null;
					if (!options.disableWorker) {
						workerRes = await runInBlobWorker(
							{
								type: "incremental",
								existingVectors,
								existingCoords,
								existingCount: anchors.length,
								newVectors,
								newCount: targets.length,
								dim,
								k,
								seed: options.seed,
							},
							[existingVectors.buffer, existingCoords.buffer, newVectors.buffer],
							options.onProgress,
							options.signal
						);
					}

					if (workerRes) {
						targetCoords = workerRes.coords;
						elapsedMs = workerRes.elapsedMs;
					} else {
						targetCoords = projectIncremental(
							existingVectors,
							existingCoords,
							anchors.length,
							newVectors,
							targets.length,
							dim,
							{
								k,
								seed: options.seed,
								onProgress: options.onProgress,
								shouldAbort,
							}
						);
						elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
					}
					validateCoords(targetCoords, targets.length);
				}

				const points2D: Point2D[] = new Array<Point2D>(count);
				let targetCursor = 0;
				for (let i = 0; i < count; i++) {
					const item = cachedList[i];
					if (anchorMask[i] === 1) {
						const prev = prevPointByPath.get(item.path)!;
						points2D[i] = {
							path: item.path,
							title: item.title,
							folder: item.folder || "/",
							x: prev.x,
							y: prev.y,
							clusterId: prev.clusterId,
							ctime: item.ctime || item.mtime || Date.now(),
						};
					} else {
						const x = targetCoords[targetCursor * 2];
						const y = targetCoords[targetCursor * 2 + 1];
						targetCursor++;
						points2D[i] = {
							path: item.path,
							title: item.title,
							folder: item.folder || "/",
							x,
							y,
							clusterId: 0,
							ctime: item.ctime || item.mtime || Date.now(),
						};
					}
				}

				options.onProgress?.(100, "Incremental layout complete.");
				return this.buildResult(
					points2D,
					"incremental",
					changedRatio,
					elapsedMs,
					previousMapData.clusters,
					prevPointByPath,
					anchorMask
				);
			}

			return this.runFullAsync(cachedList, dim, changedRatio, options, shouldAbort);
		}

		return this.runFullAsync(cachedList, dim, 1, options, shouldAbort);
	}

	private async runFullAsync(
		cachedList: CachedEmbedding[],
		dim: number,
		changedRatio: number,
		options: ComputeMapOptions,
		shouldAbort: () => boolean
	): Promise<ComputeMapResult> {
		const count = cachedList.length;
		const rawVectors = packRows(cachedList, dim);
		const vectors = meanCenterAndNormalizeRows(rawVectors, count, dim);
		const nNeighbors = Math.min(15, Math.max(2, Math.floor(count / 3)));
		const start = typeof performance !== "undefined" ? performance.now() : Date.now();

		let coords: Float32Array;
		let elapsedMs: number;
		let workerRes: { coords: Float32Array; elapsedMs: number } | null = null;

		if (!options.disableWorker) {
			workerRes = await runInBlobWorker(
				{
					type: "full",
					vectors,
					count,
					dim,
					nNeighbors,
					nEpochs: options.nEpochs,
					seed: options.seed,
				},
				[vectors.buffer],
				options.onProgress,
				options.signal
			);
		}

		if (workerRes) {
			coords = workerRes.coords;
			elapsedMs = workerRes.elapsedMs;
		} else {
			coords = fitFastUmap(vectors, count, dim, {
				nNeighbors,
				nEpochs: options.nEpochs,
				seed: options.seed,
				onProgress: options.onProgress,
				shouldAbort,
			});
			elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - start;
		}

		validateCoords(coords, count);

		const points2D: Point2D[] = new Array<Point2D>(count);
		for (let idx = 0; idx < count; idx++) {
			const item = cachedList[idx];
			points2D[idx] = {
				path: item.path,
				title: item.title,
				folder: item.folder || "/",
				x: coords[idx * 2],
				y: coords[idx * 2 + 1],
				clusterId: 0,
				ctime: item.ctime || item.mtime || Date.now(),
			};
		}

		return this.buildResult(points2D, "full", changedRatio, elapsedMs);
	}
}
