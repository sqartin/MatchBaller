// Jetpack for gameplay/gear.js (SA-style): a backpack with two thrusters worn on the chest bone, flame cones + smoke,
// a thruster roar (audio loop 'fire', pitched up), hover / ascend / descend / move, unlimited fuel. Not a system.
//
//   createJetpack(game, H0) → jet {
//     equipped, flying            worn / in the air under thrust
//     equip(ch), unequip(ch)      put on / take off (model on the back, motor on the character)
//     ctl                         { up: bool, down: bool } written by gear.js every frame (Space / YUKARI, Ctrl·X / AŞAĞI)
//     motor                       character.gearMotor while worn: flies while airborne, hands the body back on landing
//     pose                        character.gearPose (characterAnimGear 'jetpack')
//     update(dt, ch)              take-off detection, flames / smoke / sound, pose values
//     pickupGeometry()            the model as one BufferGeometry (vertex colours) for pickups
//     dispose()
//   }
// Flight: horizontal speed follows the move() intent (walk → ~4 m/s, run → 9, sprint → 13 m/s; the character faces the
// travel direction or the aim), vertical ±6 m/s (up / down), no input = hover (vertical speed → 0). Ceiling CEIL m.
// Take-off: up (jump) on the ground, or walking off an edge (hovers at once). Landing: descending onto the ground the
// motor lets go (soft, no fall damage) and the character walks with the jetpack on; the thrusters idle.
import * as THREE from 'three';
import { GRAVITY, GROUPS } from '../core/config.js';
import { BONE } from '../entities/characterModel.js';
import { GeoBuilder } from '../entities/vehicleModelGeo.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const CEIL = 420;
const H_SPEED = 1.8, H_MAX = 13, H_ACC = 8, V_SPEED = 6.5, V_ACC = 10;
const RAY = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.PROP };
const _from = new THREE.Vector3(), _to = new THREE.Vector3(), _v = new THREE.Vector3(), _vel = new THREE.Vector3();
const _mv = { x: 0, z: 0, speed: 0 };
const NOZZLE = [[0.1, -0.44, -0.27], [-0.1, -0.44, -0.27]];

const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const COL = { metal: lin(0x4a5058), dark: lin(0x1b1d21), brass: lin(0xc9973c), teal: lin(0x1d6f78), bone: lin(0xd8d0c0), steel: lin(0x9aa1a8) };

/** The pack in the chest-bone frame (back = −Z): plate, twin tanks, bell nozzles, straps, waist control arms. */
function buildPackGeometry() {
  const b = new GeoBuilder();
  const c = (k) => b.color(k[0], k[1], k[2]);
  c(COL.dark); b.box(0, -0.02, -0.17, 0.36, 0.52, 0.04);                                 // back plate
  for (const s of [1, -1]) {
    const x = s * 0.1;
    c(COL.metal); b.cyl(x, -0.26, -0.27, x, 0.2, -0.27, 0.078, 0.078, 12);               // tank
    c(COL.steel); b.ellipsoid(x, 0.2, -0.27, 0.078, 0.06, 0.078, 12, 5);                 // dome
    c(COL.teal); b.cyl(x, 0.02, -0.27, x, 0.08, -0.27, 0.081, 0.081, 12);                // band
    c(COL.brass); b.cyl(x, -0.2, -0.27, x, -0.18, -0.27, 0.082, 0.082, 12);
    c(COL.dark); b.cyl(x, -0.26, -0.27, x, -0.33, -0.27, 0.05, 0.04, 10);                // throat
    c(COL.steel); b.cyl(x, -0.33, -0.27, x, -0.44, -0.27, 0.042, 0.068, 12);             // bell nozzle
    c(COL.dark); b.cyl(x, -0.435, -0.27, x, -0.44, -0.27, 0.06, 0.064, 12);
    c(COL.dark); b.box(s * 0.13, 0.17, -0.05, 0.06, 0.04, 0.26);                          // shoulder strap
    b.box(s * 0.13, 0.08, 0.1, 0.06, 0.2, 0.03);
    c(COL.metal); b.cyl(s * 0.17, -0.3, -0.18, s * 0.25, -0.27, 0.22, 0.014, 0.014, 6);  // control arm
    c(COL.dark); b.cyl(s * 0.25, -0.28, 0.22, s * 0.25, -0.15, 0.28, 0.024, 0.024, 8, true, true);  // grip (upright)
    c(COL.brass); b.box(s * 0.25, -0.135, 0.285, 0.02, 0.016, 0.02);                     // throttle button
  }
  c(COL.brass); b.cyl(-0.18, 0.12, -0.27, 0.18, 0.12, -0.27, 0.014, 0.014, 6);           // top crossbar
  c(COL.bone); b.box(0, -0.06, -0.2, 0.1, 0.12, 0.02);                                   // badge plate
  c(COL.dark); b.box(0, -0.3, -0.05, 0.42, 0.05, 0.3);                                   // waist belt
  return b.build();
}

