// The single full-resolution pass of the postfx chain (fx/postfx.js): everything between the HDR scene buffer and
// the display happens here in one draw.
//   FXAA (optional, done on HDR in a bounded "resolve" space so bright edges anti-alias like the final image)
//   → speed effect (radial blur toward the screen centre whose taps are spectrally weighted = chromatic fringe)
//   → + bloom → exposure → ACES filmic (identical maths to three's ACESFilmicToneMapping, so the composer and the
//   direct renderer path match) → split toning (teal shadows / warm highlights) → saturation → vignette →
//   damage vignette → sRGB encode → filmic contrast curve → animated triangular grain / dither.
// Additions (wave 3): light shafts (RAYS: + tRays × uRays, exposed like bloom), per-time-of-day grade after ACES
//   (uGain white balance, uLift shadow tint, uGradeSat, contrast offset folded into uContrast by postfx.js),
//   contrast-limited sharpen in flat areas reusing the FXAA taps (uSharpen; for render scale < 1 on phones),
//   lateral chromatic aberration toward the corners (CA define, high / ultra only, uCA), screen-space ambient occlusion
//   multiplied into the HDR scene (AO define + tAO / uAO, fx/postfxAO.js, high / ultra only).
//
// API: createFinalMaterial({ fxaa, bloom, speedTaps, rays, ca, ao }) → THREE.ShaderMaterial (uniforms documented below).
import * as THREE from 'three';

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */`
uniform sampler2D tDiffuse;   // HDR linear scene
uniform sampler2D tBloom;     // exposed bloom composite (low resolution)
uniform vec2 uTexel;          // 1 / scene buffer size
uniform float uExposure;
uniform float uBloom;
uniform float uSaturation;
uniform float uContrast;
uniform float uTint;
uniform float uVignette;
uniform float uDamage;
uniform float uSpeed;
uniform float uGrain;
uniform vec2 uSeed;
uniform sampler2D tRays;
uniform float uRays;
uniform vec3 uGain;
uniform vec3 uLift;
uniform float uGradeSat;
uniform float uSharpen;
uniform float uCA;
uniform sampler2D tAO;
uniform float uAO;
varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float HDR_MAX = 512.0;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// interleaved gradient noise: neighbouring pixels get evenly spread values, so a few jittered taps read as a smooth blur
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Exposed scene colour, safe against NaN / Inf / negative values written by any material.
vec3 scene(vec2 uv) {
  vec3 c = textureLod(tDiffuse, uv, 0.0).rgb;
  if (isnan(c.r + c.g + c.b)) return vec3(0.0);
  return clamp(c * uExposure, 0.0, HDR_MAX);
}

#if FXAA
// rgb: colour compressed by 1 / (1 + luma) (bounded, invertible), a: perceptual luma used for edge detection
vec4 resolveTap(vec2 uv) {
  vec3 c = scene(uv);
  float l = dot(c, LUMA);
  float k = 1.0 / (1.0 + l);
  return vec4(c * k, sqrt(l * k));
}

vec3 sceneAA(vec2 uv) {
  vec4 m = resolveTap(uv);
  vec4 nw = resolveTap(uv + vec2(-0.5, -0.5) * uTexel);
  vec4 ne = resolveTap(uv + vec2(0.5, -0.5) * uTexel);
  vec4 sw = resolveTap(uv + vec2(-0.5, 0.5) * uTexel);
  vec4 se = resolveTap(uv + vec2(0.5, 0.5) * uTexel);
  float lumaMin = min(m.a, min(min(nw.a, ne.a), min(sw.a, se.a)));
  float lumaMax = max(m.a, max(max(nw.a, ne.a), max(sw.a, se.a)));
  vec3 res = m.rgb;
  if (lumaMax - lumaMin > max(0.035, lumaMax * 0.11)) {
    vec2 dir = vec2(-((nw.a + ne.a) - (sw.a + se.a)), (nw.a + sw.a) - (ne.a + se.a));
    float dirReduce = max((nw.a + ne.a + sw.a + se.a) * 0.03125, 0.0078125);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, -8.0, 8.0) * uTexel;
    vec4 a = 0.5 * (resolveTap(uv + dir * (1.0 / 3.0 - 0.5)) + resolveTap(uv + dir * (2.0 / 3.0 - 0.5)));
    vec4 b = a * 0.5 + 0.25 * (resolveTap(uv - dir * 0.5) + resolveTap(uv + dir * 0.5));
    res = (b.a < lumaMin || b.a > lumaMax) ? a.rgb : b.rgb;
  } else if (uSharpen > 0.0) {
    // unsharp mask against the tent blur the four half-texel taps already give, clamped to the local range (no halos)
    vec3 blur = (nw.rgb + ne.rgb + sw.rgb + se.rgb) * 0.25;
    vec3 lo = min(m.rgb, min(min(nw.rgb, ne.rgb), min(sw.rgb, se.rgb)));
    vec3 hi = max(m.rgb, max(max(nw.rgb, ne.rgb), max(sw.rgb, se.rgb)));
    res = clamp(m.rgb + (m.rgb - blur) * uSharpen, lo, hi);
  }
  return res / max(1.0 - dot(res, LUMA), 2.0e-3);
}
#endif

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602));
  color = ACESInputMat * (color * (1.0 / 0.6));
  color = RRTAndODTFit(color);
  return clamp(ACESOutputMat * color, 0.0, 1.0);
}

vec3 linearToSRGB(vec3 v) {
  return mix(pow(v, vec3(0.41666)) * 1.055 - vec3(0.055), v * 12.92, vec3(lessThanEqual(v, vec3(0.0031308))));
}

void main() {
  float noise = hash12(gl_FragCoord.xy + uSeed);
  vec2 toCentre = vec2(0.5) - vUv;
  float r2 = dot(toCentre, toCentre) * 2.0;      // 0 at the centre, 0.5 at the edge mid-points, 1 in the corners

#if FXAA
  vec3 col = sceneAA(vUv);
#else
  vec3 col = scene(vUv);
#endif

#if AO
  col *= mix(1.0, textureLod(tAO, vUv, 0.0).r, uAO);
#endif

#if CA
  {
    // lateral chromatic aberration: red pushed out, blue pulled in, only toward the corners
    vec2 ca = (vUv - 0.5) * (uCA * r2);
    float k = smoothstep(0.05, 0.8, r2);
    col.r = mix(col.r, scene(vUv + ca).r, k);
    col.b = mix(col.b, scene(vUv - ca).b, k);
  }
#endif

#if SPEED_TAPS > 0
  if (uSpeed > 0.004) {
    // the centre stays sharp, the periphery streaks toward it; red leans on the far taps and blue on the near
    // ones, which gives the fringe for free
    float reach = uSpeed * 0.16 * smoothstep(0.015, 0.8, r2);
    float jitter = ign(gl_FragCoord.xy + uSeed);
    vec3 wsum = vec3(0.78, 1.0, 1.22);
    vec3 acc = col * wsum;
    for (int i = 1; i <= SPEED_TAPS; i++) {
      float t = (float(i) - jitter) / float(SPEED_TAPS);
      vec3 w = vec3(0.78 + 0.44 * t, 1.0, 1.22 - 0.44 * t);
      acc += scene(vUv + toCentre * (reach * t)) * w;
      wsum += w;
    }
    col = acc / wsum;
  }
#endif

#if BLOOM
  col += texture2D(tBloom, vUv).rgb * uBloom;
#endif
#if RAYS
  col += texture2D(tRays, vUv).rgb * uRays;
#endif

  col = acesFilmic(col);

  // time-of-day grade: white balance, then a shadow tint that fades out by the mid-tones
  col *= uGain;
  float lg = dot(col, LUMA);
  col += uLift * (1.0 - smoothstep(0.0, 0.45, lg));

  // grade (display-linear)
  float l = dot(col, LUMA);
  vec3 tint = mix(vec3(0.90, 1.015, 1.10), vec3(1.07, 1.0, 0.90), smoothstep(0.0, 0.6, l));
  col *= mix(vec3(1.0), tint, uTint);
  l = dot(col, LUMA);
  col = max(mix(vec3(l), col, uSaturation * uGradeSat), 0.0);

  // lens vignette, a touch stronger at speed (tunnel vision)
  col *= 1.0 - (uVignette + 0.22 * uSpeed) * r2 * (0.55 + 0.45 * r2);

  // damage: the periphery sinks into a blood-red monochrome of the scene
  float dmg = uDamage * smoothstep(0.08, 0.95, r2 + (noise - 0.5) * 0.04);
  l = dot(col, LUMA);
  col = mix(col, vec3(0.15 + 0.8 * l, 0.06 * l, 0.045 * l) * (1.0 - 0.3 * r2), dmg * 0.93);

  col = linearToSRGB(clamp(col, 0.0, 1.0));
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);

  // triangular-PDF noise: 1 LSB of dither against banding plus a little film grain that fades in the highlights
  float tri = noise * 2.0 - 1.0;
  tri = sign(tri) * (1.0 - sqrt(1.0 - abs(tri)));
  col += tri * (1.0 / 255.0 + uGrain * (1.0 - 0.6 * dot(col, LUMA)));

  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * @param {{fxaa?: boolean, bloom?: boolean, speedTaps?: number}} [opts]
 * Uniforms: tDiffuse, tBloom, uTexel (vec2), uExposure, uBloom, uSaturation, uContrast, uTint, uVignette,
 *           uDamage (0..1, already pulsed), uSpeed (0..1), uGrain, uSeed (vec2, changes every frame),
 *           tRays + uRays (light shafts), uGain / uLift (vec3) + uGradeSat (grade), uSharpen (0..1.5), uCA (uv units).
 */
export function createFinalMaterial({ fxaa = true, bloom = true, speedTaps = 4, rays = false, ca = false, ao = false } = {}) {
  return new THREE.ShaderMaterial({
    name: 'PostfxFinal',
    defines: { FXAA: fxaa ? 1 : 0, BLOOM: bloom ? 1 : 0, SPEED_TAPS: Math.max(0, speedTaps | 0), RAYS: rays ? 1 : 0, CA: ca ? 1 : 0, AO: ao ? 1 : 0 },
    uniforms: {
      tDiffuse: { value: null },
      tBloom: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 512) },
      uExposure: { value: 1 },
      uBloom: { value: 1 },
      uSaturation: { value: 1 },
      uContrast: { value: 0.1 },
      uTint: { value: 1 },
      uVignette: { value: 0.25 },
      uDamage: { value: 0 },
      uSpeed: { value: 0 },
      uGrain: { value: 0.01 },
      uSeed: { value: new THREE.Vector2() },
      tRays: { value: null },
      uRays: { value: 0 },
      uGain: { value: new THREE.Vector3(1, 1, 1) },
      uLift: { value: new THREE.Vector3(0, 0, 0) },
      uGradeSat: { value: 1 },
      uSharpen: { value: 0 },
      uCA: { value: 0 },
      tAO: { value: null },
      uAO: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });
}
