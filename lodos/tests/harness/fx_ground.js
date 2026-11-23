// fx ground work + markers: skid ribbons along a curved path, decals on ground and wall, the four marker types (day + night).
import { bootFx, V } from './fx_common.js';
const h = await bootFx();
const { game, THREE } = h, fx = game.fx, markers = game.markers;
// --- skids: two wheel tracks along an S curve, intensity ramps, one broken strip
const p = V(0, 0, 0);
function track(key, off, i0, i1, k) {
  for (let i = i0; i <= i1; i++) {
    const t = i / 60, x = -12 + t * 24, z = Math.sin(t * Math.PI * 2) * 4;
    const dz = Math.cos(t * Math.PI * 2) * 4 * Math.PI * 2 / 24, l = Math.hypot(1, dz);
    p.set(x - dz / l * off, 0, z + off / l);
    fx.skid(key, p, 0.24, k * Math.min(1, 0.25 + Math.sin(t * Math.PI) * 0.9));
    game.advance(1 / 60);
  }
  fx.endSkid(key);
}
track('rl', -0.8, 0, 60, 1); track('rr', 0.8, 0, 26, 1); track('rr', 0.8, 34, 60, 0.6);
// --- decals on the ground and on a wall
const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 0.4), new THREE.MeshStandardMaterial({ color: 0xd8cfbf, roughness: 0.9 }));
wall.position.set(0, 1.5, 9); game.scene.add(wall);
const n = V(0, 0, -1), up = V(0, 1, 0);
for (let i = 0; i < 7; i++) fx.decal('bullet', V(-3 + i * 0.9, 1 + (i % 3) * 0.5, 8.8), n, 0.12 + (i % 2) * 0.06);
fx.decal('scorch', V(2.6, 1.4, 8.8), n, 1.6);
fx.decal('scorch', V(-5, 0, 5), up, 4); fx.decal('oil', V(0, 0, 5.5), up, 2.2); fx.decal('oil', V(4, 0, 6), up, 1.2);
for (let i = 0; i < 5; i++) fx.decal('bullet', V(6 + i * 0.4, 0, 4 + (i % 2) * 0.4), up, 0.15);
const result = {};
async function shots(tag) {
  game.advance(0.5);
  h.cam([0, 7, -13], [0, 0, 1]); await h.shot(tag + '_skid');
  h.cam([4, 1.6, -3], [0, 0.1, 0.5]); await h.shot(tag + '_skid_close');
  h.cam([0, 3.2, 0.5], [0, 1, 9]); await h.shot(tag + '_decals');
  h.cam([1, 1.5, 6.6], [1.2, 1.4, 9]); await h.shot(tag + '_decals_close');
}
await shots('day');
result.groundDraw = h.drawCalls('fx-');
result.stats = { ...fx.stats };
// --- markers
const target = { position: V(-21, 0, 60), kind: 'ped' };
const tb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3), new THREE.MeshStandardMaterial({ color: 0x2f5fa8 }));
tb.position.set(-21, 0.9, 60); game.scene.add(tb);
const ms = [
  markers.add({ type: 'ring', position: V(-12, 0, 60), radius: 3 }),
  markers.add({ type: 'beacon', position: V(-3, 0, 60), color: markers.COLORS.sea, radius: 3, tag: 'm' }),
  markers.add({ type: 'arrow', target, color: markers.COLORS.coral }),
  markers.add({ type: 'checkpoint', position: V(8, 0, 60), radius: 4, next: V(40, 0, 90), color: markers.COLORS.police }),
  markers.add({ type: 'checkpoint', position: V(20, 0, 60), radius: 4 }),
  markers.add({ type: 'beacon', position: V(60, 0, 340), radius: 3 }),
];
async function mshots(tag) {
  game.advance(1);
  h.cam([0, 5, 38], [0, 3, 60]); await h.shot(tag + '_markers');
  h.cam([-16, 2, 50], [-16, 2, 60]); await h.shot(tag + '_ring_arrow');
  h.cam([12, 2.2, 46], [12, 3, 60]); await h.shot(tag + '_gates');
  h.cam([0, 2, 50], [60, 12, 340]); await h.shot(tag + '_beacon_300m');
}
await mshots('day');
result.markerDraw = h.drawCalls('marker-'); result.markerCount = markers.list.length;
h.setNight(true);
await shots('night'); await mshots('night');
// API behaviour
ms[0].position.set(-12, 0, 62); ms[0].setColor(0xff00ff); ms[1].visible = false; target.position.x -= 1;
game.advance(0.2);
markers.clear('m'); game.advance(1); result.afterClearTag = markers.list.length;
ms[0].remove(); game.advance(1); result.afterRemove = markers.list.length;
markers.clear(); game.advance(1); result.afterClear = markers.list.length;
result.markerMeshesInScene = game.scene.children.filter((o) => o.name.startsWith('marker-')).length;
// skid fades with age, ring buffers stay bounded
for (let i = 0; i < 400; i++) { p.set(i * 0.3, 0, -30); fx.skid('soak', p, 0.25, 1); fx.decal('bullet', p, up, 0.1); game.advance(1 / 60); }
result.soak = { ...fx.stats, skidMax: game.quality.skidMax, decalsMax: game.quality.decalsMax };
result.errors = game.errors.map((e) => String(e.error || e.message || e));
window.__harnessResult = result; window.__harnessDone = true;