/** Two flame cones (tip down) with a hot core → transparent red tail; additive. Origin = nozzle exit plane. */
function buildFlameGeometry() {
  const P = [], C = [], I = [];
  const seg = 10, rows = [[0, 0.055, 0.85, 0.8, 0.95], [0.08, 0.07, 0.95, 0.72, 0.35], [0.25, 0.06, 0.95, 0.45, 0.08], [0.55, 0.035, 0.65, 0.18, 0.02], [0.85, 0.0, 0.08, 0.01, 0.0]];
  for (const n of NOZZLE) {
    const base = P.length / 3;
    for (const [d, r, cr, cg, cb] of rows) {
      for (let s = 0; s <= seg; s++) {
        const a = (s / seg) * Math.PI * 2;
        P.push(n[0] + Math.cos(a) * r, -d, n[2] + Math.sin(a) * r); C.push(cr, cg, cb);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) for (let s = 0; s < seg; s++) {
      const a = base + r * (seg + 1) + s, b = a + seg + 1;
      I.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

let _packGeo = null, _packMat = null;
const packGeo = () => (_packGeo || (_packGeo = buildPackGeometry()));
const packMat = () => (_packMat || (_packMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.42 })));

export function createJetpack(game, H0) {
  const ctl = { up: false, down: false };
  const pose = { name: 'jetpack', fwd: 0, side: 0, vy: 0, thrust: 0 };
  let equipped = false, flying = false, thrust = 0, smokeT = 0, sound = null, holder = null;
  let model = null, flames = null, flameMat = null;

  function ensureModel() {
    if (model) return;
    model = new THREE.Group(); model.name = 'jetpack';
    const m = new THREE.Mesh(packGeo(), packMat()); m.castShadow = true;
    flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    flames = new THREE.Mesh(buildFlameGeometry(), flameMat);
    flames.position.y = -0.44; flames.renderOrder = 3; flames.frustumCulled = false;
    model.add(m, flames);
  }

  function attach(ch) {
    const bone = ch && ch.model && ch.model.bones ? ch.model.bones[BONE.CHEST] : null;
    if (!bone) return;
    ensureModel();
    if (model.parent !== bone) bone.add(model);
    holder = ch;
    model.visible = true;
  }

  function groundGap(b, look) {
    const p = b.position;
    _from.set(p.x, p.y, p.z); _to.set(p.x, p.y - H0 - look, p.z);
    const hit = game.physics.raycast(_from, _to, RAY);
    return hit ? hit.distance - H0 : Infinity;
  }

  const motor = {
    fixed(ch, h, b) {
      if (!equipped || !flying) return false;
      const v = b.velocity, p = b.position;
      const cs = game.characters;
      // into the sea: let the swim controller have it
      if (cs && typeof cs.waterColumn === 'function' && p.y - H0 < num(cs.seaLevel, -0.5) && num(cs.waterColumn(p.x, p.z)) > 1.2) {
        flying = false; ch.resetFall(); return false;
      }
      ch.gearMove(_mv, false);
      const hs = Math.min(H_MAX, _mv.speed * H_SPEED);
      let dvx = _mv.x * hs - v.x, dvz = _mv.z * hs - v.z;
      const dl = Math.hypot(dvx, dvz), mx = H_ACC * h;
      if (dl > mx) { dvx *= mx / dl; dvz *= mx / dl; }
      v.x += dvx; v.z += dvz;
      const up = ctl.up && p.y < CEIL, down = ctl.down && !ctl.up;
      const want = up ? V_SPEED * (p.y > CEIL - 40 ? clamp((CEIL - p.y) / 40, 0, 1) : 1) : down ? -V_SPEED : 0;
      let vy = v.y;
      vy += clamp(want - vy, -V_ACC * h, V_ACC * h);
      // landing: descending (or just hovering) right above the ground → hand the body back
      if (!up && vy <= 0.3) {
        const gap = groundGap(b, 0.6 + Math.max(0, -vy) * h * 2);
        if (gap <= 0.08 + Math.max(0, -vy) * h) {
          flying = false; v.y = 0; ch.resetFall();
          if (ch.anim && typeof ch.anim.land === 'function') ch.anim.land(Math.max(0, -vy) * 0.5);
          return false;
        }
      }
      v.y = vy + GRAVITY * h;
      ch.onGround = false;
      return true;
    },
  };

  function setSound(ch, k) {
    const a = game.audio;
    if (!a || a.isStub || typeof a.loop !== 'function') return;
    if (k > 0.01) {
      if (!sound) sound = a.loop('fire', { position: ch.position, volume: 0, pitch: 1.6 }) || null;
      if (sound) {
        if (typeof sound.setVolume === 'function') sound.setVolume(0.25 + 0.75 * k);
        if (typeof sound.setPitch === 'function') sound.setPitch(1.35 + 0.6 * k);
        if (typeof sound.setPosition === 'function') sound.setPosition(ch.position);
      }
    } else if (sound) { if (typeof sound.stop === 'function') sound.stop(0.25); sound = null; }
  }

  return {
    ctl, pose, motor,
    get equipped() { return equipped; },
    get flying() { return flying; },
    get thrust() { return thrust; },
    equip(ch) {
      if (!ch) return false;
      equipped = true; flying = false; thrust = 0;
      attach(ch);
      ch.gearMotor = motor;
      return true;
    },
    unequip(ch) {
      equipped = false; flying = false; thrust = 0;
      if (model) model.removeFromParent();
      holder = null;
      if (ch) { if (ch.gearMotor === motor) ch.gearMotor = null; if (ch.gearPose === pose) ch.gearPose = null; if (flying && ch.body) ch.resetFall(); }
      setSound(null, 0);
    },
    update(dt, ch) {
      if (!equipped || !ch) { setSound(null, 0); return; }
      if (holder !== ch || !model || !model.parent) attach(ch);
      if (ch.gearMotor !== motor && !ch.vehicle) ch.gearMotor = motor;
      // take-off: up on the ground, or airborne without support (walked off an edge, jumped)
      if (!flying && !ch.swimming && ch.alive && !ch.vehicle && ch.state !== 'ragdoll') {
        if ((ctl.up && ch.onGround) || (!ch.onGround && (ch.velocity.y < -2 || ctl.up))) {
          flying = true;
          if (ch.body && ctl.up && ch.onGround) ch.body.velocity.y = Math.max(ch.body.velocity.y, 3);
        }
      }
      if (ch.state === 'ragdoll' || ch.state === 'dead') flying = false;
      ch.gearPose = flying ? pose : null;
      // thruster level: hovering ~0.55, climbing 1, descending 0.3, idle on the ground 0
      const want = flying ? (ctl.up ? 1 : ctl.down ? 0.3 : 0.55) + Math.min(0.25, Math.hypot(ch.velocity.x, ch.velocity.z) / 40) : 0;
      thrust += (want - thrust) * Math.min(1, dt * 6);
      const sy = Math.sin(ch.yaw), cy = Math.cos(ch.yaw), vx = ch.velocity.x, vz = ch.velocity.z;
      pose.fwd += (clamp((vx * sy + vz * cy) / H_MAX, -1, 1) - pose.fwd) * Math.min(1, dt * 4);
      pose.side += (clamp((-vx * cy + vz * sy) / H_MAX, -1, 1) - pose.side) * Math.min(1, dt * 4);
      pose.vy = ch.velocity.y; pose.thrust = thrust;
      if (flames) {
        const f = thrust > 0.02 ? thrust * (0.85 + 0.3 * Math.random()) : 0;
        flames.visible = f > 0.02;
        flames.scale.set(0.8 + 0.4 * f, 0.2 + 0.85 * f, 0.8 + 0.4 * f);
        flameMat.opacity = Math.min(1, 0.4 + f);
      }
      // smoke / heat puffs under the nozzles
      smokeT -= dt;
      const fx = game.fx, potato = game.quality && game.quality.name === 'potato';
      if (thrust > 0.2 && smokeT <= 0 && fx && !fx.isStub && model && model.parent) {
        smokeT = potato ? 0.22 : 0.09;
        model.updateWorldMatrix(true, false);
        const n = NOZZLE[Math.random() < 0.5 ? 0 : 1];
        _v.set(n[0], n[1] - 0.25, n[2]).applyMatrix4(model.matrixWorld);
        _vel.set(ch.velocity.x * 0.3, -6 - 4 * thrust, ch.velocity.z * 0.3);
        try { fx.emit('exhaust', { position: _v, velocity: _vel, count: 1, scale: 0.8 + thrust }); } catch (e) { /* optional */ }
      }
      setSound(ch, thrust);
    },
    pickupGeometry: () => packGeo(),
    pickupMaterial: () => packMat(),
    dispose() {
      setSound(null, 0);
      if (model) { model.removeFromParent(); flames.geometry.dispose(); flameMat.dispose(); }
      model = null;
    },
  };
}
