// Sky dome: gradient + sun / moon / stars + procedural clouds in ONE cheap shader on a camera-centred box.
// The vertex shader ignores the camera translation, so the dome never needs to be moved and works unchanged
// for the reflection-probe cube camera. Only directions (small numbers) are used: mediump safe, no derivatives.
//
// API
//   SKY_GLSL                         shared GLSL: palette uniforms + `vec3 skyBase(vec3 dir)` (gradient + glow, no clouds).
//                                    The ocean shader includes it so the sea meets the sky without a seam.
//   createSkyUniforms(noiseTex)      → uniform objects shared (by reference) by the dome, the probe dome and the ocean
//   createSkyDome(uniforms, { layers })   → { mesh, envMesh, setLayers(n), dispose() }
//        mesh     main dome (rendering pass: renderOrder 100000 + depth test, depth pinned to the far plane: drawn after
//                 every opaque object, so its fragment shader only runs on the uncovered sky pixels — it used to be
//                 drawn first under the whole screen; no depth write)
//        envMesh  simplified variant for the sky-only reflection scene (no stars, tamed sun disc, ground below the horizon)
//        Alpha: the main dome writes uSkyAlpha (0 = sky marker for the postfx light shafts on composer tiers, 1 when
//        rendering straight to the canvas — sky.js sets it), the env pass writes 1.
//        uCityGlow (SKY_GLSL, `vec3 cityGlow(dir)`): night city glow on the haze, added by the dome and the ocean.
//        setPhoto(bool)   switch both materials to the photographic base (skyPhoto.js: blended HDR panoramas instead of
//                         the gradient + procedural clouds; sun disc / halo, moon, stars and lightning stay procedural)
//        Horizon haze band (wave 3 fog pass, SKY_GLSL `vec3 skyHaze(vec3 dir, vec3 col)`): near and below the horizon the
//        dome blends into exactly the colour fully fogged geometry takes (skyAtmo.js aerial perspective: per-azimuth
//        toward / away colours, sun glow, city offset, in-scattered height haze), so far silhouettes and the edge of
//        the drawn world melt into the sky instead of reading as cut-outs. uHazeBand: x band height (direction y,
//        exponential falloff), y strength at the horizon (0 = off), z height-haze amount, w unused. The ocean fogs to
//        the same colour. Values are the shared skyAtmo ATMO objects (by reference), written by sky.js.
import * as THREE from 'three';
import { PHOTO_GLSL, createPhotoUniforms } from './skyPhoto.js';
import { ATMO } from './skyAtmo.js';

