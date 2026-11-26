// Shared boot for the leisure harness entries (gameplay/casino.js, salon.js, dating.js): the real gameplay systems on
// the data-only test world (flat ground, real layout / POIs / nav / buildings for the venue sites).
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
import { createCasino } from '../../src/gameplay/casino.js';
import { createSalon } from '../../src/gameplay/salon.js';
import { createDating } from '../../src/gameplay/dating.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createUI } from '../../src/ui/ui.js';
import { createFlow } from '../../src/gameplay/flow.js';

function createTestWorld(game) {
  const data = createWorldData();
  const spawn = { x: 0, z: 0, yaw: 0 };
  return {
    name: 'world', data, layout: data.layout, nav: data.nav, size: data.size, pois: data.layout.pois, seaLevel: -0.5,
    init() {
      game.physics.addGroundPlane(0);
      const g = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: 0x6d6f6a, roughness: 0.95 }));
      g.rotation.x = -Math.PI / 2; g.receiveShadow = true;
      const grid = new THREE.GridHelper(6000, 600, 0x8a8c86, 0x7b7d77); grid.position.y = 0.01;
      game.scene.add(g, grid);
    },
    heightAt: () => 0, isWater: () => false, waterDepthAt: () => 0, surfaceAt: () => 'asphalt', isRoad: data.isRoad, districtAt: data.districtAt,
    poi: (name) => data.layout.poi(name) || null, getMinimapData: data.getMinimapData,
    ambientAt: (p) => ({ sea: p && p.x < -100 ? 0.8 : 0, city: 0.5, park: 0 }),
    findSpawn(near) { const r = data.nav.nearestRoad(near.x, near.z, 2000); if (!r) return null; spawn.x = r.x; spawn.z = r.z; spawn.yaw = r.yaw; return spawn; },
  };
}

export async function bootLeisure({ camera } = {}) {
  try { localStorage.clear(); } catch (e) { /* none */ }
  const factories = {
    input: createInput, audio: createAudio, physics: createPhysics, world: createTestWorld, fx: createFx, markers: createMarkers,
    vehicles: createVehicles, characters: createCharacters, combat: createCombat, pickups: createPickups, player: createPlayer,
    aiDrivers: createAiDrivers, npcs: createNpcs, wanted: createWanted, missions: createMissions, activities: createActivities,
    casino: createCasino, salon: createSalon, dating: createDating, cameraRig: createCameraRig, ui: createUI, flow: createFlow,
  };
  const game = await bootWith(factories, { start: false, camera });
  const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
  const mc = new MessageChannel();
  const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
  async function run(sec, until) {
    for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; }
    return until ? !!until() : true;
  }
  const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 50)); } await __shot(label); };
  const R = { fails: [], n: {} };
  const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } else console.log('[ok] ' + name); };
  /** Put the player into a fresh vehicle of `type` on the road nearest to (x, z). */
  function drive(type, x, z) {
    const r = game.world.nav.nearestRoad(x, z, 500);
    const v = game.vehicles.spawn(type, { position: [r.x, 0.6, r.z], yaw: r.yaw, mode: 'physics' });
    if (game.player.inVehicle) game.player.exitVehicle({ instant: true, silent: true });
    game.player.teleport(r.x + 3, 0, r.z, r.yaw);
    game.player.enterVehicle(v, { instant: true });
    return v;
  }
  return { game, run, shot, R, check, yieldNow, drive };
}
