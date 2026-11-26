// Tables + pure rules of gameplay/fitness.js (body stats, skills, fighting styles). No state, no DOM.
//
//   BODY            { fat, muscle, stamina } → { name (TR), start, color }         values 0..100
//   SKILLS          ordered [{ id, name (TR), group: 'weapon'|'vehicle', weapon?, toast }]   points 0..SKILL_MAX
//   LEVELS          [{ id, name, min }]  Acemi 0 · Orta ORTA_AT · Usta SKILL_MAX
//   levelOf(points) → 0 | 1 | 2,   levelName(points)
//   weaponSkillId(weaponId) → skill id | null     (fist / rocket: none)
//   weaponEffects(points, skillId, out) → out { spread, reload, rate, assist }       multipliers (1 = none)
//   STYLES          { temel, boks, kickboks, sokak } → { name, desc, combo: [STRIKE ids], rate, damage, needMuscle }
//   GAINS           every tunable rate of the body / skill model (per second, per hit, per meal, gym caps)
import { STRIKE } from '../entities/characterStrikes.js';

export const BODY = Object.freeze({
  fat: { name: 'Yağ', start: 12, color: '#e8a33d' },
  muscle: { name: 'Kas', start: 6, color: '#e0553d' },
  stamina: { name: 'Dayanıklılık', start: 15, color: '#5fbf8f' },
});

export const SKILL_MAX = 1000, ORTA_AT = 350;
export const LEVELS = Object.freeze([
  { id: 0, name: 'Acemi', min: 0 },
  { id: 1, name: 'Orta', min: ORTA_AT },
  { id: 2, name: 'Usta', min: SKILL_MAX },
]);
export const levelOf = (pts) => (pts >= SKILL_MAX ? 2 : pts >= ORTA_AT ? 1 : 0);
export const levelName = (pts) => LEVELS[levelOf(pts)].name;

export const SKILLS = Object.freeze([
  { id: 'pistol', name: 'Tabanca', group: 'weapon', weapon: 'pistol', toast: 'Tabanca becerisi' },
  { id: 'smg', name: 'Hafif makineli', group: 'weapon', weapon: 'smg', toast: 'Hafif makineli becerisi' },
  { id: 'rifle', name: 'Piyade tüfeği', group: 'weapon', weapon: 'rifle', toast: 'Tüfek becerisi' },
  { id: 'shotgun', name: 'Pompalı', group: 'weapon', weapon: 'shotgun', toast: 'Pompalı becerisi' },
  { id: 'sniper', name: 'Keskin nişancı', group: 'weapon', weapon: 'sniper', toast: 'Keskin nişancı becerisi' },
  { id: 'driving', name: 'Araba sürme', group: 'vehicle', toast: 'Sürüş becerisi' },
  { id: 'bike', name: 'Motosiklet', group: 'vehicle', toast: 'Motosiklet becerisi' },
  { id: 'cycling', name: 'Bisiklet', group: 'vehicle', toast: 'Bisiklet becerisi' },
  { id: 'flying', name: 'Uçak kullanma', group: 'vehicle', toast: 'Uçuş becerisi' },
  { id: 'swimming', name: 'Yüzme', group: 'vehicle', toast: 'Yüzme becerisi' },
]);
export const SKILL_IDS = Object.freeze(SKILLS.map((s) => s.id));
const BY_WEAPON = { pistol: 'pistol', smg: 'smg', rifle: 'rifle', shotgun: 'shotgun', sniper: 'sniper' };
export const weaponSkillId = (wid) => BY_WEAPON[wid] || null;

/** Weapon-skill multipliers: Acemi → Usta = wider → tighter spread, slower → faster reload, + aim-assist range; Usta
 *  pistol / SMG fire faster (stand-in for dual wielding). */
export function weaponEffects(pts, id, out) {
  const k = Math.max(0, Math.min(1, pts / SKILL_MAX)), usta = pts >= SKILL_MAX;
  out.spread = 1.3 - 0.55 * k;                 // 1.30 … 0.75
  out.reload = 1.12 - 0.37 * k;                // 1.12 … 0.75
  out.rate = usta && (id === 'pistol' || id === 'smg') ? 0.72 : 1;
  out.assist = 0.85 + 0.4 * k;                 // 0.85 … 1.25
  return out;
}

export const STYLES = Object.freeze({
  temel: { name: 'Temel', desc: 'Sokakta öğrendiğin düz yumruk.', combo: [STRIKE.JAB_R], rate: 1, damage: 1, needMuscle: 0 },
  boks: { name: 'Boks', desc: 'Sol direkt, sağ direkt, kroşe, aparkat. Hızlı seri.', combo: [STRIKE.JAB_L, STRIKE.JAB_R, STRIKE.HOOK, STRIKE.UPPER], rate: 0.78, damage: 1.1, needMuscle: 20 },
  kickboks: { name: 'Kick boks', desc: 'Yumruk serisini yan ve ön tekmeyle bitirir. Uzun menzil, sert itiş.', combo: [STRIKE.JAB_L, STRIKE.JAB_R, STRIKE.KICK, STRIKE.HOOK, STRIKE.FRONT], rate: 0.88, damage: 1.15, needMuscle: 30 },
  sokak: { name: 'Sokak dövüşü', desc: 'Diz, dirsek, kafa. Kirli ama etkili.', combo: [STRIKE.JAB_R, STRIKE.ELBOW, STRIKE.KNEE, STRIKE.JAB_L, STRIKE.UPPER], rate: 0.85, damage: 1.2, needMuscle: 40 },
});
export const STYLE_IDS = Object.freeze(Object.keys(STYLES));

export const GAINS = Object.freeze({
  // stamina (0..100) per second of activity
  staminaSprint: 0.075, staminaRun: 0.02, staminaSwim: 0.05, staminaSwimFast: 0.09, staminaCycle: 0.05,
  // fat burned per second of activity
  burnSprint: 0.025, burnRun: 0.008, burnSwim: 0.03, burnCycle: 0.02,
  // meals: fat per meal, more when eating again within MEAL_FULL s (overeating)
  fatMeal: 1.2, fatOvereat: 4, mealFull: 240,
  // starving: after HUNGRY s without food (game time) fat burns, then muscle
  hungry: 2400, starveFat: 0.004, starveMuscle: 0.0015,
  // weapon skill points
  hit: 5, kill: 12, head: 4,
  // vehicle / swim skill points per second
  driving: 0.8, drivingFast: 1.4, bike: 1.1, cycling: 1.4, flying: 1.6, swimming: 1.6,
  // gym (per completed rep / per second on the cardio machines); daily caps per game day
  repMuscle: 0.32, repFat: 0.12, repEnergy: 0.07, cardioStamina: 0.16, cardioFat: 0.06, cardioEnergy: 0.022,
  capMuscle: 8, capStamina: 10, bagMuscle: 0.06,
  // sprint energy (0..1): sprint seconds at stamina 0 / extra per stamina point; regen per second
  sprintBase: 7, sprintPer: 0.33, regen: 0.16, exhaustedUntil: 0.3,
});

export const clamp100 = (v) => (v < 0 ? 0 : v > 100 ? 100 : v);
