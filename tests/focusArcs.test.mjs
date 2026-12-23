import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const SVG_NS = "http://www.w3.org/2000/svg";
let tmpDir;
let focusArcsModule;

function createSvgStub() {
	function makeNode(tagName, namespaceURI) {
		return {
			tagName,
			namespaceURI,
			attributes: new Map(),
			children: [],
			setAttribute(name, value) {
				this.attributes.set(name, String(value));
			},
			getAttribute(name) {
				return this.attributes.get(name) ?? null;
			},
			appendChild(child) {
				if (child.tagName === "#fragment") {
					this.children.push(...child.children);
					child.children = [];
				} else {
					this.children.push(child);
				}
				return child;
			},
			replaceChildren(...nodes) {
				this.children = [];
				for (const node of nodes) {
					this.appendChild(node);
				}
			},
		};
	}

	const ownerDocument = {
		createElementNS(ns, tag) {
			return makeNode(tag, ns);
		},
		createDocumentFragment() {
			return makeNode("#fragment", null);
		},
	};

	const svgEl = makeNode("svg", SVG_NS);
	svgEl.ownerDocument = ownerDocument;
	return svgEl;
}

const sampleColors = {
	out: "rgba(29, 94, 143, 0.85)",
	in: "rgba(44, 107, 75, 0.85)",
	bi: "rgba(180, 114, 10, 0.92)",
};

const samplePoints = [
	{ sx: 0, sy: 0 },
	{ sx: 60, sy: 10 },
	{ sx: 120, sy: 0 },
];

before(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "km-focus-arcs-test-"));
	const outPath = path.join(tmpDir, "focusArcs.mjs");
	await esbuild.build({
		entryPoints: [path.join(process.cwd(), "src/renderer/focusArcs.ts")],
		bundle: true,
		format: "esm",
		platform: "node",
		target: "es2020",
		outfile: outPath,
		logLevel: "silent",
	});
	focusArcsModule = await import(pathToFileURL(outPath).href);
});

after(() => {
	if (tmpDir) {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("renderFocusArcsSvg clears existing children for empty arcs", () => {
	const svgEl = createSvgStub();
	svgEl.appendChild(svgEl.ownerDocument.createElementNS(SVG_NS, "path"));
	assert.equal(typeof focusArcsModule.renderFocusArcsSvg, "function");
	focusArcsModule.renderFocusArcsSvg(svgEl, [], sampleColors, 0);
	assert.equal(svgEl.children.length, 0);
});

test("renderFocusArcsSvg creates SVG out arc paths and arrowhead", () => {
	const svgEl = createSvgStub();
	assert.equal(typeof focusArcsModule.renderFocusArcsSvg, "function");
	focusArcsModule.renderFocusArcsSvg(
		svgEl,
		[{ kind: "out", points: samplePoints, startPad: 10, endPad: 8 }],
		sampleColors,
		0
	);
	assert.equal(svgEl.children.length, 3);
	for (const el of svgEl.children) {
		assert.equal(el.namespaceURI, SVG_NS);
	}
	assert.equal(svgEl.children[0].tagName, "path");
	assert.equal(svgEl.children[1].tagName, "path");
	assert.equal(svgEl.children[1].getAttribute("class"), "km-arc-flow-out");
	assert.equal(svgEl.children[2].tagName, "polygon");
});

test("renderFocusArcsSvg creates SVG in arc paths and arrowhead", () => {
	const svgEl = createSvgStub();
	assert.equal(typeof focusArcsModule.renderFocusArcsSvg, "function");
	focusArcsModule.renderFocusArcsSvg(
		svgEl,
		[{ kind: "in", points: samplePoints, startPad: 8, endPad: 10 }],
		sampleColors,
		0
	);
	assert.equal(svgEl.children.length, 3);
	for (const el of svgEl.children) {
		assert.equal(el.namespaceURI, SVG_NS);
	}
	assert.equal(svgEl.children[0].tagName, "path");
	assert.equal(svgEl.children[1].tagName, "path");
	assert.equal(svgEl.children[1].getAttribute("class"), "km-arc-flow-in");
	assert.equal(svgEl.children[2].tagName, "polygon");
});

test("renderFocusArcsSvg orders bi arc after non-bi arcs with two arrowheads", () => {
	const svgEl = createSvgStub();
	assert.equal(typeof focusArcsModule.renderFocusArcsSvg, "function");
	focusArcsModule.renderFocusArcsSvg(
		svgEl,
		[
			{ kind: "bi", points: samplePoints, startPad: 10, endPad: 10 },
			{ kind: "out", points: samplePoints, startPad: 10, endPad: 8 },
		],
		sampleColors,
		0
	);
	assert.equal(svgEl.children.length, 7);
	const outFlow = svgEl.children[1];
	const biGlow = svgEl.children[3];
	const biMain = svgEl.children[4];
	assert.equal(outFlow.getAttribute("class"), "km-arc-flow-out");
	assert.equal(biGlow.tagName, "path");
	assert.equal(biGlow.getAttribute("stroke"), sampleColors.bi);
	assert.equal(biMain.tagName, "path");
	assert.equal(biMain.getAttribute("stroke"), sampleColors.bi);
	assert.equal(svgEl.children[5].tagName, "polygon");
	assert.equal(svgEl.children[6].tagName, "polygon");
});

test("renderFocusArcsSvg omits arrowheads when clipStart or clipEnd is true", () => {
	const svgEl = createSvgStub();
	assert.equal(typeof focusArcsModule.renderFocusArcsSvg, "function");
	focusArcsModule.renderFocusArcsSvg(
		svgEl,
		[
			{ kind: "bi", points: samplePoints, clipStart: true, clipEnd: false },
			{ kind: "out", points: samplePoints, clipStart: false, clipEnd: true },
		],
		sampleColors,
		0
	);
	const outPolygons = svgEl.children.slice(0, 2).filter((el) => el.tagName === "polygon");
	const biPolygons = svgEl.children.slice(2).filter((el) => el.tagName === "polygon");
	assert.equal(outPolygons.length, 0);
	assert.equal(biPolygons.length, 1);
});
