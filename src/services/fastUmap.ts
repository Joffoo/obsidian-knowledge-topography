export const UMAP_CURVE_A = 1.4077742153292219;
export const UMAP_CURVE_B = 0.9463908848881287;
export const DEFAULT_PROJECTION_DIM = 48;
export const DEFAULT_NEIGHBORS = 15;
export const DEFAULT_EPOCHS = 180;
export const DEFAULT_NEG_SAMPLE_RATE = 5;
export const EXACT_KNN_THRESHOLD = 3000;

export interface FastUmapOptions {
	nNeighbors?: number;
	nEpochs?: number;
	projectionDim?: number;
	negSampleRate?: number;
	seed?: number;
	onProgress?: (percent: number, message: string) => void;
	shouldAbort?: () => boolean;
}

export interface IncrementalProjectionOptions {
	k?: number;
	steps?: number;
	negAnchors?: number;
	seed?: number;
	onProgress?: (percent: number, message: string) => void;
	shouldAbort?: () => boolean;
}

class XorShift32 {
	private state: number;

	constructor(seed: number) {
		this.state = (seed | 0) === 0 ? 0x9e3779b9 : seed | 0;
	}

	nextUint32(): number {
		let x = this.state;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.state = x;
		return x >>> 0;
	}

	nextFloat(): number {
		return this.nextUint32() / 4294967296;
	}

	nextInt(maxExclusive: number): number {
		if (maxExclusive <= 1) return 0;
		return this.nextUint32() % maxExclusive;
	}
}

export function flattenVectors(vectors: number[][], dim: number): Float32Array {
	const count = vectors.length;
	const out = new Float32Array(count * dim);
	for (let i = 0; i < count; i++) {
		const row = vectors[i];
		const base = i * dim;
		for (let d = 0; d < dim; d++) {
			out[base + d] = row[d];
		}
	}
	return out;
}

function l2NormalizeRow(arr: Float32Array, offset: number, len: number): void {
	let sumSq = 0;
	const end = offset + len;
	let i = offset;
	for (; i + 3 < end; i += 4) {
		const v0 = arr[i];
		const v1 = arr[i + 1];
		const v2 = arr[i + 2];
		const v3 = arr[i + 3];
		sumSq += v0 * v0 + v1 * v1 + v2 * v2 + v3 * v3;
	}
	for (; i < end; i++) {
		const v = arr[i];
		sumSq += v * v;
	}
	if (sumSq > 1e-24) {
		const inv = 1 / Math.sqrt(sumSq);
		for (let j = offset; j < end; j++) {
			arr[j] *= inv;
		}
	}
}

function dotUnrolled(
	a: Float32Array,
	aOff: number,
	b: Float32Array,
	bOff: number,
	len: number
): number {
	let s0 = 0;
	let s1 = 0;
	let s2 = 0;
	let s3 = 0;
	let i = 0;
	for (; i + 7 < len; i += 8) {
		s0 += a[aOff + i] * b[bOff + i] + a[aOff + i + 4] * b[bOff + i + 4];
		s1 += a[aOff + i + 1] * b[bOff + i + 1] + a[aOff + i + 5] * b[bOff + i + 5];
		s2 += a[aOff + i + 2] * b[bOff + i + 2] + a[aOff + i + 6] * b[bOff + i + 6];
		s3 += a[aOff + i + 3] * b[bOff + i + 3] + a[aOff + i + 7] * b[bOff + i + 7];
	}
	let sum = s0 + s1 + s2 + s3;
	for (; i < len; i++) {
		sum += a[aOff + i] * b[bOff + i];
	}
	return sum;
}

function computeVectorNorm(arr: Float32Array, offset: number, len: number): number {
	let s0 = 0;
	let s1 = 0;
	let s2 = 0;
	let s3 = 0;
	let i = 0;
	for (; i + 7 < len; i += 8) {
		const a0 = arr[offset + i];
		const a1 = arr[offset + i + 1];
		const a2 = arr[offset + i + 2];
		const a3 = arr[offset + i + 3];
		const a4 = arr[offset + i + 4];
		const a5 = arr[offset + i + 5];
		const a6 = arr[offset + i + 6];
		const a7 = arr[offset + i + 7];
		s0 += a0 * a0 + a4 * a4;
		s1 += a1 * a1 + a5 * a5;
		s2 += a2 * a2 + a6 * a6;
		s3 += a3 * a3 + a7 * a7;
	}
	let sum = s0 + s1 + s2 + s3;
	for (; i < len; i++) {
		const v = arr[offset + i];
		sum += v * v;
	}
	return Math.sqrt(sum);
}

function dotAndNormSqB(
	a: Float32Array,
	aOff: number,
	b: Float32Array,
	bOff: number,
	len: number
): { dot: number; normSqB: number } {
	let dot = 0;
	let normSqB = 0;
	let i = 0;
	for (; i + 3 < len; i += 4) {
		const a0 = a[aOff + i];
		const a1 = a[aOff + i + 1];
		const a2 = a[aOff + i + 2];
		const a3 = a[aOff + i + 3];
		const b0 = b[bOff + i];
		const b1 = b[bOff + i + 1];
		const b2 = b[bOff + i + 2];
		const b3 = b[bOff + i + 3];
		dot += a0 * b0 + a1 * b1 + a2 * b2 + a3 * b3;
		normSqB += b0 * b0 + b1 * b1 + b2 * b2 + b3 * b3;
	}
	for (; i < len; i++) {
		const bv = b[bOff + i];
		dot += a[aOff + i] * bv;
		normSqB += bv * bv;
	}
	return { dot, normSqB };
}

