// Tree kinds side by side (plane, oak, beech from props.js broadleafGeometry), day light, sky only.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createSky } from '../../src/world/sky.js';
import { buildVegetation } from '../../src/world/propGeo.js';
import { broadleafGeometry } from '../../src/world/props.js';
const game = await bootWith({ sky: createSky }, { camera: { position: [0, 5, 26], lookAt: [0, 5, 0] } });
const v = buildVegetation(true), v0 = buildVegetation(false);
const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x556644 }));
game.scene.add(ground);
const geos = [v.plane, broadleafGeometry(v.plane, 1.3, 0.82, [0.62, 0.78, 0.5], [0.9, 0.85, 0.8]), broadleafGeometry(v.plane, 0.92, 1.12, [0.9, 1.08, 0.62], [1.15, 1.15, 1.2]),
  broadleafGeometry(v0.plane, 1.3, 0.82, [0.62, 0.78, 0.5], [0.9, 0.85, 0.8])];
geos.forEach((g, i) => { const m = new THREE.Mesh(g, mat); m.position.set(-15 + i * 10, 0, 0); game.scene.add(m); });
game.sky.setTimePaused(true); game.sky.setTime(14); game.advance(0.3);
await window.__shot('trees');
window.__harnessResult = { errors: game.errors.length }; window.__harnessDone = true;
