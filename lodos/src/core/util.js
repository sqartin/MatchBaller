// Small math helpers shared by every module. No allocations in hot paths.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (a === b ? 0 : (v - a) / (b - a));
export const remap = (v, a, b, c, d) => c + (d - c) * clamp01(invLerp(a, b, v));
export const smoothstep = (a, b, v) => { const t = clamp01(invLerp(a, b, v)); return t * t * (3 - 2 * t); };
/** Frame-rate independent exponential smoothing. lambda ~ 1/timeConstant. */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);
export const moveToward = (a, b, maxDelta) => (Math.abs(b - a) <= maxDelta ? b : a + Math.sign(b - a) * maxDelta);
/** Wrap angle to (-PI, PI]. */
export const wrapAngle = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const angleDelta = (from, to) => wrapAngle(to - from);
export const dampAngle = (a, b, lambda, dt) => a + angleDelta(a, b) * (1 - Math.exp(-lambda * dt));
/** Convention: yaw 0 faces +Z; forward = (sin yaw, 0, cos yaw). */
export const yawToDir = (yaw, out) => { out.x = Math.sin(yaw); out.y = 0; out.z = Math.cos(yaw); return out; };
export const dirToYaw = (x, z) => Math.atan2(x, z);
export const dist2D = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const distSq2D = (ax, az, bx, bz) => { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; };
export const kmh = (ms) => ms * 3.6;
export const ms = (kmhV) => kmhV / 3.6;
/** Format money the Turkish way: 12.500 ₺ */
export const formatMoney = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
export const formatTime = (sec) => { sec = Math.max(0, Math.ceil(sec)); const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${s < 10 ? '0' : ''}${s}`; };