function projectToSketch(
	vectors: Float32Array,
	count: number,
	dim: number,
	targetDim: number,
	seed: number
): { data: Float32Array; dim: number } {
	if (dim <= targetDim) {
		const copy = new Float32Array(vectors.length);
		copy.set(vectors);
		for (let i = 0; i < count; i++) {
			l2NormalizeRow(copy, i * dim, dim);
		}
		return { data: copy, dim };
	}

	const rng = new XorShift32(seed ^ 0x517cc1b7);
	const buckets = new Int32Array(dim);
	const signs = new Float32Array(dim);
	for (let d = 0; d < dim; d++) {
		buckets[d] = rng.nextInt(targetDim);
		signs[d] = (rng.nextUint32() & 1) === 0 ? 1 : -1;
	}

	const out = new Float32Array(count * targetDim);
	for (let i = 0; i < count; i++) {
		const srcOff = i * dim;
		const dstOff = i * targetDim;
		for (let d = 0; d < dim; d++) {
			out[dstOff + buckets[d]] += vectors[srcOff + d] * signs[d];
		}
		l2NormalizeRow(out, dstOff, targetDim);
	}
	return { data: out, dim: targetDim };
}

function updateNeighborSlot(
	indices: Int32Array,
	distsSq: Float32Array,
	worstSlot: Int32Array,
	row: number,
	k: number,
	candidate: number,
	distSq: number
): boolean {
	const base = row * k;
	const ws = worstSlot[row];
	if (distSq >= distsSq[base + ws]) {
		return false;
	}
	for (let m = 0; m < k; m++) {
		if (indices[base + m] === candidate) {
			return false;
		}
	}
	indices[base + ws] = candidate;
	distsSq[base + ws] = distSq;
	let newWorst = 0;
	let newWorstDist = distsSq[base];
	for (let m = 1; m < k; m++) {
		const d = distsSq[base + m];
		if (d > newWorstDist) {
			newWorstDist = d;
			newWorst = m;
		}
	}
	worstSlot[row] = newWorst;
	return true;
}

function finalizeKnnBuffers(
	indices: Int32Array,
	distsSq: Float32Array,
	count: number,
	k: number
): { indices: Int32Array; dists: Float32Array } {
	const dists = new Float32Array(count * k);
	for (let i = 0; i < count; i++) {
		const base = i * k;
		for (let m = 0; m < k; m++) {
			const d2 = distsSq[base + m];
			dists[base + m] = d2 < Infinity && d2 > 0 ? Math.sqrt(d2) : d2 === Infinity ? Infinity : 0;
		}
		for (let a = 1; a < k; a++) {
			const curD = dists[base + a];
			const curI = indices[base + a];
			let b = a - 1;
			while (b >= 0 && dists[base + b] > curD) {
				dists[base + b + 1] = dists[base + b];
				indices[base + b + 1] = indices[base + b];
				b--;
			}
			dists[base + b + 1] = curD;
			indices[base + b + 1] = curI;
		}
	}
	return { indices, dists };
}

function computeExactKnn(
	data: Float32Array,
	count: number,
	dim: number,
	k: number,
	shouldAbort?: () => boolean
): { indices: Int32Array; dists: Float32Array } {
	const indices = new Int32Array(count * k);
	indices.fill(-1);
	const distsSq = new Float32Array(count * k);
	distsSq.fill(Infinity);
	const worstSlot = new Int32Array(count);

	for (let i = 0; i < count; i++) {
		if ((i & 63) === 0 && shouldAbort?.()) {
			throw createAbortError();
		}
		const iOff = i * dim;
		const iBase = i * k;
		let iWorst = worstSlot[i];
		let iWorstDist = distsSq[iBase + iWorst];

		for (let j = i + 1; j < count; j++) {
			const dot = dotUnrolled(data, iOff, data, j * dim, dim);
			const d2 = 2 - 2 * dot;
			const clampedD2 = d2 > 0 ? d2 : 0;

			if (clampedD2 < iWorstDist) {
				indices[iBase + iWorst] = j;
				distsSq[iBase + iWorst] = clampedD2;
				let nw = 0;
				let nwd = distsSq[iBase];
				for (let m = 1; m < k; m++) {
					const val = distsSq[iBase + m];
					if (val > nwd) {
						nwd = val;
						nw = m;
					}
				}
				iWorst = nw;
				iWorstDist = nwd;
			}

			const jBase = j * k;
			const jWorst = worstSlot[j];
			if (clampedD2 < distsSq[jBase + jWorst]) {
				indices[jBase + jWorst] = i;
				distsSq[jBase + jWorst] = clampedD2;
				let nw = 0;
				let nwd = distsSq[jBase];
				for (let m = 1; m < k; m++) {
					const val = distsSq[jBase + m];
					if (val > nwd) {
						nwd = val;
						nw = m;
					}
				}
				worstSlot[j] = nw;
			}
		}
		worstSlot[i] = iWorst;
	}

	return finalizeKnnBuffers(indices, distsSq, count, k);
}

