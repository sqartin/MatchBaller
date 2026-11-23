// fx/tracers — bullet streaks. A tracer is a short-lived stretched additive quad that flies from the muzzle to
// the hit point; it lives in the additive particle batch (no extra draw call, pooled by the particle ring).
//
//   createTracers(spawnStreak) → tracer(from, to, color?)
//   spawnStreak(x, y, z, dirX, dirY, dirZ, speed, life, halfLength, width, r, g, b) is provided by fx/particles.js.
import * as THREE from 'three';

const SPEED = 260;             // m/s — fast enough to read as a bullet, slow enough to be seen for a few frames
const MAX_LENGTH = 7;          // metres
const MIN_LIFE = 0.05;         // seconds: even point-blank shots show a streak for three frames
const WIDTH = 0.055;
const GAIN = 4.5;              // HDR boost applied to a caller-supplied colour

const _c = new THREE.Color();

export function createTracers(spawnStreak) {
  return function tracer(from, to, color) {
    if (!from || !to) return;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(dist > 0.3) || dist > 5000) return;                 // also rejects NaN
    const ix = dx / dist, iy = dy / dist, iz = dz / dist;
    const length = Math.min(MAX_LENGTH, dist * 0.6);
    const travel = dist - length;
    const life = Math.max(MIN_LIFE, travel / SPEED);
    const speed = travel / life;
    const h = length * 0.5;
    let r = 5.5, g = 4.0, b = 1.7;
    if (color !== undefined && color !== null) {
      _c.set(color);
      r = _c.r * GAIN + 0.4; g = _c.g * GAIN + 0.4; b = _c.b * GAIN + 0.4;
    }
    spawnStreak(from.x + ix * h, from.y + iy * h, from.z + iz * h, ix, iy, iz, speed, life, h, WIDTH, r, g, b);
  };
}
