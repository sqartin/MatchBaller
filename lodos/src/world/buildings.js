// buildings — every building of the city: facades, roofs, night windows, signs and colliders.
// Contract: createBuildings(game, data) → { init(): Promise, update(dt), dispose() }   (data = createWorldData())
//
// How it works
//   · buildingGeom.js writes each building into two merged meshes per ~200 m chunk: a detailed near mesh (ground-floor
//     frontage, balconies, eaves, roof plant, signs) and a far shell (walls + roof, same facade shader, ~12 triangles).
//     update() swaps them at game.quality.detailDistance and hides chunks beyond game.quality.drawDistance (= fog far).
//   · ONE material for the whole city (one draw call per visible chunk + its shadow pass). Facade tiles live in a
//     texture array (buildingAtlas.js) and repeat per bay × floor in the shader, so windows always match floor counts.
//     Wave 3 (Istanbul redesign): a tile may be a FAMILY of variants (fx.x = layer + 1000·(n − 1)); the shader picks one
//     per facade cell from a hash of (cell, building seed) — every flat gets its own frames, curtains, AC unit, pots.
//     Tile alpha = material class: 0.9–1 glass (reflective by day), 0.6 fabric / interior (curtains, tulle, blinds,
//     goods: per-window colour by day, glowing through at night), 0.3 shutter, 0 wall (takes the building tint and the
//     photographic surface). Residential tiles (fx.z ≥ 2) also get rolling shutters at a per-flat level (open, a third,
//     half, closed). Night: per-window on/off with a staggered switch-on at dusk (game.sky.uniforms.night), warm / LED /
//     fluorescent / deep-orange light, brighter towards the ceiling, a few TV-flicker windows (sky.uniforms.time);
//     signs and neon use the same channel. HDR emissive (> 1.3) so the bloom picks it up. Rain-streak weathering
//     (hashed per facade column) darkens the walls below sills and copings.
//   · Shading extras in the same shader: ambient-occlusion-like darkening at the foot of every wall (world y < ~3 m) and
//     wet, darker, glossier walls from game.sky.uniforms.wetness. (Fog, aerial perspective and cloud shadows come from
//     the shared chunks patched by world/skyAtmo.js.)
//   · Photographic walls: when game.assets is available the Poly Haven sets plaster, plaster_old, brick, roof_tiles,
//     metal_corrugated, concrete_wall and concrete are packed into two more arrays (albedo+roughness, normal) and mapped
//     at real scale under the window tiles, tinted per building. Without assets the procedural tiles carry the look.
//   · Colliders follow the drawn silhouette: the far shell of every building is cut into height bands (towers with
//     setbacks get one box per tier, pitched roofs a box up to mid-roof), registered with world.streaming.colliders
//     (built only near the player). Without world.streaming: physics.addStaticBox directly, as before.
// Streaming (wave 3, world/streaming.js): far shells (and the colliders) are generated for the whole city at init; the
//   near + mid meshes of a chunk are generated only when the camera / player comes within the mid LOD distance
//   (+ margin), one building per time slice, and disposed again beyond it (+120 m). chunk.near / chunk.mid are null
//   while a chunk is streamed out (the far shell is drawn instead); chunk.ver increments on every change.
// Generation context (wave 3): buildingContexts(layout.buildings, data) derives per building — from layout data only —
//   the district key (data.districtAt), party-wall faces (a neighbour abuts → blank firewall), the face onto the sea
//   (data.isWater → yalı) and neighbour-aware palette / facade-layout indices (no two neighbours of a style group share
//   a colour or layout). Passed to genBuilding(W, b, detail, ctx) for the far, near and mid writers alike.
// Variety pass (wave 3, buildingVariety.js): buildingContexts also plans per building a variety record ctx.v (massing
//   L / split infill / courtyard / chamfered or rounded corner / construction site, roof, parapet, ground floor, window
//   rhythm, balconies, cladding, setbacks, weathering age) and ctx.eb (effective building with extra floors → mixed
//   heights), neighbour-aware; budgetVariety() then keeps every 200 m chunk within +20 % of its plain triangle count
//   (near / mid exact via a counting writer; far exact with a +40 triangle allowance for chunks of a few buildings) by
//   falling back to plainer plans. Colliders: partColliders() (composite wings / site boxes, else colliderBoxes).
//   Weathering: age rides in fx.y (seed + age·0.45); the shader scales rain streaks and adds a dirt film with it.
//   Night: facades receive street / shop light through fx/cityLights.js (it patches lights_fragment_end, so this
//   onBeforeCompile material gets it as is); shop / café / lobby fronts add a static spill-light group to
//   sky.cityLights (attached lazily from update(), stats.spillLights).
// Beyond the contract: stats { buildings, chunks, colliders, triangles, midTriangles, midMs (mid LOD generation), farTriangles, initMs, ctxMs, photo, layers, varietyPlain
//   (plans simplified by the budget), variety { mass → count }, spillLights }, plan(b) → { v, eb, zone, adj } (tools),
//   chunks (array, read-only: { near, mid, far, minX, maxX, minZ, maxZ, state }), material, farMaterial,
//   setNight(v | null) (override the night uniform for tools; null = follow the sky), legacyLod() (re-run the built-in
//   near / far selection now).
// LOD (wave 3, core/lod.js): every chunk also has a MID mesh (genBuilding 'mid': no balconies, signs, neon, roof plant /
//   solar heaters / roof signs, parapets) drawn with farMaterial = the same shader minus the wall normal map and the
//   grime fetch (define B_MID); far shells use farMaterial too. While game.lod.manages('buildings') the lod system
//   picks near / mid / far / HLOD per chunk (and merges far shells into HLOD cell proxies); otherwise update() keeps
//   the legacy two-level swap at detailDistance / drawDistance.
// Moody pass (İstanbul, "hafif karamsar"): weathered photographic facade sets (buildingAtlas SLOTS facade_plaster /
//   facade_old / facade_brick / facade_stone / facade_wood, with the older generic slots as fallback), muted palettes
//   (buildingGeom mute()), and in FRAG_MAP a grade on every facade tile (≈ 50 % saturation, slightly cool and darker,
//   clay roofs keep more colour), broad 3–6 m discolouration patches, a damp splash zone at the foot of the walls and
//   dirty drips under every window (the tile 0.22 floor above is sampled: glass there → streak; near meshes only).
//   Same chunk for near / mid / far / HLOD, so the LOD levels and the skyline stay consistent.
// Mobile (wave 3): low-end presets (isLowEnd) use 256² surface arrays (the 256 file variants), 128² facade tiles and no
//   wall normal map; quality.lambert (potato) shades the city with MeshLambertMaterial (no PBR / env-map reflections,
//   glass stays a dark tile that lights up at night) and skips the grime fetch.
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';
import { createFacadeTexture, createSurfaceArrays, SLOTS, SLOT_FALLBACK, LAYER_COUNT } from './buildingAtlas.js';
import { MeshWriter, genBuilding, colliderHeight } from './buildingGeom.js';
import { planVariety } from './buildingVariety.js';
import { jsonExact } from './worldBake.js';