function splitRpNode(
	data: Float32Array,
	dim: number,
	nodeIndices: Int32Array,
	start: number,
	end: number,
	depth: number,
	leafSize: number,
	maxDepth: number,
	rng: XorShift32,
	leaves: Int32Array[]
): void {
	const len = end - start;
	if (len <= leafSize || depth >= maxDepth) {
		leaves.push(nodeIndices.slice(start, end));
		return;
	}

	const a = nodeIndices[start + rng.nextInt(len)];
	let b = nodeIndices[start + rng.nextInt(len)];
	if (a === b) {
		b = nodeIndices[start + ((rng.nextInt(len - 1) + 1) % len)];
	}
	const aOff = a * dim;
	const bOff = b * dim;
	const dir = new Float32Array(dim);
	let normSq = 0;
	for (let d = 0; d < dim; d++) {
		const diff = data[aOff + d] - data[bOff + d];
		dir[d] = diff;
		normSq += diff * diff;
	}
	if (normSq < 1e-18) {
		leaves.push(nodeIndices.slice(start, end));
		return;
	}

	const projs = new Float32Array(len);
	let mean = 0;
	for (let idx = 0; idx < len; idx++) {
		const pOff = nodeIndices[start + idx] * dim;
		const val = dotUnrolled(data, pOff, dir, 0, dim);
		projs[idx] = val;
		mean += val;
	}
	mean /= len;

	let left = 0;
	let right = len - 1;
	while (left <= right) {
		while (left <= right && projs[left] <= mean) left++;
		while (left <= right && projs[right] > mean) right--;
		if (left < right) {
			const tmpIdx = nodeIndices[start + left];
			nodeIndices[start + left] = nodeIndices[start + right];
			nodeIndices[start + right] = tmpIdx;
			const tmpP = projs[left];
			projs[left] = projs[right];
			projs[right] = tmpP;
			left++;
			right--;
		}
	}

	const splitPos = start + left;
	if (splitPos === start || splitPos === end) {
		const mid = start + (len >> 1);
		splitRpNode(data, dim, nodeIndices, start, mid, depth + 1, leafSize, maxDepth, rng, leaves);
		splitRpNode(data, dim, nodeIndices, mid, end, depth + 1, leafSize, maxDepth, rng, leaves);
		return;
	}

	splitRpNode(data, dim, nodeIndices, start, splitPos, depth + 1, leafSize, maxDepth, rng, leaves);
	splitRpNode(data, dim, nodeIndices, splitPos, end, depth + 1, leafSize, maxDepth, rng, leaves);
}

function computeApproxKnn(
	data: Float32Array,
	count: number,
	dim: number,
	k: number,
	seed: number,
	shouldAbort?: () => boolean
): { indices: Int32Array; dists: Float32Array } {
	const rng = new XorShift32(seed ^ 0x2c1b3c6d);
	const indices = new Int32Array(count * k);
	indices.fill(-1);
	const distsSq = new Float32Array(count * k);
	distsSq.fill(Infinity);
	const worstSlot = new Int32Array(count);

	const nTrees = 8;
	const leafSize = Math.max(k * 2, 32);
	const maxDepth = 16;
	const workIndices = new Int32Array(count);

	for (let t = 0; t < nTrees; t++) {
		if (shouldAbort?.()) {
			throw createAbortError();
		}
		for (let i = 0; i < count; i++) workIndices[i] = i;
		const leaves: Int32Array[] = [];
		splitRpNode(data, dim, workIndices, 0, count, 0, leafSize, maxDepth, rng, leaves);

		for (let l = 0; l < leaves.length; l++) {
			const leaf = leaves[l];
			const len = leaf.length;
			for (let a = 0; a < len; a++) {
				const u = leaf[a];
				const uOff = u * dim;
				for (let b = a + 1; b < len; b++) {
					const v = leaf[b];
					const dot = dotUnrolled(data, uOff, data, v * dim, dim);
					const d2 = 2 - 2 * dot;
					const clampedD2 = d2 > 0 ? d2 : 0;
					updateNeighborSlot(indices, distsSq, worstSlot, u, k, v, clampedD2);
					updateNeighborSlot(indices, distsSq, worstSlot, v, k, u, clampedD2);
				}
			}
		}
	}

	const maxCandidates = Math.min(k * 2, 28);
	const maxIter = 5;
	for (let iter = 0; iter < maxIter; iter++) {
		if (shouldAbort?.()) {
			throw createAbortError();
		}
		const reverse: number[][] = Array.from({ length: count }, () => []);
		for (let u = 0; u < count; u++) {
			const base = u * k;
			for (let m = 0; m < k; m++) {
				const v = indices[base + m];
				if (v >= 0 && reverse[v].length < k) {
					reverse[v].push(u);
				}
			}
		}

		let updates = 0;
		const candidates = new Int32Array(maxCandidates);
		for (let u = 0; u < count; u++) {
			let cLen = 0;
			const base = u * k;
			for (let m = 0; m < k && cLen < maxCandidates; m++) {
				const v = indices[base + m];
				if (v >= 0) candidates[cLen++] = v;
			}
			const rev = reverse[u];
			for (let m = 0; m < rev.length && cLen < maxCandidates; m++) {
				candidates[cLen++] = rev[m];
			}

			for (let a = 0; a < cLen; a++) {
				const p = candidates[a];
				const pOff = p * dim;
				for (let b = a + 1; b < cLen; b++) {
					const q = candidates[b];
					if (p === q) continue;
					const dot = dotUnrolled(data, pOff, data, q * dim, dim);
					const d2 = 2 - 2 * dot;
					const clampedD2 = d2 > 0 ? d2 : 0;
					if (updateNeighborSlot(indices, distsSq, worstSlot, p, k, q, clampedD2)) updates++;
					if (updateNeighborSlot(indices, distsSq, worstSlot, q, k, p, clampedD2)) updates++;
				}
			}
		}

		if (updates < count * 0.002) {
			break;
		}
	}

	for (let i = 0; i < count; i++) {
		const base = i * k;
		for (let m = 0; m < k; m++) {
			if (indices[base + m] < 0) {
				let pick = rng.nextInt(count);
				if (pick === i) pick = (pick + 1) % count;
				const dot = dotUnrolled(data, i * dim, data, pick * dim, dim);
				const d2 = 2 - 2 * dot;
				indices[base + m] = pick;
				distsSq[base + m] = d2 > 0 ? d2 : 0;
			}
		}
	}

	return finalizeKnnBuffers(indices, distsSq, count, k);
}

