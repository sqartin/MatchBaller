// eventKit — shared pieces of the side events (gameplay/jobs.js, races.js, stadium.js):
//   createPath(points, { loop, step }) → Path      dense polyline (resampled every `step` m) with cumulative length;
//       path.nearest(x, z, hint) → index (windowed search around hint, full search when hint < 0)
//       path.pointAt(s, out) → out {x, z, yaw}        s in metres (wraps on loops)
//   TrackDriver   off-road AI that writes vehicle.controls: follows a Path (pure pursuit + curvature speed profile,
//                 stuck → reverse) or rams a target (derby). Works for cars, bikes and boats. speedScale = rubber band.
//                 opts.others = array of the other event vehicles (read live, may grow): a slower / stopped one in the
//                 lane ahead is passed on the side with more room (keeps a side for a while), and after a stuck
//                 reverse the next attempt swings out to alternating sides — a grid slot behind a car that does not
//                 move (the player still at the line) no longer pins the AI against its bumper.
//   createCourseRings(game) → { set(points, color), clear(), dispose() }   every upcoming checkpoint as a glowing ground
//                 ring: ONE InstancedMesh (one draw call) shared by all events
//   createFlags(game) → { add(x, z, kind), clear(), dispose() }           race-start flags (pole + chequered flag):
//                 one InstancedMesh, one draw call for all of them
//   fmtTime(sec) "1:05.32", lira(n) "1.250 ₺", ordinal(n) "1." / placeWord(n) "BİRİNCİ"
//   groundY(game, x, z), lanePoint(game, x, z) → {x, z, yaw, width} | null (nearest road, travel heading)
import * as THREE from 'three';

const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;
const wrapA = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };

