// fx presets — the tuned look of every particle type in the contract list. Pure data, no three.js.
// A type is a list of LAYERS; emit() spawns `n` particles of each layer (scaled by count / quality),
// an emitter spawns n / unit particles of each layer per "unit" (so `rate` ≈ main-layer particles per second).
//
// Layer fields (all optional except frame, n):
//   frame        sprite id (fxAtlas SPRITE)            add     additive (HDR colours, picked up by bloom)
//   mode         0 billboard · 1 stretched along velocity · 2 flat on the ground plane
//   n            burst count                           life    [min, max] seconds
//   delay        [min, max] seconds before it appears (staged effects)
//   speed        [min, max] m/s inside a cone of half-angle `cone` (rad) around the emit axis (opts.normal, default up)
//   up           [min, max] extra world-up speed       inherit fraction of opts.velocity added
//   jit          spawn radius (m)                      jitY    vertical share of that radius (0 = disc)
//   lift         spawn offset along the axis (m)
//   size         [min, max] start diameter (m)         grow    [min, max] end size as a multiple of the start
//   grav         gravity factor (negative = buoyant)   drag    1/s            drift   how strongly wind carries it (1/s)
//   rot          initial rotation range (± rad)        spin    rotation speed range (± rad/s)
//   cA, cB       linear RGB at birth / death           cAlt    alternative birth colour (random blend → variety)
//   vary         ± brightness variation                tint    opts.color replaces cA/cB (× tintA / tintB)
//   alpha        peak opacity      fadeIn  fraction of life      fadePow  fade-out curve (higher = earlier)
//   stretch      seconds of velocity shown as length (mode 1)    len   fixed extra half length (m, mode 1)
//   bounce       restitution on the ground (0 = none)  twinkle  glitter flicker rate
//   lit          tinted by ambient light (defaults to !add)
import { SPRITE } from './fxAtlas.js';

const { SMOKE, SPARK, FLARE, CHIP, DROP, FLAME, LEAF, RING } = SPRITE;
const PI = Math.PI;

const DEFAULTS = {
  frame: SMOKE, add: false, mode: 0, n: 1, life: [1, 1], delay: null, speed: [0, 0], cone: PI, up: [0, 0], inherit: 0,
  jit: 0, jitY: 1, lift: 0, size: [0.3, 0.3], grow: [1, 1], grav: 0, drag: 0, drift: 0, rot: PI, spin: 0,
  cA: [1, 1, 1], cB: null, cAlt: null, vary: 0, tint: false, tintA: 1, tintB: 1, alpha: 1, fadeIn: 0, fadePow: 1,
  stretch: 0, len: 0, bounce: 0, twinkle: 0, lit: null,
};

