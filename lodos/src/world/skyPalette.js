// Art-directed colour script of the Aegean sky. Everything is keyed by the sun's elevation (not the clock), so
// dusk and dawn stay in sync with the sun path, then graded by weather. All colours are linear, scene-referred
// (pre tone mapping, tuned for ACES Filmic at the exposure this palette also outputs).
//
// API
//   createPalette() → palette
//   palette.update({ sunY, moonY, dawn, cover, dark, fog, flash })      (no allocations)
//       sunY / moonY  sine of the true elevation      dawn   1 in the morning, 0 in the evening
//       cover, dark   cloud coverage / storm darkness 0..1               fog  0..1    flash  lightning 0..1
//   Outputs (THREE.Color unless noted):
//       zenith, upper, midSun, midAway, horSun, horAway   sky gradient stops (mid / horizon: towards / away from the sun)
//       glow, sunDisc, moonDisc, moonGlow             additive sun / moon terms
//       cloudLit, cloudShade                          cloud lighting
//       sunLight + sunIntensity, moonLight + moonIntensity, hemiSky, hemiGround + hemiIntensity   light rig
//       waterDeep, waterShallow, foam, envGround      pre-lit surface colours for the ocean / reflection probe
//       exposure, stars, overcast, elevation (deg), luma (mean sky luminance)                    numbers
//   SUN_SWITCH_ELEV   elevation (deg) at which the directional light hands over between sun and moon (both are 0 there)
import * as THREE from 'three';
import { clamp, clamp01, smoothstep } from '../core/util.js';

export const SUN_SWITCH_ELEV = -4;

// sun elevation keys in degrees
const KEYS = [-18, -9, -4, 0, 5, 12, 30, 65];

/* eslint-disable no-multi-spaces */
// Sky stops were authored as display colours and converted through the inverse of three's ACES Filmic curve at the
// exposure of each key, so what is written here lands on screen as intended (rich blues, real oranges).
const ZENITH = [
  0.0058, 0.0081, 0.0214,   0.0123, 0.0216, 0.0673,   0.0229, 0.0470, 0.149,    0.0313, 0.0688, 0.201,
  0.0367, 0.0902, 0.264,    0.0404, 0.116, 0.366,     0.0389, 0.140, 0.494,     0.0386, 0.153, 0.565,
];
const UPPER = [
  0.0070, 0.0102, 0.0273,   0.0160, 0.0299, 0.0854,   0.0364, 0.0818, 0.176,    0.0627, 0.167, 0.263,
  0.0691, 0.203, 0.354,     0.0631, 0.214, 0.516,     0.0562, 0.223, 0.689,     0.0555, 0.243, 0.811,
];
const MID_AWAY = [
  0.0086, 0.0136, 0.0344,   0.0201, 0.0339, 0.0946,   0.0647, 0.0862, 0.207,    0.154, 0.171, 0.359,
  0.154, 0.253, 0.507,      0.130, 0.314, 0.739,      0.118, 0.360, 0.973,      0.121, 0.394, 1.132,
];
const MID_SUN = [
  0.0086, 0.0136, 0.0344,   0.0467, 0.0429, 0.113,    0.330, 0.103, 0.172,      0.864, 0.159, 0.138,
  1.053, 0.270, 0.162,      0.533, 0.457, 0.365,      0.174, 0.409, 0.923,      0.138, 0.406, 1.133,
];
const HOR_AWAY = [
  0.0129, 0.0199, 0.0464,   0.0267, 0.0380, 0.105,    0.118, 0.109, 0.229,      0.373, 0.217, 0.329,
  0.517, 0.353, 0.476,      0.388, 0.492, 0.771,      0.297, 0.620, 1.192,      0.312, 0.696, 1.433,
];
const HOR_SUN = [
  0.0129, 0.0199, 0.0464,   0.159, 0.0569, 0.0816,    0.716, 0.0853, 0.0250,    0.967, 0.128, 0.0265,
  1.161, 0.225, 0.0365,     1.498, 0.497, 0.140,      0.687, 0.922, 1.182,      0.445, 0.870, 1.569,
];
const CLOUD_LIT = [
  0.0155, 0.0219, 0.0461,   0.0433, 0.0477, 0.109,    0.325, 0.103, 0.158,      1.004, 0.164, 0.0985,
  1.565, 0.414, 0.152,      2.168, 0.938, 0.391,      2.334, 1.915, 1.263,      2.627, 2.427, 1.793,
];
const CLOUD_SHADE = [
  0.0073, 0.0102, 0.0234,   0.0154, 0.0201, 0.0548,   0.0359, 0.0409, 0.102,    0.0780, 0.0731, 0.157,
  0.137, 0.131, 0.217,      0.195, 0.229, 0.340,      0.215, 0.295, 0.461,      0.236, 0.332, 0.518,
];
// additive terms and light colours are scene-referred by hand
const GLOW = [
  0.000, 0.000, 0.000,      0.150, 0.040, 0.030,      0.900, 0.220, 0.050,      1.600, 0.500, 0.100,
  1.800, 0.750, 0.200,      1.300, 0.800, 0.400,      0.800, 0.720, 0.600,      0.600, 0.580, 0.540,
];
const DISC = [
  0.0, 0.0, 0.0,            0.0, 0.0, 0.0,            3.0, 0.40, 0.04,          6.0, 1.30, 0.14,
  12.0, 4.5, 0.8,           22.0, 14.0, 6.0,          34.0, 30.0, 22.0,         40.0, 38.0, 34.0,
];
const SUN_LIGHT = [
  1.0, 0.35, 0.15,        1.0, 0.35, 0.15,       1.0, 0.36, 0.15,       1.0, 0.44, 0.19,
  1.0, 0.60, 0.32,        1.0, 0.78, 0.54,       1.0, 0.92, 0.78,       1.0, 0.96, 0.88,
];
// wave 3 lighting pass: night ambient less saturated (the lamps carry the colour), golden-hour sky fill warmer,
// daytime fill less blue so shadows read neutral-cool instead of saturated blue
const HEMI_SKY = [
  0.17, 0.23, 0.44,       0.20, 0.27, 0.54,      0.36, 0.38, 0.62,      0.66, 0.54, 0.62,
  0.74, 0.64, 0.66,       0.70, 0.73, 0.84,      0.66, 0.77, 0.94,      0.65, 0.77, 0.93,
];
const HEMI_GROUND = [
  0.04, 0.05, 0.08,       0.05, 0.06, 0.10,      0.12, 0.10, 0.12,      0.30, 0.22, 0.18,
  0.40, 0.30, 0.22,       0.42, 0.36, 0.28,      0.42, 0.39, 0.33,      0.44, 0.41, 0.35,
];
//                    -18    -9    -4     0     5    12    30    65
const SUN_INT    = [0.00, 0.00, 0.00, 1.70, 2.70, 3.25, 3.60, 3.80];
const HEMI_INT   = [0.50, 0.56, 0.66, 0.64, 0.64, 0.62, 0.57, 0.55];
const EXPOSURE   = [1.55, 1.42, 1.24, 1.10, 1.03, 0.96, 0.92, 0.90];
/* eslint-enable no-multi-spaces */

