export interface SpatialPointLike {
	x: number;
	y: number;
}

export interface SpatialQueryResult<T extends SpatialPointLike> {
	index: number;
	point: T;
	dist: number;
}

export class SpatialGrid<T extends SpatialPointLike> {
	private readonly res: number;
	private minBound: number;
	private maxBound: number;
	private cellSize: number;
	private invCellSize: number;
	private points: T[] = [];
	private cellStart: Int32Array;
	private cellItems: Int32Array = new Int32Array(0);

	constructor(points: T[] = [], resolution = 32, minBound = 0, maxBound = 1) {
		this.res = Math.max(4, resolution);
		this.minBound = minBound;
		this.maxBound = maxBound;
		this.cellSize = (maxBound - minBound) / this.res || 1 / this.res;
		this.invCellSize = 1 / this.cellSize;
		this.cellStart = new Int32Array(this.res * this.res + 1);
		if (points.length > 0) {
			this.rebuild(points, minBound, maxBound);
		}
	}

	private toCell(val: number): number {
		const raw = Math.floor((val - this.minBound) * this.invCellSize);
		if (raw < 0) return 0;
		if (raw >= this.res) return this.res - 1;
		return raw;
	}

	rebuild(points: T[], minBound?: number, maxBound?: number): void {
		if (typeof minBound === "number") this.minBound = minBound;
		if (typeof maxBound === "number") this.maxBound = maxBound;
		this.cellSize = (this.maxBound - this.minBound) / this.res || 1 / this.res;
		this.invCellSize = 1 / this.cellSize;

		this.points = points;
		const n = points.length;
		const totalCells = this.res * this.res;
		const counts = new Int32Array(totalCells);
		const cellIds = new Int32Array(n);

		for (let i = 0; i < n; i++) {
			const p = points[i];
			const cx = this.toCell(p.x);
			const cy = this.toCell(p.y);
			const cid = cy * this.res + cx;
			cellIds[i] = cid;
			counts[cid]++;
		}

		this.cellStart = new Int32Array(totalCells + 1);
		for (let c = 0; c < totalCells; c++) {
			this.cellStart[c + 1] = this.cellStart[c] + counts[c];
		}

		this.cellItems = new Int32Array(n);
		const writeCursor = new Int32Array(this.cellStart);
		for (let i = 0; i < n; i++) {
			const cid = cellIds[i];
			this.cellItems[writeCursor[cid]++] = i;
		}
	}

	queryInRect(
		x: number,
		y: number,
		halfW: number,
		halfH: number,
		visitor: (point: T, index: number) => void
	): void {
		if (this.points.length === 0 || halfW < 0 || halfH < 0) return;
		const cxMin = this.toCell(x - halfW);
		const cxMax = this.toCell(x + halfW);
		const cyMin = this.toCell(y - halfH);
		const cyMax = this.toCell(y + halfH);

		for (let cy = cyMin; cy <= cyMax; cy++) {
			const rowOff = cy * this.res;
			for (let cx = cxMin; cx <= cxMax; cx++) {
				const cid = rowOff + cx;
				const start = this.cellStart[cid];
				const end = this.cellStart[cid + 1];
				for (let k = start; k < end; k++) {
					const idx = this.cellItems[k];
					visitor(this.points[idx], idx);
				}
			}
		}
	}

	queryNearest(
		x: number,
		y: number,
		maxDist: number,
		filterFn?: (point: T, index: number) => boolean
	): SpatialQueryResult<T> | null {
		const n = this.points.length;
		if (n === 0 || maxDist < 0) return null;

		const cxMin = this.toCell(x - maxDist);
		const cxMax = this.toCell(x + maxDist);
		const cyMin = this.toCell(y - maxDist);
		const cyMax = this.toCell(y + maxDist);

		let bestIdx = -1;
		let bestDistSq = maxDist * maxDist;

		for (let cy = cyMin; cy <= cyMax; cy++) {
			const rowOff = cy * this.res;
			for (let cx = cxMin; cx <= cxMax; cx++) {
				const cid = rowOff + cx;
				const start = this.cellStart[cid];
				const end = this.cellStart[cid + 1];
				for (let k = start; k < end; k++) {
					const idx = this.cellItems[k];
					const pt = this.points[idx];
					const dx = pt.x - x;
					const dy = pt.y - y;
					const dSq = dx * dx + dy * dy;
					if (dSq > bestDistSq) continue;
					if (filterFn && !filterFn(pt, idx)) continue;
					bestDistSq = dSq;
					bestIdx = idx;
				}
			}
		}

		if (bestIdx === -1) return null;
		return {
			index: bestIdx,
			point: this.points[bestIdx],
			dist: Math.sqrt(bestDistSq),
		};
	}

