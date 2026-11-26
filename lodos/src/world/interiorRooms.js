// Procedural shop interiors (San Andreas style) for world/interiors.js — pure geometry + layout data, no scene state.
// buildRoom(kind, { weapons }) → spec, all in ROOM-LOCAL metres: origin = floor centre, the entrance / exit door is in
// the wall at z = −D/2, the room extends to +z. Kinds: 'hospital' (Hastane), 'food' (Boğaz Burger), 'gun' (Avcı Silah),
// 'clothes' (Moda Butik), 'cafe' (Kız Kulesi ground floor: tea counter, tables, spiral stair up into the tower).
// spec = { kind, W, D, H, body: Kit (Lambert, vertex colours), glow: Kit (unlit atlas), boxes: [{ x, y, z, hx, hy, hz }]
//          (static colliders, y = centre), staff: [{ role: 'staff'|'customer', x, z, yaw, outfit, female, pose, seed }],
//          talk: { x, z, r } (stand here to talk to the staff member), spawn: { x, z, yaw }, exit: { x, z, r },
//          view: { position, lookAt, fov } (shop camera while the panel is open), stand?: { x, z, yaw } (clothes: the
//          spot in front of the mirror the player is moved to), seats: [{ x, z, yaw }] (food: free chairs to eat at),
//          lights: [{ x, y, z, color, intensity, distance }], weapons: [{ id, x, y, z, yaw, scale }] (wall rack),
//          models: [{ id, x, z, yaw }] (optional Poly Haven props; procedural stand-ins are already in the body),
//          links: [{ id, x, z, r, label }] (interact spots that leave the room to somewhere other than the street door —
//          cafe: 'top' = "Kuleye çık"), arrive: { [name]: { x, z, yaw } } (alternative spawn points, cafe: 'stairs') }
import { Kit, SIGN } from './buildingSigns.js';

const H = 3.6, T = 0.3;

