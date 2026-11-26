// Home interiors for gameplay/property.js (San Andreas style safe houses), registered into world/interiorRooms.js
// ROOM_BUILDERS so world/interiors.js builds them on demand like the shop rooms (same Kit / shell, Lambert body + unlit
// glow, no staff, 1–2 lights). Kinds: 'home_gecekondu', 'home_flat', 'home_penthouse', 'home_yali'.
// Extra spec fields (room-local metres, door wall at z = −D/2):
//   bed { x, z, r }            stand here → "Uyu ve kaydet"
//   wardrobe { x, z, r }       stand here → "Gardırop"
//   wardrobeView { position, lookAt, fov }, wardrobeStand { x, z, yaw }   camera + player spot while choosing clothes
//   lie { x, y, z, yaw }       where Deniz lies down while the night passes
import { ROOM_BUILDERS } from './interiorRooms.js';
import { SIGN } from './buildingSigns.js';

const H = 3.6;

function bed(R, box, x, z, yaw, wide, sheet, frame) {
  // yaw 0: headboard on +z, foot towards −z
  const B = R.body, w = wide ? 0.85 : 0.5, l = 1.05;
  B.color(frame); box(R, x - w - 0.05, x + w + 0.05, 0, 0.42, z - l, z + l);
  B.color(0xf3efe6).box(x - w, x + w, 0.42, 0.6, z - l + 0.05, z + l - 0.05);
  B.color(sheet).box(x - w - 0.02, x + w + 0.02, 0.5, 0.64, z - l + 0.02, z + 0.25);
  B.color(0xffffff).box(x - w + 0.1, x - 0.05, 0.6, 0.74, z + l - 0.45, z + l - 0.12);
  if (wide) B.color(0xffffff).box(x + 0.05, x + w - 0.1, 0.6, 0.74, z + l - 0.45, z + l - 0.12);
  B.color(frame); box(R, x - w - 0.05, x + w + 0.05, 0, 1.15, z + l, z + l + 0.08);
  R.bed = { x, z: z - l - 0.55, r: 1.2 };
  R.lie = { x, y: 0.66, z: z - 0.15, yaw: Math.PI + yaw };
}
function wardrobe(R, box, x, z, face, wood, w = 1.6) {
  // against a side wall: face = +1 → doors look to +x (wall at −x), −1 → doors to −x
  const B = R.body, d = 0.62, x0 = face > 0 ? x : x - d, x1 = face > 0 ? x + d : x;
  B.color(wood); box(R, x0, x1, 0, 2.3, z - w / 2, z + w / 2);
  const fx = face > 0 ? x1 + 0.01 : x0 - 0.01;
  B.color(0x2a2219).box(fx - 0.01, fx + 0.01, 0.05, 2.25, z - 0.01, z + 0.01);
  B.color(0xc9a24a).box(fx - 0.03, fx + 0.03, 1.0, 1.25, z - 0.12, z - 0.08).box(fx - 0.03, fx + 0.03, 1.0, 1.25, z + 0.08, z + 0.12);
  R.wardrobe = { x: x + face * (d + 0.9), z, r: 1.0 };
  R.wardrobeStand = { x: x + face * (d + 1.1), z, yaw: face > 0 ? Math.PI / 2 : -Math.PI / 2 };       // facing the camera
  R.wardrobeView = { position: [x + face * (d + 3.3), 1.55, z - 0.4], lookAt: [x + face * (d + 1.1), 1.05, z], fov: 46 };
}
function sofa(R, box, x, z, len, color, yaw) {
  // along x (yaw 0: seat faces −z)
  const B = R.body, s = yaw ? -1 : 1;
  B.color(color); box(R, x - len / 2, x + len / 2, 0, 0.45, z - 0.45, z + 0.45);
  B.color(color, 0.85).box(x - len / 2, x + len / 2, 0.45, 0.95, z + s * 0.3, z + s * 0.45);
  B.color(color, 0.9).box(x - len / 2, x - len / 2 + 0.18, 0.45, 0.7, z - 0.45, z + 0.45).box(x + len / 2 - 0.18, x + len / 2, 0.45, 0.7, z - 0.45, z + 0.45);
}
function rug(R, x0, x1, z0, z1, a, b) {
  const B = R.body;
  B.color(a).floor(x0, x1, z0, z1, 0.012);
  B.color(b).floor(x0 + 0.2, x1 - 0.2, z0 + 0.2, z1 - 0.2, 0.016);
  B.color(a).floor(x0 + 0.45, x1 - 0.45, z0 + 0.45, z1 - 0.45, 0.02);
}
function tv(R, box, x, z, wall) {
  const B = R.body, G = R.glow;
  B.color(0x3a2a1c); box(R, x - 0.9, x + 0.9, 0, 0.5, z - 0.22, z + 0.22);
  B.color(0x0b0c0e).box(x - 0.75, x + 0.75, 0.62, 1.5, z + wall * 0.02 - 0.03, z + wall * 0.02 + 0.03);
  G.color(0x3a6ea8, 0.9).quad(x - 0.7, x + 0.7, 0.66, 1.46, z - wall * 0.04, SIGN.white, -wall);
}
function windowGlow(R, x0, x1, y0, y1, z, facing, top, bottom) {
  const G = R.glow, B = R.body;
  B.color(0xe8e2d4).box(x0 - 0.08, x1 + 0.08, y0 - 0.08, y1 + 0.08, z - 0.03, z + 0.03);
  const ym = (y0 + y1) / 2;
  G.color(top, 1.1).quad(x0, x1, ym, y1, z - facing * 0.04, SIGN.white, facing);
  G.color(bottom, 1.05).quad(x0, x1, y0, ym, z - facing * 0.04, SIGN.white, facing);
  B.color(0xe8e2d4).box((x0 + x1) / 2 - 0.03, (x0 + x1) / 2 + 0.03, y0, y1, z - facing * 0.06, z - facing * 0.045);
}
function lamp(R, x, z) { R.body.color(0x2a2a2a).box(x - 0.02, x + 0.02, 0, 1.45, z - 0.02, z + 0.02); R.glow.color(0xffd89a, 1.4).box(x - 0.18, x + 0.18, 1.45, 1.75, z - 0.18, z + 0.18, SIGN.white); }
function tableSet(R, box, chair, x, z, top, legs) {
  const B = R.body;
  B.color(legs).box(x - 0.04, x + 0.04, 0, 0.72, z - 0.04, z + 0.04);
  B.color(top); box(R, x - 0.55, x + 0.55, 0.72, 0.78, z - 0.4, z + 0.4);
  chair(B, x - 0.8, z, Math.PI / 2, legs); chair(B, x + 0.8, z, -Math.PI / 2, legs);
}

