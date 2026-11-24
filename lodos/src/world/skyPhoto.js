// skyPhoto — photographic sky from the Poly Haven HDR keyframes (game.assets.skyKeys: one location shot through a
// whole day + an overcast variant). Picks and cross-fades the two keyframes around the clock, rotates each panorama in
// azimuth so its sun (the moon for the night key) sits where the game's sun / moon is, warps it a little in elevation so
// the photographed sun lands on the game sun, normalises every key to the luminance the art-directed palette expects
// (so no crossfade or weather change ever pops), and blends towards the overcast panorama by cloud cover.
// Keeps only a few panoramas on the GPU (lazy load + neighbour prefetch + eviction) and measures each one ONCE on load
// (tiny GPU reduction + one readback) into CPU tables that drive fog / horizon, hemisphere light and probe decisions.
//
// API
//   PHOTO_GLSL                         uniforms + `vec3 photoSky(vec3 dir)` + `vec3 photoHorizon(vec3 flatDir)` (inside #ifdef SKY_PHOTO)
//   createPhotoUniforms()              uniform objects (merged into the shared sky uniforms)
//   createSkyPhoto(game, uniforms) → photo
//     photo.available                  bool: the asset library has day keys
//     photo.active                     bool: at least one keyframe is resident (the dome may use the photo)
//     photo.setBudget(n)               max resident panoramas (low / medium 3)
//     photo.update(s)                  s = { hour, sunVector, moonVector, cover, fog, target, prefetchOvercast }
//                                      writes the uniforms + CPU blend state (no allocations)
//     photo.horizon(dx, dz, out)       blended, normalised horizon colour towards a horizontal direction (= dome at h = 0)
//     photo.irradiance(out)            blended upper-hemisphere irradiance colour (cos weighted, normalised)
//     photo.signature                  { a, b, t, o } dominant keys / blend (probe staleness)
//     photo.ready(timeoutMs) → Promise<bool>   resolves once every key the current blend wants is resident
//     photo.stats()                    { resident: [keys], loads, evictions, misses, weights }
//     photo.dispose()
import * as THREE from 'three';
import { clamp, clamp01, smoothstep } from '../core/util.js';

const NA = 32;                                                  // azimuth bins of the CPU tables
const BAND_DEG = [-90, -20, -5, 0, 1.5, 5, 12, 25, 45, 90];    // elevation bands of the CPU tables
const NB = BAND_DEG.length - 1;
const HORIZON_BAND = 3;                                         // [0, 1.5] deg
const UPPER_FIRST = 3;
const NIGHT_SPAN = 0.95;     // hours of crossfade next to the night key (the night photo holds through the night)
const DAY_FADE = 0.6;        // fraction of a daytime interval spent cross-fading (centred)
const CAP_MEDIANS = 6;       // photographed sun cores are compressed above this many median sky luminances
const CAP_MEDIANS_KEY = { night: 2.2 };   // the night shot's horizon glow / moon would light up the whole sea
const LR = 0.2126, LG = 0.7152, LB = 0.0722;
const HALF_PI = Math.PI / 2;

// art direction per keyframe: [r, g, b] tint (after normalisation), luminance gain, saturation, contrast, shoulder; (luminance
// power below the expected mean: deepens the zenith), highlight shoulder (power above the mean: tames the glare). The puresky shots are hazy and pale; the grade gives them the deep Aegean blues
// and the warm horizon of the palette without touching their structure.
const GRADE = {
  night: [0.62, 0.86, 1.55, 1.6, 1.35, 0.85, 0],
  dawn: [1.00, 0.97, 1.05, 1.0, 1.60, 1.25, -0.15],
  sunrise: [1.05, 0.98, 0.97, 1.0, 1.60, 1.25, -0.2],
  morning: [1.00, 1.00, 1.00, 0.95, 1.70, 1.30, -0.25],
  noon: [0.97, 1.00, 1.04, 0.92, 1.80, 1.30, -0.25],
  afternoon: [0.97, 1.00, 1.04, 0.92, 1.80, 1.30, -0.25],
  late: [1.02, 1.00, 0.98, 0.88, 1.70, 1.30, -0.3],
  sunset: [1.06, 0.98, 0.93, 1.0, 1.60, 1.30, -0.25],
  dusk: [0.97, 0.95, 1.08, 1.0, 1.50, 1.20, -0.1],
  overcast: [0.98, 1.00, 1.03, 1.0, 1.10, 1.10, 0],
};
const NO_GRADE = [1, 1, 1, 1, 1, 1, 0];

