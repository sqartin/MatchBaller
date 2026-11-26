// Per-type vehicle tuning. Everything the simulation needs (chassis shapes, mass properties, suspension,
// tyres, drivetrain, brakes, aero, steering, assists, seats) is derived here from the frozen catalogue in
// vehicleDefs.js plus a small "character" table, so each type drives distinctly:
// nimble hatch, planted sedan, twitchy sport, tail-happy muscle, glued super, tall rolling suv / pickup,
// heavy slow van / truck. Engine power is solved numerically against the 0-100 km/h target and the drag
// coefficient against def.topSpeed, so the headline stats of the catalogue hold by construction.
//
// API
//   getHandling(def) → Handling        cached per def.id, treat as read-only (schema: see buildHandling)
//   SURFACES, surfaceIndex(name)       grip / rolling drag / "loose" flags per world surface name
//   TYRE_A, TYRE_B, TYRE_FALL          shape constants of the normalised tyre force curve
//   handlingSolveLog                   key → [power, drag] of every power / drag solve done in this session
//                                      (tools/gen-handling-table.mjs writes it to vehicleHandlingTable.js)
// Perf (wave 3): the power / drag solve (4 × 26 launch simulations) costs 10–40 ms per type on a desktop and several
// times that on a phone — a hitch on the first spawn of every type. vehicleHandlingTable.js holds the solved values
// keyed by EVERY input of the solve (exact JSON of the launch parameters, targets and gear count), so a stale entry is
// never used: a changed def / character simply misses the table and is solved at runtime as before. The table
// stores the doubles exactly (JSON round-trips them), so the handling is bit-identical to the runtime solve.
import { GRAVITY } from '../core/config.js';
import { HANDLING_TABLE } from './vehicleHandlingTable.js';
import { DEG, clamp } from '../core/util.js';
import { RPM_IDLE, buildGears, launchTime, torqueAt } from './vehicleSimEngine.js';

/** Tyre curve: linear up to TYRE_A, parabolic blend to the peak at TYRE_B, then exponential fall to the slide grip. */
export const TYRE_A = 0.6;
export const TYRE_B = 1.4;
export const TYRE_FALL = 0.5;

/** World surfaces (ARCHITECTURE "world.surfaceAt"). drag multiplies rolling resistance; wet = share of the wet-road grip loss. */
export const SURFACES = Object.freeze([
  Object.freeze({ name: 'asphalt', grip: 1.0, drag: 1, loose: false, wet: 1 }),
  Object.freeze({ name: 'sidewalk', grip: 0.95, drag: 1.1, loose: false, wet: 1 }),
  Object.freeze({ name: 'dirt', grip: 0.75, drag: 2.2, loose: true, wet: 0.6 }),
  Object.freeze({ name: 'grass', grip: 0.7, drag: 3, loose: true, wet: 0.8 }),
  Object.freeze({ name: 'sand', grip: 0.55, drag: 6, loose: true, wet: 0.2 }),
  Object.freeze({ name: 'water', grip: 0.5, drag: 14, loose: false, wet: 0 }),
]);
const SURFACE_INDEX = { asphalt: 0, sidewalk: 1, dirt: 2, grass: 3, sand: 4, water: 5 };
export const surfaceIndex = (name) => SURFACE_INDEX[name] || 0;

