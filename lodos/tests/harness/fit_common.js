// Shared boot for the fitness / gym harness entries (gameplay/fitness.js, gym.js): the real city and every gameplay
// system the gyms touch, imported explicitly (other teams' in-progress modules stay out of the bundle).
import { bootWith } from '../../src/debug/boot.js';
import { createInput } from '../../src/core/input.js';
import { createAudio } from '../../src/audio/audio.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createSky } from '../../src/world/sky.js';
import { createFx } from '../../src/fx/particles.js';
import { createMarkers } from '../../src/gameplay/markers.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createAircraft } from '../../src/entities/aircraft.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPickups } from '../../src/gameplay/pickups.js';
import { createPlayer } from '../../src/entities/player.js';
import { createNpcs } from '../../src/ai/npcs.js';
import { createWanted } from '../../src/gameplay/wanted.js';
import { createMissions } from '../../src/story/missions.js';
import { createActivities } from '../../src/gameplay/activities.js';
import { createFitness } from '../../src/gameplay/fitness.js';
import { createGym } from '../../src/gameplay/gym.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createLod } from '../../src/core/lod.js';
import { createCulling } from '../../src/core/culling.js';
import { createUI } from '../../src/ui/ui.js';
import { createPostfx } from '../../src/fx/postfx.js';
import { createFlow } from '../../src/gameplay/flow.js';
import { createDevMenu } from '../../src/ui/devmenu.js';

export async function bootFit({ keepSave = false } = {}) {
  if (!keepSave) { try { localStorage.clear(); } catch (e) { /* none */ } }
  const factories = {
    input: createInput, audio: createAudio, physics: createPhysics, world: createWorld, sky: createSky, fx: createFx, markers: createMarkers,
    vehicles: createVehicles, aircraft: createAircraft, characters: createCharacters, combat: createCombat, pickups: createPickups,
    player: createPlayer, npcs: createNpcs, wanted: createWanted, missions: createMissions, activities: createActivities,
    fitness: createFitness, gym: createGym, cameraRig: createCameraRig, lod: createLod, culling: createCulling, ui: createUI,
    postfx: createPostfx, flow: createFlow, devmenu: createDevMenu,
  };
  const game = await bootWith(factories, { start: false });
  const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
  const mc = new MessageChannel();
  const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
  async function run(sec, until) {
    for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; }
    return until ? !!until() : true;
  }
  const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await __shot(label); };
  const R = { fails: [], n: {}, errors: game.errors };
  const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } else console.log('[ok] ' + name); return ok; };
  async function startPlay() {
    game.flow.startup({}); await run(1); game.flow.newGame(); await run(5.5);
    try { game.missions.abort(); } catch (e) { /* none */ }
    await run(0.5);
    if (game.ui.menus.isOpen) game.ui.menus.hide();
    try { game.ui.dialogue && game.ui.dialogue.clear && game.ui.dialogue.clear(); } catch (e) { /* none */ }
  }
  return { game, run, shot, R, check, yieldNow, startPlay };
}