const CHUNK = 200;

const VERT_PARS = `
attribute vec4 aFx;
attribute vec2 aSuv;
varying vec4 vFx;
varying vec2 vTuv;
varying vec2 vSuv;
varying float vBy;
`;
const FRAG_PARS = `
uniform mediump sampler2DArray uTiles;
uniform float uNight;
uniform float uWet;
uniform float uTime;
varying float vBy;
varying vec4 vFx;
varying vec2 vTuv;
varying vec2 vSuv;
#ifdef B_PHOTO
uniform mediump sampler2DArray uSurfA;
uniform mediump sampler2DArray uSurfN;
#endif
float bHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;
const FRAG_MAP = `
// tile family: layer + 1000·(n − 1) → one of n variants per facade cell (bay × floor), hashed with the building seed
float bFamN = floor(vFx.x * 0.001 + 0.0005);
float bBase = floor(vFx.x - bFamN * 1000.0 + 0.5);
vec2 bCell = floor(vTuv) + floor(vFx.y + 0.5) * vec2(7.0, 13.0);
float bH0 = bHash(bCell), bH1 = bHash(bCell + 17.3), bH2 = bHash(bCell + 31.7), bH3 = bHash(bCell + 5.1);
vec4 bTile = texture(uTiles, vec3(vTuv, bBase + min(floor(bH0 * (bFamN + 1.0)), bFamN)));
float bMode = vFx.z;
float bResi = step(1.5, bMode);
float bA = bMode >= 0.0 ? bTile.a : 0.0;
// alpha classes: 0.9–1 glass · 0.6 fabric / interior (curtains, tulle, blinds, goods) · 0.3 shutter · 0 wall
float bGlass = smoothstep(0.74, 0.86, bA);
float bFab = smoothstep(0.44, 0.56, bA) * (1.0 - bGlass);
float bShut = smoothstep(0.17, 0.27, bA) * (1.0 - smoothstep(0.44, 0.56, bA));
float bFv = fract(vTuv.y);
// residential windows: rolling shutters at a per-flat level (open, a third, half, closed)
float bSL = bResi * (bH2 < 0.07 ? 1.0 : bH2 < 0.19 ? 0.55 : bH2 < 0.36 ? 0.28 : 0.0);
float bCov = min(1.0, bGlass + bFab) * step(0.01, bSL) * step(0.765 - bSL * 0.5, bFv);
vec3 bAlb = bTile.rgb;
bAlb = mix(bAlb, bAlb * (0.78 + 0.44 * bH3), bGlass);                                  // glass panes reflect unevenly
bAlb = mix(bAlb, bAlb * mix(vec3(1.0), 0.7 + 0.3 * cos(6.2832 * (bH1 + vec3(0.0, 0.33, 0.67))), 0.22 * bResi) * mix(1.0, 0.62 + 0.2 * bH3, bResi), bFab);   // curtain colours (homes): faded, seen through dim glass
bAlb = mix(bAlb, bAlb * (0.85 + 0.3 * bH1), bFab * (1.0 - bResi));                    // office blinds: brightness only
vec3 bShC = bH3 < 0.5 ? vec3(0.62, 0.57, 0.48) : bH3 < 0.8 ? vec3(0.72, 0.72, 0.7) : vec3(0.36, 0.27, 0.2);
bAlb = mix(bAlb, bShC * (0.82 + 0.18 * step(0.42, fract(bFv * 80.0))), bCov);
bGlass *= 1.0 - bCov; bFab *= 1.0 - bCov; bShut = max(bShut, bCov);
float bWall = 1.0 - max(max(bGlass, bFab), bShut);
float bTm = smoothstep(0.08, 0.22, min(bTile.r, min(bTile.g, bTile.b))) * bWall;
vec3 bTint = vColor.rgb;
float bPhoto = 0.0;
float bRough = 0.85;
#ifdef B_PHOTO
  float bSlot = floor(max(vFx.w, 0.0) + 0.5);
  vec4 bPh = texture(uSurfA, vec3(vSuv, bSlot));
  if (vFx.w >= 0.0) {
    // large-scale weathering from the old-plaster set breaks up the tiling and flat colour
#if defined(B_CHEAP) || defined(B_MID)
    float bGrime = 0.62;
#else
    float bGrime = dot(texture(uSurfA, vec3(vSuv * 0.173 + 0.31, 1.0)).rgb, vec3(0.34));
#endif
    bPhoto = bTm; bTint *= mix(vec3(1.0), bPh.rgb * (0.62 + 0.42 * bGrime), bWall); bRough = bPh.a;
  }