const BASE = {
  t100: 9.5,                // 0-100 km/h target (s)
  gears: 5, v1: 54,         // forward gears, redline speed of 1st (km/h)
  curve: { peak: 0.56, low: 0.72, high: 0.74 },
  shift: 0.22,              // torque interruption per shift (s)
  fF: 1.5, fR: 1.62,        // ride frequencies (Hz)
  zeta: 0.64,               // damping ratio
  up: 0.12, droop: 0.13,    // suspension travel from rest (m)
  comF: 0.16,               // CoM height = R + (height - R) * comF
  fw: 0.58,                 // static front weight share
  arb: 0.3, arbF: 0.6,      // anti-roll bar stiffness (x mean spring rate) and its front share
  rearGrip: 1.03,           // rear lateral grip multiplier (limit balance)
  peak: 8.5,                // slip angle of peak lateral force (deg)
  slide: 0.86,              // grip left when fully sliding
  ls: 0.14,                 // tyre load sensitivity
  tc: 1.7,                  // max normalised drive slip (traction control), >= TYRE_B
  longRatio: 1.1,           // longitudinal / lateral tyre grip
  abs: 1.4, hb: 7,          // brake slip cap (ABS) and handbrake lock slip
  bias: 0.66,               // front brake share
  decel: 9.6,               // brake system limit (m/s²): 100-0 km/h in about 40 m
  lock: 35,                 // steering lock (deg)
  steerIn: 3.6, steerOut: 5.5,
  allow: 0.75,              // extra lock on top of the grip-limited angle (x peak slip)
  counter: 0.55,            // counter-steer assist gain
  yawI: 1.0, rollI: 1.3, pitchI: 1.1,
  rollC: 0.14, pitchC: 0.2,  // share of the CoM height at which tyre forces act (anti-roll / anti-dive)
  yawDamp: 0.35, spinGuard: 2.2, hiStab: 1.2,
  guardAt: 0.32,            // slide angle (rad) where the spin guard starts to work
  hbTurn: 0.4,              // handbrake-turn yaw help (rad/s² at full steer)
  down: 0.06,               // downforce at 70 m/s as a share of the weight
  air: 1,                   // air control authority
  offroad: 0,               // 0..1: how well it copes with loose ground
  frontShare: 0.4,          // awd torque split
  ebrake: 0.11,             // engine braking
  yb: 0.3,                  // underside of the collision hull (m)
};

