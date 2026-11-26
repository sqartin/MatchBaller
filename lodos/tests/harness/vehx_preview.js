// Temporary preview of downloaded OBJ/DAE sources in assets/_preview (dev only)
import { showroom, THREE } from './vehmodel_common.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
const s = await showroom({});
const list = (window.__PREV || 'suv/suv.obj,hatchback/hatchback.obj,prius_hybrid/Hybrid.obj,bus/bus.obj,pickup/pickup.dae,ambulance/ambulance.obj').split(',');
const out = {};
for (const f of list) {
  const dir = 'assets/_preview/' + f.split('/')[0] + '/';
  let obj;
  if (f.endsWith('.dae')) { obj = (await new ColladaLoader().loadAsync('assets/_preview/' + f)).scene; }
  else {
    const mtl = await new MTLLoader().setPath(dir).loadAsync(f.split('/')[1].replace('.obj', '.mtl'));
    mtl.preload();
    obj = await new OBJLoader().setMaterials(mtl).setPath(dir).loadAsync(f.split('/')[1]); obj.rotation.x = -Math.PI / 2; obj.updateMatrixWorld(true);
  }
  const box = new THREE.Box3().setFromObject(obj);
  out[f] = { min: box.min.toArray().map((v) => +v.toFixed(2)), max: box.max.toArray().map((v) => +v.toFixed(2)) };
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) { if (m.map) m.map.colorSpace = THREE.SRGBColorSpace; } } });
  s.game.scene.add(obj);
  const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  const d = Math.max(sz.x, sz.z) * 1.1;
  await new Promise((r) => setTimeout(r, 300));
  s.look([c.x + d * 0.8, c.y + sz.y * 0.9 + 0.5, c.z + d * 0.9], c.toArray(), 34); await s.shot(f.split('/')[0] + '_a');
  s.look([c.x - d * 0.8, c.y + sz.y * 0.9 + 0.5, c.z - d * 0.9], c.toArray(), 34); await s.shot(f.split('/')[0] + '_b');
  s.game.scene.remove(obj);
}
window.__harnessResult = out; window.__harnessDone = true;