interface FuzzyGraph {
	head: Int32Array;
	tail: Int32Array;
	weight: Float32Array;
	edgeCount: number;
}

function buildFuzzySimplicialSet(
	knnIndices: Int32Array,
	knnDists: Float32Array,
	count: number,
	k: number
): FuzzyGraph {
	const target = Math.log2(k);
	const tolerance = 1e-5;
	const nIter = 64;
	const rho = new Float32Array(count);
	const sigma = new Float32Array(count);

	let meanDist = 0;
	for (let idx = 0; idx < knnDists.length; idx++) {
		meanDist += knnDists[idx];
	}
	meanDist = knnDists.length > 0 ? meanDist / knnDists.length : 1;

	for (let i = 0; i < count; i++) {
		const base = i * k;
		let firstNonZero = 0;
		for (let j = 0; j < k; j++) {
			const d = knnDists[base + j];
			if (d > 0) {
				firstNonZero = d;
				break;
			}
		}
		rho[i] = firstNonZero;

		let lo = 0;
		let hi = Infinity;
		let mid = 1;
		for (let iter = 0; iter < nIter; iter++) {
			let psum = 0;
			for (let j = 0; j < k; j++) {
				const d = knnDists[base + j] - rho[i];
				psum += d <= 0 ? 1 : Math.exp(-d / mid);
			}
			if (Math.abs(psum - target) < tolerance) {
				break;
			}
			if (psum > target) {
				hi = mid;
				mid = (lo + hi) * 0.5;
			} else {
				lo = mid;
				if (!Number.isFinite(hi)) {
					mid *= 2;
				} else {
					mid = (lo + hi) * 0.5;
				}
			}
		}

		let minSigma = 1e-3 * meanDist;
		if (rho[i] > 0) {
			let rowMean = 0;
			for (let j = 0; j < k; j++) rowMean += knnDists[base + j];
			rowMean /= k;
			if (mid < 1e-3 * rowMean) {
				minSigma = 1e-3 * rowMean;
			}
		}
		sigma[i] = mid < minSigma ? minSigma : mid;
	}

	const edgeMap = new Map<number, number>();
	for (let i = 0; i < count; i++) {
		const base = i * k;
		const ri = rho[i];
		const invSi = 1 / sigma[i];
		for (let j = 0; j < k; j++) {
			const neighbor = knnIndices[base + j];
			if (neighbor < 0 || neighbor === i) continue;
			const d = knnDists[base + j] - ri;
			const w = d <= 0 ? 1 : Math.exp(-d * invSi);
			const u = i < neighbor ? i : neighbor;
			const v = i < neighbor ? neighbor : i;
			const key = u * count + v;
			const prev = edgeMap.get(key);
			if (prev === undefined) {
				edgeMap.set(key, w);
			} else {
				edgeMap.set(key, prev + w - prev * w);
			}
		}
	}

	const edgeCount = edgeMap.size;
	const head = new Int32Array(edgeCount);
	const tail = new Int32Array(edgeCount);
	const weight = new Float32Array(edgeCount);
	let e = 0;
	for (const [key, w] of edgeMap.entries()) {
		const u = Math.floor(key / count);
		const v = key - u * count;
		head[e] = u;
		tail[e] = v;
		weight[e] = w;
		e++;
	}
	return { head, tail, weight, edgeCount };
}