function shell(R, wallLow, wallHigh, floorA, floorB, tile, stripe) {
  const { W, D, body: B, glow: G, boxes } = R;
  const hw = W / 2, hd = D / 2;
  // floor tiles (checker), ceiling, walls
  for (let x = -hw, i = 0; x < hw - 0.01; x += tile, i++) for (let z = -hd, j = 0; z < hd - 0.01; z += tile, j++) {
    B.color((i + j) % 2 ? floorA : floorB).floor(x, Math.min(hw, x + tile), z, Math.min(hd, z + tile), 0);
  }
  B.color(0xf2f0ea).ceil(-hw, hw, -hd, hd, H);
  const wall = (x0, x1, z0, z1, face) => {
    // inner faces only: low wainscot + upper wall + stripe
    if (face === 'n' || face === 's') {
      const z = face === 'n' ? z1 : z0, f = face === 'n' ? -1 : 1;
      B.color(wallLow).quad(x0, x1, 0, 1.1, z, null, f); B.color(wallHigh).quad(x0, x1, 1.1, H, z, null, f);
      if (stripe !== undefined) B.color(stripe).box(x0, x1, 1.1, 1.22, Math.min(z, z + 0.03 * f), Math.max(z, z + 0.03 * f));
      B.color(0x2a2a2a, 0.6).quad(x0, x1, 0, 0.1, z + 0.01 * f, null, f);
    } else {
      const x = face === 'e' ? x1 : x0, f = face === 'e' ? -1 : 1;
      B.color(wallLow).quadX(x, z0, z1, 0, 1.1, null, f); B.color(wallHigh).quadX(x, z0, z1, 1.1, H, null, f);
      if (stripe !== undefined) B.color(stripe).box(Math.min(x, x + 0.03 * f), Math.max(x, x + 0.03 * f), 1.1, 1.22, z0, z1);
    }
  };
  wall(-hw, hw, hd, hd, 'n'); wall(-hw, hw, -hd, -hd, 's'); wall(hw, hw, -hd, hd, 'e'); wall(-hw, -hw, -hd, hd, 'w');
  boxes.push({ x: 0, y: -0.25, z: 0, hx: hw + 0.6, hy: 0.25, hz: hd + 0.6 });
  boxes.push({ x: 0, y: H + 0.25, z: 0, hx: hw + 0.6, hy: 0.25, hz: hd + 0.6 });
  boxes.push({ x: 0, y: H / 2, z: hd + T / 2, hx: hw + 0.6, hy: H / 2, hz: T / 2 });
  boxes.push({ x: 0, y: H / 2, z: -hd - T / 2, hx: hw + 0.6, hy: H / 2, hz: T / 2 });
  boxes.push({ x: hw + T / 2, y: H / 2, z: 0, hx: T / 2, hy: H / 2, hz: hd + 0.6 });
  boxes.push({ x: -hw - T / 2, y: H / 2, z: 0, hx: T / 2, hy: H / 2, hz: hd + 0.6 });
  // exit door: frame, lit glass, green exit light, floor ring
  B.color(0x2a2b2e).quad(-0.9, 0.9, 0, 2.5, -hd + 0.01, null, 1);
  G.color(0xe8f4ff, 0.9).quad(-0.7, 0.7, 0.02, 2.3, -hd + 0.02, SIGN.door);
  G.color(0x22e07a, 1.3).box(-0.2, 0.2, 2.56, 2.68, -hd, -hd + 0.04);
  const seg = 16, zc = -hd + 0.95;
  G.color(0xffd23f, 1.2);
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2, r0 = 0.5, r1 = 0.64;
    G._q([Math.sin(a0) * r1, 0.02, zc + Math.cos(a0) * r1], [Math.sin(a1) * r1, 0.02, zc + Math.cos(a1) * r1], [Math.sin(a1) * r0, 0.02, zc + Math.cos(a1) * r0], [Math.sin(a0) * r0, 0.02, zc + Math.cos(a0) * r0], 0, 1, 0, SIGN.white);
  }
  // ceiling light panels
  G.color(0xfff7e6, 1.25);
  for (let x = -hw + 2.5; x < hw - 1; x += 4) for (let z = -hd + 2.5; z < hd - 1; z += 4) G.ceil(x - 0.6, x + 0.6, z - 0.3, z + 0.3, H - 0.02, SIGN.white);
  R.exit = { x: 0, z: -hd + 0.95, r: 0.75 };
  R.spawn = { x: 0, z: -hd + 3.0, yaw: 0 };
  R.lights.push({ x: 0, y: H - 0.4, z: 0, color: 0xfff1de, intensity: 1, distance: Math.max(W, D) * 1.4 });
}
const box = (R, x0, x1, y0, y1, z0, z1, solid = true) => { R.body.box(x0, x1, y0, y1, z0, z1); if (solid) R.boxes.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, hz: (z1 - z0) / 2 }); };
function seatRow(R, x, z0, n, dir, seat, frame) {
  // a row of joined waiting-room seats along z, facing +x (dir 1) or −x (dir −1)
  const B = R.body;
  B.color(frame).box(x - 0.04, x + 0.04, 0.38, 0.42, z0 - 0.3, z0 + n * 0.62 - 0.3);
  for (let i = 0; i < n; i++) {
    const z = z0 + i * 0.62;
    B.color(seat).box(x - 0.26, x + 0.26, 0.42, 0.5, z - 0.27, z + 0.27);
    B.color(seat).box(x - dir * 0.3, x - dir * 0.22, 0.5, 0.98, z - 0.27, z + 0.27);
    B.color(frame).box(x - 0.03, x + 0.03, 0, 0.42, z - 0.03, z + 0.03);
  }
  R.boxes.push({ x, y: 0.3, z: z0 + (n - 1) * 0.31, hx: 0.32, hy: 0.3, hz: n * 0.31 });
}
function plant(R, x, z) { R.body.color(0xb5651d).cyl(x, z, 0.24, 0, 0.45, 8); R.body.color(0x2f8a3a).cone(x, z, 0.45, 0.45, 1.7, 7); }
function chair(B, x, z, yaw, color) {
  const f = (dx, dz) => [x + dx * Math.cos(yaw) + dz * Math.sin(yaw), z - dx * Math.sin(yaw) + dz * Math.cos(yaw)];
  B.color(color).box(x - 0.22, x + 0.22, 0.42, 0.47, z - 0.22, z + 0.22);
  const [bx, bz] = f(0, -0.2);
  B.box(bx - 0.2, bx + 0.2, 0.47, 0.9, bz - 0.04, bz + 0.04);
  B.color(0x3a3a3a);
  for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) B.box(x + dx - 0.02, x + dx + 0.02, 0, 0.42, z + dz - 0.02, z + dz + 0.02);
}
function rack(R, x, z0, z1, colors) {
  const B = R.body;
  B.color(0xc9ccd1).box(x - 0.02, x + 0.02, 1.62, 1.66, z0, z1).box(x - 0.03, x + 0.03, 0, 1.66, z0 - 0.03, z0 + 0.03).box(x - 0.03, x + 0.03, 0, 1.66, z1 - 0.03, z1 + 0.03);
  B.box(x - 0.3, x + 0.3, 0, 0.04, z0 - 0.05, z0 + 0.05).box(x - 0.3, x + 0.3, 0, 0.04, z1 - 0.05, z1 + 0.05);
  let k = 0;
  for (let z = z0 + 0.15; z < z1 - 0.1; z += 0.13, k++) B.color(colors[k % colors.length]).box(x - 0.26, x + 0.26, 0.75 + (k % 3) * 0.06, 1.6, z - 0.03, z + 0.03);
  R.boxes.push({ x, y: 0.85, z: (z0 + z1) / 2, hx: 0.3, hy: 0.85, hz: (z1 - z0) / 2 });
}