export const PHOTO_GLSL = /* glsl */`
#ifdef SKY_PHOTO
uniform sampler2D uPhotoA;
uniform sampler2D uPhotoB;
uniform sampler2D uPhotoO;
uniform vec3 uPhotoKA;      // per-key RGB scale: weight * normalisation * grade * RGBM range
uniform vec3 uPhotoKB;
uniform vec3 uPhotoKO;
uniform vec3 uPhotoCap;     // per-key soft cap (RGBM units) that tames the photographed sun core
uniform vec3 uPhotoRot;     // per-key u offset (azimuth alignment)
uniform vec4 uPhotoWarpA;   // elevation warp: x game-side sun elevation, y slope below, z slope above, w photo sun elevation
uniform vec4 uPhotoWarpB;
uniform vec4 uPhotoWarpO;
uniform vec4 uPhotoFog;     // rgb fog colour, a amount
uniform vec4 uPhotoMisc;    // x clear sky (disc / stars visibility), y star gain
uniform vec4 uPhotoGrade;   // x saturation, y contrast - 1 (below the mean), z 1 / expected mean luminance, w highlight shoulder
vec3 photoGrade(vec3 c) {
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(L), c, uPhotoGrade.x), 0.0);
  float r = L * uPhotoGrade.z;
  return c * pow(max(r, 1e-4), r < 1.0 ? uPhotoGrade.y : uPhotoGrade.w);
}
vec3 photoTap(sampler2D t, vec2 uv, float cap) {
  vec4 s = texture2D(t, uv);
  vec3 c = s.rgb * s.a;
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (L > cap) c *= cap * (1.0 + 0.6 * log(L / cap)) / L;
  return c;
}
float photoWarp(float el, vec4 w) {
  return el <= 0.0 ? el : (el < w.x ? el * w.y : w.w + (el - w.x) * w.z);
}
vec3 photoSky(vec3 d) {
  float u = atan(d.z, d.x + 1e-6) * 0.15915494 + 0.5;
  float el = asin(clamp(d.y, -1.0, 1.0));
  vec3 c = vec3(0.0);
  if (uPhotoKA.g > 0.0) c += uPhotoKA * photoTap(uPhotoA, vec2(u + uPhotoRot.x, photoWarp(el, uPhotoWarpA) * 0.31830989 + 0.5), uPhotoCap.x);
  if (uPhotoKB.g > 0.0) c += uPhotoKB * photoTap(uPhotoB, vec2(u + uPhotoRot.y, photoWarp(el, uPhotoWarpB) * 0.31830989 + 0.5), uPhotoCap.y);
  if (uPhotoKO.g > 0.0) c += uPhotoKO * photoTap(uPhotoO, vec2(u + uPhotoRot.z, photoWarp(el, uPhotoWarpO) * 0.31830989 + 0.5), uPhotoCap.z);
  return mix(photoGrade(c), uPhotoFog.rgb, uPhotoFog.a * (1.0 - 0.35 * max(d.y, 0.0)));
}
// horizontal direction only (y = 0): no asin / warp
vec3 photoHorizon(vec3 d) {
  float u = atan(d.z, d.x + 1e-6) * 0.15915494 + 0.5;
  vec3 c = vec3(0.0);
  if (uPhotoKA.g > 0.0) c += uPhotoKA * photoTap(uPhotoA, vec2(u + uPhotoRot.x, 0.5), uPhotoCap.x);
  if (uPhotoKB.g > 0.0) c += uPhotoKB * photoTap(uPhotoB, vec2(u + uPhotoRot.y, 0.5), uPhotoCap.y);
  if (uPhotoKO.g > 0.0) c += uPhotoKO * photoTap(uPhotoO, vec2(u + uPhotoRot.z, 0.5), uPhotoCap.z);
  return mix(photoGrade(c), uPhotoFog.rgb, uPhotoFog.a);
}
#endif
`;

