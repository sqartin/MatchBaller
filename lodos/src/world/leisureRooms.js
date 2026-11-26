// Leisure interiors for world/interiors.js (registered into interiorRooms.ROOM_BUILDERS on import):
//   'casino'  Altın Boğaz Kulüp — roulette + blackjack tables with croupiers, a row of slot machines, the horse-race
//             betting wall (bookie counter + screens), a bar, chandeliers, gold neon trim, guests.
//   'barber'  Berber — chequered floor, two barber chairs before a mirror wall, sink counter, barber pole, barber.
//   'tattoo'  Dövme stüdyosu — dark walls, flash-art frames, reclining tattoo chair under a lamp, tattoo artist.
//   'lokanta' Lokanta (dates) — wood + white cloth tables for two, candles, meze counter, waiter.
//   'club'    Gece kulübü (dates) — glowing dance floor, DJ booth, bar, neon, dancers.
// Same spec contract as interiorRooms.js plus `spots`: [{ id, x, z, r, label, short, stand?: { x, z, yaw }, seat?,
//   view?: { position, lookAt, fov } }] — interaction points read by the leisure modules (gameplay/casino.js, salon.js,
//   dating.js) through interiors.spec; spec.talk stays null (interiors' own staff prompt is not used here).
import { ROOM_BUILDERS } from './interiorRooms.js';
import { SIGN } from './buildingSigns.js';

const H = 3.6;
const OUT = {
  croupier: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0x15161a, accent: 0xb8202a, bottomColor: 0x15161a, shoeColor: 0x0d0d0f },
  croupierF: { top: 'suit', bottom: 'skirt', hat: null, glasses: false, topColor: 0x15161a, accent: 0xb8202a, bottomColor: 0x15161a, shoeColor: 0x0d0d0f },
  barber: { top: 'long', bottom: 'pants', hat: null, glasses: false, topColor: 0xf2f2ee, bottomColor: 0x22252b, shoeColor: 0x111113 },
  tattoo: { top: 'tee', bottom: 'pants', hat: 'beanie', hatColor: 0x1b1c20, glasses: false, topColor: 0x18181b, bottomColor: 0x22252b, shoeColor: 0x111113 },
  waiter: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0xf4f1ea, accent: 0x1d1e22, bottomColor: 0x1b1c20, shoeColor: 0x111111 },
  dj: { top: 'bomber', bottom: 'pants', hat: 'beanie', hatColor: 0xff3fa4, glasses: true, topColor: 0x1d1e22, accent: 0x29d3ff, bottomColor: 0x15161a, shoeColor: 0xf0f0ee },
  guest1: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0x2b3a4e, accent: 0xf2f2ee, bottomColor: 0x2b3a4e, shoeColor: 0x1a1a1c },
  guest2: { top: 'dress', bottom: 'skirt', hat: null, glasses: false, topColor: 0x9a1b3a, bottomColor: 0x9a1b3a, shoeColor: 0x111111 },
  guest3: { top: 'long', bottom: 'pants', hat: null, glasses: true, topColor: 0xe0c27a, bottomColor: 0x22252b, shoeColor: 0x2a1a12 },
};

function stool(B, x, z, top) { B.color(0x2a2a2c).cyl(x, z, 0.04, 0, 0.7, 6); B.color(top).cyl(x, z, 0.2, 0.68, 0.76, 10); }