ROOM_BUILDERS.home_gecekondu = (R, { shell, box, plant, chair }) => {
  R.W = 8; R.D = 7.5;
  shell(R, 0x9fb79a, 0xe8e4d2, 0x8a6a48, 0x7d6040, 0.5, 0x6f8a68);
  const B = R.body, G = R.glow, hd = R.D / 2, hw = R.W / 2;
  bed(R, box, -hw + 0.7, hd - 1.15, 0, false, 0xb3401e, 0x6b4a2c);
  wardrobe(R, box, hw - 0.62, 1.0, -1, 0x7a5232, 1.3);
  rug(R, -1.4, 1.4, -1.6, 0.6, 0xa8322a, 0xe0b04a);
  // soba (stove) with a flue pipe and its glow
  B.color(0x2a2a2a); box(R, 1.5, 2.1, 0, 0.75, hd - 1.0, hd - 0.4);
  B.color(0x3a3a3a).box(1.72, 1.88, 0.75, H, hd - 0.78, hd - 0.62);
  G.color(0xff7a2a, 1.6).quad(1.6, 2.0, 0.2, 0.45, hd - 1.02, SIGN.white, -1);
  tableSet(R, box, chair, 0.2, 0.8, 0xd8cdb6, 0x5a3d26);
  windowGlow(R, -1.0, 0.4, 1.2, 2.2, hd - 0.02, -1, 0x9cc8e8, 0x7f9a6a);
  plant(R, hw - 0.5, -hd + 0.6);
  R.lights.push({ x: 1.8, y: 1.0, z: hd - 1.2, color: 0xff9a50, intensity: 0.5, distance: 6 });
  // spawn deep in the room: the follow camera then stays inside the walls (they are one-sided)
  R.spawn = { x: -1.4, z: -0.3, yaw: 0 };
};