const OUTFIT = {
  nurse: { top: 'long', bottom: 'pants', hat: null, glasses: false, topColor: 0xf7f9f9, bottomColor: 0xeef2f2, shoeColor: 0xffffff },
  cashier: { top: 'tee', bottom: 'pants', hat: 'flatcap', hatColor: 0xd62828, glasses: false, topColor: 0xd62828, bottomColor: 0x1b1c20, shoeColor: 0x111111 },
  gunclerk: { top: 'bomber', bottom: 'pants', hat: 'flatcap', hatColor: 0x3a3328, glasses: true, topColor: 0x55633a, accent: 0x2a2b2e, bottomColor: 0x8a7a5a, shoeColor: 0x3a2a1a },
  waiter: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0x1d1e22, accent: 0xf4f1ea, bottomColor: 0x1b1c20, shoeColor: 0x111111 },
  stylist: { top: 'suit', bottom: 'pants', hat: null, glasses: true, topColor: 0x18181b, accent: 0xff5fae, bottomColor: 0x18181b, shoeColor: 0x111111 },
};

function hospital(R) {
  R.W = 14; R.D = 12;
  shell(R, 0x2f8f8a, 0xf3f5f2, 0xe4ebeb, 0xd5dfdf, 1, 0xd8121c);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  const dz = hd - 3.3;                                                // desk front
  B.color(0x2f8f8a); box(R, -2.6, 2.6, 0, 1.08, dz, dz + 0.7);
  B.color(0xf7f7f4).box(-2.7, 2.7, 1.08, 1.14, dz - 0.08, dz + 0.75);
  B.color(0x2f8f8a); box(R, 2.6, 3.3, 0, 1.08, dz, hd - 1.2);
  G.color(0xffffff).quad(-1.2, 1.2, 0.3, 0.9, dz - 0.01, SIGN.hastane, -1);
  B.color(0x2a2c30).box(-0.9, -0.3, 1.14, 1.5, dz + 0.35, dz + 0.42).box(-0.65, -0.55, 1.14, 1.2, dz + 0.3, dz + 0.45);     // monitor
  G.color(0x8fd6ff, 1.1).quad(-0.86, -0.34, 1.18, 1.46, dz + 0.34, SIGN.white, -1);
  // back wall: sign + shelves with medicine boxes
  G.color(0xffffff).quad(-1.6, 1.6, 2.0, 3.6 - 0.2, hd - 0.02, SIGN.hastane, -1);
  B.color(0xe9ecef); box(R, -5.6, -2.4, 0, 2.1, hd - 0.5, hd, true);
  const med = [0xd8121c, 0x1f9e96, 0xf0b23e, 0x3d5a80, 0xffffff];
  for (let r = 0; r < 3; r++) for (let i = 0; i < 9; i++) B.color(med[(r * 3 + i) % 5]).box(-5.45 + i * 0.34, -5.2 + i * 0.34, 0.5 + r * 0.6, 0.78 + r * 0.6, hd - 0.52, hd - 0.62);
  // waiting area
  seatRow(R, -hw + 0.8, -2.8, 6, 1, 0x2f6f8f, 0x6b6f76);
  seatRow(R, -hw + 3.4, -2.8, 6, -1, 0x2f6f8f, 0x6b6f76);
  seatRow(R, hw - 0.8, -3.6, 5, -1, 0x2f6f8f, 0x6b6f76);
  G.color(0xffffff).quadX(-hw + 0.02, -1.1, 0.7, 1.4, 3.2, SIGN.poster_saglik, 1);
  G.color(0xffffff).quadX(hw - 0.02, 0.2, 2.0, 1.4, 3.2, SIGN.poster_saglik, -1);
  G.color(0xffffff).quadX(-hw + 0.02, 2.2, 4.0, 1.4, 3.2, SIGN.acil, 1);
  plant(R, hw - 0.8, hd - 0.8); plant(R, -hw + 0.8, -hd + 0.8);
  R.staff.push({ role: 'staff', x: 0.5, z: hd - 1.9, yaw: Math.PI, outfit: OUTFIT.nurse, female: true, seed: 4207 });
  R.staff.push({ role: 'customer', x: -hw + 0.8, z: -2.8 + 0.62 * 2, yaw: Math.PI / 2, pose: 'sit', seed: 911 });
  R.talk = { x: 0.3, z: dz - 0.75, r: 1.3 };
  R.view = { position: [-2.4, 2.1, dz - 2.8], lookAt: [0.4, 1.25, dz + 0.3], fov: 50 };
  R.models.push({ id: 'WetFloorSign_01', x: 2.2, z: -1.5, yaw: 0.6 });
}