export function createPhotoUniforms() {
  const v3 = () => ({ value: new THREE.Vector3() });
  return {
    uPhotoA: { value: null }, uPhotoB: { value: null }, uPhotoO: { value: null },
    uPhotoKA: v3(), uPhotoKB: v3(), uPhotoKO: v3(),
    uPhotoCap: { value: new THREE.Vector3(1e4, 1e4, 1e4) },
    uPhotoRot: v3(),
    uPhotoWarpA: { value: new THREE.Vector4(1, 1, 1, 1) },
    uPhotoWarpB: { value: new THREE.Vector4(1, 1, 1, 1) },
    uPhotoWarpO: { value: new THREE.Vector4(1, 1, 1, 1) },
    uPhotoFog: { value: new THREE.Vector4(0, 0, 0, 0) },
    uPhotoMisc: { value: new THREE.Vector4(1, 1, 0, 0) },
    uPhotoGrade: { value: new THREE.Vector4(1, 0, 1, 0) },
  };
}

// ------------------------------------------------------------------ one-time measurement pass
const STATS_VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const STATS_FRAG = /* glsl */`
uniform sampler2D uTex;
uniform float uCap;
uniform float uMax;
uniform float uEdges[${NB + 1}];
void main() {
  int ia = int(gl_FragCoord.x);
  int ib = int(gl_FragCoord.y);
  float e0 = 0.0, e1 = 0.0;
  for (int i = 0; i < ${NB}; i++) { if (i == ib) { e0 = uEdges[i]; e1 = uEdges[i + 1]; } }
  vec3 sum = vec3(0.0); float wsum = 0.0;
  for (int j = 0; j < 8; j++) {
    float el = mix(e0, e1, (float(j) + 0.5) / 8.0);
    float w = cos(el);
    float v = el * 0.31830989 + 0.5;
    for (int i = 0; i < 8; i++) {
      float u = (float(ia) + (float(i) + 0.5) / 8.0) / ${NA.toFixed(1)};
      vec4 s = texture2D(uTex, vec2(u, v));
      vec3 c = s.rgb * s.a;
      float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
      if (L > uCap) c *= uCap * (1.0 + 0.6 * log(L / uCap)) / L;
      sum += c * w; wsum += w;
    }
  }
  vec3 c = sum / max(wsum, 1e-6) * uMax;
  // shared-exponent encode (exact on 8-bit targets): rgb * 2^(a*255 - 128)
  float m = max(max(c.r, c.g), max(c.b, 1e-9));
  float e = clamp(ceil(log2(m)), -100.0, 100.0);
  gl_FragColor = vec4(c / exp2(e), (e + 128.0) / 255.0);
}
`;

function createMeasurer(renderer) {
  const rt = new THREE.WebGLRenderTarget(NA, NB, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  });
  const edges = BAND_DEG.map((d) => (d * Math.PI) / 180);
  const mat = new THREE.ShaderMaterial({
    name: 'sky-photo-stats', vertexShader: STATS_VERT, fragmentShader: STATS_FRAG,
    uniforms: { uTex: { value: null }, uCap: { value: 1e4 }, uMax: { value: 1 }, uEdges: { value: edges } },
    depthTest: false, depthWrite: false,
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const cam = new THREE.Camera();
  const buf = new Uint8Array(NA * NB * 4);

  /** → Float32Array(NA * NB * 3) of linear band averages (soft-capped like the dome). */
  function run(tex, maxValue, capRaw) {
    mat.uniforms.uTex.value = tex;
    mat.uniforms.uMax.value = maxValue;
    mat.uniforms.uCap.value = capRaw;
    const prevRT = renderer.getRenderTarget();
    const prevXR = renderer.xr.enabled;
    const prevAuto = renderer.autoClear;
    renderer.xr.enabled = false;
    renderer.autoClear = true;
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, NA, NB, buf);
    renderer.setRenderTarget(prevRT);
    renderer.xr.enabled = prevXR;
    renderer.autoClear = prevAuto;
    const out = new Float32Array(NA * NB * 3);
    for (let i = 0; i < NA * NB; i++) {
      const s = Math.pow(2, buf[i * 4 + 3] - 128) / 255;
      out[i * 3] = buf[i * 4] * s; out[i * 3 + 1] = buf[i * 4 + 1] * s; out[i * 3 + 2] = buf[i * 4 + 2] * s;
    }
    mat.uniforms.uTex.value = null;
    return out;
  }
  return {
    measure(tex, maxValue, capMedians = CAP_MEDIANS) {
      // pass 1 uncapped → median sky luminance → cap → pass 2 (exactly what the dome will show)
      const raw = run(tex, maxValue, 1e4);
      const lum = [];
      for (let b = HORIZON_BAND + 1; b < NB - 1; b++) {
        for (let a = 0; a < NA; a++) { const i = (b * NA + a) * 3; lum.push(raw[i] * LR + raw[i + 1] * LG + raw[i + 2] * LB); }
      }
      lum.sort((x, y) => x - y);
      const median = Math.max(1e-4, lum[lum.length >> 1]);
      const capLin = median * capMedians;
      const table = run(tex, maxValue, capLin / maxValue);
      return { table, capRaw: capLin / maxValue, median };
    },
    dispose() { rt.dispose(); mat.dispose(); geo.dispose(); },
  };
}

