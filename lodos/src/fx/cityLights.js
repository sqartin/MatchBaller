// cityLights — "clustered fake lights": street lamps, shop / sign spill, traffic-light glow and vehicle headlights that
// really light the city at night, for every lit material, with no three.js lights and no shadows. Owned by sky.js
// (sky.cityLights), installed scene-wide like skyAtmo.js.
//
// How it works
//   CPU (update every frame, re-selection + binning every few frames or when the camera jumps):
//     · providers (props.js: lamps, lit posters / billboards, traffic lights; addStaticGroup(): buildings / landmarks;
//       built in: vehicle headlights + brake lights from game.vehicles) push candidate lights around a focus point
//       ~25 m ahead of the camera;
//     · the best quality.cityLights (16 potato … 64 high) are kept (nearest to the focus, the player's car first) and
//       written to a tiny float texture (cityLightTex, 64 × 3: position + 1/r², colour × intensity + spot cos outer,
//       spot direction + cos inner);
//     · a 32 × 32 grid of 8 m cells around the focus lists, per cell, the 4 (8 on high) lights that reach it the most
//       (cityGridTex, RGBA32F, 4 light indices per texel, −1 = none).
//   GPU (one patch of three's lights_fragment_end, so MeshStandard / Physical / Lambert / Phong / Toon and every
//   onBeforeCompile material built on them get it): the fragment's world position picks its cell, ≤ 4 / 8 lights
//   are evaluated with the material's OWN direct-light BRDF (RE_Direct: diffuse + specular, so wet glossy roads and
//   car paint get real highlights) with a windowed inverse-square falloff and an optional spot cone. Day time costs
//   one uniform branch (cityGrid.w = 0).
//   Wet-road streaks: a material that #defines CITY_WET_STREAK (the terrain, which also provides tWet / tPuddle) adds
//   the long vertical reflections of the first cityParams.y lights (sorted by distance to the focus) when it rains.
//
// API
//   installCityLights()                        idempotent; patch the chunks + add the uniforms (sky calls it)
//   createCityLights(game) → cl                 (sky.cityLights)
//     cl.update(dt)                             call once per frame after the camera moved (sky.lateUpdate does)
//     cl.addProvider(fn(cl, x, z, R))           fn pushes lights within R metres of (x, z) with cl.point / cl.spot;
//                                               called on every re-selection (~every 4th frame). Returns a remover.
//     cl.point(x, y, z, r, g, b, radius)        candidate point light (rgb = linear colour × intensity, scene units)
//     cl.spot(x, y, z, r, g, b, radius, dx, dy, dz, cosOuter, cosInner)   candidate spot light (d = unit, world)
//     cl.addStaticGroup(Float32Array [x, y, z, r, g, b, radius] × n) → handle   static emitters (neon, shop windows,
//                                               floodlights) indexed in 64 m buckets; cl.removeStaticGroup(handle)
//     cl.level                                   0..1 how "on" the street lighting is (dusk → night, darker in rain)
//     cl.setEnabled(bool)                        A/B switch (false = nothing evaluated);  cl.describe() debug list
//     cl.stats { lights, candidates, statics, rebins, cellsUsed, maxPerCell }
//     cl.dispose()
//   Shader side (for hand-written ShaderMaterials only — built-in materials get everything automatically):
//     CITY_LIGHTS_PARS (uniform declarations) and cityLightsDiffuse(vec3 worldPos, vec3 worldNormal) → vec3 irradiance
//     (Lambert, no specular), plus cityLightUniforms() → the uniform objects to merge into material.uniforms.
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/util.js';

export const CITY_GRID = 32;          // cells per side
export const CITY_CELL = 8;           // metres
const MAXL = 64;                      // light texture width
const MAX_CAND = 768;
const BUCKET = 64;                    // static-group bucket size (m)
const REBIN_FRAMES = 4;
const FALLOFF = 18;                   // 1 / (1 + FALLOFF · d² / r²): inverse-square-ish core scaled to the radius, windowed to 0 at r

