// Weapon catalogue (pure data, dependency-free). Frozen ids: fist, pistol, smg, shotgun, rifle.
// Shared by gameplay/combat.js (rules), gameplay/pickups.js (loot + captions) and the HUD.
//
// Each entry:
//   id, name (Turkish display name), model (fictional model name, '' for fists)
//   damage        per pellet at point-blank against a 100-health character
//   rpm           rounds per minute (cadence is enforced by combat.fire)
//   range         metres (hitscan length)
//   spread        base cone half-angle in radians (standing still, first shot)
//   mag, reserveMax, reloadTime (s), auto (hold to fire), pellets, melee
//   recoil        0..1 feedback strength (camera kick, haptics)
//   noise         alert radius in metres (AI / witnesses hear the shot within it)
//   heat          spread gained per shot (0..1 scale, see combat.js), falloffStart (fraction of range with full damage),
//                 falloffMin (damage multiplier at maximum range), defaultAmmo (rounds granted by a pickup with no amount),
//                 sound (one-shot name), tracer (hex colour)
//
// Balance (100 health): pistol 4 hits (2 head shots up to 30 m: full damage to half its range), smg 6, shotgun 1 blast up close (2 from mid range), rifle 3. Head shots count double.

const def = (o) => Object.freeze({
  model: '', pellets: 1, melee: false, auto: false, recoil: 0, noise: 0, heat: 0.1,
  falloffStart: 0.4, falloffMin: 0.5, reserveMax: 0, reloadTime: 0, mag: 0, spread: 0,
  defaultAmmo: (o.mag || 0) * 2, sound: o.melee ? 'punch' : `gun_${o.id}`, tracer: 0xffe2a0,
  ...o,
});

export const WEAPONS = Object.freeze({
  fist: def({
    id: 'fist', name: 'Yumruk', melee: true,
    damage: 17, damageMin: 14, damageMax: 20, rpm: 110, range: 1.5,
  }),
  pistol: def({
    id: 'pistol', name: 'Tabanca', model: 'Kırlangıç 9',
    damage: 26, rpm: 300, range: 60, spread: 0.011, mag: 12, reserveMax: 120, reloadTime: 1.3,
    auto: false, recoil: 0.45, noise: 45, heat: 0.2, falloffStart: 0.5,
  }),
  smg: def({
    id: 'smg', name: 'Hafif Makineli', model: 'Arı-45',
    damage: 17, rpm: 720, range: 50, spread: 0.024, mag: 30, reserveMax: 240, reloadTime: 1.8,
    auto: true, recoil: 0.3, noise: 50, heat: 0.085,
  }),
  shotgun: def({
    id: 'shotgun', name: 'Pompalı', model: 'Poyraz 12',
    damage: 15, pellets: 8, rpm: 70, range: 28, spread: 0.062, mag: 6, reserveMax: 48, reloadTime: 2.4,
    auto: false, recoil: 1, noise: 65, heat: 0.3, falloffStart: 0.3, falloffMin: 0.25, tracer: 0xffd08a,
  }),
  rifle: def({
    id: 'rifle', name: 'Piyade Tüfeği', model: 'Bozdağ 7.62',
    damage: 36, rpm: 480, range: 110, spread: 0.007, mag: 30, reserveMax: 180, reloadTime: 2.1,
    auto: true, recoil: 0.6, noise: 75, heat: 0.12,
  }),
});

/** Canonical order (weapon wheel / next / prev). */
export const WEAPON_IDS = Object.freeze(['fist', 'pistol', 'smg', 'shotgun', 'rifle']);
export const FIREARM_IDS = Object.freeze(['pistol', 'smg', 'shotgun', 'rifle']);

/** Damage multiplier at `distance` metres for weapon `w` (1 up to falloffStart·range, then linear down to falloffMin). */
export function damageFalloff(w, distance) {
  const start = w.range * w.falloffStart;
  if (!(distance > start)) return 1;
  const t = (distance - start) / Math.max(1e-3, w.range - start);
  return t >= 1 ? w.falloffMin : 1 + (w.falloffMin - 1) * t;
}
