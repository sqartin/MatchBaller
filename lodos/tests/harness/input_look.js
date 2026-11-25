// Look direction on screen, full game (bootAll): drag right must turn the view right (world points slide LEFT on
// screen), drag up must look up (world points slide DOWN). Touch drag, touch look-joystick, mouse drag and gamepad
// right stick, on foot and in a vehicle; invertY flips only the vertical. Screenshots before / after each touch drag.
//   node tools/harness.mjs tests/harness/input_look.js --mobile --seconds 600
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot } = Q;
const { player, cameraRig: rig, input } = game;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = innerWidth, H = innerHeight;

// ---- fake gamepad (standard mapping), installed before the first poll that matters
const pad = { index: 0, connected: true, id: 'harness pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] };
for (let i = 0; i < 17; i++) pad.buttons.push({ pressed: false, value: 0 });
let padOn = true;          // connected (all zero) from the start: the first scan can take 0.75 s
const realGet = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
navigator.getGamepads = () => (padOn ? [pad] : realGet());

game.flow.newGame(); await run(3);
for (let i = 0; i < 20 && (game.missions.active || game.mode !== 'play'); i++) { if (game.missions.active) game.missions.abort(); Q.closeMenus(); if (game.mode === 'cutscene') game.setMode('play'); await run(0.5); }
check('in play', game.mode === 'play', game.mode);

const marker = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), new THREE.MeshBasicMaterial({ color: 0xff2040 }));
game.scene.add(marker);
const V = new THREE.Vector3(), F = new THREE.Vector3(), RT = new THREE.Vector3();
const frames = (n) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };

/** Put the marker 14 m ahead, 2.5 m right of the screen centre, 1 m up; return its NDC. */
function plant() {
  const c = game.camera;
  c.getWorldDirection(F);
  RT.crossVectors(F, c.up).normalize();
  marker.position.copy(c.position).addScaledVector(F, 14).addScaledVector(RT, 2.5);
  marker.position.y += 0.5;
  return ndc();
}
function ndc() { game.camera.updateMatrixWorld(); V.copy(marker.position).project(game.camera); return { x: +V.x.toFixed(3), y: +V.y.toFixed(3) }; }

async function touchDrag(dx, dy, x0 = W * 0.56, y0 = H * 0.4) {
  await window.__touch([{ id: 7, x: x0, y: y0 }], 'start'); frames(1);
  const n = 6;
  for (let i = 1; i <= n; i++) { await window.__touch([{ id: 7, x: x0 + dx * i / n, y: y0 + dy * i / n }], 'move'); frames(1); }
  await window.__touch([{ id: 7, x: x0 + dx, y: y0 + dy }], 'end'); frames(8);
}
async function mouseDrag(dx, dy) {
  const x0 = W * 0.5, y0 = H * 0.45;
  await window.__mouse('move', x0, y0); await window.__mouse('down'); await sleep(120); frames(1);
  // headless Chromium grants pointer lock but reports movementX/Y = 0 for synthesized moves: craft the locked events
  for (let i = 1; i <= 6; i++) {
    if (input.pointerLocked) window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: dx / 6, movementY: dy / 6, bubbles: true }));
    else await window.__mouse('move', x0 + dx * i / 6, y0 + dy * i / 6);
    frames(1);
  }
  await window.__mouse('up'); frames(8);
  if (input.pointerLocked) input.exitPointerLock();
}
async function padLook(ax, ay) {
  padOn = true; pad.axes[2] = ax; pad.axes[3] = ay; frames(18);
  pad.axes[2] = 0; pad.axes[3] = 0; frames(8);
}
async function lookStick(dx, dy) {
  const r = input.touch.rect('look');
  if (!r || !r.visible) return false;
  await window.__touch([{ id: 8, x: r.cx, y: r.cy }], 'start'); frames(1);
  await window.__touch([{ id: 8, x: r.cx + dx * r.w * 0.45, y: r.cy + dy * r.w * 0.45 }], 'move'); frames(20);
  await window.__touch([{ id: 8, x: r.cx + dx * r.w * 0.45, y: r.cy + dy * r.w * 0.45 }], 'end'); frames(8);
  return true;
}

function reset(where) {
  input.releaseAll();
  if (where === 'foot') { rig.yaw = player.yaw; rig.pitch = -0.12; } else rig.snap(true);
  frames(40);
}

