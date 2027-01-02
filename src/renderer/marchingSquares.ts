export interface ContourPath {
	curves: Float32Array;
	closed: boolean;
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export interface ContourPaths {
	minor: ContourPath[];
	major: ContourPath[];
}

interface LevelBucket {
	edgeA: number[];
	ax: number[];
	ay: number[];
	edgeB: number[];
	bx: number[];
	by: number[];
}

const INV6 = 1 / 6;
const INV3 = 1 / 3;
const TWO3 = 2 / 3;
const ZERO_EPS_SQ = 1e-12;

function interpCoord(a: number, b: number, va: number, vb: number, level: number): number {
	const denom = vb - va;
	if (denom === 0) return (a + b) * 0.5;
	let t = (level - va) / denom;
	if (t < 0) t = 0;
	else if (t > 1) t = 1;
	return a + (b - a) * t;
}

function pushToBucket(
	bucket: LevelBucket,
	ea: number,
	x0: number,
	y0: number,
	eb: number,
	x1: number,
	y1: number
): void {
	bucket.edgeA.push(ea);
	bucket.ax.push(x0);
	bucket.ay.push(y0);
	bucket.edgeB.push(eb);
	bucket.bx.push(x1);
	bucket.by.push(y1);
}

function cleanupPolyline(rawCoords: number[], closed: boolean, minDistSq: number): number[] | null {
	if (!closed) {
		const n = rawCoords.length >> 1;
		if (n < 2) return null;
		const out: number[] = [rawCoords[0], rawCoords[1]];
		for (let i = 1; i < n - 1; i++) {
			const xi = rawCoords[i * 2];
			const yi = rawCoords[i * 2 + 1];
			const lx = out[out.length - 2];
			const ly = out[out.length - 1];
			const d2 = (xi - lx) * (xi - lx) + (yi - ly) * (yi - ly);
			if (d2 < minDistSq) {
				if (out.length > 2) {
					out[out.length - 2] = (lx + xi) * 0.5;
					out[out.length - 1] = (ly + yi) * 0.5;
				}
			} else {
				out.push(xi, yi);
			}
		}
		const ex = rawCoords[(n - 1) * 2];
		const ey = rawCoords[(n - 1) * 2 + 1];
		const lx = out[out.length - 2];
		const ly = out[out.length - 1];
		const d2 = (ex - lx) * (ex - lx) + (ey - ly) * (ey - ly);
		if (d2 < minDistSq && out.length > 2) {
			out[out.length - 2] = ex;
			out[out.length - 1] = ey;
		} else if (d2 >= ZERO_EPS_SQ) {
			out.push(ex, ey);
		}
		return out.length >= 4 ? out : null;
	}

	const dedup: number[] = [];
	for (let i = 0; i < rawCoords.length; i += 2) {
		const x = rawCoords[i];
		const y = rawCoords[i + 1];
		if (dedup.length === 0) {
			dedup.push(x, y);
		} else {
			const lx = dedup[dedup.length - 2];
			const ly = dedup[dedup.length - 1];
			if ((x - lx) * (x - lx) + (y - ly) * (y - ly) >= ZERO_EPS_SQ) {
				dedup.push(x, y);
			}
		}
	}
	if (dedup.length >= 4) {
		const fx = dedup[0];
		const fy = dedup[1];
		const lx = dedup[dedup.length - 2];
		const ly = dedup[dedup.length - 1];
		if ((lx - fx) * (lx - fx) + (ly - fy) * (ly - fy) < ZERO_EPS_SQ) {
			dedup.length -= 2;
		}
	}
	const dedupCount = dedup.length >> 1;
	if (dedupCount < 3) return null;

	const out: number[] = [dedup[0], dedup[1]];
	let remaining = dedupCount;
	for (let i = 1; i < dedupCount; i++) {
		const xi = dedup[i * 2];
		const yi = dedup[i * 2 + 1];
		const lx = out[out.length - 2];
		const ly = out[out.length - 1];
		const d2 = (xi - lx) * (xi - lx) + (yi - ly) * (yi - ly);
		if (d2 < minDistSq && remaining > 4) {
			out[out.length - 2] = (lx + xi) * 0.5;
			out[out.length - 1] = (ly + yi) * 0.5;
			remaining--;
		} else {
			out.push(xi, yi);
		}
	}
	if ((out.length >> 1) > 4) {
		const fx = out[0];
		const fy = out[1];
		const lx = out[out.length - 2];
		const ly = out[out.length - 1];
		if ((lx - fx) * (lx - fx) + (ly - fy) * (ly - fy) < minDistSq) {
			out[0] = (lx + fx) * 0.5;
			out[1] = (ly + fy) * 0.5;
			out.length -= 2;
		}
	}
	return out.length >= 6 ? out : null;
}

function buildSmoothContourPath(pts: number[], closed: boolean): ContourPath {
	const n = pts.length >> 1;
	let curves: Float32Array;

	if (!closed && n === 2) {
		const q0x = pts[0];
		const q0y = pts[1];
		const q1x = pts[2];
		const q1y = pts[3];
		curves = new Float32Array([
			q0x,
			q0y,
			TWO3 * q0x + INV3 * q1x,
			TWO3 * q0y + INV3 * q1y,
			INV3 * q0x + TWO3 * q1x,
			INV3 * q0y + TWO3 * q1y,
			q1x,
			q1y,
		]);
	} else if (closed) {
		curves = new Float32Array(2 + n * 6);
		const qPrevX = pts[(n - 1) * 2];
		const qPrevY = pts[(n - 1) * 2 + 1];
		const q0x = pts[0];
		const q0y = pts[1];
		const q1x = pts[2];
		const q1y = pts[3];
		curves[0] = INV6 * qPrevX + TWO3 * q0x + INV6 * q1x;
		curves[1] = INV6 * qPrevY + TWO3 * q0y + INV6 * q1y;
		for (let i = 0; i < n; i++) {
			const i1 = i * 2;
			const i2 = ((i + 1) % n) * 2;
			const i3 = ((i + 2) % n) * 2;
			const p1x = pts[i1];
			const p1y = pts[i1 + 1];
			const p2x = pts[i2];
			const p2y = pts[i2 + 1];
			const p3x = pts[i3];
			const p3y = pts[i3 + 1];
			const off = 2 + i * 6;
			curves[off] = TWO3 * p1x + INV3 * p2x;
			curves[off + 1] = TWO3 * p1y + INV3 * p2y;
			curves[off + 2] = INV3 * p1x + TWO3 * p2x;
			curves[off + 3] = INV3 * p1y + TWO3 * p2y;
			curves[off + 4] = INV6 * p1x + TWO3 * p2x + INV6 * p3x;
			curves[off + 5] = INV6 * p1y + TWO3 * p2y + INV6 * p3y;
		}
	} else {
		const qNextX = 2 * pts[(n - 1) * 2] - pts[(n - 2) * 2];
		const qNextY = 2 * pts[(n - 1) * 2 + 1] - pts[(n - 2) * 2 + 1];
		curves = new Float32Array(2 + (n - 1) * 6);
		curves[0] = pts[0];
		curves[1] = pts[1];
		for (let i = 0; i < n - 1; i++) {
			const p1x = pts[i * 2];
			const p1y = pts[i * 2 + 1];
			const p2x = pts[(i + 1) * 2];
			const p2y = pts[(i + 1) * 2 + 1];
			const off = 2 + i * 6;
			curves[off] = TWO3 * p1x + INV3 * p2x;
			curves[off + 1] = TWO3 * p1y + INV3 * p2y;
			curves[off + 2] = INV3 * p1x + TWO3 * p2x;
			curves[off + 3] = INV3 * p1y + TWO3 * p2y;
			if (i === n - 2) {
				curves[off + 4] = p2x;
				curves[off + 5] = p2y;
			} else {
				const p3x = pts[(i + 2) * 2];
				const p3y = pts[(i + 2) * 2 + 1];
				curves[off + 4] = INV6 * p1x + TWO3 * p2x + INV6 * p3x;
				curves[off + 5] = INV6 * p1y + TWO3 * p2y + INV6 * p3y;
			}
		}
	}

	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < curves.length; i += 2) {
		const x = curves[i];
		const y = curves[i + 1];
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}

	return {
		curves,
		closed,
		minX,
		minY,
		maxX,
		maxY,
	};
}