function food(R) {
  R.W = 16; R.D = 13;
  shell(R, 0xc62828, 0xfff3d6, 0xf4f1ea, 0x1d1d1f, 0.8, 0xffcc1d);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  const cz = hd - 3.4;
  B.color(0xd62828); box(R, -4.2, 4.2, 0, 1.02, cz, cz + 0.8);
  B.color(0xffcc1d).box(-4.25, 4.25, 0.9, 0.98, cz - 0.03, cz + 0.83);
  B.color(0xc9ccd1).box(-4.3, 4.3, 1.02, 1.08, cz - 0.08, cz + 0.85);
  B.color(0x2a2c30).box(-0.5, 0.1, 1.08, 1.4, cz + 0.2, cz + 0.6);                   // till
  B.color(0xe8962f).cyl(1.4, cz + 0.4, 0.14, 1.08, 1.2, 8).cyl(1.75, cz + 0.4, 0.14, 1.08, 1.2, 8);   // burgers on the counter
  B.color(0xd62828).box(2.2, 2.4, 1.08, 1.36, cz + 0.3, cz + 0.5).box(2.5, 2.7, 1.08, 1.36, cz + 0.3, cz + 0.5);
  // kitchen backdrop: steel units, grill glow, hood
  B.color(0x9aa1a8); box(R, -5.5, 5.5, 0, 0.95, hd - 0.8, hd);
  B.color(0x2a2c30).box(-3.8, -1.6, 0.95, 1.0, hd - 0.75, hd - 0.05);
  G.color(0xff6a1a, 1.4).floor(-3.6, -1.8, hd - 0.7, hd - 0.1, 1.01, SIGN.white);
  B.color(0x6c7278).box(-4, -1.4, 2.4, 2.9, hd - 1.1, hd).box(1, 3, 0.95, 1.5, hd - 0.75, hd - 0.05);
  B.color(0xc9ccd1).box(-4.6, 4.6, 1.7, 1.76, hd - 0.4, hd);
  // menu boards + logo
  G.color(0xffffff).quad(-5.2, -2.2, 2.0, 3.5, hd - 0.03, SIGN.menu, -1);
  G.color(0xffffff).quad(2.2, 5.2, 2.0, 3.5, hd - 0.03, SIGN.menu, -1);
  G.color(0xffffff).quad(-1.6, 1.6, 2.05, 3.65, hd - 0.03, SIGN.burger, -1);
  G.color(0xffffff).quadX(-hw + 0.02, -2.5, 0.5, 1.6, 3.1, SIGN.burger, 1);
  // tables + chairs
  R.seats = [];
  const tables = [[-5, -0.8], [5, -0.8], [-5, -3.8], [5, -3.8], [-2.6, -4.6], [2.6, -4.6]];
  tables.forEach(([x, z], i) => {
    B.color(0xd9d9d6).cyl(x, z, 0.07, 0, 0.74, 6);
    B.color(i % 2 ? 0xffcc1d : 0xf4f4f0).box(x - 0.55, x + 0.55, 0.72, 0.78, z - 0.45, z + 0.45);
    R.boxes.push({ x, y: 0.39, z, hx: 0.55, hy: 0.39, hz: 0.45 });
    for (const s of [-1, 1]) { const sx = x + s * 0.95; chair(B, sx, z, s > 0 ? -Math.PI / 2 : Math.PI / 2, i % 2 ? 0xd62828 : 0xffcc1d); R.seats.push({ x: sx, z, yaw: s > 0 ? -Math.PI / 2 : Math.PI / 2 }); }
  });
  R.staff.push({ role: 'staff', x: 0.3, z: cz + 1.5, yaw: Math.PI, outfit: OUTFIT.cashier, seed: 3301 });
  R.staff.push({ role: 'customer', x: -5 - 0.95, z: -0.8, yaw: Math.PI / 2, pose: 'sit', seed: 1777 });
  R.staff.push({ role: 'customer', x: 5 + 0.95, z: -3.8, yaw: -Math.PI / 2, pose: 'sit', seed: 2525 });
  R.seats.splice(R.seats.findIndex((s) => s.x === -5.95 && s.z === -0.8), 1);
  R.seats.splice(R.seats.findIndex((s) => s.x === 5.95 && s.z === -3.8), 1);
  R.talk = { x: 0, z: cz - 0.75, r: 1.4 };
  R.view = { position: [-2.6, 2.0, cz - 3.0], lookAt: [0.3, 1.3, cz + 0.6], fov: 52 };
  plant(R, hw - 0.6, -hd + 0.6); plant(R, -hw + 0.6, -hd + 0.6);
}

