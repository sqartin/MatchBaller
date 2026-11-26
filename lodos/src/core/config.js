// Global constants. Keep this file dependency-free.
export const VERSION = '2.15.2';
export const GAME_TITLE = 'LODOS İstanbul';
export const SAVE_KEY = 'lodos.save.v1';
export const SETTINGS_KEY = 'lodos.settings.v1';

export const WORLD_SEED = 20261122;

// Simulation
export const FIXED_DT = 1 / 60;
export const MAX_SUBSTEPS = 3;
/** Arcade gravity (m/s²): heavier than real so cars and jumps feel planted. */
export const GRAVITY = 14;

// Physics collision filter groups (cannon-es collisionFilterGroup / collisionFilterMask)
export const GROUPS = Object.freeze({
  STATIC: 1,      // ground, buildings, walls, fixed props
  VEHICLE: 2,     // vehicle chassis
  CHARACTER: 4,   // player / peds / npcs capsules
  PROP: 8,        // knockable dynamic props (lamps, bins, cones, crates)
  DEBRIS: 16,     // small debris: collides with STATIC only
  SENSOR: 32,     // triggers (collisionResponse = false)
  ALL: 0xffff,
});

// Teams for combat / AI
export const TEAMS = Object.freeze({ PLAYER: 'player', CIVILIAN: 'civilian', POLICE: 'police', GANG: 'gang', ALLY: 'ally' });

/**
 * Quality presets. Every renderer / spawner budget must be read from game.quality, never hardcoded.
 * Budgets: "potato" holds 30 fps on a weak 2019-21 phone (Mali-G52 / Adreno 610 class, 3-4 GB), "low" on a mid phone,
 * "medium" on a strong phone / laptop. Phones start on potato / low (detectQualityName) and the runtime governor
 * (fx/postfxGovernor.js) steps the preset down (and carefully back up) by the measured frame rate.
 * Post look (fx/postfx.js, composer tiers only): godRays = screen-space light shafts, ssao = screen-space ambient
 * occlusion (needs a scene depth texture), lensFx = chromatic aberration. Cloud shadows (world/skyAtmo.js) are off on low.
 * Mobile-performance fields (wave 3):
 *   lowEnd        true on potato / low: modules pick their cheap path (use isLowEnd(q), not q.name === 'low')
 *   lambert       true on potato: city / terrain / props use MeshLambertMaterial-based shading (no PBR, no env map)
 *   textureSize   max texture edge for photographic surfaces and prop textures (assets.js picks the mobile variant)
 *   maxPixels     hard cap on the drawing-buffer pixel count (tablets / 3x phones), applied after renderScale
 *   maxSubsteps   fixed 60 Hz physics steps per frame before the backlog is dropped (slow motion, no spiral)
 *   cityLights    max fake street / sign / headlight lights around the camera (fx/cityLights.js), cityLightSlots = lights
 *                 evaluated per pixel (1..8: the strongest of one 8 m grid cell), cityStreaks = wet-road reflection streaks
 *                 (terrain, nearest N lights, 0 = off), cityLightRange = gather radius (m)
 *   audio         { tier: 'low'|'high' } audio cost tier (audio/audio.js): low = delay-based reverb instead of the
 *                 convolver, fewer one-shot / AI-engine voices, 32 kHz music renders. settings.audioQuality overrides.
 */