export const SKY_GLSL = /* glsl */`
uniform vec3 uZenith;
uniform vec3 uUpper;
uniform vec3 uMidSun;
uniform vec3 uMidAway;
uniform vec3 uHorSun;
uniform vec3 uHorAway;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform vec2 uSunAz;
uniform vec3 uMoonDir;
uniform vec3 uMoonGlow;
uniform vec3 uCityGlow;
uniform vec4 uAtmoSun;
uniform vec4 uAtmoToward;
uniform vec4 uAtmoAway;
uniform vec4 uAtmoGlow;
uniform vec4 uAtmoScatter;
uniform vec4 uAtmoCity;
uniform vec4 uHazeBand;

// the colour fully fogged geometry takes in direction d (mirrors skyAtmo.js FRAGMENT)
vec3 hazeColor(vec3 d) {
  vec2 aH = d.xz * inversesqrt(max(dot(d.xz, d.xz), 1e-6));
  vec2 aS = uAtmoSun.xz * inversesqrt(max(dot(uAtmoSun.xz, uAtmoSun.xz), 1e-6));
  float aAz = dot(aH, aS) * 0.5 + 0.5;
  aAz = aAz * aAz * (0.35 + 0.65 * aAz);
  float aSd = max(dot(vec3(aH.x, 0.0, aH.y), uAtmoSun.xyz), 0.0);
  float s2 = aSd * aSd; float s4 = s2 * s2; float s8 = s4 * s4; float s16 = s8 * s8; float s64 = s16 * s16 * s16 * s16;
  vec3 c = mix(uAtmoAway.rgb, uAtmoToward.rgb, aAz) + uAtmoGlow.rgb * (s8 * 0.085 + s64 * 0.20) + uAtmoCity.rgb;
  float aMu = max(dot(d, uAtmoSun.xyz), 0.0);
  float m2 = aMu * aMu; float m4 = m2 * m2; float m8 = m4 * m4; float m32 = m8 * m8 * m8 * m8;
  return c + uAtmoScatter.rgb * ((0.04 + m8 * 0.5 + m32 * 1.1) * uHazeBand.z);
}
// horizon haze band: col → hazeColor near / below the horizon
vec3 skyHaze(vec3 d, vec3 col) {
  if (uHazeBand.y <= 0.0) return col;
  float b = uHazeBand.y * exp(-max(d.y, 0.0) / max(uHazeBand.x, 1e-3));
  vec3 hc = hazeColor(d);
  if (!(hc.r + hc.g + hc.b < 1e4)) return col;   // never let a bad value blacken the sky
  return mix(col, max(hc, vec3(0.0)), b);
}

// night city lights reflected by the haze / low cloud base: a band that hugs the horizon
vec3 cityGlow(vec3 d) {
  float h = max(d.y, 0.0);
  return uCityGlow * (exp(-h * 9.0) * 0.85 + 0.15);
}

// Sky radiance without clouds / discs. d must be normalised.
// Four vertical stops (horizon, mid ~8 deg, upper ~25 deg, zenith); the two lowest also vary with the sun's azimuth.
vec3 skyBase(vec3 d) {
  float h = max(d.y, 0.0);
  vec2 dh = d.xz * inversesqrt(max(dot(d.xz, d.xz), 1e-5));
  float az = dot(dh, uSunAz) * 0.5 + 0.5;
  az = az * az * (0.35 + 0.65 * az);
  float h2 = h * h;
  vec3 col = mix(mix(uHorAway, uHorSun, az), mix(uMidAway, uMidSun, az), 1.0 - exp(-h * 9.0));
  col = mix(col, uUpper, 1.0 - exp(-h2 * 14.0));
  col = mix(col, uZenith, 1.0 - exp(-h2 * h * 5.0));
  float sd = max(dot(d, uSunDir), 0.0);
  float s2 = sd * sd; float s4 = s2 * s2; float s8 = s4 * s4; float s16 = s8 * s8; float s64 = s16 * s16 * s16 * s16;
  col += uGlow * (s8 * 0.085 + s64 * 0.20);
  float md = max(dot(d, uMoonDir), 0.0);
  float m2 = md * md; float m4 = m2 * m2; float m8 = m4 * m4; float m32 = m8 * m8 * m8 * m8;
  col += uMoonGlow * (m8 + m32 * 2.5 + m32 * m32 * m32 * m32 * 5.0);
  return col;
}
${PHOTO_GLSL}
`;

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  // pinned to (just inside) the far plane: drawn AFTER the opaque scene with the depth test on, the dome shader only
  // runs where no geometry covers the sky (early-z) instead of under the whole screen
  gl_Position.z = gl_Position.w * 0.999999;
}
`;

const FRAG = /* glsl */`
${SKY_GLSL}
uniform sampler2D uNoise;
uniform vec4 uCloudA;      // x threshold, y softness, z opacity, w cirrus amount
uniform vec4 uCloudOff;    // xy base layer scroll, zw detail layer scroll
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec3 uSunDisc;
uniform vec3 uMoonDisc;
uniform vec4 uFlash;       // xyz direction of the lightning, w intensity
uniform vec3 uStars;       // x visibility, y star radius in cell units, z sun disc radius (chord)
uniform vec3 uEnvGround;
uniform float uSkyAlpha;
varying vec3 vDir;