function gun(R, weapons) {
  R.W = 13; R.D = 11;
  shell(R, 0x6a4a30, 0x8a9670, 0x8a8c8e, 0x7c7e80, 1, 0xff9f1c);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  const cz = hd - 3.2;
  B.color(0x2a2b2e); box(R, -3.6, 3.6, 0, 0.95, cz, cz + 0.8);
  G.color(0xffe2b0, 0.7).floor(-3.5, 3.5, cz + 0.05, cz + 0.75, 0.96, SIGN.window);
  B.color(0x8a8f96).box(-3.62, 3.62, 0.96, 1.0, cz - 0.02, cz + 0.05).box(-3.62, 3.62, 0.96, 1.0, cz + 0.75, cz + 0.82);
  // pegboard rack behind the clerk
  B.color(0x8a6a48).box(-5.6, 5.6, 0.9, 3.2, hd - 0.12, hd - 0.02);
  B.color(0x3a2a1c).box(-5.7, 5.7, 0.85, 0.92, hd - 0.4, hd - 0.02);
  const ids = weapons.filter((id) => id !== 'fist');
  ids.forEach((id, i) => {
    const col = i % 2, row = (i / 2) | 0;
    const x = (col ? 1 : -1) * (1.4 + row * 1.5), y = 1.6 + (row % 2) * 0.9;
    R.weapons.push({ id, x, y, z: hd - 0.22, yaw: col ? Math.PI / 2 : -Math.PI / 2, scale: 1.5 });
  });
  ids.slice(0, 2).forEach((id, i) => R.weapons.push({ id, x: -2.2 + i * 1.4, y: 0.99, z: cz + 0.4, yaw: Math.PI / 2, scale: 1, flat: true }));
  // ammo crates
  B.color(0x6b5236); box(R, hw - 1.3, hw - 0.2, 0, 0.6, hd - 1.6, hd - 0.4); box(R, hw - 1.2, hw - 0.4, 0.6, 1.1, hd - 1.5, hd - 0.6);
  B.color(0x4b5a2a); box(R, -hw + 0.2, -hw + 1.4, 0, 0.5, -hd + 1.6, -hd + 2.6); box(R, -hw + 0.3, -hw + 1.2, 0.5, 0.95, -hd + 1.7, -hd + 2.4);
  G.color(0xffcc1d, 0.9).quad(-hw + 0.45, -hw + 1.15, 0.15, 0.35, -hd + 1.59, SIGN.white, -1);
  // shooting lane along the east wall
  B.color(0x3a3d42).box(hw - 2.4, hw - 2.3, 0, 2.4, -hd + 1, hd - 2.2);
  R.boxes.push({ x: hw - 2.35, y: 1.2, z: -0.6, hx: 0.05, hy: 1.2, hz: (R.D - 3.2) / 2 });
  B.color(0x6b5236).box(hw - 2.3, hw - 0.1, 0.9, 1.0, -hd + 1.2, -hd + 1.6);
  G.color(0xffffff).quad(hw - 1.9, hw - 0.5, 0.9, 2.3, hd - 2.25, SIGN.poster_silah, -1);
  G.color(0xffffff).quadX(-hw + 0.02, -1.5, 1.5, 1.6, 3.1, SIGN.silah, 1);
  G.color(0xffffff).quadX(-hw + 0.02, 2.0, 3.4, 1.4, 2.8, SIGN.poster_silah, 1);
  R.staff.push({ role: 'staff', x: -0.3, z: cz + 1.4, yaw: Math.PI, outfit: OUTFIT.gunclerk, seed: 5150 });
  R.talk = { x: -0.3, z: cz - 0.7, r: 1.3 };
  R.view = { position: [2.4, 2.0, cz - 2.9], lookAt: [-0.4, 1.4, cz + 0.8], fov: 52 };
  R.models.push({ id: 'wooden_crate_02', x: -hw + 0.8, z: 1.2, yaw: 0.2 }, { id: 'wooden_crate_01', x: hw - 3.0, z: hd - 0.6, yaw: 0 });
}

