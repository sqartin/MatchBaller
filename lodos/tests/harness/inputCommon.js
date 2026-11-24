// Shared helpers for the input harness entries.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createInput } from '../../src/core/input.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const r3 = (v) => Math.round(v * 1000) / 1000;

/** Boot input + a dummy 3D scene; the loop is NOT started so tests step frames explicitly. */
export async function bootInput() {
  const game = await bootWith({ input: createInput, physics: createPhysics, world: createWorld },
    { start: false, camera: { position: [6, 4.2, -46], lookAt: [0, 2.5, 0] } });
  const boot = document.getElementById('boot-screen');
  if (boot) boot.hidden = true;      // the fade-out would bleed into the first screenshots
  // something car-sized in front of the camera so the controls are judged over a real picture
  const car = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.3, 4.4), new THREE.MeshStandardMaterial({ color: 0x1d6b78, roughness: 0.35, metalness: 0.4 }));
  car.position.set(3.5, 0.75, -36); car.rotation.y = 0.5; car.castShadow = true; game.scene.add(car);
  const sea = new THREE.Mesh(new THREE.BoxGeometry(8, 14, 8), new THREE.MeshStandardMaterial({ color: 0xe9d9b8, roughness: 0.8 }));
  sea.position.set(-9, 7, -20); sea.castShadow = true; game.scene.add(sea);
  const frame = (n = 1) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); if (!ok) console.warn('[FAIL] ' + name + ' ' + JSON.stringify(detail === undefined ? '' : detail)); };
  const finish = (extra) => {
    const failed = checks.filter((c) => !c.ok);
    window.__harnessResult = { passed: checks.length - failed.length, total: checks.length, failed, ...extra };
    window.__harnessDone = true;
  };
  const shot = async (label) => { game.render(1 / 60); await sleep(30); await window.__shot(label); };
  return { game, input: game.input, frame, check, finish, shot };
}
