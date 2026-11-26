// Ordered system registry. Order = init order = per-frame update order.
import { createInput } from './core/input.js';
import { createAudio } from './audio/audio.js';
import { createPhysics } from './physics/physics.js';
import { createWorld } from './world/world.js';
import { createSky } from './world/sky.js';
import { createFx } from './fx/particles.js';
import { createMarkers } from './gameplay/markers.js';
import { createVehicles } from './entities/vehicles.js';
import { createAircraft } from './entities/aircraft.js';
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
import { createMilitary } from './ai/military.js';
import { createMissions } from './story/missions.js';
import { createActivities } from './gameplay/activities.js';
import { createCasino } from './gameplay/casino.js';
import { createSalon } from './gameplay/salon.js';
import { createDating } from './gameplay/dating.js';
import { createProperty } from './gameplay/property.js';
import { createModShop } from './gameplay/modShop.js';
import { createJobs } from './gameplay/jobs.js';
import { createRaces } from './gameplay/races.js';
import { createStadium } from './gameplay/stadium.js';
import { createFitness } from './gameplay/fitness.js';
import { createGym } from './gameplay/gym.js';
import { createGear } from './gameplay/gear.js';
import { createCameraRig } from './core/camera.js';
import { createCulling } from './core/culling.js';
import { createLod } from './core/lod.js';
import { createUI } from './ui/ui.js';
import { createPostfx } from './fx/postfx.js';
import { createFlow } from './gameplay/flow.js';
import { createDebug } from './debug/debug.js';
import { createDevMenu } from './ui/devmenu.js';

import { SYSTEM_NAMES } from './systemNames.js';

const FACTORIES = [
  ['input', createInput],
  ['audio', createAudio],
  ['physics', createPhysics],
  ['world', createWorld],
  ['sky', createSky],
  ['fx', createFx],
  ['markers', createMarkers],
  ['vehicles', createVehicles],
  ['aircraft', createAircraft],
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
  ['military', createMilitary],
  ['missions', createMissions],
  ['activities', createActivities],
  ['casino', createCasino],
  ['salon', createSalon],
  ['dating', createDating],
  ['modShop', createModShop],
  ['property', createProperty],
  ['jobs', createJobs],
  ['races', createRaces],
  ['stadium', createStadium],
  ['fitness', createFitness],
  ['gym', createGym],
  ['gear', createGear],
  ['cameraRig', createCameraRig],
  ['lod', createLod],
  ['culling', createCulling],
  ['ui', createUI],
  ['postfx', createPostfx],
  ['flow', createFlow],
  ['devmenu', createDevMenu],
  ['debug', createDebug],
];

// Keep the canonical order from systemNames.js
export const SYSTEMS = SYSTEM_NAMES.map((n) => FACTORIES.find((f) => f[0] === n)).filter(Boolean);
