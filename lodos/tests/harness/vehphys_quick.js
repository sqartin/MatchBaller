// Fast iteration entry: a subset of types without the abuse run (edit TYPES while tuning).
import { bootRig, buildStations, testType } from './vehphys_lib.js';
const TYPES = ['hatch', 'sedan', 'taxi', 'police', 'sport', 'muscle', 'super', 'suv', 'pickup', 'van', 'truck'];
const rig = await bootRig();
buildStations(rig);
const rows = TYPES.map((id) => testType(rig, id, { abuse: false }));
window.__harnessResult = { rows, errors: rig.game.errors.length };
window.__harnessDone = true;
