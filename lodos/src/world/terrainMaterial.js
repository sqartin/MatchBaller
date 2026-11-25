// Terrain material: ONE MeshStandardMaterial for every ground surface of the city. Surfaces are layers of two
// 2D array textures (albedo.rgb + roughness, normal.xy + AO), filled from the photographic PBR sets of game.assets
// (asphalt, sidewalk, cobble, sand ...) or, when those are unavailable, from procedural canvas textures.
// The layer, an optional second layer + blend, a tint, a depth-bias level and a "paint" flag are per-vertex attributes,
// so a whole 200 m chunk (ground, roads, kerbs, markings) is a single draw call. UVs are derived from world position.
// Wet look: roughness / albedo / puddles driven by the shared sky uniform `wetness`.
//
// API
//   LAYER                         { asphalt, asphalt_worn, sidewalk, plaza, cobble, concrete, sand, grass, dirt, rock }
//   createTerrainMaterial(game) → Promise<{ material, backdrop (same look, fixed aerial haze instead of scene fog — for the
//                                 mountains beyond the draw distance), photographic: bool, textureSize, dispose() }>
//   Mobile (wave 3): texture arrays are 256² on potato, 512² on phones / low / medium (the 512 / 256 file variants are
//   loaded, see core/assets.js); quality.lambert (potato) uses a MeshLambertMaterial with a single-layer, normal-map-free
//   variant of the shader (one array fetch instead of four, two noise evaluations instead of six, no PBR / env map).
//   Vertex attributes expected:   position, normal, aTint (u8 ×4 normalised: rgb = tint / 4, a = wettable 0..1),
//                                 aMat (u8 ×4: layerA, layerB, blend 0..255, flags = bias level 0..3 | 4 = paint)
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';

export const LAYER = Object.freeze({ asphalt: 0, asphalt_worn: 1, sidewalk: 2, plaza: 3, cobble: 4, concrete: 5, sand: 6, grass: 7, dirt: 8, rock: 9 });
const SLOTS = ['asphalt', 'asphalt_worn', 'sidewalk', 'plaza', 'cobble', 'concrete', 'sand', 'grass', 'dirt', 'rock'];
/** Mean linear albedo of each layer (photographic sets; the procedural fallbacks are painted to match). */
const MEAN = [[0.102, 0.102, 0.091], [0.061, 0.041, 0.028], [0.168, 0.117, 0.08], [0.178, 0.122, 0.089], [0.287, 0.258, 0.216], [0.188, 0.156, 0.105], [0.223, 0.168, 0.105], [0.309, 0.227, 0.1], [0.3, 0.171, 0.076], [0.156, 0.107, 0.034]];
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
/** Tint (linear multiplier, ≤ 4) that grades `layer` to the average sRGB colour (r, g, b 0..255). */
export function tintOf(layer, r, g, b) { const m = MEAN[layer]; return [Math.min(4, lin(r) / m[0]), Math.min(4, lin(g) / m[1]), Math.min(4, lin(b) / m[2])]; }
/** World metres covered by one texture tile, per layer. */
const TILE_M = [5, 6, 3, 4, 3, 4, 3.5, 4.5, 6, 9];
const FALLBACK_ROUGH = [0.86, 0.9, 0.82, 0.78, 0.8, 0.84, 0.95, 0.95, 0.96, 0.9];

