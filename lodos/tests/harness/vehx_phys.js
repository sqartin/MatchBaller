// Physics check of the new road vehicles (Yıldırım EV GLB car, Kartal / Serçe bikes) on the flat proving ground:
// settle, 0-100, top speed, braking, steering (vehphys_lib testType without the abuse run).
//   node tools/harness.mjs tests/harness/vehx_phys.js --seconds 300
import { bootRig, buildStations, testType } from './vehphys_lib.js';
const TYPES = (window.__TYPES || 'yildirim,kartal,serce').split(',');
const rig = await bootRig();
buildStations(rig);
const rows = TYPES.map((id) => testType(rig, id, { abuse: false }));
window.__harnessResult = { rows, errors: rig.game.errors.map(String) };
window.__harnessDone = true;
