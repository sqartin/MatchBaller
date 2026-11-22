// Drivetrain maths shared by vehicleHandling.js (calibration) and vehiclePhysics.js (runtime):
// normalised engine torque curve, gear schedule and a 1D launch model used to solve the engine
// power that hits a 0-100 km/h target. Pure functions, no state, no allocations in torqueAt().
//
// API
//   RPM_IDLE                         normalised idle speed (rpm is 0..1, 1 = rev limiter)
//   torqueAt(x, curve) → 0..1        curve = { peak, low, high }: torque fraction at idle / at the limiter
//   buildGears(n, v1, vN, gamma)     redline road speed (m/s) of every forward gear, progressive spacing
//   upshiftAt(thr), downshiftAt(thr) automatic gearbox thresholds (normalised rpm) for a throttle 0..1
//   launchTime(p)                    seconds for 0 → p.target m/s with the 1D model (see vehicleHandling.js)

export const RPM_IDLE = 0.13;

/** Normalised engine torque (0..1) at normalised rpm x. Zero at / above the limiter. */
export function torqueAt(x, curve) {
  if (!(x < 1)) return 0;
  if (x < 0) x = 0;
  const pk = curve.peak;
  let t;
  if (x <= pk) { const u = (pk - x) / pk; t = 1 - (1 - curve.low) * u * u; }
  else { const u = (x - pk) / (1 - pk); t = 1 - (1 - curve.high) * u * u; }
  if (x > 0.975) t *= (1 - x) / 0.025; // soft cut into the limiter
  return t;
}

/** Redline speeds per gear: v1 … vN with wider steps low down (gamma < 1) like a real gearbox. */
export function buildGears(n, v1, vN, gamma = 0.8) {
  const out = new Array(n);
  const span = Math.log(vN / v1);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 1 : i / (n - 1);
    out[i] = v1 * Math.exp(span * Math.pow(t, gamma));
  }
  return out;
}

export const upshiftAt = (thr) => 0.5 + 0.44 * Math.pow(thr < 0 ? 0 : thr > 1 ? 1 : thr, 0.6);
export const downshiftAt = (thr) => 0.24 + 0.22 * (thr < 0 ? 0 : thr > 1 ? 1 : thr);

/**
 * 1D full-throttle launch: engine force through the gears, traction limit with weight transfer, drag.
 * p = { power, gears[], curve, stall, shiftTime, mass, g, muLong, tcEff, frontWeight, comH, wheelBase,
 *       drive, frontShare, drag, roll, target }
 * @returns seconds to reach p.target (m/s), or 99 when it never gets there.
 */
export function launchTime(p) {
  const dt = 1 / 120;
  const n = p.gears.length;
  let v = 0, t = 0, gear = 0, shift = 0, a = 0;
  const W = p.mass * p.g;
  while (v < p.target && t < 60) {
    const vg = p.gears[gear];
    const x = v / vg;
    let f = 0;
    if (shift > 0) shift -= dt;
    else f = p.power * torqueAt(Math.max(x, p.stall), p.curve) / vg;
    const transfer = p.mass * a * p.comH / p.wheelBase;
    const nf = Math.max(0, W * p.frontWeight - transfer);
    const nr = Math.max(0, W * (1 - p.frontWeight) + transfer);
    const mu = p.muLong * p.tcEff;
    let ft;
    if (p.drive === 'fwd') ft = Math.min(f, mu * nf);
    else if (p.drive === 'rwd') ft = Math.min(f, mu * nr);
    else ft = Math.min(f * p.frontShare, mu * nf) + Math.min(f * (1 - p.frontShare), mu * nr);
    a = (ft - p.drag * v * v - p.roll) / p.mass;
    v += a * dt; if (v < 0) v = 0;
    t += dt;
    if (shift <= 0 && gear < n - 1 && x >= 0.94) { gear++; shift = p.shiftTime; }
  }
  return v >= p.target ? t : 99;
}