// ---------------------------------------------------------------- procedural fallback textures
function rnd(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Tileable soft blotches: a tiny random canvas stretched over the tile with a repeating pattern. */
function blotches(ctx, S, r, cells, alpha, dark, light) {
  const c = document.createElement('canvas'); c.width = c.height = cells;
  const g = c.getContext('2d'), img = g.createImageData(cells, cells);
  for (let i = 0; i < cells * cells; i++) { const v = r() < 0.5 ? dark : light; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = Math.floor(r() * 255 * alpha); }
  g.putImageData(img, 0, 0);
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const k = S / cells; ctx.scale(k, k); ctx.fillStyle = ctx.createPattern(c, 'repeat'); ctx.fillRect(0, 0, cells, cells); ctx.restore();
}
/** Calls fn for the 3×3 neighbour tiles so strokes wrap around the edges. */
function wrapped(ctx, S, fn) { for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { ctx.save(); ctx.translate(ox * S, oy * S); fn(); ctx.restore(); } }
function cracks(ctx, S, r, count, color, width) {
  const paths = [];
  for (let i = 0; i < count; i++) {
    let x = r() * S, y = r() * S, a = r() * 6.283; const pts = [[x, y]];
    for (let k = 0, n = 8 + Math.floor(r() * 14); k < n; k++) { a += (r() - 0.5) * 1.3; x += Math.cos(a) * S * 0.03; y += Math.sin(a) * S * 0.03; pts.push([x, y]); }
    paths.push(pts);
  }
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
  wrapped(ctx, S, () => { for (const p of paths) { ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]); ctx.stroke(); } });
}
function grain(ctx, S, r, amp) {
  const img = ctx.getImageData(0, 0, S, S), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * amp; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  ctx.putImageData(img, 0, 0);
}
function tiles(ctx, S, r, nx, ny, stagger, joint, jointColor, shade, round) {
  const w = S / nx, h = S / ny;
  ctx.fillStyle = jointColor; ctx.fillRect(0, 0, S, S);
  for (let j = 0; j < ny; j++) for (let i = -1; i < nx; i++) {
    const v = shade(r());
    ctx.fillStyle = v;
    const x = i * w + (stagger && j % 2 ? w * 0.5 : 0) + joint * 0.5, y = j * h + joint * 0.5;
    if (round && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w - joint, h - joint, round); ctx.fill(); } else ctx.fillRect(x, y, w - joint, h - joint);
  }
}
const gray = (base, spread, tintR = 1, tintG = 1, tintB = 1) => (t) => { const v = base + (t - 0.5) * spread; return `rgb(${Math.round(v * tintR)},${Math.round(v * tintG)},${Math.round(v * tintB)})`; };

function drawFallback(layer, ctx, S) {
  const r = rnd(1234 + layer * 977);
  const fill = (c) => { ctx.fillStyle = c; ctx.fillRect(0, 0, S, S); };
  switch (SLOTS[layer]) {
    case 'asphalt': fill('#5a5a55'); blotches(ctx, S, r, 16, 0.35, 50, 120); cracks(ctx, S, r, 3, 'rgba(15,15,17,0.7)', S / 400); grain(ctx, S, r, 34); break;
    case 'asphalt_worn':
      fill('#46392f'); blotches(ctx, S, r, 12, 0.5, 30, 100);
      ctx.fillStyle = 'rgba(40,40,44,0.5)'; wrapped(ctx, S, () => { for (let i = 0; i < 3; i++) ctx.fillRect(r() * S, r() * S, S * (0.1 + r() * 0.2), S * (0.08 + r() * 0.15)); });
      cracks(ctx, S, r, 8, 'rgba(20,20,22,0.8)', S / 330); grain(ctx, S, r, 40); break;
    case 'sidewalk': tiles(ctx, S, r, 8, 8, true, S / 170, '#4f4338', gray(120, 22, 1, 0.84, 0.7)); blotches(ctx, S, r, 16, 0.18, 60, 200); grain(ctx, S, r, 18); break;
    case 'plaza': tiles(ctx, S, r, 4, 8, true, S / 200, '#4f4338', gray(124, 24, 1, 0.84, 0.72)); blotches(ctx, S, r, 12, 0.15, 90, 230); grain(ctx, S, r, 14); break;
    case 'cobble': tiles(ctx, S, r, 12, 16, true, S / 110, '#55504a', gray(152, 46, 1, 0.95, 0.88), S / 90); blotches(ctx, S, r, 16, 0.2, 40, 170); grain(ctx, S, r, 22); break;
    case 'concrete': fill('#786e5b'); blotches(ctx, S, r, 10, 0.3, 80, 160); ctx.fillStyle = 'rgba(70,68,64,0.6)'; ctx.fillRect(0, 0, S, S / 220); ctx.fillRect(0, 0, S / 220, S); cracks(ctx, S, r, 2, 'rgba(60,58,55,0.5)', S / 500); grain(ctx, S, r, 16); break;
    case 'sand':
      fill('#82725b'); blotches(ctx, S, r, 14, 0.3, 100, 160);
      ctx.strokeStyle = 'rgba(90,76,54,0.16)'; ctx.lineWidth = S / 90;
      wrapped(ctx, S, () => { for (let i = 0; i < 14; i++) { const y = (i + 0.5) * S / 14; ctx.beginPath(); for (let x = 0; x <= S; x += S / 32) ctx.lineTo(x, y + Math.sin(x / S * 12.566 + i) * S / 60); ctx.stroke(); } });
      grain(ctx, S, r, 22); break;
    case 'grass': {
      fill('#978359'); blotches(ctx, S, r, 14, 0.4, 90, 180);
      const blades = []; for (let i = 0; i < 2600; i++) blades.push([r() * S, r() * S, (r() - 0.5) * S / 40, r()]);
      ctx.lineWidth = Math.max(1, S / 512);
      wrapped(ctx, S, () => { for (const b of blades) { ctx.strokeStyle = b[3] < 0.5 ? 'rgba(190,170,110,0.45)' : 'rgba(110,95,60,0.45)'; ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] + b[2], b[1] - S / 45); ctx.stroke(); } });
      grain(ctx, S, r, 20); break;
    }
    case 'dirt': fill('#95734e'); blotches(ctx, S, r, 10, 0.45, 60, 190); blotches(ctx, S, r, 40, 0.25, 40, 200); grain(ctx, S, r, 30); break;
    default: fill('#6e5c34'); blotches(ctx, S, r, 8, 0.5, 60, 170); cracks(ctx, S, r, 14, 'rgba(50,46,40,0.55)', S / 160); blotches(ctx, S, r, 36, 0.25, 40, 210); grain(ctx, S, r, 26);
  }
}