/** Derived numbers of a measured key: mean upper luminance, irradiance colour, horizon row. */
function digest(table) {
  let lsum = 0, wsum = 0;
  const irr = [0, 0, 0]; let isum = 0;
  for (let b = UPPER_FIRST; b < NB; b++) {
    const e0 = (BAND_DEG[b] * Math.PI) / 180, e1 = (BAND_DEG[b + 1] * Math.PI) / 180;
    const wSolid = Math.sin(e1) - Math.sin(e0);                                   // solid angle per azimuth bin
    const wIrr = (Math.sin(e1) ** 2 - Math.sin(e0) ** 2) * 0.5;                    // cos-weighted (horizontal receiver)
    for (let a = 0; a < NA; a++) {
      const i = (b * NA + a) * 3;
      const r = table[i], g = table[i + 1], bl = table[i + 2];
      lsum += (r * LR + g * LG + bl * LB) * wSolid; wsum += wSolid;
      irr[0] += r * wIrr; irr[1] += g * wIrr; irr[2] += bl * wIrr; isum += wIrr;
    }
  }
  const horizon = new Float32Array(NA * 3);
  horizon.set(table.subarray(HORIZON_BAND * NA * 3, (HORIZON_BAND + 1) * NA * 3));
  return { meanUp: Math.max(1e-5, lsum / wsum), irr: irr.map((v) => v / isum), horizon };
}

const azU = (x, z) => Math.atan2(z, x + 1e-6) / (2 * Math.PI) + 0.5;
const frac = (v) => v - Math.floor(v);

