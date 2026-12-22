import { buildColorscaleLut, parseCssColor } from "./hillshade";
import { RendererTheme } from "./types";

export interface WebGL3DCamera {
	azimuth: number;
	elevation: number;
	distance: number;
	zRatio: number;
	center: { x: number; y: number; z: number };
	aspectStretch?: number;
	pointScale?: number;
}

export interface WebGL3DProjected {
	sx: number;
	sy: number;
	ndcZ: number;
}

export interface WebGL3DPointBufferData {
	positions: Float32Array;
	sizes: Float32Array;
	colors: Float32Array;
	edgeColors: Float32Array;
	modes: Float32Array;
	count: number;
}

export interface WebGL3DLineBufferData {
	positions: Float32Array;
	colors: Float32Array;
	count: number;
}

function shaderHeader(isWebGL2: boolean, isFrag: boolean, hasDerivatives = false): string {
	if (isWebGL2) {
		return `#version 300 es\nprecision highp float;\n${isFrag ? "out vec4 fc;\n" : ""}`;
	}
	return `${isFrag && hasDerivatives ? "#extension GL_OES_standard_derivatives : enable\n" : ""}precision highp float;\n`;
}

function buildTerrainShaders(isWebGL2: boolean, hasDerivatives: boolean): { vert: string; frag: string } {
	const a = isWebGL2 ? "in" : "attribute";
	const vo = isWebGL2 ? "out" : "varying";
	const vi = isWebGL2 ? "in" : "varying";
	const tx = isWebGL2 ? "texture" : "texture2D";
	const fc = isWebGL2 ? "fc" : "gl_FragColor";
	const contourExpr = hasDerivatives
		? "float sc=(h-.06)/max(uCStep,.01);float fw=max(fwidth(sc),.0016);float dl=abs(fract(sc+.5)-.5)/fw;float hw=.45*max(uDpr,1.);float cn=(1.-smoothstep(hw*.25,hw+.65*max(uDpr,1.),dl))*smoothstep(.048,.058,h);"
		: "float sc=(h-.06)/max(uCStep,.01);float dl=abs(fract(sc+.5)-.5);float cn=(1.-smoothstep(.02,.07,dl))*smoothstep(.048,.058,h);";
	const shSample =
		`float uH(vec2 c){return(c.r*65280.+c.g*255.)/65535.;}` +
		`float sH(vec2 uv){vec2 f=clamp(uv,0.,1.)*(uTS-1.),b=floor(f),r=f-b;float mx=uTS-1.;` +
		`float h00=uH(${tx}(uHTex,(b+.5)/uTS).rg);` +
		`float h10=uH(${tx}(uHTex,(min(b+vec2(1.,0.),mx)+.5)/uTS).rg);` +
		`float h01=uH(${tx}(uHTex,(min(b+vec2(0.,1.),mx)+.5)/uTS).rg);` +
		`float h11=uH(${tx}(uHTex,(min(b+vec2(1.,1.),mx)+.5)/uTS).rg);` +
		`return mix(mix(h00,h10,r.x),mix(h01,h11,r.x),r.y);}`;
	return {
		vert:
			shaderHeader(isWebGL2, false) +
			`${a} vec2 aUv;uniform sampler2D uHTex;uniform float uTS,uXy,uZr;uniform mat4 uMvp;${vo} vec2 vUv;` +
			shSample +
			`void main(){float h=sH(aUv);vUv=aUv;gl_Position=uMvp*vec4((aUv.x-.5)*uXy,(aUv.y-.5)*uXy,h*uZr,1.);}`,
		frag:
			shaderHeader(isWebGL2, true, hasDerivatives) +
			`${vi} vec2 vUv;uniform sampler2D uHTex,uLut;uniform float uTS,uXy,uZr,uDif,uGlow,uCStep,uDpr;uniform vec4 uCCol;uniform vec3 uLDir;` +
			shSample +
			`void main(){float h=sH(vUv);if(h<.004)discard;float e=1./uTS;` +
			`float gx=(sH(vUv+vec2(e,0.))-sH(vUv-vec2(e,0.)))*.5;` +
			`float gy=(sH(vUv+vec2(0.,e))-sH(vUv-vec2(0.,e)))*.5;` +
			`float ss=(uZr*uTS)/max(uXy,.01);vec3 n=normalize(vec3(-gx*ss,-gy*ss,1.));` +
			`float delta=dot(n,uLDir)-uLDir.z;float mask=smoothstep(.06,.20,h);` +
			`float sh=clamp(1.+uDif*delta*mask,.70,1.24);` +
			`vec3 baseCol=${tx}(uLut,vec2(clamp(h,0.,1.),.5)).rgb;` +
			`vec3 lit=clamp(baseCol*sh+vec3(uGlow*max(delta,0.)*mask),0.,1.);` +
			contourExpr +
			`float ca=cn*uCCol.a;float fa=smoothstep(.012,.06,h);float outA=max(fa,ca);` +
			`vec3 outCol=mix(lit,uCCol.rgb,ca/max(outA,.001));${fc}=vec4(outCol,outA);}`,
	};
}