// ---------------------------------------------------------------- array textures
async function buildArrays(game, S, cheap) {
  const n = SLOTS.length, alb = new Uint8Array(S * S * 4 * n), nrm = new Uint8Array(S * S * 4 * n);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const read = (image) => { ctx.globalCompositeOperation = 'copy'; ctx.drawImage(image, 0, 0, S, S); ctx.globalCompositeOperation = 'source-over'; return ctx.getImageData(0, 0, S, S).data; };
  const assets = game.assets;
  let photo = 0;
  if (assets && assets.ready) { try { await assets.ready; } catch (e) { /* fallback */ } }
  const sets = await Promise.all(SLOTS.map((slot) => (assets && assets.available && assets.hasTexture(slot) ? assets.texture(slot, { size: S }).catch(() => null) : null)));
  for (let l = 0; l < n; l++) {
    const off = l * S * S * 4, set = sets[l];
    let ok = false;
    if (set && set.albedo && set.albedo.image) {
      try {
        alb.set(read(set.albedo.image), off);
        const arm = set.arm && set.arm.image ? read(set.arm.image).slice() : null;
        const nm = set.normal && set.normal.image ? read(set.normal.image) : null;
        for (let i = 0; i < S * S; i++) {
          const k = off + i * 4;
          alb[k + 3] = arm ? arm[i * 4 + 1] : Math.round(FALLBACK_ROUGH[l] * 255);
          nrm[k] = nm ? nm[i * 4] : 128; nrm[k + 1] = nm ? nm[i * 4 + 1] : 128; nrm[k + 2] = arm ? arm[i * 4] : 255; nrm[k + 3] = 255;
        }
        ok = true; photo++;
      } catch (e) { ok = false; }
    }
    if (!ok) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
      drawFallback(l, ctx, S);
      const d = ctx.getImageData(0, 0, S, S).data;
      alb.set(d, off);
      const rough = Math.round(FALLBACK_ROUGH[l] * 255);
      for (let i = 0; i < S * S; i++) { const k = off + i * 4; alb[k + 3] = rough; nrm[k] = 128; nrm[k + 1] = 128; nrm[k + 2] = 255; nrm[k + 3] = 255; }
    }
    if (l % 3 === 2) await new Promise((res) => setTimeout(res, 0));     // keep the loading screen alive
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
    let aniso = 1; try { aniso = Math.min(cheap ? 1 : isLowEnd(game.quality) ? 2 : 4, game.renderer.capabilities.getMaxAnisotropy()); } catch (e) { /* headless */ }
    t.anisotropy = aniso; t.needsUpdate = true;
    return t;
  };
  return { albedo: mk(alb, true), normal: mk(nrm, false), photographic: photo >= n - 2 };
}