/** Character overrides per catalogue id. */
const TYPES = {
  hatch: { t100: 11, v1: 48, fF: 1.62, fR: 1.78, zeta: 0.62, fw: 0.61, lock: 37, yawI: 0.86, steerIn: 4.2, allow: 0.85, arbF: 0.58, rearGrip: 1.0, peak: 8, counter: 0.5, curve: { peak: 0.6, low: 0.7, high: 0.72 } },
  sedan: { t100: 9.5, v1: 54, fF: 1.45, fR: 1.58, zeta: 0.66, yawI: 1.08, arbF: 0.63, rearGrip: 1.05, yawDamp: 0.45 },
  taxi: { t100: 9.5, v1: 54, fF: 1.4, fR: 1.52, zeta: 0.64, yawI: 1.1, arbF: 0.63, rearGrip: 1.05, yawDamp: 0.45, up: 0.125 },
  police: { guardAt: 0.42, t100: 6.5, gears: 6, v1: 62, fF: 1.68, fR: 1.76, zeta: 0.68, up: 0.11, comF: 0.14, fw: 0.54, arbF: 0.57, rearGrip: 1.02, tc: 2.0, slide: 0.85, peak: 8, shift: 0.18, bias: 0.64, counter: 0.6, down: 0.09, curve: { peak: 0.52, low: 0.76, high: 0.74 } },
  sport: { guardAt: 0.46, longRatio: 1.22, t100: 5.0, gears: 6, v1: 72, fF: 1.95, fR: 2.02, zeta: 0.7, up: 0.09, droop: 0.1, comF: 0.1, fw: 0.47, arb: 0.38, arbF: 0.56, rearGrip: 1.0, peak: 7, slide: 0.84, tc: 2.2, shift: 0.12, bias: 0.62, lock: 34, steerIn: 4.6, steerOut: 6.5, allow: 0.9, counter: 0.6, yawI: 0.84, rollC: 0.17, yawDamp: 0.25, down: 0.16, curve: { peak: 0.68, low: 0.62, high: 0.8 } },
  muscle: { guardAt: 0.55, t100: 5.5, gears: 5, v1: 80, fF: 1.5, fR: 1.5, zeta: 0.6, up: 0.11, comF: 0.15, fw: 0.51, longRatio: 1.25, arb: 0.28, arbF: 0.46, rearGrip: 0.95, peak: 9.5, slide: 0.8, tc: 2.1, shift: 0.2, bias: 0.66, counter: 0.7, yawI: 1.02, yawDamp: 0.25, spinGuard: 2.8, down: 0.04, curve: { peak: 0.42, low: 0.86, high: 0.66 } },
  super: { guardAt: 0.36, t100: 3.6, gears: 6, v1: 92, fF: 2.25, fR: 2.3, zeta: 0.72, up: 0.075, droop: 0.085, comF: 0.06, fw: 0.43, arb: 0.45, arbF: 0.56, rearGrip: 1.06, peak: 6.5, slide: 0.9, tc: 1.6, shift: 0.08, bias: 0.6, lock: 32, steerIn: 4.6, steerOut: 6.5, allow: 0.8, counter: 0.5, yawI: 0.9, rollC: 0.19, pitchC: 0.3, yawDamp: 0.4, hiStab: 1.8, down: 0.42, frontShare: 0.34, curve: { peak: 0.64, low: 0.66, high: 0.84 }, yb: 0.27 },
  // rear-engine pair: ~38 / 62 weight split, low CoM, wide rear tyres. RS = RWD track car (lively rear, sharp turn-in,
  // big downforce); Turbo = AWD grand tourer (more front torque, heavier, very stable at speed).
  akbaba_rs: { guardAt: 0.4, longRatio: 1.42, t100: 3.2, gears: 7, v1: 70, fF: 2.3, fR: 2.2, zeta: 0.72, up: 0.075, droop: 0.085, comF: 0.07, fw: 0.39, arb: 0.46, arbF: 0.6, rearGrip: 1.07, peak: 6.5, slide: 0.88, tc: 1.95, shift: 0.07, bias: 0.6, lock: 33, steerIn: 5.0, steerOut: 7, allow: 0.85, counter: 0.6, yawI: 0.86, rollC: 0.19, pitchC: 0.3, yawDamp: 0.32, spinGuard: 2.4, hiStab: 1.5, down: 0.5, curve: { peak: 0.78, low: 0.58, high: 0.86 }, yb: 0.27 },
  akbaba_turbo: { guardAt: 0.34, longRatio: 1.32, t100: 2.7, gears: 8, v1: 72, fF: 2.05, fR: 2.1, zeta: 0.72, up: 0.08, droop: 0.09, comF: 0.075, fw: 0.39, arb: 0.44, arbF: 0.63, rearGrip: 1.13, peak: 6.8, slide: 0.9, tc: 1.6, shift: 0.06, bias: 0.62, lock: 33, steerIn: 4.4, steerOut: 6.5, allow: 0.75, counter: 0.5, yawI: 0.95, rollC: 0.19, pitchC: 0.3, yawDamp: 0.55, spinGuard: 2.6, hiStab: 2.0, down: 0.3, frontShare: 0.4, curve: { peak: 0.5, low: 0.8, high: 0.76 }, yb: 0.27 },
  // downloaded electric GT (vehicleDefs yildirim): instant torque, low battery-floor CoM, heavy but planted
  yildirim: { guardAt: 0.36, longRatio: 1.3, t100: 3.1, gears: 1, v1: 280, fF: 2.0, fR: 2.05, zeta: 0.72, up: 0.08, droop: 0.09, comF: 0.05, fw: 0.47, arb: 0.42, arbF: 0.57, rearGrip: 1.07, peak: 6.8, slide: 0.88, tc: 1.6, shift: 0.05, bias: 0.6, lock: 33, steerIn: 4.6, steerOut: 6.5, allow: 0.8, counter: 0.5, yawI: 0.95, rollC: 0.2, pitchC: 0.3, yawDamp: 0.45, hiStab: 1.8, down: 0.3, frontShare: 0.45, curve: { peak: 0.2, low: 0.98, high: 0.62 }, yb: 0.26, ebrake: 0.2 },
  // two-wheelers: narrow virtual track (vehicles.js keeps them upright and leans the model), light, quick steering
  kartal: { guardAt: 0.5, longRatio: 1.15, t100: 3.4, gears: 6, v1: 85, fF: 1.9, fR: 2.0, zeta: 0.7, up: 0.1, droop: 0.1, comF: 0.34, fw: 0.5, arb: 0.6, arbF: 0.5, rearGrip: 1.02, peak: 8, slide: 0.85, tc: 1.8, shift: 0.07, bias: 0.7, lock: 30, steerIn: 5.5, steerOut: 7, allow: 0.6, counter: 0.4, yawI: 0.75, rollI: 2.5, rollC: 0.05, yawDamp: 0.5, hiStab: 1.6, down: 0.02, curve: { peak: 0.78, low: 0.55, high: 0.85 }, yb: 0.3, hbTurn: 0.2 },
  serce: { guardAt: 0.5, t100: 13, gears: 3, v1: 42, fF: 1.7, fR: 1.8, zeta: 0.68, up: 0.09, droop: 0.09, comF: 0.3, fw: 0.45, arb: 0.6, arbF: 0.5, rearGrip: 1.0, peak: 8.5, lock: 34, steerIn: 5.5, steerOut: 7, allow: 0.6, counter: 0.4, yawI: 0.75, rollI: 2.5, rollC: 0.05, yawDamp: 0.5, down: 0, curve: { peak: 0.5, low: 0.8, high: 0.7 }, yb: 0.22, hbTurn: 0.2 },
  // bicycles (def.pedal, gameplay/gearBicycle.js): one fixed gear, flat "leg" torque, freewheel (no engine brake); for
  // pedal defs t100 is the time from 0 to 75 % of the top speed (see the launch target below)
  kumru: { guardAt: 0.5, t100: 6.5, gears: 1, v1: 38.3, shift: 0.05, fF: 1.8, fR: 1.9, zeta: 0.7, up: 0.06, droop: 0.06, comF: 0.45, fw: 0.42, arb: 0.6, arbF: 0.5, rearGrip: 1.0, peak: 8, slide: 0.85, lock: 42, steerIn: 5.5, steerOut: 7, allow: 0.6, counter: 0.4, yawI: 0.7, rollI: 2.5, rollC: 0.05, yawDamp: 0.5, down: 0, decel: 6.5, ebrake: 0.01, curve: { peak: 0.25, low: 0.92, high: 0.85 }, yb: 0.2, hbTurn: 0.15 },
  cekirge: { guardAt: 0.5, t100: 5, gears: 1, v1: 36.2, shift: 0.05, fF: 1.9, fR: 2.0, zeta: 0.7, up: 0.05, droop: 0.05, comF: 0.45, fw: 0.42, arb: 0.6, arbF: 0.5, rearGrip: 1.0, peak: 8, slide: 0.85, lock: 45, steerIn: 6, steerOut: 7.5, allow: 0.6, counter: 0.4, yawI: 0.6, rollI: 2.5, rollC: 0.05, yawDamp: 0.45, down: 0, decel: 7, ebrake: 0.01, curve: { peak: 0.25, low: 0.92, high: 0.85 }, yb: 0.16, hbTurn: 0.3 },
  karaca: { guardAt: 0.5, t100: 5.8, gears: 1, v1: 42.6, shift: 0.05, fF: 1.5, fR: 1.6, zeta: 0.62, up: 0.09, droop: 0.08, comF: 0.45, fw: 0.42, arb: 0.6, arbF: 0.5, rearGrip: 1.0, peak: 8.5, slide: 0.86, lock: 42, steerIn: 5.5, steerOut: 7, allow: 0.6, counter: 0.4, yawI: 0.7, rollI: 2.5, rollC: 0.05, yawDamp: 0.5, down: 0, decel: 7.5, ebrake: 0.01, offroad: 0.9, curve: { peak: 0.25, low: 0.92, high: 0.85 }, yb: 0.22, hbTurn: 0.2 },
  // boats: only the mass properties / CoM / seats are used (entities/boatPhysics.js runs them)
  yunus: { comF: 0.06, fw: 0.5, gears: 1, v1: 100 },
  lodos23: { comF: 0.05, fw: 0.5, gears: 1, v1: 88 },
  cektiri: { comF: 0.05, fw: 0.5, gears: 1, v1: 32 },
  suv: { hbTurn: 0.5, t100: 9, v1: 50, fF: 1.32, fR: 1.42, zeta: 0.6, up: 0.17, droop: 0.16, comF: 0.21, fw: 0.55, arb: 0.25, arbF: 0.62, rearGrip: 1.04, peak: 9.5, lock: 34, steerIn: 3.2, yawI: 1.08, rollI: 1.2, rollC: 0.1, offroad: 0.8, frontShare: 0.45, yb: 0.36, curve: { peak: 0.48, low: 0.8, high: 0.7 } },
  pickup: { guardAt: 0.4, hbTurn: 0.6, t100: 10.5, v1: 45, fF: 1.36, fR: 1.66, zeta: 0.58, up: 0.17, droop: 0.16, comF: 0.2, fw: 0.57, arb: 0.23, arbF: 0.56, rearGrip: 0.98, peak: 9.5, slide: 0.83, tc: 2.1, lock: 36, steerIn: 3.2, yawI: 1.1, rollI: 1.2, rollC: 0.1, offroad: 0.7, yb: 0.38, curve: { peak: 0.44, low: 0.84, high: 0.66 } },
  van: { ls: 0.1, hbTurn: 0.8, t100: 13, v1: 42, fF: 1.3, fR: 1.5, zeta: 0.62, up: 0.15, droop: 0.14, comF: 0.24, fw: 0.56, arb: 0.3, arbF: 0.64, rearGrip: 1.05, peak: 10, tc: 1.5, shift: 0.3, lock: 37, steerIn: 2.8, steerOut: 4.5, yawI: 1.15, rollI: 1.15, rollC: 0.14, yawDamp: 0.5, yb: 0.34, curve: { peak: 0.42, low: 0.84, high: 0.64 } },
  truck: { ls: 0.08, hbTurn: 1.0, t100: 19, gears: 6, v1: 27, fF: 1.25, fR: 1.5, zeta: 0.66, up: 0.16, droop: 0.15, comF: 0.21, fw: 0.5, arb: 0.35, arbF: 0.62, rearGrip: 1.06, peak: 10.5, tc: 1.5, shift: 0.42, bias: 0.58, lock: 39, steerIn: 2.4, steerOut: 4, yawI: 1.15, rollI: 1.15, rollC: 0.15, pitchC: 0.3, yawDamp: 0.6, yb: 0.48, ebrake: 0.2, curve: { peak: 0.36, low: 0.9, high: 0.6 } },
};