function buildLineShaders(isWebGL2: boolean): { vert: string; frag: string } {
	const a = isWebGL2 ? "in" : "attribute";
	const vo = isWebGL2 ? "out" : "varying";
	const vi = isWebGL2 ? "in" : "varying";
	const fc = isWebGL2 ? "fc" : "gl_FragColor";
	return {
		vert:
			shaderHeader(isWebGL2, false) +
			`${a} vec3 aPos;${a} vec4 aCol;uniform mat4 uMvp;uniform float uZr;${vo} vec4 vCol;` +
			`void main(){vCol=aCol;gl_Position=uMvp*vec4(aPos.xy,aPos.z*uZr,1.);}`,
		frag: shaderHeader(isWebGL2, true) + `${vi} vec4 vCol;void main(){${fc}=vCol;}`,
	};
}

function buildPointShaders(isWebGL2: boolean): { vert: string; frag: string } {
	const a = isWebGL2 ? "in" : "attribute";
	const vo = isWebGL2 ? "out" : "varying";
	const vi = isWebGL2 ? "in" : "varying";
	const fc = isWebGL2 ? "fc" : "gl_FragColor";
	return {
		vert:
			shaderHeader(isWebGL2, false) +
			`${a} vec3 aPos;${a} float aSz,aMd;${a} vec4 aCol,aECol;uniform mat4 uMvp;uniform float uDpr,uZr,uPtS;` +
			`${vo} vec4 vCol,vECol;${vo} float vMd,vPx;` +
			`void main(){vCol=aCol;vECol=aECol;vMd=aMd;vPx=max(1.,aSz*uDpr*uPtS);gl_PointSize=vPx;gl_Position=uMvp*vec4(aPos.xy,aPos.z*uZr,1.);}`,
		frag:
			shaderHeader(isWebGL2, true) +
			`${vi} vec4 vCol,vECol;${vi} float vMd,vPx;` +
			`void main(){float d=length(gl_PointCoord-vec2(.5))*2.;if(d>1.)discard;float aa=max(.06,2./max(vPx,2.));` +
			`if(vMd>.5){float al=(1.-smoothstep(1.-aa,1.,d))*smoothstep(.74-aa,.74+aa,d)*vCol.a;if(al<.01)discard;${fc}=vec4(vCol.rgb,al);return;}` +
			`float al=vCol.a*(1.-smoothstep(1.-aa,1.,d));vec3 c=vCol.rgb;` +
			`if(vECol.a>.01&&vPx>3.5){float rw=clamp(1.55/max(vPx,3.5),.10,.28);c=mix(c,vECol.rgb,smoothstep(1.-rw-aa,1.-rw+aa,d)*vECol.a);}` +
			`if(al<.01)discard;${fc}=vec4(c,al);}`,
	};
}

function compileShader(
	gl: WebGLRenderingContext,
	type: number,
	source: string
): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error("Failed to create WebGL shader");
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		const info = gl.getShaderInfoLog(shader) || "Shader compile error";
		gl.deleteShader(shader);
		throw new Error(info);
	}
	return shader;
}