const RAD2DEG = 180 / Math.PI;
const GLOW_TARGETS = ['zenith', 'upper', 'midAway', 'midSun', 'horAway', 'horSun', 'cloudLit', 'cloudShade'];
const LR = 0.2126, LG = 0.7152, LB = 0.0722;

let _i = 0, _t = 0;
function seek(elev) {
  const n = KEYS.length;
  if (elev <= KEYS[0]) { _i = 0; _t = 0; return; }
  if (elev >= KEYS[n - 1]) { _i = n - 2; _t = 1; return; }
  let i = 0;
  while (i < n - 2 && elev >= KEYS[i + 1]) i++;
  _i = i; _t = (elev - KEYS[i]) / (KEYS[i + 1] - KEYS[i]);
}
function rgb(table, out) {
  const a = _i * 3, b = a + 3;
  out.r = table[a] + (table[b] - table[a]) * _t;
  out.g = table[a + 1] + (table[b + 1] - table[a + 1]) * _t;
  out.b = table[a + 2] + (table[b + 2] - table[a + 2]) * _t;
  return out;
}
function num(table) { return table[_i] + (table[_i + 1] - table[_i]) * _t; }
const luma = (c) => c.r * LR + c.g * LG + c.b * LB;
/** Pull a colour towards a tinted grey of the same luminance (scaled), by `amount`. */
function toGrey(c, amount, tr, tg, tb, scale) {
  const l = luma(c) * scale;
  c.r += (l * tr - c.r) * amount;
  c.g += (l * tg - c.g) * amount;
  c.b += (l * tb - c.b) * amount;
}
function mixRGB(c, r, g, b, t) { c.r += (r - c.r) * t; c.g += (g - c.g) * t; c.b += (b - c.b) * t; }