/** Sensible character for a def that is not in the table (derived from its headline stats). */
function fallbackCharacter(def) {
  const a = clamp(def.accel || 0.6, 0.25, 1.1);
  return {
    t100: clamp(3.6 + 8.8 * (1 / a - 1), 3.2, 24),
    gears: def.topSpeed > 200 ? 6 : 5,
    v1: clamp(def.topSpeed * 0.3, 26, 95),
    comF: clamp(0.08 + (def.height - 1.15) * 0.2, 0.06, 0.26),
    fw: def.drive === 'fwd' ? 0.6 : def.drive === 'rwd' ? 0.53 : 0.5,
    tc: def.drive === 'rwd' ? 2.0 : 1.6,
  };
}

/**
 * Collision hull (model space, y = 0 is the road) per body style: [halfX, y0, y1, halfZ, z] boxes.
 * Box 0 is the full-length body; its underside is raised above the bumper line so ramps and kerbs meet the
 * wheels first (approach / departure angle), the floor pan between the axles hangs lower.
 */
function hullShapes(def, yb) {
  const L = def.length, W = def.width, H = def.height;
  const hx = W / 2 - 0.03, hz = L / 2 - 0.05;
  const top = H - 0.04;
  const bumper = yb + 0.17;
  const pan = [hx - 0.04, yb, bumper, def.wheelBase / 2 + def.wheelRadius * 0.9, 0];
  const cab = (belt, halfZ, z, wx = 0.41) => [
    [hx, bumper, yb + (top - yb) * belt, hz, 0],
    pan,
    [W * wx, yb + (top - yb) * belt, top, L * halfZ, L * z],
  ];
  switch (def.body) {
    case 'hatch': return cab(0.5, 0.3, -0.07);
    case 'coupe': return cab(0.52, 0.2, -0.08);
    case 'muscle': return cab(0.52, 0.2, -0.1);
    case 'super': return cab(0.56, 0.2, -0.02);
    case 'rearcoupe': case 'reargt': return cab(0.55, 0.23, -0.07);
    case 'suv': return cab(0.52, 0.33, -0.07, 0.43);
    case 'pickup': return cab(0.5, 0.16, 0.07, 0.43);
    case 'van': return cab(0.45, 0.44, -0.03, 0.46);
    case 'truck': return [
      [hx, bumper, yb + (top - yb) * 0.34, hz, 0],
      pan,
      [W * 0.46, yb + (top - yb) * 0.34, top * 0.86, L * 0.15, L * 0.33],
      [hx, yb + (top - yb) * 0.34, top, L * 0.31, -L * 0.15],
    ];
    default: return cab(0.5, 0.25, -0.06);
  }
}

