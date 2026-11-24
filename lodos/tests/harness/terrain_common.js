// Shared boot for the terrain harness entries: physics + sky + terrain on createWorldData() (no world.js).
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createSky } from '../../src/world/sky.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createTerrain } from '../../src/world/terrain.js';

export async function bootTerrain(extra = {}, opts = {}) {
  const data = createWorldData();
  let terrain = null;
  const world = (game) => {
    terrain = createTerrain(game, data);
    return {
      name: 'world', data, layout: data.layout, nav: data.nav, size: data.size, pois: data.pois, terrain,
      heightAt: data.heightAt, isWater: data.isWater, waterDepthAt: data.waterDepthAt, surfaceAt: data.surfaceAt, isRoad: data.isRoad,
      districtAt: data.districtAt, poi: data.poi, getMinimapData: data.getMinimapData,
      ambientAt: () => ({ sea: 0, city: 0.5, park: 0 }), findSpawn: () => null,
      async init() { if (game.assets && game.assets.ready) await game.assets.ready; if (opts.noAssets) game.assets.available = false; await terrain.init(); },
      update(dt) { terrain.update(dt); },
    };
  };
  const game = await bootWith({ physics: createPhysics, world, ...(opts.noSky ? {} : { sky: createSky }), ...extra }, { start: false, camera: { position: [0, 300, 300], lookAt: [0, 0, 0] } });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  if (game.sky && !game.sky.isStub) { game.sky.setTimePaused(true); game.sky.setTime(opts.time || 14.5); game.sky.setWeather('clear', 0); }
  const view = (pos, look, fov) => { game.camera.position.set(...pos); game.camera.lookAt(...look); if (fov) { game.camera.fov = fov; game.camera.updateProjectionMatrix(); } if (game.sky.setShadowFocus) game.sky.setShadowFocus(new (game.camera.position.constructor)(...look)); };
  const fr = new THREE.Frustum(), pm = new THREE.Matrix4();
  const inFrustum = (m) => { game.camera.updateMatrixWorld(); pm.multiplyMatrices(game.camera.projectionMatrix, game.camera.matrixWorldInverse); fr.setFromProjectionMatrix(pm); return fr.intersectsSphere(m.geometry.boundingSphere); };
  const shot = async (label, pos, look, fov = 60) => {
    view(pos, look, fov);
    game.advance(0.25, { render: true });
    const info = game.renderer.info.render;
    const r = { label, calls: info.calls, triangles: info.triangles, terrainCalls: terrain.group.children.filter((m) => m.visible && inFrustum(m)).length };
    await window.__shot(label);
    return r;
  };
  return { game, data, terrain, layout: data.layout, view, shot };
}
