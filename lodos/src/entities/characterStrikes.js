// Melee strike poses (fighting styles, gameplay/fitness.js) and exercise poses (gym, gameplay/gymGames.js) for the
// procedural animator (characterAnim.js). Pure functions on the animator's target pose array T (19 bones × Euler XYZ);
// they blend with anim._blend(bone, x, y, z, weight), so the realistic skins (which copy these bones) follow.
//
//   STRIKE                         ids: JAB_R 0 (the animator's classic punch) · JAB_L · HOOK · UPPER · KICK · FRONT ·
//                                  KNEE · ELBOW
//   STRIKE_INFO[id]                { name (TR), dur (s), damage (× fist damage), knock (× knock-back), reach (m extra) }
//   strikePose(anim, id, u, T) → hipsY offset (m)      u = 0..1 progress of the strike (wind-up → hit → recover)
//   EXERCISE                       overlay ids: 'bench' | 'curl' | 'run' | 'bike' | 'idle'
//   exercisePose(anim, kind, phase, k, T, t) → hipsY offset    phase 0..1 (rep / stride), k = blend weight
// Bone conventions (characterModel REST: identity rotations): x − = limb forward / up (arms), thighs − = leg forward,
// shins / forearms: + knee bend / − elbow bend; z + = left arm / leg out to the side, z − = right arm / leg out.
import { BONE as B } from './characterModel.js';

export const STRIKE = Object.freeze({ JAB_R: 0, JAB_L: 1, HOOK: 2, UPPER: 3, KICK: 4, FRONT: 5, KNEE: 6, ELBOW: 7 });
export const STRIKE_INFO = Object.freeze([
  { name: 'Düz yumruk', dur: 0.4, damage: 1, knock: 1, reach: 0 },
  { name: 'Sol direkt', dur: 0.34, damage: 0.95, knock: 0.8, reach: 0 },
  { name: 'Kroşe', dur: 0.42, damage: 1.3, knock: 1.2, reach: 0 },
  { name: 'Aparkat', dur: 0.46, damage: 1.45, knock: 1.6, reach: -0.1 },
  { name: 'Yan tekme', dur: 0.56, damage: 1.7, knock: 1.8, reach: 0.45 },
  { name: 'Ön tekme', dur: 0.5, damage: 1.35, knock: 2.4, reach: 0.35 },
  { name: 'Diz', dur: 0.42, damage: 1.5, knock: 1.3, reach: -0.15 },
  { name: 'Dirsek', dur: 0.38, damage: 1.35, knock: 1.1, reach: -0.2 },
]);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const env = (u, a, b, c, d) => sstep(a, b, u) * (1 - sstep(c, d, u));

function guardL(a, w) { a._blend(B.UAL, -0.75, -0.2, -0.12, w); a._blend(B.LAL, -2.0, 0, 0, w); }
function guardR(a, w) { a._blend(B.UAR, -0.75, 0.2, 0.12, w); a._blend(B.LAR, -2.0, 0, 0, w); }

