// venues — walk-in places of the leisure modules (casino, barber, tattoo, date lokanta / club) that are NOT world POIs.
// A venue picks a real building of the deterministic layout near a target point (its FRONT face — local +Z — must face
// a road with a sidewalk in front, away from the existing shops), dresses the facade (lit name sign, door frame, glowing
// floor ring: one merged mesh + one sign texture per venue, only built when the player is within ~260 m) and turns the
// spot in front of the door into a walk-in zone that enters a world/interiors.js room (kind = venue.room).
//   pure: findSite(world, target {x,z}, { taken, avoid }) → { building, door { x, y, z, nx, nz, yaw }, x, z } | null
//   createVenues(game, { interiors() → interiors API, kinds }) → {
//     add({ id, room, name, sub, color, badge, label, target: {x,z}, blip }) → venue | null (site + zone + blip),
//     list, byId(id), near (venue the player stands in, or null), update(dt) (walk-in detection while on foot),
//     enter(id) → bool, door(id) → door data, dispose() }
//   venue = { id, room, name, sub, color, badge, x, z (walk-in point), yaw, door, zone (interiors zone object), blip }
// The interiors zone is { kind: 'venue', id, shop: room, door, poiLabel, x, z, yaw, armed, venue } — interiors.enter(zone)
// builds ROOM_BUILDERS[room] (registered by gameplay/leisureRooms.js).
import * as THREE from 'three';
import { pointInRect } from '../world/layoutGeom.js';

const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const WALK_R = 0.95, SHOW_R = 260;

function buildingsOf(world) {
  const l = world && (world.layout || (world.data && world.data.layout));
  return l && Array.isArray(l.buildings) ? l.buildings : [];
}

