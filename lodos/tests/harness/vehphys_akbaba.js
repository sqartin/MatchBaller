// Full physics battery (vehphys_lib testType, incl. 60 s abuse) for the rear-engine pair, with the super / sport rows
// for comparison.   node tools/harness.mjs tests/harness/vehphys_akbaba.js --seconds 600
import { bootRig, buildStations, testType } from './vehphys_lib.js';
const TYPES = ['akbaba_rs', 'akbaba_turbo', 'super'];
const rig = await bootRig();
buildStations(rig);
const rows = TYPES.map((id) => testType(rig, id));
const pick = (r) => ({ type: r.type, fail: r.fail, t100: r.t100, t100Target: r.t100Target, top: r.top, topTarget: r.topTarget, topT: r.topT, wkg: r.wkg, brake: r.brake, padG: r.padG, latG: r.latG, cornerRoll: r.cornerRoll, cornerUy: r.cornerUy, slalomBeta: r.slalomBeta, slalomUy: r.slalomUy, hbYaw: r.hbYaw, powerBeta: r.powerBeta, powerBetaEnd: r.powerBetaEnd, squatDeg: r.squatDeg, diveDeg: r.diveDeg, kerbUy: r.kerbUy, jumpAir: r.jumpAir, crashDmg: r.crashDmg, abuseFlips: r.abuseFlips, abuseMaxKmh: r.abuseMaxKmh, errors: r.errors });
window.__harnessResult = { rows: rows.map(pick), errors: rig.game.errors.length };
window.__harnessDone = true;