/** A tap switches the active scheme back to touch (the first touch after a gamepad / mouse only does that). */
async function wake() { await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'start'); await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'end'); frames(2); }
const res = {};
async function trial(label, where, how, dx, dy, shots) {
  reset(where);
  if ((how === 'touch' || how === 'stick') && input.scheme !== 'touch') await wake();
  const a = plant();
  if (shots) await shot(label + '_before');
  if (how === 'touch') await touchDrag(dx, dy);
  else if (how === 'mouse') await mouseDrag(dx, dy);
  else if (how === 'pad') await padLook(dx === 0 ? 0 : Math.sign(dx), dy === 0 ? 0 : Math.sign(dy));
  else if (how === 'stick') { if (!(await lookStick(Math.sign(dx), Math.sign(dy)))) { check(label + ' look stick visible', false); return; } }
  const b = ndc();
  if (shots) await shot(label + '_after');
  res[label] = { before: a, after: b };
  return { dx: b.x - a.x, dy: b.y - a.y };
}

async function suite(where) {
  const S = where === 'foot' ? 1 : 1;
  // touch drag right → marker moves left on screen; drag up → marker moves down
  let d = await trial(where + '_touch_right', where, 'touch', 90 * S, 0, true);
  check(where + ' touch drag right turns right (marker slides left)', d.dx < -0.05 && Math.abs(d.dy) < Math.abs(d.dx), d);
  d = await trial(where + '_touch_up', where, 'touch', 0, -70, true);
  check(where + ' touch drag up looks up (marker slides down)', d.dy < -0.04, d);
  d = await trial(where + '_mouse_right', where, 'mouse', 90, 0, false);
  check(where + ' mouse drag right turns right', d.dx < -0.05, d);
  d = await trial(where + '_mouse_up', where, 'mouse', 0, -70, false);
  check(where + ' mouse up looks up', d.dy < -0.04, d);
  d = await trial(where + '_pad_right', where, 'pad', 1, 0, false);
  check(where + ' gamepad right stick right turns right', d.dx < -0.05, d);
  d = await trial(where + '_pad_up', where, 'pad', 0, -1, false);
  check(where + ' gamepad right stick up looks up', d.dy < -0.04, d);
  // invert Y: only the vertical flips
  game.setSetting('invertY', true);
  d = await trial(where + '_touch_up_inv', where, 'touch', 0, -70, false);
  check(where + ' invertY: drag up looks down', d.dy > 0.04, d);
  d = await trial(where + '_touch_right_inv', where, 'touch', 90, 0, false);
  check(where + ' invertY: drag right still turns right', d.dx < -0.05, d);
  game.setSetting('invertY', false);
  // optional look joystick
  game.setSetting('touchLook', 'joystick'); frames(2);
  d = await trial(where + '_stick_right', where, 'stick', 1, 0, where === 'foot');
  if (d) check(where + ' look joystick right turns right', d.dx < -0.05, d);
  d = await trial(where + '_stick_up', where, 'stick', 0, -1, false);
  if (d) check(where + ' look joystick up looks up', d.dy < -0.04, d);
  game.setSetting('touchLook', 'drag'); frames(2);
}

// make sure touch is the active scheme for the touch part
await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'start'); await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'end'); frames(2);
await suite('foot');

// ---- vehicle
const p = player.position;
const v = game.vehicles.spawn('sedan', { position: [p.x + Math.sin(player.yaw) * 6, p.y + 0.5, p.z + Math.cos(player.yaw) * 6], yaw: player.yaw });
player.enterVehicle(v, { instant: true }); await run(1.5);
check('in vehicle', player.inVehicle && rig.mode === 'vehicle', rig.mode);
await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'start'); await window.__touch([{ id: 9, x: W * 0.5, y: H * 0.3 }], 'end'); frames(2);
await suite('vehicle');
// auto return of the free look
reset('vehicle'); await touchDrag(120, 0); const fy = rig.yaw; await run(6.5);
check('vehicle free look returns behind the car', Math.abs(Math.atan2(Math.sin(rig.yaw - v.yaw), Math.cos(rig.yaw - v.yaw))) < 0.12, { fy, yaw: rig.yaw, vyaw: v.yaw });

R.notes.look = res;
Q.finish();