/** A building near `target` whose front faces a street (sidewalk then road), not taken, away from `avoid` points. */
export function findSite(world, target, opts = {}) {
  const list = buildingsOf(world);
  if (!list.length || !target) return null;
  const taken = opts.taken || new Set(), avoid = opts.avoid || [];
  const isRoad = typeof world.isRoad === 'function' ? (x, z) => !!world.isRoad(x, z) : () => true;
  const isWater = typeof world.isWater === 'function' ? (x, z) => !!world.isWater(x, z) : () => false;
  const hAt = typeof world.heightAt === 'function' ? (x, z) => num(world.heightAt(x, z)) : () => 0;
  const R = opts.radius || 240;
  const cands = [];
  for (const b of list) {
    if (!b || b.poi || taken.has(b.id)) continue;
    const dx = b.x - target.x, dz = b.z - target.z, d2 = dx * dx + dz * dz;
    if (d2 > R * R) continue;
    if (!(b.w >= 8 && b.d >= 7 && b.w <= 46 && b.d <= 46) || num(b.height, 8) < 4.5) continue;
    if (b.style === 'villa' || b.style === 'shed' || b.style === 'hut' || b.style === 'landmark') continue;
    cands.push([d2, b]);
  }
  cands.sort((a, b) => a[0] - b[0]);
  for (const [, b] of cands) {
    const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
    const fx = b.x + s * b.d / 2, fz = b.z + c * b.d / 2;
    const at = (k) => [fx + s * k, fz + c * k];
    const [x3, z3] = at(3), [x8, z8] = at(8), [x11, z11] = at(11);
    if (isRoad(fx + s * 1.2, fz + c * 1.2) || isRoad(x3, z3)) continue;            // need a pavement in front of the door
    if (!isRoad(x8, z8) && !isRoad(x11, z11)) continue;
    if (isWater(x3, z3) || isWater(x8, z8)) continue;
    const y0 = hAt(fx + s * 0.8, fz + c * 0.8), y3 = hAt(x3, z3);
    if (Math.abs(y0 - y3) > 0.5) continue;
    if (avoid.some((p) => Math.hypot(p.x - fx, p.z - fz) < num(p.r, 22))) continue;
    // nothing else standing in front of the door
    let blocked = false;
    for (const o of list) {
      if (o === b || Math.abs(o.x - x3) > 40 || Math.abs(o.z - z3) > 40) continue;
      if (pointInRect(x3, z3, o, 0.4) || pointInRect(fx + s * 1.5, fz + c * 1.5, o, 0.2)) { blocked = true; break; }
    }
    if (blocked) continue;
    return { building: b, door: { x: fx, y: y0, z: fz, nx: s, nz: c, yaw: Math.atan2(s, c) }, x: fx + s * WALK_R, z: fz + c * WALK_R };
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ facade dressing
function signTexture(name, sub, color) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 128;
  const c = cv.getContext('2d');
  const hex = '#' + (color >>> 0).toString(16).padStart(6, '0');
  c.fillStyle = '#0d0f14'; c.fillRect(0, 0, 512, 128);
  c.strokeStyle = hex; c.lineWidth = 6; c.strokeRect(6, 6, 500, 116);
  c.fillStyle = '#fff6e0'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `800 ${name.length > 16 ? 44 : 54}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
  c.shadowColor = hex; c.shadowBlur = 18;
  c.fillText(name.toLocaleUpperCase('tr-TR'), 256, sub ? 54 : 64);
  if (sub) { c.shadowBlur = 0; c.fillStyle = hex; c.font = `600 24px 'Barlow', sans-serif`; c.fillText(sub, 256, 100); }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildFront(v) {
  const g = new THREE.Group();
  g.name = 'venue:' + v.id;
  const d = v.door;
  // 0.3 m proud of the facade: the culling occluders are the building footprint boxes
  g.position.set(d.x + d.nx * 0.3, d.y, d.z + d.nz * 0.3);
  g.rotation.y = d.yaw;
  const frame = new THREE.MeshLambertMaterial({ color: 0x24262b });
  const glow = new THREE.MeshBasicMaterial({ color: v.color, fog: true });
  const door = new THREE.MeshBasicMaterial({ color: 0xb08a52 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.BoxGeometry(1.9, 2.7, 0.22), frame, 0, 1.35, 0.06);
  add(new THREE.PlaneGeometry(1.4, 2.3), door, 0, 1.17, 0.18);
  for (const x of [-0.7, 0, 0.7]) add(new THREE.BoxGeometry(0.06, 2.3, 0.05), frame, x, 1.17, 0.2);    // glass door mullions
  add(new THREE.BoxGeometry(1.4, 0.06, 0.05), frame, 0, 1.05, 0.2);
  add(new THREE.BoxGeometry(2.9, 0.12, 1.3), frame, 0, 2.78, 0.62);
  add(new THREE.BoxGeometry(2.7, 0.04, 0.04), glow, 0, 2.7, 1.26);
  const tex = signTexture(v.name, v.sub, v.color);
  const k = v.signScale || 1;
  const sign = add(new THREE.PlaneGeometry(3.6 * k, 0.9 * k), new THREE.MeshBasicMaterial({ map: tex, fog: true }), 0, 3.2 + 0.25 * k, 0.16);
  sign.name = 'sign';
  const ring = add(new THREE.RingGeometry(0.62, 0.78, 20), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.85, depthWrite: false }), 0, 0.05, WALK_R - 0.3);
  ring.rotation.x = -Math.PI / 2;
  g.userData.dispose = () => { g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } }); };
  return g;
}

export function createVenues(game, { interiors, kinds } = {}) {
  const list = [];
  const taken = new Set();
  let offs = [];
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('venues', 'venues', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const I = () => (typeof interiors === 'function' ? interiors() : interiors) || null;

  function avoidPoints() {
    const out = [];
    const w = game.world, pois = real(w) && Array.isArray(w.pois) ? w.pois : [];
    for (const p of pois) if (p && Number.isFinite(p.x)) out.push({ x: p.x, z: p.z, r: 26 });
    for (const v of list) out.push({ x: v.door.x, z: v.door.z, r: 30 });
    return out;
  }

  function add(o) {
    if (!real(game.world) || list.some((v) => v.id === o.id)) return null;
    const site = safe(() => findSite(game.world, o.target, { taken, avoid: avoidPoints(), radius: o.radius }));
    if (!site) return null;
    taken.add(site.building.id);
    const v = { ...o, door: site.door, x: site.x, z: site.z, yaw: site.door.yaw, building: site.building, front: null, blip: null, armed: true };
    v.zone = { kind: 'venue', id: o.id, shop: o.room, door: site.door, poiLabel: o.label || o.sub || '', x: v.x, z: v.z, yaw: v.yaw, r: WALK_R, armed: true, venue: v, poi: null, targets: {} };
    const u = ui();
    if (u && u.blips && o.blip !== false) v.blip = safe(() => u.blips.add({ target: { x: v.x, z: v.z }, type: 'shop', badge: o.badge, label: o.blipLabel || o.name, color: '#' + (o.color >>> 0).toString(16).padStart(6, '0'), tag: 'venue' })) || null;
    list.push(v);
    return v;
  }

  let showT = 0;
  function update(dt) {
    const p = game.player;
    if (!p || !p.position) return;
    showT -= dt;
    if (showT <= 0) {
      showT = 0.5;
      for (const v of list) {
        const far = Math.hypot(p.position.x - v.x, p.position.z - v.z) > SHOW_R;
        if (!far && !v.front) { v.front = safe(() => buildFront(v)) || null; if (v.front) game.scene.add(v.front); }
        else if (far && v.front) { game.scene.remove(v.front); safe(() => v.front.userData.dispose()); v.front = null; }
      }
    }
    const it = I();
    if (!it || it.phase !== 'street' || game.mode !== 'play' || p.alive === false) return;
    for (const v of list) {
      const d = Math.hypot(p.position.x - v.x, p.position.z - v.z);
      if (d > WALK_R + 1) { v.armed = true; continue; }
      if (d > WALK_R || p.inVehicle || !v.armed || p.frozen) continue;
      if (typeof v.canEnter === 'function' && !safe(() => v.canEnter(v))) { v.armed = false; continue; }
      v.armed = false;
      enter(v.id);
    }
  }

  function enter(id, opts) {
    const v = list.find((q) => q.id === id), it = I();
    if (!v || !it) return false;
    const w = real(game.wanted) ? game.wanted : null;
    if (w && num(w.level) > 0 && (w.state === undefined || w.state === 'pursuit')) {
      const u = ui(); if (u) safe(() => u.notify('Polis peşindeyken içeri alınmazsın. Önce izini kaybettir.', { seconds: 4 }));
      return false;
    }
    return !!safe(() => it.enter(v.zone, opts));
  }

  return {
    list, add, update, enter,
    byId: (id) => list.find((v) => v.id === id) || null,
    door: (id) => { const v = list.find((q) => q.id === id); return v ? v.door : null; },
    kinds,
    dispose() {
      for (const off of offs) safe(off); offs = [];
      for (const v of list) { if (v.front) { game.scene.remove(v.front); safe(() => v.front.userData.dispose()); } if (v.blip) safe(() => v.blip.remove()); }
      list.length = 0; taken.clear();
    },
  };
}
