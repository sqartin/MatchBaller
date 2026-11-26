// Parachute for gameplay/gear.js: freefall (skydive) → canopy → landing, plus the models (ram-air canopy with cells,
// lines and risers; the pack on the back). Not a system: gear.js drives it.
//
//   createParachute(game, H0) → para {
//     state               'none' | 'fall' (freefall, belly to earth) | 'open' (canopy: deploying, then gliding)
//     deploy              0..1 opening progress
//     withChute           the freefall started with a parachute on the back (else it ends in a crash)
//     startFall(ch, chute)  put the character into freefall (the motor takes over its fixed step)
//     open()              pull the cord (only in 'fall' with a parachute) → true
//     cancel(ch)          drop out of any state at once (death, vehicle, respawn); the canopy collapses where it is
//     ctl                 { x: steer −1..1 (+ right), y: −1..1 (+ = dive / speed up), flare: bool }  written by gear.js
//     motor               { fixed(ch, h, body) } for character.gearMotor
//     pose                character.gearPose object (freefall / chute)
//     update(dt, ch)      visuals (canopy follows the harness, collapse / despawn), pack visibility
//     setPack(ch, on)     the parachute pack on the character's back
//     onLand              fn(kind 'ground'|'water'|'crash', impact) set by gear.js
//     dispose()
//   }
// Freefall: terminal speed ~46 m/s belly-to-earth, ~72 m/s head-down (stick forward = dive: arms swept back, faster and
// more forward drift; stick back = flatter, slower), stick left / right turns (roll + heading). Without a parachute the
// motor lets go a few metres above the ground and the ordinary fall damage of characters.js kills (a crash), water is
// survived (swim). Canopy: opening shock over ~1.2 s down to ~5 m/s sink, 8.5 m/s forward glide (wind drift from
// sky.wind), stick left / right = toggles (turning sinks faster), stick forward = faster / steeper, stick back (or the
// flare) = brakes: slower forward and sink for ~2 s, held longer it stalls. Touchdown: soft landing (anim compression,
// small damage only above 7.5 m/s), the canopy overflies the pilot, collapses to the ground and fades out; into the sea
// = swim, the canopy settles on the water.
import * as THREE from 'three';
import { GRAVITY, GROUPS } from '../core/config.js';
import { BONE } from '../entities/characterModel.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);

const SPAN = 7.6, CHORD = 2.75, CELLS = 9, LINE_H = 4.5;
const DEPLOY_TIME = 1.25;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _from = new THREE.Vector3(), _to = new THREE.Vector3();
const RAY = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.PROP };

// --------------------------------------------------------------------------------------------- models
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const PAL = { teal: lin(0x1d6f78), bone: lin(0xece5d8), brass: lin(0xe2a640), seam: lin(0x3a3631), sea: lin(0x2fae9f) };
const CELL_COL = [PAL.teal, PAL.bone, PAL.sea, PAL.bone, PAL.brass, PAL.bone, PAL.sea, PAL.bone, PAL.teal];

