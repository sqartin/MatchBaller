// Shared boot for the peds / npcs harness entries: a tiny data-only world (layout + nav from createWorldData, flat
// physics ground, no city meshes) plus the real physics / vehicles / characters / combat / player modules.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createPeds } from '../../src/ai/peds.js';
import { createNpcs } from '../../src/ai/npcs.js';

export { THREE };
export const r2 = (v) => Math.round(v * 100) / 100;

function createTinyWorld(game) {
  const data = createWorldData();
  const { layout, nav } = data;
  const _spawn = { x: 0, z: 0, yaw: 0 };
  return {
    name: 'world', data, layout, nav, size: data.size, pois: layout.pois,
    heightAt: () => 0, isWater: data.isWater, waterDepthAt: data.waterDepthAt, surfaceAt: data.surfaceAt,
    isRoad: data.isRoad, districtAt: data.districtAt, poi: (n) => layout.poi(n) || null, getMinimapData: data.getMinimapData,
    ambientAt: () => ({ sea: 0, city: 0.5, park: 0 }),
    findSpawn(near, o = {}) { const p = nav.randomSidewalkPoint(near, o.min || 0, o.max || 80, game.rng); if (!p) return null; _spawn.x = p.x; _spawn.z = p.z; _spawn.yaw = p.yaw; return _spawn; },
    init() {
      game.physics.addGroundPlane(0);
      const g = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8d9488, roughness: 1 }));
      g.receiveShadow = true; game.scene.add(g);
    },
  };
}

export async function bootAi(extra = {}) {
  const game = await bootWith({
    physics: createPhysics, world: createTinyWorld, vehicles: createVehicles, characters: createCharacters, combat: createCombat,
    player: createPlayer, peds: createPeds, npcs: createNpcs, ...extra,
  }, { start: false, mode: 'play' });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const R = { fails: [], n: {} };
  const check = (name, okv, info) => { if (!okv) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } return okv; };
  const cam = game.camera;
  const look = (p, t, fov = 50) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); cam.updateMatrixWorld(); };
  const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
  const box = (x, y, z, hx, hy, hz, color = 0xb9a58a) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; game.scene.add(m);
    return game.physics.addStaticBox({ position: [x, y, z], halfExtents: [hx, hy, hz] });
  };
  const errs = () => game.errors.slice(0, 4).map((e) => String(e && (e.message || (e.error && (e.error.stack || e.error.message)) || JSON.stringify(e))).slice(0, 300));
  return { game, R, check, look, shot, box, errs };
}

/** 2D debug plot (top-down, north up): roads, walk graph, trails and current pedestrian positions. */
export function createPlot(game, size = 540) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  cv.style.cssText = `position:fixed;left:50%;top:0;margin-left:${-size / 2}px;z-index:99999;background:#10151b`;
  document.body.appendChild(cv);
  const g = cv.getContext('2d');
  const trails = [];
  const COL = { walk: '#7dd3fc', pause: '#fde047', talk: '#c084fc', wait: '#fb923c', flee: '#f87171', cower: '#f472b6', dodge: '#ffffff', down: '#ef4444', dead: '#6b7280' };
  return {
    cv,
    sample() { for (const c of game.peds.list) trails.push(c.position.x, c.position.z); if (trails.length > 60000) trails.splice(0, 20000); },
    clearTrails() { trails.length = 0; },
    hide() { cv.style.display = 'none'; }, show() { cv.style.display = ''; },
    draw(cx, cz, span, label, extra) {
      const { layout, nav } = game.world, s = size / span;
      const X = (x) => (x - cx) * s + size / 2, Z = (z) => (z - cz) * s + size / 2;
      g.fillStyle = '#10151b'; g.fillRect(0, 0, size, size);
      g.lineCap = 'butt';
      for (const e of layout.edges) {
        if (Math.min(e.ax, e.bx) > cx + span || Math.max(e.ax, e.bx) < cx - span || Math.min(e.az, e.bz) > cz + span || Math.max(e.az, e.bz) < cz - span) continue;
        g.strokeStyle = '#2b333d'; g.lineWidth = Math.max(1, e.width * s);
        g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke();
      }
      for (const e of nav.walkEdges) {
        g.strokeStyle = e.kind === 'crossing' ? '#e5e7eb' : e.kind === 'sidewalk' ? '#3f6b4f' : '#5b6b3f'; g.lineWidth = e.kind === 'crossing' ? 2 : 1;
        g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke();
      }
      g.fillStyle = 'rgba(125,211,252,0.35)';
      for (let i = 0; i < trails.length; i += 2) g.fillRect(X(trails[i]) - 0.5, Z(trails[i + 1]) - 0.5, 1.5, 1.5);
      for (const c of game.peds.list) {
        g.fillStyle = COL[game.peds.stateOf(c)] || '#fff';
        g.beginPath(); g.arc(X(c.position.x), Z(c.position.z), c.body ? 4 : 3, 0, 7); g.fill();
        if (c.body) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.stroke(); }
      }
      for (const v of (game.vehicles.list || [])) { g.fillStyle = '#f59e0b'; g.fillRect(X(v.position.x) - 4, Z(v.position.z) - 4, 8, 8); }
      if (extra) for (const n of extra) { g.fillStyle = n.color || '#f43f5e'; g.fillRect(X(n.x) - 3, Z(n.z) - 3, 6, 6); }
      const p = game.player.position;
      if (p) { g.fillStyle = '#22c55e'; g.beginPath(); g.arc(X(p.x), Z(p.z), 5, 0, 7); g.fill(); g.strokeStyle = 'rgba(34,197,94,.4)'; g.beginPath(); g.arc(X(p.x), Z(p.z), 104 * s, 0, 7); g.stroke(); g.beginPath(); g.arc(X(p.x), Z(p.z), 38 * s, 0, 7); g.stroke(); }
      g.fillStyle = '#e5e7eb'; g.font = '12px monospace'; g.fillText(label || '', 8, 16);
      g.fillText('walk cyan · pause yellow · talk violet · wait orange · flee red · cower pink · ring = body', 8, size - 8);
    },
  };
}
