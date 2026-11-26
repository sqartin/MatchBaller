// waterCannon — roof monitor of the 'itfaiye' fire truck (owned by gameplay/jobs.js). While the player drives a fire
// truck the monitor (a small turret mesh parented to the truck) follows the camera aim; holding FIRE (LMB / the touch
// FIRE button, forced visible through input.touch.setArmed) shoots a drooping water jet: ONE transparent mesh (tube
// with a scrolling shader, no texture), a physics ray for the impact point, 'water_splash' bursts there. People in the
// jet are knocked over; burning vehicles in it are put out by jobs.js (hits(point, r)) — and by itself when no job runs.
// API: createWaterCannon(game) → { active (bool: jet on this frame), origin, end (Vector3), dir,
//      hits(point, radius) → bool (point within radius of the jet), update(dt), dispose() }
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';

const RANGE = 26, DROOP = 0.012;
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _imp = new THREE.Vector3(), _seg = new THREE.Vector3(), _tmp = new THREE.Vector3();
const _rayO = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBody: null };

const VERT = /* glsl */`
uniform float uLen; uniform float uTime; varying vec2 vUv; varying float vZ;
void main() {
  vec3 p = position;
  float z = p.z * uLen;
  float r = mix(0.09, 0.55, p.z);
  p.xy *= r / 0.5;
  p.z = z;
  p.y -= ${DROOP.toFixed(4)} * z * z;
  vUv = uv; vZ = p.z / uLen;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const FRAG = /* glsl */`