/** Ram-air canopy (+ lines to the harness at (0, −LINE_H, 0)) in the canopy frame: x span (+ left), z chord (+ front). */
function buildCanopy(lo) {
  const nu = CELLS * (lo ? 2 : 4), nv = lo ? 5 : 10;
  const half = 0.56, Ra = SPAN / (2 * Math.sin(half));
  const P = [], N = [], Cl = [], I = [];
  const top = (u, v) => {
    const cell = u * CELLS, f = cell - Math.floor(cell);
    const infl = 0.07 * Math.sin(Math.PI * f) * (1 - 0.6 * v);
    return 1.35 * Math.sqrt(v) * Math.pow(1 - v, 1.45) * 0.36 + infl;
  };
  const bot = (u, v) => -0.06 * Math.sin(Math.PI * v) - 0.02 * Math.sin(Math.PI * ((u * CELLS) % 1)) * Math.sin(Math.PI * v);
  const colAt = (k, shade) => {
    const per = lo ? 2 : 4, c = Math.min(CELLS - 1, Math.floor(k / per));
    const base = k % per === 0 && k > 0 && k < nu ? PAL.seam : CELL_COL[c];
    return [base[0] * shade, base[1] * shade, base[2] * shade];
  };
  const surf = (side) => {
    const start = P.length / 3;
    for (let k = 0; k <= nu; k++) {
      const u = k / nu, ph = (u - 0.5) * 2 * half, sn = Math.sin(ph), cs = Math.cos(ph);
      const ax = -Ra * sn, ay = Ra * (cs - 1);                  // arc point (x + = left: u = 0 is the right tip)
      const nx = -sn, ny = cs;                                   // outward
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, z = CHORD * 0.42 - v * CHORD;
        const off = side > 0 ? top(u, v) : bot(u, v);
        P.push(ax + nx * off, ay + ny * off, z);
        N.push(nx * side, ny * side, 0);
        const c = colAt(k, side > 0 ? 1 : 0.62);
        Cl.push(c[0], c[1], c[2]);
      }
    }
    for (let k = 0; k < nu; k++) for (let j = 0; j < nv; j++) {
      const a = start + k * (nv + 1) + j, b = a + nv + 1;
      if (side > 0) I.push(a, b, a + 1, b, b + 1, a + 1); else I.push(a, a + 1, b, b, a + 1, b + 1);
    }
    return start;
  };
  const sTop = surf(1), sBot = surf(-1);
  // tip ribs (close the two ends)
  for (const k of [0, nu]) {
    for (let j = 0; j < nv; j++) {
      const a = sTop + k * (nv + 1) + j, b = sBot + k * (nv + 1) + j;
      I.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(Cl, 3));
  g.setIndex(I);
  g.computeBoundingSphere();
  // suspension lines: A..D rows on the ribs → the two risers; brake lines from the trailing edge
  const L = [];
  const riser = (x) => [x > 0 ? 0.2 : -0.2, -LINE_H + 0.45, 0.05];
  const rows = lo ? [0.1, 0.6] : [0.08, 0.3, 0.55, 0.82];
  for (let r = 0; r <= CELLS; r += lo ? 3 : 1) {
    const u = r / CELLS, ph = (u - 0.5) * 2 * half;
    const ax = -Ra * Math.sin(ph), ay = Ra * (Math.cos(ph) - 1);
    if (Math.abs(ax) < 0.05) continue;
    const R0 = riser(ax);
    for (const v of rows) { const z = CHORD * 0.42 - v * CHORD; L.push(ax, ay - 0.03, z, R0[0], R0[1], R0[2]); }
    if (!lo && (r === 0 || r === CELLS || r === 2 || r === CELLS - 2)) L.push(ax, ay, CHORD * 0.42 - CHORD, R0[0], R0[1], R0[2] - 0.1);
  }
  for (const s of [1, -1]) L.push(s * 0.2, -LINE_H + 0.45, 0.05, s * 0.17, -LINE_H, 0.0);       // risers to the harness
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(L, 3));
  return { g, lg };
}

/** Parachute pack (container + brass ripcord handle) in the chest bone frame (back = −Z). */
function buildPack() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.13), new THREE.MeshStandardMaterial({ color: 0x1d5d64, roughness: 0.85 }));
  const flap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.03), new THREE.MeshStandardMaterial({ color: 0x14191d, roughness: 0.9 }));
  flap.position.set(0, 0.16, -0.07);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 4, 10), new THREE.MeshStandardMaterial({ color: 0xe2a640, metalness: 0.8, roughness: 0.35 }));
  handle.position.set(-0.13, -0.18, 0.02); handle.rotation.y = Math.PI / 2;
  const straps = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.3), flap.material);
  straps.position.set(0, -0.12, 0.08);
  g.add(shell, flap, handle, straps);
  g.position.set(0, 0.0, -0.18);
  for (const m of g.children) { m.castShadow = true; }
  return g;
}

