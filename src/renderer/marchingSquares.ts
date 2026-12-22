export interface ContourSegments {
	minor: Float32Array;
	major: Float32Array;
}

class FloatBufferBuilder {
	private data: Float32Array;
	private len = 0;

	constructor(initialCapacity = 4096) {
		this.data = new Float32Array(initialCapacity);
	}

	pushSegment(x0: number, y0: number, x1: number, y1: number): void {
		if (this.len + 4 > this.data.length) {
			const next = new Float32Array(this.data.length * 2);
			next.set(this.data);
			this.data = next;
		}
		const i = this.len;
		this.data[i] = x0;
		this.data[i + 1] = y0;
		this.data[i + 2] = x1;
		this.data[i + 3] = y1;
		this.len = i + 4;
	}

	toFloat32Array(): Float32Array {
		return this.data.slice(0, this.len);
	}
}

function interpCoord(a: number, b: number, va: number, vb: number, level: number): number {
	const denom = vb - va;
	if (denom === 0) return (a + b) * 0.5;
	let t = (level - va) / denom;
	if (t < 0) t = 0;
	else if (t > 1) t = 1;
	return a + (b - a) * t;
}

export function extractContours(
	grid: ArrayLike<number>[],
	bounds: [number, number],
	contourLevels: number,
	majorEvery: number
): ContourSegments {
	const minorBuilder = new FloatBufferBuilder(8192);
	const majorBuilder = new FloatBufferBuilder(2048);

	if (!grid || grid.length < 2 || !grid[0] || grid[0].length < 2) {
		return {
			minor: new Float32Array(0),
			major: new Float32Array(0),
		};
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

	for (let iy = 0; iy < gh - 1; iy++) {
		const row0 = grid[iy];
		const row1 = grid[iy + 1];
		const y0 = bMin + iy * dy;
		const y1 = y0 + dy;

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

			for (let levelIdx = startIdx; levelIdx <= endIdx; levelIdx++) {
				const level = levelIdx * minorStep;
				let mask = 0;
				if (v0 >= level) mask |= 1;
				if (v1 >= level) mask |= 2;
				if (v2 >= level) mask |= 4;
				if (v3 >= level) mask |= 8;
				if (mask === 0 || mask === 15) continue;

				const target = levelIdx % every === 0 ? majorBuilder : minorBuilder;

				let e0x = 0;
				let e1y = 0;
				let e2x = 0;
				let e3y = 0;

				switch (mask) {
					case 1:
					case 14:
						e3y = interpCoord(y0, y1, v0, v3, level);
						e0x = interpCoord(x0, x1, v0, v1, level);
						target.pushSegment(x0, e3y, e0x, y0);
						break;
					case 2:
					case 13:
						e0x = interpCoord(x0, x1, v0, v1, level);
						e1y = interpCoord(y0, y1, v1, v2, level);
						target.pushSegment(e0x, y0, x1, e1y);
						break;
					case 3:
					case 12:
						e3y = interpCoord(y0, y1, v0, v3, level);
						e1y = interpCoord(y0, y1, v1, v2, level);
						target.pushSegment(x0, e3y, x1, e1y);
						break;
					case 4:
					case 11:
						e1y = interpCoord(y0, y1, v1, v2, level);
						e2x = interpCoord(x0, x1, v3, v2, level);
						target.pushSegment(x1, e1y, e2x, y1);
						break;
					case 5: {
						e0x = interpCoord(x0, x1, v0, v1, level);
						e1y = interpCoord(y0, y1, v1, v2, level);
						e2x = interpCoord(x0, x1, v3, v2, level);
						e3y = interpCoord(y0, y1, v0, v3, level);
						const center = 0.25 * (v0 + v1 + v2 + v3);
						if (center >= level) {
							target.pushSegment(x0, e3y, e2x, y1);
							target.pushSegment(e0x, y0, x1, e1y);
						} else {
							target.pushSegment(x0, e3y, e0x, y0);
							target.pushSegment(x1, e1y, e2x, y1);
						}
						break;
					}
					case 6:
					case 9:
						e0x = interpCoord(x0, x1, v0, v1, level);
						e2x = interpCoord(x0, x1, v3, v2, level);
						target.pushSegment(e0x, y0, e2x, y1);
						break;
					case 7:
					case 8:
						e3y = interpCoord(y0, y1, v0, v3, level);
						e2x = interpCoord(x0, x1, v3, v2, level);
						target.pushSegment(x0, e3y, e2x, y1);
						break;
					case 10: {
						e0x = interpCoord(x0, x1, v0, v1, level);
						e1y = interpCoord(y0, y1, v1, v2, level);
						e2x = interpCoord(x0, x1, v3, v2, level);
						e3y = interpCoord(y0, y1, v0, v3, level);
						const center = 0.25 * (v0 + v1 + v2 + v3);
						if (center >= level) {
							target.pushSegment(x0, e3y, e0x, y0);
							target.pushSegment(x1, e1y, e2x, y1);
						} else {
							target.pushSegment(x0, e3y, e2x, y1);
							target.pushSegment(e0x, y0, x1, e1y);
						}
						break;
					}
				}
			}
		}
	}

	return {
		minor: minorBuilder.toFloat32Array(),
		major: majorBuilder.toFloat32Array(),
	};
}