export function extractContours(
	grid: ArrayLike<number>[],
	bounds: [number, number],
	contourLevels: number,
	majorEvery: number
): ContourPaths {
	const minor: ContourPath[] = [];
	const major: ContourPath[] = [];

	if (!grid || grid.length < 2 || !grid[0] || grid[0].length < 2) {
		return { minor, major };
	}

	const gh = grid.length;
	const gw = grid[0].length;
	const bMin = bounds[0];
	const bMax = bounds[1];
	const span = bMax - bMin;
	const dx = span / (gw - 1);
	const dy = span / (gh - 1);

	const levelCount = Math.max(8, contourLevels || 24);
	const minorStep = 1 / levelCount;
	const every = Math.max(2, majorEvery || 5);
	const maxLevelIdx = levelCount - 1;
	const invMinorStep = 1 / minorStep;

	const hEdgeCount = gh * (gw - 1);
	const totalEdges = hEdgeCount + (gh - 1) * gw;

	const buckets: Array<LevelBucket | null> = new Array(levelCount).fill(null);

	for (let iy = 0; iy < gh - 1; iy++) {
		const row0 = grid[iy];
		const row1 = grid[iy + 1];
		const y0 = bMin + iy * dy;
		const y1 = y0 + dy;
		const topRowOffset = iy * (gw - 1);
		const botRowOffset = (iy + 1) * (gw - 1);
		const vertRowOffset = hEdgeCount + iy * gw;

		for (let ix = 0; ix < gw - 1; ix++) {
			const v0 = row0[ix] || 0;
			const v1 = row0[ix + 1] || 0;
			const v2 = row1[ix + 1] || 0;
			const v3 = row1[ix] || 0;

			let cMin = v0;
			if (v1 < cMin) cMin = v1;
			if (v2 < cMin) cMin = v2;
			if (v3 < cMin) cMin = v3;

			let cMax = v0;
			if (v1 > cMax) cMax = v1;
			if (v2 > cMax) cMax = v2;
			if (v3 > cMax) cMax = v3;

			const startIdx = Math.max(1, Math.floor(cMin * invMinorStep) + 1);
			const endIdx = Math.min(maxLevelIdx, Math.floor(cMax * invMinorStep));
			if (startIdx > endIdx) continue;

			const x0 = bMin + ix * dx;
			const x1 = x0 + dx;
			const k0 = topRowOffset + ix;
			const k1 = vertRowOffset + ix + 1;
			const k2 = botRowOffset + ix;
			const k3 = vertRowOffset + ix;

			for (let levelIdx = startIdx; levelIdx <= endIdx; levelIdx++) {
				const level = levelIdx * minorStep;
				let mask = 0;
				if (v0 >= level) mask |= 1;
				if (v1 >= level) mask |= 2;
				if (v2 >= level) mask |= 4;
				if (v3 >= level) mask |= 8;
				if (mask === 0 || mask === 15) continue;

				let bucket = buckets[levelIdx];
				if (!bucket) {
					bucket = { edgeA: [], ax: [], ay: [], edgeB: [], bx: [], by: [] };
					buckets[levelIdx] = bucket;
				}

				switch (mask) {
					case 1:
					case 14: {
						const e3y = interpCoord(y0, y1, v0, v3, level);
						const e0x = interpCoord(x0, x1, v0, v1, level);
						pushToBucket(bucket, k3, x0, e3y, k0, e0x, y0);
						break;
					}
					case 2:
					case 13: {
						const e0x = interpCoord(x0, x1, v0, v1, level);
						const e1y = interpCoord(y0, y1, v1, v2, level);
						pushToBucket(bucket, k0, e0x, y0, k1, x1, e1y);
						break;
					}
					case 3:
					case 12: {
						const e3y = interpCoord(y0, y1, v0, v3, level);
						const e1y = interpCoord(y0, y1, v1, v2, level);
						pushToBucket(bucket, k3, x0, e3y, k1, x1, e1y);
						break;
					}
					case 4:
					case 11: {
						const e1y = interpCoord(y0, y1, v1, v2, level);
						const e2x = interpCoord(x0, x1, v3, v2, level);
						pushToBucket(bucket, k1, x1, e1y, k2, e2x, y1);
						break;
					}
					case 5: {
						const e0x = interpCoord(x0, x1, v0, v1, level);
						const e1y = interpCoord(y0, y1, v1, v2, level);
						const e2x = interpCoord(x0, x1, v3, v2, level);
						const e3y = interpCoord(y0, y1, v0, v3, level);
						const center = 0.25 * (v0 + v1 + v2 + v3);
						if (center >= level) {
							pushToBucket(bucket, k3, x0, e3y, k2, e2x, y1);
							pushToBucket(bucket, k0, e0x, y0, k1, x1, e1y);
						} else {
							pushToBucket(bucket, k3, x0, e3y, k0, e0x, y0);
							pushToBucket(bucket, k1, x1, e1y, k2, e2x, y1);
						}
						break;
					}
					case 6:
					case 9: {
						const e0x = interpCoord(x0, x1, v0, v1, level);
						const e2x = interpCoord(x0, x1, v3, v2, level);
						pushToBucket(bucket, k0, e0x, y0, k2, e2x, y1);
						break;
					}
					case 7:
					case 8: {
						const e3y = interpCoord(y0, y1, v0, v3, level);
						const e2x = interpCoord(x0, x1, v3, v2, level);
						pushToBucket(bucket, k3, x0, e3y, k2, e2x, y1);
						break;
					}
					case 10: {
						const e0x = interpCoord(x0, x1, v0, v1, level);
						const e1y = interpCoord(y0, y1, v1, v2, level);
						const e2x = interpCoord(x0, x1, v3, v2, level);
						const e3y = interpCoord(y0, y1, v0, v3, level);
						const center = 0.25 * (v0 + v1 + v2 + v3);
						if (center >= level) {
							pushToBucket(bucket, k3, x0, e3y, k0, e0x, y0);
							pushToBucket(bucket, k1, x1, e1y, k2, e2x, y1);
						} else {
							pushToBucket(bucket, k3, x0, e3y, k2, e2x, y1);
							pushToBucket(bucket, k0, e0x, y0, k1, x1, e1y);
						}
						break;
					}
				}
			}
		}
	}

	const adj0 = new Int32Array(totalEdges).fill(-1);
	const adj1 = new Int32Array(totalEdges).fill(-1);
	const minDist = 0.22 * Math.min(Math.abs(dx), Math.abs(dy));
	const minDistSq = minDist * minDist;

	for (let levelIdx = 1; levelIdx <= maxLevelIdx; levelIdx++) {
		const bucket = buckets[levelIdx];
		if (!bucket || bucket.edgeA.length === 0) continue;

		const segCount = bucket.edgeA.length;
		const touchedEdges: number[] = [];

		for (let s = 0; s < segCount; s++) {
			const ea = bucket.edgeA[s];
			if (adj0[ea] === -1) {
				adj0[ea] = s;
				touchedEdges.push(ea);
			} else if (adj1[ea] === -1) {
				adj1[ea] = s;
			}
			const eb = bucket.edgeB[s];
			if (adj0[eb] === -1) {
				adj0[eb] = s;
				touchedEdges.push(eb);
			} else if (adj1[eb] === -1) {
				adj1[eb] = s;
			}
		}

		const visited = new Uint8Array(segCount);
		const targetList = levelIdx % every === 0 ? major : minor;

		const tracePolyline = (startEdge: number, startSeg: number): void => {
			const startFromA = bucket.edgeA[startSeg] === startEdge;
			const rawCoords: number[] = [
				startFromA ? bucket.ax[startSeg] : bucket.bx[startSeg],
				startFromA ? bucket.ay[startSeg] : bucket.by[startSeg],
			];
			let curSeg = startSeg;
			let curEntryEdge = startEdge;
			let closed = false;

			while (curSeg !== -1 && !visited[curSeg]) {
				visited[curSeg] = 1;
				const aIsEntry = bucket.edgeA[curSeg] === curEntryEdge;
				const nextEdge = aIsEntry ? bucket.edgeB[curSeg] : bucket.edgeA[curSeg];
				const nx = aIsEntry ? bucket.bx[curSeg] : bucket.ax[curSeg];
				const ny = aIsEntry ? bucket.by[curSeg] : bucket.ay[curSeg];

				if (nextEdge === startEdge) {
					closed = true;
					break;
				}
				rawCoords.push(nx, ny);

				const s0 = adj0[nextEdge];
				const s1 = adj1[nextEdge];
				let nextSeg = -1;
				if (s0 !== -1 && s0 !== curSeg && !visited[s0]) {
					nextSeg = s0;
				} else if (s1 !== -1 && s1 !== curSeg && !visited[s1]) {
					nextSeg = s1;
				}
				curSeg = nextSeg;
				curEntryEdge = nextEdge;
			}

			const cleaned = cleanupPolyline(rawCoords, closed, minDistSq);
			if (cleaned) {
				targetList.push(buildSmoothContourPath(cleaned, closed));
			}
		};

		for (let i = 0; i < touchedEdges.length; i++) {
			const e = touchedEdges[i];
			const s0 = adj0[e];
			if (s0 !== -1 && adj1[e] === -1 && !visited[s0]) {
				tracePolyline(e, s0);
			}
		}

		for (let s = 0; s < segCount; s++) {
			if (!visited[s]) {
				tracePolyline(bucket.edgeA[s], s);
			}
		}

		for (let i = 0; i < touchedEdges.length; i++) {
			const e = touchedEdges[i];
			adj0[e] = -1;
			adj1[e] = -1;
		}
	}

	return { minor, major };
}