uniform float uTime; varying vec2 vUv; varying float vZ;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float s = vUv.y * 9.0 - uTime * 26.0;
  float n = h(vec2(floor(s), floor(vUv.x * 7.0)));
  float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float a = (0.35 + 0.45 * n) * smoothstep(0.0, 0.5, edge) * (1.0 - smoothstep(0.75, 1.0, vZ)) * smoothstep(0.0, 0.04, vZ);
  gl_FragColor = vec4(vec3(0.78, 0.88, 0.96) * (0.8 + 0.4 * n), a * 0.85);
}`;

export function createWaterCannon(game) {
  const tGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 12, true);
  tGeo.rotateX(Math.PI / 2); tGeo.translate(0, 0, 0.5);
  const uv = tGeo.attributes.uv;                                         // u around, v along the jet
  const pos = tGeo.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setY(i, pos.getZ(i));
  const jetMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uLen: { value: 10 }, uTime: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const jet = new THREE.Mesh(tGeo, jetMat);
  jet.visible = false; jet.frustumCulled = false; jet.name = 'waterJet'; jet.renderOrder = 2;
  game.scene.add(jet);
  // turret: base drum + barrel (merged into one vertex-coloured mesh per truck, rebuilt on demand)
  const tMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d6, metalness: 0.6, roughness: 0.35 });
  const baseGeo = new THREE.CylinderGeometry(0.32, 0.38, 0.28, 12);
  const barrelGeo = new THREE.CylinderGeometry(0.07, 0.11, 1.1, 8); barrelGeo.rotateX(Math.PI / 2); barrelGeo.translate(0, 0, 0.55);
  let turret = null, truck = null, pivot = null, splashT = 0, knockT = 0, armed = false;
  const api = { active: false, origin: new THREE.Vector3(), end: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), length: 0 };

  function attach(v) {
    if (truck === v && turret) return;
    detach();
    truck = v;
    turret = new THREE.Group(); turret.name = 'waterCannon';
    const base = new THREE.Mesh(baseGeo, tMat); base.castShadow = true;
    pivot = new THREE.Group(); pivot.position.y = 0.16;
    const barrel = new THREE.Mesh(barrelGeo, tMat);
    pivot.add(barrel);
    turret.add(base, pivot);
    const def = v.def || {};
    turret.position.set(0, num(def.height, 3) + 0.12, num(def.length, 6.8) * 0.5 - 2.8);    // front edge of the box roof, over the cab
    v.group.add(turret);
  }
  function detach() {
    if (turret && turret.parent) turret.parent.remove(turret);
    turret = null; truck = null; pivot = null;
  }
  const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
  function setArmed(on) {
    if (on === armed) return;
    armed = on;
    try { const t = game.input && game.input.touch; if (t && t.setArmed) t.setArmed(on ? true : null); } catch (e) { /* optional */ }
  }

  api.hits = (p, radius) => {
    if (!api.active) return false;
    // distance from p to the polyline origin → end (droop ignored: the end point carries it)
    _seg.subVectors(api.end, api.origin);
    const L2 = _seg.lengthSq();
    _tmp.subVectors(p, api.origin);
    const t = L2 > 0 ? Math.max(0, Math.min(1, _tmp.dot(_seg) / L2)) : 0;
    _tmp.copy(api.origin).addScaledVector(_seg, t);
    const dx = p.x - _tmp.x, dz = p.z - _tmp.z, dy = p.y - _tmp.y;
    return dx * dx + dz * dz + dy * dy * 0.25 < radius * radius;
  };

  api.update = (dt) => {
    const pl = game.player, v = pl && pl.vehicle;
    const ok = !!v && v.type === 'itfaiye' && v.alive !== false && game.mode === 'play' && !game.paused;
    if (ok) attach(v); else if (truck && (!v || v !== truck)) detach();
    setArmed(ok);
    api.active = false;
    jetMat.uniforms.uTime.value += dt;
    if (!ok || !turret) { jet.visible = false; return; }
    const cam = game.cameraRig;
    if (!cam || cam.isStub || typeof cam.aimRay !== 'function') { jet.visible = false; return; }
    cam.aimRay(_o, _d);
    // turret orientation (local to the truck)
    const yawW = Math.atan2(_d.x, _d.z), pitch = Math.max(-0.25, Math.min(0.55, Math.asin(Math.max(-1, Math.min(1, _d.y))) + 0.12));
    const ly = yawW - num(v.yaw);
    turret.rotation.y = ly;
    pivot.rotation.x = -pitch;
    const firing = !!(game.input && !game.input.isStub && game.input.down && game.input.down('fire'));
    if (!firing) { jet.visible = false; return; }
    turret.updateWorldMatrix(true, true);
    api.origin.set(0, 0, 1.1).applyMatrix4(pivot.matrixWorld);
    _e.set(-pitch, yawW, 0); _q.setFromEuler(_e);
    api.dir.set(0, 0, 1).applyQuaternion(_q);
    // impact: physics ray along the (straight) aim, droop added to the end point
    let len = RANGE;
    const ph = game.physics;
    if (ph && !ph.isStub && ph.raycast) {
      _rayO.ignoreBody = v.body || null;
      _imp.copy(api.origin).addScaledVector(api.dir, RANGE);
      const hit = ph.raycast(api.origin, _imp, _rayO);
      if (hit) len = Math.max(2, hit.distance);
    }
    const gy = typeof game.world?.heightAt === 'function' ? num(game.world.heightAt(api.origin.x, api.origin.z)) : 0;
    // shorten so the drooping jet ends at the ground
    for (let k = 0; k < 6; k++) { const yEnd = api.origin.y + api.dir.y * len - DROOP * len * len; if (yEnd >= gy - 0.2 || len < 3) break; len *= 0.86; }
    api.length = len;
    api.end.copy(api.origin).addScaledVector(api.dir, len); api.end.y -= DROOP * len * len;
    jet.position.copy(api.origin); jet.quaternion.copy(_q);
    jetMat.uniforms.uLen.value = len;
    jet.visible = true;
    api.active = true;
    splashT -= dt;
    if (splashT <= 0) {
      splashT = 0.07;
      try { game.fx.emit('water_splash', { position: api.end, count: 3, scale: 0.8 }); } catch (e) { /* optional */ }
    }
    knockT -= dt;
    if (knockT <= 0) {
      knockT = 0.15;
      const chars = game.characters && game.characters.list;
      if (chars) for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (!c || c.alive === false || c.vehicle || c === pl.character || !c.position) continue;
        _tmp.copy(c.position); _tmp.y += 1;
        if (api.hits(_tmp, 1.1) && typeof c.ragdoll === 'function' && c.state !== 'ragdoll') { _imp.copy(api.dir).multiplyScalar(260); _imp.y = 60; try { c.ragdoll(_imp, 2.2); } catch (e) { /* optional */ } }
      }
      // free play (no fire job): water still puts out burning cars
      const vs = game.vehicles && game.vehicles.list;
      if (vs && !(game.jobs && game.jobs.current && game.jobs.current.id === 'fire')) for (let i = 0; i < vs.length; i++) {
        const o = vs[i];
        if (o === v || !o.onFire || o.alive === false) continue;
        if (api.hits(o.position, 3.2)) { o._wcT = (o._wcT || 0) + 0.15; if (o._wcT > 1.8) { o.onFire = false; o.burnTime = 0; o._wcT = 0; if (o.health < o.maxHealth * 0.45) o.health = o.maxHealth * 0.45; } }
      }
    }
  };
  api.dispose = () => { detach(); setArmed(false); game.scene.remove(jet); tGeo.dispose(); jetMat.dispose(); tMat.dispose(); baseGeo.dispose(); barrelGeo.dispose(); };
  return api;
}
