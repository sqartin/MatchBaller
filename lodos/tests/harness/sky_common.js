// Shared scene for the sky harness entries: the real city's Kordon beach (waterline x ≈ -600 at z ≈ 60, sea to the west),
// a clearcoat car-paint sphere, chrome + matte spheres, a tall box and a 1.5 m car-sized box on wheels for shadows.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createSky } from '../../src/world/sky.js';

export const VIEWS = {
  // from the quay, looking west over the sea
  west: { position: [-562, 3.1, 64], lookAt: [-700, 5.5, 51] },
  // looking back east / inland across the test objects
  east: { position: [-602, 3.4, 66], lookAt: [-560, 3, 53] },
  // high three-quarter view for shadow inspection
  shadow: { position: [-566, 9, 44], lookAt: [-584, 0.8, 58] },
  // straight up-ish for clouds / stars
  up: { position: [-562, 3, 64], lookAt: [-610, 60, 17] },
  // low over the water
  sea: { position: [-612, 1.8, 57], lookAt: [-700, 1.2, 69] },
};

export async function setupSkyScene(extra = {}) {
  const game = await bootWith({ physics: createPhysics, world: extra.world || createWorld, sky: createSky }, { start: false, camera: VIEWS.west });
  // the shell's #boot-screen has display:flex, which beats the [hidden] attribute boot.js sets
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const scene = game.scene;
  const OX = -300, OZ = 57;
  const gy = (x, z) => { const v = game.world.heightAt?.(x, z); return Number.isFinite(v) ? Math.max(v, 0) : 0; };
  const add = (mesh, x, y, z) => { x += OX; z += OZ; mesh.position.set(x, y + gy(x, z), z); mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); return mesh; };
  const sph = new THREE.SphereGeometry(1.1, 48, 32);
  add(new THREE.Mesh(sph, new THREE.MeshPhysicalMaterial({ color: 0xb5121b, roughness: 0.42, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.04 })), -278, 1.1, 1.5);
  add(new THREE.Mesh(sph, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.04, metalness: 1 })), -278, 1.1, 5);
  add(new THREE.Mesh(sph, new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.9 })), -278, 1.1, 8.5);
  add(new THREE.Mesh(new THREE.BoxGeometry(5, 26, 5), new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.85 })), -290, 13, -9);
  // car-sized body, 0.28 m ground clearance
  const car = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x1565a8, roughness: 0.35, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.75, 4.3), paint); body.position.y = 0.66;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.52, 2.2), paint); cabin.position.set(0, 1.29, -0.2);
  car.add(body, cabin);
  const tyre = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.85 });
  const wg = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 20); wg.rotateZ(Math.PI / 2);
  for (const [x, z] of [[-0.85, 1.4], [0.85, 1.4], [-0.85, -1.4], [0.85, -1.4]]) { const w = new THREE.Mesh(wg, tyre); w.position.set(x, 0.33, z); car.add(w); }
  car.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  car.position.set(-284 + OX, gy(-284 + OX, 3 + OZ), 3 + OZ); car.rotation.y = 0.5; scene.add(car);
  // a few people-sized posts
  const post = new THREE.CylinderGeometry(0.22, 0.22, 1.8, 12);
  for (let i = 0; i < 4; i++) add(new THREE.Mesh(post, new THREE.MeshStandardMaterial({ color: 0x8c5a3c, roughness: 0.8 })), -272 - i * 3, 0.9, -3 - i * 0.6);

  const cam = game.camera;
  const look = new THREE.Vector3();
  const api = {
    game, sky: game.sky,
    view(name) {
      const v = VIEWS[name];
      cam.position.fromArray(v.position); cam.lookAt(look.fromArray(v.lookAt)); cam.updateMatrixWorld(true);
      game.sky.setShadowFocus(look.set(-582, 0, 59));
    },
    /** Step one frame, refresh the probe (as if we had been here for a while), render, save. */
    async shot(label, { refresh = true } = {}) {
      await game.sky.skyReady?.(8000);
      game.advance(1 / 60);
      if (refresh && game.quality.envMapUpdate) game.sky.refreshEnvironment();
      game.advance(1 / 60);
      game.render(1 / 60);
      await window.__shot(label);
    },
  };
  api.view('west');
  return api;
}

export function hhmm(h) { const H = Math.floor(h), M = Math.round((h - H) * 60); return `${String(H).padStart(2, '0')}${String(M).padStart(2, '0')}`; }