#endif
// glass of offices / towers / hotels takes the building's glass tint too (homes keep neutral panes)
float bGt = bGlass * (1.0 - bResi) * smoothstep(0.08, 0.22, min(bTile.r, min(bTile.g, bTile.b)));
diffuseColor.rgb = bAlb * mix(vec3(1.0), bTint, bTm) * mix(vec3(1.0), vColor.rgb, bGt);
// weathering: rain streaks running down from sills and copings (per facade column, repeating every ~9 m), stronger and
// with a grey-brown dirt film on old buildings (age 0..1 rides in the fraction of the seed: fx.y = seed + age·0.45)
float bAge = fract(vFx.y) * 2.2222;
if (bMode >= 0.0) {
  float gx = vTuv.x * 6.0, gs = bHash(vec2(floor(gx), floor(vFx.y + 0.5) + 0.37));
  float gv = fract(vBy * 0.11 + gs * 3.7), ge = fract(gx);
  float st = smoothstep(0.55, 1.0, gs) * smoothstep(0.0, 0.85, gv) * (1.0 - smoothstep(0.85, 1.0, gv)) * smoothstep(0.0, 0.3, ge) * smoothstep(1.0, 0.7, ge);
  diffuseColor.rgb *= 1.0 - (0.1 + 0.34 * bAge) * st * bWall;
  float bDirt = bAge * bWall * (0.5 + 0.5 * smoothstep(9.0, 0.0, vBy)) * (0.75 + 0.5 * bHash(floor(vTuv * vec2(0.5, 0.34)) + 3.1));
  float bLum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, bLum * vec3(0.93, 0.88, 0.8), 0.24 * bDirt) * (1.0 - 0.13 * bDirt + 0.05 * (1.0 - bAge) * bWall);
}
// moody pass (İstanbul on a grey day): muted, slightly cool paint; broad discolouration patches, damp splash zone at
// the foot of the walls, dirty drips running down from every window sill (tile above sampled: glass → streak below)
if (bMode >= 0.0) {
  float bLm = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float bRoofS = step(abs(vFx.w - 3.0), 0.25);                                        // clay roof tiles keep more colour
  diffuseColor.rgb = mix(vec3(bLm), diffuseColor.rgb, mix(mix(0.7, 0.85, max(bGlass, bFab)), 0.9, bRoofS)) * vec3(0.94, 0.95, 0.97);
  vec2 bP = vSuv * vec2(0.42, 0.6) + fract(vFx.y * 0.618) * 37.0;
  vec2 bI = floor(bP), bF = fract(bP); bF = bF * bF * (3.0 - 2.0 * bF);
  float bN = mix(mix(bHash(bI), bHash(bI + vec2(1.0, 0.0)), bF.x), mix(bHash(bI + vec2(0.0, 1.0)), bHash(bI + vec2(1.0, 1.0)), bF.x), bF.y);
  diffuseColor.rgb *= 1.0 - bWall * (0.1 + 0.16 * bAge) * (bN - 0.4);
  float bSplash = bWall * (1.0 - smoothstep(0.0, 0.7 + 1.1 * bN, vBy));
  diffuseColor.rgb *= 1.0 - (0.22 + 0.12 * bAge) * bSplash;
#ifndef B_MID
  float bAbove = texture(uTiles, vec3(vTuv + vec2(0.0, 0.22), bBase + min(floor(bH0 * (bFamN + 1.0)), bFamN))).a;
  float bCol = bHash(vec2(floor(vTuv.x * 26.0), floor(vTuv.y) + floor(vFx.y + 0.5)));
  float bDrip = smoothstep(0.42, 0.6, bAbove) * bWall * smoothstep(0.25, 0.9, bCol) * (0.55 + 0.45 * bAge);
  diffuseColor.rgb *= 1.0 - 0.3 * bDrip;
#endif
#ifdef B_CHEAP
  diffuseColor.rgb *= 1.08;                     // Lambert (potato) shades darker than PBR + env map: keep the grade, not the gloom
#endif
}
// baked-looking ambient occlusion where the walls meet the pavement, and rain-darkened (wet) plaster
float bAo = mix(0.58, 1.0, smoothstep(0.0, 2.8, vBy) * 0.75 + smoothstep(0.0, 0.45, vBy) * 0.25);
float bWet = uWet * (1.0 - bGlass) * (0.75 + 0.25 * smoothstep(6.0, 0.0, vBy));
diffuseColor.rgb *= bAo * (1.0 - 0.30 * bWet);
vec3 bEmis;
if (bMode >= 0.0) {
  float bLitF = bMode - 2.0 * bResi;
  float h1 = bHash(bCell + 71.1), h2 = bHash(bCell + 43.9), ht = bHash(bCell + 3.3);
  float hr = bHash(vec2(bCell.y, floor(bCell.x / 40.0) + 3.0));
  float on = step(h1, mix(bLitF * (0.35 + 1.3 * hr), 1.0, smoothstep(0.75, 0.9, bLitF))) * smoothstep(h2 * 0.5, h2 * 0.5 + 0.3, uNight);
  // warm incandescent, neutral LED, cool fluorescent, deep orange; a few residential windows flicker with a TV
  vec3 lc = ht < 0.5 ? vec3(1.0, 0.66, 0.36) : ht < 0.78 ? vec3(1.0, 0.86, 0.66) : ht < 0.92 ? vec3(0.74, 0.88, 1.0) : vec3(1.0, 0.52, 0.26);
  float tv = bResi * step(0.93, bHash(bCell + 9.9));
  lc = mix(lc, vec3(0.42, 0.58, 1.0) * (0.6 + 0.4 * sin(uTime * 11.0 + ht * 40.0) * sin(uTime * 3.7 + h1 * 23.0)), tv);
  float br = (0.5 + 0.8 * fract(h1 * 13.7)) * on;
  // interiors: brighter towards the ceiling, a row of ceiling fittings in offices
  float ceil = (0.55 + 0.45 * smoothstep(0.15, 0.85, bFv)) * (1.0 + 0.35 * (1.0 - bResi) * step(0.82, bFv) * step(0.5, fract(vTuv.x * 3.0)));
  bEmis = lc * br * (bGlass * (bTile.rgb * 0.7 + 0.22) * 2.8 * ceil + bFab * bAlb * 2.3 + bShut * bResi * 0.05 * step(0.6, fract(bFv * 80.0)));
  diffuseColor.rgb *= 1.0 - 0.5 * (bGlass + bFab) * on;
} else {
  bEmis = diffuseColor.rgb * bTile.a * ((-bMode - 1.0) * 0.9 + smoothstep(0.05, 0.45, uNight) * 1.7);
}
#ifdef B_CHEAP
// no environment map on the Lambert path: a flat sky tint stands in for the daytime reflection of the glass
bEmis += bGlass * (1.0 - uNight) * vec3(0.16, 0.24, 0.34) * (0.7 + 0.3 * smoothstep(0.0, 30.0, vBy));
#endif
`;
const FRAG_NORMAL = `
#ifdef B_PHOTO
#if defined(B_NORMAL) && !defined(B_MID)
{
  vec3 mapN = texture(uSurfN, vec3(vSuv, bSlot)).xyz * 2.0 - 1.0;
  mapN.xy *= bPhoto * 1.2;
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vSuv), st1 = dFdy(vSuv);
  vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
  vec3 bT = q1p * st0.x + q0p * st1.x, bB = q1p * st0.y + q0p * st1.y;
  float det = max(dot(bT, bT), dot(bB, bB));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  normal = normalize(bT * (mapN.x * sc) + bB * (mapN.y * sc) + normal * mapN.z);
}
#endif
#endif
`;

/**
 * Collider boxes that follow a building's far shell (vertices [v0, v1) of writer W, world space): the shell is cut at its
 * distinct heights; each band gets the footprint of everything at / above its top (towers: one box per setback tier;
 * a pitched roof / dome top band becomes two slabs narrowing towards the ridge). ≤ 4 boxes.
 * → [{ box: [hx, hy, hz], x, y, z, yaw }]
 */
export function colliderBoxes(W, v0, v1, b) {
  const yaw = b.yaw || 0, c = Math.cos(yaw), s = Math.sin(yaw), P = W.pos, n = v1 - v0;
  const single = () => { const h = colliderHeight(b); return [{ box: [b.w / 2, h / 2, b.d / 2], x: b.x, y: h / 2, z: b.z, yaw }]; };
  if (n < 8) return single();
  const ys = new Float32Array(n), lx = new Float32Array(n), lz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = (v0 + i) * 3, dx = P[k] - b.x, dz = P[k + 2] - b.z;
    ys[i] = Math.round(P[k + 1] * 4) / 4; lx[i] = dx * c - dz * s; lz[i] = dx * s + dz * c;
  }
  const levels = Array.from(new Set(ys)).sort((a, q) => a - q);
  if (levels.length < 2 || levels[levels.length - 1] - levels[0] < 1) return single();
  // footprint of all vertices at / above each level (sweep from the top)
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => ys[j] - ys[i]);
  const fp = new Map();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, k = 0;
  for (let li = levels.length - 1; li >= 0; li--) {
    const L = levels[li];
    while (k < n && ys[order[k]] >= L) { const i = order[k++]; if (lx[i] < x0) x0 = lx[i]; if (lx[i] > x1) x1 = lx[i]; if (lz[i] < z0) z0 = lz[i]; if (lz[i] > z1) z1 = lz[i]; }
    fp.set(L, [x0, x1, z0, z1]);
  }
  let bands = [];
  for (let li = 0; li + 1 < levels.length; li++) {
    const ya = levels[li], yb = levels[li + 1], top = fp.get(yb), bot = fp.get(ya);
    // a short top band is a pitched roof / dome: full footprint up to half its height (neither phantom eaves nor holes)
    const ar = (f) => Math.max(0, f[1] - f[0]) * Math.max(0, f[3] - f[2]);
    if (li + 2 === levels.length && (yb - ya < 3.5 || ar(top) < ar(bot) * 0.35) && ar(bot) > 4) {
      // pitched roof / dome: two slabs whose footprints follow the slope (eaves → ridge)
      const lerp = (k) => [0, 1, 2, 3].map((j) => bot[j] + (top[j] - bot[j]) * k), t = yb - ya;
      bands.push({ ya, yb: ya + t * 0.5, f: lerp(0.25), roof: true }, { ya: ya + t * 0.5, yb: ya + t * 0.85, f: lerp(0.7), roof: true });
      continue;
    }
    const f = yb - ya < 1.2 ? [(top[0] + bot[0]) / 2, (top[1] + bot[1]) / 2, (top[2] + bot[2]) / 2, (top[3] + bot[3]) / 2] : top.slice();
    bands.push({ ya, yb, f });
  }
  // merge bands with nearly the same footprint (keep the larger), then the thinnest until ≤ 4
  const area = (f) => Math.max(0, f[1] - f[0]) * Math.max(0, f[3] - f[2]);
  const join = (a, q) => ({ ya: a.ya, yb: q.yb, f: [Math.min(a.f[0], q.f[0]), Math.max(a.f[1], q.f[1]), Math.min(a.f[2], q.f[2]), Math.max(a.f[3], q.f[3])] });
  for (let i = 0; i + 1 < bands.length;) {
    const a = bands[i], q = bands[i + 1], A = area(a.f), Bq = area(q.f), J = area(join(a, q).f);
    if (J <= Math.min(A, Bq) * 1.1 + 0.5) bands.splice(i, 2, join(a, q)); else i++;   // only near-identical footprints
  }
  while (bands.length > 4) {
    let bi = 0, bh = Infinity;
    for (let i = 0; i + 1 < bands.length; i++) { const h = bands[i + 1].yb - bands[i].ya; if (h < bh) { bh = h; bi = i; } }
    bands.splice(bi, 2, join(bands[bi], bands[bi + 1]));
  }
  const out = [];
  for (const bd of bands) {
    const f = bd.f, hx = Math.max(0.3, (f[1] - f[0]) / 2), hz = Math.max(0.3, (f[3] - f[2]) / 2), hy = (bd.yb - bd.ya) / 2;
    if (!(hy > 0.05)) continue;
    const cx = (f[0] + f[1]) / 2, cz = (f[2] + f[3]) / 2;
    out.push({ box: [hx, hy, hz], x: b.x + cx * c + cz * s, y: bd.ya + hy, z: b.z - cx * s + cz * c, yaw });
  }
  return out.length ? out : single();
}

/** Colliders of one building: its far shell (colliderBoxes) or the parts a variant generator returned. */
export function partColliders(W, v0, v1, b, parts) {
  if (!parts || !parts.length) return colliderBoxes(W, v0, v1, b);
  const out = [], yaw = b.yaw || 0, c = Math.cos(yaw), s = Math.sin(yaw);
  for (const p of parts) {
    if (p.b) { for (const d of colliderBoxes(W, p.v0, p.v1, p.b)) out.push(d); continue; }
    const [x0, x1, y0, y1, z0, z1] = p.lbox, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    out.push({ box: [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2], x: b.x + cx * c + cz * s, y: (y0 + y1) / 2, z: b.z - cx * s + cz * c, yaw });
  }
  return out.length ? out : colliderBoxes(W, v0, v1, b);
}

const FACE_N = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const GROUP = { apartment: 'a', oldtown: 'o', shop: 'o', villa: 'v' };
/**
 * Per-building generation context from the layout data alone (buildingGeom.js genBuilding ctx): district key, faces that
 * touch a neighbour (party walls), the face looking onto the sea, and palette / facade-layout indices picked greedily so
 * that no two neighbours of one style group share a colour or a layout. Deterministic (layout order + seeds).
 * → Map(building → { zone, adj, water, pal, lay })
 */
export function buildingContexts(list, data, variety = true, chunkOf = null, budget = null) {
  const G = 48, grid = new Map(), out = new Map(), EMPTY = [];
  const cell = (x, z) => Math.floor(x / G) * 65536 + Math.floor(z / G);
  const ok = list.filter((b) => b && b.w > 0 && b.d > 0 && b.height > 0);
  for (const b of ok) {
    const r = Math.hypot(b.w, b.d) / 2 + 1;
    for (let i = Math.floor((b.x - r) / G); i <= Math.floor((b.x + r) / G); i++) for (let j = Math.floor((b.z - r) / G); j <= Math.floor((b.z + r) / G); j++) {
      const k = i * 65536 + j; let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(b);
    }
  }
  const inside = (o, x, z, m) => { const c = Math.cos(o.yaw || 0), s = Math.sin(o.yaw || 0), dx = x - o.x, dz = z - o.z; return Math.abs(dx * c - dz * s) < o.w / 2 + m && Math.abs(dx * s + dz * c) < o.d / 2 + m; };
  const isWater = data && typeof data.isWater === 'function' ? data.isWater : null;
  const zoneAt = data && typeof data.districtAt === 'function' ? data.districtAt : null;
  for (const b of ok) {
    const c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0);
    const W = (lx, lz, o) => [b.x + lx * c + lz * s, b.z - lx * s + lz * c, o];
    let adj = 0, water = -1;
    for (let f = 0; f < 4; f++) {
      const [nx, nz] = FACE_N[f], hl = f & 1 ? b.d / 2 : b.w / 2, off = (f & 1 ? b.w / 2 : b.d / 2);
      let hits = 0;
      for (const k of [-0.6, 0, 0.6]) {
        const [x, z] = W(nx * (off + 0.7) + nz * k * hl, nz * (off + 0.7) + nx * k * hl);
        for (const o of grid.get(cell(x, z)) || EMPTY) if (o !== b && inside(o, x, z, 0.2)) { hits++; break; }
      }
      if (hits >= 2) adj |= 1 << f;
      if (water < 0 && isWater) { try { const [x, z] = W(nx * (off + 18), nz * (off + 18)); const [x2, z2] = W(nx * (off + 34), nz * (off + 34)); if (isWater(x, z) && isWater(x2, z2)) water = f; } catch (e) { /* no water info */ } }
    }
    let zone = null;
    try { const d = zoneAt ? zoneAt(b.x, b.z) : null; zone = d && d.key ? d.key : null; } catch (e) { zone = null; }
    out.set(b, { zone, adj, water, pal: -1, lay: -1, v: null, eb: null });
  }
  // greedy colouring: palette (12 / 16 entries) and facade layout (4) differ from every assigned neighbour within 36 m
  for (const b of ok) {
    const g = GROUP[b.style] || b.style, me = out.get(b), usedP = new Set(), usedL = new Set();
    for (let i = Math.floor((b.x - 36) / G); i <= Math.floor((b.x + 36) / G); i++) for (let j = Math.floor((b.z - 36) / G); j <= Math.floor((b.z + 36) / G); j++) {
      for (const o of grid.get(i * 65536 + j) || EMPTY) {
        if (o === b || (GROUP[o.style] || o.style) !== g || Math.hypot(o.x - b.x, o.z - b.z) > 36 + o.w / 2) continue;
        const oc = out.get(o); if (oc.pal >= 0) usedP.add(oc.pal); if (oc.lay >= 0) usedL.add(oc.lay);
      }
    }
    const N = g === 'a' ? 16 : 12, s0 = (b.seed >>> 0) % N, l0 = ((b.seed >>> 5) >>> 0) % 4;
    me.pal = s0; for (let k = 0; k < N; k++) { const p = (s0 + k * 5) % N; if (!usedP.has(p)) { me.pal = p; break; } }
    me.lay = l0; for (let k = 0; k < 4; k++) { const p = (l0 + k) % 4; if (!usedL.has(p)) { me.lay = p; break; } }
  }
  // variety plan (buildingVariety.js): massing, roof, ground floor, rhythm, cladding, extra floors — touching neighbours differ
  if (variety) for (const b of ok) {
    const me = out.get(b), near = [];
    for (let i = Math.floor((b.x - 30) / G); i <= Math.floor((b.x + 30) / G); i++) for (let j = Math.floor((b.z - 30) / G); j <= Math.floor((b.z + 30) / G); j++) {
      for (const o of grid.get(i * 65536 + j) || EMPTY) {
        if (o === b) continue;
        const oc = out.get(o); if (!oc || !oc.v || near.some((n) => n.b === o)) continue;
        const d = Math.hypot(o.x - b.x, o.z - b.z);
        if (d > 30 + Math.max(o.w, o.d) / 2) continue;
        near.push({ b: o, ctx: oc, touch: d < (Math.max(b.w, b.d) + Math.max(o.w, o.d)) / 2 + 1.5 });
      }
    }
    try { const p = planVariety(b, me, near); if (p) { me.v = p.v; me.eb = p.eb; } } catch (e) { me.v = null; me.eb = null; }
  }
  if (variety && chunkOf) { const r = budgetVariety(ok, out, chunkOf); if (budget) budget.plain = r; }
  // far shells: party walls fully covered by a neighbour at least as tall are not drawn (hide bits, see buildingGeom ring())
  const solidH = (o) => {
    const oc = out.get(o); if (!oc || o.style === 'tower' || o.roof === 'dome' || (oc.v && oc.v.mass !== 'rect')) return 0;
    const e = oc.eb || o; return o.style === 'apartment' && (o.district === 'sanayi' || o.floors <= 2) ? Math.min(e.height, e.floors * 2.9) : e.height;
  };
  for (const b of ok) {
    const me = out.get(b); me.hide = 0;
    if (!me.adj || (me.v && me.v.mass !== 'rect')) continue;
    const c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0), H = (me.eb || b).height;
    for (let f = 0; f < 4; f++) {
      if (!((me.adj >> f) & 1)) continue;
      const [nx, nz] = FACE_N[f], hl = f & 1 ? b.d / 2 : b.w / 2, off = (f & 1 ? b.w / 2 : b.d / 2);
      let ok2 = true;
      for (const k of [-0.97, -0.5, 0, 0.5, 0.97]) {
        const lx = nx * (off + 0.5) + nz * k * hl, lz = nz * (off + 0.5) + nx * k * hl, x = b.x + lx * c + lz * s, z = b.z - lx * s + lz * c;
        let hit = null;
        for (const o of grid.get(cell(x, z)) || EMPTY) if (o !== b && inside(o, x, z, 0.1)) { hit = o; break; }
        if (!hit || solidH(hit) < H - 0.2) { ok2 = false; break; }
      }
      if (ok2) me.hide |= 1 << f;
    }
  }
  return out;
}

/** The contexts of every layout building as createBuildings uses them (variety + per-chunk budget). */
export function cityContexts(data, bud) {
  const list = data.layout.buildings, b0 = data.layout.bounds;
  return buildingContexts(list, data, true, (b) => Math.floor((b.x - b0.minX) / CHUNK) + 1000 * Math.floor((b.z - b0.minZ) / CHUNK), bud);
}
/** Build-time bake of buildingContexts (tools/bakeWorld.mjs): JSON text { plain, rows } with one row per list index
 *  (null for skipped buildings): the context record without the lazy `subs` cache (genBuilding re-plans it). */
export function contextsToJSON(list, ctxs, plain) {
  const rows = list.map((b) => { const c = ctxs.get(b); if (!c) return null; const o = {}; for (const k in c) if (k !== 'subs') o[k] = c[k]; return o; });
  return jsonExact({ n: list.length, plain, rows });
}
/** The baked contexts as buildingContexts() returns them (Map building → ctx), or null when the bake does not fit. */
export function contextsFromBake(list, bake, budget = null) {
  const j = bake && bake.json ? bake.json('ctx') : null;
  if (!j || j.n !== list.length || !Array.isArray(j.rows)) return null;
  const out = new Map();
  for (let i = 0; i < list.length; i++) {
    const r = j.rows[i]; if (!r) continue;
    if (r.v) r.subs = null;
    out.set(list[i], r);
  }
  if (budget) budget.plain = j.plain;
  return out;
}

// ---------------------------------------------------------------- per-chunk triangle budget for the variety plan
/** MeshWriter that only counts (budget pass): same generators, no vertex data. */
class CountWriter extends MeshWriter {
  constructor() { super(false, 4); }
  quad(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tri) { if (tri) { this.nv += 3; this.ni += 3; } else { this.nv += 4; this.ni += 6; } }
}
const NEAR_BASE = { apartment: 370, shop: 158, oldtown: 139, villa: 98, workshop: 63, warehouse: 67, tower: 190, civic: 208, office: 105, hotel: 388 };
const MID_BASE = { apartment: 89, shop: 38, oldtown: 43, villa: 63, workshop: 30, warehouse: 64, tower: 166, civic: 134, office: 43, hotel: 68 };
/** Estimated near / mid triangle factor of a variety plan against the plain building (calibrated on the whole city). */
function costFactor(b, v, out) {
  const apt = b.style === 'apartment', m = v.mass;
  if (m === 'L') { out[0] = 2.25; out[1] = 1.85; }
  else if (m === 'split') { out[0] = 1.55; out[1] = 1.4; }
  else if (m === 'court') { out[0] = 4.4; out[1] = 4.1; }
  else if (m === 'site') { out[0] = 0.8; out[1] = 2.2; }
  else if (m === 'corner') { out[0] = apt ? 0.85 : 1.1; out[1] = apt ? 0.95 : 1.3; }
  else if (apt) {
    out[0] = 1 + (v.bal === 1 || v.bal === 3 ? 0.1 : v.bal === 2 ? 0.06 : 0) + (v.roof === 'mansard' ? 0.12 : v.roof === 'ext' ? 0.07 : 0.02) + (v.clad === 'mosaic' || v.clad === 'ceramic' ? 0.06 : 0) + Math.max(0, v.setback) * 0.08 + (v.gf === 'cafe' ? 0.06 : 0);
    out[1] = 1 + (v.roof === 'mansard' ? 0.1 : 0.02) + Math.max(0, v.setback) * 0.06;
  } else if (b.style === 'shop' || b.style === 'oldtown') { out[0] = 1.12; out[1] = 1.08; }
  else { out[0] = 1.02; out[1] = 1.01; }
  return out;
}
/** Plain variant: keeps colours, weathering, extra floors, ground floor and rhythm; drops the costly massing / roofs / balconies. */
function plainVariety(b, v, cx, level) {
  if (level >= 2) { cx.eb = null; v.rhythm = 0; v.bay = 0; v.gf = ''; v.clad = ''; v.roof = ''; v.par = 0; return; }
  v.mass = 'rect'; v.bal = -1; v.setback = 0; v.roof = b.style === 'apartment' ? (b.roof === 'hip' ? 'hip' : 'flat') : '';
  if (v.clad === 'mosaic' || v.clad === 'ceramic') v.clad = 'plaster';
  if (v.gf === 'cafe') v.gf = 'shops';
}
/**
 * Keep every chunk within `limit` × its plain triangle count for the far (exact) and near / mid (estimated) LODs:
 * the most expensive plans of an over-budget chunk fall back to plainVariety() until it fits. Deterministic.
 */
export function budgetVariety(list, ctxs, chunkOf, limit = 1.2, exact = true) {
  const W = new CountWriter(), chunks = new Map(), tmp = [0, 0];
  const tris = (b, cx, det) => { W.nv = 0; W.ni = 0; genBuilding(W, b, det, cx); return W.ni / 3; };
  for (const b of list) {
    const cx = ctxs.get(b); if (!cx) continue;
    const k = chunkOf(b); let c = chunks.get(k); if (!c) chunks.set(k, (c = []));
    const base = { zone: cx.zone, adj: cx.adj, water: cx.water, pal: cx.pal, lay: cx.lay, v: null, eb: null, hide: cx.hide };
    const e = { b, cx, f0: tris(b, base, false), f1: 0, n0: 0, m0: 0, n1: 0, m1: 0, plain: 0 };
    if (exact) { e.n0 = tris(b, base, true); e.m0 = tris(b, base, 'mid'); } else { e.n0 = NEAR_BASE[b.style] || 100; e.m0 = MID_BASE[b.style] || 50; }
    e.est = () => {
      if (!cx.v) { e.f1 = e.f0; e.n1 = e.n0; e.m1 = e.m0; return; }
      cx.subs = null; e.f1 = tris(b, cx, false);
      if (exact) { e.n1 = tris(b, cx, true); e.m1 = tris(b, cx, 'mid'); } else { costFactor(b, cx.v, tmp); e.n1 = e.n0 * tmp[0]; e.m1 = e.m0 * tmp[1]; }
    };
    e.est(); c.push(e);
  }
  let down = 0;
  for (const c of chunks.values()) {
    for (let guard = 0; guard < c.length * 2 + 2; guard++) {
      let F0 = 0, F1 = 0, N0 = 0, N1 = 0, M0 = 0, M1 = 0;
      for (const e of c) { F0 += e.f0; F1 += e.f1; N0 += e.n0; N1 += e.n1; M0 += e.m0; M1 += e.m1; }
      // far shells: a small absolute allowance for chunks of a few buildings (≈ 14 triangles each)
      const m = exact ? limit : 1 + (limit - 1) * 0.5;
      const of = F1 - Math.max(F0 * limit, F0 + 40), on = N1 - N0 * m, om = M1 - M0 * m;
      if (of <= 0 && on <= 0 && om <= 0) break;
      let best = null, bs = 0;
      for (const e of c) {
        if (!e.cx.v || e.plain >= 2) continue;
        const sc = (of > 0 ? (e.f1 - e.f0) / Math.max(1, F0) : 0) + (on > 0 ? (e.n1 - e.n0) / Math.max(1, N0) : 0) + (om > 0 ? (e.m1 - e.m0) / Math.max(1, M0) : 0);
        if (sc > bs) { bs = sc; best = e; }
      }
      if (!best) break;
      best.plain++; plainVariety(best.b, best.cx.v, best.cx, best.plain); best.est(); down++;
    }
  }
  return down;
}

export function createBuildings(game, data) {
  const chunks = [];
  let ctxs = new Map();
  const bodies = [];
  let material = null, farMaterial = null, tiles = null, surf = null, group = null, built = false, disposed = false;
  let nightRef = { value: 0 }, nightOverride = null, tick = 0, spill = null, spillGroup = null, spillCl = null;
  const own = { value: 0 };
  const stats = { buildings: 0, chunks: 0, colliders: 0, triangles: 0, midTriangles: 0, midMs: 0, farTriangles: 0, initMs: 0, photo: false, layers: LAYER_COUNT, detailChunks: 0, varietyPlain: 0, spillLights: 0, variety: {} };

  function resolveNight() {
    const sky = game.sky, u = sky && !sky.isStub ? sky.uniforms : null;
    const on = !game.quality || game.quality.windowLights !== false;
    return on && u && u.night && typeof u.night.value === 'number' ? u.night : { value: 0 };
  }

  function resolveWet() {
    const sky = game.sky, u = sky && !sky.isStub ? sky.uniforms : null;
    return u && u.wetness && typeof u.wetness.value === 'number' ? u.wetness : { value: 0 };
  }

  function resolveTime() {
    const sky = game.sky, u = sky && !sky.isStub ? sky.uniforms : null;
    return u && u.time && typeof u.time.value === 'number' ? u.time : { value: 0 };
  }

  async function loadSurfaces() {
    const assets = game.assets;
    try {
      if (!assets || assets.isStub || !assets.ready) return null;
      if (!(await assets.ready)) return null;
      const names = SLOTS.map((s) => (assets.hasTexture(s) ? s : SLOT_FALLBACK[s]));
      if (!names.every((s) => s && assets.hasTexture(s))) return null;
      const size = isLowEnd(game.quality) ? 256 : 512;
      const sets = await Promise.all(names.map((s) => assets.texture(s, { size })));
      if (sets.some((s) => !s || !s.albedo || !s.albedo.image)) return null;
      return createSurfaceArrays(sets, size);
    } catch (err) { return null; }
  }

  function makeMaterial(photo, mid = false) {
    const lambert = !!(game.quality && game.quality.lambert);
    const m = lambert ? new THREE.MeshLambertMaterial({ vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    m.defines = {};
    if (photo) { m.defines.B_PHOTO = ''; if (!isLowEnd(game.quality)) m.defines.B_NORMAL = ''; }
    if (lambert) m.defines.B_CHEAP = '';
    if (mid) m.defines.B_MID = '';
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTiles = { value: tiles };
      sh.uniforms.uNight = nightRef;
      sh.uniforms.uWet = resolveWet();
      sh.uniforms.uTime = resolveTime();
      if (photo) { sh.uniforms.uSurfA = { value: surf.albedo }; sh.uniforms.uSurfN = { value: surf.normal }; }
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFx = aFx; vTuv = uv; vSuv = aSuv; vBy = transformed.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS)
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, bRough, bPhoto), 0.1, bGlass * 0.92) * (1.0 - 0.42 * bWet);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = bGlass * 0.5;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bEmis;');
    };
    m.customProgramCacheKey = () => 'lodos-buildings' + (photo ? '-photo' : '') + (m.defines.B_NORMAL !== undefined ? '-n' : '') + (lambert ? '-l' : '') + (mid ? '-mid' : '');
    return m;
  }

  function toMesh(W, shadows, mat = material) {
    if (!W.ni) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(W.pos.slice(0, W.nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(W.nrm.slice(0, W.nv * 3), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(W.uv.slice(0, W.nv * 2), 2));
    g.setAttribute('aSuv', new THREE.BufferAttribute(W.suv.slice(0, W.nv * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(W.col.slice(0, W.nv * 3), 3, true));
    g.setAttribute('aFx', new THREE.BufferAttribute(W.fx.slice(0, W.nv * 4), 4));
    g.setIndex(new THREE.BufferAttribute(W.nv > 65535 ? W.idx.slice(0, W.ni) : new Uint16Array(W.idx.subarray(0, W.ni)), 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = false; mesh.castShadow = shadows; mesh.receiveShadow = true;
    return mesh;
  }

  /** Shop-window / café / lobby light spilling onto the pavement at night → fx/cityLights.js static group (sky.cityLights).
   *  Facades themselves receive the street lamps through cityLights' lights_fragment_end patch (built-in materials). */
  function buildSpill(list) {
    const a = [];
    for (const b of list) {
      const cx = ctxs.get(b), v = cx && cx.v, eb = (cx && cx.eb) || b;
      const shop = b.style === 'shop' || b.style === 'hotel' || (v && (v.gf === 'shops' || v.gf === 'cafe' || v.gf === 'glass' || v.gf === 'hall' || v.gf === 'mixed'));
      if (!shop || (v && v.mass === 'site') || b.poi) continue;
      const c = Math.cos(eb.yaw || 0), s = Math.sin(eb.yaw || 0), lz = eb.d / 2 + 1.6, warm = v && v.gf === 'glass' ? 0 : 1;
      const n = eb.w > 20 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const lx = n === 1 ? 0 : (i ? 1 : -1) * eb.w * 0.25;
        a.push(eb.x + lx * c + lz * s, 2.3, eb.z - lx * s + lz * c, warm ? 3.0 : 2.4, warm ? 2.2 : 2.5, warm ? 1.3 : 2.6, 7);
      }
    }
    return a.length ? new Float32Array(a) : null;
  }
  function attachSpill() {
    const sky = game.sky, cl = sky && !sky.isStub ? sky.cityLights : null;
    if (!cl || typeof cl.addStaticGroup !== 'function' || cl === spillCl || !spill) return;
    try { spillGroup = cl.addStaticGroup(spill); spillCl = cl; stats.spillLights = spill.length / 7; } catch (e) { spillCl = cl; }
  }

  const streamer = () => { const w = game.world; return w && !w.isStub && w.streaming && w.streaming.addLayer ? w.streaming : null; };
  /** Streaming: generate a chunk's near + mid meshes (one building per slice). */
  function* loadDetail(it) {
    const c = it.chunk;
    if (c.near || !built && !group) return;
    const photo = stats.photo, nearW = new MeshWriter(photo), midW = new MeshWriter(photo);
    for (const b of c.list) {
      genBuilding(nearW, b, true, ctxs.get(b));
      const tm = performance.now();
      genBuilding(midW, b, 'mid', ctxs.get(b));
      stats.midMs += performance.now() - tm;
      yield;
    }
    if (disposed || !group) return;
    const near = toMesh(nearW, true), mid = toMesh(midW, true, farMaterial);
    yield;
    if (!near || !mid || disposed || !group) return;
    near.visible = false; mid.visible = false;
    group.add(near, mid);
    c.near = near; c.mid = mid; c.ver++;
    c.state = -1;                                         // legacy path: re-apply the visibility (core/lod.js watches c.ver)
    stats.triangles += nearW.ni / 3; stats.midTriangles += midW.ni / 3; stats.detailChunks++;
    const cul = game.culling; if (cul && !cul.isStub && cul.addStatic) { cul.addStatic(near, { kind: 'building' }); cul.addStatic(mid, { kind: 'building' }); }
  }
  function unloadDetail(it) {
    const c = it.chunk;
    if (!c.near) return;
    const cul = game.culling, cOk = cul && !cul.isStub && cul.removeStatic;
    for (const m of [c.near, c.mid]) {
      if (!m) continue;
      if (cOk) cul.removeStatic(m);
      if (m.parent) m.parent.remove(m);
      stats.triangles -= (m.geometry.index ? m.geometry.index.count : 0) / 3 * (m === c.near ? 1 : 0);
      if (m === c.mid) stats.midTriangles -= (m.geometry.index ? m.geometry.index.count : 0) / 3;
      m.geometry.dispose();
    }
    c.near = null; c.mid = null; c.ver++; stats.detailChunks--;
    if (c.state === 1 || c.state === 3) { c.state = 2; c.far.visible = true; }
  }

  /** Built-in two-level swap (near < detailDistance < far shell < drawDistance), used while core/lod.js is not in charge. */
  function legacyLod() {
    if (!built) return;
    const cam = game.camera.position, q = game.quality || {};
    const detail = q.detailDistance || 130, draw = q.drawDistance || 480;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const dx = cam.x < c.minX ? c.minX - cam.x : cam.x > c.maxX ? cam.x - c.maxX : 0;
      const dz = cam.z < c.minZ ? c.minZ - cam.z : cam.z > c.maxZ ? cam.z - c.maxZ : 0;
      const d = Math.sqrt(dx * dx + dz * dz), hy = c.state === 1 ? 10 : 0, hz = c.state !== 0 ? 15 : 0;
      let state = d > draw + hz ? 0 : d < detail + hy ? 1 : 2;
      if (state === 1 && !c.near) state = 2;                    // detail not streamed in yet: far shell meanwhile
      if (state !== c.state) { c.state = state; if (c.near) c.near.visible = state === 1; c.far.visible = state === 2; if (c.mid && c.mid.visible) c.mid.visible = false; }
    }
  }

  const api = {
    stats, chunks,
    get material() { return material; },
    get farMaterial() { return farMaterial || material; },
    setNight(v) { nightOverride = v; },
    /** Variety plan of a layout building (read-only, tools): { v, eb, zone, adj } | null — see buildingVariety.js. */
    plan(b) { const cx = ctxs.get(b); return cx ? { v: cx.v, eb: cx.eb, zone: cx.zone, adj: cx.adj } : null; },

    async init() {
      if (built) return;
      surf = await loadSurfaces();
      if (disposed) { if (surf) { surf.albedo.dispose(); surf.normal.dispose(); surf = null; } return; }
      const t0 = performance.now();
      const photo = !!surf, q = game.quality || {};
      stats.photo = photo;
      nightRef = own;
      tiles = createFacadeTexture(isLowEnd(q) ? 128 : 256, photo);
      let aniso = 4;
      try { aniso = Math.min(q.lambert ? 1 : isLowEnd(q) ? 2 : 8, game.renderer.capabilities.getMaxAnisotropy()); } catch (e) { aniso = 1; }
      tiles.anisotropy = aniso;
      if (surf) { surf.albedo.anisotropy = aniso; surf.normal.anisotropy = Math.min(aniso, 4); }
      material = makeMaterial(photo);
      farMaterial = makeMaterial(photo, true);
      group = new THREE.Group(); group.name = 'buildings'; group.matrixAutoUpdate = false;

      const layout = data.layout, list = layout.buildings, b0 = layout.bounds, map = new Map();
      const physics = game.physics && !game.physics.isStub ? game.physics : null;
      const st = streamer(), reg = st ? st.colliders : null;
      const tc = performance.now();
      const bud = { plain: 0 };
      ctxs = (data.bake && contextsFromBake(list, data.bake, bud)) || cityContexts(data, bud);
      stats.varietyPlain = bud.plain;
      try { spill = buildSpill(list); } catch (e) { spill = null; }
      for (const cx of ctxs.values()) if (cx.v) stats.variety[cx.v.mass] = (stats.variety[cx.v.mass] || 0) + 1;
      stats.ctxMs = Math.round(performance.now() - tc);
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!(b.w > 0 && b.d > 0 && b.height > 0)) continue;
        const key = Math.floor((b.x - b0.minX) / CHUNK) + 1000 * Math.floor((b.z - b0.minZ) / CHUNK);
        let c = map.get(key);
        if (!c) { c = { list: [], far: new MeshWriter(photo, 256) }; map.set(key, c); }
        c.list.push(b);
        const v0 = c.far.nv, cx = ctxs.get(b), eb = (cx && cx.eb) || b;
        const parts = genBuilding(c.far, b, false, cx);
        stats.buildings++;
        if (physics) {
          for (const d of partColliders(c.far, v0, c.far.nv, eb, parts)) {
            if (reg) reg.add(d);
            else bodies.push(physics.addStaticBox({ position: [d.x, d.y, d.z], halfExtents: d.box, yaw: d.yaw }));
            stats.colliders++;
          }
        }
      }
      const items = [];
      for (const c of map.values()) {
        const far = toMesh(c.far, false, farMaterial);
        if (!far) continue;
        const bb = far.geometry.boundingBox;
        far.visible = false;
        group.add(far);
        const ch = { near: null, mid: null, far, minX: bb.min.x - 2, maxX: bb.max.x + 2, minZ: bb.min.z - 2, maxZ: bb.max.z + 2, state: 0, ver: 0, list: c.list };
        chunks.push(ch);
        items.push({ chunk: ch, x0: ch.minX, z0: ch.minZ, x1: ch.maxX, z1: ch.maxZ });
        stats.farTriangles += c.far.ni / 3;
      }
      stats.chunks = chunks.length;
      if (st) {
        const reach = () => { const qq = game.quality || {}; return (qq.detailDistance || 130) * 1.3 * 1.15 + 40; };
        st.addLayer({ name: 'buildings', items, rIn: reach, rOut: () => reach() + 120, need: 160, prio: 1, load: loadDetail, unload: unloadDetail });
      } else for (const ch of chunks) { const g = loadDetail({ chunk: ch }); while (!g.next().done) { /* all at once */ } }
      game.scene.add(group);
      built = true;
      api.update(0);
      stats.initMs = Math.round(performance.now() - t0);
    },

    update() {
      if (!built) return;
      const src = resolveNight();
      own.value = nightOverride !== null ? nightOverride : src.value;
      if ((tick & 63) === 7) attachSpill();
      if ((tick++ & 3) !== 0 && tick > 1) return;                 // LOD selection every 4th frame
      const lod = game.lod;
      if (lod && !lod.isStub && typeof lod.manages === 'function' && lod.manages('buildings')) return;
      legacyLod();
    },

    legacyLod() { legacyLod(); },

    dispose() {
      disposed = true;
      if (spillCl && spillGroup && spillCl.removeStaticGroup) { try { spillCl.removeStaticGroup(spillGroup); } catch (e) { /* sky gone */ } }
      spillGroup = spillCl = null;
      if (group) { if (group.parent) group.parent.remove(group); for (const c of chunks) { if (c.near) c.near.geometry.dispose(); if (c.mid) c.mid.geometry.dispose(); c.far.geometry.dispose(); c.near = c.mid = null; } }
      chunks.length = 0;
      if (material) material.dispose();
      if (farMaterial) farMaterial.dispose();
      if (tiles) tiles.dispose();
      if (surf) { surf.albedo.dispose(); surf.normal.dispose(); }
      const physics = game.physics && !game.physics.isStub ? game.physics : null;
      if (physics) for (const body of bodies) physics.removeBody(body);
      bodies.length = 0;
      material = farMaterial = tiles = surf = group = null; built = false;
    },
  };
  return api;
}
