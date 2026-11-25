// Baked tree lineup (world/treeModels.js): every species, near LOD (front row), mid LOD (middle), impostor (back),
// sky lighting only. Screenshots: lineup (all), close (near LOD detail), grove (a little forest of mixed LODs).
//   node tools/harness.mjs tests/harness/trees_lineup.js --seconds 120 [--quality potato]
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createSky } from '../../src/world/sky.js';
import { loadTreeModels } from '../../src/world/treeModels.js';

const game = await bootWith({ sky: createSky }, { camera: { position: [0, 6, 40], lookAt: [0, 5, 0] } });
await game.assets.ready;
const tm = await loadTreeModels(game);
const R = { ok: !!tm, species: tm ? Object.keys(tm.species) : [] };
if (tm) {
  const U = game.sky.uniforms || { time: { value: 0 }, wind: { value: new THREE.Vector3(3, 0, 1) } };
  const mat = tm.treeMaterial(U), imat = tm.impostorMaterial(U);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x5f6e3e }));
  game.scene.add(ground);
  const names = Object.keys(tm.species);
  const ig = tm.impostorGeometry();
  const put = (geo, material, x, z, s = 1, extra) => {
    const m = new THREE.InstancedMesh(geo, material, 1);
    m.setMatrixAt(0, new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s)));
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1]), 3);
    if (extra) extra(m);
    m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true;
    game.scene.add(m); return m;
  };
  names.forEach((n, i) => {
    const x = (i - (names.length - 1) / 2) * 9, v = tm.species[n].variants[0];
    put(v.near, mat, x, 10);
    put(v.mid, mat, x, -6);
    if (v.imp) {
      const g = ig.clone();
      g.setAttribute('aImp', new THREE.InstancedBufferAttribute(new Float32Array(v.imp), 4));
      const m = new THREE.InstancedMesh(g, imat, 1);
      m.setMatrixAt(0, new THREE.Matrix4().makeScale(v.width, v.height, v.width).setPosition(x, 0, -22));
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1]), 3);
      m.frustumCulled = false; game.scene.add(m);
    }
  });
  game.sky.setTimePaused?.(true); game.sky.setTime?.(11.5); game.advance(0.5);
  const cam = game.camera;
  cam.position.set(0, 7, 44); cam.lookAt(0, 5, 0); await window.__shot('lineup');
  cam.position.set(-20, 3, 22); cam.lookAt(-27, 5, 10); await window.__shot('close_left');
  cam.position.set(18, 3, 22); cam.lookAt(22, 4.5, 10); await window.__shot('close_right');
  // mid vs impostor side by side from 60 m
  cam.position.set(0, 4, 50); cam.lookAt(0, 4, -14); await window.__shot('lod_compare');
}
R.errors = game.errors.length;
window.__harnessResult = R; window.__harnessDone = true;
