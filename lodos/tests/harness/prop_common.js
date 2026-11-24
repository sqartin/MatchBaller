// Shared rig for the props / landmarks harness entries: the real layout data on a flat painted ground of our own
// (no terrain.js / buildings.js / world.js), real physics + sky, optional extra systems. Buildings are grey boxes.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createSky } from '../../src/world/sky.js';
import { createWorldData } from '../../src/world/worldData.js';
import { createProps } from '../../src/world/props.js';
import { createLandmarks } from '../../src/world/landmarks.js';

const SURF = { asphalt: '#3d4044', sidewalk: '#9b988f', grass: '#5d7f45', sand: '#d9c79a', dirt: '#8a7458' };

function paintGround(layout) {
  const b = layout.bounds, S = 4096, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), sx = S / (b.maxX - b.minX), sz = S / (b.maxZ - b.minZ);
  const X = (x) => (x - b.minX) * sx, Z = (z) => (z - b.minZ) * sz;
  g.fillStyle = '#74806a'; g.fillRect(0, 0, S, S);
  for (const a of layout.areas) {
    g.fillStyle = SURF[a.surface] || '#777'; g.beginPath();
    if (a.shape === 'poly') a.points.forEach((p, i) => (i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))));
    else if (a.shape === 'circle') g.ellipse(X(a.x), Z(a.z), a.radius * sx, a.radius * sz, 0, 0, 7);
    else { const cs = Math.cos(a.yaw), sn = Math.sin(a.yaw); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([u, v], i) => { const lx = u * a.w / 2, lz = v * a.d / 2, x = a.x + lx * cs + lz * sn, z = a.z - lx * sn + lz * cs; i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)); }); }
    g.closePath(); g.fill();
  }
  g.lineCap = 'round';
  for (const pass of [0, 1]) for (const e of layout.edges) {
    if (pass === 0 && !e.sidewalk) continue;
    g.strokeStyle = pass ? SURF.asphalt : SURF.sidewalk; g.lineWidth = (e.width + (pass ? 0 : e.sidewalk * 2)) * sx;
    g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke();
  }
  g.strokeStyle = '#d8d4c4'; g.lineWidth = 1;
  for (const e of layout.edges) { g.setLineDash(e.median ? [] : [6, 6]); g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** World stand-in: data facade + flat ground + the requested builders ('props', 'landmarks'). */
export function makeWorld(parts = ['props', 'landmarks'], opts = {}) {
  return (game) => {
    const data = createWorldData(), { layout, nav } = data, b = layout.bounds, built = [];
    const world = {
      name: 'world', data, layout, nav, size: data.size, pois: layout.pois, seaLevel: -0.5, times: {}, objects: {},
      heightAt: data.heightAt, isWater: data.isWater, waterDepthAt: data.waterDepthAt, surfaceAt: data.surfaceAt, isRoad: data.isRoad, districtAt: data.districtAt,
      poi: (n) => layout.poi(n), getMinimapData: data.getMinimapData, ambientAt: () => ({ sea: 0, city: 0.5, park: 0 }), findSpawn: () => null,
      async init() {
        if (opts.noAssets) game.assets.available = false;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ), new THREE.MeshLambertMaterial({ map: paintGround(layout) }));
        m.rotation.x = -Math.PI / 2; m.position.set((b.minX + b.maxX) / 2, -0.02, (b.minZ + b.maxZ) / 2); m.receiveShadow = true; game.scene.add(m);
        game.physics.addGroundPlane(0);
        if (opts.buildings !== false) {
          const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xcfc6b4 }), layout.buildings.length);
          const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
          layout.buildings.forEach((bd, i) => { e.set(0, bd.yaw, 0); mt.compose(new THREE.Vector3(bd.x, bd.height / 2, bd.z), q.setFromEuler(e), new THREE.Vector3(bd.w, bd.height, bd.d)); im.setMatrixAt(i, mt); });
          im.castShadow = im.receiveShadow = true; im.frustumCulled = false; game.scene.add(im);
        }
        for (const [name, make] of [['props', createProps], ['landmarks', createLandmarks]]) {
          if (!parts.includes(name)) continue;
          const t0 = performance.now(), before = new Set(game.scene.children);
          const part = make(game, data); world[name] = part; await part.init(); built.push(part);
          world.times[name] = Math.round(performance.now() - t0);
          if (part.modelsReady) await part.modelsReady;
          world.objects[name] = game.scene.children.filter((o) => !before.has(o));
        }
        if (game.sky && !game.sky.isStub && game.sky.rebakeShore) game.sky.rebakeShore();
      },
      update(dt) { for (const p of built) p.update(dt); },
    };
    return world;
  };
}

export async function bootCity(parts, extra = {}, opts = {}) {
  const game = await bootWith({ physics: createPhysics, world: makeWorld(parts, opts), sky: createSky, ...extra }, { start: false, camera: { position: [0, 30, 0], lookAt: [10, 0, 10] } });
  const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
  const look = new THREE.Vector3();
  const api = {
    game, world: game.world,
    view(pos, at) { game.camera.position.fromArray(pos); game.camera.lookAt(look.fromArray(at)); game.camera.updateMatrixWorld(true); game.sky.setShadowFocus?.(look); },
    async shot(label, hour) {
      if (hour !== undefined) { game.sky.setTime(hour); game.sky.setTimePaused?.(true); }
      await game.sky.skyReady?.(8000);
      game.advance(1 / 30); game.sky.refreshEnvironment?.(); game.advance(1 / 30); game.render(1 / 60);
      await window.__shot(label);
      const total = { drawCalls: game.stats.drawCalls, triangles: game.stats.triangles };
      // cost of our own objects = full frame − frame without them
      const mine = [].concat(...Object.values(game.world.objects)), vis = mine.map((o) => o.visible);
      mine.forEach((o) => { o.visible = false; }); game.render(1 / 60);
      mine.forEach((o, i) => { o.visible = vis[i]; });
      return { drawCalls: total.drawCalls - game.stats.drawCalls, triangles: total.triangles - game.stats.triangles, frameDrawCalls: total.drawCalls, frameTriangles: total.triangles };
    },
    /** Average cost of world.update in ms over n frames. */
    cost(n = 200) { const t0 = performance.now(); for (let i = 0; i < n; i++) game.world.update(1 / 60); return +((performance.now() - t0) / n).toFixed(4); },
  };
  return api;
}
