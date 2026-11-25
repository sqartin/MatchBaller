// Ocean: one flat disc at sea level that is re-centred on the camera inside the vertex shader (64 m snaps, world-space
// wave coordinates, so nothing swims). All detail is per-pixel: layered scrolling slope maps, fresnel blend of deep teal
// water and the analytic sky, sun / moon glitter path, foam flecks, optional shallow-water tint + shore foam baked
// from the world's depth queries, and a fog fade (radial distance) that lands exactly on the sky dome's horizon colour
// (incl. the dome's horizon haze band, skyDome.js skyHaze()).
// Wave 3: depth-graded colour (dark channel → turquoise over sand → sandy bottom in the last half metre, so a strait
// reads as a deep blue channel between bright shallows), breaker lines rolling in over the shelf (detail ≥ 1), night
// city glow (skyDome.js cityGlow) in the reflection and the horizon fade, a 384² shore map on detail 2.
//
// API
//   createOcean({ skyUniforms, waveTex, level = -0.5, detail }) → ocean
//   ocean.mesh                       THREE.Mesh (opaque, depth-tested, drawn after the city so early-z rejects hidden water)
//   ocean.uniforms                   own uniforms (uWaveOff1/2, uOcean, uWaterDeep, uWaterShallow, uFoamColor, uLightDir,
//                                    uGlitter, uFogRange, uCloudRefl, uShoreRect, uWash)
//   ocean.setDetail(0|1|2)           shader tier (game.quality.oceanDetail)
//   ocean.setPhoto(bool)             reflect / fade into the photographic sky (skyPhoto.js) instead of the analytic one
//   ocean.bakeShore(world)           builds the shore-depth map from world.isSea / waterDepthAt / groundAt (falls back to
//                                    isWater / heightAt); returns bool
//   ocean.advance(dt, wind, chop)    scrolls the wave layers (wrapped offsets; no precision drift)
//   ocean.dispose()
import * as THREE from 'three';
import { SKY_GLSL } from './skyDome.js';

const SNAP = 64;
const RADIUS = 2380;          // stays inside the 2500 m camera far plane
const SHORE_SIZE = 256;
const SHORE_SIZE_HIGH = 384;  // detail 2: sharper shallows / breaker lines along narrow water (the strait)
const SHORE_MIN = -2, SHORE_MAX = 8;   // metres of water depth encoded in the shore map (negative = dry land)

const VERT = /* glsl */`
uniform float uLevel;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vec2 snap = floor(cameraPosition.xz / ${SNAP.toFixed(1)} + 0.5) * ${SNAP.toFixed(1)};
  vec3 wp = vec3(position.x + snap.x, uLevel, position.z + snap.y);
  vWorld = wp;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vDepth = length(mv.xyz);   // radial: the same fog distance as skyAtmo.js
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */`
${SKY_GLSL}
uniform sampler2D uWaves;
uniform vec4 uWaveOff1;    // xy layer 1 scroll, zw layer 2 scroll
uniform vec4 uWaveOff2;    // xy layer 3 scroll, zw layer 4 scroll
uniform vec4 uOcean;       // x chop (slope scale), y foam threshold, z rain 0..1, w unused
uniform vec3 uWaterDeep;
uniform vec3 uWaterShallow;
uniform vec3 uFoamColor;
uniform vec3 uLightDir;    // towards the glitter source (true sun or moon)
uniform vec3 uGlitter;
uniform vec2 uFogRange;
uniform vec4 uCloudRefl;   // rgb mean cloud colour, a amount reflected
#ifdef USE_SHORE
uniform sampler2D uShore;
uniform vec4 uShoreRect;   // minX, minZ, 1/width, 1/depth
uniform float uWash;       // wrapped phase of the swash animation
#endif
varying vec3 vWorld;
varying float vDepth;

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec2 p = vWorld.xz;
  float nearK = 1.0 - smoothstep(30.0, 260.0, dist);

  // ---- layered slopes (each layer is the same tile at another scale / heading)
  vec4 w2 = texture2D(uWaves, vec2(p.y, -p.x) * 0.031 + uWaveOff1.zw);
  vec4 w3 = texture2D(uWaves, vec2(-p.x, -p.y) * 0.113 + uWaveOff2.xy);
  vec2 slope = vec2(-(w2.y - 0.5), w2.x - 0.5) * 0.85 - (w3.xy - 0.5) * (0.35 + 0.55 * nearK);
  float height = w2.z * 0.6 + w3.z * 0.4;