function createProgram(
	gl: WebGLRenderingContext,
	vertSrc: string,
	fragSrc: string
): WebGLProgram {
	const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
	const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
	const prog = gl.createProgram();
	if (!prog) {
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		throw new Error("Failed to create WebGL program");
	}
	gl.attachShader(prog, vs);
	gl.attachShader(prog, fs);
	gl.linkProgram(prog);
	gl.deleteShader(vs);
	gl.deleteShader(fs);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		const info = gl.getProgramInfoLog(prog) || "Program link error";
		gl.deleteProgram(prog);
		throw new Error(info);
	}
	return prog;
}

function writePerspective(out: Float32Array, fovyRad: number, aspect: number, near: number, far: number): void {
	const f = 1 / Math.tan(fovyRad * 0.5);
	const nf = 1 / (near - far);
	out.fill(0);
	out[0] = f / Math.max(aspect, 0.001);
	out[5] = f;
	out[10] = (far + near) * nf;
	out[11] = -1;
	out[14] = 2 * far * near * nf;
}

function writeLookAt(
	out: Float32Array,
	ex: number,
	ey: number,
	ez: number,
	cx: number,
	cy: number,
	cz: number
): void {
	let zx = ex - cx;
	let zy = ey - cy;
	let zz = ez - cz;
	let len = Math.hypot(zx, zy, zz) || 1;
	zx /= len;
	zy /= len;
	zz /= len;
	const ux = 0;
	const uy = 0;
	const uz = 1;
	let xx = uy * zz - uz * zy;
	let xy = uz * zx - ux * zz;
	let xz = ux * zy - uy * zx;
	len = Math.hypot(xx, xy, xz);
	if (len < 1e-5) {
		xx = 1;
		xy = 0;
		xz = 0;
	} else {
		xx /= len;
		xy /= len;
		xz /= len;
	}
	const yx = zy * xz - zz * xy;
	const yy = zz * xx - zx * xz;
	const yz = zx * xy - zy * xx;
	out[0] = xx;
	out[1] = yx;
	out[2] = zx;
	out[3] = 0;
	out[4] = xy;
	out[5] = yy;
	out[6] = zy;
	out[7] = 0;
	out[8] = xz;
	out[9] = yz;
	out[10] = zz;
	out[11] = 0;
	out[12] = -(xx * ex + xy * ey + xz * ez);
	out[13] = -(yx * ex + yy * ey + yz * ez);
	out[14] = -(zx * ex + zy * ey + zz * ez);
	out[15] = 1;
}

function mulMat4(out: Float32Array, a: Float32Array, b: Float32Array): void {
	for (let col = 0; col < 4; col++) {
		const b0 = b[col * 4];
		const b1 = b[col * 4 + 1];
		const b2 = b[col * 4 + 2];
		const b3 = b[col * 4 + 3];
		out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
		out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
		out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
		out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
	}
}

export class WebGL3DRenderer {
	private static readonly Z_AXIS_MAX = 1.18;
	private static readonly EFF_DIST_SCALE = 1.56;
	private static readonly FOV_RAD = (30 * Math.PI) / 180;
	readonly canvas: HTMLCanvasElement;
	private readonly container: HTMLElement;
	private readonly gl: WebGLRenderingContext;
	private readonly isWebGL2: boolean;
	private readonly surfSize: number;
	private readonly xyRatio: number;
	private readonly gridBounds: [number, number];

	private readonly terrainProg: WebGLProgram;
	private readonly terrainLoc: {
		aUv: number;
		uHeightTex: WebGLUniformLocation | null;
		uColorLut: WebGLUniformLocation | null;
		uTexSize: WebGLUniformLocation | null;
		uXyRatio: WebGLUniformLocation | null;
		uZRatio: WebGLUniformLocation | null;
		uMvp: WebGLUniformLocation | null;
		uDiffuse: WebGLUniformLocation | null;
		uGlow: WebGLUniformLocation | null;
		uContourStep: WebGLUniformLocation | null;
		uDpr: WebGLUniformLocation | null;
		uContourColor: WebGLUniformLocation | null;
		uLightDir: WebGLUniformLocation | null;
	};
	private readonly meshVbo: WebGLBuffer;
	private readonly meshIbo: WebGLBuffer;
	private readonly meshIndexCount: number;
	private readonly heightTex: WebGLTexture;
	private readonly heightBytes: Uint8Array;
	private readonly lutTex: WebGLTexture;
	private readonly lutBytes: Uint8Array;