export function createPalette() {
  const C = () => new THREE.Color();
  const p = {
    zenith: C(), upper: C(), midSun: C(), midAway: C(), horSun: C(), horAway: C(),
    glow: C(), sunDisc: C(), moonDisc: C(), moonGlow: C(),
    cloudLit: C(), cloudShade: C(),
    sunLight: C(), sunIntensity: 0, moonLight: new THREE.Color(0.55, 0.70, 1.0), moonIntensity: 0,
    hemiSky: C(), hemiGround: C(), hemiIntensity: 1,
    waterDeep: C(), waterShallow: C(), foam: C(), envGround: C(),
    exposure: 1, stars: 0, overcast: 0, elevation: 0, luma: 0.3,

    update(s) {
      const sunY = clamp(s.sunY, -1, 1);
      const elev = Math.asin(sunY) * RAD2DEG;
      const cover = clamp01(s.cover), dark = clamp01(s.dark), fog = clamp01(s.fog), flash = clamp01(s.flash || 0);
      p.elevation = elev;
      seek(elev);
      rgb(ZENITH, p.zenith); rgb(UPPER, p.upper); rgb(MID_AWAY, p.midAway); rgb(MID_SUN, p.midSun);
      rgb(HOR_AWAY, p.horAway); rgb(HOR_SUN, p.horSun);
      rgb(GLOW, p.glow); rgb(DISC, p.sunDisc);
      rgb(SUN_LIGHT, p.sunLight); rgb(HEMI_SKY, p.hemiSky); rgb(HEMI_GROUND, p.hemiGround);
      rgb(CLOUD_LIT, p.cloudLit); rgb(CLOUD_SHADE, p.cloudShade);
      let sunInt = num(SUN_INT) * smoothstep(SUN_SWITCH_ELEV, 3, elev);
      let hemiInt = num(HEMI_INT);
      let exposure = num(EXPOSURE);

      // dawn is cooler and rosier than dusk (clean morning air)
      const dawn = clamp01(s.dawn) * (1 - smoothstep(10, 32, elev));
      if (dawn > 0) {
        p.horSun.g *= 1 + 0.55 * dawn; p.horSun.b *= 1 + 3.2 * dawn;
        p.midSun.g *= 1 + 0.25 * dawn; p.midSun.b *= 1 + 0.9 * dawn;
        p.glow.g *= 1 + 0.15 * dawn; p.glow.b *= 1 + 1.2 * dawn;
        p.cloudLit.g *= 1 + 0.22 * dawn; p.cloudLit.b *= 1 + 1.3 * dawn;
        p.sunLight.g *= 1 + 0.08 * dawn; p.sunLight.b *= 1 + 0.30 * dawn;
        p.upper.g *= 1 + 0.05 * dawn;
      }

      // moon: full strength only once the sun is well gone
      const night = smoothstep(SUN_SWITCH_ELEV, -10, elev);
      const moonUp = smoothstep(-0.03, 0.16, s.moonY);
      const moonSky = moonUp * night;
      p.zenith.r += 0.0010 * moonSky; p.zenith.g += 0.0022 * moonSky; p.zenith.b += 0.006 * moonSky;
      p.cloudLit.r += 0.030 * moonSky; p.cloudLit.g += 0.042 * moonSky; p.cloudLit.b += 0.075 * moonSky;
      p.cloudShade.multiplyScalar(1 - 0.25 * night * (1 - moonUp));

      // --- weather grade
      const ov = smoothstep(0.5, 0.95, cover);
      p.overcast = ov;
      if (ov > 0) {
        const g = ov * (0.85 + 0.1 * dark), sc = 1 - 0.7 * dark * ov;
        toGrey(p.zenith, g, 0.84, 0.92, 1.06, sc * 1.3);
        toGrey(p.upper, g, 0.86, 0.93, 1.05, sc * 1.1);
        toGrey(p.midAway, g, 0.88, 0.94, 1.03, sc * 0.85);
        toGrey(p.midSun, g * 0.92, 0.92, 0.95, 1.0, sc * 0.85);
        toGrey(p.horAway, g, 0.92, 0.96, 1.02, sc * 0.75);
        toGrey(p.horSun, g * 0.88, 0.96, 0.96, 0.98, sc * 0.75);
        p.glow.multiplyScalar(1 - ov * (0.72 + 0.2 * dark));
        p.sunDisc.multiplyScalar(1 - ov * 0.9);
        // underside of an overcast deck: no direct sun, soft transmitted grey
        const shadeL = luma(p.cloudShade);
        mixRGB(p.cloudLit, shadeL * 2.1, shadeL * 2.18, shadeL * 2.3, ov * 0.82);
        p.cloudLit.multiplyScalar(1 - 0.76 * dark * ov);
        toGrey(p.cloudShade, ov * 0.65, 0.93, 0.97, 1.06, 1 - 0.78 * dark * ov);
        toGrey(p.hemiSky, ov * 0.7, 0.92, 0.97, 1.06, 1);
        toGrey(p.hemiGround, ov * 0.6, 1, 1, 1, 1);
        sunInt *= 1 - ov * (0.8 + 0.15 * dark);
        hemiInt *= 1 + 0.22 * ov - 0.58 * dark * ov;
        exposure *= 1 + 0.08 * dark * ov;
      }
      if (fog > 0) {
        // inside a fog bank the whole sky dissolves into one luminous grey
        const f = fog * 0.92;
        const l = luma(p.horAway) * 0.55 + luma(p.midAway) * 0.45 + 0.004;
        mixRGB(p.zenith, l * 0.74, l * 0.80, l * 0.90, f);
        mixRGB(p.upper, l * 0.82, l * 0.87, l * 0.95, f);
        mixRGB(p.midAway, l * 0.90, l * 0.94, l * 1.0, f);
        mixRGB(p.midSun, l * 0.98, l * 0.98, l * 1.0, f * 0.94);
        mixRGB(p.horAway, l * 0.98, l * 1.0, l * 1.03, f);
        mixRGB(p.horSun, l * 1.08, l * 1.06, l * 1.04, f * 0.92);
        p.glow.multiplyScalar(1 - 0.55 * fog);
        p.sunDisc.multiplyScalar(1 - 0.93 * fog);
        toGrey(p.cloudLit, f, 1, 1, 1, 0.8);
        toGrey(p.cloudShade, f, 1, 1, 1, 1.3);
        toGrey(p.hemiSky, fog * 0.7, 0.96, 0.98, 1.03, 1);
        sunInt *= 1 - 0.72 * fog;
        hemiInt *= 1 + 0.25 * fog;
      }

      // a city under a low cloud deck is never pitch black: sodium glow bounced off the overcast
      const cg = night * Math.max(ov, fog * 0.8) * 0.012;
      if (cg > 0) {
        for (let i = 0; i < GLOW_TARGETS.length; i++) { const c = p[GLOW_TARGETS[i]]; c.r += cg * 1.06; c.g += cg * 0.98; c.b += cg * 0.96; }
        hemiInt *= 1 + 0.25 * night * ov;
      }

      // --- lights
      p.sunIntensity = sunInt;
      const hemiBase = hemiInt;
      p.moonIntensity = 0.80 * moonSky * (1 - ov * 0.8) * (1 - 0.6 * fog);
      if (flash > 0) {
        mixRGB(p.hemiSky, 0.80, 0.86, 1.0, flash * 0.8);
        mixRGB(p.hemiGround, 0.5, 0.52, 0.6, flash * 0.6);
        hemiInt += flash * 1.7;
      }
      p.hemiIntensity = hemiInt;
      p.exposure = exposure;
      p.stars = smoothstep(-5.5, -14, elev) * (1 - fog) * (1 - ov * 0.9);

      const moonDisc = moonUp * (0.25 + 0.75 * night) * (1 - ov * 0.92) * (1 - 0.9 * fog);
      p.moonDisc.setRGB(2.3 * moonDisc, 2.4 * moonDisc, 2.6 * moonDisc);
      const mg = moonSky * (1 - ov * 0.8) * (1 - 0.5 * fog);
      p.moonGlow.setRGB(0.030 * mg, 0.045 * mg, 0.080 * mg);

      // --- surfaces lit by this sky (ocean, reflection probe floor)
      const lightY = Math.max(sunY, 0.1);
      const ds = sunInt * lightY * 0.3, dm = p.moonIntensity * Math.max(s.moonY, 0.1) * 0.3, ha = (hemiBase + flash * 0.35) * 0.9 * (1 - 0.45 * night) * (1 - 0.35 * ov * dark);
      const ir = p.sunLight.r * ds + p.moonLight.r * dm + p.hemiSky.r * ha;
      const ig = p.sunLight.g * ds + p.moonLight.g * dm + p.hemiSky.g * ha;
      const ib = p.sunLight.b * ds + p.moonLight.b * dm + p.hemiSky.b * ha;
      p.waterDeep.setRGB(0.010 * ir, 0.105 * ig, 0.150 * ib);
      p.waterShallow.setRGB(0.050 * ir, 0.400 * ig, 0.380 * ib);
      const fk = 0.62 * (1 - 0.6 * night);
      p.foam.setRGB(fk * ir, fk * 1.03 * ig, fk * 1.06 * ib);
      p.envGround.setRGB(0.20 * ir, 0.19 * ig, 0.17 * ib);

      p.luma = luma(p.zenith) * 0.25 + luma(p.upper) * 0.25 + luma(p.midAway) * 0.25 + luma(p.horAway) * 0.2
        + luma(p.horSun) * 0.05 + luma(p.cloudLit) * 0.1 * cover + 0.002;
      return p;
    },
  };
  return p;
}