function clothes(R) {
  R.W = 14; R.D = 12;
  shell(R, 0xf6f2ee, 0xf6f2ee, 0xc9a77c, 0xbb9a70, 0.7, 0xff4fa3);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  const palette = [[0xff5fae, 0xf0b23e, 0x2f6f8f, 0xf2efe6], [0x18181b, 0x3d5a80, 0xd95b43, 0x7fb069], [0xe8a5a0, 0x5b4a8a, 0xffffff, 0x1fd6c7]];
  rack(R, -hw + 1.0, -4, -0.5, palette[0]); rack(R, -hw + 1.0, 0.5, 3.6, palette[1]); rack(R, -2.6, -3.6, -0.6, palette[2]);
  rack(R, 2.6, -3.6, -0.6, palette[1]);
  // podium with mannequins
  B.color(0x121014); box(R, -1.2, 1.2, 0, 0.18, -1.0, 0.4);
  const man = (x, z, cloth, dressy) => {
    B.color(0xe9dfcf).box(x - 0.11, x + 0.11, 1.68, 1.92, z - 0.1, z + 0.1);
    B.color(cloth).box(x - 0.22, x + 0.22, 1.18, 1.68, z - 0.13, z + 0.13);
    if (dressy) B.color(cloth, 0.85).box(x - 0.27, x + 0.27, 0.63, 1.18, z - 0.17, z + 0.17); else B.color(0x2a3442).box(x - 0.2, x + 0.2, 0.63, 1.18, z - 0.11, z + 0.11);
    B.color(0x8a8a86).box(x - 0.03, x + 0.03, 0.18, 0.63, z - 0.03, z + 0.03);
  };
  man(-0.7, -0.3, 0xff5fae, true); man(0, -0.3, 0x1d2a44, false); man(0.7, -0.3, 0xf0b23e, true);
  // mirror on the east wall + changing booths in the north-west corner
  const mz = 1.6;
  B.color(0xd8b45a).box(hw - 0.08, hw, 0.2, 2.5, mz - 0.75, mz + 0.75);
  G.color(0xffffff).quadX(hw - 0.09, mz - 0.65, mz + 0.65, 0.3, 2.4, SIGN.mirror, -1);
  B.color(0x121014).box(hw - 3.2, hw - 2.3, 0, 0.02, mz - 0.5, mz + 0.5);
  for (let i = 0; i < 2; i++) {
    const x0 = -hw + 0.1 + i * 1.6, x1 = x0 + 1.5, z0 = hd - 1.6;
    B.color(0x5b4a8a); box(R, x0, x0 + 0.06, 0, 2.3, z0, hd); box(R, x1 - 0.06, x1, 0, 2.3, z0, hd);
    B.color(0xb39bff).box(x0 + 0.06, x1 - 0.06, 0.2, 2.25, z0 - 0.02, z0 + 0.03);
    B.color(0xc9ccd1).box(x0, x1, 2.25, 2.3, z0 - 0.04, z0 + 0.04);
  }
  // cash desk
  const cz = hd - 2.6;
  B.color(0x121014); box(R, 0.6, 3.4, 0, 1.0, cz, cz + 0.7);
  B.color(0xf2efe6).box(0.55, 3.45, 1.0, 1.05, cz - 0.03, cz + 0.73);
  G.color(0xffffff).quad(1.1, 2.9, 0.15, 0.85, cz - 0.01, SIGN.butik, -1);
  G.color(0xffffff).quad(-1.8, 1.8, 2.0, 3.8 - 0.2, hd - 0.02, SIGN.butik, -1);
  G.color(0xffffff).quadX(-hw + 0.02, -1.6, -0.2, 1.8, 3.2, SIGN.poster_moda, 1);
  G.color(0xffffff).quad(-5.0, -3.6, 1.6, 3.0, -hd + 0.02, SIGN.poster_moda, 1);
  plant(R, hw - 0.6, -hd + 0.6);
  R.staff.push({ role: 'staff', x: 2.0, z: cz + 1.35, yaw: Math.PI, outfit: OUTFIT.stylist, female: true, seed: 6061 });
  R.talk = { x: 2.0, z: cz - 0.7, r: 1.3 };
  R.stand = { x: hw - 2.75, z: mz, yaw: Math.PI / 2 };                 // facing the mirror (+x)
  R.view = { position: [hw - 0.75, 1.55, mz - 0.55], lookAt: [hw - 2.75, 1.05, mz], fov: 44 };
}

/** Arched sea window on a wall, drawn in a wall frame (Kit.frame: local +Z = into the room, x along the wall). */
function seaWindow(R, x, z, yaw, cx) {
  const { body: B, glow: G } = R;
  const fan = (K, r, y, zz) => {
    for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * Math.PI, a1 = ((k + 1) / 8) * Math.PI;
      const p0 = [cx + Math.cos(a0) * r, y + Math.sin(a0) * r, zz], p1 = [cx + Math.cos(a1) * r, y + Math.sin(a1) * r, zz];
      K._q([cx, y, zz], p0, p1, p1, 0, 0, 1, SIGN.white);
    }
  };
  B.frame(x, 0, z, yaw); G.frame(x, 0, z, yaw);
  B.color(0x5a3d26).quad(cx - 0.78, cx + 0.78, 0.82, 2.5, 0.01); fan(B, 0.78, 2.5, 0.01);
  G.color(0xa9d8f0, 1.15).quad(cx - 0.62, cx + 0.62, 1.55, 2.5, 0.025, SIGN.white); fan(G, 0.62, 2.5, 0.025);
  G.color(0x2f86ad, 1.05).quad(cx - 0.62, cx + 0.62, 0.95, 1.55, 0.025, SIGN.white);
  G.color(0xe9f4fb, 1.2).quad(cx - 0.62, cx + 0.62, 1.53, 1.58, 0.03, SIGN.white);                // horizon glint
  B.color(0x3e2a1a).box(cx - 0.03, cx + 0.03, 0.95, 3.1, 0.02, 0.06).box(cx - 0.62, cx + 0.62, 1.98, 2.03, 0.02, 0.06);
  B.color(0xd9cdb2).box(cx - 0.9, cx + 0.9, 0.78, 0.86, 0, 0.22);
  B.frame(0, 0, 0, 0); G.frame(0, 0, 0, 0);
}

