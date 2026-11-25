// Shared scene for the building harness entries: physics + sky + a flat test ground painted with the road map +
// the real buildings module on createWorldData() (no world.js / terrain.js).
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createSky } from '../../src/world/sky.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createBuildings } from '../../src/world/buildings.js';

export const options = { noAssets: false, create: null };   // create: alternative createBuildings (before/after comparisons)
function createTestWorld(game) {
  const data = createWorldData(), layout = data.layout;
  const world = {
    name: 'world', data, layout, nav: data.nav, size: data.size, pois: layout.pois, seaLevel: -0.5,
    heightAt: data.heightAt, isWater: data.isWater, waterDepthAt: data.waterDepthAt, surfaceAt: data.surfaceAt, isRoad: data.isRoad, districtAt: data.districtAt,
    poi: (n) => layout.poi(n) || null,
    async init() {
      const b = layout.bounds, S = 2048, cv = document.createElement('canvas'); cv.width = cv.height = S;
      const ctx = cv.getContext('2d'), mm = layout.getMinimapData();
      const X = (x) => ((x - b.minX) / (b.maxX - b.minX)) * S, Z = (z) => ((z - b.minZ) / (b.maxZ - b.minZ)) * S;
      ctx.fillStyle = '#9a958a'; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = '#1f4f6a';
      for (const poly of mm.water || []) { ctx.beginPath(); poly.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z)))); ctx.closePath(); ctx.fill(); }
      ctx.lineCap = 'round';
      for (const pass of [0, 1]) for (const e of layout.edges) {
        ctx.strokeStyle = pass ? '#3b3d40' : '#b9b4a8'; ctx.lineWidth = Math.max(1, ((e.width + (pass ? 0 : 2 * e.sidewalk)) / (b.maxX - b.minX)) * S);
        ctx.beginPath(); ctx.moveTo(X(e.ax), Z(e.az)); ctx.lineTo(X(e.bx), Z(e.bz)); ctx.stroke();
      }
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
      const g = new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ); g.rotateX(-Math.PI / 2);
      const ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
      ground.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2); ground.receiveShadow = true;
      game.scene.add(ground);
      game.physics.addGroundPlane(0);
      world.bodiesBefore = game.physics.world.bodies.length;
      if (options.noAssets) game.assets.hasTexture = () => false;
      world.buildings = (options.create || createBuildings)(game, data);
      await world.buildings.init();
    },
    update(dt) { world.buildings.update(dt); },
  };
  return world;
}

export async function setupBuildings() {
  const game = await bootWith({ physics: createPhysics, world: createTestWorld, sky: createSky }, { start: false, camera: { position: [0, 200, 300], lookAt: [0, 0, 0] } });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const sky = game.sky, layout = game.world.layout, look = new THREE.Vector3();
  sky.setTimePaused(true);
  const api = {
    game, sky, layout, buildings: game.world.buildings,
    cam(px, py, pz, lx, ly, lz) { game.camera.position.set(px, py, pz); game.camera.lookAt(look.set(lx, ly, lz)); game.camera.updateMatrixWorld(true); sky.setShadowFocus(look.set(px + (lx - px) * 0.3, 0, pz + (lz - pz) * 0.3)); },
    /** Camera on the busiest street of a district (most buildings within 45 m), eye height, looking along it. */
    street(district, opts = {}) {
      let best = null, bs = -1;
      for (const e of layout.edges) {
        if (e.district !== district || e.length < 70 || e.kind === 'expressway' || e.kind === 'bridge') continue;
        const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2; let n = 0;
        for (const b of layout.buildings) if (Math.abs(b.x - mx) < 60 && Math.abs(b.z - mz) < 60) n += opts.style && b.style === opts.style ? 3 : 1;
        if (n > bs) { bs = n; best = e; }
      }
      const e = best, t = opts.t ?? 0.15, side = opts.side ?? 0.25, h = opts.h ?? 1.8;
      const px = e.ax + e.dirX * e.length * t - e.dirZ * e.width * side, pz = e.az + e.dirZ * e.length * t + e.dirX * e.width * side;
      api.cam(px, h, pz, px + e.dirX * 40 + (opts.turn || 0) * -e.dirZ * 40, opts.ly ?? 7, pz + e.dirZ * 40 + (opts.turn || 0) * e.dirX * 40);
      return e;
    },
    /** Camera in front of a building (dist metres from its front face, off to the side by `side`). */
    front(b, dist = 30, h = 1.8, side = 0, ly) {
      const nx = Math.sin(b.yaw), nz = Math.cos(b.yaw), tx = Math.cos(b.yaw), tz = -Math.sin(b.yaw);
      api.cam(b.x + nx * (b.d / 2 + dist) + tx * side, h, b.z + nz * (b.d / 2 + dist) + tz * side, b.x, ly ?? b.height * 0.5, b.z);
    },
    async shot(label, hour) {
      if (hour !== undefined) sky.setTime(hour);
      for (let i = 0; i < 6; i++) game.advance(1 / 60);
      if (game.quality.envMapUpdate && sky.refreshEnvironment) sky.refreshEnvironment();
      game.advance(1 / 60); game.render(1 / 60);
      const info = game.renderer.info.render;
      await window.__shot(label);
      return { label, calls: info.calls, tris: info.triangles };
    },
  };
  return api;
}
