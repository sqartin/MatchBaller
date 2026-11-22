// Smoke test of the scaffold: boots every system (all stubs at first), renders the stub world.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boot } from '../../src/debug/boot.js';
const game = await boot({ camera: { position: [20, 12, -30], lookAt: [0, 2, 0] } });
const m = new THREE.Mesh(new THREE.TorusKnotGeometry(2, 0.6, 96, 16), new THREE.MeshPhysicalMaterial({ color: 0x1fd6c7, clearcoat: 1, roughness: 0.3 }));
m.position.y = 4; m.castShadow = true; game.scene.add(m);
game.advance(1);
document.getElementById('boot-screen').classList.add('done');
await new Promise((r) => setTimeout(r, 900));
window.__harnessResult = { three: THREE.REVISION, cannon: typeof CANNON.World, composer: typeof EffectComposer, bloom: typeof UnrealBloomPass, out: typeof OutputPass, merge: typeof mergeGeometries, systems: game.systems.length, snapshot: game.debug.snapshot() };
window.__harnessDone = true;