// ------------------------------------------------------------------------------------------------ casino
function casino(R, k) {
  R.W = 22; R.D = 18;
  k.shell(R, 0x4a0f18, 0x6b1622, 0x5a1420, 0x3e0d16, 1.0, 0xd9a93a);
  const { body: B, glow: G } = R, hw = R.W / 2, hd = R.D / 2;
  B.color(0x2a0c12).ceil(-hw, hw, -hd, hd, H - 0.01);                     // dark coffered ceiling under the shell's
  for (let x = -hw + 2; x < hw; x += 4) B.color(0x8a6a2a).box(x - 0.06, x + 0.06, H - 0.2, H - 0.01, -hd, hd);
  // carpet medallions + gold trim along the ceiling, chandeliers
  for (const [x, z] of [[-5, -1.5], [5, -1.5], [0, 4.5]]) { G.color(0xd9a93a, 0.55).floor(x - 2.2, x + 2.2, z - 0.06, z + 0.06, 0.012, SIGN.white); G.color(0xd9a93a, 0.55).floor(x - 0.06, x + 0.06, z - 2.2, z + 2.2, 0.012, SIGN.white); }
  G.color(0xffcf6a, 1.5).box(-hw, hw, H - 0.08, H - 0.02, hd - 0.06, hd).box(-hw, hw, H - 0.08, H - 0.02, -hd, -hd + 0.06);
  G.color(0xffcf6a, 1.5).box(-hw, -hw + 0.06, H - 0.08, H - 0.02, -hd, hd).box(hw - 0.06, hw, H - 0.08, H - 0.02, -hd, hd);
  for (const [x, z] of [[-5, -1.5], [5, -1.5], [0, 4.5], [0, -5.5]]) {
    B.color(0xb8902e).cyl(x, z, 0.03, H - 0.7, H, 6).cyl(x, z, 0.5, H - 0.82, H - 0.74, 12);
    G.color(0xfff0c8, 1.6);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; G.box(x + Math.cos(a) * 0.45 - 0.04, x + Math.cos(a) * 0.45 + 0.04, H - 0.98, H - 0.8, z + Math.sin(a) * 0.45 - 0.04, z + Math.sin(a) * 0.45 + 0.04, SIGN.white); }
  }
  // roulette table (west): felt, rail, number grid, the wheel at its north end
  const rx = -5, rz = -1.5;
  B.color(0x3a2414); k.box(R, rx - 0.85, rx + 0.85, 0, 0.82, rz - 1.7, rz + 1.7);
  B.color(0x0f6b3a).box(rx - 0.78, rx + 0.78, 0.82, 0.86, rz - 1.62, rz + 1.62);
  G.color(0xffffff, 0.75);
  for (let r = 0; r < 12; r++) for (let c = 0; c < 3; c++) {
    const red = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(r * 3 + c + 1);
    G.color(red ? 0xc0202a : 0x1a1a1a, 0.9).floor(rx - 0.6 + c * 0.4 + 0.02, rx - 0.6 + (c + 1) * 0.4 - 0.02, rz - 1.15 + r * 0.19 + 0.015, rz - 1.15 + (r + 1) * 0.19 - 0.015, 0.865, SIGN.white);
  }
  G.color(0x0f8a4a, 1.0).floor(rx - 0.6, rx + 0.6, rz - 1.42, rz - 1.18, 0.865, SIGN.white);
  B.color(0x5a3418).cyl(rx, rz + 1.25, 0.42, 0.86, 0.98, 16);
  G.color(0xd9a93a, 1.2).cyl(rx, rz + 1.25, 0.34, 0.98, 1.0, 16);
  B.color(0x2a160c).cyl(rx, rz + 1.25, 0.2, 1.0, 1.02, 12);
  R.staff.push({ role: 'staff', x: rx + 1.25, z: rz + 0.9, yaw: -Math.PI / 2, outfit: OUT.croupier, seed: 8801 });
  R.spots.push({ id: 'rulet', x: rx - 1.35, z: rz - 0.2, r: 1.25, label: 'Rulet masası', short: 'Oyna', stand: { x: rx - 1.25, z: rz - 0.2, yaw: Math.PI / 2 },
    view: { position: [rx - 2.3, 2.35, rz - 1.6], lookAt: [rx + 0.1, 0.9, rz + 0.2], fov: 50 } });
  // blackjack table (east): half-moon felt, chip rack, croupier behind
  const bx = 5, bz = -1.5;
  B.color(0x3a2414).cyl(bx, bz, 1.1, 0, 0.82, 14);
  k.box(R, bx - 0.9, bx + 0.9, 0, 0.82, bz - 0.9, bz + 0.9, false);
  R.boxes.push({ x: bx, y: 0.41, z: bz, hx: 1.0, hy: 0.41, hz: 1.0 });
  B.color(0x0f6b3a).cyl(bx, bz, 1.0, 0.82, 0.86, 14);
  G.color(0xd9a93a, 1).cyl(bx, bz, 0.62, 0.862, 0.866, 14);
  B.color(0x0f6b3a).cyl(bx, bz, 0.58, 0.866, 0.868, 14);
  for (let i = 0; i < 5; i++) G.color([0xc0202a, 0x1f5fb8, 0xf2efe6, 0x2f8a3a, 0x1a1a1a][i], 1).cyl(bx - 0.3 + i * 0.15, bz + 0.68, 0.05, 0.86, 0.92, 8);
  R.staff.push({ role: 'staff', x: bx, z: bz + 1.45, yaw: Math.PI, outfit: OUT.croupierF, female: true, seed: 8802 });
  R.spots.push({ id: 'blackjack', x: bx, z: bz - 1.55, r: 1.2, label: 'Blackjack masası', short: 'Oyna', stand: { x: bx, z: bz - 1.4, yaw: 0 },
    view: { position: [bx - 1.3, 2.25, bz - 2.9], lookAt: [bx + 0.1, 0.95, bz + 0.3], fov: 50 } });
  // slot machines along the west wall
  const sx = -hw + 0.55, cols = [0xff3fa4, 0x29d3ff, 0xffd23f, 0x7cff6a, 0xff7a29, 0xb39bff];
  for (let i = 0; i < 6; i++) {
    const z = -5.6 + i * 1.15;
    B.color(0x1d1e24); k.box(R, sx - 0.4, sx + 0.35, 0, 1.75, z - 0.42, z + 0.42);
    B.color(0xb8902e).box(sx + 0.35, sx + 0.42, 0.88, 0.96, z - 0.4, z + 0.4);
    G.color(cols[i], 1.4).quadX(sx + 0.36, z - 0.3, z + 0.3, 1.0, 1.5, SIGN.white, 1);
    G.color(0xfff6d8, 1.2).quadX(sx + 0.37, z - 0.24, z + 0.24, 1.12, 1.38, SIGN.white, 1);
    G.color(cols[(i + 2) % 6], 1.6).box(sx - 0.2, sx + 0.25, 1.75, 1.95, z - 0.3, z + 0.3, SIGN.white);
    B.color(0xc0c4ca).box(sx + 0.2, sx + 0.26, 1.0, 1.4, z + 0.34, z + 0.4);
    if (i !== 2 && i !== 3) stool(B, sx + 0.95, z, 0x9a1b3a);
  }
  R.spots.push({ id: 'slot', x: sx + 1.05, z: -5.6 + 2.5 * 1.15, r: 1.0, label: 'Slot makinesi', short: 'Oyna', stand: { x: sx + 0.95, z: -5.6 + 2 * 1.15, yaw: -Math.PI / 2 },
    view: { position: [sx + 2.6, 1.9, -5.6 + 2 * 1.15 - 1.4], lookAt: [sx + 0.2, 1.3, -5.6 + 2 * 1.15], fov: 50 } });
  // horse-race betting wall (north): screens + bookie counter
  for (let i = 0; i < 3; i++) {
    const x = -4.2 + i * 2.8;
    B.color(0x0d0e12).quad(x - 1.25, x + 1.25, 1.85, 3.25, hd - 0.04, null, -1);
    G.color(0x2f8a3a, 1.1).quad(x - 1.15, x + 1.15, 1.95, 3.15, hd - 0.06, SIGN.white, -1);
    G.color(0xc9a46a, 1.1).quad(x - 1.15, x + 1.15, 2.35, 2.75, hd - 0.065, SIGN.white, -1);
    for (let h = 0; h < 4; h++) G.color([0xc0202a, 0x1f5fb8, 0xffd23f, 0xf2efe6][h], 1.4).quad(x - 0.9 + h * 0.5 + i * 0.07, x - 0.75 + h * 0.5 + i * 0.07, 2.42 + (h % 2) * 0.14, 2.52 + (h % 2) * 0.14, hd - 0.07, SIGN.white, -1);
  }
  B.color(0x3a2414); k.box(R, -3, 3, 0, 1.0, hd - 2.4, hd - 1.7);
  B.color(0xd9a93a).box(-3.05, 3.05, 1.0, 1.06, hd - 2.45, hd - 1.65);
  R.staff.push({ role: 'staff', x: 0.6, z: hd - 1.1, yaw: Math.PI, outfit: OUT.croupier, seed: 8803 });
  R.spots.push({ id: 'at', x: 0, z: hd - 3.1, r: 1.2, label: 'At yarışı bahsi', short: 'Bahis', stand: { x: 0, z: hd - 3.0, yaw: 0 },
    view: { position: [-1.6, 1.9, hd - 5.4], lookAt: [0, 2.3, hd], fov: 55 } });
  // bar (east wall)
  B.color(0x2a160c); k.box(R, hw - 1.4, hw - 0.7, 0, 1.08, 2.0, 7.4);
  B.color(0xd9a93a).box(hw - 1.45, hw - 0.65, 1.08, 1.13, 1.95, 7.45);
  B.color(0x2a160c).box(hw - 0.35, hw, 0.9, 2.8, 2.0, 7.4);
  for (let i = 0; i < 18; i++) G.color([0x7cff6a, 0xffd23f, 0xff7a29, 0x29d3ff, 0xf2efe6][i % 5], 0.9).box(hw - 0.3, hw - 0.18, 1.5 + (i % 3) * 0.45, 1.78 + (i % 3) * 0.45, 2.2 + (i / 3 | 0) * 0.85, 2.3 + (i / 3 | 0) * 0.85, SIGN.white);
  for (let i = 0; i < 4; i++) stool(B, hw - 1.9, 2.8 + i * 1.3, 0x9a1b3a);
  // plants + guests
  k.plant(R, -hw + 0.7, hd - 0.7); k.plant(R, hw - 0.7, -hd + 0.7); k.plant(R, -hw + 0.7, -hd + 0.7);
  R.staff.push({ role: 'customer', x: rx - 1.0, z: rz + 1.3, yaw: Math.PI / 2 + 0.4, outfit: OUT.guest2, female: true, seed: 8811, pose: 'talk' });
  R.staff.push({ role: 'customer', x: bx + 1.3, z: bz - 1.0, yaw: -0.5, outfit: OUT.guest1, seed: 8812 });
  R.staff.push({ role: 'customer', x: sx + 0.95, z: -5.6 + 1.15 * 5, yaw: -Math.PI / 2, pose: 'sit', outfit: OUT.guest3, seed: 8813 });
  R.staff.push({ role: 'customer', x: hw - 1.9, z: 4.1, yaw: Math.PI / 2, pose: 'sit', outfit: OUT.guest2, female: true, seed: 8814 });
  R.staff.push({ role: 'customer', x: -1.4, z: hd - 3.6, yaw: 0.2, outfit: OUT.guest1, seed: 8815, pose: 'cheer' });
  R.lights.push({ x: 0, y: 3.0, z: 3.5, color: 0xffc070, intensity: 0.9, distance: 16 });
}