/** Seat cushion points (model space) — seat 0 is the driver (left-hand drive: +X). */
function seatLayout(def, yb) {
  const frontZ = { hatch: 0.02, sedan: 0, coupe: -0.06, muscle: -0.1, super: -0.02, rearcoupe: -0.02, reargt: -0.02, suv: 0, pickup: 0.06, van: 0.2, truck: 0.32 }[def.body] ?? 0;
  const x = def.width * 0.22;
  const y = yb + (def.body === 'truck' ? 0.75 : def.height > 1.7 ? 0.38 : 0.2);
  const zf = def.length * frontZ, zr = zf - def.length * 0.19;
  const seats = [[x, y, zf], [-x, y, zf]];
  for (let i = 2; i < (def.seats || 2); i++) seats.push([(i % 2 === 0 ? 1 : -1) * x, y, zr]);
  return { seats: seats.slice(0, Math.max(1, def.seats || 2)), doorX: def.width / 2 + 0.62, doorZ: zf };
}

function buildHandling(def) {
  const c = { ...BASE, ...(TYPES[def.id] || fallbackCharacter(def)) };
  const g = GRAVITY;
  const m = def.mass, L = def.wheelBase, R = def.wheelRadius, track = def.track;
  const vTop = def.topSpeed / 3.6;

  // --- mass properties -------------------------------------------------------------------------------
  const comY = R + (def.height - R) * c.comF;
  const comZ = (c.fw - 0.5) * L;                 // model-space z of the centre of mass (+ = forward)
  const aF = L * (1 - c.fw), aR = L * c.fw;      // CoM → axle distances
  const inertia = {
    x: m * (def.length * def.length + def.height * def.height) / 12 * c.pitchI,  // pitch (about local X = left)
    y: m * (def.length * def.length + def.width * def.width) / 12 * c.yawI,      // yaw
    z: m * (def.width * def.width + def.height * def.height) / 12 * c.rollI,     // roll (about local Z = forward)
  };

  // --- suspension ------------------------------------------------------------------------------------
  const mF = m * c.fw / 2, mR = m * (1 - c.fw) / 2;        // sprung mass per corner
  const kF = mF * (2 * Math.PI * c.fF) ** 2, kR = mR * (2 * Math.PI * c.fR) ** 2;
  const cF = 2 * c.zeta * Math.sqrt(kF * mF), cR = 2 * c.zeta * Math.sqrt(kR * mR);
  const arbTotal = c.arb * (kF + kR);
  const susp = {
    kF, kR,
    bumpF: cF * 0.85, reboundF: cF * 1.25, bumpR: cR * 0.85, reboundR: cR * 1.25,
    loadF: mF * g, loadR: mR * g,                           // static wheel loads (spring preload)
    up: c.up,
    droop: Math.min(c.droop, 0.92 * Math.min(mF * g / kF, mR * g / kR)),
    stopStart: c.up * 0.62, stopK: 4.5,                     // progressive bump stop (x spring rate)
    arbF: arbTotal * c.arbF, arbR: arbTotal * (1 - c.arbF),
    maxLoad: 11,                                            // force cap (x static load)
  };

  // --- tyres -----------------------------------------------------------------------------------------
  const latG = 0.9 + ((def.grip || 1) - 1) * 0.5;           // steady-state lateral g (9.81) target
  const muLat = latG * 9.81 / g * 1.05;
  const tyre = {
    muLat, longRatio: c.longRatio, rearGrip: c.rearGrip,
    sigmaY: Math.tan(c.peak * DEG) / TYRE_B,
    slide: c.slide, loadSens: c.ls,
    tc: Math.max(TYRE_B, c.tc), abs: Math.max(TYRE_B, c.abs), hb: c.hb,
    rollRes: 0.013,
  };

  // --- drivetrain ------------------------------------------------------------------------------------
  const rpmTop = 0.94;                                       // rpm at def.topSpeed in top gear
  const gears = buildGears(c.gears, c.v1 / 3.6, vTop / rpmTop, 0.8);
  const roll = tyre.rollRes * m * g;
  const tcEff = c.slide + (1 - c.slide) * Math.exp(-(tyre.tc - TYRE_B) * TYRE_FALL);
  const stallMax = 0.4;
  let power = m * 27.78 * 27.78 / (2 * c.t100) * 1.3;
  let drag = 0.4;
  const launch = {
    power, gears, curve: c.curve, stall: stallMax, shiftTime: c.shift + 0.05, mass: m, g,
    muLong: muLat * tyre.longRatio, tcEff, frontWeight: c.fw, comH: comY * (1 - c.pitchC), wheelBase: L,
    drive: def.drive, frontShare: c.frontShare, drag, roll, target: def.pedal ? vTop * 0.75 : 27.78,   // bicycles never see 100 km/h
  };
  const solveKey = JSON.stringify([launch, c.t100, vTop, rpmTop, c.gears, m]);
  const solved = HANDLING_TABLE[solveKey];
  if (solved && solved.length === 2 && Number.isFinite(solved[0]) && Number.isFinite(solved[1])) {
    power = launch.power = solved[0]; drag = launch.drag = solved[1];
  } else {
    for (let pass = 0; pass < 4; pass++) {
      let lo = def.pedal ? 100 : 5e3, hi = m * 520;                              // W; upper bound = 520 W/kg at the wheels
      for (let i = 0; i < 26; i++) {
        launch.power = (lo + hi) / 2;
        if (launchTime(launch) > c.t100) lo = launch.power; else hi = launch.power;
      }
      power = launch.power = (lo + hi) / 2;
      drag = Math.max(0.05, (power * torqueAt(rpmTop, c.curve) / gears[c.gears - 1] - roll) / (vTop * vTop));
      launch.drag = drag;
    }
  }
  handlingSolveLog[solveKey] = [power, drag];
  const drive = {
    type: def.drive,
    share: def.drive === 'fwd' ? [0.5, 0.5, 0, 0] : def.drive === 'rwd' ? [0, 0, 0.5, 0.5]
      : [c.frontShare / 2, c.frontShare / 2, (1 - c.frontShare) / 2, (1 - c.frontShare) / 2],
    gears, reverse: gears[0] * 0.8, power, curve: c.curve, shiftTime: c.shift,
    idle: RPM_IDLE, stall: stallMax, engineBrake: c.ebrake,
    spinGain: 5.5,                                           // wheel-spin surface speed (m/s) per unit of excess demand
  };

  // --- brakes / aero / steering / assists ---------------------------------------------------------------
  const brake = { force: m * Math.min(1.35 * muLat * tyre.longRatio * g, c.decel), bias: c.bias };
  const aero = { drag, down: c.down * m * g / (70 * 70) };
  const steer = {
    lock: c.lock * DEG, rateIn: c.steerIn, rateOut: c.steerOut, angRate: 4.5,
    aRef: muLat * g * 1.05,                                  // lateral acceleration the speed-sensitive lock aims for
    allow: c.allow * c.peak * DEG,
    counter: c.counter, counterDead: 3.5 * DEG, counterMax: 26 * DEG,
  };
  const assist = {
    yawDamp: c.yawDamp, spinGuard: c.spinGuard, guardAt: c.guardAt, hiStab: c.hiStab,
    rollC: c.rollC, pitchC: c.pitchC, air: c.air, hbTurn: c.hbTurn,
  };

  // --- chassis hull & seats ---------------------------------------------------------------------------
  const yb = Math.max(c.yb, c.up + 0.14);
  const shapes = hullShapes(def, yb).map(([hx, y0, y1, hz, z]) => ({
    half: [hx, (y1 - y0) / 2, hz],
    offset: [0, (y0 + y1) / 2 - comY, z - comZ],            // relative to the centre of mass
  }));
  const wheels = [
    [track / 2, R - comY, aF], [-track / 2, R - comY, aF],
    [track / 2, R - comY, -aR], [-track / 2, R - comY, -aR],
  ];

  return {
    id: def.id, mass: m, inertia, comY, comZ, aF, aR, wheelBase: L, track, radius: R,
    shapes, wheels, susp, tyre, drive, brake, aero, steer, assist,
    offroad: c.offroad, t100: c.t100, hullBottom: yb, powerToWeight: power / m,
    ...seatLayout(def, yb),
  };
}

export const handlingSolveLog = {};
const cache = new Map();
/** Handling data for a catalogue def (cached; read-only). */
export function getHandling(def) {
  let h = cache.get(def.id);
  if (!h) { h = buildHandling(def); cache.set(def.id, h); }
  return h;
}