#ifndef ENV_PASS
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
vec3 starField(vec3 d) {
  vec3 sp = d * 72.0;
  vec3 cell = floor(sp);
  vec3 rnd = hash33(cell);
  vec3 c = cell + 0.5 + (rnd - 0.5) * 0.58;
  float dist = length(sp - c);
  // magnitude: most stars are faint specks, a few are bright
  float m = rnd.x * rnd.x; m *= m;
  float mag = 0.07 + m * 0.5 + m * m * m * 3.0;
  float r = uStars.y * (0.62 + 0.38 * m);
  float core = smoothstep(r, r * 0.2, dist);
  vec3 tint = mix(vec3(1.0, 0.84, 0.70), vec3(0.72, 0.84, 1.0), rnd.y);
  return tint * (core * mag * step(0.35, rnd.z));
}
#endif

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float sdot = dot(d, uSunDir);
#ifdef SKY_PHOTO
  vec3 col = photoSky(d);
  float md0 = max(dot(d, uMoonDir), 0.0);
  float mg2 = md0 * md0; float mg4 = mg2 * mg2; float mg8 = mg4 * mg4; float mg32 = mg8 * mg8 * mg8 * mg8;
  col += uMoonGlow * (mg8 + mg32 * 2.5 + mg32 * mg32 * mg32 * mg32 * 5.0);
  float fl0 = max(dot(d, uFlash.xyz), 0.0);
  // sheet lightning lights up the photographed cloud structure rather than painting the dome white
  float pl = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)) * uPhotoGrade.z, 0.0, 2.0);
  col += vec3(0.72, 0.80, 1.0) * (uFlash.w * (0.08 + 0.9 * fl0 * fl0 * fl0) * (0.35 + 0.65 * pl) * smoothstep(-0.05, 0.15, h));
  float alpha = 0.0;
  vec3 ccol = vec3(0.0);
  float clear = uPhotoMisc.x;
  float starGain = uPhotoMisc.y;
#else
  vec3 col = skyBase(d);
  float sd = max(sdot, 0.0);
  float s2 = sd * sd; float s4 = s2 * s2; float s8 = s4 * s4; float s16 = s8 * s8; float s64 = s16 * s16 * s16 * s16;

  // ---- clouds: noise planes projected on a flattened dome
  float alpha = 0.0;
  vec3 ccol = vec3(0.0);
  float cfade = smoothstep(0.012, 0.17, h);
  vec2 cp = d.xz / (max(h, 0.0) + 0.11);
  if (cfade > 0.0 && uCloudA.z > 0.003) {
    vec2 q = cp * 0.05 + uCloudOff.xy;
    vec4 n1 = texture2D(uNoise, q);
#ifdef ENV_PASS
    float shape = n1.r * 0.62 + n1.b * 0.20 + n1.g * 0.18 + (n1.a - 0.5) * 0.30;
    float billow = n1.b;
#else
    vec4 n2 = texture2D(uNoise, cp * 0.19 + uCloudOff.zw);
    float shape = n1.r * 0.60 + n2.b * 0.22 + n2.g * 0.18 + (n1.a - 0.5) * 0.30;
    float billow = n2.b;
#endif
    float dens = smoothstep(uCloudA.x, uCloudA.x + uCloudA.y, shape);
    float thick = smoothstep(uCloudA.x + 0.03, uCloudA.x + 0.40, shape);
    float lightK = 1.0 - thick * 0.92;
#if CLOUD_LAYERS > 1
    // relief lighting: compare against the density a little closer to the sun
    float nl = texture2D(uNoise, q + uSunAz * 0.014).r;
    float relief = clamp((n1.r - nl) * 7.0 + 0.5, 0.0, 1.0);
    lightK = mix(lightK, relief, 0.55) * (0.72 + 0.28 * billow);
#else
    lightK *= 0.78 + 0.22 * billow;
#endif
    ccol = mix(uCloudShade, uCloudLit, lightK);
    // silver lining / forward scattering through thin cloud near the sun
    ccol += uGlow * ((1.0 - thick) * (s8 * 0.30 + s64 * 1.10));
    // sheet lightning inside the deck
    float fl = max(dot(d, uFlash.xyz), 0.0);
    ccol += vec3(0.72, 0.80, 1.0) * (uFlash.w * (0.22 + 1.6 * fl * fl * fl) * (0.45 + 0.55 * billow));
    // distant clouds sink into the haze
    ccol = mix(col, ccol, 0.42 + 0.58 * smoothstep(0.0, 0.34, h));
    alpha = dens * cfade * uCloudA.z;
  }

  float clear = (1.0 - alpha) * (1.0 - alpha);
  float starGain = 1.0;
