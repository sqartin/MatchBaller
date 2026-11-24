// Shared boot for the wanted / police harness entries: a data-only world (layout + nav from createWorldData, flat
// physics ground) with the real physics / vehicles / characters / combat / player / camera / npcs / aiDrivers modules.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createInput } from '../../src/core/input.js';
import { createNpcs } from '../../src/ai/npcs.js';
import { createAiDrivers } from '../../src/ai/aiDrivers.js';
import { createWanted } from '../../src/gameplay/wanted.js';
import { createPolice } from '../../src/ai/police.js';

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

/** Recording stand-in for the audio system (the real one needs a user gesture). */
function createFakeAudio(game) {
  const a = {
    name: 'audio', cue: 'calm', log: [], loops: 0,
    play(name) { a.log.push(name); return null; },
    loop() { a.loops++; return { setVolume() {}, setPitch() {}, setPosition() {}, stop() { a.loops--; } }; },
    music(c) { a.cue = c; a.log.push('music:' + c); },
    createEngine() { return { update() {}, dispose() {} }; },
    setListener() {}, duck() {}, setPaused() {}, unlock() {},
  };
  return a;
}

export async function bootPolice(extra = {}) {
  const game = await bootWith({
    input: createInput, audio: createFakeAudio, physics: createPhysics, world: createTinyWorld, vehicles: createVehicles,
    characters: createCharacters, combat: createCombat, player: createPlayer, cameraRig: createCameraRig,
    aiDrivers: createAiDrivers, npcs: createNpcs, wanted: createWanted, police: createPolice, ...extra,
  }, { start: false, mode: 'play' });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const R = { fails: [], n: {} };
  const check = (name, okv, info) => { if (!okv) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } return okv; };
  const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
  const errs = () => game.errors.slice(0, 5).map((e) => String(e && (e.message || (e.error && (e.error.stack || e.error.message)) || JSON.stringify(e))).slice(0, 400));
  // a straight-ish road spot in the city to work on
  const road = (x, z) => { const r = game.world.nav.nearestRoad(x, z); return { x: r.x, z: r.z, yaw: r.yaw, edge: r.edge }; };
  const finish = () => { R.errors = errs(); R.errorCount = game.errors.length; window.__harnessResult = R; window.__harnessDone = true; };
  return { game, R, check, shot, errs, road, finish };
}

/** Is a world point inside the camera's horizontal field of view (ignoring occlusion)? */
export function inFrustum(game, x, z) {
  const cam = game.camera, f = new THREE.Vector3();
  cam.getWorldDirection(f);
  const dx = x - cam.position.x, dz = z - cam.position.z;
  const cos = (dx * f.x + dz * f.z) / ((Math.hypot(dx, dz) || 1) * (Math.hypot(f.x, f.z) || 1));
  const half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect);
  return cos > Math.cos(half);
}