	queryTopKNearest(
		x: number,
		y: number,
		k: number,
		excludeFn?: (point: T, index: number) => boolean
	): Array<SpatialQueryResult<T>> {
		const n = this.points.length;
		if (n === 0 || k <= 0) return [];

		const cx = this.toCell(x);
		const cy = this.toCell(y);
		const res = this.res;

		const topIndices: number[] = [];
		const topDistSq: number[] = [];

		const scanCell = (cellX: number, cellY: number): void => {
			const cid = cellY * res + cellX;
			const start = this.cellStart[cid];
			const end = this.cellStart[cid + 1];
			for (let m = start; m < end; m++) {
				const idx = this.cellItems[m];
				const pt = this.points[idx];
				const dx = pt.x - x;
				const dy = pt.y - y;
				const dSq = dx * dx + dy * dy;
				if (topIndices.length === k && dSq >= topDistSq[k - 1]) continue;
				if (excludeFn && excludeFn(pt, idx)) continue;

				let insertAt = topDistSq.length;
				while (insertAt > 0 && dSq < topDistSq[insertAt - 1]) {
					insertAt--;
				}
				topIndices.splice(insertAt, 0, idx);
				topDistSq.splice(insertAt, 0, dSq);
				if (topIndices.length > k) {
					topIndices.pop();
					topDistSq.pop();
				}
			}
		};

		for (let r = 0; r < res; r++) {
			const xLo = Math.max(0, cx - r);
			const xHi = Math.min(res - 1, cx + r);
			const yLo = Math.max(0, cy - r);
			const yHi = Math.min(res - 1, cy + r);

			if (r === 0) {
				scanCell(cx, cy);
			} else {
				const hasTop = cy - r >= 0;
				const hasBot = cy + r < res;
				const hasLeft = cx - r >= 0;
				const hasRight = cx + r < res;

				if (hasTop) {
					for (let ix = xLo; ix <= xHi; ix++) scanCell(ix, cy - r);
				}
				if (hasBot) {
					for (let ix = xLo; ix <= xHi; ix++) scanCell(ix, cy + r);
				}
				const innerYLo = hasTop ? yLo + 1 : yLo;
				const innerYHi = hasBot ? yHi - 1 : yHi;
				if (hasLeft) {
					for (let iy = innerYLo; iy <= innerYHi; iy++) scanCell(cx - r, iy);
				}
				if (hasRight) {
					for (let iy = innerYLo; iy <= innerYHi; iy++) scanCell(cx + r, iy);
				}
			}

			if (xLo === 0 && xHi === res - 1 && yLo === 0 && yHi === res - 1) {
				break;
			}

			if (topIndices.length === k) {
				const dxLeft = xLo > 0 ? Math.max(0, x - (this.minBound + xLo * this.cellSize)) : Infinity;
				const dxRight =
					xHi < res - 1 ? Math.max(0, this.minBound + (xHi + 1) * this.cellSize - x) : Infinity;
				const dyTop = yLo > 0 ? Math.max(0, y - (this.minBound + yLo * this.cellSize)) : Infinity;
				const dyBot =
					yHi < res - 1 ? Math.max(0, this.minBound + (yHi + 1) * this.cellSize - y) : Infinity;
				const minOutside = Math.min(dxLeft, dxRight, dyTop, dyBot);
				if (minOutside * minOutside > topDistSq[k - 1]) {
					break;
				}
			}
		}

		const out: Array<SpatialQueryResult<T>> = new Array<SpatialQueryResult<T>>(topIndices.length);
		for (let i = 0; i < topIndices.length; i++) {
			const idx = topIndices[i];
			out[i] = {
				index: idx,
				point: this.points[idx],
				dist: Math.sqrt(topDistSq[i]),
			};
		}
		return out;
	}
}