ROOM_BUILDERS.home_flat = (R, { shell, box, plant, chair }) => {
  R.W = 12; R.D = 10;
  shell(R, 0xe6ddd0, 0xf4efe6, 0xa77b4f, 0x9a6f45, 0.6, 0xc9b79a);
  const B = R.body, hd = R.D / 2, hw = R.W / 2;
  bed(R, box, -hw + 1.2, hd - 1.2, 0, true, 0x2f6f8f, 0x4a3524);
  // bedroom partition
  B.color(0xf4efe6); box(R, -hw + 2.9, -hw + 3.05, 0, 2.4, hd - 3.2, hd);
  wardrobe(R, box, hw - 0.62, 1.4, -1, 0xe9e4da, 1.8);
  sofa(R, box, 0.5, -0.6, 2.6, 0x5b6b7a, 0);
  rug(R, -1.0, 2.0, -2.6, 0.3, 0x8a3b2a, 0xd9c7a2);
  B.color(0x3a2a1c); box(R, 0.0, 1.0, 0, 0.42, -2.0, -1.4);
  tv(R, box, 0.5, -hd + 0.5, -1);
  tableSet(R, box, chair, 3.4, -2.4, 0xf2efe6, 0x2a2a2a);
  windowGlow(R, 0.4, 2.2, 1.0, 2.6, hd - 0.02, -1, 0xa9d1ee, 0xc9a77c);
  windowGlow(R, 2.8, 4.6, 1.0, 2.6, hd - 0.02, -1, 0xa9d1ee, 0xc9a77c);
  lamp(R, -1.3, -1.0); plant(R, hw - 0.5, -hd + 0.6); plant(R, -hw + 3.5, hd - 0.5);
  R.lights.push({ x: -hw + 1.4, y: 2.6, z: hd - 1.5, color: 0xffe2b8, intensity: 0.6, distance: 7 });
  // spawn deep in the room: the follow camera then stays inside the walls (they are one-sided)
  R.spawn = { x: -2.3, z: 0, yaw: 0 };
};

ROOM_BUILDERS.home_penthouse = (R, { shell, box, plant }) => {
  R.W = 16; R.D = 13;
  shell(R, 0x2b2d31, 0xd8d6d0, 0x5c5f66, 0x50535a, 1.2, 0xb8962e);
  const B = R.body, G = R.glow, hd = R.D / 2, hw = R.W / 2;
  // glass wall over the night skyline (back wall): dark sky, lit towers, the Boğaz
  G.color(0x0d1830, 1.0).quad(-hw + 0.3, hw - 0.3, 1.3, H - 0.1, hd - 0.03, SIGN.white, -1);
  G.color(0x14284a, 1.0).quad(-hw + 0.3, hw - 0.3, 0.05, 1.3, hd - 0.03, SIGN.white, -1);
  for (let i = 0; i < 18; i++) {
    const x = -hw + 0.7 + i * 0.83, h = 1.4 + ((i * 37) % 11) / 6;
    B.color(0x090b10).quad(x, x + 0.6, 0.9, h, hd - 0.04, null, -1);
    for (let k = 0; k < 4; k++) G.color((i + k) % 3 ? 0xffd27a : 0x9fd0ff, 1.3).quad(x + 0.1 + (k % 2) * 0.25, x + 0.22 + (k % 2) * 0.25, 1.0 + k * 0.28, 1.1 + k * 0.28, hd - 0.05, SIGN.white, -1);
  }
  for (let x = -hw + 2; x < hw; x += 2) B.color(0x1a1b1e).box(x - 0.04, x + 0.04, 0, H, hd - 0.1, hd - 0.02);
  // bed platform + bed
  B.color(0x1a1b1e); box(R, -hw + 0.3, -hw + 4.0, 0, 0.18, hd - 3.6, hd - 0.4);
  bed(R, box, -hw + 2.1, hd - 2.0, 0, true, 0xe9e4da, 0x1a1b1e);
  R.bed.z -= 0.15;
  wardrobe(R, box, hw - 0.62, 0.2, -1, 0x1d1e22, 2.6);
  // L sofa, rug, bar
  sofa(R, box, 1.6, 0.2, 3.4, 0xd9d4c7, 0);
  B.color(0xd9d4c7); box(R, 3.3, 4.2, 0, 0.45, 0.2, 2.2);
  rug(R, 0.0, 3.6, -2.2, -0.4, 0x6b5a44, 0x2b2d31);
  B.color(0x0b0c0e); box(R, 1.0, 2.4, 0, 0.36, -1.7, -1.0);
  B.color(0x1d1e22); box(R, -hw + 0.4, -hw + 3.2, 0, 1.05, -2.2, -1.6);
  B.color(0xb8962e).box(-hw + 0.35, -hw + 3.25, 1.05, 1.1, -2.25, -1.55);
  for (let i = 0; i < 6; i++) G.color([0xffb23e, 0x3aa0c8, 0xd9482b][i % 3], 1.2).box(-hw + 0.6 + i * 0.4, -hw + 0.72 + i * 0.4, 1.1, 1.38, -2.0, -1.88, SIGN.white);
  tv(R, box, 1.6, -hd + 0.5, -1);
  lamp(R, -0.8, 1.6); lamp(R, 4.6, -0.4); plant(R, hw - 0.6, hd - 0.6); plant(R, -hw + 0.6, -hd + 0.6);
  R.lights.push({ x: 0, y: 3.0, z: 2.5, color: 0xcfe0ff, intensity: 0.7, distance: 12 });
  // spawn deep in the room: the follow camera then stays inside the walls (they are one-sided)
  R.spawn = { x: -2.5, z: -1.5, yaw: 0 };
};

