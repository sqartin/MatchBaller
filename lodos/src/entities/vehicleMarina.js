// Moored boats: jet skis, speedboats and fishing skiffs tied up along the piers / jetties of the layout (layout.decks,
// read-only) — spawned as 'parked' vehicles when the camera comes within SPAWN_R, removed again beyond DESPAWN_R
// unless somebody took them. Deterministic per mooring (the same pier always holds the same boats).
// Owned by the vehicles system (vehicles.marina); no system of its own.
//
// API
//   createMarina(game, vehicles) → marina
//   marina.moorings   [{ x, z, yaw, type, vehicle|null, deck }]   (built lazily from the layout on the first update)
//   marina.nearest(x, z) → mooring|null      closest mooring (dev menu: "spawn a boat at the nearest pier")
//   marina.update(dt), marina.dispose()
import { hash2 } from '../core/rng.js';
import { VEHICLE_DEFS } from './vehicleDefs.js';

const SPAWN_R = 170, DESPAWN_R = 250, LOST_R = 420;
const TYPES = ['yunus', 'lodos23', 'cektiri', 'yunus', 'cektiri'];
const COLORS = { yunus: [0xe2601c, 0x1f6fd0, 0xe9b40c, 0x6cbf2a, 0xf1f1ee], lodos23: [0x14284a, 0x2a5f93, 0xa8201c, 0x0f6f78], cektiri: [0x2a5f93, 0xf1f1ee, 0xa8201c, 0x254a38] };
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);

export function createMarina(game, vehicles) {
  let built = false, tick = 0;
  const moorings = [];

  function water(w, x, z, need) {
    if (!w || typeof w.isSea !== 'function' || !w.isSea(x, z)) return false;
    const g = typeof w.groundAt === 'function' ? num(w.groundAt(x, z), -9) : -9;
    return g < -0.5 - need;
  }

  function build() {
    built = true;
    const w = game.world, layout = w && !w.isStub ? w.layout : null;
    const decks = layout && Array.isArray(layout.decks) ? layout.decks : [];
    for (const d of decks) {
      if (d.type !== 'pier' && d.type !== 'jetty') continue;
      const yaw = num(d.yaw), ax = Math.cos(yaw), az = -Math.sin(yaw), bx = Math.sin(yaw), bz = Math.cos(yaw);
      // long axis of the rect, side normal across it
      const longW = d.w >= d.d;
      const lx = longW ? ax : bx, lz = longW ? az : bz, nx = longW ? bx : ax, nz = longW ? bz : az;
      const len = longW ? d.w : d.d, wid = longW ? d.d : d.w;
      const slots = Math.max(1, Math.min(3, Math.floor(len / 22)));
      for (let k = 0; k < slots; k++) for (const side of [1, -1]) {
        const h = hash2(moorings.length + 17, Math.round(d.x), Math.round(d.z));
        if (h < 0.35) continue;
        const type = TYPES[Math.floor(hash2(Math.round(d.x * 3 + k), Math.round(d.z * 3 + side), 7) * TYPES.length) % TYPES.length];
        const def = VEHICLE_DEFS[type];
        const off = (k + 0.5) / slots - 0.5;
        const gap = wid / 2 + def.width / 2 + 0.7;
        const x = d.x + lx * off * len * 0.8 + nx * gap * side, z = d.z + lz * off * len * 0.8 + nz * gap * side;
        const fx = x + lx * def.length * 0.5, fz = z + lz * def.length * 0.5, rx = x - lx * def.length * 0.5, rz = z - lz * def.length * 0.5;
        if (!water(w, x, z, def.draft + 0.6) || !water(w, fx, fz, def.draft + 0.3) || !water(w, rx, rz, def.draft + 0.3)) continue;
        // keep moorings apart
        if (moorings.some((m) => (m.x - x) ** 2 + (m.z - z) ** 2 < 49)) continue;
        const flip = hash2(k, side, Math.round(d.x)) > 0.5 ? Math.PI : 0;
        const pal = COLORS[type];
        moorings.push({ x, z, yaw: Math.atan2(lx, lz) + flip, type, color: pal[Math.floor(h * 97) % pal.length], vehicle: null, deck: d.id || d.name || '', gone: false });
      }
    }
  }

  function occupied(v) { return !!(v && (v.driver || (v.occupants && v.occupants.length) || v.isPlayerVehicle)); }

  const marina = {
    moorings,
    nearest(x, z) {
      if (!built) build();
      let best = null, bd = Infinity;
      for (const m of moorings) { const d = (m.x - x) ** 2 + (m.z - z) ** 2; if (d < bd) { bd = d; best = m; } }
      return best;
    },
    update(dt) {
      tick -= dt;
      if (tick > 0) return;
      tick = 0.75;
      if (!built) { const w = game.world; if (!w || w.isStub || !w.layout) return; build(); }
      const cam = game.camera.position;
      for (const m of moorings) {
        const d2 = (m.x - cam.x) ** 2 + (m.z - cam.z) ** 2;
        const v = m.vehicle;
        if (v) {
          if (vehicles.list.indexOf(v) < 0) { m.vehicle = null; m.gone = true; continue; }       // removed by someone else
          const vd2 = (v.position.x - cam.x) ** 2 + (v.position.z - cam.z) ** 2;
          const moved = (v.position.x - m.x) ** 2 + (v.position.z - m.z) ** 2 > 36;
          if (occupied(v)) { if (moved) m.gone = true; continue; }
          if ((!moved && d2 > DESPAWN_R * DESPAWN_R) || (moved && vd2 > LOST_R * LOST_R) || (!v.alive && vd2 > 120 * 120)) {
            vehicles.despawn(v); m.vehicle = null; if (moved || !v.alive) m.gone = true;
          }
        } else if (d2 < SPAWN_R * SPAWN_R) {
          if (m.gone) { if (d2 > (SPAWN_R - 40) ** 2) m.gone = false; continue; }             // taken earlier: comes back later
          let blocked = false;
          for (const o of vehicles.list) if ((o.position.x - m.x) ** 2 + (o.position.z - m.z) ** 2 < 16) { blocked = true; break; }
          if (blocked) continue;
          m.vehicle = vehicles.spawn(m.type, { position: [m.x, -0.5, m.z], yaw: m.yaw, color: m.color, mode: 'parked' }) || null;
        } else if (m.gone && d2 > DESPAWN_R * DESPAWN_R) m.gone = false;
      }
    },
    dispose() {
      for (const m of moorings) if (m.vehicle && !occupied(m.vehicle) && vehicles.list.indexOf(m.vehicle) >= 0) vehicles.despawn(m.vehicle);
      moorings.length = 0; built = false;
    },
  };
  return marina;
}
