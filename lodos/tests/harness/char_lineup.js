// Model line-up: every preset (front, 3/4, back) + 12 seeded civilians, bind pose. Reports triangles / build time.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { PRESETS, resolveLook, buildCharacterModel, modelStats } from '../../src/entities/characterModel.js';

const game = await bootWith({ physics: createPhysics, world: createWorld }, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const cam = game.camera;
const look = (p, t, fov = 30) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
const tris = {};
const t0 = performance.now();
const models = [];
PRESETS.forEach((p, i) => {
  const m = buildCharacterModel(resolveLook(p, 7 + i));
  m.group.position.set((i - (PRESETS.length - 1) / 2) * 0.95, 0, 0);
  game.scene.add(m.group); models.push(m);
  tris[p] = modelStats().triangles;
});
const civ = [];
for (let i = 0; i < 12; i++) {
  const m = buildCharacterModel(resolveLook('civilian', 100 + i * 13));
  m.group.position.set((i - 5.5) * 0.95, 0, -40);
  game.scene.add(m.group); civ.push(m);
}
const buildMs = performance.now() - t0;
const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await __shot(name); };
const yaw = (list, a) => list.forEach((m) => { m.group.rotation.y = a; });
// camera sits at +Z looking towards −Z, so the models (facing +Z) face the camera
look([-2.6, 1.05, 9.5], [-2.6, 0.92, 0], 22); await shot('presets_front_a');
look([2.6, 1.05, 9.5], [2.6, 0.92, 0], 22); await shot('presets_front_b');
yaw(models, 0.7); look([-2.6, 1.05, 9.5], [-2.6, 0.92, 0], 22); await shot('presets_34_a');
look([2.6, 1.05, 9.5], [2.6, 0.92, 0], 22); await shot('presets_34_b');
yaw(models, Math.PI); look([-2.6, 1.05, 9.5], [-2.6, 0.92, 0], 22); await shot('presets_back_a');
look([2.6, 1.05, 9.5], [2.6, 0.92, 0], 22); await shot('presets_back_b');
yaw(models, 0.35); look([-4.2, 1.5, 2.6], [-4.2, 1.45, 0], 26); await shot('closeup_heads_a');
look([-1.9, 1.5, 2.6], [-1.9, 1.45, 0], 26); await shot('closeup_heads_b');
yaw(civ, 0.3);
look([-2.85, 1.05, -30.5], [-2.85, 0.92, -40], 22); await shot('civilians_a');
look([2.85, 1.05, -30.5], [2.85, 0.92, -40], 22); await shot('civilians_b');
window.__harnessResult = { buildMs: +buildMs.toFixed(1), tris, geometries: modelStats().geometries, draws: game.stats.drawCalls, programs: game.renderer.info.programs.length };
window.__harnessDone = true;