const RAW = {
  smoke: [
    { frame: SMOKE, n: 10, life: [2.2, 3.6], speed: [0.2, 0.9], cone: 0.7, up: [0.7, 1.5], inherit: 0.2, jit: 0.2,
      size: [0.5, 0.9], grow: [3.2, 4.6], grav: -0.035, drag: 0.8, drift: 0.5, spin: 0.5,
      cA: [0.05, 0.05, 0.055], cB: [0.2, 0.2, 0.215], vary: 0.25, tint: true, tintB: 1.6, alpha: 0.62, fadeIn: 0.1, fadePow: 1.35 },
  ],
  exhaust: [
    { frame: SMOKE, n: 3, life: [0.5, 0.95], speed: [0.5, 1.4], cone: 0.35, up: [0.1, 0.3], inherit: 0.3, jit: 0.03,
      size: [0.12, 0.2], grow: [3.2, 4.5], grav: -0.02, drag: 1.6, drift: 0.8, spin: 1,
      cA: [0.5, 0.51, 0.53], cB: [0.7, 0.7, 0.72], vary: 0.15, tint: true, alpha: 0.2, fadeIn: 0.15, fadePow: 1.2 },
  ],
  tire_smoke: [
    { frame: SMOKE, n: 4, life: [1.7, 3.0], speed: [0.3, 1.3], cone: 1.3, up: [0.3, 0.9], inherit: 0.18, jit: 0.15, jitY: 0.3,
      size: [0.55, 0.85], grow: [3.6, 5.2], grav: -0.012, drag: 1.2, drift: 0.6, spin: 0.7,
      cA: [0.74, 0.74, 0.76], cB: [0.88, 0.88, 0.9], vary: 0.12, tint: true, alpha: 0.33, fadeIn: 0.14, fadePow: 1.3 },
  ],
  dust: [
    { frame: SMOKE, n: 6, life: [0.9, 1.8], speed: [0.5, 1.9], cone: 1.35, up: [0.15, 0.6], inherit: 0.2, jit: 0.2, jitY: 0.2,
      size: [0.35, 0.6], grow: [2.6, 3.6], grav: 0.02, drag: 1.9, drift: 0.7, spin: 0.8,
      cA: [0.5, 0.41, 0.29], cB: [0.6, 0.52, 0.4], vary: 0.18, tint: true, tintB: 1.2, alpha: 0.4, fadeIn: 0.12, fadePow: 1.2 },
  ],
  sparks: [
    { frame: SPARK, add: true, mode: 1, n: 14, life: [0.25, 0.75], speed: [4, 11], cone: 0.95, inherit: 0.35,
      size: [0.045, 0.08], grow: [0.4, 0.6], grav: 1, drag: 0.7, cA: [7, 3.8, 1.2], cB: [2.6, 0.5, 0.04], vary: 0.4,
      tint: true, tintA: 5, tintB: 1.4, stretch: 0.03, bounce: 0.45, fadePow: 0.55 },
    { frame: FLARE, add: true, n: 1, life: [0.07, 0.1], size: [0.45, 0.6], grow: [1.5, 1.5], cA: [3.2, 2.1, 0.9], cB: [1.5, 0.5, 0.1],
      rot: PI, fadePow: 1 },
  ],
  muzzle: [
    { frame: FLARE, add: true, n: 1, life: [0.045, 0.06], lift: 0.06, size: [0.42, 0.56], grow: [1.5, 1.7],
      cA: [5.5, 3.9, 1.7], cB: [2.2, 0.8, 0.15], tint: true, tintA: 5, tintB: 1.5, fadePow: 0.7 },
    { frame: FLAME, add: true, mode: 1, n: 3, life: [0.035, 0.055], speed: [5, 9], cone: 0.28, lift: 0.1,
      size: [0.1, 0.15], grow: [1.2, 1.4], cA: [5, 3.1, 1.1], cB: [2, 0.6, 0.1], len: 0.16, fadePow: 0.6 },
    { frame: SMOKE, n: 2, life: [0.45, 0.85], delay: [0.02, 0.05], speed: [0.8, 2.4], cone: 0.3, up: [0.1, 0.35], lift: 0.1,
      size: [0.1, 0.15], grow: [3.5, 5], grav: -0.02, drag: 2.6, drift: 0.8, spin: 1.2,
      cA: [0.5, 0.5, 0.5], cB: [0.66, 0.66, 0.66], alpha: 0.2, fadeIn: 0.1, fadePow: 1.3 },
  ],
  hit_puff: [
    { frame: SMOKE, n: 5, life: [0.35, 0.75], speed: [0.8, 2.6], cone: 0.75, lift: 0.04,
      size: [0.1, 0.18], grow: [3, 4.2], grav: 0.04, drag: 2.6, drift: 0.5, spin: 1.5,
      cA: [0.47, 0.45, 0.41], cB: [0.6, 0.58, 0.54], vary: 0.15, tint: true, tintB: 1.2, alpha: 0.55, fadeIn: 0.06, fadePow: 1.2 },
    { frame: CHIP, n: 3, life: [0.4, 0.8], speed: [1.5, 4.5], cone: 0.9, size: [0.025, 0.05], grav: 1, drag: 0.4, spin: 16,
      cA: [0.36, 0.35, 0.33], vary: 0.3, tint: true, bounce: 0.3, fadePow: 0.35 },
  ],
  debris: [
    { frame: CHIP, n: 8, life: [1.4, 2.5], speed: [3, 8], cone: 1.0, inherit: 0.5, jit: 0.15,
      size: [0.07, 0.2], grav: 1, drag: 0.25, spin: 13, cA: [0.13, 0.13, 0.14], cAlt: [0.3, 0.29, 0.27], vary: 0.3,
      tint: true, bounce: 0.42, fadePow: 0.3 },
  ],
  glass: [
    { frame: CHIP, n: 12, life: [0.9, 1.7], speed: [1.5, 6], cone: 1.1, inherit: 0.5, jit: 0.2,
      size: [0.035, 0.09], grav: 1, drag: 0.5, spin: 18, cA: [0.62, 0.8, 0.84], cAlt: [0.85, 0.93, 0.95], vary: 0.2,
      tint: true, alpha: 0.8, bounce: 0.32, fadePow: 0.35 },
    { frame: FLARE, add: true, n: 7, life: [0.6, 1.4], speed: [1.5, 6], cone: 1.1, inherit: 0.5, jit: 0.2,
      size: [0.06, 0.13], grav: 1, drag: 0.5, spin: 9, cA: [1.7, 2.1, 2.3], cB: [0.9, 1.2, 1.4], bounce: 0.32,
      twinkle: 3.2, fadePow: 0.5, lit: true },
  ],
  fire: [
    { frame: FLAME, add: true, n: 8, life: [0.45, 0.95], speed: [0, 0.45], cone: 1.2, up: [1.2, 2.7], inherit: 0.4, jit: 0.24, jitY: 0.25,
      size: [0.6, 1.0], grow: [0.45, 0.7], grav: -0.1, drag: 0.6, drift: 0.35, rot: 0.35, spin: 0.6,
      cA: [2.6, 0.6, 0.05], cB: [1.4, 0.1, 0.004], vary: 0.3, alpha: 0.8, fadeIn: 0.18, fadePow: 0.9 },
    { frame: FLARE, add: true, n: 1.4, life: [0.25, 0.45], up: [0.1, 0.4], inherit: 0.4, jit: 0.12, jitY: 0.2, lift: 0.12,
      size: [0.8, 1.2], grow: [1.1, 1.3], cA: [1.3, 0.3, 0.025], cB: [0.7, 0.07, 0.004], alpha: 0.6, fadeIn: 0.4, fadePow: 1 },
    { frame: SMOKE, n: 3, life: [1.7, 2.8], delay: [0.25, 0.5], speed: [0.1, 0.5], cone: 0.8, up: [1.5, 2.4], inherit: 0.3, jit: 0.2, lift: 0.75,
      size: [0.45, 0.7], grow: [3, 4.2], grav: -0.03, drag: 0.7, drift: 0.5, spin: 0.6,
      cA: [0.03, 0.028, 0.027], cB: [0.16, 0.16, 0.17], vary: 0.2, alpha: 0.5, fadeIn: 0.2, fadePow: 1.3 },
    { frame: SPARK, add: true, mode: 1, n: 1.2, life: [0.7, 1.5], speed: [0.3, 1.3], cone: 1.0, up: [1.6, 3.4], jit: 0.2,
      size: [0.03, 0.05], grow: [0.5, 0.5], grav: -0.05, drag: 0.5, drift: 1.2, cA: [5, 2.3, 0.5], cB: [2, 0.3, 0.02],
      stretch: 0.03, twinkle: 5, fadePow: 0.8 },
  ],
  explosion: [
    // t = 0: white-hot flash and ground shock ring
    { frame: FLARE, add: true, n: 1, life: [0.13, 0.13], lift: 0.6, size: [5.5, 5.5], grow: [1.7, 1.7], rot: 0.5,
      cA: [9, 7, 4.2], cB: [3, 1.2, 0.3], fadePow: 0.8 },
    { frame: RING, add: true, mode: 2, n: 1, life: [0.42, 0.42], lift: 0.1, size: [1.6, 1.6], grow: [11, 11],
      cA: [2.4, 1.9, 1.3], cB: [0.8, 0.5, 0.3], alpha: 0.7, fadePow: 1.2 },
    // fireball: additive billows that cool from yellow-white to deep red
    { frame: SMOKE, add: true, n: 14, life: [0.4, 0.8], speed: [2.5, 8], cone: 1.45, up: [0.5, 3], jit: 0.5, lift: 0.5,
      size: [1.3, 2.1], grow: [1.9, 2.5], drag: 3.4, grav: -0.1, spin: 1.5, cA: [5, 1.4, 0.14], cB: [1.2, 0.09, 0.004],
      vary: 0.3, alpha: 0.9, fadeIn: 0.04, fadePow: 1.15 },
    { frame: FLAME, add: true, n: 7, life: [0.35, 0.7], speed: [3, 8], cone: 1.2, up: [2, 5], jit: 0.5, lift: 0.5,
      size: [1.1, 1.7], grow: [0.5, 0.8], drag: 2.4, rot: 0.6, cA: [4.5, 1.1, 0.09], cB: [1.5, 0.12, 0.005], fadePow: 1 },
    // fast streaking sparks
    { frame: SPARK, add: true, mode: 1, n: 26, life: [0.5, 1.25], speed: [9, 25], cone: 1.35, lift: 0.4,
      size: [0.06, 0.11], grow: [0.4, 0.5], grav: 1, drag: 0.9, cA: [8, 4.4, 1.4], cB: [2.6, 0.45, 0.04], vary: 0.4,
      stretch: 0.028, bounce: 0.4, fadePow: 0.6 },
    // low rolling dust skirt
    { frame: SMOKE, n: 9, life: [1.3, 2.4], delay: [0.03, 0.12], speed: [4, 9], cone: [1.25, 1.57], jit: 0.6, jitY: 0.1, lift: 0.3,
      size: [1.1, 1.6], grow: [2.4, 3.2], drag: 2.6, drift: 0.4, spin: 0.8, cA: [0.2, 0.18, 0.15], cB: [0.33, 0.31, 0.28],
      vary: 0.2, alpha: 0.5, fadeIn: 0.1, fadePow: 1.3 },
    // smoke column that keeps rising after the fireball is gone
    { frame: SMOKE, n: 17, life: [2.2, 3.9], delay: [0.1, 0.75], speed: [0.3, 1.6], cone: 1.0, up: [2.2, 5.2], jit: 0.8, lift: 0.9,
      size: [1.4, 2.3], grow: [2.4, 3.3], grav: -0.03, drag: 0.85, drift: 0.45, spin: 0.6,
      cA: [0.022, 0.02, 0.019], cB: [0.17, 0.17, 0.18], vary: 0.25, alpha: 0.72, fadeIn: 0.12, fadePow: 1.3 },
    // glowing embers inside the young column
    { frame: SMOKE, add: true, n: 5, life: [0.6, 1.1], delay: [0.12, 0.4], speed: [0.3, 1.2], cone: 1.0, up: [2.5, 4.5], jit: 0.6, lift: 0.8,
      size: [1.0, 1.5], grow: [1.6, 2], drag: 1.2, spin: 1, cA: [1.6, 0.5, 0.08], cB: [0.4, 0.05, 0.0], alpha: 0.6, fadeIn: 0.25, fadePow: 1.2 },
    { frame: CHIP, n: 14, life: [1.5, 2.6], speed: [6, 17], cone: 1.15, jit: 0.4, lift: 0.4,
      size: [0.1, 0.3], grav: 1, drag: 0.25, spin: 14, cA: [0.07, 0.065, 0.06], cAlt: [0.24, 0.22, 0.2], bounce: 0.4, fadePow: 0.3 },
  ],
  water_splash: [
    { frame: DROP, mode: 1, n: 18, life: [0.55, 1.05], speed: [3, 7.5], cone: 0.55, inherit: 0.25, jit: 0.2, jitY: 0.1,
      size: [0.07, 0.14], grow: [0.7, 0.9], grav: 1, drag: 0.5, cA: [0.78, 0.9, 0.95], cB: [0.7, 0.86, 0.93], vary: 0.15,
      tint: true, alpha: 0.85, stretch: 0.022, fadePow: 0.5 },
    { frame: SMOKE, n: 6, life: [0.5, 0.95], speed: [0.5, 1.8], cone: 0.9, up: [1.4, 3.2], jit: 0.25, jitY: 0.2,
      size: [0.4, 0.6], grow: [2.4, 3.4], grav: 0.5, drag: 1.6, drift: 0.5, spin: 1, cA: [0.85, 0.93, 0.97], cB: [0.9, 0.96, 1.0],
      tint: true, alpha: 0.4, fadeIn: 0.1, fadePow: 1.2 },
    { frame: RING, mode: 2, n: 1, life: [0.85, 0.85], lift: 0.03, size: [0.7, 0.7], grow: [5.5, 5.5],
      cA: [0.86, 0.95, 1.0], tint: true, alpha: 0.6, fadePow: 1.1 },
    { frame: RING, mode: 2, n: 1, life: [1.0, 1.0], delay: [0.22, 0.22], lift: 0.03, size: [0.5, 0.5], grow: [4.6, 4.6],
      cA: [0.86, 0.95, 1.0], tint: true, alpha: 0.38, fadePow: 1.1 },
  ],
  leaves: [
    { frame: LEAF, n: 8, life: [2.4, 4.4], speed: [0.5, 2.2], cone: 1.4, up: [0.4, 1.6], inherit: 0.4, jit: 0.5,
      size: [0.11, 0.2], grav: 0.13, drag: 1.3, drift: 1.4, spin: 5, cA: [0.2, 0.36, 0.08], cAlt: [0.52, 0.42, 0.07], cB: null,
      vary: 0.35, tint: true, alpha: 0.95, twinkle: 1.6, bounce: 0.05, fadePow: 0.4 },
  ],
};

function norm(raw) {
  const s = { ...DEFAULTS, ...raw };
  if (s.lit === null) s.lit = !s.add;
  if (!s.cB) s.cB = s.cA;
  const cone = Array.isArray(s.cone) ? s.cone : [0, s.cone];
  s.cosMin = Math.cos(Math.min(PI, cone[1]));   // widest angle → smallest cosine
  s.cosMax = Math.cos(Math.max(0, cone[0]));
  s.kind = (s.add ? 1 : 0) + 2 * s.mode;
  return Object.freeze(s);
}

/** { [type]: { layers: Layer[], unit: number } } */
export const FX_TYPES = Object.freeze(Object.fromEntries(Object.entries(RAW).map(([name, layers]) => {
  const list = layers.map(norm);
  return [name, Object.freeze({ name, layers: Object.freeze(list), unit: list[0].n })];
})));
export const FX_TYPE_NAMES = Object.freeze(Object.keys(FX_TYPES));