function initializePca2D(
	data: Float32Array,
	count: number,
	dim: number,
	seed: number
): Float32Array {
	const centered = new Float32Array(count * dim);
	const mean = new Float32Array(dim);
	for (let i = 0; i < count; i++) {
		const off = i * dim;
		for (let d = 0; d < dim; d++) {
			mean[d] += data[off + d];
		}
	}
	const invN = 1 / count;
	for (let d = 0; d < dim; d++) mean[d] *= invN;
	for (let i = 0; i < count; i++) {
		const off = i * dim;
		for (let d = 0; d < dim; d++) {
			centered[off + d] = data[off + d] - mean[d];
		}
	}

	const rng = new XorShift32(seed ^ 0x85ebca6b);
	const v1 = new Float32Array(dim);
	const v2 = new Float32Array(dim);
	const nextV = new Float32Array(dim);
	const proj = new Float32Array(count);

	for (let d = 0; d < dim; d++) {
		v1[d] = rng.nextFloat() - 0.5;
		v2[d] = rng.nextFloat() - 0.5;
	}
	l2NormalizeRow(v1, 0, dim);

	const iterations = 14;
	for (let it = 0; it < iterations; it++) {
		for (let i = 0; i < count; i++) {
			proj[i] = dotUnrolled(centered, i * dim, v1, 0, dim);
		}
		nextV.fill(0);
		for (let i = 0; i < count; i++) {
			const s = proj[i];
			const off = i * dim;
			for (let d = 0; d < dim; d++) {
				nextV[d] += s * centered[off + d];
			}
		}
		v1.set(nextV);
		l2NormalizeRow(v1, 0, dim);
	}

	let overlap = dotUnrolled(v2, 0, v1, 0, dim);
	for (let d = 0; d < dim; d++) v2[d] -= overlap * v1[d];
	l2NormalizeRow(v2, 0, dim);

	for (let it = 0; it < iterations; it++) {
		for (let i = 0; i < count; i++) {
			proj[i] = dotUnrolled(centered, i * dim, v2, 0, dim);
		}
		nextV.fill(0);
		for (let i = 0; i < count; i++) {
			const s = proj[i];
			const off = i * dim;
			for (let d = 0; d < dim; d++) {
				nextV[d] += s * centered[off + d];
			}
		}
		overlap = dotUnrolled(nextV, 0, v1, 0, dim);
		for (let d = 0; d < dim; d++) {
			v2[d] = nextV[d] - overlap * v1[d];
		}
		l2NormalizeRow(v2, 0, dim);
	}

	const emb = new Float32Array(count * 2);
	let maxAbs = 0;
	for (let i = 0; i < count; i++) {
		const off = i * dim;
		const x = dotUnrolled(centered, off, v1, 0, dim);
		const y = dotUnrolled(centered, off, v2, 0, dim);
		emb[i * 2] = x;
		emb[i * 2 + 1] = y;
		const ax = Math.abs(x);
		const ay = Math.abs(y);
		if (ax > maxAbs) maxAbs = ax;
		if (ay > maxAbs) maxAbs = ay;
	}

	const scale = maxAbs > 1e-12 ? 10 / maxAbs : 1;
	for (let i = 0; i < emb.length; i++) {
		emb[i] *= scale;
	}
	return emb;
}

function clampCoordGrad(value: number): number {
	if (value > 4) return 4;
	if (value < -4) return -4;
	return value;
}

function powBApprox(d2: number): number {
	return d2 / Math.sqrt(Math.sqrt(Math.sqrt(Math.sqrt(d2))));
}

function createAbortError(): Error {
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

export function normalizeCoordsUnit(coords: Float32Array, count: number): Float32Array {
	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < count; i++) {
		const x = coords[i * 2];
		const y = coords[i * 2 + 1];
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			throw new Error("Invalid non-finite coordinates generated during UMAP layout.");
		}
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	const spanX = maxX - minX;
	const spanY = maxY - minY;
	const invSpanX = spanX > 1e-12 ? 1 / spanX : 0;
	const invSpanY = spanY > 1e-12 ? 1 / spanY : 0;
	for (let i = 0; i < count; i++) {
		coords[i * 2] = invSpanX > 0 ? (coords[i * 2] - minX) * invSpanX : 0.5;
		coords[i * 2 + 1] = invSpanY > 0 ? (coords[i * 2 + 1] - minY) * invSpanY : 0.5;
	}
	return coords;
}

