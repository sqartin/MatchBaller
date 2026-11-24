// Shared boot for the mission / activity harness entries: real systems + a tiny data-only world (createWorldData:
// layout, POIs, nav) on a flat ground plane — no city meshes. wanted is a minimal fake while gameplay/wanted.js is a stub.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createInput } from '../../src/core/input.js';
import { createAudio } from '../../src/audio/audio.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createFx } from '../../src/fx/particles.js';
import { createMarkers } from '../../src/gameplay/markers.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPickups } from '../../src/gameplay/pickups.js';
import { createPlayer } from '../../src/entities/player.js';
import { createAiDrivers } from '../../src/ai/aiDrivers.js';
import { createNpcs } from '../../src/ai/npcs.js';
import { createWanted } from '../../src/gameplay/wanted.js';
import { createMissions } from '../../src/story/missions.js';
import { createActivities } from '../../src/gameplay/activities.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createUI } from '../../src/ui/ui.js';
import { createFlow } from '../../src/gameplay/flow.js';
import { createSky } from '../../src/world/sky.js';

function createTestWorld(game) {
  const data = createWorldData();
  const spawn = { x: 0, z: 0, yaw: 0 };
  return {
    name: 'world', data, layout: data.layout, nav: data.nav, size: data.size, pois: data.layout.pois, seaLevel: -0.5,
    init() {
      game.physics.addGroundPlane(0);
      const g = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x6d6f6a, roughness: 0.95 }));
      g.rotation.x = -Math.PI / 2; g.receiveShadow = true;
      const grid = new THREE.GridHelper(4000, 400, 0x8a8c86, 0x7b7d77); grid.position.y = 0.01;
      game.scene.add(g, grid);
    },
    heightAt: () => 0, isWater: () => false, waterDepthAt: () => 0, surfaceAt: () => 'asphalt', isRoad: data.isRoad, districtAt: data.districtAt,
    poi: (name) => data.layout.poi(name) || null, getMinimapData: data.getMinimapData,
    ambientAt: () => ({ sea: 0, city: 0.5, park: 0 }),
    findSpawn(near) { const r = data.nav.nearestRoad(near.x, near.z, 2000); if (!r) return null; spawn.x = r.x; spawn.z = r.z; spawn.yaw = r.yaw; return spawn; },
  };
}

function createFakeWanted(game) {
  const w = {
    name: 'wanted', fake: true, level: 0, maxLevel: 5, suppressed: false, state: 'none', locked: false,
    setLevel(n) { if (w.locked) return; const prev = w.level; w.level = Math.max(0, Math.min(n, w.maxLevel)); w.state = w.level > 0 ? 'pursuit' : 'none'; if (prev !== w.level) game.events.emit('wanted:changed', { level: w.level, prev }); },
    add() {}, clear() { w.setLevel(0); }, lock(b) { w.locked = !!b; },
  };
  return w;
}

export async function bootStory({ sky = false, camera, ai = true } = {}) {
  try { localStorage.clear(); } catch (e) { /* none */ }
  const factories = {
    input: createInput, audio: createAudio, physics: createPhysics, world: createTestWorld, fx: createFx, markers: createMarkers,
    vehicles: createVehicles, characters: createCharacters, combat: createCombat, pickups: createPickups, player: createPlayer,
    wanted: createFakeWanted, missions: createMissions, activities: createActivities, cameraRig: createCameraRig, ui: createUI, flow: createFlow,
  };
  if (sky) factories.sky = createSky;
  if (ai) { factories.aiDrivers = createAiDrivers; factories.npcs = createNpcs; factories.wanted = createWanted; }
  const game = await bootWith(factories, { start: false, camera });
  const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
  const mc = new MessageChannel();
  const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
  /** Advance in 0.1 s slices, letting mission scripts (promise chains) run between slices. */
  async function run(sec, until) {
    for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; }
    return until ? !!until() : true;
  }
  const shot = async (label) => { for (let i = 0; i < 5; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await __shot(label); };
  const R = { fails: [], realDeps: ['aiDrivers', 'npcs', 'wanted'].filter((k) => game[k].isStub !== true && !game[k].fake), n: {} };
  const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } };
  return { game, run, shot, R, check, yieldNow };
}