#if OCEAN_DETAIL > 0
  vec4 w1 = texture2D(uWaves, p * 0.0083 + uWaveOff1.xy);
  slope += (w1.xy - 0.5) * 0.7;
  height = height * 0.7 + w1.z * 0.3;
#endif
#if OCEAN_DETAIL > 1
  vec4 w4 = texture2D(uWaves, vec2(-p.y, p.x) * 0.41 + uWaveOff2.zw);
  slope += vec2(w4.y - 0.5, -(w4.x - 0.5)) * (nearK * (0.55 + uOcean.z * 0.9));
#endif

  float depthM = 8.0;
#ifdef USE_SHORE
  vec2 suv = (p - uShoreRect.xy) * uShoreRect.zw;
  vec2 edge = min(suv, 1.0 - suv);
  float inside = smoothstep(0.0, 0.02, min(edge.x, edge.y));
  depthM = mix(8.0, texture2D(uShore, suv).r * ${(SHORE_MAX - SHORE_MIN).toFixed(1)} + ${SHORE_MIN.toFixed(1)}, inside);
  float shallow = 1.0 - smoothstep(0.0, 7.5, depthM);
  slope *= 1.0 - 0.45 * shallow;
#endif

  slope *= uOcean.x;
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

  // ---- fresnel blend of water body and reflected sky
  float ndv = max(dot(N, V), 0.0);
  float f1 = 1.0 - ndv; float f2 = f1 * f1;
  float fres = 0.025 + 0.80 * f2 * f2 * f1;
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.03;
  R = normalize(R);
#ifdef SKY_PHOTO
  vec3 refl = photoSky(R);
#else
  vec3 refl = skyBase(R);
  refl = mix(refl, uCloudRefl.rgb, uCloudRefl.a * smoothstep(0.02, 0.35, R.y));
#endif
  refl += cityGlow(R);

  vec3 body = uWaterDeep;
#ifdef USE_SHORE
  // deep channel → turquoise over sand → the sandy bottom itself in the last half metre
  float deepK = smoothstep(7.0, 2.5, depthM);
  body = mix(body * 0.82, uWaterShallow, deepK * deepK);
  body = mix(body, uWaterShallow * vec3(1.55, 1.30, 0.95) + uFoamColor * 0.05, smoothstep(1.1, 0.15, depthM) * 0.6);
  fres *= 1.0 - 0.35 * shallow;
#else
  body *= 0.82;
#endif
#if OCEAN_DETAIL > 1
  // light scattering through the wave crests that face the sun
  vec2 lh = uLightDir.xz * inversesqrt(max(dot(uLightDir.xz, uLightDir.xz), 1e-4));
  float toward = max(-dot(V.xz, lh), 0.0);
  body += uWaterShallow * (max(height - 0.52, 0.0) * (0.5 + 1.6 * toward * toward) * nearK);