/** DataTexture whose clone() is itself: three clones texture uniforms per program, this keeps ONE shared texture. */
class SharedTexture extends THREE.DataTexture {
  clone() { return this; }
}
function makeTex(w, h) {
  const t = new SharedTexture(new Float32Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = THREE.NearestFilter; t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.flipY = false;
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}
const lightTex = makeTex(MAXL, 3);
const gridTex = makeTex(CITY_GRID * 2, CITY_GRID);
gridTex.image.data.fill(-1);

const v4 = (x = 0, y = 0, z = 0, w = 0) => ({ x, y, z, w });
/** Shared uniform values: grid = (origin x, origin z, 1 / cell, enabled); params = (lights per pixel 1..8, streak lights, streak gain,
 *  distance beyond which painted light quads take over, 0 = system off). */
export const CITY = { grid: v4(), params: v4(4, 0, 0, 0), lightTex, gridTex };
const UNIFORM_NAMES = { cityGrid: 'grid', cityParams: 'params' };
export function cityLightUniforms() {
  return { cityGrid: { value: CITY.grid }, cityParams: { value: CITY.params }, cityLightTex: { value: lightTex }, cityGridTex: { value: gridTex } };
}

export const CITY_LIGHTS_PARS = /* glsl */`
uniform vec4 cityGrid;
uniform vec4 cityParams;
uniform highp sampler2D cityLightTex;
uniform highp sampler2D cityGridTex;
#define CITY_GRID ${CITY_GRID}
#define CITY_FALLOFF ${FALLOFF.toFixed(4)}
// Lambert irradiance of the city lights at a world position (for ShaderMaterials that do their own lighting)
vec3 cityLightsDiffuse( vec3 wp, vec3 wn ) {
	vec3 acc = vec3( 0.0 );
	if ( cityGrid.w < 0.5 ) return acc;
	vec2 g = ( wp.xz - cityGrid.xy ) * cityGrid.z;
	if ( g.x < 0.0 || g.y < 0.0 || g.x >= float( CITY_GRID ) || g.y >= float( CITY_GRID ) ) return acc;
	ivec2 c = ivec2( g );
	for ( int s = 0; s < 2; s ++ ) {
		if ( float( s * 4 ) >= cityParams.x ) break;
		vec4 ids = texelFetch( cityGridTex, ivec2( c.x + s * CITY_GRID, c.y ), 0 );
		for ( int k = 0; k < 4; k ++ ) {
			float id = ids[ k ];
			if ( id < 0.0 || float( s * 4 + k ) >= cityParams.x ) break;
			int li = int( id + 0.5 );
			vec4 P = texelFetch( cityLightTex, ivec2( li, 0 ), 0 );
			vec3 L = P.xyz - wp;
			float d2 = max( dot( L, L ), 1e-4 );
			float x = d2 * P.w;
			if ( x >= 1.0 ) continue;
			vec4 C = texelFetch( cityLightTex, ivec2( li, 1 ), 0 );
			vec3 ld = L * inversesqrt( d2 );
			float a = ( 1.0 - x ); a *= a; a /= 1.0 + d2 * P.w * CITY_FALLOFF;
			if ( C.w > -1.5 ) { vec4 S = texelFetch( cityLightTex, ivec2( li, 2 ), 0 ); a *= smoothstep( C.w, S.w, dot( -ld, S.xyz ) ); }
			acc += C.rgb * ( a * max( dot( wn, ld ), 0.0 ) );
		}
	}
	return acc;
}
`;

// evaluated at the top of lights_fragment_end with the material's own RE_Direct
const CITY_LIGHTS_FRAGMENT = /* glsl */`
#if defined( RE_Direct )
if ( cityGrid.w > 0.5 ) {
	vec3 clW = ( geometryPosition - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
	vec2 clG = ( clW.xz - cityGrid.xy ) * cityGrid.z;
	if ( clG.x >= 0.0 && clG.y >= 0.0 && clG.x < float( CITY_GRID ) && clG.y < float( CITY_GRID ) ) {
		ivec2 clC = ivec2( clG );
		mat3 clV = mat3( viewMatrix );
		for ( int clS = 0; clS < 2; clS ++ ) {
			if ( float( clS * 4 ) >= cityParams.x ) break;
			vec4 clIds = texelFetch( cityGridTex, ivec2( clC.x + clS * CITY_GRID, clC.y ), 0 );
			for ( int clK = 0; clK < 4; clK ++ ) {
				float clId = clIds[ clK ];
				if ( clId < 0.0 || float( clS * 4 + clK ) >= cityParams.x ) break;
				int clI = int( clId + 0.5 );
				vec4 clP = texelFetch( cityLightTex, ivec2( clI, 0 ), 0 );
				vec3 clL = clP.xyz - clW;
				float clD2 = max( dot( clL, clL ), 1e-4 );
				float clX = clD2 * clP.w;
				if ( clX >= 1.0 ) continue;
				vec4 clCo = texelFetch( cityLightTex, ivec2( clI, 1 ), 0 );
				vec3 clDir = clL * inversesqrt( clD2 );
				float clA = 1.0 - clX; clA *= clA; clA /= 1.0 + clD2 * clP.w * CITY_FALLOFF;
				if ( clCo.w > -1.5 ) {
					vec4 clSp = texelFetch( cityLightTex, ivec2( clI, 2 ), 0 );
					clA *= smoothstep( clCo.w, clSp.w, dot( -clDir, clSp.xyz ) );
				}
				directLight.direction = normalize( clV * clDir );
				directLight.color = clCo.rgb * clA;
				directLight.visible = true;
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
			}
		}
	}
	#ifdef CITY_WET_STREAK
	// long vertical reflections of the nearest lights on wet ground (terrain only: tWet / tPuddle come from its map chunk)
	if ( cityParams.y > 0.5 && tWet > 0.02 ) {
		vec3 clVw = normalize( cameraPosition - clW );
		vec3 clRm = vec3( - clVw.x, clVw.y, - clVw.z );
		vec2 clRh = clRm.xz * inversesqrt( max( dot( clRm.xz, clRm.xz ), 1e-6 ) );
		float clSharp = mix( 1500.0, 5000.0, tPuddle );
		vec3 clSum = vec3( 0.0 );
		for ( int i = 0; i < 16; i ++ ) {
			if ( float( i ) >= cityParams.y ) break;
			vec4 clP = texelFetch( cityLightTex, ivec2( i, 0 ), 0 );
			vec3 clL = clP.xyz - clW;
			float clD = length( clL );
			vec3 clLd = clL / max( clD, 1e-3 );
			vec2 clLh = clLd.xz * inversesqrt( max( dot( clLd.xz, clLd.xz ), 1e-6 ) );
			float clAw = 1.0 - dot( clLh, clRh );
			if ( clAw > 0.0035 ) continue;
			float clDy = clLd.y - clRm.y;
			// azimuth lobe windowed to exactly 0 at the cut-off (no hard edge), long in elevation = vertical streak
			float clLobe = exp2( - clAw * clSharp - clDy * clDy * 40.0 ) * ( 1.0 - clAw / 0.0035 );
			vec4 clCo = texelFetch( cityLightTex, ivec2( i, 1 ), 0 );
			clCo.rgb *= min( 1.0, 12.0 / max( max( clCo.r, clCo.g ), 1e-3 ) );
			if ( clCo.w > -1.5 ) {
				vec4 clSp = texelFetch( cityLightTex, ivec2( i, 2 ), 0 );
				clLobe *= smoothstep( clCo.w, clSp.w, dot( -clLd, clSp.xyz ) );
			}
			clSum += clCo.rgb * clLobe / ( 1.0 + clD * clD * 0.002 );
		}
		reflectedLight.directSpecular += clSum * ( cityParams.z * tWet * ( 0.35 + 0.65 * tPuddle ) );
	}
	#endif
}
#endif
`;

let installed = false;
/** Patch the light chunks and the ShaderLib uniforms once. Safe to call many times. */
export function installCityLights() {
  if (installed) return true;
  installed = true;
  const C = THREE.ShaderChunk;
  if (typeof C.lights_fragment_end !== 'string' || typeof C.lights_pars_begin !== 'string') return false;
  C.lights_pars_begin = CITY_LIGHTS_PARS + C.lights_pars_begin;
  C.lights_fragment_end = CITY_LIGHTS_FRAGMENT + C.lights_fragment_end;
  const add = (u) => {
    if (!u || typeof u !== 'object') return;
    for (const n in UNIFORM_NAMES) u[n] = { value: CITY[UNIFORM_NAMES[n]] };
    u.cityLightTex = { value: lightTex }; u.cityGridTex = { value: gridTex };
  };
  for (const k in THREE.ShaderLib) add(THREE.ShaderLib[k] && THREE.ShaderLib[k].uniforms);
  add(THREE.UniformsLib.lights);
  return true;
}

// ------------------------------------------------------------------------------------------------ CPU side
const HEAD = { r: 1.0, g: 0.9, b: 0.74, i: 55, radius: 34, cosO: Math.cos(33 * Math.PI / 180), cosI: Math.cos(10 * Math.PI / 180) };

export function createCityLights(game) {
  // candidate pool (struct of arrays)
  const cP = new Float32Array(MAX_CAND * 4), cC = new Float32Array(MAX_CAND * 4), cS = new Float32Array(MAX_CAND * 4);
  const cScore = new Float32Array(MAX_CAND), cDyn = new Array(MAX_CAND).fill(null), cKind = new Uint8Array(MAX_CAND);
  const keys = new Float64Array(MAX_CAND);
  let nCand = 0;
  // selected lights
  const sel = new Int32Array(MAXL), selDyn = new Array(MAXL).fill(null), selKind = new Uint8Array(MAXL), selFade = new Float32Array(MAXL);
  let nSel = 0;
  // grid binning scratch
  const NC = CITY_GRID * CITY_GRID;
  const cellN = new Uint8Array(NC), cellId = new Int16Array(NC * 8), cellW = new Float32Array(NC * 8);
  const providers = [];
  const statics = new Map();         // bucket key → [group, ...]
  const groups = new Set();
  let enabled = true, frame = 0, lastBin = -99, binX = 1e9, binZ = 1e9, gatherX = 0, gatherZ = 0, gatherR = 120, anyDyn = false;
  let focusX = 0, focusZ = 0, camX = 0, camZ = 0;
  const _fwd = new THREE.Vector3();

  const q = () => game.quality || {};
  const maxLights = () => clamp(q().cityLights ?? 32, 0, MAXL) | 0;

  function push(x, y, z, r, g, b, radius, sx, sy, sz, cosO, cosI, dyn, kind) {
    if (nCand >= MAX_CAND || !(radius > 0.5)) return -1;
    const dx = x - camX, dz = z - camZ;
    if (dx * dx + dz * dz > (gatherR + radius) * (gatherR + radius)) return -1;
    // inside the grid at all?
    const hw = CITY_GRID * CITY_CELL * 0.5;
    if (Math.abs(x - focusX) > hw + radius || Math.abs(z - focusZ) > hw + radius) return -1;
    const i = nCand++, o = i * 4;
    cP[o] = x; cP[o + 1] = y; cP[o + 2] = z; cP[o + 3] = radius;
    cC[o] = r; cC[o + 1] = g; cC[o + 2] = b; cC[o + 3] = cosO;
    cS[o] = sx; cS[o + 1] = sy; cS[o + 2] = sz; cS[o + 3] = cosI;
    const fx = x - focusX, fz = z - focusZ;
    const lum = Math.max(r, g, b);
    // nearest to the focus first; strong / large lights reach further; the player's car always wins
    cScore[i] = Math.sqrt(fx * fx + fz * fz) - radius * 0.35 - Math.min(lum, 20) * 0.4 - (kind === 9 ? 1e4 : 0);
    cDyn[i] = dyn || null; cKind[i] = kind | 0;
    return i;
  }
  const cl = {
    level: 0,
    stats: { lights: 0, candidates: 0, statics: 0, rebins: 0, cellsUsed: 0, maxPerCell: 0 },
    point(x, y, z, r, g, b, radius) { return push(x, y, z, r, g, b, radius, 0, -1, 0, -2, 1, null, 0); },
    spot(x, y, z, r, g, b, radius, dx, dy, dz, cosO, cosI) { return push(x, y, z, r, g, b, radius, dx, dy, dz, cosO, cosI, null, 0); },
    addProvider(fn) { if (typeof fn === 'function') providers.push(fn); lastBin = -99; return () => { const i = providers.indexOf(fn); if (i >= 0) providers.splice(i, 1); }; },
    addStaticGroup(data) {
      if (!data || data.length < 7) return null;
      const g = { data, buckets: [] };
      for (let o = 0; o + 6 < data.length; o += 7) {
        const k = bucketKey(data[o], data[o + 2]);
        let list = statics.get(k); if (!list) { list = []; statics.set(k, list); }
        if (list[list.length - 1] !== g) { list.push(g); g.buckets.push(k); }
      }
      groups.add(g); cl.stats.statics += data.length / 7 | 0; lastBin = -99;
      return g;
    },
    removeStaticGroup(g) {
      if (!g || !groups.has(g)) return;
      for (const k of g.buckets) { const list = statics.get(k); if (!list) continue; const i = list.indexOf(g); if (i >= 0) list.splice(i, 1); if (!list.length) statics.delete(k); }
      groups.delete(g); cl.stats.statics -= g.data.length / 7 | 0; lastBin = -99;
    },
    /** Debug (allocates): the selected lights { x, y, z, r, g, b, radius, kind (0 static, 1 headlight, 2 tail, 9 player car) }. */
    describe() {
      const L = lightTex.image.data, out = [];
      for (let s = 0; s < nSel; s++) out.push({ x: +L[s * 4].toFixed(1), y: +L[s * 4 + 1].toFixed(1), z: +L[s * 4 + 2].toFixed(1), r: +L[(MAXL + s) * 4].toFixed(2), g: +L[(MAXL + s) * 4 + 1].toFixed(2), b: +L[(MAXL + s) * 4 + 2].toFixed(2), radius: +(1 / Math.sqrt(L[s * 4 + 3])).toFixed(1), kind: selKind[s] });
      return out;
    },
    setEnabled(on) { enabled = !!on; lastBin = -99; if (!enabled) CITY.grid.w = 0; },
    update,
    dispose() { providers.length = 0; statics.clear(); groups.clear(); CITY.grid.w = 0; },
  };
  const bucketKey = (x, z) => (Math.floor(x / BUCKET) + 4096) * 8192 + (Math.floor(z / BUCKET) + 4096);

  function gatherStatics() {
    const r = gatherR + 20;
    const bx0 = Math.floor((camX - r) / BUCKET), bx1 = Math.floor((camX + r) / BUCKET);
    const bz0 = Math.floor((camZ - r) / BUCKET), bz1 = Math.floor((camZ + r) / BUCKET);
    for (let bx = bx0; bx <= bx1; bx++) for (let bz = bz0; bz <= bz1; bz++) {
      const list = statics.get((bx + 4096) * 8192 + (bz + 4096)); if (!list) continue;
      for (let g = 0; g < list.length; g++) {
        const d = list[g].data;
        for (let o = 0; o + 6 < d.length; o += 7) {
          const x = d[o], z = d[o + 2];
          if (Math.floor(x / BUCKET) !== bx || Math.floor(z / BUCKET) !== bz) continue;
          push(x, d[o + 1], z, d[o + 3] * cl.level, d[o + 4] * cl.level, d[o + 5] * cl.level, d[o + 6], 0, -1, 0, -2, 1, null, 0);
        }
      }
    }
  }

  // vehicle lights (dynamic: re-posed every frame between re-selections)
  const vehicleOn = (v, night) => {
    const L = v.lights; if (!L || !v.alive) return false;
    return L.headlights === true || (L.headlights === 'auto' && v.engineOn && night > 0.4);
  };
  function gatherVehicles(night) {
    const vs = game.vehicles; const list = vs && !vs.isStub && vs.list; if (!list) return;
    const pv = game.player && !game.player.isStub ? game.player.vehicle : null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i]; if (!v || !v.position || !vehicleOn(v, night)) continue;
      const kind = v === pv ? 9 : 1;
      if (push(v.position.x, v.position.y + 0.7, v.position.z, 0, 0, 0, HEAD.radius, 0, 0, 1, HEAD.cosO, HEAD.cosI, v, kind) >= 0) poseCand(nCand - 1, v);
      // brake / tail glow (small, red) only close to the camera
      const dx = v.position.x - camX, dz = v.position.z - camZ;
      if (dx * dx + dz * dz < 45 * 45 && push(v.position.x, v.position.y + 0.7, v.position.z, 0, 0, 0, 6, 0, 0, -1, -2, 1, v, 2) >= 0) poseCand(nCand - 1, v);
    }
  }
  function poseVehicle(v, kind, P, C, S, o) {
    const f = v.forward && v.forward.lengthSq() > 0.5 ? v.forward : _fwd.set(Math.sin(v.yaw || 0), 0, Math.cos(v.yaw || 0));
    const half = (v.def && v.def.length ? v.def.length : 4.4) * 0.5;
    const p = v.position;
    if (kind === 2) {
      P[o] = p.x - f.x * (half + 0.3); P[o + 1] = p.y + 0.75; P[o + 2] = p.z - f.z * (half + 0.3);
      const brake = v.lights && v.lights.brake ? 1 : 0.15;
      C[o] = 1.2 * brake; C[o + 1] = 0.06 * brake; C[o + 2] = 0.04 * brake; C[o + 3] = -2;
      S[o] = 0; S[o + 1] = -1; S[o + 2] = 0; S[o + 3] = 1;
    } else {
      P[o] = p.x + f.x * (half - 0.1); P[o + 1] = p.y + 0.72; P[o + 2] = p.z + f.z * (half - 0.1);
      let dx = f.x, dy = f.y - 0.12, dz = f.z; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      C[o] = HEAD.r * HEAD.i; C[o + 1] = HEAD.g * HEAD.i; C[o + 2] = HEAD.b * HEAD.i; C[o + 3] = HEAD.cosO;
      S[o] = dx; S[o + 1] = dy; S[o + 2] = dz; S[o + 3] = HEAD.cosI;
    }
  }
  function poseCand(i, v) { poseVehicle(v, cKind[i] === 2 ? 2 : 1, cP, cC, cS, i * 4); cP[i * 4 + 3] = cKind[i] === 2 ? 5 : HEAD.radius; }

  // ---------------------------------------------------------------- selection + binning
  function rebin() {
    nCand = 0;
    const night = game.sky ? game.sky.nightFactor || 0 : 0;
    for (let p = 0; p < providers.length; p++) { try { providers[p](cl, camX, camZ, gatherR); } catch (err) { /* a provider must never break the frame */ } }
    if (statics.size) gatherStatics();
    gatherVehicles(night);
    cl.stats.candidates = nCand;
    // keep the best N (score ascending; index packed in the low bits so a plain numeric sort works)
    const N = Math.min(maxLights(), nCand);
    for (let i = 0; i < nCand; i++) keys[i] = Math.floor((cScore[i] + 20000) * 64) * 1024 + i;
    const sub = keys.subarray(0, nCand); sub.sort();
    nSel = N;
    const cut = N < nCand ? cScore[sub[N] % 1024] : Infinity;
    const L = lightTex.image.data;
    anyDyn = false;
    for (let s = 0; s < N; s++) {
      const i = sub[s] % 1024;
      sel[s] = i; selDyn[s] = cDyn[i]; selKind[s] = cKind[i]; if (cDyn[i]) anyDyn = true;
      // fade the last few chosen lights so a light entering / leaving the set does not pop
      const sc = cScore[i];
      selFade[s] = cut === Infinity ? 1 : smoothstep(cut, cut - 18, sc);
      const dx = cP[i * 4] - camX, dz = cP[i * 4 + 2] - camZ;
      selFade[s] *= 1 - smoothstep(gatherR * 0.8, gatherR, Math.sqrt(dx * dx + dz * dz));
      writeLight(s, i, L);
    }
    for (let s = N; s < MAXL; s++) { const o = s * 4; L[o] = L[o + 1] = L[o + 2] = 0; L[o + 3] = 1e6; }
    lightTex.needsUpdate = true;
    // grid around the focus
    const ox = (Math.floor(focusX / CITY_CELL) - CITY_GRID / 2) * CITY_CELL, oz = (Math.floor(focusZ / CITY_CELL) - CITY_GRID / 2) * CITY_CELL;
    const slots = clamp((q().cityLightSlots ?? 4) | 0, 1, 8);
    cellN.fill(0);
    for (let s = 0; s < N; s++) {
      const i = sel[s], o = i * 4;
      const x = cP[o], z = cP[o + 2];
      const dyn = selDyn[s] ? 5 : 0;
      const r = cP[o + 3] + dyn, r2 = r * r;
      const lum = Math.max(cC[o], cC[o + 1], cC[o + 2]) * selFade[s];
      if (lum < 1e-3) continue;
      const c0x = Math.max(0, Math.floor((x - r - ox) / CITY_CELL)), c1x = Math.min(CITY_GRID - 1, Math.floor((x + r - ox) / CITY_CELL));
      const c0z = Math.max(0, Math.floor((z - r - oz) / CITY_CELL)), c1z = Math.min(CITY_GRID - 1, Math.floor((z + r - oz) / CITY_CELL));
      for (let cz = c0z; cz <= c1z; cz++) {
        const z0 = oz + cz * CITY_CELL, ddz = z < z0 ? z0 - z : z > z0 + CITY_CELL ? z - z0 - CITY_CELL : 0;
        for (let cx = c0x; cx <= c1x; cx++) {
          const x0 = ox + cx * CITY_CELL, ddx = x < x0 ? x0 - x : x > x0 + CITY_CELL ? x - x0 - CITY_CELL : 0;
          const d2 = ddx * ddx + ddz * ddz + 9;           // ~3 m below the light: the nearest ground point
          if (d2 >= r2) continue;
          const win = 1 - d2 / r2;
          const w = lum * win * win / (1 + d2 / r2 * FALLOFF) + (selKind[s] === 9 ? 100 : 0);
          insertCell(cz * CITY_GRID + cx, s, w, slots);
        }
      }
    }
    const G = gridTex.image.data;
    let used = 0, mx = 0;
    for (let c = 0; c < NC; c++) {
      const n = cellN[c]; if (n) used++; if (n > mx) mx = n;
      const cx = c % CITY_GRID, cz = (c - cx) / CITY_GRID;
      const a = (cz * CITY_GRID * 2 + cx) * 4, b = a + CITY_GRID * 4;
      for (let k = 0; k < 4; k++) { G[a + k] = k < n ? cellId[c * 8 + k] : -1; G[b + k] = k + 4 < n ? cellId[c * 8 + k + 4] : -1; }
    }
    gridTex.needsUpdate = true;
    cl.stats.cellsUsed = used; cl.stats.maxPerCell = mx; cl.stats.lights = N; cl.stats.rebins++;
    CITY.grid.x = ox; CITY.grid.y = oz; CITY.grid.z = 1 / CITY_CELL;
    CITY.params.x = slots;
    binX = camX; binZ = camZ; lastBin = frame;
  }
  function insertCell(c, s, w, slots) {
    let n = cellN[c];
    const base = c * 8;
    if (n === slots && w <= cellW[base + n - 1]) return;
    let k = n < slots ? n : slots - 1;
    while (k > 0 && cellW[base + k - 1] < w) { cellW[base + k] = cellW[base + k - 1]; cellId[base + k] = cellId[base + k - 1]; k--; }
    cellW[base + k] = w; cellId[base + k] = s;
    if (n < slots) cellN[c] = n + 1;
  }
  function writeLight(s, i, L) {
    const o = s * 4, ci = i * 4, f = selFade[s];
    L[o] = cP[ci]; L[o + 1] = cP[ci + 1]; L[o + 2] = cP[ci + 2]; L[o + 3] = 1 / (cP[ci + 3] * cP[ci + 3]);
    const o1 = (MAXL + s) * 4;
    L[o1] = cC[ci] * f; L[o1 + 1] = cC[ci + 1] * f; L[o1 + 2] = cC[ci + 2] * f; L[o1 + 3] = cC[ci + 3];
    const o2 = (MAXL * 2 + s) * 4;
    L[o2] = cS[ci]; L[o2 + 1] = cS[ci + 1]; L[o2 + 2] = cS[ci + 2]; L[o2 + 3] = cS[ci + 3];
  }
  /** Between re-selections: re-pose the selected vehicle lights (they move every frame). */
  function refreshDynamic() {
    if (!anyDyn) return;
    const L = lightTex.image.data;
    const night = game.sky ? game.sky.nightFactor || 0 : 0;
    for (let s = 0; s < nSel; s++) {
      const v = selDyn[s]; if (!v) continue;
      const i = sel[s];
      if (!v.position || !vehicleOn(v, night)) { cC[i * 4] = cC[i * 4 + 1] = cC[i * 4 + 2] = 0; } else poseCand(i, v);
      writeLight(s, i, L);
    }
    lightTex.needsUpdate = true;
  }

  function update() {
    frame++;
    const sky = game.sky;
    const night = sky ? sky.nightFactor || 0 : 0;
    const murk = sky && sky.atmosphere ? clamp((sky.rain || 0) * 0.6, 0, 0.6) : 0;
    // lamps switch on through dusk (with the props' glow: smoothstep(0.3, 0.62, night)), earlier under rain
    cl.level = smoothstep(0.18 - murk * 0.3, 0.6, night + murk * 0.25);
    if (!enabled || maxLights() <= 0 || cl.level <= 0.004) { CITY.grid.w = 0; CITY.params.w = 0; nSel = 0; cl.stats.lights = 0; return; }
    const cam = game.camera;
    const e = cam.matrixWorld.elements;
    let fx = -e[8], fz = -e[10]; const fl = Math.hypot(fx, fz);
    if (fl > 0.05) { fx /= fl; fz /= fl; } else { fx = 0; fz = 0; }
    camX = cam.position.x; camZ = cam.position.z;
    gatherR = q().cityLightRange || 120;
    const ahead = Math.min(28, CITY_GRID * CITY_CELL * 0.5 - 40);
    focusX = camX + fx * ahead; focusZ = camZ + fz * ahead;
    const moved = (camX - binX) * (camX - binX) + (camZ - binZ) * (camZ - binZ);
    if (frame - lastBin >= REBIN_FRAMES || moved > 36) rebin();
    else refreshDynamic();
    CITY.grid.w = nSel > 0 ? 1 : 0;
    const wet = sky ? sky.wetness || 0 : 0;
    CITY.params.y = wet > 0.05 ? Math.min(nSel, q().cityStreaks ?? 8) : 0;
    CITY.params.z = 0.35;
    CITY.params.w = 45;        // painted headlight quads (vehicleModelMaterials beamMaterial) fade in beyond this distance
  }
  // gatherX / gatherZ kept for debugging tools
  void gatherX; void gatherZ;
  return cl;
}
