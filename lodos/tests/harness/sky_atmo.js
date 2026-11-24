// Atmosphere / post look without the city (no layout dependency): sky + postfx on a plain ground with rows of tall boxes,
// so fog, height fog, in-scattering, cloud shadows, the shadow-edge fade and light shafts can be judged in isolation.
//   node tools/harness.mjs tests/harness/sky_atmo.js --quality high --seconds 300
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createSky } from '../../src/world/sky.js';
import { createPostfx } from '../../src/fx/postfx.js';

const game = await bootWith({ sky: createSky, postfx: createPostfx }, { start: false, camera: { position: [0, 2, 0], lookAt: [-50, 4, 0] } });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.style.display = 'none';
const scene = game.scene, sky = game.sky;
// land: east of x = -200 (the sea is west), a grid of "buildings"
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 0.9 }));
ground.position.set(500, 0, 0); ground.receiveShadow = true; scene.add(ground);
const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const mats = [0xe9dcc4, 0xd8cfc0, 0xf0e6cc, 0xcfd6da].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }));
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const N = 260, inst = mats.map((m) => { const im = new THREE.InstancedMesh(box, m, N); im.castShadow = im.receiveShadow = true; im.count = 0; scene.add(im); return im; });
const M = new THREE.Matrix4();
for (let ix = 0; ix < 26; ix++) for (let iz = -12; iz < 12; iz++) {
  if (rnd() < 0.35) continue;
  const x = -150 + ix * 32 + rnd() * 6, z = iz * 32 + rnd() * 6, h = 8 + rnd() * rnd() * 60;
  const im = inst[(ix + iz + 100) % 4]; if (im.count >= N) continue;
  M.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(14 + rnd() * 6, h, 14 + rnd() * 6));
  im.setMatrixAt(im.count++, M);
}
const cam = game.camera, look = new THREE.Vector3();
function view(p, l) { cam.position.fromArray(p); cam.lookAt(look.fromArray(l)); cam.updateMatrixWorld(true); sky.setShadowFocus(look.set(p[0] + (l[0] - p[0]) * 0.2, 0, p[2] + (l[2] - p[2]) * 0.2)); }
async function shot(label) {
  for (let i = 0; i < 4; i++) game.advance(1 / 30);
  sky.refreshEnvironment();
  if (window.__dbgCloud) { sky.atmosphere.cloud.z = 1; sky.atmosphere.cloud.w = 0.45; }
  game.render(1 / 30); game.render(1 / 30);
  await window.__shot(label);
}
sky.setTimePaused(true);
const out = [];
const VIEWS = {
  west: [[-120, 1.8, 6], [-400, 8, -10]],          // street level toward the sunset over the sea, through the "city"
  east: [[-120, 1.8, 6], [200, 10, 30]],           // inland, away from the sun
  high: [[80, 90, 160], [-200, 0, -60]],           // elevated over the blocks toward the sea
};
for (const [name, h, w] of [['noon', 12.5, 'clear'], ['golden', 19.0, 'clear'], ['blue', 20.15, 'clear'], ['night', 23, 'clear'], ['cloudy', 15, 'cloudy'], ['rain', 15, 'rain']]) {
  if (window.__scenes && !window.__scenes.includes(name)) continue;
  sky.setWeather(w, 0); sky.setTime(h);
  await sky.skyReady(8000); for (let i = 0; i < 3; i++) game.advance(0.1);
  for (const v of (window.__views || ['west', 'east', 'high'])) {
    view(...VIEWS[v]);
    if (window.__ab) { sky.setAtmosphereEnabled(false); game.postfx.tune({ rays: 0, grade: 0, sharpen: 0, ca: 0, ao: 0 }); await shot(`${name}_${v}_legacy`); sky.setAtmosphereEnabled(true); game.postfx.tune({ rays: 0.35, grade: 1, sharpen: -1, ca: 0.002, ao: 0.7 }); }
    await shot(`${name}_${v}`);
  }
  out.push({ name, fog: [Math.round(sky.fog.near), Math.round(sky.fog.far)], hd: +(sky.atmosphere.toward.w * 1000).toFixed(3), cloud: +sky.atmosphere.cloud.z.toFixed(2), exp: +sky.exposure.toFixed(2) });
}
const prog = game.renderer.info.programs.map((p) => p.name).slice(0, 40);
const src = (() => { try { const gl = game.renderer.getContext(); return game.renderer.info.programs.map((p) => gl.getAttachedShaders(p.program).map((x) => { const t = gl.getShaderSource(x) || ""; return (t.includes("atmoCloudShadow()") ? "C" : "") + (t.includes("vAtmoW") ? "W" : "-"); }).join("")).join(" "); } catch (e) { return String(e); } })();
window.__harnessResult = { programs: prog, atmoInStandard: src, quality: game.quality.name, out, postfx: { ...game.postfx.info }, errors: game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message) };
window.__harnessDone = true;