#endif
  vec3 col = mix(body, refl, fres);

  // ---- glitter path: tight sparkles from the detailed normal + a broad streak that survives the distance
  vec3 H = normalize(uLightDir + V);
  float ndh = max(dot(N, H), 0.0);
  float n2 = ndh * ndh; float n4 = n2 * n2; float n8 = n4 * n4; float n16 = n8 * n8; float n64 = n16 * n16 * n16 * n16;
  float n256 = n64 * n64 * n64 * n64;
  vec3 Nb = normalize(vec3(-slope.x * 0.3, 1.0, -slope.y * 0.3));
  float bdh = max(dot(Nb, H), 0.0);
  float b2 = bdh * bdh; float b4 = b2 * b2; float b8 = b4 * b4; float b16 = b8 * b8; float b64 = b16 * b16 * b16 * b16;
  float spec = n256 * n256 * 1.6 + n256 * 0.22 + b64 * b64 * 0.10 + b64 * 0.012;
  vec3 glitter = uGlitter * spec;

#if OCEAN_DETAIL > 0
  // ---- foam flecks on the crests (more with wind)
  float foamN = w2.a * w3.a + (height - 0.5) * 0.22;
  float foam = smoothstep(uOcean.y, uOcean.y + 0.26, foamN);
  foam *= foam * (0.55 + 0.45 * w3.z) * (1.0 - smoothstep(120.0, 420.0, dist));
#else
  float foam = 0.0;
#endif
#ifdef USE_SHORE
  float band = 1.0 - smoothstep(0.05, 1.25, depthM);
  float wash = 0.5 + 0.5 * sin(depthM * 5.2 - uWash + w2.z * 5.0);
  float brk = smoothstep(0.08, 0.5, w3.a + w2.a * 0.5);
  foam = max(foam, band * mix(0.35, 1.0, wash) * brk);
#if OCEAN_DETAIL > 0
  // breaker lines rolling in over the shelf: thin crests that sharpen and break up as the water shoals
  float lineZone = smoothstep(4.2, 1.4, depthM) * smoothstep(0.0, 0.35, depthM);
  if (lineZone > 0.0) {
    float ph = fract(depthM * 0.62 + uWash * 0.159 + (w2.z - 0.5) * 0.35);
    float crest = smoothstep(0.80, 0.94, ph) * smoothstep(1.0, 0.95, ph);
    foam = max(foam, crest * lineZone * smoothstep(0.25, 0.7, w2.a + w3.a * 0.6) * (1.0 - smoothstep(60.0, 260.0, dist)));
  }
#endif
#endif
  col = mix(col, uFoamColor, foam * 0.72);

  // ---- aerial perspective: land exactly on the dome's horizon colour
  float fogF = smoothstep(uFogRange.x, uFogRange.y, vDepth);
  vec3 hd = vec3(-V.x, 0.0, -V.z);
  hd *= inversesqrt(max(dot(hd, hd), 1e-5));
#ifdef SKY_PHOTO
  if (fogF > 0.0) col = mix(col, skyHaze(hd, photoHorizon(hd) + cityGlow(hd)), fogF);
#else
  col = mix(col, skyHaze(hd, skyBase(hd) + cityGlow(hd)), fogF);