	private readonly lineProg: WebGLProgram;
	private readonly lineLoc: {
		aPos: number;
		aColor: number;
		uMvp: WebGLUniformLocation | null;
		uZRatio: WebGLUniformLocation | null;
	};
	private readonly linePosVbo: WebGLBuffer;
	private readonly lineColVbo: WebGLBuffer;
	private lineCount = 0;

	private readonly pointProg: WebGLProgram;
	private readonly pointLoc: {
		aPos: number;
		aSize: number;
		aColor: number;
		aEdgeColor: number;
		aMode: number;
		uMvp: WebGLUniformLocation | null;
		uDpr: WebGLUniformLocation | null;
		uZRatio: WebGLUniformLocation | null;
		uPtScale: WebGLUniformLocation | null;
	};
	private readonly ptPosVbo: WebGLBuffer;
	private readonly ptSizeVbo: WebGLBuffer;
	private readonly ptColVbo: WebGLBuffer;
	private readonly ptEdgeVbo: WebGLBuffer;
	private readonly ptModeVbo: WebGLBuffer;
	private pointCount = 0;

	private readonly projMat = new Float32Array(16);
	private readonly viewMat = new Float32Array(16);
	private readonly mvpMat = new Float32Array(16);

	private viewW = 1;
	private viewH = 1;
	private dpr = 1;
	private zRatio = 0.36;
	private pointScale = 1;
	private diffuse = 0.62;
	private glow = 0.03;
	private lightDir: [number, number, number] = [-0.45, -0.35, 0.82];
	private contourStep = 0.06;
	private contourColor: [number, number, number, number] = [0.1, 0.14, 0.13, 0.39];
	private disposed = false;

