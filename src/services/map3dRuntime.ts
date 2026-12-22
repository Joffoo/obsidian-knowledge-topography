export function buildMap3dRuntimeScript(): string {
	return `
        (function() {
            const DEFAULT_AZ = -26 * Math.PI / 180;
            const DEFAULT_EL = 38 * Math.PI / 180;
            const DEFAULT_DIST = 1.92;
            const DEFAULT_Z_RATIO = 0.42;
            const FLAT_EL = 88.5 * Math.PI / 180;
            const FLAT_Z_RATIO = 0.004;
            const MIN_EL = 18 * Math.PI / 180;
            const MAX_EL = 85 * Math.PI / 180;
            const MIN_DIST = 0.78;
            const MAX_DIST = 3.6;
            const XY_RATIO = 1.48;
            const STEM_HEIGHT = 0.11;
            const SURF_SIZE = 96;
            const DRAG_THRESHOLD_PX = 6;
            const HIT_RADIUS_PX = 14;

            let isActive = false;
            let isTransitioning = false;
            let plot3dEl = null;
            let animRaf = null;
            let peakSyncRaf = null;
            let settleRaf1 = null;
            let settleRaf2 = null;
            let disposeTimer = null;
            let listenersBound = false;
            let activeSurfaceGrid = null;
            let surfX = [];
            let surfY = [];
            let currentSearchResults = null;
            let dragState = null;
            let suppressClickUntil = 0;
            let suppressDblClickUntil = 0;
            let noteProjCache = null;
            let hoveredHit = null;

            const camState = {
                azimuth: DEFAULT_AZ,
                elevation: DEFAULT_EL,
                distance: DEFAULT_DIST,
                zRatio: DEFAULT_Z_RATIO,
                center: { x: 0, y: 0, z: 0 }
            };

            function clamp(v, lo, hi) {
                return Math.max(lo, Math.min(hi, v));
            }

            function easeOutCubic(t) {
                return 1 - Math.pow(1 - t, 3);
            }

            function easeInOutCubic(t) {
                return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            }

            function lerp(a, b, t) {
                return a + (b - a) * t;
            }

            function cancelAnim() {
                if (animRaf !== null) {
                    cancelAnimationFrame(animRaf);
                    animRaf = null;
                }
                if (peakSyncRaf !== null) {
                    cancelAnimationFrame(peakSyncRaf);
                    peakSyncRaf = null;
                }
                if (settleRaf1 !== null) {
                    cancelAnimationFrame(settleRaf1);
                    settleRaf1 = null;
                }
                if (settleRaf2 !== null) {
                    cancelAnimationFrame(settleRaf2);
                    settleRaf2 = null;
                }
            }

            function initSurfaceAxes() {
                const bMin = GRID_BOUNDS[0];
                const bMax = GRID_BOUNDS[1];
                surfX = [];
                surfY = [];
                for (let i = 0; i < SURF_SIZE; i++) {
                    const v = bMin + (i / (SURF_SIZE - 1)) * (bMax - bMin);
                    surfX.push(v);
                    surfY.push(v);
                }
            }

            function prepareSurfaceGrid(srcGrid) {
                if (surfX.length !== SURF_SIZE) initSurfaceAxes();
                const out = [];
                if (!srcGrid || srcGrid.length < 2 || !srcGrid[0] || srcGrid[0].length < 2) {
                    for (let i = 0; i < SURF_SIZE; i++) {
                        out.push(new Array(SURF_SIZE).fill(0));
                    }
                    return out;
                }
                const margin = 0.055;
                for (let iy = 0; iy < SURF_SIZE; iy++) {
                    const v = iy / (SURF_SIZE - 1);
                    const edgeY = smoothstep(0, margin, v) * smoothstep(0, margin, 1 - v);
                    const row = new Array(SURF_SIZE);
                    for (let ix = 0; ix < SURF_SIZE; ix++) {
                        const u = ix / (SURF_SIZE - 1);
                        const edgeX = smoothstep(0, margin, u) * smoothstep(0, margin, 1 - u);
                        row[ix] = Math.max(0, Math.min(1, sampleGridBilinear(srcGrid, u, v) * edgeX * edgeY));
                    }
                    out.push(row);
                }
                return out;
            }

            function sampleSurfaceZ(x, y) {
                if (!activeSurfaceGrid) return 0;
                const bMin = GRID_BOUNDS[0];
                const span = (GRID_BOUNDS[1] - bMin) || 1;
                const u = clamp((x - bMin) / span, 0, 1);
                const v = clamp((y - bMin) / span, 0, 1);
                return sampleGridBilinear(activeSurfaceGrid, u, v);
            }

            function buildOpaque3dColorscale(theme) {
                const bg = parseCssColor(theme.bg_color);
                const src = (theme && theme.plotly_colorscale && theme.plotly_colorscale.length > 0)
                    ? theme.plotly_colorscale
                    : [[0, theme.bg_color], [1, theme.accent_color || '#4A90E2']];
                const out = [];
                for (let i = 0; i < src.length; i++) {
                    const stop = src[i];
                    const t = clamp(Number(stop[0]), 0, 1);
                    const c = parseCssColor(stop[1]);
                    const a = clamp(c[3], 0, 1);
                    const r = Math.round(bg[0] * (1 - a) + c[0] * a);
                    const g = Math.round(bg[1] * (1 - a) + c[1] * a);
                    const b = Math.round(bg[2] * (1 - a) + c[2] * a);
                    out.push([t, 'rgb(' + r + ',' + g + ',' + b + ')']);
                }
                if (out[0][0] > 0) {
                    out.unshift([0, 'rgb(' + Math.round(bg[0]) + ',' + Math.round(bg[1]) + ',' + Math.round(bg[2]) + ')']);
                } else {
                    out[0][1] = 'rgb(' + Math.round(bg[0]) + ',' + Math.round(bg[1]) + ',' + Math.round(bg[2]) + ')';
                }
                return out;
            }

            function makeHiddenAxis(rangeArr) {
                return {
                    visible: false,
                    showbackground: false,
                    showgrid: false,
                    showline: false,
                    zeroline: false,
                    showticklabels: false,
                    showspikes: false,
                    ticks: '',
                    title: { text: '' },
                    range: rangeArr
                };
            }

            function buildCameraObj(state) {
                const cosEl = Math.cos(state.elevation);
                const sinEl = Math.sin(state.elevation);
                return {
                    eye: {
                        x: state.center.x + state.distance * cosEl * Math.sin(state.azimuth),
                        y: state.center.y - state.distance * cosEl * Math.cos(state.azimuth),
                        z: state.center.z + state.distance * sinEl
                    },
                    center: {
                        x: state.center.x,
                        y: state.center.y,
                        z: state.center.z
                    },
                    up: { x: 0, y: 0, z: 1 },
                    projection: { type: 'perspective' }
                };
            }

            function build3DLayout(theme, state) {
                const isDark = !!theme.is_dark;
                const hoverBg = isDark ? 'rgba(12, 17, 27, 0.96)' : 'rgba(255, 255, 255, 0.96)';
                const hoverText = isDark ? '#F8FAFC' : theme.ink_color;
                const hoverBorder = isDark ? theme.accent_color : (theme.secondary_color || theme.ink_color);
                const bMin = GRID_BOUNDS[0];
                const bMax = GRID_BOUNDS[1];
                return {
                    paper_bgcolor: 'rgba(0,0,0,0)',
                    plot_bgcolor: 'rgba(0,0,0,0)',
                    showlegend: false,
                    margin: { l: 0, r: 0, t: 0, b: 0 },
                    autosize: true,
                    hoverlabel: {
                        bgcolor: hoverBg,
                        bordercolor: hoverBorder,
                        font: { color: hoverText, size: 12, family: theme.font_family_web }
                    },
                    scene: {
                        bgcolor: 'rgba(0,0,0,0)',
                        dragmode: false,
                        hovermode: false,
                        aspectmode: 'manual',
                        aspectratio: { x: XY_RATIO, y: XY_RATIO, z: state.zRatio },
                        camera: buildCameraObj(state),
                        xaxis: makeHiddenAxis([bMin, bMax]),
                        yaxis: makeHiddenAxis([bMin, bMax]),
                        zaxis: makeHiddenAxis([0, 1.18])
                    }
                };
            }

            function appendQuadraticArc3D(xArr, yArr, zArr, p1, p2, segments) {
                const segs = segments || 10;
                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 0.0001) return;
                const z1 = sampleSurfaceZ(p1.x, p1.y) + 0.024;
                const z2 = sampleSurfaceZ(p2.x, p2.y) + 0.024;
                const curveAmp = Math.min(0.05, dist * 0.12);
                const nx = -dy / dist;
                const ny = dx / dist;
                const sign = (p1.x + p1.y <= p2.x + p2.y) ? 1 : -1;
                const cx = (p1.x + p2.x) * 0.5 + nx * curveAmp * sign;
                const cy = (p1.y + p2.y) * 0.5 + ny * curveAmp * sign;
                let maxRidge = Math.max(z1, z2);
                for (let k = 1; k < 4; k++) {
                    const kt = k / 4;
                    const invk = 1 - kt;
                    const mx = invk * invk * p1.x + 2 * invk * kt * cx + kt * kt * p2.x;
                    const my = invk * invk * p1.y + 2 * invk * kt * cy + kt * kt * p2.y;
                    const mz = sampleSurfaceZ(mx, my);
                    if (mz > maxRidge) maxRidge = mz;
                }
                const archTop = Math.min(1.12, maxRidge + 0.06 + Math.min(0.18, dist * 0.24));
                for (let s = 0; s <= segs; s++) {
                    const t = s / segs;
                    const inv = 1 - t;
                    const bx = inv * inv * p1.x + 2 * inv * t * cx + t * t * p2.x;
                    const by = inv * inv * p1.y + 2 * inv * t * cy + t * t * p2.y;
                    const bz = inv * inv * z1 + 2 * inv * t * archTop + t * t * z2;
                    xArr.push(bx);
                    yArr.push(by);
                    zArr.push(Math.max(bz, sampleSurfaceZ(bx, by) + 0.022));
                }
                xArr.push(null);
                yArr.push(null);
                zArr.push(null);
            }

            function buildCombinedVisiblePathSet(foldersSet, timePathSet) {
                if ((!foldersSet || foldersSet.size === UNIQUE_FOLDERS.length) && !timePathSet) {
                    return null;
                }
                const out = new Set();
                for (let i = 0; i < ALL_POINTS.length; i++) {
                    const p = ALL_POINTS[i];
                    const norm = normalizePath(p.path);
                    if (foldersSet && foldersSet.size < UNIQUE_FOLDERS.length && !foldersSet.has(p.folder || '/')) {
                        continue;
                    }
                    if (timePathSet && !timePathSet.has(norm)) {
                        continue;
                    }
                    out.add(norm);
                }
                return out;
            }

            function build3DTraces(theme, foldersSet, timePathSet) {
                const isDark = !!theme.is_dark;
                const contourSize = 1 / Math.max(10, Math.round((theme.contour_levels || 24) * 0.65));
                const contourAlpha = Math.min(0.62, (theme.major_contour_alpha || 0.38) * (isDark ? 1.25 : 1.15));
                const opaqueScale = buildOpaque3dColorscale(theme);
                const surfaceLighting = isDark
                    ? { ambient: 0.62, diffuse: 0.85, specular: 0.0, roughness: 1.0, fresnel: 0.0 }
                    : { ambient: 0.64, diffuse: 0.82, specular: 0.0, roughness: 1.0, fresnel: 0.0 };
                const traces = [
                    {
                        name: '__terrain_surface__',
                        type: 'surface',
                        x: surfX,
                        y: surfY,
                        z: activeSurfaceGrid,
                        colorscale: opaqueScale,
                        cmin: 0,
                        cmax: 1,
                        showscale: false,
                        hoverinfo: 'skip',
                        showlegend: false,
                        lighting: surfaceLighting,
                        lightposition: { x: -600, y: 2000, z: 0 },
                        contours: {
                            x: { show: false, highlight: false },
                            y: { show: false, highlight: false },
                            z: {
                                show: true,
                                start: 0.06,
                                end: 1.0,
                                size: contourSize,
                                color: 'rgba(' + theme.contour_line_rgb + ', ' + contourAlpha.toFixed(2) + ')',
                                width: 2,
                                usecolormap: false,
                                highlight: false
                            }
                        }
                    }
                ];

                const visiblePathSet = buildCombinedVisiblePathSet(foldersSet, timePathSet);
                const host = window.__kmHost;
                const peakVis = host && typeof host.getPeakVisibleFlags === 'function'
                    ? host.getPeakVisibleFlags()
                    : PEAKS_DATA.map(function() { return true; });

                const stemX = [], stemY = [], stemZ = [];
                const tipX = [], tipY = [], tipZ = [];
                for (let i = 0; i < PEAKS_DATA.length; i++) {
                    if (!peakVis[i]) continue;
                    const pk = PEAKS_DATA[i];
                    const pz = sampleSurfaceZ(pk.x, pk.y);
                    stemX.push(pk.x, pk.x, null);
                    stemY.push(pk.y, pk.y, null);
                    stemZ.push(pz + 0.012, pz + STEM_HEIGHT, null);
                    tipX.push(pk.x);
                    tipY.push(pk.y);
                    tipZ.push(pz + STEM_HEIGHT);
                }
                if (stemX.length > 0) {
                    traces.push({
                        name: '__peak_stems_3d__',
                        type: 'scatter3d',
                        mode: 'lines',
                        x: stemX,
                        y: stemY,
                        z: stemZ,
                        line: {
                            color: isDark ? 'rgba(226, 241, 255, 0.45)' : 'rgba(28, 35, 33, 0.36)',
                            width: 1.5
                        },
                        hoverinfo: 'skip',
                        showlegend: false
                    });
                    traces.push({
                        name: '__peak_tips_3d__',
                        type: 'scatter3d',
                        mode: 'markers',
                        x: tipX,
                        y: tipY,
                        z: tipZ,
                        marker: {
                            size: 3.2,
                            color: theme.accent_color || '#9E2A2B',
                            opacity: 0.92
                        },
                        hoverinfo: 'skip',
                        showlegend: false
                    });
                }

                const hubs = [];
                for (let i = 0; i < ALL_POINTS.length; i++) {
                    const pt = ALL_POINTS[i];
                    if (!isHubNode(pt)) continue;
                    if (visiblePathSet && !visiblePathSet.has(normalizePath(pt.path))) continue;
                    hubs.push(pt);
                }
                if (hubs.length > 0) {
                    traces.push({
                        name: '__hub_halos_3d__',
                        type: 'scatter3d',
                        mode: 'markers',
                        x: hubs.map(function(p) { return p.x; }),
                        y: hubs.map(function(p) { return p.y; }),
                        z: hubs.map(function(p) { return sampleSurfaceZ(p.x, p.y) + 0.026; }),
                        marker: {
                            size: hubs.map(function(p) { return getNodeMarkerSize(p) * 0.68 + 5; }),
                            symbol: 'circle-open',
                            color: isDark ? 'rgba(255, 255, 255, 0.52)' : (theme.accent_color || '#9E2A2B'),
                            opacity: isDark ? 0.56 : 0.48,
                            line: {
                                width: 2,
                                color: isDark ? 'rgba(255, 255, 255, 0.52)' : (theme.accent_color || '#9E2A2B')
                            }
                        },
                        hoverinfo: 'skip',
                        showlegend: false
                    });
                }

                const edgeColor = theme.scatter_edge_color || 'none';
                const markerLine = edgeColor === 'none' ? { width: 0 } : { width: 0.7, color: edgeColor };
                for (let i = 0; i < UNIQUE_FOLDERS.length; i++) {
                    const f = UNIQUE_FOLDERS[i];
                    const pts = ALL_POINTS.filter(function(p) {
                        if ((p.folder || '/') !== f) return false;
                        if (timePathSet && !timePathSet.has(normalizePath(p.path))) return false;
                        return true;
                    });
                    const color = theme.scatter_palette[i % theme.scatter_palette.length];
                    traces.push({
                        name: f,
                        type: 'scatter3d',
                        mode: 'markers',
                        visible: foldersSet ? foldersSet.has(f) : true,
                        x: pts.map(function(p) { return p.x; }),
                        y: pts.map(function(p) { return p.y; }),
                        z: pts.map(function(p) { return sampleSurfaceZ(p.x, p.y) + 0.022; }),
                        marker: {
                            size: pts.map(function(p) { return getNodeMarkerSize(p) * 0.64; }),
                            color: color,
                            opacity: 0.94,
                            line: markerLine
                        },
                        text: pts.map(function(p) { return p.title; }),
                        customdata: pts.map(function(p) {
                            return 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(p.path);
                        }),
                        hoverinfo: 'skip',
                        showlegend: false
                    });
                }

                const wikilinksOn = host && typeof host.isWikilinksVisible === 'function' ? host.isWikilinksVisible() : false;
                const focusTarget = host ? (host.getHoveredNotePath() || host.getSelectedNotePath()) : null;
                if (wikilinksOn) {
                    const wx = [], wy = [], wz = [];
                    const drawnEdges = new Set();
                    for (let i = 0; i < ALL_LINKS.length; i++) {
                        const l = ALL_LINKS[i];
                        const ns = normalizePath(l.s);
                        const nt = normalizePath(l.t);
                        if (visiblePathSet && (!visiblePathSet.has(ns) || !visiblePathSet.has(nt))) continue;
                        const key = ns < nt ? ns + '::' + nt : nt + '::' + ns;
                        if (drawnEdges.has(key)) continue;
                        drawnEdges.add(key);
                        const p1 = PATH_COORD_MAP.get(ns);
                        const p2 = PATH_COORD_MAP.get(nt);
                        if (p1 && p2) {
                            appendQuadraticArc3D(wx, wy, wz, p1, p2, 8);
                        }
                    }
                    if (wx.length > 0) {
                        traces.push({
                            name: '__wikilinks_3d__',
                            type: 'scatter3d',
                            mode: 'lines',
                            x: wx,
                            y: wy,
                            z: wz,
                            line: {
                                color: getWikilinksLineColor(theme, !!focusTarget),
                                width: 1.15
                            },
                            hoverinfo: 'skip',
                            showlegend: false
                        });
                    }
                }

                if (focusTarget) {
                    const normTarget = normalizePath(focusTarget);
                    const origin = PATH_COORD_MAP.get(normTarget);
                    if (origin) {
                        const outSet = ADJACENCY_OUT.get(normTarget) || new Set();
                        const inSet = ADJACENCY_IN.get(normTarget) || new Set();
                        const allSet = new Set();
                        outSet.forEach(function(p) { allSet.add(p); });
                        inSet.forEach(function(p) { allSet.add(p); });
                        const ox = [], oy = [], oz = [];
                        const ix = [], iy = [], iz = [];
                        const bx = [], by = [], bz = [];
                        allSet.forEach(function(other) {
                            if (visiblePathSet && !visiblePathSet.has(other)) return;
                            const p2 = PATH_COORD_MAP.get(other);
                            if (!p2) return;
                            const isOut = outSet.has(other);
                            const isIn = inSet.has(other);
                            if (isOut && isIn) {
                                appendQuadraticArc3D(bx, by, bz, origin, p2, 12);
                            } else if (isOut) {
                                appendQuadraticArc3D(ox, oy, oz, origin, p2, 12);
                            } else {
                                appendQuadraticArc3D(ix, iy, iz, p2, origin, 12);
                            }
                        });
                        const totalCount = (ox.length + ix.length + bx.length) / 14;
                        const densityRatio = totalCount <= 20 ? 0 : Math.min(1, (totalCount - 20) / 140);
                        const colors = getFocusLinkColors(theme, densityRatio);
                        if (ox.length > 0) {
                            traces.push({ name: '__focus_links_3d_out__', type: 'scatter3d', mode: 'lines', x: ox, y: oy, z: oz, line: { color: colors.out, width: 2.2 }, hoverinfo: 'skip', showlegend: false });
                        }
                        if (ix.length > 0) {
                            traces.push({ name: '__focus_links_3d_in__', type: 'scatter3d', mode: 'lines', x: ix, y: iy, z: iz, line: { color: colors.in, width: 2.2 }, hoverinfo: 'skip', showlegend: false });
                        }
                        if (bx.length > 0) {
                            traces.push({ name: '__focus_links_3d_bi__', type: 'scatter3d', mode: 'lines', x: bx, y: by, z: bz, line: { color: colors.bi, width: 2.6 }, hoverinfo: 'skip', showlegend: false });
                        }
                    }
                }

                if (currentSearchResults && currentSearchResults.length > 0) {
                    const selIdx = host && typeof host.getSelectedSearchResultIndex === 'function' ? host.getSelectedSearchResultIndex() : 0;
                    const visibleResults = [];
                    for (let i = 0; i < currentSearchResults.length; i++) {
                        const r = currentSearchResults[i];
                        if (!r || !r.path) continue;
                        if (visiblePathSet && !visiblePathSet.has(normalizePath(r.path))) continue;
                        visibleResults.push({ r: r, idx: i });
                    }
                    if (visibleResults.length > 0) {
                        traces.push({
                            name: '__search_spotlight_3d__',
                            type: 'scatter3d',
                            mode: 'markers',
                            x: visibleResults.map(function(it) { return it.r.x; }),
                            y: visibleResults.map(function(it) { return it.r.y; }),
                            z: visibleResults.map(function(it) { return sampleSurfaceZ(it.r.x, it.r.y) + 0.045; }),
                            marker: {
                                size: visibleResults.map(function(it) {
                                    return it.idx === selIdx ? 16 : Math.max(9, Math.round((it.r.similarityPercent || 50) * 0.14));
                                }),
                                color: theme.accent_color,
                                opacity: 0.56,
                                line: {
                                    width: 1.5,
                                    color: '#FFFFFF'
                                }
                            },
                            hoverinfo: 'skip',
                            showlegend: false
                        });
                    }
                }

                const selPath = host ? host.getSelectedNotePath() : null;
                if (selPath) {
                    const selPt = PATH_COORD_MAP.get(normalizePath(selPath));
                    if (selPt) {
                        const sz = sampleSurfaceZ(selPt.x, selPt.y);
                        traces.push({
                            name: '__radar_probe_3d__',
                            type: 'scatter3d',
                            mode: 'markers',
                            x: [selPt.x, selPt.x],
                            y: [selPt.y, selPt.y],
                            z: [sz + 0.055, sz + 0.055],
                            marker: {
                                size: [18, 7],
                                color: [theme.accent_color, theme.accent_color],
                                opacity: [0.38, 1.0],
                                line: { width: 2, color: '#FFFFFF' }
                            },
                            hoverinfo: 'skip',
                            showlegend: false
                        });
                    }
                }

                return traces;
            }

            function getSceneObj() {
                if (!plot3dEl || !plot3dEl._fullLayout || !plot3dEl._fullLayout.scene) return null;
                return plot3dEl._fullLayout.scene._scene || null;
            }

            function invalidateNoteProjCache() {
                noteProjCache = null;
            }

            function scheduleSettledPeakSync() {
                if (settleRaf1 !== null) cancelAnimationFrame(settleRaf1);
                if (settleRaf2 !== null) cancelAnimationFrame(settleRaf2);
                settleRaf1 = requestAnimationFrame(function() {
                    settleRaf1 = null;
                    invalidateNoteProjCache();
                    if (!isActive || !window.__kmHost) return;
                    window.__kmHost.updatePeakPositionsNow();
                    settleRaf2 = requestAnimationFrame(function() {
                        settleRaf2 = null;
                        invalidateNoteProjCache();
                        if (!isActive || !window.__kmHost) return;
                        window.__kmHost.updatePeakPositionsNow();
                    });
                });
            }

            function applyCameraImmediate() {
                invalidateNoteProjCache();
                const sceneObj = getSceneObj();
                if (!sceneObj || !sceneObj.glplot) return;
                sceneObj.setViewport({
                    camera: buildCameraObj(camState),
                    aspectratio: { x: XY_RATIO, y: XY_RATIO, z: camState.zRatio }
                });
                sceneObj.glplot.redraw();
                if (peakSyncRaf === null) {
                    peakSyncRaf = requestAnimationFrame(function() {
                        peakSyncRaf = null;
                        invalidateNoteProjCache();
                        if (isActive && window.__kmHost && typeof window.__kmHost.updatePeakPositionsNow === 'function') {
                            window.__kmHost.updatePeakPositionsNow();
                        }
                    });
                }
            }

            function mulMat4Vec4(m, v) {
                const r = [0, 0, 0, 0];
                for (let col = 0; col < 4; col++) {
                    const vc = v[col];
                    for (let row = 0; row < 4; row++) {
                        r[row] += m[4 * col + row] * vc;
                    }
                }
                return r;
            }

            function projectWorldPoint(cp, layout, ds, rect, x, y, z) {
                const world = [
                    layout.xaxis.r2l(x) * ds[0],
                    layout.yaxis.r2l(y) * ds[1],
                    layout.zaxis.r2l(z) * ds[2],
                    1
                ];
                const clip = mulMat4Vec4(cp.projection, mulMat4Vec4(cp.view, mulMat4Vec4(cp.model, world)));
                if (!clip || clip[3] <= 0.0001 || isNaN(clip[0]) || isNaN(clip[1])) {
                    return null;
                }
                const ndcX = clip[0] / clip[3];
                const ndcY = clip[1] / clip[3];
                return {
                    sx: 0.5 * (1 + ndcX) * rect.width,
                    sy: 0.5 * (1 - ndcY) * rect.height,
                    ndcZ: clip[2] / clip[3]
                };
            }

            function ensureProjectedNotesCache() {
                if (noteProjCache) return noteProjCache;
                if (!isActive || !plot3dEl || !window.__kmHost) return [];
                const sceneObj = getSceneObj();
                if (!sceneObj || !sceneObj.glplot || !sceneObj.glplot.cameraParams || !sceneObj.fullSceneLayout || !sceneObj.dataScale) {
                    return [];
                }
                const cp = sceneObj.glplot.cameraParams;
                const layout = sceneObj.fullSceneLayout;
                const ds = sceneObj.dataScale;
                const rect = plot3dEl.getBoundingClientRect();
                if (!rect.width || !rect.height) return [];
                const host = window.__kmHost;
                const visiblePathSet = buildCombinedVisiblePathSet(host.getVisibleFoldersSet(), host.getActiveTimePathSet());
                const items = [];
                for (let i = 0; i < ALL_POINTS.length; i++) {
                    const pt = ALL_POINTS[i];
                    const normPath = normalizePath(pt.path);
                    if (visiblePathSet && !visiblePathSet.has(normPath)) continue;
                    const z = sampleSurfaceZ(pt.x, pt.y) + 0.022;
                    const proj = projectWorldPoint(cp, layout, ds, rect, pt.x, pt.y, z);
                    if (!proj) continue;
                    if (proj.sx < -24 || proj.sx > rect.width + 24 || proj.sy < -24 || proj.sy > rect.height + 24) continue;
                    items.push({
                        pt: pt,
                        normPath: normPath,
                        sx: proj.sx,
                        sy: proj.sy,
                        ndcZ: proj.ndcZ
                    });
                }
                noteProjCache = items;
                return items;
            }

            function pickNoteAtLocalPos(lx, ly) {
                const items = ensureProjectedNotesCache();
                let best = null;
                let bestDist = Infinity;
                for (let i = 0; i < items.length; i++) {
                    const it = items[i];
                    const d = Math.hypot(it.sx - lx, it.sy - ly);
                    if (d > HIT_RADIUS_PX) continue;
                    if (!best) {
                        best = it;
                        bestDist = d;
                    } else if (Math.abs(d - bestDist) <= 3.5) {
                        if (it.ndcZ < best.ndcZ) {
                            best = it;
                            bestDist = d;
                        }
                    } else if (d < bestDist) {
                        best = it;
                        bestDist = d;
                    }
                }
                return best;
            }

            function clear3DHover() {
                hoveredHit = null;
                if (plot3dEl) plot3dEl.classList.remove('is-hovering-note');
                if (window.__kmHost && typeof window.__kmHost.hideNodeHoverCard === 'function') {
                    window.__kmHost.hideNodeHoverCard();
                }
                const arcs = document.getElementById('km-hover-arcs');
                if (arcs) arcs.innerHTML = '';
            }

            function render3DHoverArcs(hit, theme) {
                const arcsEl = document.getElementById('km-hover-arcs');
                if (!arcsEl || !plot3dEl || !window.__kmHost) return;
                const sceneObj = getSceneObj();
                if (!sceneObj || !sceneObj.glplot || !sceneObj.glplot.cameraParams || !sceneObj.fullSceneLayout || !sceneObj.dataScale) {
                    arcsEl.innerHTML = '';
                    return;
                }
                const cp = sceneObj.glplot.cameraParams;
                const layout = sceneObj.fullSceneLayout;
                const ds = sceneObj.dataScale;
                const rect = plot3dEl.getBoundingClientRect();
                const host = window.__kmHost;
                const visiblePathSet = buildCombinedVisiblePathSet(host.getVisibleFoldersSet(), host.getActiveTimePathSet());
                const outSet = ADJACENCY_OUT.get(hit.normPath) || new Set();
                const inSet = ADJACENCY_IN.get(hit.normPath) || new Set();
                const allSet = new Set();
                outSet.forEach(function(p) { allSet.add(p); });
                inSet.forEach(function(p) { allSet.add(p); });
                const pairs = [];
                allSet.forEach(function(other) {
                    if (visiblePathSet && !visiblePathSet.has(other)) return;
                    const p2 = PATH_COORD_MAP.get(other);
                    if (!p2) return;
                    const isOut = outSet.has(other);
                    const isIn = inSet.has(other);
                    const kind = (isOut && isIn) ? 'bi' : (isOut ? 'out' : 'in');
                    pairs.push({ p2: p2, kind: kind });
                });
                if (pairs.length === 0) {
                    arcsEl.innerHTML = '';
                    return;
                }
                const densityRatio = pairs.length <= 20 ? 0 : Math.min(1, (pairs.length - 20) / 140);
                const colors = getFocusLinkColors(theme, densityRatio);
                const parts = [];
                for (let i = 0; i < pairs.length; i++) {
                    const pair = pairs[i];
                    const ax = [], ay = [], az = [];
                    if (pair.kind === 'in') {
                        appendQuadraticArc3D(ax, ay, az, pair.p2, hit.pt, 10);
                    } else {
                        appendQuadraticArc3D(ax, ay, az, hit.pt, pair.p2, 10);
                    }
                    let d = '';
                    let penDown = false;
                    for (let k = 0; k < ax.length; k++) {
                        if (ax[k] === null) {
                            penDown = false;
                            continue;
                        }
                        const sp = projectWorldPoint(cp, layout, ds, rect, ax[k], ay[k], az[k]);
                        if (!sp) {
                            penDown = false;
                            continue;
                        }
                        if (!penDown) {
                            d += 'M' + sp.sx.toFixed(1) + ',' + sp.sy.toFixed(1);
                            penDown = true;
                        } else {
                            d += 'L' + sp.sx.toFixed(1) + ',' + sp.sy.toFixed(1);
                        }
                    }
                    if (d) {
                        const stroke = pair.kind === 'bi' ? colors.bi : (pair.kind === 'out' ? colors.out : colors.in);
                        const sw = pair.kind === 'bi' ? '2.0' : '1.7';
                        parts.push('<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-linecap="round" />');
                    }
                }
                arcsEl.innerHTML = parts.join('');
            }

            function positionHoverElements(hit) {
                if (window.__kmHost && typeof window.__kmHost.positionNodeHoverCard === 'function') {
                    window.__kmHost.positionNodeHoverCard(hit.sx, hit.sy);
                }
            }

            function show3DHover(hit) {
                if (!plot3dEl || !window.__kmHost) return;
                hoveredHit = hit;
                plot3dEl.classList.add('is-hovering-note');
                const theme = window.__kmHost.getCurrentTheme();
                if (typeof window.__kmHost.showNodeHoverCard === 'function') {
                    window.__kmHost.showNodeHoverCard(hit.pt, hit.sx, hit.sy, theme);
                }
                render3DHoverArcs(hit, theme);
            }

            function projectDataPoint(x, y) {
                if (!isActive || !plot3dEl) return null;
                const sceneObj = getSceneObj();
                if (!sceneObj || !sceneObj.glplot || !sceneObj.glplot.cameraParams || !sceneObj.fullSceneLayout || !sceneObj.dataScale) {
                    return null;
                }
                const rect = plot3dEl.getBoundingClientRect();
                if (!rect.width || !rect.height) return null;
                const z = sampleSurfaceZ(x, y) + 0.045;
                const proj = projectWorldPoint(sceneObj.glplot.cameraParams, sceneObj.fullSceneLayout, sceneObj.dataScale, rect, x, y, z);
                if (!proj) return null;
                const inside = proj.sx >= -24 && proj.sx <= rect.width + 24 && proj.sy >= -24 && proj.sy <= rect.height + 24 && proj.ndcZ >= -1 && proj.ndcZ <= 1;
                return { sx: proj.sx, sy: proj.sy, ndcZ: proj.ndcZ, inside: inside };
            }

            function renderHoverArcsForNote(notePath) {
                if (!isActive || !plot3dEl || !window.__kmHost || !notePath) return;
                const normPath = normalizePath(notePath);
                const pt = PATH_COORD_MAP.get(normPath);
                if (!pt) return;
                const theme = window.__kmHost.getCurrentTheme();
                render3DHoverArcs({ pt: pt, normPath: normPath }, theme);
            }

            function clearHoverArcs() {
                if (hoveredHit) return;
                const arcs = document.getElementById('km-hover-arcs');
                if (arcs) arcs.innerHTML = '';
            }

            function project3DPeakAnchors(visFlags) {
                if (!isActive || !plot3dEl) return null;
                const sceneObj = getSceneObj();
                if (!sceneObj || !sceneObj.glplot || !sceneObj.glplot.cameraParams || !sceneObj.fullSceneLayout || !sceneObj.dataScale) {
                    return null;
                }
                const cp = sceneObj.glplot.cameraParams;
                const layout = sceneObj.fullSceneLayout;
                const ds = sceneObj.dataScale;
                const rect = plot3dEl.getBoundingClientRect();
                if (!rect.width || !rect.height) return null;
                const anchors = [];
                for (let i = 0; i < PEAKS_DATA.length; i++) {
                    const pk = PEAKS_DATA[i];
                    const tipZ = sampleSurfaceZ(pk.x, pk.y) + STEM_HEIGHT;
                    const proj = projectWorldPoint(cp, layout, ds, rect, pk.x, pk.y, tipZ);
                    if (!proj) {
                        anchors.push({ idx: i, ax: -9999, ay: -9999, visible: false });
                        continue;
                    }
                    anchors.push({
                        idx: i,
                        ax: proj.sx,
                        ay: proj.sy,
                        visible: !!(visFlags && visFlags[i])
                    });
                }
                return anchors;
            }

            function dataToSceneCenter(dx, dy) {
                const bMin = GRID_BOUNDS[0];
                const bMax = GRID_BOUNDS[1];
                const mid = (bMin + bMax) * 0.5;
                const half = (bMax - bMin) * 0.5 || 1;
                return {
                    x: clamp(((dx - mid) / half) * (XY_RATIO * 0.5), -0.82, 0.82),
                    y: clamp(((dy - mid) / half) * (XY_RATIO * 0.5), -0.82, 0.82),
                    z: 0
                };
            }

            function sceneCenterToData(cx, cy) {
                const bMin = GRID_BOUNDS[0];
                const bMax = GRID_BOUNDS[1];
                const mid = (bMin + bMax) * 0.5;
                const half = (bMax - bMin) * 0.5 || 1;
                return {
                    x: mid + (cx / (XY_RATIO * 0.5)) * half,
                    y: mid + (cy / (XY_RATIO * 0.5)) * half
                };
            }

            function animateCameraTo(target, durationMs, easingFn, onComplete) {
                cancelAnim();
                clear3DHover();
                const start = {
                    azimuth: camState.azimuth,
                    elevation: camState.elevation,
                    distance: camState.distance,
                    zRatio: camState.zRatio,
                    cx: camState.center.x,
                    cy: camState.center.y,
                    cz: camState.center.z
                };
                const startTs = performance.now();
                isTransitioning = true;
                function step(now) {
                    const rawT = clamp((now - startTs) / durationMs, 0, 1);
                    const e = easingFn(rawT);
                    camState.azimuth = lerp(start.azimuth, target.azimuth, e);
                    camState.elevation = lerp(start.elevation, target.elevation, e);
                    camState.distance = lerp(start.distance, target.distance, e);
                    camState.zRatio = lerp(start.zRatio, target.zRatio, e);
                    camState.center.x = lerp(start.cx, target.center.x, e);
                    camState.center.y = lerp(start.cy, target.center.y, e);
                    camState.center.z = lerp(start.cz, target.center.z, e);
                    applyCameraImmediate();
                    if (rawT < 1) {
                        animRaf = requestAnimationFrame(step);
                    } else {
                        animRaf = null;
                        isTransitioning = false;
                        scheduleSettledPeakSync();
                        if (typeof onComplete === 'function') onComplete();
                    }
                }
                animRaf = requestAnimationFrame(step);
            }

            function react3DPreservingCamera() {
                if (!isActive || !plot3dEl || !window.__kmHost) return;
                invalidateNoteProjCache();
                clear3DHover();
                const host = window.__kmHost;
                const theme = host.getCurrentTheme();
                const foldersSet = host.getVisibleFoldersSet();
                const timePathSet = host.getActiveTimePathSet();
                const traces = build3DTraces(theme, foldersSet, timePathSet);
                const layout = build3DLayout(theme, camState);
                Plotly.react(plot3dEl, traces, layout, { displayModeBar: false, responsive: true }).then(function() {
                    applyCameraImmediate();
                });
            }

            function onPlot3dPointerMove(e) {
                if (!isActive || !plot3dEl || dragState || isTransitioning) return;
                const rect = plot3dEl.getBoundingClientRect();
                const lx = e.clientX - rect.left;
                const ly = e.clientY - rect.top;
                const hit = pickNoteAtLocalPos(lx, ly);
                if (hit) {
                    if (!hoveredHit || hoveredHit.normPath !== hit.normPath) {
                        show3DHover(hit);
                    } else {
                        positionHoverElements(hit);
                    }
                } else if (hoveredHit) {
                    clear3DHover();
                }
            }

            function onPlot3dPointerLeave() {
                if (!dragState) {
                    clear3DHover();
                }
            }

            function onPointerDown(e) {
                if (!isActive || !plot3dEl) return;
                if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
                cancelAnim();
                isTransitioning = false;
                const rect = plot3dEl.getBoundingClientRect();
                const downHit = e.button === 0 ? pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top) : null;
                const mode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
                dragState = {
                    mode: mode,
                    button: e.button,
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    lastX: e.clientX,
                    lastY: e.clientY,
                    moved: false,
                    downHit: downHit
                };
                if (e.button !== 0 || !downHit) {
                    plot3dEl.classList.add('is-dragging');
                }
            }

            function onPointerMove(e) {
                if (!dragState || !isActive) return;
                const dx = e.clientX - dragState.lastX;
                const dy = e.clientY - dragState.lastY;
                const total = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
                if (!dragState.moved && total >= DRAG_THRESHOLD_PX) {
                    dragState.moved = true;
                    if (plot3dEl) plot3dEl.classList.add('is-dragging');
                    clear3DHover();
                }
                dragState.lastX = e.clientX;
                dragState.lastY = e.clientY;
                if (!dragState.moved) return;
                if (dragState.mode === 'orbit') {
                    camState.azimuth -= dx * 0.0068;
                    camState.elevation = clamp(camState.elevation + dy * 0.0058, MIN_EL, MAX_EL);
                } else {
                    const panScale = 0.00145 * camState.distance;
                    const rx = Math.cos(camState.azimuth);
                    const ry = Math.sin(camState.azimuth);
                    const fx = -Math.sin(camState.azimuth);
                    const fy = Math.cos(camState.azimuth);
                    camState.center.x = clamp(camState.center.x - dx * panScale * rx + dy * panScale * fx, -0.85, 0.85);
                    camState.center.y = clamp(camState.center.y - dx * panScale * ry + dy * panScale * fy, -0.85, 0.85);
                }
                applyCameraImmediate();
            }

            function onPointerUp(e) {
                if (!dragState) return;
                const wasMoved = dragState.moved;
                const btn = dragState.button;
                const downHit = dragState.downHit;
                dragState = null;
                if (plot3dEl) plot3dEl.classList.remove('is-dragging');
                if (wasMoved) {
                    suppressClickUntil = performance.now() + 260;
                    invalidateNoteProjCache();
                    scheduleSettledPeakSync();
                    return;
                }
                if (btn === 0 && isActive && plot3dEl && window.__kmHost && typeof window.__kmHost.openNoteUrl === 'function') {
                    const rect = plot3dEl.getBoundingClientRect();
                    const lx = e && typeof e.clientX === 'number' ? e.clientX - rect.left : -9999;
                    const ly = e && typeof e.clientY === 'number' ? e.clientY - rect.top : -9999;
                    const hit = pickNoteAtLocalPos(lx, ly) || downHit;
                    if (hit) {
                        suppressDblClickUntil = performance.now() + 360;
                        const url = 'obsidian://open?vault=' + encodeURIComponent(VAULT_NAME) + '&file=' + encodeURIComponent(hit.pt.path);
                        window.__kmHost.openNoteUrl(url);
                    }
                }
            }

            function onWheel(e) {
                if (!isActive) return;
                e.preventDefault();
                cancelAnim();
                clear3DHover();
                isTransitioning = false;
                camState.distance = clamp(camState.distance * Math.exp(e.deltaY * 0.0011), MIN_DIST, MAX_DIST);
                applyCameraImmediate();
                scheduleSettledPeakSync();
            }

            function onContextMenu(e) {
                if (!isActive) return;
                e.preventDefault();
            }

            function onDoubleClick(e) {
                if (!isActive) return;
                if (performance.now() < suppressDblClickUntil) return;
                if (e.target && e.target.closest && e.target.closest('.km-peak-badge, .km-search-rank-badge')) return;
                if (plot3dEl) {
                    const rect = plot3dEl.getBoundingClientRect();
                    if (pickNoteAtLocalPos(e.clientX - rect.left, e.clientY - rect.top)) return;
                }
                resetCamera();
            }

            function onResize3D() {
                if (!isActive || !plot3dEl) return;
                invalidateNoteProjCache();
                clear3DHover();
                try {
                    Plotly.Plots.resize(plot3dEl);
                    requestAnimationFrame(applyCameraImmediate);
                } catch (err) {}
            }

            function bind3DListeners() {
                if (listenersBound || !plot3dEl) return;
                listenersBound = true;
                plot3dEl.addEventListener('pointerdown', onPointerDown);
                plot3dEl.addEventListener('pointermove', onPlot3dPointerMove);
                plot3dEl.addEventListener('pointerleave', onPlot3dPointerLeave);
                plot3dEl.addEventListener('wheel', onWheel, { passive: false });
                plot3dEl.addEventListener('contextmenu', onContextMenu);
                plot3dEl.addEventListener('dblclick', onDoubleClick);
                window.addEventListener('pointermove', onPointerMove);
                window.addEventListener('pointerup', onPointerUp);
                window.addEventListener('pointercancel', onPointerUp);
                window.addEventListener('resize', onResize3D);
            }

            function unbind3DListeners() {
                if (!listenersBound) return;
                listenersBound = false;
                if (plot3dEl) {
                    plot3dEl.removeEventListener('pointerdown', onPointerDown);
                    plot3dEl.removeEventListener('pointermove', onPlot3dPointerMove);
                    plot3dEl.removeEventListener('pointerleave', onPlot3dPointerLeave);
                    plot3dEl.removeEventListener('wheel', onWheel);
                    plot3dEl.removeEventListener('contextmenu', onContextMenu);
                    plot3dEl.removeEventListener('dblclick', onDoubleClick);
                }
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                window.removeEventListener('pointercancel', onPointerUp);
                window.removeEventListener('resize', onResize3D);
            }

            function dispose3D() {
                cancelAnim();
                clear3DHover();
                invalidateNoteProjCache();
                unbind3DListeners();
                dragState = null;
                if (plot3dEl) {
                    plot3dEl.classList.remove('is-dragging');
                    try {
                        const sceneObj = getSceneObj();
                        if (sceneObj && sceneObj.glplot) {
                            const gl = sceneObj.glplot.gl;
                            sceneObj.glplot.dispose();
                            if (gl && typeof gl.getExtension === 'function') {
                                const loseExt = gl.getExtension('WEBGL_lose_context');
                                if (loseExt) loseExt.loseContext();
                            }
                        }
                    } catch (err) {}
                    try {
                        Plotly.purge(plot3dEl);
                    } catch (err) {}
                    plot3dEl.innerHTML = '';
                }
            }

            function setModeButtons(mode) {
                const btn2d = document.getElementById('mode-2d-btn');
                const btn25d = document.getElementById('mode-25d-btn');
                if (btn2d) {
                    btn2d.classList.toggle('is-active', mode === '2d');
                    btn2d.setAttribute('aria-pressed', mode === '2d' ? 'true' : 'false');
                }
                if (btn25d) {
                    btn25d.classList.toggle('is-active', mode === '25d');
                    btn25d.setAttribute('aria-pressed', mode === '25d' ? 'true' : 'false');
                }
                document.body.setAttribute('data-view-mode', mode);
            }

            function resetCamera() {
                if (!isActive) return;
                animateCameraTo({
                    azimuth: DEFAULT_AZ,
                    elevation: DEFAULT_EL,
                    distance: DEFAULT_DIST,
                    zRatio: DEFAULT_Z_RATIO,
                    center: { x: 0, y: 0, z: 0 }
                }, 480, easeOutCubic);
            }

            function focusPeak(clusterIdx) {
                const cluster = CLUSTERS_DATA[clusterIdx];
                if (!cluster || !isActive) return;
                const sc = dataToSceneCenter(cluster.x, cluster.y);
                animateCameraTo({
                    azimuth: camState.azimuth,
                    elevation: 36 * Math.PI / 180,
                    distance: 1.05,
                    zRatio: DEFAULT_Z_RATIO,
                    center: sc
                }, 520, easeOutCubic);
            }

            function focusNote(pt) {
                if (!pt || !isActive) return;
                const sc = dataToSceneCenter(pt.x, pt.y);
                animateCameraTo({
                    azimuth: camState.azimuth,
                    elevation: 35 * Math.PI / 180,
                    distance: 0.96,
                    zRatio: DEFAULT_Z_RATIO,
                    center: sc
                }, 480, easeOutCubic);
                react3DPreservingCamera();
            }

            function enter25D() {
                if (isActive) return;
                if (disposeTimer) {
                    clearTimeout(disposeTimer);
                    disposeTimer = null;
                }
                const host = window.__kmHost;
                plot3dEl = document.getElementById('map-plot-3d');
                const plot2dEl = document.getElementById('map-plot');
                if (!plot3dEl || !plot2dEl || !host) return;

                isActive = true;
                if (typeof host.hideNodeHoverCard === 'function') {
                    host.hideNodeHoverCard();
                }
                const arcs = document.getElementById('km-hover-arcs');
                if (arcs) arcs.innerHTML = '';
                setModeButtons('25d');
                currentSearchResults = host.getSearchResults ? host.getSearchResults() : null;
                activeSurfaceGrid = prepareSurfaceGrid(host.getCurrentDensityGrid());

                const theme = host.getCurrentTheme();
                const foldersSet = host.getVisibleFoldersSet();
                const timePathSet = host.getActiveTimePathSet();

                const range2d = host.get2DRange ? host.get2DRange() : null;
                const bSpan = (GRID_BOUNDS[1] - GRID_BOUNDS[0]) || 1;
                let targetCenter = { x: 0, y: 0, z: 0 };
                let targetDist = DEFAULT_DIST;
                if (range2d && range2d.xr && range2d.yr) {
                    const cx = (range2d.xr[0] + range2d.xr[1]) * 0.5;
                    const cy = (range2d.yr[0] + range2d.yr[1]) * 0.5;
                    const ratio = clamp((range2d.xr[1] - range2d.xr[0]) / bSpan, 0.25, 1.2);
                    targetCenter = dataToSceneCenter(cx, cy);
                    if (ratio < 0.88) {
                        targetDist = clamp(DEFAULT_DIST * Math.max(0.62, ratio), MIN_DIST, DEFAULT_DIST);
                    }
                }

                camState.azimuth = 0;
                camState.elevation = FLAT_EL;
                camState.distance = Math.max(DEFAULT_DIST * 1.12, targetDist * 1.12);
                camState.zRatio = FLAT_Z_RATIO;
                camState.center = { x: targetCenter.x, y: targetCenter.y, z: 0 };

                const traces = build3DTraces(theme, foldersSet, timePathSet);
                const layout = build3DLayout(theme, camState);

                Plotly.newPlot(plot3dEl, traces, layout, {
                    displayModeBar: false,
                    responsive: true
                }).then(function() {
                    if (!isActive) return;
                    bind3DListeners();

                    window.__kmProjectPeakAnchors = project3DPeakAnchors;
                    window.__kmFocusPeak = focusPeak;

                    requestAnimationFrame(function() {
                        if (!isActive) return;
                        plot3dEl.classList.add('is-active');
                        plot2dEl.classList.add('is-dimmed');
                        applyCameraImmediate();
                        animateCameraTo({
                            azimuth: DEFAULT_AZ,
                            elevation: DEFAULT_EL,
                            distance: targetDist,
                            zRatio: DEFAULT_Z_RATIO,
                            center: targetCenter
                        }, 720, easeOutCubic);
                    });
                });
            }

            function exit25D() {
                if (!isActive) return;
                clear3DHover();
                const host = window.__kmHost;
                const plot2dEl = document.getElementById('map-plot');
                setModeButtons('2d');
                const targetCenterData = sceneCenterToData(camState.center.x, camState.center.y);
                const bSpan = (GRID_BOUNDS[1] - GRID_BOUNDS[0]) || 1;
                const zoomScale = clamp(camState.distance / DEFAULT_DIST, 0.35, 1.0);
                const halfSpan = zoomScale >= 0.88 ? bSpan * 0.5 : (bSpan * zoomScale) * 0.5;
                const mid = (GRID_BOUNDS[0] + GRID_BOUNDS[1]) * 0.5;
                const syncCx = zoomScale >= 0.88 ? mid : targetCenterData.x;
                const syncCy = zoomScale >= 0.88 ? mid : targetCenterData.y;

                animateCameraTo({
                    azimuth: 0,
                    elevation: FLAT_EL,
                    distance: Math.max(camState.distance, DEFAULT_DIST * 1.05),
                    zRatio: FLAT_Z_RATIO,
                    center: { x: camState.center.x, y: camState.center.y, z: 0 }
                }, 620, easeInOutCubic, function() {
                    isActive = false;
                    window.__kmProjectPeakAnchors = null;
                    window.__kmFocusPeak = null;
                    if (host && typeof host.sync2DRange === 'function') {
                        host.sync2DRange([syncCx - halfSpan, syncCx + halfSpan], [syncCy - halfSpan, syncCy + halfSpan]);
                    }
                    if (plot2dEl) plot2dEl.classList.remove('is-dimmed');
                    if (plot3dEl) plot3dEl.classList.remove('is-active');
                    if (host && typeof host.updatePeakPositionsNow === 'function') {
                        host.updatePeakPositionsNow();
                    }
                    if (host && typeof host.schedulePeakUpdate === 'function') {
                        host.schedulePeakUpdate();
                    }
                    disposeTimer = setTimeout(function() {
                        disposeTimer = null;
                        if (!isActive) dispose3D();
                    }, 240);
                });
            }

            window.__km3d = {
                isActive: function() { return isActive; },
                isTransitioning: function() { return isTransitioning; },
                getCameraState: function() {
                    return {
                        azimuthDeg: Math.round(camState.azimuth * 180 / Math.PI),
                        elevationDeg: Math.round(camState.elevation * 180 / Math.PI),
                        distance: Number(camState.distance.toFixed(3)),
                        zRatio: Number(camState.zRatio.toFixed(3)),
                        center: { x: Number(camState.center.x.toFixed(3)), y: Number(camState.center.y.toFixed(3)) }
                    };
                },
                getHoveredNote: function() {
                    return hoveredHit ? { path: hoveredHit.pt.path, title: hoveredHit.pt.title, sx: Math.round(hoveredHit.sx), sy: Math.round(hoveredHit.sy) } : null;
                },
                getPickableSample: function() {
                    if (!isActive || !plot3dEl) return null;
                    const rect = plot3dEl.getBoundingClientRect();
                    const items = ensureProjectedNotesCache();
                    let best = null;
                    let bestLinks = -1;
                    for (let i = 0; i < items.length; i++) {
                        const it = items[i];
                        if (it.sx < 140 || it.sx > rect.width - 140 || it.sy < 150 || it.sy > rect.height - 130) continue;
                        const outSet = ADJACENCY_OUT.get(it.normPath) || new Set();
                        const inSet = ADJACENCY_IN.get(it.normPath) || new Set();
                        const all = new Set();
                        outSet.forEach(function(p) { all.add(p); });
                        inSet.forEach(function(p) { all.add(p); });
                        if (all.size > 0 && (!best || (all.size >= 3 && all.size < 18 && (bestLinks < 3 || bestLinks >= 18)) || (bestLinks === 0 && all.size > 0))) {
                            best = { path: it.pt.path, title: it.pt.title, sx: Math.round(it.sx), sy: Math.round(it.sy), linkCount: all.size };
                            bestLinks = all.size;
                            if (all.size >= 3 && all.size < 18) break;
                        }
                    }
                    if (!best && items.length > 0) {
                        const it = items[0];
                        best = { path: it.pt.path, title: it.pt.title, sx: Math.round(it.sx), sy: Math.round(it.sy), linkCount: 0 };
                    }
                    return best;
                },
                enter: enter25D,
                exit: exit25D,
                resetCamera: resetCamera,
                focusPeak: focusPeak,
                focusNote: focusNote,
                onThemeChange: function() {
                    invalidateNoteProjCache();
                    react3DPreservingCamera();
                },
                onFolderFilterChange: function() {
                    invalidateNoteProjCache();
                    react3DPreservingCamera();
                },
                onTimeUpdate: function(grid) {
                    invalidateNoteProjCache();
                    activeSurfaceGrid = prepareSurfaceGrid(grid);
                    react3DPreservingCamera();
                },
                onWikilinksToggle: function() {
                    react3DPreservingCamera();
                },
                onFocusChange: function() {
                    react3DPreservingCamera();
                },
                onSearchResults: function(results) {
                    currentSearchResults = results || null;
                    react3DPreservingCamera();
                },
                onSearchSelectionChange: function() {
                    react3DPreservingCamera();
                },
                projectDataPoint: projectDataPoint,
                renderHoverArcsForNote: renderHoverArcsForNote,
                clearHoverArcs: clearHoverArcs
            };

            window.addEventListener('load', function() {
                setModeButtons('2d');
                const btn2d = document.getElementById('mode-2d-btn');
                const btn25d = document.getElementById('mode-25d-btn');
                if (btn2d) {
                    btn2d.addEventListener('click', function() {
                        if (isActive) exit25D();
                    });
                }
                if (btn25d) {
                    btn25d.addEventListener('click', function() {
                        if (!isActive) enter25D();
                    });
                }
            });
        })();
    `;
}