// ------------------------------------------------------------------------------------------------ barber
function barber(R, k) {
  R.W = 11; R.D = 9;
  k.shell(R, 0x2e6f66, 0xe8efe9, 0xf2f0ea, 0x1d1d1f, 0.55, 0xb8202a);
  const { body: B, glow: G } = R, hw = R.W / 2, hd = R.D / 2;
  // mirror wall (north) with a shelf + products
  for (const x of [-1.6, 1.6]) {
    B.color(0x1d1e22).quad(x - 0.85, x + 0.85, 0.95, 2.45, hd - 0.03, null, -1);
    G.color(0xffffff, 1.0).quad(x - 0.75, x + 0.75, 1.05, 2.35, hd - 0.05, SIGN.mirror, -1);
    G.color(0xfff3d6, 1.5).box(x - 0.8, x + 0.8, 2.48, 2.54, hd - 0.12, hd - 0.04, SIGN.white);
  }
  B.color(0x8a6a48); k.box(R, -3.0, 3.0, 0, 0.9, hd - 0.5, hd);
  B.color(0xf2f0ea).box(-3.05, 3.05, 0.9, 0.95, hd - 0.55, hd);
  for (let i = 0; i < 12; i++) B.color([0x1f5fb8, 0xf2efe6, 0xb8202a, 0x2f8a3a][i % 4]).cyl(-2.8 + i * 0.5, hd - 0.25, 0.04, 0.95, 1.12 + (i % 3) * 0.04, 6);
  // two barber chairs facing the mirrors (+z)
  for (const x of [-1.6, 1.6]) {
    B.color(0xc0c4ca).cyl(x, hd - 1.55, 0.26, 0, 0.12, 10).cyl(x, hd - 1.55, 0.06, 0.12, 0.42, 6);
    B.color(0x8a1820).box(x - 0.3, x + 0.3, 0.42, 0.56, hd - 1.85, hd - 1.25).box(x - 0.3, x + 0.3, 0.56, 1.25, hd - 1.95, hd - 1.83);
    B.color(0xc0c4ca).box(x - 0.36, x - 0.3, 0.56, 0.75, hd - 1.85, hd - 1.3).box(x + 0.3, x + 0.36, 0.56, 0.75, hd - 1.85, hd - 1.3);
    B.color(0x1d1e22).box(x - 0.25, x + 0.25, 0.1, 0.16, hd - 1.15, hd - 0.95);
    R.boxes.push({ x, y: 0.35, z: hd - 1.6, hx: 0.38, hy: 0.35, hz: 0.38 });
  }
  // barber pole (beside the door) + waiting bench + posters
  B.color(0xc0c4ca).cyl(-hw + 0.5, -hd + 0.5, 0.11, 1.0, 1.06, 10).cyl(-hw + 0.5, -hd + 0.5, 0.11, 2.3, 2.36, 10);
  for (let i = 0; i < 8; i++) G.color(i % 2 ? 0xb8202a : (i % 4 === 0 ? 0xf2f2ee : 0x1f5fb8), 1.2).cyl(-hw + 0.5, -hd + 0.5, 0.09, 1.06 + i * 0.155, 1.06 + (i + 1) * 0.155, 10);
  k.seatRow(R, hw - 0.7, -2.2, 4, -1, 0x8a1820, 0x3a3a3a);
  G.color(0xffffff).quadX(-hw + 0.02, -1.0, 1.0, 1.4, 2.8, SIGN.poster_moda, 1);
  k.plant(R, hw - 0.6, hd - 0.7);
  R.staff.push({ role: 'staff', x: -0.7, z: hd - 2.4, yaw: 0.6, outfit: OUT.barber, seed: 9301 });
  R.staff.push({ role: 'customer', x: hw - 0.7, z: -2.2 + 0.62, yaw: -Math.PI / 2, pose: 'sit', seed: 9311 });
  R.spots.push({ id: 'koltuk', x: -1.6, z: hd - 2.6, r: 1.1, label: 'Berber koltuğuna otur', short: 'Otur', stand: { x: -1.6, z: hd - 1.62, yaw: 0 }, seat: true });
  R.lights.push({ x: 0, y: 3.0, z: hd - 2, color: 0xfff4e0, intensity: 0.6, distance: 9 });
}

