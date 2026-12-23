import { createDomEl } from "./dom";
import { ColorscaleStop, RendererTheme } from "./types";

const LUT_ENTRIES = 256;
const LUT_MAX_INDEX = LUT_ENTRIES - 1;
const colorscaleLutCache = new WeakMap<ColorscaleStop[], Uint8Array>();

export function parseCssColor(str: string | undefined): [number, number, number, number] {
	const raw = String(str || "").trim();
	const lower = raw.toLowerCase();
	if (lower.indexOf("rgb") === 0) {
		const openIdx = raw.indexOf("(");
		const closeIdx = raw.indexOf(")");
		if (openIdx !== -1 && closeIdx > openIdx) {
			const parts = raw.slice(openIdx + 1, closeIdx).split(",");
			if (parts.length >= 3) {
				const r = parseFloat(parts[0]);
				const g = parseFloat(parts[1]);
				const b = parseFloat(parts[2]);
				const a = parts.length >= 4 ? parseFloat(parts[3]) : 1;
				if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
					return [r, g, b, isNaN(a) ? 1 : a];
				}
			}
		}
	}
	const hex = raw.replace("#", "");
	const norm =
		hex.length === 3
			? hex
					.split("")
					.map((c) => c + c)
					.join("")
			: hex;
	if (norm.length === 6) {
		const r = parseInt(norm.slice(0, 2), 16);
		const g = parseInt(norm.slice(2, 4), 16);
		const b = parseInt(norm.slice(4, 6), 16);
		if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
			return [r, g, b, 1];
		}
	}
	return [200, 200, 200, 1];
}

export function sampleColorscale(
	scale: ColorscaleStop[] | undefined,
	val: number
): [number, number, number, number] {
	const t = Math.max(0, Math.min(1, val));
	if (!scale || scale.length === 0) return [200, 200, 200, 1];
	if (t <= scale[0][0]) return parseCssColor(scale[0][1]);
	for (let i = 1; i < scale.length; i++) {
		const prev = scale[i - 1];
		const curr = scale[i];
		if (t <= curr[0]) {
			const span = curr[0] - prev[0] || 1;
			const f = (t - prev[0]) / span;
			const c0 = parseCssColor(prev[1]);
			const c1 = parseCssColor(curr[1]);
			return [
				c0[0] + (c1[0] - c0[0]) * f,
				c0[1] + (c1[1] - c0[1]) * f,
				c0[2] + (c1[2] - c0[2]) * f,
				c0[3] + (c1[3] - c0[3]) * f,
			];
		}
	}
	return parseCssColor(scale[scale.length - 1][1]);
}

function clampByte(v: number): number {
	if (v <= 0) return 0;
	if (v >= 255) return 255;
	return Math.round(v);
}

export function buildColorscaleLut(scale: ColorscaleStop[] | undefined): Uint8Array {
	if (scale && colorscaleLutCache.has(scale)) {
		return colorscaleLutCache.get(scale)!;
	}
	const lut = new Uint8Array(LUT_ENTRIES * 4);
	for (let i = 0; i < LUT_ENTRIES; i++) {
		const t = i / LUT_MAX_INDEX;
		const c = sampleColorscale(scale, t);
		const off = i * 4;
		lut[off] = clampByte(c[0]);
		lut[off + 1] = clampByte(c[1]);
		lut[off + 2] = clampByte(c[2]);
		lut[off + 3] = clampByte(Math.max(0, Math.min(1, c[3])) * 255);
	}
	if (scale) {
		colorscaleLutCache.set(scale, lut);
	}
	return lut;
}

export function sampleGridBilinear(grid: ArrayLike<number>[], u: number, v: number): number {
	const gh = grid.length;
	const gw = grid[0].length;
	const gx = Math.max(0, Math.min(gw - 1, u * (gw - 1)));
	const gy = Math.max(0, Math.min(gh - 1, v * (gh - 1)));
	const x0 = Math.floor(gx);
	const y0 = Math.floor(gy);
	const x1 = Math.min(gw - 1, x0 + 1);
	const y1 = Math.min(gh - 1, y0 + 1);
	const fx = gx - x0;
	const fy = gy - y0;
	const v00 = grid[y0][x0] || 0;
	const v10 = grid[y0][x1] || 0;
	const v01 = grid[y1][x0] || 0;
	const v11 = grid[y1][x1] || 0;
	const top = v00 + (v10 - v00) * fx;
	const bot = v01 + (v11 - v01) * fx;
	return top + (bot - top) * fy;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1)));
	return t * t * (3 - 2 * t);
}

