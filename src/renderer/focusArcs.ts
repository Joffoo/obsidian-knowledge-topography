import { FocusLinkColors } from "./types";

export type FocusArcKind = "out" | "in" | "bi";

export interface ScreenArcPoint {
	sx: number;
	sy: number;
}

export interface FocusArcInput {
	kind: FocusArcKind;
	points: ScreenArcPoint[];
	startPad?: number;
	endPad?: number;
	clipStart?: boolean;
	clipEnd?: boolean;
}

interface Vec2 {
	x: number;
	y: number;
}

function computeCumLengths(pts: ScreenArcPoint[]): Float64Array {
	const cum = new Float64Array(pts.length);
	for (let i = 1; i < pts.length; i++) {
		cum[i] = cum[i - 1] + Math.hypot(pts[i].sx - pts[i - 1].sx, pts[i].sy - pts[i - 1].sy);
	}
	return cum;
}

function sampleAtDist(pts: ScreenArcPoint[], cum: Float64Array, targetDist: number): Vec2 {
	const lastIdx = pts.length - 1;
	if (targetDist <= 0) {
		return { x: pts[0].sx, y: pts[0].sy };
	}
	if (targetDist >= cum[lastIdx]) {
		return { x: pts[lastIdx].sx, y: pts[lastIdx].sy };
	}
	for (let i = 1; i <= lastIdx; i++) {
		if (cum[i] >= targetDist) {
			const segLen = cum[i] - cum[i - 1];
			const t = segLen > 1e-6 ? (targetDist - cum[i - 1]) / segLen : 0;
			return {
				x: pts[i - 1].sx + (pts[i].sx - pts[i - 1].sx) * t,
				y: pts[i - 1].sy + (pts[i].sy - pts[i - 1].sy) * t,
			};
		}
	}
	return { x: pts[lastIdx].sx, y: pts[lastIdx].sy };
}

function slicePolyline(
	pts: ScreenArcPoint[],
	cum: Float64Array,
	dStart: number,
	dEnd: number
): Vec2[] {
	if (dEnd <= dStart) return [];
	const out: Vec2[] = [sampleAtDist(pts, cum, dStart)];
	for (let i = 1; i < pts.length - 1; i++) {
		if (cum[i] > dStart && cum[i] < dEnd) {
			out.push({ x: pts[i].sx, y: pts[i].sy });
		}
	}
	out.push(sampleAtDist(pts, cum, dEnd));
	return out;
}

function tangentAtEnd(pts: ScreenArcPoint[], cum: Float64Array, dEnd: number, lookback: number): Vec2 {
	const dBack = Math.max(0, dEnd - lookback);
	const tip = sampleAtDist(pts, cum, dEnd);
	const prev = sampleAtDist(pts, cum, dBack);
	const dx = tip.x - prev.x;
	const dy = tip.y - prev.y;
	const len = Math.hypot(dx, dy);
	if (len > 1e-5) {
		return { x: dx / len, y: dy / len };
	}
	const fx = pts[pts.length - 1].sx - pts[0].sx;
	const fy = pts[pts.length - 1].sy - pts[0].sy;
	const flen = Math.hypot(fx, fy) || 1;
	return { x: fx / flen, y: fy / flen };
}

function tangentAtStart(
	pts: ScreenArcPoint[],
	cum: Float64Array,
	dStart: number,
	lookahead: number
): Vec2 {
	const total = cum[cum.length - 1];
	const dNext = Math.min(total, dStart + lookahead);
	const head = sampleAtDist(pts, cum, dStart);
	const next = sampleAtDist(pts, cum, dNext);
	const dx = next.x - head.x;
	const dy = next.y - head.y;
	const len = Math.hypot(dx, dy);
	if (len > 1e-5) {
		return { x: dx / len, y: dy / len };
	}
	const fx = pts[pts.length - 1].sx - pts[0].sx;
	const fy = pts[pts.length - 1].sy - pts[0].sy;
	const flen = Math.hypot(fx, fy) || 1;
	return { x: fx / flen, y: fy / flen };
}

function polylineToPathD(pts: Vec2[]): string {
	if (pts.length < 2) return "";
	let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
	for (let i = 1; i < pts.length; i++) {
		d += `L${pts[i].x.toFixed(1)},${pts[i].y.toFixed(1)}`;
	}
	return d;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function createSvgEl(doc: Document, tag: string, attrs: Record<string, string>): SVGElement {
	const el = doc.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		el.setAttribute(k, v);
	}
	return el;
}

function createArrowPolygonEl(
	doc: Document,
	tip: Vec2,
	dir: Vec2,
	size: number,
	color: string
): SVGElement {
	const bx = tip.x - dir.x * size;
	const by = tip.y - dir.y * size;
	const nx = -dir.y;
	const ny = dir.x;
	const hw = size * 0.44;
	const ix = tip.x - dir.x * (size * 0.72);
	const iy = tip.y - dir.y * (size * 0.72);
	const p1 = `${tip.x.toFixed(1)},${tip.y.toFixed(1)}`;
	const p2 = `${(bx + nx * hw).toFixed(1)},${(by + ny * hw).toFixed(1)}`;
	const p3 = `${ix.toFixed(1)},${iy.toFixed(1)}`;
	const p4 = `${(bx - nx * hw).toFixed(1)},${(by - ny * hw).toFixed(1)}`;
	return createSvgEl(doc, "polygon", {
		points: `${p1} ${p2} ${p3} ${p4}`,
		fill: color,
	});
}