#endif

  // ---- sun, moon, stars (hidden by cloud)
  float above = smoothstep(-0.006, 0.004, h);
#ifdef ENV_PASS
  // keep the probe free of fireflies: a wider, capped sun
  float sa = sqrt(max(2.0 - 2.0 * sdot, 0.0));
  col += min(uSunDisc, vec3(9.0)) * (smoothstep(0.075, 0.03, sa) * clear * above);
#else
  float sa = sqrt(max(2.0 - 2.0 * sdot, 0.0));
  float disc = smoothstep(uStars.z, uStars.z * 0.86, sa);
  col += uSunDisc * (disc * clear * above);
  float halo = smoothstep(uStars.z * 5.5, 0.0, sa);
  col += uGlow * (halo * halo * 0.9 * clear);
  float mdot = dot(d, uMoonDir);
  float ma = sqrt(max(2.0 - 2.0 * mdot, 0.0));
  if (ma < 0.04) {
    float mdisc = smoothstep(0.0265, 0.0245, ma);
    float maria = texture2D(uNoise, (d.xz - uMoonDir.xz) * 7.0 + 0.37).r;
    float limb = 1.0 - 0.35 * (ma * ma) / (0.0265 * 0.0265);
    col += uMoonDisc * (mdisc * limb * (0.62 + 0.38 * smoothstep(0.3, 0.7, maria)) * clear * above);
  }
  if (uStars.x > 0.004 && h > -0.02) {
    col += starField(d) * (uStars.x * starGain * clear * smoothstep(-0.01, 0.12, h));
  }
#endif

#if CLOUD_LAYERS > 1 && !defined(SKY_PHOTO)
  // high cirrus veil: catches the last warm light at dusk
  if (cfade > 0.0 && uCloudA.w > 0.003) {
    vec2 qc = vec2(cp.x * 0.8 + cp.y * 0.6, cp.y * 0.8 - cp.x * 0.6) * vec2(0.011, 0.043) + uCloudOff.zw * 0.37;
    float ci = texture2D(uNoise, qc).g * 0.62 + texture2D(uNoise, qc * 2.9 + 0.31).r * 0.38;
    float cir = smoothstep(0.44, 0.78, ci) * uCloudA.w * cfade * (1.0 - alpha);
    col = mix(col, uCloudLit * 0.9 + uGlow * (s8 * 0.25), cir * 0.5);
  }
#endif

  col = mix(col, ccol, alpha);
  col += cityGlow(d) * (1.0 + alpha * 1.5);
#ifndef ENV_PASS
  // horizon haze band (the setting sun keeps most of its disc)
  {
    vec3 hz = skyHaze(d, col);
    col = mix(hz, col, clamp(disc * clear * above * 0.75, 0.0, 1.0));
  }
#endif

#ifdef ENV_PASS
  col = mix(col, uEnvGround, smoothstep(0.02, -0.10, h));
#endif

#ifdef ENV_PASS
  gl_FragColor = vec4(col, 1.0);