// ---------------------------------------------------------------- shader
const VERT_DECL = /* glsl */`
attribute vec4 aTint;
attribute vec4 aMat;
varying vec3 vTW;
varying vec3 vTN;
varying vec4 vTTint;
varying float vTMix;
flat varying vec3 vTLay;
`;
// Coplanar layers (ground < underlay < road < markings) are separated by a tiny vertical shift proportional to the view
// depth (affine in position, so it interpolates identically on any tessellation): invisible, yet immune to z-fighting
// even at grazing angles. Capped so the ground never sinks below the sea plane.
const VERT_BEGIN = /* glsl */`
float tLevel = floor(mod(aMat.w + 0.5, 4.0)) - 1.0;
float tDepth = -(modelViewMatrix * vec4(position, 1.0)).z;
transformed.y -= tLevel * min(3.0e-4 * tDepth + 0.0006, 0.12);
`;
const VERT_MAIN = /* glsl */`
vTW = position; vTN = normal; vTTint = aTint; vTMix = aMat.z / 255.0;
float tFlags = aMat.w + 0.5;
vTLay = vec3(aMat.x, aMat.y, step(4.0, tFlags));
`;
const FRAG_DECL = /* glsl */`
uniform highp sampler2DArray uTAlb;
uniform highp sampler2DArray uTNrm;
uniform float uTScale[${SLOTS.length}];
uniform float uTWet;
uniform float uTNormal;
uniform vec3 uTFog;
varying vec3 vTW;
varying vec3 vTN;
varying vec4 vTTint;
varying float vTMix;
flat varying vec3 vTLay;
float tHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y); }
`;
const FRAG_MAP = /* glsl */`
float tUp = clamp(vTN.y, 0.0, 1.0);
vec2 tBase = tUp > 0.5 ? vTW.xz : vec2(vTW.x + vTW.z, vTW.y);
float tLa = floor(vTLay.x + 0.5), tLb = floor(vTLay.y + 0.5);
vec2 tUvA = tBase / uTScale[int(tLa)];
float tFar = clamp((length(vViewPosition) - 30.0) / 170.0, 0.0, 1.0);
float tLod = tFar * (tLa > 5.5 ? 2.6 : 1.0);
vec4 tC = texture(uTAlb, vec3(tUvA, tLa), tLod);
vec4 tN = texture(uTNrm, vec3(tUvA, tLa), tLod);
vec2 tUvB = tBase / uTScale[int(tLb)];
vec2 tDx = dFdx(tUvB), tDy = dFdy(tUvB);
if (vTMix > 0.004) {
  vec4 tCb = textureGrad(uTAlb, vec3(tUvB, tLb), tDx, tDy);
  vec4 tNb = textureGrad(uTNrm, vec3(tUvB, tLb), tDx, tDy);
  float tM = clamp((vTMix - 0.5) * 2.4 + 0.5 + (tNoise(vTW.xz * 0.21) - 0.5) * 0.9 + (tCb.g - tC.g) * 0.6, 0.0, 1.0);
  tM = mix(tM, vTMix, step(0.996, vTMix));
  tC = mix(tC, tCb, tM); tN = mix(tN, tNb, tM);
}
float tMacro = tNoise(vTW.xz * 0.045) * 0.6 + tNoise(vTW.xz * 0.0117 + 7.3) * 0.4;
vec3 tAlb = tC.rgb * (0.86 + 0.28 * tMacro) * mix(1.0, tN.b, 0.5);
float tRough = tC.a;
vec3 tTint = vTTint.rgb * 4.0;
if (vTLay.z > 0.5) {
  float tWear = smoothstep(0.50, 0.92, tNoise(vTW.xz * 2.3) * 0.55 + tNoise(vTW.xz * 0.37) * 0.45 + (1.0 - tC.g * 3.0) * 0.12);
  tAlb = mix(tTint * (0.82 + 0.3 * tC.g), tAlb, tWear * 0.8);
  tRough = mix(0.62, tRough, tWear);
} else {
  tAlb *= tTint;
}
float tWet = uTWet * vTTint.a;
float tPuddle = smoothstep(0.50, 0.60, tMacro + (tNoise(vTW.xz * 0.31) - 0.5) * 0.3) * smoothstep(0.35, 0.9, tWet) * tUp;
tAlb *= 1.0 - 0.42 * tWet - 0.2 * tPuddle;
tRough = mix(mix(tRough, tRough * 0.42, tWet), 0.035, tPuddle);
diffuseColor.rgb *= tAlb;
`;
// potato: one layer (A or B by the blend weight), one fetch, no paint wear / puddle noise
const FRAG_MAP_CHEAP = /* glsl */`
float tUp = clamp(vTN.y, 0.0, 1.0);
vec2 tBase = tUp > 0.5 ? vTW.xz : vec2(vTW.x + vTW.z, vTW.y);
float tL = floor((vTMix > 0.5 ? vTLay.y : vTLay.x) + 0.5);
vec4 tC = texture(uTAlb, vec3(tBase / uTScale[int(tL)], tL));
float tMacro = tNoise(vTW.xz * 0.045) * 0.6 + tNoise(vTW.xz * 0.0117 + 7.3) * 0.4;
vec3 tAlb = tC.rgb * (0.86 + 0.28 * tMacro);
vec3 tTint = vTTint.rgb * 4.0;
tAlb = vTLay.z > 0.5 ? tTint * (0.82 + 0.3 * tC.g) : tAlb * tTint;
float tWet = uTWet * vTTint.a;
tAlb *= 1.0 - 0.42 * tWet;
diffuseColor.rgb *= tAlb;
`;
const FRAG_NORMAL = /* glsl */`
vec2 tNxy = (tN.xy * 2.0 - 1.0) * uTNormal * (1.0 - tPuddle);
vec3 tWN = normalize(vec3(vTN.x + tNxy.x, max(vTN.y, 0.001), vTN.z + tNxy.y));
normal = normalize(mix(normal, normalize((viewMatrix * vec4(tWN, 0.0)).xyz), tUp * tUp));
`;

