// Camera helpers shared by core/camera.js: pose container, boom collision probe, shake noise, portrait FOV.
//
//   makePose()                          → { pos: Vector3, quat: Quaternion, fov }
//   quatFromYawPitch(q, yaw, pitch)     camera quaternion looking along (sin yaw·cos pitch, sin pitch, cos yaw·cos pitch)
//   createBoomProbe(game)               → probe(pivot, back, right, want) → free boom length (0.05..want) against STATIC
//   shakeNoise(t, channel)              smooth pseudo-noise in -1..1 (no allocations, deterministic)
//   aspectFov(designFov, aspect)        vertical FOV that keeps the horizontal view usable on narrow / portrait screens
import * as THREE from 'three';
import { GROUPS } from './config.js';
import { DEG } from './util.js';

export const FOV_CAP = 88;          // never exceed this vertical FOV (deg)
const REF_ASPECT = 1.5;             // design FOVs are authored for this aspect or wider
const PORTRAIT_GAIN = 1.62;         // max tan(fov/2) boost on narrow screens

export function makePose() {
  return { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 60 };
}

const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
/** three.js cameras look down local −Z; game yaw 0 faces +Z, so the camera is turned by π. */
export function quatFromYawPitch(q, yaw, pitch) {
  _euler.set(pitch, yaw + Math.PI, 0, 'YXZ');
  return q.setFromEuler(_euler);
}

/** Vertical FOV (deg) for a design FOV at the current aspect. Landscape is untouched. */
export function aspectFov(fov, aspect) {
  if (!(aspect > 0) || aspect >= REF_ASPECT) return fov;
  const gain = Math.min(REF_ASPECT / aspect, PORTRAIT_GAIN);
  return Math.min(FOV_CAP, (2 * Math.atan(Math.tan(fov * DEG * 0.5) * gain)) / DEG);
}

/** Two detuned sines per channel: smooth, cheap, never in phase across channels. */
export function shakeNoise(t, channel) {
  const s = channel * 12.9898 + 1.7;
  return Math.sin(t * (41 + channel * 7.3) + s) * 0.62 + Math.sin(t * (67 + channel * 11.1) + s * 2.3) * 0.38;
}

// Whisker pattern in the plane across the boom: centre, both sides, above, below (metres).
const SIDE = 0.34, VERT = 0.26;
const WHISKERS = [0, 0, SIDE, 0, -SIDE, 0, 0, VERT, 0, -VERT];
const SKIN = 0.24;                  // keep this far in front of whatever the boom hits
const REACH = 0.32;                 // probe a little beyond the camera so the near plane never touches a wall
const THIN = 0.42;                  // static bodies narrower than this (poles, trunks) do not pull the camera in

function isThin(body) {
  const shape = body && body.shapes && body.shapes.length === 1 ? body.shapes[0] : null;
  if (!shape) return false;
  if (shape.halfExtents) return Math.min(shape.halfExtents.x, shape.halfExtents.z) < THIN;
  if (typeof shape.radiusTop === 'number') return Math.max(shape.radiusTop, shape.radiusBottom || 0) < THIN;
  return false;
}

/**
 * Sphere-cast approximation for the camera boom: five rays fan out from the pivot to a small cross around the
 * wanted camera position. Returns how far the camera may sit from the pivot along `back`.
 */
export function createBoomProbe(game) {
  const to = new THREE.Vector3();
  const opts = { mask: GROUPS.STATIC, ignoreBody: null };
  return function probe(pivot, back, right, want) {
    const physics = game.physics;
    if (!physics || typeof physics.raycast !== 'function' || !(want > 0)) return want > 0 ? want : 0.05;
    const reach = want + REACH;
    let allowed = want;
    for (let i = 0; i < WHISKERS.length; i += 2) {
      const ox = WHISKERS[i], oy = WHISKERS[i + 1];
      to.set(pivot.x + back.x * reach + right.x * ox, pivot.y + back.y * reach + oy, pivot.z + back.z * reach + right.z * ox);
      opts.ignoreBody = null;
      let hit = physics.raycast(pivot, to, opts);
      if (hit && isThin(hit.body)) { opts.ignoreBody = hit.body; hit = physics.raycast(pivot, to, opts); }
      if (!hit) continue;
      const len = Math.sqrt(reach * reach + ox * ox + oy * oy);
      const along = (hit.distance / len) * reach - SKIN;
      if (along < allowed) allowed = along;
    }
    opts.ignoreBody = null;
    return allowed < 0.05 ? 0.05 : allowed;
  };
}
