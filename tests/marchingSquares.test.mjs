import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

let tmpDir;
let marchingSquares;

before(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "km-marching-squares-test-"));
	const outPath = path.join(tmpDir, "marchingSquares.mjs");
	await esbuild.build({
		entryPoints: [path.join(process.cwd(), "src/renderer/marchingSquares.ts")],
		bundle: true,
		format: "esm",
		platform: "node",
		target: "es2020",
		outfile: outPath,
		logLevel: "silent",
	});
	marchingSquares = await import(pathToFileURL(outPath).href);
});

after(() => {
	if (tmpDir) {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

function evalCubic(p0, c1, c2, p3, t) {
	const u = 1 - t;
	return (
		u * u * u * p0 +
		3 * u * u * t * c1 +
		3 * u * t * t * c2 +
		t * t * t * p3
	);
}

function assertValidContourPath(contourPath) {
	const c = contourPath.curves;
	assert.ok(c instanceof Float32Array);
	assert.ok(c.length >= 8);
	assert.equal((c.length - 2) % 6, 0);
	for (let i = 0; i < c.length; i += 2) {
		const x = c[i];
		const y = c[i + 1];
		assert.ok(Number.isFinite(x) && Number.isFinite(y));
		assert.ok(x >= contourPath.minX - 1e-6 && x <= contourPath.maxX + 1e-6);
		assert.ok(y >= contourPath.minY - 1e-6 && y <= contourPath.maxY + 1e-6);
	}
}

function assertC1Continuity(contourPath, tol = 1e-4) {
	const c = contourPath.curves;
	const segCount = (c.length - 2) / 6;
	for (let s = 0; s < segCount - 1; s++) {
		const off = 2 + s * 6;
		const c2x = c[off + 2];
		const c2y = c[off + 3];
		const ex = c[off + 4];
		const ey = c[off + 5];
		const nextC1x = c[off + 6];
		const nextC1y = c[off + 7];
		const inTx = 3 * (ex - c2x);
		const inTy = 3 * (ey - c2y);
		const outTx = 3 * (nextC1x - ex);
		const outTy = 3 * (nextC1y - ey);
		assert.ok(
			Math.hypot(inTx - outTx, inTy - outTy) < tol,
			`C1 discontinuity at segment ${s}: (${inTx}, ${inTy}) vs (${outTx}, ${outTy})`
		);
	}
	if (contourPath.closed) {
		const sx = c[0];
		const sy = c[1];
		const lastOff = 2 + (segCount - 1) * 6;
		const lastC2x = c[lastOff + 2];
		const lastC2y = c[lastOff + 3];
		const ex = c[lastOff + 4];
		const ey = c[lastOff + 5];
		assert.ok(
			Math.hypot(ex - sx, ey - sy) < 1e-5,
			`Closed loop endpoint mismatch: (${ex}, ${ey}) vs (${sx}, ${sy})`
		);
		const inTx = 3 * (ex - lastC2x);
		const inTy = 3 * (ey - lastC2y);
		const outTx = 3 * (c[2] - sx);
		const outTy = 3 * (c[3] - sy);
		assert.ok(
			Math.hypot(inTx - outTx, inTy - outTy) < tol,
			`Closed loop C1 discontinuity: (${inTx}, ${inTy}) vs (${outTx}, ${outTy})`
		);
	}
}

test("extractContours returns empty lists for empty, degenerate, and flat grids", () => {
	assert.deepEqual(marchingSquares.extractContours([], [-0.15, 1.15], 24, 5), {
		minor: [],
		major: [],
	});
	assert.deepEqual(marchingSquares.extractContours([[0.5]], [-0.15, 1.15], 24, 5), {
		minor: [],
		major: [],
	});
	const flat = Array.from({ length: 16 }, () => new Array(16).fill(0.42));
	assert.deepEqual(marchingSquares.extractContours(flat, [-0.15, 1.15], 24, 5), {
		minor: [],
		major: [],
	});
});

test("extractContours produces smooth closed C1 cubic loops with high geometric fidelity on a Gaussian peak", () => {
	const size = 64;
	const bounds = [-0.15, 1.15];
	const span = bounds[1] - bounds[0];
	const sigma = 0.2;
	const grid = Array.from({ length: size }, (_, iy) => {
		const y = bounds[0] + (iy / (size - 1)) * span;
		return Array.from({ length: size }, (__, ix) => {
			const x = bounds[0] + (ix / (size - 1)) * span;
			const r2 = (x - 0.5) * (x - 0.5) + (y - 0.5) * (y - 0.5);
			return Math.exp(-r2 / (2 * sigma * sigma));
		});
	});

	const contours = marchingSquares.extractContours(grid, bounds, 20, 5);
	assert.ok(contours.minor.length > 0);
	assert.ok(contours.major.length > 0);

	for (const p of [...contours.minor, ...contours.major]) {
		assertValidContourPath(p);
		assert.equal(p.closed, true);
		assertC1Continuity(p);
	}

	const majorLevels = [0.25, 0.5, 0.75];
	const expectedRadii = majorLevels.map((lv) => sigma * Math.sqrt(-2 * Math.log(lv)));
	assert.equal(contours.major.length, 3);

	for (const p of contours.major) {
		const c = p.curves;
		const segCount = (c.length - 2) / 6;
		const radii = [];
		let sx = c[0];
		let sy = c[1];
		for (let s = 0; s < segCount; s++) {
			const off = 2 + s * 6;
			const c1x = c[off];
			const c1y = c[off + 1];
			const c2x = c[off + 2];
			const c2y = c[off + 3];
			const ex = c[off + 4];
			const ey = c[off + 5];
			for (let k = 0; k < 4; k++) {
				const t = k / 4;
				const px = evalCubic(sx, c1x, c2x, ex, t);
				const py = evalCubic(sy, c1y, c2y, ey, t);
				radii.push(Math.hypot(px - 0.5, py - 0.5));
			}
			sx = ex;
			sy = ey;
		}
		const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
		const closestExpected = expectedRadii.reduce((best, r) =>
			Math.abs(r - meanR) < Math.abs(best - meanR) ? r : best
		);
		const maxErr = Math.max(...radii.map((r) => Math.abs(r - closestExpected)));
		assert.ok(maxErr < 0.012, `Radial error ${maxErr} exceeded 0.012 for R=${closestExpected}`);
	}
});

test("extractContours produces open boundary-anchored smooth paths on a linear ramp", () => {
	const size = 24;
	const bounds = [-0.15, 1.15];
	const grid = Array.from({ length: size }, () =>
		Array.from({ length: size }, (_, ix) => ix / (size - 1))
	);

	const contours = marchingSquares.extractContours(grid, bounds, 10, 5);
	assert.ok(contours.minor.length > 0);
	assert.ok(contours.major.length > 0);

	for (const p of [...contours.minor, ...contours.major]) {
		assertValidContourPath(p);
		assert.equal(p.closed, false);
		assertC1Continuity(p);
		const c = p.curves;
		const endY1 = c[1];
		const endY2 = c[c.length - 1];
		const touchesMinY = Math.abs(endY1 - bounds[0]) < 1e-5 || Math.abs(endY2 - bounds[0]) < 1e-5;
		const touchesMaxY = Math.abs(endY1 - bounds[1]) < 1e-5 || Math.abs(endY2 - bounds[1]) < 1e-5;
		assert.ok(touchesMinY && touchesMaxY, `Expected endpoints on top/bottom bounds, got ${endY1}, ${endY2}`);
	}
});

test("extractContours handles saddle cases 5 and 10 cleanly for both center branches", () => {
	const gridHighCenter = [
		[0.0, 0.9, 0.0],
		[0.9, 0.7, 0.9],
		[0.0, 0.9, 0.0],
	];
	const gridLowCenter = [
		[0.9, 0.0, 0.9],
		[0.0, 0.1, 0.0],
		[0.9, 0.0, 0.9],
	];
	const gridDiagA = [
		[0.9, 0.0],
		[0.0, 0.9],
	];
	const gridDiagB = [
		[0.0, 0.9],
		[0.9, 0.0],
	];

	for (const grid of [gridHighCenter, gridLowCenter, gridDiagA, gridDiagB]) {
		const res = marchingSquares.extractContours(grid, [0, 1], 10, 5);
		assert.ok(res.minor.length + res.major.length > 0);
		for (const p of [...res.minor, ...res.major]) {
			assertValidContourPath(p);
			assertC1Continuity(p);
		}
	}
});

test("extractContours completes 160x160 multi-peak grid within performance budget", () => {
	const size = 160;
	const bounds = [-0.15, 1.15];
	const span = bounds[1] - bounds[0];
	const peaks = [
		{ x: 0.25, y: 0.3, s: 0.14, w: 1.0 },
		{ x: 0.72, y: 0.65, s: 0.16, w: 0.9 },
		{ x: 0.45, y: 0.78, s: 0.11, w: 0.7 },
		{ x: 0.62, y: 0.24, s: 0.12, w: 0.65 },
	];
	const grid = Array.from({ length: size }, (_, iy) => {
		const y = bounds[0] + (iy / (size - 1)) * span;
		return Array.from({ length: size }, (__, ix) => {
			const x = bounds[0] + (ix / (size - 1)) * span;
			let val = 0;
			for (const pk of peaks) {
				const r2 = (x - pk.x) * (x - pk.x) + (y - pk.y) * (y - pk.y);
				val += pk.w * Math.exp(-r2 / (2 * pk.s * pk.s));
			}
			return Math.min(1, val);
		});
	});

	const t0 = performance.now();
	const res = marchingSquares.extractContours(grid, bounds, 28, 5);
	const elapsed = performance.now() - t0;

	assert.ok(res.minor.length > 0 && res.major.length > 0);
	assert.ok(elapsed < 250, `Expected 160x160 extraction under 250ms, took ${elapsed.toFixed(1)}ms`);
	for (const p of [...res.minor, ...res.major]) {
		assertValidContourPath(p);
		assertC1Continuity(p);
	}
});