export function fitFastUmap(
	vectors: Float32Array,
	count: number,
	dim: number,
	options: FastUmapOptions = {}
): Float32Array {
	if (count < 3) {
		throw new Error("At least 3 points are required for UMAP projection.");
	}
	if (dim <= 0 || vectors.length < count * dim) {
		throw new Error("Invalid vector buffer shape for UMAP projection.");
	}

	const nNeighbors = Math.min(options.nNeighbors ?? DEFAULT_NEIGHBORS, count - 1);
	const nEpochs = options.nEpochs ?? DEFAULT_EPOCHS;
	const projectionDim = options.projectionDim ?? DEFAULT_PROJECTION_DIM;
	const negSampleRate = options.negSampleRate ?? DEFAULT_NEG_SAMPLE_RATE;
	const seed = options.seed ?? 42;
	const onProgress = options.onProgress;
	const shouldAbort = options.shouldAbort;

	if (shouldAbort?.()) throw createAbortError();
	onProgress?.(8, "Projecting high-dimensional vectors...");

	const projected = projectToSketch(vectors, count, dim, projectionDim, seed);

	if (shouldAbort?.()) throw createAbortError();
	onProgress?.(20, "Building k-NN neighborhood graph...");

	const knn =
		count <= EXACT_KNN_THRESHOLD
			? computeExactKnn(projected.data, count, projected.dim, nNeighbors, shouldAbort)
			: computeApproxKnn(projected.data, count, projected.dim, nNeighbors, seed, shouldAbort);

	if (shouldAbort?.()) throw createAbortError();
	onProgress?.(36, "Constructing fuzzy simplicial graph...");

	const graph = buildFuzzySimplicialSet(knn.indices, knn.dists, count, nNeighbors);

	if (shouldAbort?.()) throw createAbortError();
	onProgress?.(44, "Computing 2D PCA initialization...");

	const emb = initializePca2D(projected.data, count, projected.dim, seed);

	const edgeCount = graph.edgeCount;
	let maxWeight = 0;
	for (let e = 0; e < edgeCount; e++) {
		if (graph.weight[e] > maxWeight) maxWeight = graph.weight[e];
	}

	const epochsPerSample = new Float32Array(edgeCount);
	const epochsPerNegSample = new Float32Array(edgeCount);
	const epochOfNextSample = new Float32Array(edgeCount);
	const epochOfNextNegSample = new Float32Array(edgeCount);

	const weightThreshold = maxWeight > 0 ? maxWeight / nEpochs : 0;
	for (let e = 0; e < edgeCount; e++) {
		const w = graph.weight[e];
		if (w <= weightThreshold || maxWeight <= 0) {
			epochsPerSample[e] = -1;
			epochOfNextSample[e] = Infinity;
			epochsPerNegSample[e] = -1;
			epochOfNextNegSample[e] = Infinity;
		} else {
			const eps = maxWeight / w;
			epochsPerSample[e] = eps;
			epochOfNextSample[e] = eps;
			const epns = eps / negSampleRate;
			epochsPerNegSample[e] = epns;
			epochOfNextNegSample[e] = epns;
		}
	}

	const a = UMAP_CURVE_A;
	const b = UMAP_CURVE_B;
	const head = graph.head;
	const tail = graph.tail;
	const rng = new XorShift32(seed ^ 0xc2b2ae35);
	const progressStep = Math.max(1, Math.floor(nEpochs / 12));

	for (let epoch = 0; epoch < nEpochs; epoch++) {
		if (shouldAbort?.()) throw createAbortError();
		const alpha = 1 - epoch / nEpochs;

		for (let e = 0; e < edgeCount; e++) {
			if (epochOfNextSample[e] > epoch) continue;

			const i = head[e];
			const j = tail[e];
			const i2 = i * 2;
			const j2 = j * 2;

			const dx = emb[i2] - emb[j2];
			const dy = emb[i2 + 1] - emb[j2 + 1];
			const d2 = dx * dx + dy * dy;

			if (d2 > 0) {
				const d2b = powBApprox(d2);
				const gradCoeff = (-2 * a * b * (d2b / d2)) / (1 + a * d2b);
				const gx = clampCoordGrad(gradCoeff * dx) * alpha;
				const gy = clampCoordGrad(gradCoeff * dy) * alpha;
				emb[i2] += gx;
				emb[i2 + 1] += gy;
				emb[j2] -= gx;
				emb[j2 + 1] -= gy;
			}

			epochOfNextSample[e] += epochsPerSample[e];

			const nNeg = Math.floor((epoch - epochOfNextNegSample[e]) / epochsPerNegSample[e]);
			if (nNeg > 0) {
				const curX = emb[i2];
				const curY = emb[i2 + 1];
				let accX = curX;
				let accY = curY;

				for (let p = 0; p < nNeg; p++) {
					const kIdx = rng.nextInt(count);
					if (kIdx === i) continue;
					const k2 = kIdx * 2;
					const ndx = accX - emb[k2];
					const ndy = accY - emb[k2 + 1];
					const nd2 = ndx * ndx + ndy * ndy;
					if (nd2 > 0) {
						const nd2b = powBApprox(nd2);
						const nGradCoeff = (2 * b) / ((0.001 + nd2) * (1 + a * nd2b));
						accX += clampCoordGrad(nGradCoeff * ndx) * alpha;
						accY += clampCoordGrad(nGradCoeff * ndy) * alpha;
					}
				}
				emb[i2] = accX;
				emb[i2 + 1] = accY;
				epochOfNextNegSample[e] += nNeg * epochsPerNegSample[e];
			}
		}

		if (epoch % progressStep === 0 || epoch === nEpochs - 1) {
			const pct = 45 + Math.round(((epoch + 1) / nEpochs) * 52);
			onProgress?.(pct, `Optimizing 2D layout (${epoch + 1}/${nEpochs})...`);
		}
	}

	normalizeCoordsUnit(emb, count);
	onProgress?.(100, "Layout complete.");
	return emb;
}

