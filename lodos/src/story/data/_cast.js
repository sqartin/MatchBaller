// Shared casting helpers for the mission scripts (original characters of LODOS, set in İstanbul).
export const DENIZ = 'Deniz', RIZA = 'Rıza Usta', SELIN = 'Selin', BARON = 'Baron', TEKIN = 'Komiser Tekin';

/** A standing spot beside a kerb POI: `right` metres toward the building, facing the street. */
export function stand(m, where, right = 4, forward = 0) {
  const p = m.offset(where, right, forward);
  p.yaw += Math.PI / 2;
  return p;
}
export const riza = (m, at, o = {}) => m.spawnNpc({ preset: 'riza', name: RIZA, team: 'ally', at, health: 200, ...o });
export const selin = (m, at, o = {}) => m.spawnNpc({ preset: 'selin', name: SELIN, team: 'ally', at, health: 200, ...o });
export const baron = (m, at, o = {}) => m.spawnNpc({ preset: 'baron', name: BARON, team: 'gang', at, ...o });
export const tekin = (m, at, o = {}) => m.spawnNpc({ preset: 'komiser', name: TEKIN, team: 'ally', at, health: 200, ...o });
export const gang = (m, at, i = 0, o = {}) => m.spawnNpc({ preset: i % 2 ? 'gang_b' : 'gang_a', team: 'gang', at, weapon: 'pistol', health: 80, accuracy: 0.32, behavior: 'guard', ...o });

/** Close shot on a speaker for m.cutscene, seen from the player's side. */
export const talkShot = (npc, lines, o = {}) => ({ at: npc.character || npc, toward: 'player', from: [1.3, 1.6, 2.8], lookUp: 1.5, fov: 40, lines, ...o });
/** Wide establishing shot of a place. */
export const wideShot = (at, lines, o = {}) => ({ at, from: [7, 5, -14], lookUp: 1.2, fov: 50, move: [0, 0.15, 0.6], lines, ...o });

/** Get an npc into a seat: let the AI walk for a moment, then seat it for sure. */
export async function board(m, npc, vehicle, seat) {
  if (!npc.character) return;
  npc.enterVehicle(vehicle, seat);
  let t = 6;
  await m.until((dt) => { t -= dt; return t <= 0 || npc.character.vehicle === vehicle; }, { solve: () => { t = 0; } });
  if (npc.character.vehicle !== vehicle && npc.alive) npc.character.enterVehicle(vehicle, seat);
}

/**
 * Enemy cars rammed by (or ramming) the player's car take extra damage. Collision damage never detonates a vehicle
 * outright: a beaten car catches fire (it blows up a few seconds later), its driver gives up and onOut(vehicle) fires.
 */
export function ramBonus(m, targets, perMs = 30, onOut) {
  const out = new Set();
  m.on('vehicle:collision', (e) => {
    if (!e || !e.vehicle || !e.otherEntity) return;
    const a = e.vehicle, b = e.otherEntity, pv = m.player.vehicle;
    if (!pv || !(e.speed > 4)) return;
    const hit = a === pv ? b : b === pv ? a : null;
    if (hit && targets.includes(hit) && hit.alive) hit.takeDamage(e.speed * perMs, { type: 'vehicle', source: m.player.character });
  });
  m.every(() => {
    for (const v of targets) {
      if (out.has(v) || (v.alive && !v.onFire)) continue;
      out.add(v);
      if (v.alive) { const d = m.driver(v); if (d) d.stop(); v.controls.throttle = 0; v.controls.handbrake = true; }
      if (onOut) onOut(v);
    }
  });
  return out;
}

export const touch = (m) => m.game.input && m.game.input.scheme === 'touch';
