// Shared showroom setup for the vehicle-model harness entries: stub world, studio environment, helpers.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';
import { buildVehicleModel, PAINT_BY_BODY, prewarmVehicleModels, vehicleModelStats } from '../../src/entities/vehicleModels.js';

export { THREE, VEHICLE_DEFS, buildVehicleModel, PAINT_BY_BODY, vehicleModelStats };
export const IDS = Object.keys(VEHICLE_DEFS);
export const LIVERY = { taxi: 0xf2b705, police: 0xf4f5f7 };

/** Simple gradient sky → PMREM environment so paint and glass have something to reflect. */
function studioEnvironment(game, night) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256);
  if (night) { gr.addColorStop(0, '#0a1024'); gr.addColorStop(0.48, '#27304c'); gr.addColorStop(0.5, '#60424a'); gr.addColorStop(0.56, '#15161a'); gr.addColorStop(1, '#0c0c0e'); }
  else { gr.addColorStop(0, '#2f6fc0'); gr.addColorStop(0.4, '#9cc7ee'); gr.addColorStop(0.495, '#f4efe2'); gr.addColorStop(0.52, '#6f6a62'); gr.addColorStop(1, '#3a3d42'); }
  g.fillStyle = gr; g.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c); tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(game.renderer);
  game.scene.environment = pm.fromEquirectangular(tex).texture;
  game.scene.background = tex;
  pm.dispose();
}

export async function showroom({ night = false } = {}) {
  const buildT0 = performance.now();
  const buildMs = prewarmVehicleModels();
  const game = await bootWith({ physics: createPhysics, world: createWorld }, { start: false });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  studioEnvironment(game, night);
  if (night) game.scene.traverse((o) => { if (o.isLight) o.intensity *= o.isDirectionalLight ? 0.05 : 0.12; });
  game.scene.fog = null;
  const cam = game.camera;
  const look = (p, t, fov = 30) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
  const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await __shot(name); };
  const info = () => { game.renderer.info.autoReset = true; game.render(1 / 60); return { calls: game.renderer.info.render.calls, tris: game.renderer.info.render.triangles }; };
  const spawn = (id, x, z, yaw = 0, color) => {
    const def = VEHICLE_DEFS[id];
    const m = buildVehicleModel(def, { color: color ?? LIVERY[def.livery] ?? (PAINT_BY_BODY[def.body] || [0x8a8f96])[0], plate: '35 LDS ' + (100 + IDS.indexOf(id) * 37) });
    m.group.position.set(x, 0, z); m.group.rotation.y = yaw;
    game.scene.add(m.group);
    return m;
  };
  return { game, look, shot, info, spawn, buildMs, totalMs: performance.now() - buildT0 };
}
