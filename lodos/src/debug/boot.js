// bootWith(): create a Game from an explicit { name: factory } map. Every system that is not listed
// becomes an absorbing stub (core/stub.js), so cross-system calls never throw.
// Harness entries use this and import ONLY the factories they need (keeps other in-progress modules out of the bundle).
import * as THREE from 'three';
import { Game } from '../core/game.js';
import { makeStub } from '../core/stub.js';
import { SYSTEM_NAMES } from '../systemNames.js';
import { createDebug } from './debug.js';
import { loadWorldBake } from '../world/worldBake.js';

/**
 * @param {Object<string, function>} factories  e.g. { physics: createPhysics, world: createWorld }
 * @param {{start?: boolean, mode?: string, camera?: {position:number[], lookAt:number[]}}} [opts]
 */
export async function bootWith(factories, opts = {}) {
  const canvas = document.getElementById('game-canvas');
  const uiRoot = document.getElementById('ui-root');
  const root = document.getElementById('game-root');
  // build-time world bake (world/worldBake.js): fetched in parallel with the Game set-up, needed by createWorldData()
  const bakeP = loadWorldBake();
  const game = new Game({ canvas, uiRoot, root });
  window.__LODOS = game;
  const all = { debug: createDebug, ...factories };
  const tB = performance.now();
  await bakeP;
  game.profiler.initMs.bake = Math.round(performance.now() - tB);
  for (const name of SYSTEM_NAMES) {
    let sys = null;
    if (all[name]) { try { sys = all[name](game); } catch (err) { game._report(name, 'create', err); } }
    game.addSystem(name, sys || makeStub(name));
  }
  await game.init();
  if (game.sky.isStub) {
    // neutral daylight so scenes are visible without the sky system
    const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x3a3f45, 1.1);
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(40, 70, 25);
    sun.castShadow = !!game.quality.shadows;
    sun.shadow.mapSize.set(1024, 1024);
    const c = sun.shadow.camera; c.left = -60; c.right = 60; c.top = 60; c.bottom = -60; c.near = 1; c.far = 220;
    game.scene.add(hemi, sun);
    game.scene.background = new THREE.Color(0x8fc3e8);
    game.scene.fog = new THREE.Fog(0x8fc3e8, 150, 900);
  }
  if (game.ui.isStub) {
    // no UI system yet: fade the boot screen out ourselves
    const b = document.getElementById('boot-screen');
    if (b) { b.classList.add('done'); setTimeout(() => { b.hidden = true; }, 700); }
  }
  if (opts.camera) {
    game.camera.position.fromArray(opts.camera.position);
    game.camera.lookAt(new THREE.Vector3().fromArray(opts.camera.lookAt));
  }
  if (opts.mode) game.setMode(opts.mode);
  if (opts.start !== false) game.start();
  return game;
}