export const QUALITY = Object.freeze({
  potato: {
    name: 'potato', lowEnd: true, lambert: true, pixelRatioMax: 1.0, renderScale: 0.7, maxPixels: 420000, antialias: false,
    shadows: false, shadowMapSize: 0, shadowDistance: 0,
    postfx: false, bloom: false, fxaa: false,
    drawDistance: 240, detailDistance: 60,
    trafficMax: 4, parkedMax: 3, pedsMax: 4, particlesMax: 180, skidMax: 60, decalsMax: 12,
    dynamicLights: 0, envMapSize: 32, envMapUpdate: false,
    cloudLayers: 1, oceanDetail: 0, rainDrops: 220, vegetation: 0.3, propDensity: 0.3, windowLights: true,
    godRays: false, ssao: false, lensFx: false,
    cityLights: 16, cityLightSlots: 2, cityStreaks: 0, cityLightRange: 90,
    textureSize: 256, maxSubsteps: 2,
    audio: { tier: 'low' },
  },
  low: {
    name: 'low', lowEnd: true, lambert: false, pixelRatioMax: 1.0, renderScale: 0.75, maxPixels: 900000, antialias: false,
    shadows: false, shadowMapSize: 0, shadowDistance: 0,
    postfx: false, bloom: false, fxaa: false,
    drawDistance: 300, detailDistance: 80,
    trafficMax: 6, parkedMax: 5, pedsMax: 6, particlesMax: 300, skidMax: 100, decalsMax: 20,
    dynamicLights: 1, envMapSize: 64, envMapUpdate: false,
    cloudLayers: 1, oceanDetail: 0, rainDrops: 350, vegetation: 0.5, propDensity: 0.5, windowLights: true,
    godRays: false, ssao: false, lensFx: false,
    cityLights: 24, cityLightSlots: 4, cityStreaks: 6, cityLightRange: 100,
    textureSize: 512, maxSubsteps: 2,
    audio: { tier: 'low' },
  },
  medium: {
    name: 'medium', lowEnd: false, lambert: false, pixelRatioMax: 1.5, renderScale: 0.9, maxPixels: 2100000, antialias: false,
    shadows: true, shadowMapSize: 1024, shadowDistance: 70,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 480, detailDistance: 130,
    trafficMax: 10, parkedMax: 10, pedsMax: 10, particlesMax: 700, skidMax: 240, decalsMax: 48,
    dynamicLights: 3, envMapSize: 128, envMapUpdate: true,
    cloudLayers: 1, oceanDetail: 1, rainDrops: 900, vegetation: 0.8, propDensity: 0.8, windowLights: true,
    godRays: true, ssao: false, lensFx: false,
    cityLights: 32, cityLightSlots: 4, cityStreaks: 10, cityLightRange: 120,
    textureSize: 1024, maxSubsteps: 3,
    audio: { tier: 'high' },
  },
  high: {
    name: 'high', lowEnd: false, lambert: false, pixelRatioMax: 2.0, renderScale: 1.0, maxPixels: 6000000, antialias: true,
    shadows: true, shadowMapSize: 2048, shadowDistance: 110,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 700, detailDistance: 180,
    trafficMax: 14, parkedMax: 16, pedsMax: 16, particlesMax: 1400, skidMax: 400, decalsMax: 96,
    dynamicLights: 5, envMapSize: 256, envMapUpdate: true,
    cloudLayers: 2, oceanDetail: 2, rainDrops: 1800, vegetation: 1, propDensity: 1, windowLights: true,
    godRays: true, ssao: true, lensFx: true,
    cityLights: 64, cityLightSlots: 8, cityStreaks: 16, cityLightRange: 150,
    textureSize: 1024, maxSubsteps: 3,
    audio: { tier: 'high' },
  },
  ultra: {
    name: 'ultra', lowEnd: false, lambert: false, pixelRatioMax: 2.0, renderScale: 1.0, maxPixels: 10000000, antialias: true,
    shadows: true, shadowMapSize: 4096, shadowDistance: 150,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 1000, detailDistance: 240,
    trafficMax: 18, parkedMax: 22, pedsMax: 22, particlesMax: 2400, skidMax: 600, decalsMax: 160,
    dynamicLights: 8, envMapSize: 256, envMapUpdate: true,
    cloudLayers: 2, oceanDetail: 2, rainDrops: 3000, vegetation: 1, propDensity: 1, windowLights: true,
    godRays: true, ssao: true, lensFx: true,
    cityLights: 64, cityLightSlots: 8, cityStreaks: 16, cityLightRange: 150,
    textureSize: 1024, maxSubsteps: 3,
    audio: { tier: 'high' },
  },
});
export const QUALITY_ORDER = ['potato', 'low', 'medium', 'high', 'ultra'];
/** Turkish labels for the presets (settings menu / governor toast). */
export const QUALITY_LABELS = Object.freeze({ auto: 'Otomatik', potato: 'Çok düşük', low: 'Düşük', medium: 'Orta', high: 'Yüksek', ultra: 'Ultra' });

/** True on the cheap presets (potato, low). Use this instead of comparing q.name with 'low'. */
export function isLowEnd(q) { return !!q && (q.lowEnd === true || q.name === 'low' || q.name === 'potato'); }

export const DEFAULT_SETTINGS = Object.freeze({
  quality: 'auto',          // 'auto' | 'potato' | 'low' | 'medium' | 'high' | 'ultra'
  autoQuality: '',          // preset the runtime governor settled on while quality is 'auto' ('' = device default)
  adaptiveResolution: true, // lower internal resolution automatically when fps drops
  masterVolume: 0.9,
  musicVolume: 0.7,
  sfxVolume: 0.9,
  lookSensitivity: 1.0,
  invertY: false,
  invertX: true,            // horizontal look direction (true = drag right turns the view the other way; player preference)
  vibration: true,
  steerMode: 'joystick',    // touch steering: 'joystick' | 'buttons'
  touchStick: 'floating',   // touch move stick: 'floating' | 'fixed' (input engineer)
  touchLook: 'drag',        // touch camera look mode
  lookSmoothing: true,
  lookSensAim: 0.75,        // look sensitivity multiplier while aiming
  lookSensVehicle: 1.0,     // look sensitivity multiplier in vehicles
  autoAim: true,
  showFps: false,
  subtitles: true,
  cameraShake: true,
  audioQuality: 'auto',     // 'auto' | 'low' | 'high' (audio tier: low = lighter reverb / fewer voices)
  occlusion: true,          // CPU occlusion culling (core/culling.js): skip what buildings hide
  viewDistance: 'auto',     // 'auto' = preset draw distance, else metres (string): full fog there, nothing rendered beyond
});

/**
 * Pick a preset for this device. Conservative on phones: potato on weak hardware, low otherwise (the governor may
 * raise it one step later if the phone proves fast). `gpu` = unmasked renderer string when known (game.js passes it).
 */
export function detectQualityName(gpu = '') {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (nav.maxTouchPoints > 1 && /Mac/i.test(ua));
  const mem = nav.deviceMemory || 4;
  const cores = nav.hardwareConcurrency || 4;
  const g = String(gpu || '');
  // GPUs at or below Mali-G52 / Adreno 610 class: old Mali-T / G31-G57 / Gxx MP1-2, Adreno 3xx-5xx and 6[0-1]x, PowerVR, old Intel HD
  const weakGpu = /Mali-(T|4|G3|G5[0-7])|Adreno \(TM\) ([345]\d\d|6[01]\d)|PowerVR|Intel\(R\) HD Graphics [2-5]/i.test(g);
  if (mobile) return (weakGpu || mem <= 4 || cores <= 4) ? 'potato' : 'low';
  if (weakGpu) return 'low';
  return (cores >= 8 && mem >= 8) ? 'high' : 'medium';
}