#endif
  col += glitter * (1.0 - 0.72 * fogF);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float dn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor.rgb += (dn - 0.5) * (1.6 / 255.0);
}
`;

function buildDisc() {
  const radii = [0, 24, 70, 180, 420, 900, 1600, RADIUS];
  const seg = 40;
  const pos = [];
  const idx = [];
  pos.push(0, 0, 0);
  for (let r = 1; r < radii.length; r++) {
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * radii[r], 0, Math.sin(a) * radii[r]);
    }
  }
  // centre fan (counter-clockwise seen from above → +Y normal)
  for (let s = 0; s < seg; s++) idx.push(0, 1 + ((s + 1) % seg), 1 + s);
  for (let r = 1; r < radii.length - 1; r++) {
    const a0 = 1 + (r - 1) * seg, b0 = 1 + r * seg;
    for (let s = 0; s < seg; s++) {
      const s1 = (s + 1) % seg;
      idx.push(a0 + s, a0 + s1, b0 + s1, a0 + s, b0 + s1, b0 + s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function createOcean({ skyUniforms, waveTex, level = -0.5, detail = 1 }) {
  let tier = Math.max(0, Math.min(2, detail | 0));
  let shoreTex = null;
  const off = [0, 0, 0, 0, 0, 0, 0, 0];   // wrapped scroll of the 4 layers
  let washPhase = 0;

  const uniforms = {
    ...skyUniforms,
    uLevel: { value: level },
    uWaves: { value: waveTex },
    uWaveOff1: { value: new THREE.Vector4() },
    uWaveOff2: { value: new THREE.Vector4() },
    uOcean: { value: new THREE.Vector4(0.5, 0.7, 0, 0) },
    uWaterDeep: { value: new THREE.Color(0.01, 0.1, 0.15) },
    uWaterShallow: { value: new THREE.Color(0.05, 0.4, 0.38) },
    uFoamColor: { value: new THREE.Color(0.8, 0.8, 0.8) },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uGlitter: { value: new THREE.Color(0, 0, 0) },
    uFogRange: { value: new THREE.Vector2(50, 500) },
    uCloudRefl: { value: new THREE.Vector4(0.5, 0.5, 0.5, 0) },
    uShore: { value: null },
    uShoreRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    uWash: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'ocean', uniforms, vertexShader: VERT, fragmentShader: FRAG,
    defines: { OCEAN_DETAIL: tier }, fog: false,
  });
  const geometry = buildDisc();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ocean';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 5;          // after the default opaque pass: the city occludes most of it
  mesh.castShadow = false; mesh.receiveShadow = false;

  // layer headings (unit vectors in each layer's own UV space) and speeds in tiles per second per m/s of wind
  const HEAD = [1, 0.25, 0.3, 1, -0.8, 0.6, 0.5, -0.9];
  const RATE = [0.0011, 0.0034, 0.0105, 0.031];
  const dirs = [1, 0, 0, -1, -1, 0, 0, 1];

  const ocean = {
    mesh, uniforms,
    hasShore: false,

    setDetail(d) {
      d = Math.max(0, Math.min(2, d | 0));
      if (d === tier) return;
      tier = d;
      material.defines.OCEAN_DETAIL = d;
      material.needsUpdate = true;
    },

    setPhoto(on) {
      const had = material.defines.SKY_PHOTO !== undefined;
      if (on && !had) { material.defines.SKY_PHOTO = 1; material.needsUpdate = true; }
      if (!on && had) { delete material.defines.SKY_PHOTO; material.needsUpdate = true; }
    },

    /**
     * Sample the world's water queries into a small depth map (shallow tint + shore foam).
     * Silently keeps the open-sea look when the world has no usable water data.
     */
    bakeShore(world) {
      if (shoreTex) { shoreTex.dispose(); shoreTex = null; }
      ocean.hasShore = false;
      let ok = false;
      try {
        const sz = world && !world.isStub && world.size;
        // isSea / groundAt (when the world has them) ignore decks and the elevated bridge: the sea runs on under them
        const isSea = typeof world.isSea === 'function' ? world.isSea : world.isWater;
        const groundAt = typeof world.groundAt === 'function' ? world.groundAt : world.heightAt;
        if (sz && typeof isSea === 'function' && typeof world.waterDepthAt === 'function'
          && Number.isFinite(sz.minX + sz.maxX + sz.minZ + sz.maxZ) && sz.maxX > sz.minX && sz.maxZ > sz.minZ) {
          const hasHeight = typeof groundAt === 'function';
          const N = tier > 1 ? SHORE_SIZE_HIGH : SHORE_SIZE;
          const data = new Uint8Array(N * N);
          const w = sz.maxX - sz.minX, d = sz.maxZ - sz.minZ;
          let wet = 0, dry = 0;
          for (let j = 0; j < N; j++) {
            const z = sz.minZ + ((j + 0.5) / N) * d;
            for (let i = 0; i < N; i++) {
              const x = sz.minX + ((i + 0.5) / N) * w;
              let depth;
              if (isSea.call(world, x, z)) {
                depth = +world.waterDepthAt(x, z);
                if (!(depth > 0) && hasHeight) { const g = +groundAt.call(world, x, z); if (Number.isFinite(g)) depth = level - g; }
                if (!Number.isFinite(depth)) depth = SHORE_MAX;
                depth = Math.max(0.02, depth); wet++;
              } else {
                const hgt = hasHeight ? +groundAt.call(world, x, z) : 0;
                depth = Number.isFinite(hgt) ? -(hgt - level) : -0.5;
                depth = Math.min(-0.02, depth); dry++;
              }
              const t = (Math.min(SHORE_MAX, Math.max(SHORE_MIN, depth)) - SHORE_MIN) / (SHORE_MAX - SHORE_MIN);
              data[j * N + i] = Math.round(t * 255);
            }
          }
          if (wet > 0 && dry > 0) {
            shoreTex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
            shoreTex.name = 'ocean-shore';
            shoreTex.wrapS = shoreTex.wrapT = THREE.ClampToEdgeWrapping;
            shoreTex.magFilter = shoreTex.minFilter = THREE.LinearFilter;
            shoreTex.generateMipmaps = false;
            shoreTex.needsUpdate = true;
            uniforms.uShoreRect.value.set(sz.minX, sz.minZ, 1 / w, 1 / d);
            ok = true;
          }
        }
      } catch (err) {
        ok = false;
      }
      uniforms.uShore.value = ok ? shoreTex : null;
      const had = material.defines.USE_SHORE !== undefined;
      if (ok && !had) { material.defines.USE_SHORE = 1; material.needsUpdate = true; }
      if (!ok && had) { delete material.defines.USE_SHORE; material.needsUpdate = true; }
      ocean.hasShore = ok;
      return ok;
    },

    /** @param {number} dt @param {THREE.Vector3} wind m/s @param {number} gain extra animation speed (storms) */
    advance(dt, wind, gain) {
      if (!(dt > 0)) return;
      const ws = Math.hypot(wind.x, wind.z);
      // waves keep rolling in a dead calm, and do not race in a gale
      const speed = (2.2 + Math.min(ws, 20) * 0.38) * gain;
      const inv = ws > 0.05 ? 1 / ws : 0;
      const wx = ws > 0.05 ? wind.x * inv : 1, wz = ws > 0.05 ? wind.z * inv : 0;
      // layer UV frames: 1 = (x, z), 2 = (z, -x), 3 = (-x, -z), 4 = (-z, x); waves travel downwind
      dirs[0] = wx; dirs[1] = wz; dirs[2] = wz; dirs[3] = -wx; dirs[4] = -wx; dirs[5] = -wz; dirs[6] = -wz; dirs[7] = wx;
      for (let l = 0; l < 4; l++) {
        const hx = HEAD[l * 2], hz = HEAD[l * 2 + 1];
        const k = RATE[l] * speed * dt;
        // downwind drift plus a fixed per-layer heading so the layers never lock together
        let u = off[l * 2] - (dirs[l * 2] * 0.75 + hx * 0.25) * k;
        let v = off[l * 2 + 1] - (dirs[l * 2 + 1] * 0.75 + hz * 0.25) * k;
        u -= Math.floor(u); v -= Math.floor(v);
        off[l * 2] = u; off[l * 2 + 1] = v;
      }
      uniforms.uWaveOff1.value.set(off[0], off[1], off[2], off[3]);
      uniforms.uWaveOff2.value.set(off[4], off[5], off[6], off[7]);
      washPhase = (washPhase + dt * 1.5) % (Math.PI * 2);
      uniforms.uWash.value = washPhase;
    },

    dispose() {
      geometry.dispose();
      material.dispose();
      if (shoreTex) { shoreTex.dispose(); shoreTex = null; }
    },
  };
  return ocean;
}
