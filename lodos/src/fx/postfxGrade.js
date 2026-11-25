// Filmic colour grade per time of day / weather for fx/postfx.js (display-linear, after the ACES curve).
// Keyed by the sun's elevation like the sky palette, so the grade always agrees with the light:
//   noon        neutral, a touch of punch
//   golden hour warm white balance, richer saturation, warm highlights
//   blue hour   cool balance, teal shadows, gentle saturation
//   night       cool moonlight balance, slightly lifted blue-black shadows, lower saturation (sodium lights still pop)
//   rain / fog  cooler, flatter, desaturated;  lightning flash → neutral
// Also decides how strong the light shafts are (low sun in haze → strong, noon / night / overcast → none).
//
// API: createGrade() → grade;  grade.update(sky, dt) (no allocations; sky may be a stub) → grade
//      grade.gain (Vector3 white balance), grade.lift (Vector3 shadow tint, additive in display-linear),
//      grade.saturation, grade.contrast (added to the look contrast), grade.rays (0..1 shaft strength)
import * as THREE from 'three';
import { clamp01, smoothstep, lerp, damp } from '../core/util.js';

// elevation keys (deg) → [gainR, gainG, gainB, liftR, liftG, liftB, saturation, contrast]
const KEYS = [-14, -7, -2, 3, 9, 20, 45];
const TABLE = [
  [0.93, 0.97, 1.06, 0.000, 0.004, 0.012, 0.90, 0.04],   // night: less blue cast, moodier contrast (lamps carry the colour)
  [0.91, 0.98, 1.11, 0.000, 0.009, 0.020, 0.94, 0.00],   // blue hour
  [1.00, 0.97, 1.03, 0.006, 0.004, 0.014, 1.02, 0.02],   // civil dusk: rose / violet
  [1.10, 0.99, 0.85, 0.005, 0.002, 0.000, 1.13, 0.08],   // sunset / sunrise
  [1.08, 1.00, 0.89, 0.003, 0.001, 0.000, 1.11, 0.08],   // golden hour: warmer
  [1.03, 1.00, 0.95, 0.000, 0.000, 0.001, 1.07, 0.08],   // afternoon
  [1.02, 1.00, 0.97, 0.000, 0.000, 0.001, 1.06, 0.09],   // noon: a touch warm (the photo sky fill reads cool), more punch
];
const N = TABLE[0].length;

export function createGrade() {
  const cur = new Float32Array(N);
  const tgt = new Float32Array(N);
  let seeded = false;
  const grade = {
    gain: new THREE.Vector3(1, 1, 1),
    lift: new THREE.Vector3(0, 0, 0),
    saturation: 1,
    contrast: 0,
    rays: 0,

    update(sky, dt) {
      const ok = sky && !sky.isStub && typeof sky.sunElevation === 'number' && sky.sunElevation === sky.sunElevation;
      const el = ok ? sky.sunElevation * 57.29578 : 45;
      // table lookup
      let i = 0;
      while (i < KEYS.length - 2 && el > KEYS[i + 1]) i++;
      const t = clamp01((el - KEYS[i]) / (KEYS[i + 1] - KEYS[i]));
      const s = t * t * (3 - 2 * t);
      for (let k = 0; k < N; k++) tgt[k] = lerp(TABLE[i][k], TABLE[i + 1][k], s);
      // weather: rain / storm / fog flatten and cool the image
      const rain = ok ? clamp01(+sky.rain || 0) : 0;
      const p = ok && sky.atmosphere ? sky.atmosphere : null;
      const w = ok ? sky.weather : 'clear';
      const murk = Math.max(rain, w === 'fog' ? 0.8 : 0, w === 'storm' ? 1 : 0, w === 'cloudy' ? 0.3 : 0);
      if (murk > 0) {
        const m = murk * 0.8;
        tgt[0] = lerp(tgt[0], 0.97, m); tgt[1] = lerp(tgt[1], 1.0, m); tgt[2] = lerp(tgt[2], 1.05, m);
        tgt[3] = lerp(tgt[3], 0.002, m); tgt[4] = lerp(tgt[4], 0.006, m); tgt[5] = lerp(tgt[5], 0.010, m);
        tgt[6] *= 1 - 0.20 * m; tgt[7] = lerp(tgt[7], -0.01, m);
      }
      const flash = ok ? clamp01(+sky.lightning || 0) : 0;
      if (flash > 0) { tgt[0] = lerp(tgt[0], 1, flash); tgt[1] = lerp(tgt[1], 1, flash); tgt[2] = lerp(tgt[2], 1, flash); }
      // light shafts: a low sun, more in haze, nothing under a closed deck / at night
      const low = smoothstep(-3, 2, el) * (1 - smoothstep(14, 40, el));
      const day = smoothstep(-2, 4, el);
      const haze = p ? clamp01(p.toward.w * 900) : 0.3;
      const raysT = day * low * (0.7 + 0.6 * haze) * (1 - 0.85 * murk);
      if (!seeded || !(dt > 0)) { cur.set(tgt); grade.rays = raysT; seeded = true; }
      else {
        for (let k = 0; k < N; k++) cur[k] = damp(cur[k], tgt[k], 2.5, dt);
        grade.rays = damp(grade.rays, raysT, 2.5, dt);
      }
      grade.gain.set(cur[0], cur[1], cur[2]);
      grade.lift.set(cur[3], cur[4], cur[5]);
      grade.saturation = cur[6];
      grade.contrast = cur[7];
      return grade;
    },
  };
  return grade;
}