function cafe(R) {
  // Kız Kulesi ground floor: stone hall with arched sea windows, beamed ceiling, tea counter, round tables, and the
  // spiral stair up into the tower (spec.links: "Kuleye çık" → the balcony, spec.arrive.stairs ← "Aşağı in")
  R.W = 15; R.D = 13;
  shell(R, 0x8c7b62, 0xe2d6bc, 0xbcae94, 0xa6987c, 1.0, 0x6b5a44);
  const { body: B, glow: G } = R, hd = R.D / 2, hw = R.W / 2;
  for (const z of [-3.6, 0, 3.6]) { seaWindow(R, -hw + 0.01, z, Math.PI / 2, 0); seaWindow(R, hw - 0.01, z, -Math.PI / 2, 0); }
  for (const x of [-3.6, 3.6]) seaWindow(R, x, -hd + 0.01, 0, 0);
  // beams + hanging lanterns
  for (let z = -hd + 1.2; z < hd; z += 2.2) B.color(0x5a3d26).box(-hw, hw, H - 0.26, H - 0.02, z - 0.12, z + 0.12);
  for (const [x, z] of [[-3.2, -1.9], [3.2, -1.9], [-3.2, 2.5], [3.2, 0.3]]) { B.color(0x2a2a2a).box(x - 0.01, x + 0.01, 2.75, H - 0.26, z - 0.01, z + 0.01); G.color(0xffcf86, 1.4).box(x - 0.13, x + 0.13, 2.45, 2.75, z - 0.13, z + 0.13, SIGN.white); }
  // spiral stair into the tower (north-west corner): post, wedge steps, balusters, dark stairwell in the ceiling
  const sx = -hw + 2.3, sz = hd - 2.4, steps = 16;
  B.color(0x6b5a44).cyl(sx, sz, 0.16, 0, H, 8);
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI * 0.35 + (i / steps) * Math.PI * 1.5, y = 0.21 * (i + 1);
    B.frame(sx, 0, sz, a);
    B.color(i % 2 ? 0xcfc3a8 : 0xc3b79c).box(0.1, 1.35, y - 0.07, y, -0.3, 0.3);
    B.color(0x2a2a2a).box(1.28, 1.32, y, y + 0.95, -0.02, 0.02);
    B.frame(0, 0, 0, 0);
  }
  B.color(0x1e1a16).ceil(sx - 1.45, sx + 1.45, sz - 1.45, sz + 1.45, H - 0.015);
  R.boxes.push({ x: sx, y: H / 2, z: sz, hx: 1.4, hy: H / 2, hz: 1.4 });
  // glowing "up" arrow on the wall beside the stair
  G.color(0xffd23f, 1.4).quadX(-hw + 0.03, sz - 2.25, sz - 2.05, 1.75, 2.35, SIGN.white, 1);
  { const a = [-hw + 0.03, 2.35, sz - 2.45], b = [-hw + 0.03, 2.35, sz - 1.85], c = [-hw + 0.03, 2.72, sz - 2.15];
    G._q(a, b, c, c, 1, 0, 0, SIGN.white); G._q(b, a, c, c, 1, 0, 0, SIGN.white); }
  R.links.push({ id: 'top', x: sx + 0.4, z: sz - 2.2, r: 1.15, label: 'Kuleye çık' });
  R.arrive.stairs = { x: sx + 1.8, z: sz - 3.0, yaw: 2.3 };
  // tea counter (north wall, right): wood front, marble top, copper samovar, glasses, simit display, shelves
  const cz = hd - 3.0;
  B.color(0x6b4428); box(R, -1.0, 4.6, 0, 1.0, cz, cz + 0.8);
  B.color(0xe9e4da).box(-1.08, 4.68, 1.0, 1.06, cz - 0.06, cz + 0.86);
  B.color(0x8a5a36).box(-0.95, 4.55, 0.1, 0.9, cz - 0.02, cz);
  B.color(0xb87333).cyl(0.0, cz + 0.4, 0.2, 1.06, 1.5, 8).cyl(0.0, cz + 0.4, 0.13, 1.5, 1.72, 8).cyl(0.0, cz + 0.4, 0.07, 1.72, 1.85, 6);
  for (let i = 0; i < 5; i++) { B.color(0xf2efe8).cyl(0.6 + i * 0.22, cz + 0.25, 0.06, 1.06, 1.09, 6); G.color(0xb3401e, 0.9).cyl(0.6 + i * 0.22, cz + 0.25, 0.035, 1.09, 1.18, 6); }
  G.color(0xffe6b8, 0.75).box(2.4, 4.3, 1.06, 1.45, cz + 0.1, cz + 0.7, SIGN.white);
  for (let i = 0; i < 6; i++) B.color(0xc98a46).cyl(2.6 + i * 0.3, cz + 0.4, 0.11, 1.08, 1.13, 8);
  B.color(0x5a3d26).box(-0.6, 4.4, 1.6, 1.66, hd - 0.35, hd).box(-0.6, 4.4, 2.3, 2.36, hd - 0.35, hd);
  const cups = [0xf2efe8, 0x2f6f8f, 0xb3401e, 0xe0a526];
  for (let i = 0; i < 12; i++) B.color(cups[i % 4]).box(-0.4 + i * 0.4, -0.25 + i * 0.4, 1.66, 1.82, hd - 0.28, hd - 0.12);
  // round tables + chairs
  R.seats = [];
  const tables = [[-4.4, -3.4], [-4.4, -0.3], [4.4, -3.4], [4.4, -0.3]];
  tables.forEach(([x, z], i) => {
    B.color(0x3a3a3a).cyl(x, z, 0.06, 0, 0.74, 6);
    B.color(0xf3eee2).cyl(x, z, 0.55, 0.72, 0.78, 12);
    B.color(0xb8322a).cyl(x, z, 0.2, 0.78, 0.785, 8);
    R.boxes.push({ x, y: 0.39, z, hx: 0.5, hy: 0.39, hz: 0.5 });
    for (const s of [-1, 1]) { const cx = x + s * 0.95; chair(B, cx, z, s > 0 ? -Math.PI / 2 : Math.PI / 2, i % 2 ? 0x7a5232 : 0x8a6038); R.seats.push({ x: cx, z, yaw: s > 0 ? -Math.PI / 2 : Math.PI / 2 }); }
  });
  // painting of the tower at sunset beside the door
  B.color(0x5a3d26).quad(-6.4, -4.6, 1.3, 2.8, -hd + 0.02, null, 1);
  B.color(0xe7965a).quad(-6.25, -4.75, 1.95, 2.65, -hd + 0.03, null, 1);
  B.color(0x2f6f8f).quad(-6.25, -4.75, 1.45, 1.95, -hd + 0.03, null, 1);
  B.color(0xe9e1cf).quad(-5.65, -5.35, 1.8, 2.45, -hd + 0.04, null, 1).quad(-6.0, -5.0, 1.75, 1.98, -hd + 0.04, null, 1);
  B.color(0x56626b).quad(-5.6, -5.4, 2.45, 2.58, -hd + 0.045, null, 1);
  plant(R, hw - 0.6, -hd + 0.6); plant(R, -hw + 0.6, -hd + 0.6); plant(R, hw - 0.6, hd - 0.6);
  R.lights.push({ x: 2.0, y: 3.0, z: 3.0, color: 0xffd9a0, intensity: 0.8, distance: 12 });
  R.staff.push({ role: 'staff', x: 1.8, z: cz + 1.4, yaw: Math.PI, outfit: OUTFIT.waiter, seed: 7307 });
  R.staff.push({ role: 'customer', x: -4.4 - 0.95, z: -0.3, yaw: Math.PI / 2, pose: 'sit', seed: 1811 });
  R.staff.push({ role: 'customer', x: 4.4 + 0.95, z: -3.4, yaw: -Math.PI / 2, pose: 'sit', female: true, seed: 2626 });
  R.seats.splice(R.seats.findIndex((q) => q.x === -5.35 && q.z === -0.3), 1);
  R.seats.splice(R.seats.findIndex((q) => q.x === 5.35 && q.z === -3.4), 1);
  R.talk = { x: 1.8, z: cz - 0.75, r: 1.35 };
  R.view = { position: [-0.9, 2.0, cz - 3.0], lookAt: [1.9, 1.3, cz + 0.6], fov: 52 };
}

/** Extra room kinds registered by other modules: kind → fn(R, helpers { shell, box, plant, chair, seatRow }) filling the
 *  spec like the built-in kinds (gameplay/gymRoom.js registers 'gym'). */
export const ROOM_BUILDERS = {};

export function buildRoom(kind, opts = {}) {
  const R = { kind, W: 14, D: 12, H, body: new Kit(), glow: new Kit(), boxes: [], staff: [], lights: [], weapons: [], models: [], seats: [], talk: null, spawn: null, exit: null, view: null, stand: null, links: [], arrive: {} };
  if (kind === 'hospital') hospital(R);
  else if (kind === 'cafe') cafe(R);
  else if (kind === 'food') food(R);
  else if (typeof ROOM_BUILDERS[kind] === 'function') ROOM_BUILDERS[kind](R, { shell, box, plant, chair, seatRow });
  else if (kind === 'gun') gun(R, Array.isArray(opts.weapons) ? opts.weapons : ['pistol', 'smg', 'shotgun', 'rifle']);
  else clothes(R);
  return R;
}