/** Strike pose for id (≥ 1; 0 is drawn by the animator itself). Returns a hips height offset. */
export function strikePose(a, id, u, T) {
  const guard = env(u, 0, 0.14, 0.78, 1), ext = env(u, 0.2, 0.42, 0.55, 0.88), wind = env(u, 0, 0.18, 0.2, 0.38);
  switch (id) {
    case STRIKE.JAB_L: {
      a._blend(B.UAL, mix(-0.6 + 0.4 * wind, -1.52, ext), -0.15, mix(-0.1, -0.28, ext), guard);
      a._blend(B.LAL, mix(-2.0, -0.1, ext), 0, 0, guard);
      guardR(a, guard);
      T[B.CHEST * 3 + 1] -= 0.55 * ext - 0.2 * wind; T[B.SPINE * 3 + 1] -= 0.22 * ext;
      T[B.SPINE * 3] += 0.1 * ext; T[B.HIPS * 3 + 1] -= 0.12 * ext;
      return 0;
    }
    case STRIKE.HOOK: {   // left hook: elbow up at shoulder height, the body turns the fist across
      const sw = env(u, 0.22, 0.5, 0.6, 0.9);
      a._blend(B.UAL, mix(-0.8, -1.45, sw), mix(0.1, -0.5, sw), mix(0.2, 1.25, guard) - 0.55 * sw, guard);
      a._blend(B.LAL, mix(-1.9, -1.45, sw), 0, 0, guard);
      guardR(a, guard);
      T[B.CHEST * 3 + 1] += 0.45 * wind - 0.85 * sw; T[B.SPINE * 3 + 1] += 0.2 * wind - 0.35 * sw;
      T[B.HIPS * 3 + 1] -= 0.25 * sw; T[B.SPINE * 3 + 2] -= 0.08 * sw;
      return -0.03 * sw;
    }
    case STRIKE.UPPER: {  // right uppercut: dip, then drive the fist up under the chin
      const dip = env(u, 0, 0.22, 0.3, 0.5), up = env(u, 0.28, 0.5, 0.6, 0.9);
      a._blend(B.UAR, mix(-0.35 + 0.3 * dip, -1.75, up), 0.1, mix(0.15, 0.05, up), guard);
      a._blend(B.LAR, mix(-1.7, -1.9, up), 0, 0, guard);
      guardL(a, guard);
      T[B.SPINE * 3] += 0.28 * dip - 0.18 * up; T[B.CHEST * 3] += 0.1 * dip - 0.12 * up;
      T[B.CHEST * 3 + 1] += 0.45 * up - 0.15 * dip; T[B.HIPS * 3 + 1] += 0.15 * up;
      a._blend(B.LLL, 0.35 * dip, 0, 0, dip); a._blend(B.LLR, 0.35 * dip, 0, 0, dip);
      return -0.09 * dip + 0.02 * up;
    }
    case STRIKE.KICK: {   // right roundhouse: chamber, pivot, snap the shin round at belt height
      const ch = env(u, 0.05, 0.3, 0.7, 0.95), snap = env(u, 0.3, 0.48, 0.58, 0.8);
      a._blend(B.ULR, mix(-0.9, -1.25, snap), mix(0, 0.5, snap), mix(-0.4, -1.0, snap), ch);
      a._blend(B.LLR, mix(1.9, 0.18, snap), 0, 0, ch);
      a._blend(B.FTR, 0.55, 0, 0, ch);
      a._blend(B.ULL, -0.12, 0, 0.12, ch); a._blend(B.LLL, 0.3, 0, 0, ch);
      guardL(a, guard); guardR(a, guard * 0.8);
      T[B.SPINE * 3 + 2] += 0.42 * ch; T[B.CHEST * 3 + 2] += 0.2 * ch; T[B.SPINE * 3] -= 0.12 * ch;
      T[B.HIPS * 3 + 1] -= 0.45 * snap; T[B.CHEST * 3 + 1] += 0.35 * snap; T[B.HIPS * 3 + 2] += 0.15 * ch;
      return -0.05 * ch;
    }
    case STRIKE.FRONT: {  // right push kick: knee up, heel straight out
      const ch = env(u, 0.05, 0.28, 0.72, 0.95), snap = env(u, 0.3, 0.46, 0.56, 0.8);
      a._blend(B.ULR, mix(-1.45, -1.5, snap), 0, -0.05, ch);
      a._blend(B.LLR, mix(2.0, 0.1, snap), 0, 0, ch);
      a._blend(B.FTR, mix(0.6, -0.2, snap), 0, 0, ch);
      a._blend(B.LLL, 0.25, 0, 0, ch);
      guardL(a, guard); guardR(a, guard);
      T[B.SPINE * 3] -= 0.22 * snap; T[B.CHEST * 3] -= 0.12 * snap;
      return -0.04 * ch;
    }
    case STRIKE.KNEE: {   // clinch knee: both hands pull down, right knee drives up
      const k = env(u, 0.12, 0.38, 0.55, 0.85);
      a._blend(B.UAL, -1.45, -0.2, -0.1, guard); a._blend(B.LAL, -1.2 + 0.4 * k, 0, 0, guard);
      a._blend(B.UAR, -1.45, 0.2, 0.1, guard); a._blend(B.LAR, -1.2 + 0.4 * k, 0, 0, guard);
      a._blend(B.ULR, -1.75, 0, -0.08, k); a._blend(B.LLR, 2.1, 0, 0, k); a._blend(B.FTR, 0.7, 0, 0, k);
      T[B.SPINE * 3] += 0.2 * k; T[B.CHEST * 3] += 0.12 * k;
      return 0.03 * k;
    }
    case STRIKE.ELBOW: {  // right horizontal elbow
      const sw = env(u, 0.2, 0.42, 0.55, 0.85);
      a._blend(B.UAR, mix(-0.9, -1.5, sw), mix(-0.2, 0.55, sw), mix(-0.9, -0.3, sw), guard);
      a._blend(B.LAR, -2.45, 0, 0, guard);
      guardL(a, guard);
      T[B.CHEST * 3 + 1] += 0.85 * sw - 0.3 * wind; T[B.SPINE * 3 + 1] += 0.3 * sw; T[B.HIPS * 3 + 1] += 0.2 * sw;
      return 0;
    }
    default: return 0;
  }
}

export const EXERCISE = Object.freeze(['bench', 'curl', 'run', 'bike', 'idle']);