	constructor(container: HTMLElement, gridBounds: [number, number], surfSize = 128, xyRatio = 1.48) {
		this.container = container;
		this.gridBounds = [gridBounds[0], gridBounds[1]];
		this.surfSize = surfSize;
		this.xyRatio = xyRatio;

		const ownerDoc = container.ownerDocument || document;
		this.canvas = ownerDoc.createElement("canvas");
		this.canvas.className = "km-3d-canvas";
		container.innerHTML = "";
		container.appendChild(this.canvas);

		const ctxOpts: WebGLContextAttributes = {
			antialias: true,
			alpha: true,
			premultipliedAlpha: false,
			depth: true,
			stencil: false,
			preserveDrawingBuffer: false,
		};
		const gl2 = this.canvas.getContext("webgl2", ctxOpts);
		let gl: WebGLRenderingContext | null = null;
		let isWebGL2 = false;
		let hasDerivatives = false;
		if (gl2) {
			gl = gl2 as unknown as WebGLRenderingContext;
			isWebGL2 = true;
			hasDerivatives = true;
		} else {
			gl =
				(this.canvas.getContext("webgl", ctxOpts) as WebGLRenderingContext | null) ||
				(this.canvas.getContext("experimental-webgl", ctxOpts) as WebGLRenderingContext | null);
			if (gl) {
				hasDerivatives = !!gl.getExtension("OES_standard_derivatives");
			}
		}
		if (!gl) {
			throw new Error("WebGL context unavailable");
		}
		this.gl = gl;
		this.isWebGL2 = isWebGL2;

		const tSh = buildTerrainShaders(isWebGL2, hasDerivatives);
		this.terrainProg = createProgram(gl, tSh.vert, tSh.frag);
		this.terrainLoc = {
			aUv: gl.getAttribLocation(this.terrainProg, "aUv"),
			uHeightTex: gl.getUniformLocation(this.terrainProg, "uHTex"),
			uColorLut: gl.getUniformLocation(this.terrainProg, "uLut"),
			uTexSize: gl.getUniformLocation(this.terrainProg, "uTS"),
			uXyRatio: gl.getUniformLocation(this.terrainProg, "uXy"),
			uZRatio: gl.getUniformLocation(this.terrainProg, "uZr"),
			uMvp: gl.getUniformLocation(this.terrainProg, "uMvp"),
			uDiffuse: gl.getUniformLocation(this.terrainProg, "uDif"),
			uGlow: gl.getUniformLocation(this.terrainProg, "uGlow"),
			uContourStep: gl.getUniformLocation(this.terrainProg, "uCStep"),
			uDpr: gl.getUniformLocation(this.terrainProg, "uDpr"),
			uContourColor: gl.getUniformLocation(this.terrainProg, "uCCol"),
			uLightDir: gl.getUniformLocation(this.terrainProg, "uLDir"),
		};

		const lSh = buildLineShaders(isWebGL2);
		this.lineProg = createProgram(gl, lSh.vert, lSh.frag);
		this.lineLoc = {
			aPos: gl.getAttribLocation(this.lineProg, "aPos"),
			aColor: gl.getAttribLocation(this.lineProg, "aCol"),
			uMvp: gl.getUniformLocation(this.lineProg, "uMvp"),
			uZRatio: gl.getUniformLocation(this.lineProg, "uZr"),
		};

		const pSh = buildPointShaders(isWebGL2);
		this.pointProg = createProgram(gl, pSh.vert, pSh.frag);
		this.pointLoc = {
			aPos: gl.getAttribLocation(this.pointProg, "aPos"),
			aSize: gl.getAttribLocation(this.pointProg, "aSz"),
			aColor: gl.getAttribLocation(this.pointProg, "aCol"),
			aEdgeColor: gl.getAttribLocation(this.pointProg, "aECol"),
			aMode: gl.getAttribLocation(this.pointProg, "aMd"),
			uMvp: gl.getUniformLocation(this.pointProg, "uMvp"),
			uDpr: gl.getUniformLocation(this.pointProg, "uDpr"),
			uZRatio: gl.getUniformLocation(this.pointProg, "uZr"),
			uPtScale: gl.getUniformLocation(this.pointProg, "uPtS"),
		};

		const verts = new Float32Array(surfSize * surfSize * 2);
		const inv = 1 / (surfSize - 1);
		let vp = 0;
		for (let iy = 0; iy < surfSize; iy++) {
			const v = iy * inv;
			for (let ix = 0; ix < surfSize; ix++) {
				verts[vp++] = ix * inv;
				verts[vp++] = v;
			}
		}
		const quads = (surfSize - 1) * (surfSize - 1);
		const indices = new Uint16Array(quads * 6);
		let ip = 0;
		for (let iy = 0; iy < surfSize - 1; iy++) {
			for (let ix = 0; ix < surfSize - 1; ix++) {
				const a = iy * surfSize + ix;
				const b = a + 1;
				const c = a + surfSize;
				const d = c + 1;
				indices[ip++] = a;
				indices[ip++] = b;
				indices[ip++] = c;
				indices[ip++] = b;
				indices[ip++] = d;
				indices[ip++] = c;
			}
		}
		this.meshIndexCount = indices.length;

		this.meshVbo = this.createBuf();
		gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
		gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

		this.meshIbo = this.createBuf();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIbo);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

