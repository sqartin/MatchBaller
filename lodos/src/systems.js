// Ordered system registry. Order = init order = per-frame update order.
import { createInput } from './core/input.js';
import { createAudio } from './audio/audio.js';
import { createPhysics } from './physics/physics.js';
import { createWorld } from './world/world.js';
import { createSky } from './world/sky.js';
import { createFx } from './fx/particles.js';
import { createMarkers } from './gameplay/markers.js';
import { createVehicles } from './entities/vehicles.js';
import { createCharacters } from './entities/characters.js';
import { createCombat } from './gameplay/combat.js';
import { createPickups } from './gameplay/pickups.js';
import { createPlayer } from './entities/player.js';
import { createAiDrivers } from './ai/aiDrivers.js';
import { createTraffic } from './ai/traffic.js';
import { createPeds } from './ai/peds.js';
import { createNpcs } from './ai/npcs.js';
import { createWanted } from './gameplay/wanted.js';
import { createPolice } from './ai/police.js';
import { createMissions } from './story/missions.js';
import { createActivities } from './gameplay/activities.js';
import { createCameraRig } from './core/camera.js';
import { createUI } from './ui/ui.js';
import { createPostfx } from './fx/postfx.js';
import { createFlow } from './gameplay/flow.js';
import { createDebug } from './debug/debug.js';

export const SYSTEMS = [
  ['input', createInput],
  ['audio', createAudio],
  ['physics', createPhysics],
  ['world', createWorld],
  ['sky', createSky],
  ['fx', createFx],
  ['markers', createMarkers],
  ['vehicles', createVehicles],
  ['characters', createCharacters],
  ['combat', createCombat],
  ['pickups', createPickups],
  ['player', createPlayer],
  ['aiDrivers', createAiDrivers],
  ['traffic', createTraffic],
  ['peds', createPeds],
  ['npcs', createNpcs],
  ['wanted', createWanted],
  ['police', createPolice],
  ['missions', createMissions],
  ['activities', createActivities],
  ['cameraRig', createCameraRig],
  ['ui', createUI],
  ['postfx', createPostfx],
  ['flow', createFlow],
  ['debug', createDebug],
];