export function createParachute(game, H0) {
  const ctl = { x: 0, y: 0, flare: false };
  const pose = { name: 'freefall', dive: 0, turn: 0, flail: 0, steer: 0, flare: 0, swing: 0, deploy: 0 };
  let state = 'none', withChute = false, heading = 0, deployT = 0, flareT = 0, flareK = 0, steerS = 0, swing = 0, swingV = 0;
  let canopy = null, canopyMat = null, lineMat = null, lines = null, canopyGroup = null, pack = null, packChar = null;
  let collapse = null;      // { t, vx, vz, y0, gy, water }
  let onLand = null;
  const harness = new THREE.Vector3();

  function ensureCanopy() {
    if (canopyGroup) return;
    const lo = game.quality && (game.quality.name === 'potato' || game.quality.name === 'low');
    const { g, lg } = buildCanopy(lo);
    canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.82, metalness: 0, transparent: false });
    lineMat = new THREE.LineBasicMaterial({ color: 0x2a2724, transparent: true, opacity: 0.85 });
    canopy = new THREE.Mesh(g, canopyMat); canopy.castShadow = true; canopy.name = 'parachute-canopy';
    lines = new THREE.LineSegments(lg, lineMat); lines.name = 'parachute-lines';
    canopyGroup = new THREE.Group(); canopyGroup.name = 'parachute';
    canopyGroup.add(canopy, lines);
    canopyGroup.visible = false;
    game.scene.add(canopyGroup);
  }

  function setPack(ch, on) {
    const bone = ch && ch.model && ch.model.bones ? ch.model.bones[BONE.CHEST] : null;
    if (on && bone) {
      if (!pack) pack = buildPack();
      if (packChar !== ch || pack.parent !== bone) { bone.add(pack); packChar = ch; }
      pack.visible = true;
    } else if (pack) { pack.visible = false; }
  }

  function startCollapse(ch, water) {
    if (!canopyGroup || !canopyGroup.visible) return;
    const p = canopyGroup.position;
    const w = game.world;
    let gy = water ? -0.5 : num(typeof w.heightAt === 'function' ? w.heightAt(p.x, p.z) : 0);
    // the canopy drops onto whatever is under it (roof, deck): a short ray
    _from.set(p.x, p.y, p.z); _to.set(p.x, p.y - 40, p.z);
    const hit = game.physics.raycast(_from, _to, RAY);
    if (hit) gy = Math.max(gy, hit.point.y);
    collapse = { t: 0, vx: Math.sin(heading) * 3.2, vz: Math.cos(heading) * 3.2, gy: gy + 0.15, water: !!water };
  }

  function endMotor(ch) {
    if (ch && ch.gearMotor === motor) ch.gearMotor = null;
    if (ch && (ch.gearPose === pose)) ch.gearPose = null;
  }

  // --------------------------------------------------------------------------------------------- motor
  const chars = () => game.characters;
  function groundGap(b, look) {
    const p = b.position;
    _from.set(p.x, p.y, p.z); _to.set(p.x, p.y - H0 - look, p.z);
    const hit = game.physics.raycast(_from, _to, RAY);
    return hit ? hit.distance - H0 : Infinity;
  }
  function inSea(b) {
    const cs = chars(), p = b.position;
    if (!cs || typeof cs.waterColumn !== 'function') return false;
    return p.y - H0 < num(cs.seaLevel, -0.5) + 0.25 && num(cs.waterColumn(p.x, p.z)) > 1.2;
  }

  const motor = {
    fixed(ch, h, b) {
      const v = b.velocity;
      if (state === 'none') { endMotor(ch); return false; }
      // ---- water (both states): let the swim controller take the body
      if (inSea(b)) {
        v.y = Math.max(v.y, state === 'open' ? -3 : -9); v.x *= 0.5; v.z *= 0.5;
        ch.resetFall();
        const was = state; state = 'none'; endMotor(ch);
        if (was === 'open') startCollapse(ch, true);
        if (onLand) onLand('water', -v.y);
        return false;
      }
      if (state === 'fall') {
        const turn = clamp(ctl.x, -1, 1), dive = clamp(ctl.y, 0, 1), brake = clamp(-ctl.y, 0, 1);
        heading += turn * 1.45 * h;
        const vt = 46 + 26 * dive - 7 * brake;
        let vy = v.y;
        if (vy < 0) vy += -GRAVITY * (1 - (vy * vy) / (vt * vt)) * h; else vy -= GRAVITY * h;
        if (vy < -vt * 1.6) vy = -vt * 1.6;
        const fwd = 2.5 + 15 * dive - 2 * brake, sx = Math.sin(heading), sz = Math.cos(heading);
        let dvx = sx * fwd - v.x, dvz = sz * fwd - v.z;
        const dl = Math.hypot(dvx, dvz), mx = 6 * h;
        if (dl > mx) { dvx *= mx / dl; dvz *= mx / dl; }
        v.x += dvx; v.z += dvz;
        // the ground is right there: no parachute (or too late) → let go, the ordinary landing decides (crash)
        const gap = groundGap(b, 2 + Math.max(0, -vy) * h * 3);
        if (gap < Math.max(0.8, -vy * h * 2.5)) {
          v.y = Math.max(vy, -30);
          state = 'none'; endMotor(ch);
          if (onLand) onLand('crash', -vy);
          return false;
        }
        v.y = vy + GRAVITY * h;              // physics adds gravity in the step
        ch.yaw = heading; ch.onGround = false;
        return true;
      }
      // ---- canopy
      deployT += h;
      const dep = clamp(deployT / DEPLOY_TIME, 0, 1);
      const steer = clamp(ctl.x, -1, 1), acc = clamp(ctl.y, 0, 1);
      const flaring = ctl.flare || ctl.y < -0.35;
      flareT = flaring ? flareT + h : 0;
      flareK += ((flaring ? 1 : 0) - flareK) * Math.min(1, h * 3.5);
      steerS += (steer - steerS) * Math.min(1, h * 4);
      heading += steerS * 0.95 * h * dep;
      const stall = flareT > 2.4 ? 1 : 0;
      const fwd = (8.5 + 3 * acc - 5 * flareK) * (stall ? 0.4 : 1);
      const sink = 4.7 + 2 * acc + 2.4 * Math.abs(steerS) - 2.9 * flareK + 5.5 * stall;
      const sky = game.sky, wind = sky && sky.wind && !sky.isStub ? sky.wind : null;
      const wx = wind ? num(wind.x) * 0.35 : 0, wz = wind ? num(wind.z) * 0.35 : 0;
      const sx = Math.sin(heading), sz = Math.cos(heading);
      let dvx = sx * fwd + wx - v.x, dvz = sz * fwd + wz - v.z;
      const dl = Math.hypot(dvx, dvz), mx = (dep < 1 ? 22 : 4.5) * h;
      if (dl > mx) { dvx *= mx / dl; dvz *= mx / dl; }
      v.x += dvx; v.z += dvz;
      let vy = v.y;
      const lim = (dep < 1 ? 34 + 10 * dep : 5) * h;
      vy += clamp(-sink - vy, -lim, lim);
      // touchdown
      const gap = groundGap(b, 1.5 + Math.max(0, -vy) * h * 2);
      if (gap <= 0.1 + Math.max(0, -vy) * h) {
        const impact = Math.max(0, -vy);
        v.y = 0; v.x *= 0.35; v.z *= 0.35;
        ch.resetFall();
        if (ch.anim && typeof ch.anim.land === 'function') ch.anim.land(impact * 0.8);
        if (impact > 7.5 && typeof ch.takeDamage === 'function') ch.takeDamage((impact - 7.5) * 6, { type: 'fall' });
        state = 'none'; endMotor(ch);
        startCollapse(ch, false);
        if (onLand) onLand('ground', impact);
        return false;
      }
      v.y = vy + GRAVITY * h;
      ch.yaw = heading; ch.onGround = false;
      return true;
    },
  };

  // --------------------------------------------------------------------------------------------- visuals
  function placeCanopy(ch, dt) {
    const dep = clamp(deployT / DEPLOY_TIME, 0, 1), e = sstep(0, 1, dep);
    // pendulum swing (pitch) from accelerations: flare / speed-up rock the pilot under the wing
    const target = (flareK * 0.35 - clamp(ctl.y, 0, 1) * 0.12);
    swingV += ((target - swing) * 9 - swingV * 2.6) * dt; swing += swingV * dt;
    pose.swing = swing;
    harness.set(ch.position.x, ch.position.y + 1.42, ch.position.z);
    const bank = -steerS * 0.42 * dep, pitch = -0.12 + swing * 0.5;
    _e.set(pitch, heading, bank); _q.setFromEuler(_e);
    canopyGroup.quaternion.copy(_q);
    const s = 0.12 + 0.88 * e;
    canopyGroup.scale.set(0.18 + 0.82 * sstep(0.25, 1, dep), 0.35 + 0.65 * e, 0.45 + 0.55 * e);
    _v.set(0, LINE_H * s - 0.1, 0.1 * s).applyQuaternion(_q);
    canopyGroup.position.copy(harness).add(_v);
    lines.visible = dep > 0.12;
  }

  function updateCollapse(dt) {
    const c = collapse;
    c.t += dt;
    const k = Math.exp(-1.6 * dt);
    c.vx *= k; c.vz *= k;
    const g = canopyGroup;
    g.position.x += c.vx * dt; g.position.z += c.vz * dt;
    g.position.y += (c.gy + 0.3 - g.position.y) * Math.min(1, dt * (c.water ? 1.6 : 2.4));
    // deflating: the arc and the cells flatten, the wing settles level onto the ground / water, bunching up a little
    const k2 = Math.min(1, dt * 2.2);
    g.scale.y += (0.12 - g.scale.y) * k2;
    g.scale.x += (0.78 - g.scale.x) * Math.min(1, dt * 1.2);
    g.scale.z += (0.85 - g.scale.z) * Math.min(1, dt * 1.2);
    _e.setFromQuaternion(g.quaternion, 'YXZ');
    _e.x *= Math.exp(-2.5 * dt); _e.z *= Math.exp(-2.5 * dt);
    g.quaternion.setFromEuler(_e);
    lines.visible = c.t < 0.5;
    if (c.t > 2.6) {
      if (!canopyMat.transparent) { canopyMat.transparent = true; canopyMat.depthWrite = false; canopyMat.needsUpdate = true; }
      canopyMat.opacity = clamp(1 - (c.t - 2.6) / 1.6, 0, 1);
    }
    if (c.t > 4.3) {
      g.visible = false; collapse = null;
      canopyMat.opacity = 1; canopyMat.transparent = false; canopyMat.depthWrite = true; canopyMat.needsUpdate = true;
    }
  }

  return {
    ctl, pose, motor,
    get state() { return state; },
    get deploy() { return clamp(deployT / DEPLOY_TIME, 0, 1); },
    get withChute() { return withChute; },
    get heading() { return heading; },
    set onLand(fn) { onLand = fn; },
    setPack,

    startFall(ch, chute) {
      if (!ch || !ch.body) return false;
      state = 'fall'; withChute = !!chute; heading = num(ch.yaw); deployT = 0; flareT = 0; flareK = 0; steerS = 0;
      pose.name = 'freefall'; pose.flail = chute ? 0 : 1; pose.dive = 0; pose.turn = 0;
      ch.gearMotor = motor; ch.gearPose = pose;
      return true;
    },
    open() {
      if (state !== 'fall' || !withChute) return false;
      ensureCanopy();
      if (collapse) { collapse = null; }
      state = 'open'; deployT = 0; flareT = 0; flareK = 0; steerS = 0; swing = 0.4; swingV = 0;
      canopyMat.opacity = 1; canopyMat.transparent = false; canopyMat.depthWrite = true; canopyMat.needsUpdate = true;
      canopyGroup.visible = true;
      pose.name = 'chute'; pose.deploy = 0; pose.steer = 0; pose.flare = 0;
      withChute = false;              // the parachute is used up
      return true;
    },
    cancel(ch) {
      const was = state;
      state = 'none';
      endMotor(ch);
      if (was === 'open') startCollapse(ch, false);
    },
    update(dt, ch) {
      if (state === 'fall') {
        pose.dive += (clamp(ctl.y, 0, 1) - pose.dive) * Math.min(1, dt * 4);
        pose.turn += (clamp(ctl.x, -1, 1) - pose.turn) * Math.min(1, dt * 5);
      } else if (state === 'open' && ch) {
        pose.deploy = clamp(deployT / DEPLOY_TIME, 0, 1);
        pose.steer = steerS; pose.flare = flareK;
        if (canopyGroup) placeCanopy(ch, dt);
      }
      if (collapse && canopyGroup) updateCollapse(dt);
    },
    dispose() {
      if (canopyGroup) {
        canopyGroup.removeFromParent();
        canopy.geometry.dispose(); lines.geometry.dispose(); canopyMat.dispose(); lineMat.dispose();
      }
      if (pack) {
        pack.removeFromParent();
        pack.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
      }
      canopyGroup = null; pack = null;
    },
  };
}

/** A parachute pack model (Group, own geometry / materials) for pickups. */
export const createPackModel = () => buildPack();