/** Exercise overlay (the gym module rotates / places model.group for 'bench'). phase 0..1, k = weight. */
export function exercisePose(a, kind, phase, k, T, t) {
  if (!(k > 0.001)) return 0;
  const TAU = Math.PI * 2;
  switch (kind) {
    case 'bench': {      // on the back: phase 0 = bar on the chest, 1 = arms locked out (towards the ceiling = body forward)
      const p = sstep(0, 1, phase);
      a._blend(B.UAL, mix(-0.35, -1.5, p), 0, mix(1.05, 0.2, p), k); a._blend(B.LAL, mix(-1.75, -0.1, p), 0, 0, k);
      a._blend(B.UAR, mix(-0.35, -1.5, p), 0, mix(-1.05, -0.2, p), k); a._blend(B.LAR, mix(-1.75, -0.1, p), 0, 0, k);
      a._blend(B.ULL, -1.35, 0, 0.18, k); a._blend(B.LLL, 1.45, 0, 0, k); a._blend(B.FTL, 0.1, 0, 0, k);
      a._blend(B.ULR, -1.35, 0, -0.18, k); a._blend(B.LLR, 1.45, 0, 0, k); a._blend(B.FTR, 0.1, 0, 0, k);
      a._blend(B.SPINE, 0, 0, 0, k); a._blend(B.CHEST, -0.05, 0, 0, k); a._blend(B.HIPS, 0, 0, 0, k);
      a._blend(B.NECK, 0.1, 0, 0, k); a._blend(B.HEAD, 0, 0, 0, k);
      return 0;
    }
    case 'curl': {       // standing dumbbell curls, alternating (phase 0..0.5 left, 0.5..1 right)
      const l = Math.sin(Math.min(1, phase * 2) * Math.PI), r = Math.sin(Math.max(0, phase * 2 - 1) * Math.PI);
      a._blend(B.UAL, -0.12 - 0.25 * l, 0, 0.12, k); a._blend(B.LAL, mix(-0.15, -2.35, l), 0, 0, k);
      a._blend(B.UAR, -0.12 - 0.25 * r, 0, -0.12, k); a._blend(B.LAR, mix(-0.15, -2.35, r), 0, 0, k);
      T[B.SPINE * 3] -= 0.05 * k * (l + r);
      return 0;
    }
    case 'run': {        // running in place on the treadmill (phase = stride 0..1)
      const s = Math.sin(phase * TAU), c = Math.cos(phase * TAU);
      a._blend(B.ULL, -0.55 * s - 0.15, 0, 0.04, k); a._blend(B.LLL, 0.35 + 0.75 * Math.max(0, c), 0, 0, k); a._blend(B.FTL, 0.15, 0, 0, k);
      a._blend(B.ULR, 0.55 * s - 0.15, 0, -0.04, k); a._blend(B.LLR, 0.35 + 0.75 * Math.max(0, -c), 0, 0, k); a._blend(B.FTR, 0.15, 0, 0, k);
      a._blend(B.UAL, 0.55 * s - 0.2, 0, 0.12, k); a._blend(B.LAL, -1.45, 0, 0, k);
      a._blend(B.UAR, -0.55 * s - 0.2, 0, -0.12, k); a._blend(B.LAR, -1.45, 0, 0, k);
      T[B.SPINE * 3] += 0.12 * k; T[B.CHEST * 3 + 1] += 0.12 * s * k;
      return (0.03 * Math.abs(Math.sin(phase * TAU)) - 0.03) * k;
    }
    case 'bike': {       // seated pedalling, hands on the bars (the 'sit' pose underneath supplies the seat)
      const s = Math.sin(phase * TAU), c = Math.cos(phase * TAU);
      a._blend(B.ULL, -1.25 - 0.35 * s, 0, 0.08, k); a._blend(B.LLL, 1.35 + 0.5 * s + 0.1 * c, 0, 0, k);
      a._blend(B.ULR, -1.25 + 0.35 * s, 0, -0.08, k); a._blend(B.LLR, 1.35 - 0.5 * s - 0.1 * c, 0, 0, k);
      a._blend(B.UAL, -1.0, 0, 0.18, k); a._blend(B.LAL, -0.5, 0, 0, k);
      a._blend(B.UAR, -1.0, 0, -0.18, k); a._blend(B.LAR, -0.5, 0, 0, k);
      T[B.SPINE * 3] += 0.3 * k; T[B.HIPS * 3 + 1] += 0.06 * s * k;
      return 0;
    }
    case 'idle': {       // catching the breath: hands on the hips
      const b = 0.04 * Math.sin(t * 5);
      a._blend(B.UAL, -0.1, 0, 0.55, k); a._blend(B.LAL, -1.6, 0, 0, k);
      a._blend(B.UAR, -0.1, 0, -0.55, k); a._blend(B.LAR, -1.6, 0, 0, k);
      T[B.SPINE * 3] += (0.15 + b) * k;
      return 0;
    }
    default: return 0;
  }
}