#else
  // alpha 0 marks sky pixels in the HDR scene buffer (everything drawn later writes 1): postfx light shafts use it
  // (uSkyAlpha = 1 when rendering straight to the canvas: an alpha-0 sky let some compositors show the page through)
  gl_FragColor = vec4(col, uSkyAlpha);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#ifndef ENV_PASS
  // break up 8-bit banding in the smooth gradients
  float dn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor.rgb += (dn - 0.5) * (1.6 / 255.0);
#endif
}
`;

/** Uniform objects shared by reference between the dome, the probe dome and the ocean. */
export function createSkyUniforms(noiseTex) {
  const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
  const col = () => ({ value: new THREE.Color(0, 0, 0) });
  return {
    uZenith: col(), uUpper: col(), uMidSun: col(), uMidAway: col(), uHorSun: col(), uHorAway: col(),
    uGlow: col(), uSunDir: v3(0, 1, 0), uSunAz: { value: new THREE.Vector2(-1, 0) },
    uMoonDir: v3(0, -1, 0), uMoonGlow: col(),
    uNoise: { value: noiseTex },
    uCloudA: { value: new THREE.Vector4(0.6, 0.12, 1, 0) },
    uCloudOff: { value: new THREE.Vector4(0, 0, 0, 0) },
    uCloudLit: col(), uCloudShade: col(),
    uSunDisc: col(), uMoonDisc: col(),
    uFlash: { value: new THREE.Vector4(0, 1, 0, 0) },
    uStars: { value: new THREE.Vector3(0, 0.14, 0.0215) },
    uEnvGround: col(), uCityGlow: col(),
    uAtmoSun: { value: ATMO.sun }, uAtmoToward: { value: ATMO.toward }, uAtmoAway: { value: ATMO.away }, uAtmoGlow: { value: ATMO.glow },
    uAtmoScatter: { value: ATMO.scatter }, uAtmoCity: { value: ATMO.city },
    uHazeBand: { value: new THREE.Vector4(0.04, 0, 0, 0) }, uSkyAlpha: { value: 0 },
    ...createPhotoUniforms(),
  };
}

export function createSkyDome(uniforms, opts = {}) {
  let layers = Math.max(1, opts.layers | 0);
  const geometry = new THREE.BoxGeometry(120, 120, 120);
  const make = (env) => {
    const defines = { CLOUD_LAYERS: env ? 1 : layers };
    if (env) defines.ENV_PASS = 1;
    const m = new THREE.ShaderMaterial({
      name: env ? 'sky-dome-env' : 'sky-dome',
      uniforms, vertexShader: VERT, fragmentShader: FRAG, defines,
      side: THREE.BackSide, depthTest: !env, depthWrite: false, fog: false,
    });
    return m;
  };
  const material = make(false);
  const envMaterial = make(true);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sky-dome';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 100000;      // last opaque draw (see VERT); transparent objects still blend over it
  mesh.castShadow = false; mesh.receiveShadow = false;
  const envMesh = new THREE.Mesh(geometry, envMaterial);
  envMesh.name = 'sky-dome-env';
  envMesh.frustumCulled = false;
  envMesh.matrixAutoUpdate = false;

  return {
    mesh, envMesh,
    /** Cloud shader tier (game.quality.cloudLayers). Recompiles only when the tier really changes. */
    setLayers(n) {
      n = Math.max(1, n | 0);
      if (n === layers) return;
      layers = n;
      material.defines.CLOUD_LAYERS = n;
      material.needsUpdate = true;
    },
    setPhoto(on) {
      for (const m of [material, envMaterial]) {
        const had = m.defines.SKY_PHOTO !== undefined;
        if (on && !had) { m.defines.SKY_PHOTO = 1; m.needsUpdate = true; }
        if (!on && had) { delete m.defines.SKY_PHOTO; m.needsUpdate = true; }
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      envMaterial.dispose();
    },
  };
}