// ------------------------------------------------------------------------------------------------ tattoo
function tattoo(R, k) {
  R.W = 10; R.D = 9;
  k.shell(R, 0x17171b, 0x26232a, 0x3a3236, 0x2a2428, 0.8, 0x8a2be2);
  const { body: B, glow: G } = R, hw = R.W / 2, hd = R.D / 2;
  B.color(0x141218).ceil(-hw, hw, -hd, hd, H - 0.01);
  // flash-art frames on the walls (glowing coloured cards)
  const art = [0xb3262e, 0x1f5fb8, 0xe0a526, 0x2f8a3a, 0xf2ead8, 0x8a2be2];
  for (let i = 0; i < 6; i++) {
    const x = -3.6 + i * 1.45;
    B.color(0x0d0d0f).quad(x - 0.55, x + 0.55, 1.5, 2.7, hd - 0.03, null, -1);
    G.color(0xf2ead8, 0.9).quad(x - 0.48, x + 0.48, 1.57, 2.63, hd - 0.05, SIGN.white, -1);
    G.color(art[i], 1.2).quad(x - 0.22, x + 0.22, 1.85, 2.35, hd - 0.06, SIGN.white, -1);
  }
  for (let i = 0; i < 4; i++) { const z = -2.6 + i * 1.5; G.color(0xf2ead8, 0.9).quadX(-hw + 0.03, z - 0.5, z + 0.5, 1.5, 2.6, SIGN.white, 1); G.color(art[(i + 3) % 6], 1.2).quadX(-hw + 0.04, z - 0.2, z + 0.2, 1.8, 2.3, SIGN.white, 1); }
  // neon sign "DÖVME" stand-in: purple bars
  G.color(0xc05cff, 1.8).box(-1.6, 1.6, 3.0, 3.08, hd - 0.1, hd - 0.04, SIGN.white);
  // reclining tattoo chair + lamp + ink trolley
  const cx = 1.5, cz = 1.0;
  B.color(0x0d0d0f); k.box(R, cx - 0.35, cx + 0.35, 0, 0.55, cz - 0.9, cz + 0.6);
  B.color(0x1d1e22).box(cx - 0.35, cx + 0.35, 0.55, 0.65, cz - 0.9, cz + 0.6);
  B.frame(cx, 0.6, cz + 0.6, 0); B.color(0x1d1e22).box(-0.35, 0.35, 0, 0.75, -0.05, 0.12); B.frame(0, 0, 0, 0);
  B.color(0x2a2a2c).cyl(cx + 1.0, cz - 0.2, 0.03, 0, 1.9, 6);
  G.color(0xfff6e0, 1.8).cyl(cx + 0.7, cz - 0.2, 0.18, 1.8, 1.9, 10);
  B.color(0xc0c4ca); k.box(R, cx - 1.3, cx - 0.8, 0, 0.85, cz - 0.4, cz + 0.2);
  for (let i = 0; i < 6; i++) G.color(art[i], 1.3).cyl(cx - 1.2 + (i % 3) * 0.15, cz - 0.25 + (i / 3 | 0) * 0.2, 0.03, 0.85, 0.95, 6);
  // counter + couch
  B.color(0x3a2414); k.box(R, -hw + 0.3, -hw + 2.6, 0, 1.0, hd - 1.3, hd - 0.6);
  k.seatRow(R, -hw + 0.7, -3.0, 3, 1, 0x3a1f4a, 0x2a2a2c);
  k.plant(R, hw - 0.6, -hd + 0.7);
  R.staff.push({ role: 'staff', x: cx - 0.9, z: cz + 0.9, yaw: Math.PI / 2 + 0.6, outfit: OUT.tattoo, female: true, seed: 9401 });
  R.staff.push({ role: 'customer', x: -hw + 0.7, z: -3.0 + 0.62, yaw: Math.PI / 2, pose: 'sit', seed: 9411 });
  R.spots.push({ id: 'koltuk', x: cx - 0.2, z: cz - 1.6, r: 1.1, label: 'Dövme koltuğuna otur', short: 'Otur', stand: { x: cx, z: cz - 0.4, yaw: Math.PI }, seat: true });
  R.lights.push({ x: cx, y: 2.6, z: cz, color: 0xe8d8ff, intensity: 0.7, distance: 8 });
}