ROOM_BUILDERS.home_yali = (R, { shell, box, plant, chair }) => {
  R.W = 15; R.D = 12;
  shell(R, 0x7a5232, 0xf0e6d2, 0x8a5a36, 0x7a4e2e, 0.9, 0x5a3d26);
  const B = R.body, G = R.glow, hd = R.D / 2, hw = R.W / 2;
  // Boğaz windows on the back wall: three tall arched sea views
  for (const x of [-4.2, 0, 4.2]) {
    B.color(0x5a3d26).quad(x - 1.0, x + 1.0, 0.5, 3.1, hd - 0.02, null, -1);
    G.color(0xa9d8f0, 1.15).quad(x - 0.85, x + 0.85, 1.7, 3.0, hd - 0.04, SIGN.white, -1);
    G.color(0x2f86ad, 1.05).quad(x - 0.85, x + 0.85, 0.6, 1.7, hd - 0.04, SIGN.white, -1);
    G.color(0x6c7f5a, 1.0).quad(x - 0.85, x + 0.85, 1.66, 1.9, hd - 0.045, SIGN.white, -1);         // far shore
    B.color(0x3e2a1a).box(x - 0.03, x + 0.03, 0.6, 3.0, hd - 0.08, hd - 0.04);
  }
  // sedir (low Ottoman sofas) along the side walls with cushions
  for (const s of [-1, 1]) {
    B.color(0x8b1a2b); box(R, s > 0 ? hw - 0.9 : -hw, s > 0 ? hw : -hw + 0.9, 0, 0.42, -3.2, 0.6);
    for (let z = -2.9; z < 0.5; z += 0.75) B.color(0xd9b44a).box(s > 0 ? hw - 0.25 : -hw + 0.05, s > 0 ? hw - 0.05 : -hw + 0.25, 0.42, 0.85, z, z + 0.6);
  }
  rug(R, -2.6, 2.6, -2.8, 0.6, 0x7a1f2b, 0xc9a24a);
  B.color(0x5a3d26); box(R, -0.7, 0.7, 0, 0.4, -1.5, -0.5);
  B.color(0xb87333).box(-0.15, 0.15, 0.4, 0.62, -1.15, -0.85);
  // chandelier
  B.color(0xc9a24a).box(-0.02, 0.02, 2.7, H, 0.0, 0.04);
  G.color(0xffe2a8, 1.5).box(-0.5, 0.5, 2.55, 2.75, -0.48, 0.52, SIGN.white);
  // canopy bed in the back-left corner
  bed(R, box, -hw + 1.4, hd - 1.6, 0, true, 0xe9dfc9, 0x5a3d26);
  for (const [dx, dz] of [[-0.95, -1.15], [0.95, -1.15], [-0.95, 1.1], [0.95, 1.1]]) B.color(0x5a3d26).box(-hw + 1.4 + dx - 0.04, -hw + 1.4 + dx + 0.04, 0, 2.3, hd - 1.6 + dz - 0.04, hd - 1.6 + dz + 0.04);
  B.color(0xe9dfc9, 0.95).box(-hw + 0.4, -hw + 2.4, 2.28, 2.34, hd - 2.8, hd - 0.45);
  wardrobe(R, box, hw - 0.62, hd - 2.0, -1, 0x6b4428, 1.8);
  tableSet(R, box, chair, 3.0, 2.2, 0xe9e4da, 0x5a3d26);
  plant(R, hw - 0.6, -hd + 0.6); plant(R, -hw + 0.6, -hd + 0.6);
  R.lights.push({ x: 0, y: 2.6, z: 0, color: 0xffd9a0, intensity: 0.8, distance: 12 });
  // spawn deep in the room: the follow camera then stays inside the walls (they are one-sided)
  R.spawn = { x: -1.8, z: -1.0, yaw: 0 };
};

export const HOME_ROOMS = ['home_gecekondu', 'home_flat', 'home_penthouse', 'home_yali'];
