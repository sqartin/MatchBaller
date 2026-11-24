// Shared rig for the traffic / aiDrivers harness entries: a data-only city (createWorldData: nav + layout on a flat
// physics ground, roads drawn as flat quads), a top-down 2D debug plot and small geometry helpers.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createPlayer } from '../../src/entities/player.js';
import { createInput } from '../../src/core/input.js';
import { createAiDrivers } from '../../src/ai/aiDrivers.js';
import { createTraffic } from '../../src/ai/traffic.js';

export const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : v);

export function createFlatCity(game) {
  const data = createWorldData();
  return {
    name: 'world', ...data, data,
    init() {
      game.physics.addGroundPlane(0);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2000), new THREE.MeshStandardMaterial({ color: 0x9aa58c, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2; ground.position.set(-110, -0.02, 0); ground.receiveShadow = true;
      const pos = [];
      for (const e of data.layout.edges) {
        const rx = -e.dirZ * e.width * 0.5, rz = e.dirX * e.width * 0.5;
        const q = [[e.ax - rx, e.az - rz], [e.ax + rx, e.az + rz], [e.bx + rx, e.bz + rz], [e.bx - rx, e.bz - rz]];
        for (const i of [0, 1, 2, 0, 2, 3]) pos.push(q[i][0], 0.01, q[i][1]);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
      const roads = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x3c3f45, roughness: 0.95, side: THREE.DoubleSide }));
      roads.receiveShadow = true;
      game.scene.add(ground, roads);
    },
    ambientAt: () => ({ sea: 0, city: 1, park: 0 }),
    findSpawn: () => null,
  };
}

export async function bootCity(extra = {}, opts = {}) {
  const game = await bootWith({
    input: createInput, physics: createPhysics, world: createFlatCity, vehicles: createVehicles, characters: createCharacters,
    player: createPlayer, aiDrivers: createAiDrivers, traffic: createTraffic, ...extra,
  }, { start: false, mode: 'play', camera: { position: [0, 60, 0], lookAt: [0, 0, 1] }, ...opts });
  const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
  return game;
}

/** Wrap a system hook with a timer: returns { ms, calls }. */
export function timeHook(sys, hook = 'update') {
  const t = { ms: 0, calls: 0, max: 0 }, fn = sys[hook];
  sys[hook] = function (a) { const t0 = performance.now(); fn.call(sys, a); const d = performance.now() - t0; t.ms += d; t.calls++; if (d > t.max) t.max = d; };
  return t;
}

export function chaseCam(game, target, back = 14, up = 7) {
  const p = target.position, f = target.forward || { x: Math.sin(target.yaw || 0), z: Math.cos(target.yaw || 0) };
  game.camera.position.set(p.x - f.x * back, p.y + up, p.z - f.z * back);
  game.camera.lookAt(p.x + f.x * 6, p.y + 1, p.z + f.z * 6);
  game.camera.updateMatrixWorld(true);
}

/** Do the footprints of two vehicles overlap? (2D OBB / SAT, shrunk by `slack`) */
export function footprintsOverlap(a, b, slack = 0.08) {
  const ax = a.position.x, az = a.position.z, bx = b.position.x, bz = b.position.z;
  const dx = bx - ax, dz = bz - az;
  if (dx * dx + dz * dz > 64) return false;
  const fa = a.forward, fb = b.forward;
  const ha = [a.def.width / 2 - slack, a.def.length / 2 - slack], hb = [b.def.width / 2 - slack, b.def.length / 2 - slack];
  const axes = [[fa.z, -fa.x], [fa.x, fa.z], [fb.z, -fb.x], [fb.x, fb.z]];
  for (const [ux, uz] of axes) {
    const ra = Math.abs(ux * fa.z - uz * fa.x) * ha[0] + Math.abs(ux * fa.x + uz * fa.z) * ha[1];
    const rb = Math.abs(ux * fb.z - uz * fb.x) * hb[0] + Math.abs(ux * fb.x + uz * fb.z) * hb[1];
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}

/** Top-down plot on a full-screen 2D canvas. */
export function createPlot(layout) {
  const W = window.innerWidth, H = window.innerHeight;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H; canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
  document.body.appendChild(canvas);
  const g = canvas.getContext('2d');
  let scale = 1, ox = 0, oz = 0;
  const X = (x) => x * scale + ox, Z = (z) => z * scale + oz;
  const plot = {
    canvas, g, X, Z,
    show(on) { canvas.style.display = on ? 'block' : 'none'; },
    view(cx, cz, half) {
      scale = Math.min(W, H) / (half * 2); ox = W / 2 - cx * scale; oz = H / 2 - cz * scale;
      g.fillStyle = '#1d2228'; g.fillRect(0, 0, W, H);
      g.lineCap = 'butt';
      for (const e of layout.edges) { g.strokeStyle = '#3d434b'; g.lineWidth = Math.max(1, e.width * scale); g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); }
      for (const n of layout.nodes) { g.fillStyle = n.signal ? '#5a4a2a' : '#3d434b'; g.beginPath(); g.arc(X(n.x), Z(n.z), Math.max(1, n.radius * scale), 0, 7); g.fill(); }
      if (scale > 1.2) for (const e of layout.edges) { g.strokeStyle = '#6b7380'; g.lineWidth = 0.6; g.setLineDash([4, 5]); g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); g.setLineDash([]); }
    },
    dot(x, z, color, r = 2) { g.fillStyle = color; g.beginPath(); g.arc(X(x), Z(z), r, 0, 7); g.fill(); },
    line(x0, z0, x1, z1, color, w = 1) { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(X(x0), Z(z0)); g.lineTo(X(x1), Z(z1)); g.stroke(); },
    car(v, color) {
      const f = v.forward, hw = v.def.width / 2, hl = v.def.length / 2, p = v.position;
      g.fillStyle = color; g.beginPath();
      const c = [[hw, hl], [-hw, hl], [-hw, -hl], [hw, -hl]];
      c.forEach(([sx, sl], i) => { const x = p.x + f.z * sx + f.x * sl, z = p.z - f.x * sx + f.z * sl; if (i) g.lineTo(X(x), Z(z)); else g.moveTo(X(x), Z(z)); });
      g.closePath(); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(X(p.x + f.x * hl * 0.7), Z(p.z + f.z * hl * 0.7), Math.max(1, 0.4 * scale), 0, 7); g.fill();
    },
    text(s, x, y, color = '#fff') { g.fillStyle = color; g.font = '13px monospace'; g.fillText(s, x, y); },
  };
  return plot;
}