export function renderFocusArcsSvg(
	svgEl: SVGElement,
	arcs: FocusArcInput[],
	colors: FocusLinkColors,
	densityRatio: number
): void {
	if (!arcs || arcs.length === 0) {
		svgEl.replaceChildren();
		return;
	}
	const doc = svgEl.ownerDocument;
	const baseSw = Number((1.85 - densityRatio * 0.55).toFixed(2));
	const railSw = Number((baseSw * 0.72).toFixed(2));
	const biSw = Number((2.15 - densityRatio * 0.65).toFixed(2));
	const biGlowSw = Number((biSw + 2.4).toFixed(2));
	const baseArrowSize = Number((8.4 - densityRatio * 2.2).toFixed(2));

	const nonBiEls: SVGElement[] = [];
	const biEls: SVGElement[] = [];

	for (let i = 0; i < arcs.length; i++) {
		const arc = arcs[i];
		if (!arc.points || arc.points.length < 2) continue;
		const cum = computeCumLengths(arc.points);
		const totalLen = cum[cum.length - 1];
		if (totalLen < 4 || isNaN(totalLen)) continue;

		const rawStartPad = arc.clipStart ? 0 : arc.startPad ?? 0;
		const rawEndPad = arc.clipEnd ? 0 : arc.endPad ?? 0;
		const maxPad = totalLen * 0.25;
		const trimStart = Math.min(rawStartPad, maxPad);
		const trimEnd = Math.min(rawEndPad, maxPad);
		const dStart = trimStart;
		const dEnd = totalLen - trimEnd;
		const trimmedLen = dEnd - dStart;
		if (trimmedLen < 3) continue;

		const arrowSize = Math.min(baseArrowSize, Math.max(4.5, trimmedLen * 0.34));
		const shorten = arrowSize * 0.55;
		const needStartArrow = arc.kind === "bi" && !arc.clipStart;
		const needEndArrow = !arc.clipEnd;

		const pathStart = Math.min(dEnd - 0.5, dStart + (needStartArrow ? shorten : 0));
		const pathEnd = Math.max(pathStart + 0.5, dEnd - (needEndArrow ? shorten : 0));
		const strokedPts = slicePolyline(arc.points, cum, pathStart, pathEnd);
		const d = polylineToPathD(strokedPts);
		if (!d) continue;

		if (arc.kind === "bi") {
			biEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.bi,
					"stroke-width": String(biGlowSw),
					"stroke-opacity": "0.22",
					"stroke-linecap": "round",
				})
			);
			biEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.bi,
					"stroke-width": String(biSw),
					"stroke-linecap": "round",
				})
			);
			if (needEndArrow) {
				const tipEnd = sampleAtDist(arc.points, cum, dEnd);
				const dirEnd = tangentAtEnd(arc.points, cum, dEnd, Math.min(6, trimmedLen));
				biEls.push(createArrowPolygonEl(doc, tipEnd, dirEnd, arrowSize, colors.bi));
			}
			if (needStartArrow) {
				const tipStart = sampleAtDist(arc.points, cum, dStart);
				const dirStart = tangentAtStart(arc.points, cum, dStart, Math.min(6, trimmedLen));
				biEls.push(
					createArrowPolygonEl(doc, tipStart, { x: -dirStart.x, y: -dirStart.y }, arrowSize, colors.bi)
				);
			}
		} else if (arc.kind === "out") {
			nonBiEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.out,
					"stroke-width": String(railSw),
					"stroke-opacity": "0.24",
					"stroke-linecap": "round",
				})
			);
			nonBiEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.out,
					"stroke-width": String(baseSw),
					"stroke-dasharray": "7 5",
					"stroke-linecap": "round",
					class: "km-arc-flow-out",
				})
			);
			if (needEndArrow) {
				const tipEnd = sampleAtDist(arc.points, cum, dEnd);
				const dirEnd = tangentAtEnd(arc.points, cum, dEnd, Math.min(6, trimmedLen));
				nonBiEls.push(createArrowPolygonEl(doc, tipEnd, dirEnd, arrowSize, colors.out));
			}
		} else {
			nonBiEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.in,
					"stroke-width": String(railSw),
					"stroke-opacity": "0.24",
					"stroke-linecap": "round",
				})
			);
			nonBiEls.push(
				createSvgEl(doc, "path", {
					d,
					fill: "none",
					stroke: colors.in,
					"stroke-width": String(baseSw),
					"stroke-dasharray": "2.5 5.5",
					"stroke-linecap": "round",
					class: "km-arc-flow-in",
				})
			);
			if (needEndArrow) {
				const tipEnd = sampleAtDist(arc.points, cum, dEnd);
				const dirEnd = tangentAtEnd(arc.points, cum, dEnd, Math.min(6, trimmedLen));
				nonBiEls.push(createArrowPolygonEl(doc, tipEnd, dirEnd, arrowSize, colors.in));
			}
		}
	}

	const frag = doc.createDocumentFragment();
	for (const el of nonBiEls) frag.appendChild(el);
	for (const el of biEls) frag.appendChild(el);
	svgEl.replaceChildren(frag);
}
