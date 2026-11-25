// fx/cityLights.js in isolation (sky only, no world): a ground plane + walls + a car-sized box in Standard / Lambert /
// Physical materials, lit by static groups (lamps, neon) and a spot at night; wet ground for the streaks.
//   node tools/harness.mjs tests/harness/light_unit.js --quality high --seconds 120
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createSky } from '../../src/world/sky.js';

const game = await bootWith({ sky: createSky }, { camera: { position: [0, 1.8, 22], lookAt: [0, 2, -10] } });
const R = { fails: [] };
try {
  const S = game.scene;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.35 }));
  S.add(ground);
  const wallL = new THREE.Mesh(new THREE.BoxGeometry(1, 14, 80), new THREE.MeshLambertMaterial({ color: 0xb8a890 }));
  wallL.position.set(-9, 7, -10); S.add(wallL);
  const wallR = new THREE.Mesh(new THREE.BoxGeometry(1, 14, 80), new THREE.MeshStandardMaterial({ color: 0xa0a8b0, roughness: 0.8 }));
  wallR.position.set(9, 7, -10); S.add(wallR);
  const car = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.3, 4.4), new THREE.MeshPhysicalMaterial({ color: 0x992222, roughness: 0.3, clearcoat: 1 }));
  car.position.set(2.5, 0.65, 2); S.add(car);
  const lamps = [];
  for (let z = 10; z > -60; z -= 16) { lamps.push(-6, 5.5, z, 9, 7, 4.7, 17); lamps.push(6, 5.5, z - 8, 9, 5, 2, 14); }
  const cl = game.sky.cityLights;
  cl.addStaticGroup(new Float32Array(lamps));
  cl.addStaticGroup(new Float32Array([-8.2, 3, -4, 0.5, 0.1, 2.2, 7, 8.2, 3, -20, 2.4, 0.2, 0.6, 7]));
  // a headlight-like spot from the car towards −z
  cl.addProvider((c) => c.spot(2.5, 0.72, -0.3, 70, 63, 52, 34, 0, -0.1, -0.995, Math.cos(33 * Math.PI / 180), Math.cos(10 * Math.PI / 180)));
  // marker spheres at the lamps
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 1.5) });
  for (let i = 0; i < lamps.length; i += 7) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.25), glow); m.position.set(lamps[i], lamps[i + 1], lamps[i + 2]); S.add(m); }
  game.sky.setTimePaused(true);
  game.sky.setTime(23);
  game.advance(0.5);
  R.stats = { ...cl.stats };
  R.lights = cl.describe().slice(0, 3).concat(cl.describe().filter((l) => l.r > 30));
  { const d = game.sky.cityLights; R.grid = { ...(await import('../../src/fx/cityLights.js')).CITY.grid }; }
  await window.__shot('night');
  cl.setEnabled(false); game.advance(0.1); await window.__shot('night_off'); cl.setEnabled(true);
  game.sky.setWeather('rain', 0); game.advance(3);
  R.wet = game.sky.wetness;
  await window.__shot('rain');
} catch (err) { R.fails.push(String(err && err.stack || err)); }
R.errors = game.errors.map((x) => x.system + '.' + x.hook + ': ' + x.message);
window.__harnessResult = R; window.__harnessDone = true;