// ------------------------------------------------------------------------------------------------ lokanta (date)
function lokanta(R, k) {
  R.W = 14; R.D = 12;
  k.shell(R, 0x5a3a22, 0xf0e2c8, 0x8a5a36, 0x7a4e2e, 0.9, 0x2f6f8f);
  const { body: B, glow: G } = R, hw = R.W / 2, hd = R.D / 2;
  // sea-view windows (glow) on the west wall
  for (const z of [-3, 0, 3]) { B.color(0x3e2a1a).quadX(-hw + 0.02, z - 1.0, z + 1.0, 0.9, 2.7, null, 1); G.color(0x2f86ad, 1.05).quadX(-hw + 0.03, z - 0.9, z + 0.9, 1.0, 1.9, SIGN.white, 1); G.color(0xf2a35a, 1.1).quadX(-hw + 0.03, z - 0.9, z + 0.9, 1.9, 2.6, SIGN.white, 1); }
  // meze counter (north) with a glowing display
  B.color(0x5a3418); k.box(R, -2.5, 3.5, 0, 1.0, hd - 2.2, hd - 1.5);
  G.color(0xffe6b8, 0.8).box(-2.3, 3.3, 1.0, 1.35, hd - 2.1, hd - 1.6, SIGN.white);
  for (let i = 0; i < 8; i++) B.color([0xd8c07a, 0xb3401e, 0x2f8a3a, 0xf2efe6][i % 4]).cyl(-2.0 + i * 0.7, hd - 1.85, 0.12, 1.0, 1.06, 8);
  // tables for two with white cloth and a candle
  R.seats = [];
  const tables = [[-3.8, -2.6], [-3.8, 1.2], [1.0, -2.6], [4.2, -0.4], [1.0, 1.4]];
  tables.forEach(([x, z], i) => {
    B.color(0x2a2a2a).cyl(x, z, 0.06, 0, 0.74, 6);
    B.color(0xf6f2ea).cyl(x, z, 0.5, 0.72, 0.78, 12);
    G.color(0xffcf86, 1.8).cyl(x, z, 0.03, 0.78, 0.9, 6);
    R.boxes.push({ x, y: 0.39, z, hx: 0.48, hy: 0.39, hz: 0.48 });
    for (const s of [-1, 1]) k.chair(B, x + s * 0.85, z, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0x6b4428);
  });
  const [tx, tz] = tables[0];
  R.spots.push({ id: 'masa', x: tx + 1.6, z: tz - 1.2, r: 1.3, label: 'Masaya geç', short: 'Otur', table: { x: tx, z: tz },
    seatA: { x: tx + 0.85, z: tz, yaw: -Math.PI / 2 }, seatB: { x: tx - 0.85, z: tz, yaw: Math.PI / 2 },
    view: { position: [tx + 0.2, 1.55, tz - 2.3], lookAt: [tx, 1.0, tz], fov: 48 } });
  k.plant(R, hw - 0.6, hd - 0.6); k.plant(R, hw - 0.6, -hd + 0.6);
  R.staff.push({ role: 'staff', x: 0.4, z: hd - 1.0, yaw: Math.PI, outfit: OUT.waiter, seed: 9501 });
  R.staff.push({ role: 'customer', x: 1.0 + 0.85, z: -2.6, yaw: -Math.PI / 2, pose: 'sit', seed: 9511 });
  R.staff.push({ role: 'customer', x: 1.0 - 0.85, z: -2.6, yaw: Math.PI / 2, pose: 'sit', female: true, seed: 9512 });
  R.staff.push({ role: 'customer', x: 4.2 + 0.85, z: -0.4, yaw: -Math.PI / 2, pose: 'sit', seed: 9513 });
  R.lights.push({ x: -2, y: 2.6, z: -1, color: 0xffc98a, intensity: 0.7, distance: 10 });
}

