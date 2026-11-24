// Scaffold smoke test: physics + stub world, a falling box, a raycast.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
const game = await bootWith({ physics: createPhysics, world: createWorld }, { camera: { position: [14, 8, -18], lookAt: [0, 2, 0] }, start: false });
const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshPhysicalMaterial({ color: 0x1fd6c7, clearcoat: 1, roughness: 0.3 }));
mesh.castShadow = true; game.scene.add(mesh);
const body = new CANNON.Body({ mass: 50, shape: new CANNON.Box(new CANNON.Vec3(1, 1, 1)), material: game.physics.materials.prop });
body.position.set(0, 8, 0); body.angularVelocity.set(1, 2, 0.5);
body.collisionFilterGroup = game.physics.groups.PROP; body.collisionFilterMask = game.physics.masks.PROP;
game.physics.addBody(body, { entity: { kind: 'prop' } });
let hits = 0; game.physics.onCollide(body, (i) => { hits++; });
game.addSystem('sync', { update() { mesh.position.copy(body.interpolatedPosition); mesh.quaternion.copy(body.interpolatedQuaternion); } });
game.advance(4, { render: true });
const hit = game.physics.raycast({ x: body.position.x, y: 20, z: body.position.z }, { x: body.position.x, y: -5, z: body.position.z });
await __shot('final');
window.__harnessResult = { y: +body.position.y.toFixed(3), hits, rayEntity: hit && hit.entity && hit.entity.kind, rayDist: hit && +hit.distance.toFixed(2), near: game.physics.queryRadius({ x: 0, y: 0, z: 0 }, 3, game.physics.groups.PROP).length, errors: game.errors.length };
window.__harnessDone = true;
