// Vehicle physics battery: every catalogue type through settle / 0-100 / top speed / braking / cornering /
// slalom / handbrake / crash / kerb / jump / T-bone / kinematic hit / 60 s abuse. Prints one row per type.
import { VEHICLE_IDS } from '../../src/entities/vehicleDefs.js';
import { bootRig, buildStations, testType } from './vehphys_lib.js';

const rig = await bootRig();
buildStations(rig);
const only = new URLSearchParams(location.search).get('types');
const ids = only ? only.split(',') : VEHICLE_IDS;
const rows = [];
const t0 = performance.now();
for (const id of ids) rows.push(testType(rig, id));
const failures = {};
for (const r of rows) if (r.fail.length) failures[r.type] = r.fail;
window.__harnessResult = { ms: Math.round(performance.now() - t0), failures, rows, feedback: rig.rec.calls, errors: rig.game.errors.length };
window.__harnessDone = true;
