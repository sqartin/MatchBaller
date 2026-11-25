// Global constants. Keep this file dependency-free.
export const VERSION = '1.0.0';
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
 * Budgets are tuned so "medium" holds 30+ fps on a mid-range 2021 phone.
 * Post look (fx/postfx.js, composer tiers only): godRays = screen-space light shafts, ssao = screen-space ambient
 * occlusion (needs a scene depth texture), lensFx = chromatic aberration. Cloud shadows (world/skyAtmo.js) are off on low.
 */
export const QUALITY = Object.freeze({
  low: {
    name: 'low', pixelRatioMax: 1.0, renderScale: 0.8, antialias: false,
    shadows: false, shadowMapSize: 0, shadowDistance: 0,
    postfx: false, bloom: false, fxaa: false,
    drawDistance: 320, detailDistance: 90,
    trafficMax: 6, parkedMax: 6, pedsMax: 6, particlesMax: 350, skidMax: 120, decalsMax: 24,
    dynamicLights: 1, envMapSize: 64, envMapUpdate: false,
    cloudLayers: 1, oceanDetail: 0, rainDrops: 400, vegetation: 0.5, propDensity: 0.5, windowLights: true,
    godRays: false, ssao: false, lensFx: false,
  },
  medium: {
    name: 'medium', pixelRatioMax: 1.5, renderScale: 0.9, antialias: false,
    shadows: true, shadowMapSize: 1024, shadowDistance: 70,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 480, detailDistance: 130,
    trafficMax: 10, parkedMax: 10, pedsMax: 10, particlesMax: 700, skidMax: 240, decalsMax: 48,
    dynamicLights: 3, envMapSize: 128, envMapUpdate: true,
    cloudLayers: 1, oceanDetail: 1, rainDrops: 900, vegetation: 0.8, propDensity: 0.8, windowLights: true,
    godRays: true, ssao: false, lensFx: false,
  },
  high: {
    name: 'high', pixelRatioMax: 2.0, renderScale: 1.0, antialias: true,
    shadows: true, shadowMapSize: 2048, shadowDistance: 110,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 700, detailDistance: 180,
    trafficMax: 14, parkedMax: 16, pedsMax: 16, particlesMax: 1400, skidMax: 400, decalsMax: 96,
    dynamicLights: 5, envMapSize: 256, envMapUpdate: true,
    cloudLayers: 2, oceanDetail: 2, rainDrops: 1800, vegetation: 1, propDensity: 1, windowLights: true,
    godRays: true, ssao: true, lensFx: true,
  },
  ultra: {
    name: 'ultra', pixelRatioMax: 2.0, renderScale: 1.0, antialias: true,
    shadows: true, shadowMapSize: 4096, shadowDistance: 150,
    postfx: true, bloom: true, fxaa: true,
    drawDistance: 1000, detailDistance: 240,
    trafficMax: 18, parkedMax: 22, pedsMax: 22, particlesMax: 2400, skidMax: 600, decalsMax: 160,
    dynamicLights: 8, envMapSize: 256, envMapUpdate: true,
    cloudLayers: 2, oceanDetail: 2, rainDrops: 3000, vegetation: 1, propDensity: 1, windowLights: true,
    godRays: true, ssao: true, lensFx: true,
  },
});
export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

export const DEFAULT_SETTINGS = Object.freeze({
  quality: 'auto',          // 'auto' | 'low' | 'medium' | 'high' | 'ultra'
  adaptiveResolution: true, // lower internal resolution automatically when fps drops
  masterVolume: 0.9,
  musicVolume: 0.7,
  sfxVolume: 0.9,
  lookSensitivity: 1.0,
  invertY: false,
  vibration: true,
  steerMode: 'joystick',    // touch steering: 'joystick' | 'buttons'
  autoAim: true,
  showFps: false,
  subtitles: true,
  cameraShake: true,
  occlusion: true,          // CPU occlusion culling (core/culling.js): skip what buildings hide
});

/** Pick a preset for this device. Conservative on phones. */
export function detectQualityName() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (nav.maxTouchPoints > 1 && /Mac/i.test(ua));
  const mem = nav.deviceMemory || 4;
  const cores = nav.hardwareConcurrency || 4;
  if (mobile) return (mem <= 3 || cores <= 4) ? 'low' : 'medium';
  return (cores >= 8 && mem >= 8) ? 'high' : 'medium';
}
