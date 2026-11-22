// Boots a Game with all systems, or a subset (harness / tests). Systems that are not selected
// are replaced by absorbing stubs (core/stub.js) so cross-system calls never throw.
import * as THREE from 'three';
import { Game } from '../core/game.js';
import { makeStub } from '../core/stub.js';
import { SYSTEMS } from '../systems.js';

/**
 * @param {{only?: string[], without?: string[], start?: boolean, mode?: string,
 *          camera?: {position:number[], lookAt:number[]}}} opts
 */
export async function boot(opts = {}) {
  const canvas = document.getElementById('game-canvas');
  const uiRoot = document.getElementById('ui-root');
  const root = document.getElementById('game-root');
  const game = new Game({ canvas, uiRoot, root });
  window.__LODOS = game;
  for (const [name, factory] of SYSTEMS) {
    const on = opts.only ? opts.only.includes(name) : !(opts.without && opts.without.includes(name));
    let sys = null;
    if (on) { try { sys = factory(game); } catch (err) { game._report(name, 'create', err); } }
    game.addSystem(name, sys || makeStub(name));
  }
  await game.init();
  if (game.sky.isStub) {
    // neutral daylight so harness scenes are visible without the sky system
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
  if (opts.camera) {
    game.camera.position.fromArray(opts.camera.position);
    game.camera.lookAt(new THREE.Vector3().fromArray(opts.camera.lookAt));
  }
  if (opts.mode) game.setMode(opts.mode);
  if (opts.start !== false) game.start();
  return game;
}
