// fx harness helpers: boots fx + markers on the flat test ground, reference boxes, day/night switch, fx draw-call counter.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createFx } from '../../src/fx/particles.js';
import { createMarkers } from '../../src/gameplay/markers.js';

export async function bootFx(camera) {
  const game = await bootWith({ physics: createPhysics, world: createWorld, fx: createFx, markers: createMarkers },
    { camera: camera || { position: [0, 6, -16], lookAt: [0, 1.5, 0] } });
  game.stop();                       // deterministic: only game.advance() moves time
  const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
  const lights = [];
  game.scene.traverse((o) => { if (o.isDirectionalLight || o.isHemisphereLight) lights.push({ light: o, base: o.intensity }); });
  const dayBg = game.scene.background.clone();
  const api = {
    game, THREE,
    /** 1.8 m "person" box + 1.5 m "car" box as scale references */
    refBoxes(x, z) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xb9412f, roughness: 0.7 });
      const a = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3), mat); a.position.set(x, 0.9, z);
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 4.2), new THREE.MeshStandardMaterial({ color: 0x2f5fa8, roughness: 0.4 }));
      b.position.set(x + 2, 0.7, z);
      a.castShadow = b.castShadow = true;
      game.scene.add(a, b);
    },
    setNight(on) {
      for (const l of lights) l.light.intensity = l.base * (on ? (l.light.isDirectionalLight ? 0.05 : 0.09) : 1);
      const c = on ? new THREE.Color(0x05080f) : dayBg;
      game.scene.background.copy(c); game.scene.fog.color.copy(c);
      game.fx.setAmbient(on ? 0.13 : null);
    },
    cam(pos, look) { game.camera.position.fromArray(pos); game.camera.lookAt(look[0], look[1], look[2]); game.camera.updateMatrixWorld(); },
    async shot(label) { game.render(1 / 60); game.render(1 / 60); await __shot(label); },
    /** draw calls of everything whose name starts with one of the prefixes (rendered alone vs hidden) */
    drawCalls(prefix) {
      const hit = [];
      game.scene.traverse((o) => { if (o.name && o.name.startsWith(prefix) && o.visible && o.isMesh) hit.push(o); });
      const info = game.renderer.info;
      info.reset(); game.renderer.render(game.scene, game.camera);
      const all = game.renderer.info.render.calls;
      for (const o of hit) o.visible = false;
      info.reset(); game.renderer.render(game.scene, game.camera);
      const none = game.renderer.info.render.calls;
      for (const o of hit) o.visible = true;
      return all - none;
    },
  };
  return api;
}
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