/** @returns {Promise<{material: THREE.MeshStandardMaterial, photographic: boolean, textureSize: number, dispose: Function}>} */
export async function createTerrainMaterial(game) {
  const q = game.quality || {};
  const cheap = !!q.lambert;
  const S = cheap ? 256 : (q.name === 'high' || q.name === 'ultra') && !game.isMobile ? 1024 : 512;     // 7 / 27 / 107 MB of GPU memory
  const tex = await buildArrays(game, S, cheap);
  const sky = game.sky;
  const wetRef = sky && !sky.isStub && sky.uniforms && sky.uniforms.wetness ? sky.uniforms.wetness : { value: 0 };
  const fogRef = sky && !sky.isStub && sky.uniforms && sky.uniforms.fogColor ? sky.uniforms.fogColor : { value: new THREE.Color(0x9fc4e4) };
  const make = (backdrop) => {
    const material = cheap ? new THREE.MeshLambertMaterial({ color: 0xffffff, fog: !backdrop })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, fog: !backdrop });
    material.name = backdrop ? 'terrain-backdrop' : 'terrain';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTAlb = { value: tex.albedo };
      shader.uniforms.uTNrm = { value: tex.normal };
      shader.uniforms.uTScale = { value: TILE_M };
      shader.uniforms.uTWet = wetRef;
      shader.uniforms.uTNormal = { value: tex.photographic ? 0.9 : 0 };
      shader.uniforms.uTFog = fogRef;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERT_DECL)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BEGIN)
        .replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_MAIN);
      // wet-road reflection streaks of the city lights (fx/cityLights.js reads tWet / tPuddle from FRAG_MAP)
      if (!cheap && !backdrop) shader.fragmentShader = '#define CITY_WET_STREAK\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
        .replace('#include <map_fragment>', cheap ? FRAG_MAP_CHEAP : FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(tRough, 0.03, 1.0);')
        .replace('#include <normal_fragment_maps>', cheap ? '' : FRAG_NORMAL);
      // the mountain backdrop lies beyond the fog range: it gets a fixed aerial haze instead, so it keeps its shading
      // (wave 3 fog pass: uTFog is scene-linear and this runs after tone mapping + output encoding — convert it like
      // skyAtmo.js does, or the mountains turn into saturated dark-blue cut-outs on the presets without postfx)
      if (backdrop) shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `{
  vec3 tFogOut = uTFog;
  #ifdef TONE_MAPPING
  tFogOut = toneMapping( tFogOut );
  #endif
  tFogOut = linearToOutputTexel( vec4( tFogOut, 1.0 ) ).rgb;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, tFogOut, 0.5 + 0.34 * smoothstep(300.0, 1800.0, length(vViewPosition)));
}`);
    };
    material.customProgramCacheKey = () => (backdrop ? 'lodos-terrain-backdrop' : 'lodos-terrain') + (cheap ? '-cheap' : '');
    return material;
  };
  const material = make(false), backdrop = make(true);
  return {
    material, backdrop, photographic: tex.photographic, textureSize: S,
    dispose() { tex.albedo.dispose(); tex.normal.dispose(); material.dispose(); backdrop.dispose(); },
  };
}