export function fmtTime(sec) {
  sec = Math.max(0, num(sec));
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}
export const lira = (n) => `${Math.round(num(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
export const ordinal = (n) => `${n}.`;
const PLACE_WORDS = ['BİRİNCİ', 'İKİNCİ', 'ÜÇÜNCÜ', 'DÖRDÜNCÜ', 'BEŞİNCİ', 'ALTINCI', 'YEDİNCİ', 'SEKİZİNCİ'];
export const placeWord = (n) => PLACE_WORDS[n - 1] || `${n}.`;

export function groundY(game, x, z) {
  const w = game.world;
  if (!w || w.isStub) return 0;
  try { const f = w.surfaceY || w.heightAt; return num(typeof f === 'function' ? f.call(w, x, z) : 0); } catch (e) { return 0; }
}
export function lanePoint(game, x, z, maxDist = 120) {
  const nav = game.world && game.world.nav;
  if (!nav || typeof nav.nearestRoad !== 'function') return null;
  const r = nav.nearestRoad(x, z, maxDist);
  if (!r) return null;
  return { x: r.x, z: r.z, yaw: r.yaw, width: num(r.edge && r.edge.width, 8) };
}

// ------------------------------------------------------------------------------------------------ path
export function createPath(points, o = {}) {
  const loop = !!o.loop, step = num(o.step, 4);
  const xs = [], zs = [];
  const n0 = points.length;
  const segs = loop ? n0 : n0 - 1;
  for (let i = 0; i < segs; i++) {
    const a = points[i], b = points[(i + 1) % n0];
    const d = Math.hypot(b.x - a.x, b.z - a.z), k = Math.max(1, Math.ceil(d / step));
    for (let j = 0; j < k; j++) { xs.push(a.x + (b.x - a.x) * j / k); zs.push(a.z + (b.z - a.z) * j / k); }
  }
  if (!loop && n0) { xs.push(points[n0 - 1].x); zs.push(points[n0 - 1].z); }
  const n = xs.length;
  const x = new Float32Array(xs), z = new Float32Array(zs), cum = new Float32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const a = i - 1, b = i % n;
    cum[i] = cum[i - 1] + (i < n || loop ? Math.hypot(x[b] - x[a], z[b] - z[a]) : 0);
  }
  const length = loop ? cum[n] : cum[n - 1];
  const path = {
    x, z, n, cum, loop, length,
    nearest(px, pz, hint = -1) {
      let best = 0, bd = Infinity;
      if (hint < 0 || hint >= n) { for (let i = 0; i < n; i++) { const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2; if (d < bd) { bd = d; best = i; } } return best; }
      for (let k = -6; k <= 24; k++) {
        let i = hint + k;
        if (loop) i = ((i % n) + n) % n; else if (i < 0 || i >= n) continue;
        const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    },
    pointAt(s, out) {
      if (loop) s = ((s % length) + length) % length; else s = clamp(s, 0, length);
      let lo = 0, hi = n - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= s) lo = m; else hi = m - 1; }
      const a = lo, b = loop ? (lo + 1) % n : Math.min(lo + 1, n - 1);
      const segL = Math.max(1e-3, cum[lo + 1] - cum[lo]), t = clamp((s - cum[lo]) / segL, 0, 1);
      out.x = x[a] + (x[b] - x[a]) * t; out.z = z[a] + (z[b] - z[a]) * t;
      out.yaw = Math.atan2(x[b] - x[a], z[b] - z[a]);
      return out;
    },
  };
  return path;
}

// ------------------------------------------------------------------------------------------------ AI driver
const _p = { x: 0, z: 0, yaw: 0 };
export class TrackDriver {
  /** opts: { skill 0..1, top (m/s), boat, bike } */
  constructor(vehicle, path, opts = {}) {
    this.vehicle = vehicle; this.path = path;
    this.skill = clamp(num(opts.skill, 0.7), 0, 1);
    const def = vehicle.def || {};
    this.top = num(opts.top, num(def.topSpeed, 160) / 3.6) * (0.72 + 0.24 * this.skill);
    this.boat = def.kind === 'boat'; this.bike = def.kind === 'bike';
    this.grip = num(def.grip, 1) * (this.boat ? 0.55 : this.bike ? 0.8 : 1);
    this.idx = -1; this.speedScale = 1; this.active = false; this.target = null; this.mode = 'path';
    this.stuckT = 0; this.revT = 0; this.wobble = (vehicle.id || 1) * 1.37; this.laneOff = num(opts.laneOffset, 0);
    this.others = Array.isArray(opts.others) ? opts.others : null;
    this.dodgeT = 0; this.dodgeSide = (vehicle.id | 0) % 2 ? 1 : -1; this.unstuckT = 0;
  }
  start() { this.active = true; if (this.vehicle.mode !== 'physics' && this.vehicle.setMode) this.vehicle.setMode('physics'); this.vehicle.engineOn = true; }
  stop() { this.active = false; const c = this.vehicle.controls; if (c) { c.throttle = 0; c.brake = 1; c.steer = 0; c.handbrake = false; } }
  ram(target) { this.mode = 'ram'; this.target = target; }
  update(dt) {
    const v = this.vehicle, c = v.controls;
    if (!c) return;
    if (!this.active || v.alive === false) { c.throttle = 0; c.brake = 1; c.steer = 0; return; }
    const px = v.position.x, pz = v.position.z, sp = num(v.speed), asp = Math.abs(sp);
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    let tx, tz, vt;
    if (this.mode === 'ram' && this.target && this.target.position) {
      const t = this.target, tv = t.velocity;
      const lead = clamp(Math.hypot(t.position.x - px, t.position.z - pz) / Math.max(6, asp), 0, 1.2);
      tx = t.position.x + (tv ? tv.x * lead : 0); tz = t.position.z + (tv ? tv.z * lead : 0);
      vt = this.top * 0.7 * this.speedScale;
    } else {
      const P = this.path;
      this.idx = P.nearest(px, pz, this.idx);
      const s = P.cum[this.idx];
      const look = 5 + asp * (this.boat ? 0.95 : 0.6);
      P.pointAt(s + look, _p);
      tx = _p.x; tz = _p.z;
      if (this.laneOff) { tx += -Math.cos(_p.yaw) * this.laneOff; tz += Math.sin(_p.yaw) * this.laneOff; }
      // curvature ahead → corner speed
      let turn = 0;
      const y0 = _p.yaw, stepD = 6 + asp * 0.35;
      for (let k = 1; k <= 4; k++) { P.pointAt(s + look + k * stepD, _p); turn = Math.max(turn, Math.abs(wrapA(_p.yaw - y0))); }
      const aLat = 7.5 * this.grip * (0.72 + 0.3 * this.skill);
      const vCorner = Math.sqrt(aLat * (look + 4 * stepD) / Math.max(0.05, turn));
      vt = Math.min(this.top, vCorner) * this.speedScale;
      // traffic ahead (other event vehicles): swing out past a slower / stopped one
      if (this.others && !this.boat) {
        const reach = 6 + asp * 0.9, half = this.bike ? 1.6 : 2.6;
        let near = Infinity, nearLat = 0, nearSp = 0;
        for (let i = 0; i < this.others.length; i++) {
          const o = this.others[i];
          if (!o || o === v || o.alive === false || !o.position) continue;
          const ox = o.position.x - px, oz = o.position.z - pz;
          const lo = ox * fx + oz * fz;
          if (lo < 0.5 || lo > reach || lo >= near) continue;
          const la = ox * -fz + oz * fx;
          if (la > half || la < -half) continue;
          const ov = o.velocity, os = ov ? ov.x * fx + ov.z * fz : 0;
          if (os > sp - 1 && os > 2) continue;              // pulling away as fast as we go: just follow
          near = lo; nearLat = la; nearSp = os;
        }
        if (near < Infinity) {
          if (this.dodgeT <= 0) this.dodgeSide = nearLat > 0.3 ? -1 : nearLat < -0.3 ? 1 : this.dodgeSide;
          this.dodgeT = 1.2;
          // nose against a car that does not move: back off first (pushing it along helps nobody), else ease off
          if (near < 6.5 && nearLat < 1.9 && nearLat > -1.9 && nearSp < 1.5 && asp < 3 && this.revT <= 0) { this.revT = 0.9; this.unstuckT = 2.2; this.stuckT = 0; }
          else if (near < 8) vt = Math.min(vt, Math.max(3, nearSp + 2.5));
        }
      }
      if (this.dodgeT > 0 || this.unstuckT > 0) {
        this.dodgeT -= dt; this.unstuckT -= dt;
        const off = this.dodgeSide * (this.bike ? 2 : 3.4);
        tx += -fz * off; tz += fx * off;
      }
    }
    const dx = tx - px, dz = tz - pz;
    const lat = dx * -fz + dz * fx, lon = dx * fx + dz * fz;     // right-hand side = (−fz, fx)
    const ang = Math.atan2(lat, lon);
    // stuck → reverse out
    if (this.revT > 0) {
      this.revT -= dt;
      c.throttle = -0.8; c.brake = 0; c.steer = this.mode === 'path' && Math.abs(ang) < 0.6 ? -this.dodgeSide : -Math.sign(ang || 1); c.handbrake = false;
      return;
    }
    if (asp < 1.2 && !this.boat) {
      this.stuckT += dt;
      // reverse out, then try again swung out to the other side (alternating, so a blocked slot is left either way)
      if (this.stuckT > 1.6) { this.stuckT = 0; this.revT = 1.1; this.dodgeSide = -this.dodgeSide; this.unstuckT = 2.2; }
    } else this.stuckT = 0;
    const steer = clamp(ang * (this.boat ? 1.6 : 2.1), -1, 1);
    c.steer = steer;
    c.handbrake = false;
    const want = vt * (1 - Math.min(0.5, Math.abs(ang) * (this.boat ? 0.25 : 0.4)));
    if (sp > want + 2.5 && !this.boat) { c.throttle = 0; c.brake = clamp((sp - want) * 0.25, 0.2, 1); }
    else { c.brake = 0; c.throttle = clamp(0.35 + (want - sp) * 0.35, 0.15, 1) * (0.86 + 0.14 * this.skill); }
  }
}

// ------------------------------------------------------------------------------------------------ instanced rings
const RING_VERT = /* glsl */`
attribute vec3 aColor;
varying vec2 vUv; varying vec3 vColor;
void main() { vUv = uv; vColor = aColor; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`;
const RING_FRAG = /* glsl */`
uniform float uTime; varying vec2 vUv; varying vec3 vColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p);
  float ring = smoothstep(0.78, 0.86, r) * (1.0 - smoothstep(0.93, 1.0, r));
  float inner = (1.0 - smoothstep(0.0, 0.86, r)) * 0.12;
  float a = ring * (0.75 + 0.25 * sin(uTime * 4.0 - r * 6.0)) + inner;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * a * 1.6, a);
}`;
export function createCourseRings(game, max = 48) {
  const geo = new THREE.PlaneGeometry(2, 2); geo.rotateX(-Math.PI / 2);
  const col = new Float32Array(max * 3);
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: RING_FRAG, uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, fog: false });
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.name = 'courseRings';
  game.scene.add(mesh);
  const m4 = new THREE.Matrix4(), c3 = new THREE.Color();
  return {
    mesh,
    set(points, color = 0xe2a640, radius = 6, from = 0) {
      let k = 0;
      c3.set(color);
      for (let i = from; i < points.length && k < max; i++, k++) {
        const p = points[i], r = num(p.r, radius) * (i === from ? 1 : 0.8);
        m4.makeScale(r, 1, r).setPosition(p.x, groundY(game, p.x, p.z) + 0.12 + num(p.y, 0), p.z);
        if (p.water) m4.elements[13] = -0.4;
        mesh.setMatrixAt(k, m4);
        const f = i === from ? 1 : Math.max(0.25, 0.7 - (i - from) * 0.1);
        col[k * 3] = c3.r * f; col[k * 3 + 1] = c3.g * f; col[k * 3 + 2] = c3.b * f;
      }
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true; geo.attributes.aColor.needsUpdate = true;
    },
    update(dt) { mat.uniforms.uTime.value += dt; },
    clear() { mesh.count = 0; },
    dispose() { game.scene.remove(mesh); geo.dispose(); mat.dispose(); },
  };
}

// ------------------------------------------------------------------------------------------------ start flags
function flagGeometry() {
  // pole (dark) + 4×3 chequered flag + a ground disc, merged into one vertex-coloured geometry
  const pos = [], colr = [];
  const quad = (a, b, c, d, rgb) => { for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); colr.push(rgb[0], rgb[1], rgb[2]); } };
  const box = (x0, y0, z0, x1, y1, z1, rgb) => {
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], rgb); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], rgb);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], rgb); quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], rgb);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], rgb);
  };
  const dark = [0.12, 0.12, 0.13], white = [0.95, 0.93, 0.88], black = [0.05, 0.05, 0.06], brass = [0.89, 0.65, 0.25];
  box(-0.06, 0, -0.06, 0.06, 4.2, 0.06, dark);
  box(-0.09, 4.2, -0.09, 0.09, 4.36, 0.09, brass);
  const W = 1.8, H = 1.2, cols = 4, rows = 3, y0 = 2.9, x0 = 0.06;
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    const rgb = (r + q) & 1 ? black : white;
    const xa = x0 + q * W / cols, xb = x0 + (q + 1) * W / cols, ya = y0 + r * H / rows, yb = y0 + (r + 1) * H / rows;
    const wave = (xx) => Math.sin(xx * 2.2) * 0.08;
    quad([xa, ya, wave(xa)], [xb, ya, wave(xb)], [xb, yb, wave(xb)], [xa, yb, wave(xa)], rgb);
    quad([xb, ya, wave(xb)], [xa, ya, wave(xa)], [xa, yb, wave(xa)], [xb, yb, wave(xb)], rgb);
  }
  // ground plate: a brass ring segment approximated by 16 quads
  for (let i = 0; i < 16; i++) {
    const a0 = (i / 16) * TAU, a1 = ((i + 1) / 16) * TAU, r0 = 2.3, r1 = 2.7;
    quad([Math.cos(a0) * r1, 0.05, Math.sin(a0) * r1], [Math.cos(a1) * r1, 0.05, Math.sin(a1) * r1], [Math.cos(a1) * r0, 0.05, Math.sin(a1) * r0], [Math.cos(a0) * r0, 0.05, Math.sin(a0) * r0], brass);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  return g;
}
export function createFlags(game, max = 16) {
  const geo = flagGeometry();
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.count = 0; mesh.frustumCulled = false; mesh.name = 'raceFlags';
  game.scene.add(mesh);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const list = [];
  return {
    mesh, list,
    add(x, z, yaw = 0, y) {
      if (list.length >= max) return -1;
      const i = list.length;
      list.push({ x, z });
      p.set(x, y === undefined ? groundY(game, x, z) : y, z); q.setFromAxisAngle(up, yaw);
      mesh.setMatrixAt(i, m4.compose(p, q, s));
      mesh.count = list.length; mesh.instanceMatrix.needsUpdate = true;
      return i;
    },
    setVisible(on) { mesh.visible = !!on; },
    clear() { list.length = 0; mesh.count = 0; },
    dispose() { game.scene.remove(mesh); geo.dispose(); mat.dispose(); },
  };
}