// ------------------------------------------------------------------------------------------------ club (date)
function club(R, k) {
  R.W = 16; R.D = 14;
  k.shell(R, 0x0d0d12, 0x15131c, 0x101014, 0x18161e, 1.0, 0xff3fa4);
  const { body: B, glow: G } = R, hw = R.W / 2, hd = R.D / 2;
  B.color(0x0b0a10).ceil(-hw, hw, -hd, hd, H - 0.01);
  // dance floor: glowing tiles
  const cols = [0xff3fa4, 0x29d3ff, 0x8a2be2, 0xffd23f, 0x7cff6a];
  for (let i = -3; i < 3; i++) for (let j = -2; j < 3; j++) G.color(cols[(i * 3 + j * 7 + 30) % 5], 0.9).floor(i * 0.9 + 0.03, (i + 1) * 0.9 - 0.03, j * 0.9 + 0.03, (j + 1) * 0.9 - 0.03, 0.015, SIGN.white);
  // DJ booth (north) + speaker stacks + neon
  B.color(0x1d1e24); k.box(R, -1.8, 1.8, 0, 1.1, hd - 2.3, hd - 1.5);
  G.color(0x29d3ff, 1.6).box(-1.8, 1.8, 1.05, 1.1, hd - 2.32, hd - 2.28, SIGN.white);
  for (const x of [-3.4, 3.4]) { B.color(0x0d0d0f); k.box(R, x - 0.5, x + 0.5, 0, 2.2, hd - 1.2, hd - 0.3); G.color(0x2a2a30, 1).cyl(x, hd - 1.21, 0.3, 0.6, 0.6, 10); }
  G.color(0xff3fa4, 1.8).box(-hw, hw, 2.9, 2.96, hd - 0.06, hd).box(-hw, -hw + 0.06, 2.9, 2.96, -hd, hd).box(hw - 0.06, hw, 2.9, 2.96, -hd, hd);
  G.color(0x29d3ff, 1.8).box(-hw, hw, 0.3, 0.34, hd - 0.06, hd);
  // bar (east)
  B.color(0x1d1e24); k.box(R, hw - 1.4, hw - 0.7, 0, 1.08, -4.5, 2.0);
  G.color(0x8a2be2, 1.5).box(hw - 1.45, hw - 1.4, 0.1, 1.0, -4.5, 2.0, SIGN.white);
  for (let i = 0; i < 4; i++) stool(B, hw - 1.9, -3.8 + i * 1.6, 0x29d3ff);
  // lounge sofas (west)
  k.seatRow(R, -hw + 0.7, -3.5, 5, 1, 0x3a1f4a, 0x2a2a2c);
  R.spots.push({ id: 'pist', x: 0, z: -0.5, r: 1.4, label: 'Dans pistine çık', short: 'Dans', stand: { x: 0.5, z: 0, yaw: Math.PI / 2 },
    view: { position: [0.2, 2.0, -3.6], lookAt: [0.2, 1.1, 0.2], fov: 52 } });
  R.staff.push({ role: 'staff', x: 0, z: hd - 1.2, yaw: Math.PI, outfit: OUT.dj, seed: 9601, pose: 'cheer' });
  R.staff.push({ role: 'customer', x: -1.6, z: 1.2, yaw: 0.8, outfit: OUT.guest2, female: true, seed: 9611, pose: 'cheer' });
  R.staff.push({ role: 'customer', x: 1.8, z: 1.4, yaw: -2.2, outfit: OUT.guest1, seed: 9612, pose: 'cheer' });
  R.staff.push({ role: 'customer', x: -2.2, z: -1.4, yaw: 2.0, outfit: OUT.guest3, female: true, seed: 9613, pose: 'cheer' });
  R.staff.push({ role: 'customer', x: hw - 1.9, z: -0.6, yaw: Math.PI / 2, pose: 'sit', seed: 9614 });
  R.lights.push({ x: 0, y: 2.8, z: 0, color: 0xc05cff, intensity: 1.0, distance: 13 });
}

const ROOMS = { casino, barber, tattoo, lokanta, club };
for (const [kind, fn] of Object.entries(ROOMS)) {
  ROOM_BUILDERS[kind] = (R, k) => { R.spots = []; fn(R, k); R.talk = null; };
}
export const LEISURE_ROOMS = Object.keys(ROOMS);