export function createSkyPhoto(game, U) {
  const assets = game.assets;
  const metas = (assets && assets.available ? assets.skyKeys : []) || [];
  const day = metas.filter((m) => m.hour >= 0).sort((a, b) => a.hour - b.hour);
  const overcastMeta = metas.find((m) => m.hour < 0 && m.key === 'overcast') || metas.find((m) => m.hour < 0) || null;
  const all = overcastMeta ? day.concat([overcastMeta]) : day.slice();
  const isNightKey = (m) => m.hour < 2.5 || m.hour > 22.5;

  const st = new Map();   // key → { meta, tex, state: 'none'|'loading'|'ready', stats, grade, uSun }
  for (const m of all) {
    st.set(m.key, {
      meta: m, tex: null, state: 'none', stats: null, grade: GRADE[m.key] || NO_GRADE,
      uSun: frac(0.5 + (m.sunAzimuth || 0) / (2 * Math.PI)), elev: m.sunElevation || 0, night: isNightKey(m),
    });
  }
  let measurer = null;
  let budget = 3;
  let loads = 0, evictions = 0, misses = 0;
  const waiters = [];

  // live blend state (CPU mirror of the uniforms)
  const slot = [
    { e: null, w: 0, k: [0, 0, 0], rot: 0 },   // A
    { e: null, w: 0, k: [0, 0, 0], rot: 0 },   // B
    { e: null, w: 0, k: [0, 0, 0], rot: 0 },   // overcast
  ];
  const fogMix = [0, 0, 0, 0];
  const grade = [1, 0, 1, 0];   // CPU mirror of uPhotoGrade
  function applyGrade(out, r, g, b) {
    const L = r * LR + g * LG + b * LB;
    const sat = grade[0];
    const r0 = L * grade[2];
    const k = Math.pow(clamp(r0, 1e-4, 1), grade[1]) * Math.pow(Math.max(r0, 1), grade[3]);
    out.r = Math.max(L + (r - L) * sat, 0) * k; out.g = Math.max(L + (g - L) * sat, 0) * k; out.b = Math.max(L + (b - L) * sat, 0) * k;
    return out;
  }
  const wantList = [];
  let wantedCount = 0;
  const signature = { a: '', b: '', t: 0, o: 0 };

  function startLoad(e) {
    if (e.state !== 'none') return;
    e.state = 'loading';
    assets.sky(e.meta.key).then((tex) => {
      if (photo.disposed) return;
      if (!tex) { e.state = 'none'; e.failed = true; return; }
      e.tex = tex;
      try {
        game.renderer.initTexture(tex);              // upload now, not on the first frame that blends it in
        if (!e.stats) {
          if (!measurer) measurer = createMeasurer(game.renderer);
          const m = measurer.measure(tex, e.meta.maxValue || 1, CAP_MEDIANS_KEY[e.meta.key] || CAP_MEDIANS);
          e.stats = { ...digest(m.table), capRaw: m.capRaw, median: m.median };
        }
        e.state = 'ready';
        loads++;
        photo.active = true;
      } catch (err) {
        e.state = 'none'; e.failed = true;
      }
      flushWaiters();
    }, () => { e.state = 'none'; e.failed = true; flushWaiters(); });
  }
  function evict(e) {
    if (e.state !== 'ready') return;
    if (e.tex) e.tex.dispose();                      // GPU copy only; the decoded image stays in the asset cache
    e.state = 'none';
    evictions++;
  }
  function wanted(e) { for (let i = 0; i < wantedCount; i++) if (wantList[i] === e) return true; return false; }
  function want(e) {
    if (!e || e.failed || wanted(e) || wantedCount >= Math.max(budget, 1)) return;
    wantList[wantedCount++] = e;
  }
  function residentCount() { let n = 0; for (const e of st.values()) if (e.state !== 'none') n++; return n; }
  function settled() {
    for (let i = 0; i < wantedCount; i++) if (wantList[i].state !== 'ready') return false;
    return true;
  }
  function flushWaiters() {
    if (!settled()) return;
    while (waiters.length) waiters.pop()(true);
  }

  /** Keyframe pair + blend for an hour (windowed crossfades, the night key holds through the night). */
  const sched = { a: null, b: null, t: 0, next: null };
  function schedule(h) {
    const n = day.length;
    let i = n - 1;
    for (let k = 0; k < n; k++) if (day[k].hour <= h) i = k;
    if (h < day[0].hour) i = n - 1;
    const A = day[i], B = day[(i + 1) % n];
    let ha = A.hour, hb = B.hour, hh = h;
    if (hb <= ha) hb += 24;
    if (hh < ha) hh += 24;
    const len = hb - ha;
    let ws, we;
    if (isNightKey(A)) { ws = hb - Math.min(NIGHT_SPAN, len); we = hb; } else if (isNightKey(B)) { ws = ha; we = ha + Math.min(NIGHT_SPAN, len); } else { const m = DAY_FADE * len; ws = ha + (len - m) / 2; we = ws + m; }
    sched.a = st.get(A.key); sched.b = st.get(B.key);
    sched.t = smoothstep(ws, we, hh);
    sched.next = st.get(day[(i + 2) % n].key);
    return sched;
  }

  function warp(out, eP, eG, enabled) {
    if (!enabled || !(eP > 0.035)) { out.set(1, 1, 1, 1); return; }
    const s = smoothstep(0.5 * Math.PI / 180, 3 * Math.PI / 180, eG);
    let eT = clamp(eG, eP * 0.6, Math.min(eP * 1.6, HALF_PI - 0.05));
    eT = eP + (eT - eP) * s;
    out.set(eT, eP / eT, (HALF_PI - eP) / (HALF_PI - eT), eP);
  }

  function fillSlot(sl, e, w, target, uK, alignDir) {
    sl.e = e; sl.w = w;
    if (!e || !(w > 0) || e.state !== 'ready') { sl.w = 0; uK.value.set(0, 0, 0); sl.k[0] = sl.k[1] = sl.k[2] = 0; return; }
    const g = e.grade;
    const norm = (target / e.stats.meanUp) * g[3] * w;
    sl.k[0] = norm * g[0]; sl.k[1] = norm * g[1]; sl.k[2] = norm * g[2];
    const mv = e.meta.maxValue || 1;
    uK.value.set(sl.k[0] * mv, sl.k[1] * mv, sl.k[2] * mv);
    sl.rot = frac(e.uSun - azU(alignDir.x, alignDir.z));
  }

  const photo = {
    available: day.length >= 2,
    active: false,
    disposed: false,
    signature,

    setBudget(n) { budget = Math.max(2, n | 0); },

    update(s) {
      if (!photo.available) return;
      const h = s.hour;
      const sc = schedule(h);
      const cover = clamp01(s.cover);
      const wO = overcastMeta ? smoothstep(0.45, 0.97, cover) : 0;
      let wA = (1 - sc.t) * (1 - wO), wB = sc.t * (1 - wO), wOv = wO;
      let A = sc.a, B = sc.b;
      const O = overcastMeta ? st.get(overcastMeta.key) : null;

      // residency: what the blend needs now, then what it will need next
      wantedCount = 0;
      if (wA > 0) want(A);
      if (wB > 0) want(B);
      if (wOv > 0) want(O);
      if (sc.t > 0 && sc.t < 1) { want(A); want(B); }
      want(sc.t > 0 ? sc.next : B);
      if (s.prefetchOvercast) want(O);
      for (let i = 0; i < wantedCount; i++) startLoad(wantList[i]);
      if (residentCount() > budget) {
        for (const e of st.values()) if (e.state === 'ready' && !wanted(e) && e !== A && e !== B) { evict(e); if (residentCount() <= budget) break; }
      }

      // missing keys: hand their weight to whatever of the pair is resident
      const aOk = A.state === 'ready', bOk = B.state === 'ready', oOk = !!O && O.state === 'ready';
      if (!oOk && wOv > 0) { wA += wOv * (1 - sc.t); wB += wOv * sc.t; wOv = 0; misses++; }
      if (!aOk && wA > 0) { if (bOk) wB += wA; wA = 0; misses++; }
      if (!bOk && wB > 0) { if (aOk) wA += wB; wB = 0; misses++; }
      if (!aOk && !bOk) {
        // jump in time before the pair arrived: nearest resident day key stands in
        let best = null, bd = 1e9;
        for (const e of st.values()) {
          if (e.state !== 'ready' || e === O) continue;
          let d = Math.abs(e.meta.hour - h); d = Math.min(d, 24 - d);
          if (d < bd) { bd = d; best = e; }
        }
        if (best) { A = best; wA = 1 - wOv; } else if (oOk) { wOv = 1; }
      }
      const any = wA + wB + wOv > 0;
      photo.active = any;
      if (!any) return;

      const target = Math.max(1e-5, s.target);
      const sv = s.sunVector, mv = s.moonVector;
      fillSlot(slot[0], A, wA, target, U.uPhotoKA, A.night ? mv : sv);
      fillSlot(slot[1], B, wB, target, U.uPhotoKB, B.night ? mv : sv);
      fillSlot(slot[2], O, wOv, target, U.uPhotoKO, sv);
      U.uPhotoA.value = slot[0].w > 0 ? A.tex : null;
      U.uPhotoB.value = slot[1].w > 0 ? B.tex : null;
      U.uPhotoO.value = slot[2].w > 0 ? O.tex : null;
      U.uPhotoRot.value.set(slot[0].rot, slot[1].rot, slot[2].rot);
      U.uPhotoCap.value.set(slot[0].w > 0 ? A.stats.capRaw : 1e4, slot[1].w > 0 ? B.stats.capRaw : 1e4, slot[2].w > 0 ? O.stats.capRaw : 1e4);
      const eG = Math.asin(clamp(sv.y, -1, 1));
      warp(U.uPhotoWarpA.value, A.elev, eG, !A.night);
      warp(U.uPhotoWarpB.value, B.elev, eG, !B.night);
      if (O) warp(U.uPhotoWarpO.value, O.elev, eG, true);

      // fog bank: the whole dome dissolves into one luminous grey of the expected brightness
      const fog = clamp01(s.fog);
      fogMix[0] = target * 0.97; fogMix[1] = target * 1.0; fogMix[2] = target * 1.05; fogMix[3] = fog * 0.88;
      U.uPhotoFog.value.set(fogMix[0], fogMix[1], fogMix[2], fogMix[3]);
      U.uPhotoMisc.value.x = (1 - 0.95 * wO) * (1 - 0.9 * fog);
      let ws = 0, sat = 0, con = 0, hi = 0;
      for (let k = 0; k < 3; k++) { const sl = slot[k]; if (sl.w > 0) { const g = sl.e.grade; ws += sl.w; sat += g[4] * sl.w; con += g[5] * sl.w; hi += g[6] * sl.w; } }
      grade[0] = ws > 0 ? sat / ws : 1; grade[1] = ws > 0 ? con / ws - 1 : 0; grade[2] = 1 / target; grade[3] = ws > 0 ? hi / ws : 0;
      U.uPhotoGrade.value.set(grade[0], grade[1], grade[2], grade[3]);

      signature.a = A.meta.key; signature.b = B.meta.key;
      signature.t = wA + wB > 0 ? wB / (wA + wB) : 0; signature.o = wOv;
    },

    /** Same colour the dome shows at the horizon towards (dx, dz). */
    horizon(dx, dz, out) {
      const u = azU(dx, dz);
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 3; k++) {
        const sl = slot[k];
        if (!(sl.w > 0)) continue;
        const row = sl.e.stats.horizon;
        const x = frac(u + sl.rot) * NA - 0.5;
        const x0 = Math.floor(x), f = x - x0;
        const i0 = ((x0 % NA) + NA) % NA, i1 = (i0 + 1) % NA;
        r += sl.k[0] * (row[i0 * 3] + (row[i1 * 3] - row[i0 * 3]) * f);
        g += sl.k[1] * (row[i0 * 3 + 1] + (row[i1 * 3 + 1] - row[i0 * 3 + 1]) * f);
        b += sl.k[2] * (row[i0 * 3 + 2] + (row[i1 * 3 + 2] - row[i0 * 3 + 2]) * f);
      }
      applyGrade(out, r, g, b);
      const fa = fogMix[3];
      out.r += (fogMix[0] - out.r) * fa; out.g += (fogMix[1] - out.g) * fa; out.b += (fogMix[2] - out.b) * fa;
      return out;
    },

    irradiance(out) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 3; k++) {
        const sl = slot[k];
        if (!(sl.w > 0)) continue;
        const irr = sl.e.stats.irr;
        r += sl.k[0] * irr[0]; g += sl.k[1] * irr[1]; b += sl.k[2] * irr[2];
      }
      applyGrade(out, r, g, b);
      const fa = fogMix[3];
      out.r += (fogMix[0] - out.r) * fa; out.g += (fogMix[1] - out.g) * fa; out.b += (fogMix[2] - out.b) * fa;
      return out;
    },

    ready(timeoutMs = 8000) {
      if (!photo.available || settled()) return Promise.resolve(photo.active);
      return new Promise((resolve) => {
        const t = setTimeout(() => { const i = waiters.indexOf(fn); if (i >= 0) waiters.splice(i, 1); resolve(false); }, timeoutMs);
        const fn = (v) => { clearTimeout(t); resolve(v); };
        waiters.push(fn);
      });
    },

    stats() {
      const resident = [];
      for (const e of st.values()) if (e.state === 'ready') resident.push(e.meta.key);
      return {
        resident, loads, evictions, misses, budget,
        weights: { [slot[0].e ? slot[0].e.meta.key : '-']: +slot[0].w.toFixed(3), [slot[1].e ? slot[1].e.meta.key + ' ' : '- ']: +slot[1].w.toFixed(3), overcast: +slot[2].w.toFixed(3) },
        medians: Object.fromEntries([...st.values()].filter((e) => e.stats).map((e) => [e.meta.key, +e.stats.meanUp.toFixed(3)])),
      };
    },

    dispose() {
      photo.disposed = true;
      for (const e of st.values()) evict(e);
      if (measurer) { measurer.dispose(); measurer = null; }
      U.uPhotoA.value = U.uPhotoB.value = U.uPhotoO.value = null;
      while (waiters.length) waiters.pop()(false);
      photo.active = false;
    },
  };
  return photo;
}