export function projectIncremental(
	existingVectors: Float32Array,
	existingCoords: Float32Array,
	existingCount: number,
	newVectors: Float32Array,
	newCount: number,
	dim: number,
	options: IncrementalProjectionOptions = {}
): Float32Array {
	const out = new Float32Array(newCount * 2);
	if (newCount === 0) return out;
	if (existingCount <= 0 || dim <= 0) {
		throw new Error("Invalid anchor data for incremental projection.");
	}

	const k = Math.min(options.k ?? Math.min(12, Math.max(2, existingCount)), existingCount);
	const steps = options.steps ?? 20;
	const negAnchorsCount = Math.min(options.negAnchors ?? 8, existingCount);
	const seed = options.seed ?? 1337;
	const onProgress = options.onProgress;
	const shouldAbort = options.shouldAbort;

	const useTwoStage = dim > 64 && existingCount > 96;
	const sketchDim = 64;
	const tapsPerBucket = 4;
	const candidateCount = useTwoStage ? Math.min(existingCount, Math.max(k * 2, 24)) : existingCount;

	let existingSketch: Float32Array | null = null;
	let newSketch: Float32Array | null = null;
	if (useTwoStage) {
		const rngSketch = new XorShift32(seed ^ 0x517cc1b7);
		const totalTaps = sketchDim * tapsPerBucket;
		const tapIdx = new Int32Array(totalTaps);
		const tapSign = new Float32Array(totalTaps);
		const stride = dim / totalTaps;
		for (let t = 0; t < totalTaps; t++) {
			const baseIdx = Math.floor(t * stride);
			const jitter = Math.max(1, Math.floor(stride));
			tapIdx[t] = (baseIdx + rngSketch.nextInt(jitter)) % dim;
			tapSign[t] = (rngSketch.nextUint32() & 1) === 0 ? 1 : -1;
		}
		existingSketch = new Float32Array(existingCount * sketchDim);
		for (let i = 0; i < existingCount; i++) {
			const srcOff = i * dim;
			const dstOff = i * sketchDim;
			for (let b = 0; b < sketchDim; b++) {
				const p = b * 4;
				existingSketch[dstOff + b] =
					existingVectors[srcOff + tapIdx[p]] * tapSign[p] +
					existingVectors[srcOff + tapIdx[p + 1]] * tapSign[p + 1] +
					existingVectors[srcOff + tapIdx[p + 2]] * tapSign[p + 2] +
					existingVectors[srcOff + tapIdx[p + 3]] * tapSign[p + 3];
			}
			l2NormalizeRow(existingSketch, dstOff, sketchDim);
		}
		newSketch = new Float32Array(newCount * sketchDim);
		for (let q = 0; q < newCount; q++) {
			const srcOff = q * dim;
			const dstOff = q * sketchDim;
			for (let b = 0; b < sketchDim; b++) {
				const p = b * 4;
				newSketch[dstOff + b] =
					newVectors[srcOff + tapIdx[p]] * tapSign[p] +
					newVectors[srcOff + tapIdx[p + 1]] * tapSign[p + 1] +
					newVectors[srcOff + tapIdx[p + 2]] * tapSign[p + 2] +
					newVectors[srcOff + tapIdx[p + 3]] * tapSign[p + 3];
			}
			l2NormalizeRow(newSketch, dstOff, sketchDim);
		}
	}

	const anchorInvNorms = new Float32Array(existingCount);
	anchorInvNorms.fill(-1);

	const candIdx = useTwoStage ? new Int32Array(candidateCount) : null;
	const candSim = useTwoStage ? new Float32Array(candidateCount) : null;
	const topIdx = new Int32Array(k);
	const topSim = new Float32Array(k);
	const weights = new Float32Array(k);
	const negIds = new Int32Array(negAnchorsCount);

	for (let q = 0; q < newCount; q++) {
		if ((q & 15) === 0 && shouldAbort?.()) {
			throw createAbortError();
		}

		const qOff = q * dim;
		const qNorm = computeVectorNorm(newVectors, qOff, dim);
		const invQNorm = qNorm > 1e-12 ? 1 / qNorm : 0;

		topIdx.fill(0);
		topSim.fill(-Infinity);
		let worstPos = 0;
		let worstVal = -Infinity;

		if (useTwoStage && existingSketch && newSketch && candIdx && candSim) {
			const qSketchOff = q * sketchDim;
			candIdx.fill(0);
			candSim.fill(-Infinity);
			let cWorstPos = 0;
			let cWorstVal = -Infinity;

			for (let i = 0; i < existingCount; i++) {
				const s = dotUnrolled(newSketch, qSketchOff, existingSketch, i * sketchDim, sketchDim);
				if (s > cWorstVal) {
					candIdx[cWorstPos] = i;
					candSim[cWorstPos] = s;
					let nw = 0;
					let nwv = candSim[0];
					for (let m = 1; m < candidateCount; m++) {
						if (candSim[m] < nwv) {
							nwv = candSim[m];
							nw = m;
						}
					}
					cWorstPos = nw;
					cWorstVal = nwv;
				}
			}

			for (let m = 0; m < candidateCount; m++) {
				const aIdx = candIdx[m];
				let invANorm = anchorInvNorms[aIdx];
				let sim = 0;
				if (invANorm < 0) {
					const pair = dotAndNormSqB(newVectors, qOff, existingVectors, aIdx * dim, dim);
					invANorm = pair.normSqB > 1e-24 ? 1 / Math.sqrt(pair.normSqB) : 0;
					anchorInvNorms[aIdx] = invANorm;
					sim = invQNorm > 0 && invANorm > 0 ? pair.dot * invQNorm * invANorm : 0;
				} else if (invQNorm > 0 && invANorm > 0) {
					sim = dotUnrolled(newVectors, qOff, existingVectors, aIdx * dim, dim) * invQNorm * invANorm;
				}
				if (sim > worstVal) {
					topIdx[worstPos] = aIdx;
					topSim[worstPos] = sim;
					let nw = 0;
					let nwv = topSim[0];
					for (let j = 1; j < k; j++) {
						if (topSim[j] < nwv) {
							nwv = topSim[j];
							nw = j;
						}
					}
					worstPos = nw;
					worstVal = nwv;
				}
			}
		} else {
			for (let i = 0; i < existingCount; i++) {
				let invANorm = anchorInvNorms[i];
				let sim = 0;
				if (invANorm < 0) {
					const pair = dotAndNormSqB(newVectors, qOff, existingVectors, i * dim, dim);
					invANorm = pair.normSqB > 1e-24 ? 1 / Math.sqrt(pair.normSqB) : 0;
					anchorInvNorms[i] = invANorm;
					sim = invQNorm > 0 && invANorm > 0 ? pair.dot * invQNorm * invANorm : 0;
				} else if (invQNorm > 0 && invANorm > 0) {
					sim = dotUnrolled(newVectors, qOff, existingVectors, i * dim, dim) * invQNorm * invANorm;
				}
				if (sim > worstVal) {
					topIdx[worstPos] = i;
					topSim[worstPos] = sim;
					let nw = 0;
					let nwv = topSim[0];
					for (let m = 1; m < k; m++) {
						if (topSim[m] < nwv) {
							nwv = topSim[m];
							nw = m;
						}
					}
					worstPos = nw;
					worstVal = nwv;
				}
			}
		}

		let maxSim = -Infinity;
		for (let m = 0; m < k; m++) {
			if (topSim[m] > maxSim) maxSim = topSim[m];
		}

		let weightSum = 0;
		let x = 0;
		let y = 0;
		if (Number.isFinite(maxSim)) {
			for (let m = 0; m < k; m++) {
				const w = Number.isFinite(topSim[m]) ? Math.exp((topSim[m] - maxSim) * 12) : 0;
				weights[m] = w;
				weightSum += w;
				const aIdx = topIdx[m];
				x += w * existingCoords[aIdx * 2];
				y += w * existingCoords[aIdx * 2 + 1];
			}
		} else {
			weights.fill(0);
		}

		if (weightSum > 0) {
			const invW = 1 / weightSum;
			x *= invW;
			y *= invW;
			for (let m = 0; m < k; m++) weights[m] *= invW;
		} else {
			x = 0.5;
			y = 0.5;
		}

		const rng = new XorShift32(seed ^ (q * 2654435761));
		for (let n = 0; n < negAnchorsCount; n++) {
			let pick = rng.nextInt(existingCount);
			let isNeighbor = false;
			for (let attempt = 0; attempt < 3; attempt++) {
				isNeighbor = false;
				for (let m = 0; m < k; m++) {
					if (topIdx[m] === pick) {
						isNeighbor = true;
						break;
					}
				}
				if (!isNeighbor) break;
				pick = rng.nextInt(existingCount);
			}
			negIds[n] = isNeighbor ? -1 : pick;
		}

		for (let s = 0; s < steps; s++) {
			const lr = 0.03 * (1 - s / steps) + 0.002;
			let gx = 0;
			let gy = 0;

			for (let m = 0; m < k; m++) {
				const aIdx = topIdx[m];
				const dx = existingCoords[aIdx * 2] - x;
				const dy = existingCoords[aIdx * 2 + 1] - y;
				const pull = weights[m];
				gx += pull * dx;
				gy += pull * dy;
			}

			for (let n = 0; n < negAnchorsCount; n++) {
				const aIdx = negIds[n];
				if (aIdx < 0) continue;
				const dx = x - existingCoords[aIdx * 2];
				const dy = y - existingCoords[aIdx * 2 + 1];
				const d2 = dx * dx + dy * dy;
				if (d2 > 1e-6 && d2 < 0.04) {
					const rep = 0.0015 / (d2 + 0.004);
					gx += dx * rep;
					gy += dy * rep;
				}
			}

			x += lr * gx;
			y += lr * gy;
			if (x < 0) x = 0;
			else if (x > 1) x = 1;
			if (y < 0) y = 0;
			else if (y > 1) y = 1;
		}

		out[q * 2] = x;
		out[q * 2 + 1] = y;

		if (onProgress && (q === newCount - 1 || (q & 7) === 0)) {
			onProgress(Math.round(((q + 1) / newCount) * 100), `Incremental layout (${q + 1}/${newCount})...`);
		}
	}

	return out;
}