export function renderHillshadePixels(
	grid: ArrayLike<number>[],
	theme: Pick<RendererTheme, "bg_color" | "hillshade_strength" | "is_dark" | "colorscale">,
	target: Uint8ClampedArray,
	size = 280
): void {
	const field = new Float32Array(size * size);
	const invSpan = 1 / (size - 1);
	for (let py = 0; py < size; py++) {
		const v = 1 - py * invSpan;
		const rowOffset = py * size;
		for (let px = 0; px < size; px++) {
			const u = px * invSpan;
			field[rowOffset + px] = sampleGridBilinear(grid, u, v);
		}
	}
	const bg = parseCssColor(theme.bg_color);
	const bgR = bg[0];
	const bgG = bg[1];
	const bgB = bg[2];
	const lut = buildColorscaleLut(theme.colorscale);
	const az = (315 * Math.PI) / 180;
	const alt = (45 * Math.PI) / 180;
	const lx = Math.cos(alt) * Math.sin(az);
	const ly = Math.cos(alt) * Math.cos(az);
	const lz = Math.sin(alt);
	const zScale = 16.0;
	const strength = theme.hillshade_strength || 0.28;
	const neutral = lz;
	const isDark = !!theme.is_dark;
	const maxShade = isDark ? 0.34 : 0.26;
	const shadeScale = (isDark ? 1.45 : 1.15) * strength * 2.2;
	const liftFactor = isDark ? 1.1 : 0.85;
	const dimFactor = isDark ? 1.0 : 0.92;
	const inv255 = 1 / 255;

	for (let py = 0; py < size; py++) {
		const ym = py > 0 ? py - 1 : 0;
		const yp = py < size - 1 ? py + 1 : size - 1;
		const rowM = ym * size;
		const rowC = py * size;
		const rowP = yp * size;
		for (let px = 0; px < size; px++) {
			const xm = px > 0 ? px - 1 : 0;
			const xp = px < size - 1 ? px + 1 : size - 1;
			const z = field[rowC + px];
			const idx = (rowC + px) * 4;
			if (z < 0.008) {
				target[idx] = bgR;
				target[idx + 1] = bgG;
				target[idx + 2] = bgB;
				target[idx + 3] = 0;
				continue;
			}
			const tl = field[rowM + xm];
			const tc = field[rowM + px];
			const tr = field[rowM + xp];
			const ml = field[rowC + xm];
			const mr = field[rowC + xp];
			const bl = field[rowP + xm];
			const bc = field[rowP + px];
			const br = field[rowP + xp];
			const dzdx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 0.125 * zScale;
			const dzdy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.125 * zScale;
			const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
			const dot = (-dzdx * lx + dzdy * ly + lz) * invLen;
			const mask = smoothstep(0.02, 0.16, z);
			let shadeDelta = (dot - neutral) * shadeScale * mask;
			if (shadeDelta > maxShade) shadeDelta = maxShade;
			else if (shadeDelta < -maxShade) shadeDelta = -maxShade;

			let lutIdx = Math.round(z * LUT_MAX_INDEX);
			if (lutIdx < 0) lutIdx = 0;
			else if (lutIdx > LUT_MAX_INDEX) lutIdx = LUT_MAX_INDEX;
			const lutOff = lutIdx * 4;
			let r = lut[lutOff];
			let g = lut[lutOff + 1];
			let b = lut[lutOff + 2];
			const alpha = lut[lutOff + 3] * inv255;
			const edgeFade = smoothstep(0.008, 0.1, z);

			if (shadeDelta >= 0) {
				const lift = shadeDelta * liftFactor;
				r = r + (255 - r) * lift;
				g = g + (255 - g) * lift;
				b = b + (255 - b) * lift;
			} else {
				const dim = 1 + shadeDelta * dimFactor;
				r = r * dim;
				g = g * dim;
				b = b * dim;
			}
			const outAlpha = alpha * edgeFade;
			target[idx] = r <= 0 ? 0 : r >= 255 ? 255 : Math.round(r);
			target[idx + 1] = g <= 0 ? 0 : g >= 255 ? 255 : Math.round(g);
			target[idx + 2] = b <= 0 ? 0 : b >= 255 ? 255 : Math.round(b);
			target[idx + 3] = outAlpha <= 0 ? 0 : outAlpha >= 1 ? 255 : Math.round(outAlpha * 255);
		}
	}
}

export function renderHillshadeImageData(
	grid: ArrayLike<number>[],
	theme: Pick<RendererTheme, "bg_color" | "hillshade_strength" | "is_dark" | "colorscale">,
	size = 280,
	reuseImageData?: ImageData | null
): ImageData | null {
	if (!grid || grid.length < 3 || !grid[0] || grid[0].length < 3) return null;
	const img =
		reuseImageData && reuseImageData.width === size && reuseImageData.height === size
			? reuseImageData
			: new ImageData(size, size);
	renderHillshadePixels(grid, theme, img.data, size);
	return img;
}

export function renderHillshadeDataUrl(
	grid: ArrayLike<number>[],
	theme: RendererTheme
): string | null {
	if (!grid || grid.length < 3 || !grid[0] || grid[0].length < 3) return null;
	const size = 280;
	const canvas = createDomEl(document, "canvas");
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	const img = renderHillshadeImageData(grid, theme, size);
	if (!img) return null;
	ctx.putImageData(img, 0, 0);
	return canvas.toDataURL("image/png");
}