		this.heightBytes = new Uint8Array(surfSize * surfSize * 4);
		this.heightTex = this.createTex(gl.NEAREST);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			surfSize,
			surfSize,
			0,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			this.heightBytes
		);

		this.lutBytes = new Uint8Array(256 * 4);
		this.lutTex = this.createTex(gl.LINEAR);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.lutBytes);

		this.linePosVbo = this.createBuf();
		this.lineColVbo = this.createBuf();
		this.ptPosVbo = this.createBuf();
		this.ptSizeVbo = this.createBuf();
		this.ptColVbo = this.createBuf();
		this.ptEdgeVbo = this.createBuf();
		this.ptModeVbo = this.createBuf();

		this.resize();
	}

	private createBuf(): WebGLBuffer {
		const b = this.gl.createBuffer();
		if (!b) throw new Error("Failed to create WebGL buffer");
		return b;
	}

	private createTex(filter: number): WebGLTexture {
		const gl = this.gl;
		const t = gl.createTexture();
		if (!t) throw new Error("Failed to create WebGL texture");
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return t;
	}

	isContextWebGL2(): boolean {
		return this.isWebGL2;
	}

	getViewportSize(): { width: number; height: number } {
		return { width: this.viewW, height: this.viewH };
	}

	resize(): boolean {
		if (this.disposed) return false;
		const rect = this.container.getBoundingClientRect();
		const w = Math.max(1, Math.round(rect.width || this.container.clientWidth || window.innerWidth));
		const h = Math.max(1, Math.round(rect.height || this.container.clientHeight || window.innerHeight));
		const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
		if (w === this.viewW && h === this.viewH && nextDpr === this.dpr && this.canvas.width > 0) {
			return false;
		}
		this.viewW = w;
		this.viewH = h;
		this.dpr = nextDpr;
		this.canvas.width = Math.round(w * nextDpr);
		this.canvas.height = Math.round(h * nextDpr);
		this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		return true;
	}

	updateHeightfield(grid: number[][]): void {
		if (this.disposed) return;
		const n = this.surfSize;
		const bytes = this.heightBytes;
		let p = 0;
		for (let iy = 0; iy < n; iy++) {
			const row = grid[iy];
			for (let ix = 0; ix < n; ix++) {
				const raw = row ? row[ix] || 0 : 0;
				const v = raw < 0 ? 0 : raw > 1 ? 1 : raw;
				const h16 = Math.round(v * 65535);
				bytes[p++] = (h16 >> 8) & 255;
				bytes[p++] = h16 & 255;
				bytes[p++] = 0;
				bytes[p++] = 255;
			}
		}
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
	}

	private getZScale(): number {
		return this.zRatio / WebGL3DRenderer.Z_AXIS_MAX;
	}

	getMatchingFlatDistance(ySpanRatio: number): number {
		const halfTan = Math.tan(WebGL3DRenderer.FOV_RAD * 0.5);
		return (ySpanRatio * this.xyRatio) / (2 * halfTan * WebGL3DRenderer.EFF_DIST_SCALE);
	}

	updateTheme(theme: RendererTheme): void {
		if (this.disposed) return;
		const isDark = !!theme.is_dark;
		this.diffuse = isDark ? 0.74 : 0.62;
		this.glow = isDark ? 0.07 : 0.03;
		this.contourStep = 1 / Math.max(10, Math.round((theme.contour_levels || 24) * 0.65));
		const cAlpha = isDark
			? Math.min(0.60, (theme.major_contour_alpha || 0.42) * 1.25)
			: Math.min(0.36, (theme.major_contour_alpha || 0.38) * 0.90);
		const rgb = parseCssColor(`rgb(${theme.contour_line_rgb || "28, 35, 33"})`);
		this.contourColor = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, cAlpha];

		const bg = parseCssColor(theme.bg_color);
		const srcScale =
			theme.colorscale && theme.colorscale.length > 0
				? theme.colorscale
				: [
						[0, theme.bg_color] as [number, string],
						[1, theme.accent_color || "#4A90E2"] as [number, string],
				  ];
		const rawLut = buildColorscaleLut(srcScale);
		const out = this.lutBytes;
		for (let i = 0; i < 256; i++) {
			const off = i * 4;
			const a = i === 0 ? 0 : rawLut[off + 3] / 255;
			out[off] = Math.round(bg[0] * (1 - a) + rawLut[off] * a);
			out[off + 1] = Math.round(bg[1] * (1 - a) + rawLut[off + 1] * a);
			out[off + 2] = Math.round(bg[2] * (1 - a) + rawLut[off + 2] * a);
			out[off + 3] = 255;
		}
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
	}

	updateLines(data: WebGL3DLineBufferData): void {
		if (this.disposed) return;
		const gl = this.gl;
		this.lineCount = data.count;
		if (data.count <= 0) return;
		gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.lineColVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.DYNAMIC_DRAW);
	}

	updatePoints(data: WebGL3DPointBufferData): void {
		if (this.disposed) return;
		const gl = this.gl;
		this.pointCount = data.count;
		if (data.count <= 0) return;
		gl.bindBuffer(gl.ARRAY_BUFFER, this.ptPosVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.ptSizeVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.sizes, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.ptColVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.ptEdgeVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.edgeColors, gl.DYNAMIC_DRAW);
		gl.bindBuffer(gl.ARRAY_BUFFER, this.ptModeVbo);
		gl.bufferData(gl.ARRAY_BUFFER, data.modes, gl.DYNAMIC_DRAW);
	}

	setCamera(cam: WebGL3DCamera): void {
		this.zRatio = cam.zRatio;
		this.pointScale = cam.pointScale ?? 1;
		const zScale = this.getZScale();
		const effDist = cam.distance * WebGL3DRenderer.EFF_DIST_SCALE;
		const targetZ = cam.center.z + 0.14 * zScale;
		const cosEl = Math.cos(cam.elevation);
		const sinEl = Math.sin(cam.elevation);
		const ex = cam.center.x + effDist * cosEl * Math.sin(cam.azimuth);
		const ey = cam.center.y - effDist * cosEl * Math.cos(cam.azimuth);
		const ez = targetZ + effDist * sinEl;
		const aspect = this.viewW / Math.max(this.viewH, 1);
		writePerspective(this.projMat, WebGL3DRenderer.FOV_RAD, aspect, 0.1, 20.0);
		const xStretch = cam.aspectStretch ?? 1;
		if (xStretch !== 1) {
			this.projMat[0] *= xStretch;
		}
		writeLookAt(this.viewMat, ex, ey, ez, cam.center.x, cam.center.y, targetZ);
		const vm = this.viewMat;
		const lx = -0.46 * vm[0] + 0.56 * vm[1] + 0.69 * vm[2];
		const ly = -0.46 * vm[4] + 0.56 * vm[5] + 0.69 * vm[6];
		const lz = -0.46 * vm[8] + 0.56 * vm[9] + 0.69 * vm[10];
		const lLen = Math.hypot(lx, ly, lz) || 1;
		this.lightDir = [lx / lLen, ly / lLen, lz / lLen];
		mulMat4(this.mvpMat, this.projMat, this.viewMat);
	}

	dataToWorld(dx: number, dy: number, dz: number): [number, number, number] {
		const bMin = this.gridBounds[0];
		const span = this.gridBounds[1] - bMin || 1;
		const u = (dx - bMin) / span;
		const v = (dy - bMin) / span;
		return [(u - 0.5) * this.xyRatio, (v - 0.5) * this.xyRatio, dz];
	}

	projectDataPoint(dx: number, dy: number, dz: number): WebGL3DProjected | null {
		const bMin = this.gridBounds[0];
		const span = this.gridBounds[1] - bMin || 1;
		const wx = ((dx - bMin) / span - 0.5) * this.xyRatio;
		const wy = ((dy - bMin) / span - 0.5) * this.xyRatio;
		const wz = dz * this.getZScale();
		const m = this.mvpMat;
		const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
		if (cw <= 0.0001 || isNaN(cw)) return null;
		const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
		const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
		const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
		const ndcX = cx / cw;
		const ndcY = cy / cw;
		return {
			sx: 0.5 * (1 + ndcX) * this.viewW,
			sy: 0.5 * (1 - ndcY) * this.viewH,
			ndcZ: cz / cw,
		};
	}

	render(): void {
		if (this.disposed) return;
		const gl = this.gl;
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.depthMask(true);
		gl.enable(gl.BLEND);
		gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.disable(gl.CULL_FACE);

		const zScale = this.getZScale();
		gl.useProgram(this.terrainProg);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
		gl.uniform1i(this.terrainLoc.uHeightTex, 0);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
		gl.uniform1i(this.terrainLoc.uColorLut, 1);
		gl.uniform1f(this.terrainLoc.uTexSize, this.surfSize);
		gl.uniform1f(this.terrainLoc.uXyRatio, this.xyRatio);
		gl.uniform1f(this.terrainLoc.uZRatio, zScale);
		gl.uniformMatrix4fv(this.terrainLoc.uMvp, false, this.mvpMat);
		gl.uniform1f(this.terrainLoc.uDiffuse, this.diffuse);
		gl.uniform1f(this.terrainLoc.uGlow, this.glow);
		gl.uniform1f(this.terrainLoc.uContourStep, this.contourStep);
		gl.uniform1f(this.terrainLoc.uDpr, this.dpr);
		gl.uniform4f(
			this.terrainLoc.uContourColor,
			this.contourColor[0],
			this.contourColor[1],
			this.contourColor[2],
			this.contourColor[3]
		);
		gl.uniform3f(
			this.terrainLoc.uLightDir,
			this.lightDir[0],
			this.lightDir[1],
			this.lightDir[2]
		);

		gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
		gl.enableVertexAttribArray(this.terrainLoc.aUv);
		gl.vertexAttribPointer(this.terrainLoc.aUv, 2, gl.FLOAT, false, 0, 0);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIbo);
		gl.drawElements(gl.TRIANGLES, this.meshIndexCount, gl.UNSIGNED_SHORT, 0);

		gl.enable(gl.BLEND);
		gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.depthMask(false);

		if (this.lineCount > 0) {
			gl.useProgram(this.lineProg);
			gl.uniformMatrix4fv(this.lineLoc.uMvp, false, this.mvpMat);
			gl.uniform1f(this.lineLoc.uZRatio, zScale);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosVbo);
			gl.enableVertexAttribArray(this.lineLoc.aPos);
			gl.vertexAttribPointer(this.lineLoc.aPos, 3, gl.FLOAT, false, 0, 0);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.lineColVbo);
			gl.enableVertexAttribArray(this.lineLoc.aColor);
			gl.vertexAttribPointer(this.lineLoc.aColor, 4, gl.FLOAT, false, 0, 0);
			gl.drawArrays(gl.LINES, 0, this.lineCount);
		}

		if (this.pointCount > 0) {
			gl.useProgram(this.pointProg);
			gl.uniformMatrix4fv(this.pointLoc.uMvp, false, this.mvpMat);
			gl.uniform1f(this.pointLoc.uDpr, this.dpr);
			gl.uniform1f(this.pointLoc.uZRatio, zScale);
			gl.uniform1f(this.pointLoc.uPtScale, this.pointScale);

			gl.bindBuffer(gl.ARRAY_BUFFER, this.ptPosVbo);
			gl.enableVertexAttribArray(this.pointLoc.aPos);
			gl.vertexAttribPointer(this.pointLoc.aPos, 3, gl.FLOAT, false, 0, 0);

			gl.bindBuffer(gl.ARRAY_BUFFER, this.ptSizeVbo);
			gl.enableVertexAttribArray(this.pointLoc.aSize);
			gl.vertexAttribPointer(this.pointLoc.aSize, 1, gl.FLOAT, false, 0, 0);

			gl.bindBuffer(gl.ARRAY_BUFFER, this.ptColVbo);
			gl.enableVertexAttribArray(this.pointLoc.aColor);
			gl.vertexAttribPointer(this.pointLoc.aColor, 4, gl.FLOAT, false, 0, 0);

			gl.bindBuffer(gl.ARRAY_BUFFER, this.ptEdgeVbo);
			gl.enableVertexAttribArray(this.pointLoc.aEdgeColor);
			gl.vertexAttribPointer(this.pointLoc.aEdgeColor, 4, gl.FLOAT, false, 0, 0);

			gl.bindBuffer(gl.ARRAY_BUFFER, this.ptModeVbo);
			gl.enableVertexAttribArray(this.pointLoc.aMode);
			gl.vertexAttribPointer(this.pointLoc.aMode, 1, gl.FLOAT, false, 0, 0);

			gl.drawArrays(gl.POINTS, 0, this.pointCount);
		}

		gl.depthMask(true);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		const gl = this.gl;
		try {
			gl.deleteBuffer(this.meshVbo);
			gl.deleteBuffer(this.meshIbo);
			gl.deleteBuffer(this.linePosVbo);
			gl.deleteBuffer(this.lineColVbo);
			gl.deleteBuffer(this.ptPosVbo);
			gl.deleteBuffer(this.ptSizeVbo);
			gl.deleteBuffer(this.ptColVbo);
			gl.deleteBuffer(this.ptEdgeVbo);
			gl.deleteBuffer(this.ptModeVbo);
			gl.deleteTexture(this.heightTex);
			gl.deleteTexture(this.lutTex);
			gl.deleteProgram(this.terrainProg);
			gl.deleteProgram(this.lineProg);
			gl.deleteProgram(this.pointProg);
			const loseExt = gl.getExtension("WEBGL_lose_context");
			if (loseExt) loseExt.loseContext();
		} catch {
			void 0;
		}
		this.container.innerHTML = "";
	}
}
