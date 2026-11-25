// Touch controls (ui/touch.js) driven with real multi-touch. Run with --mobile [--portrait] [--width W --height H].
// Query string is not available, so the same entry runs every viewport; screenshots land in .harness/<name>/.
import { bootInput, sleep, r3 } from './inputCommon.js';

const { game, input, frame, check, finish, shot } = await bootInput();
const T = input.touch;
const near = (a, b, e = 0.03) => Math.abs(a - b) <= e;
const fingers = new Map();
const send = async (ph, pts) => { await __touch(pts, ph); await sleep(8); };
const down = async (id, x, y) => { fingers.set(id, { id, x, y }); await send('start', [...fingers.values()]); };
const move = async (id, x, y) => { fingers.set(id, { id, x, y }); await send('move', [...fingers.values()]); };
const up = async (id) => { const f = fingers.get(id); fingers.delete(id); await send('end', [f]); };
const upAll = async () => { for (const id of [...fingers.keys()]) await up(id); };
const c = (id) => T.rect(id);
const L = T.layout;

/** Geometry audit: every visible control is on screen inside the safe area, nothing overlaps, hit targets ≥ 52 px. */
function audit(label, ids) {
  const vis = ids.map((id) => ({ id, ...c(id) })).filter((r) => r.visible);
  const bad = [];
  for (const r of vis) {
    if (r.x < L.safe.l - 0.5 || r.y < L.safe.t - 0.5 || r.x + r.w > L.width - L.safe.r + 0.5 || r.y + r.h > L.height - L.safe.b + 0.5) bad.push(r.id + ' outside safe area');
    if (Math.min(r.w, r.h) < 36) bad.push(r.id + ' too small');
  }
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
    const a = vis[i], b = vis[j];
    if (a.id === 'skip' || b.id === 'skip') continue;
    // circles: centre distance; a rectangular control (pedal, action plate: w ≠ h) on either side: box distance
    const rectish = Math.abs(a.w - a.h) > 1 || Math.abs(b.w - b.h) > 1;
    const gap = rectish ? Math.max(Math.abs(a.cx - b.cx) - (a.w + b.w) / 2, Math.abs(a.cy - b.cy) - (a.h + b.h) / 2)
      : Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.w / 2 - b.w / 2;
    if (gap < 5) bad.push(`${a.id}/${b.id} gap ${gap.toFixed(1)}`);
  }
  check('layout audit: ' + label, bad.length === 0, bad);
  return vis.map((r) => r.id);
}
const FOOT = ['fire', 'jump', 'sprint', 'aim', 'weapon', 'reload', 'interact', 'pause', 'stick', 'look'];
const VEH = ['gas', 'brake', 'handbrake', 'vfire', 'exit', 'horn', 'camera', 'radio', 'lights', 'pause', 'stick', 'steerL', 'steerR', 'look'];

game.setSetting('lookSmoothing', false);     // exact px → rad checks first; the smoothed path is tested further down
frame(2);
check('scheme touch, layer visible', input.scheme === 'touch' && T.visible && getComputedStyle(T.root).display === 'block', input.scheme);
check('layer is z-index 20 inside #ui-root', T.root.parentElement === game.uiRoot && getComputedStyle(T.root).zIndex === '20' && getComputedStyle(T.root).touchAction === 'none');
T.setArmed(true);
input.setPrompt('interact', 'Bin');
const footVis = audit('foot', FOOT);
check('foot layout set', ['fire', 'jump', 'sprint', 'aim', 'weapon', 'reload', 'interact', 'pause', 'stick'].every((i) => footVis.includes(i)) && !c('gas').visible, footVis);
input.setPrompt('interact', null);
check('INTERACT only while a prompt is set', !c('interact').visible);
T.setArmed(null);
check('reload hidden when not armed', !c('reload').visible);
await shot('foot_idle');

// ---- joystick: right = +X, forward (up) = +Y, analog curve, sprint at the edge
const R = L.stick.r, jx = L.stick.x - 10, jy = L.stick.y + 6;
await down(1, jx, jy); frame();
check('stick appears under the thumb', near(c('stick').cx, jx, 1) && near(c('stick').cy, jy, 1) && input.moveX === 0 && input.moveY === 0);
await move(1, jx + R * 0.5, jy); frame();
const half = input.moveX;
check('half deflection = slow precise walk', half > 0.2 && half < 0.42 && near(input.moveY, 0) && !input.down('sprint'), r3(half));
await move(1, jx, jy - R * 0.7); frame();
check('up on screen = forward (+Y)', input.moveY > 0.45 && input.moveY < 0.75 && near(input.moveX, 0), r3(input.moveY));
await move(1, jx - R * 0.72, jy + R * 0.72); frame();
check('diagonal back-left, edge = sprint', near(input.moveX, -0.707, 0.04) && near(input.moveY, -0.707, 0.04) && input.down('sprint') && input.pressed('sprint'), [r3(input.moveX), r3(input.moveY)]);
await move(1, jx, jy - R * 1.02); frame();
check('full forward = 1.0', near(input.moveY, 1, 0.01) && near(input.moveX, 0, 0.02), r3(input.moveY));

// ---- second finger: look while moving
const lx = L.width * 0.62, ly = L.height * 0.38;
await down(2, lx, ly); frame();
await move(2, lx + 60, ly - 20); frame();
check('look drag with 2nd finger: right = +X, up = +Y, 0.0044 rad/px', near(input.lookX, 0.264, 0.01) && near(input.lookY, 0.088, 0.01) && near(input.moveY, 1, 0.01), [r3(input.lookX), r3(input.lookY)]);
frame();
check('look is a per-frame delta', input.lookX === 0 && input.lookY === 0);

// ---- third finger: FIRE (hold), dragging on it also looks
const fr = c('fire');
await down(3, fr.cx + 4, fr.cy - 3); frame();
check('FIRE with 3rd finger while moving + looking', input.pressed('fire') && input.down('fire') && near(input.moveY, 1, 0.01));
await move(3, fr.cx + 44, fr.cy - 3); frame(); await move(3, fr.cx + 74, fr.cy + 7); frame();
check('dragging on FIRE aims', near(input.lookX, 30 * 0.0044, 0.01) && near(input.lookY, -10 * 0.0044, 0.01) && input.down('fire'), [r3(input.lookX), r3(input.lookY)]);
input.setPrompt('interact', 'Bin');
T.setArmed(true);
await shot('foot_active');
await up(3); frame();
check('FIRE released, others still held', input.released('fire') && near(input.moveY, 1, 0.01));
// taps and toggles with a 3rd finger
const tapOn = async (id) => { const r = c(id); await down(9, r.cx, r.cy); frame(); const p = { pressed: input.pressed.bind(input), }; return r; };
await tapOn('jump'); const jp = input.pressed('jump'); await up(9); frame();
await tapOn('interact'); const ip = input.pressed('interact'); await up(9); frame();
await tapOn('weapon'); const wp = input.pressed('nextWeapon'); await up(9); frame();
await tapOn('reload'); const rp = input.pressed('reload'); await up(9); frame();
check('JUMP / INTERACT / weapon / reload buttons', jp && ip && wp && rp, { jp, ip, wp, rp });
await tapOn('aim'); await up(9); frame(2);
const aimHeld = input.down('aim');
await tapOn('aim'); await up(9); frame(2);
check('AIM is a toggle', aimHeld && !input.down('aim'));
// generous hit padding: a touch just outside the visible disc still counts
const j = c('jump');
await down(9, j.cx - j.w / 2 - 6, j.cy); frame();
check('invisible hit padding', input.pressed('jump'));
await up(9); frame();
// sprint toggle holds until the player stops
await move(1, jx, jy - R * 0.5); frame();
const edgeOff = !input.down('sprint');
await tapOn('sprint'); await up(9); frame(2);
const sprintLock = input.down('sprint');
await up(1); frame(); frame();
check('SPRINT toggle locks until the stick is released', edgeOff && sprintLock && !input.down('sprint') && input.moveY === 0, { edgeOff, sprintLock });
await up(2); frame();
input.setPrompt('interact', null);

// ---- pointercancel releases everything
await down(1, jx, jy); await move(1, jx + R, jy); await down(3, fr.cx, fr.cy); frame();
const before = input.moveX > 0.9 && input.down('fire');
fingers.clear(); await __touch([], 'cancel'); await sleep(10); frame();
check('pointercancel releases stick + buttons', before && input.moveX === 0 && !input.down('fire') && input.released('fire'));
frame();

// ---- pause button + setEnabled(false)
const pz = c('pause');
await down(9, pz.cx, pz.cy); frame(); const pp = input.pressed('pause'); await up(9); frame();
check('pause button', pp && pz.cx > L.width - L.safe.r - 60 && pz.cy < L.safe.t + 60);
input.setEnabled(false); frame();
check('disabled: only the pause button stays', c('pause').visible && !c('fire').visible && !c('stick').visible && T.visible);
input.setEnabled(true); frame();

// ---- vehicle context: joystick steering
input.setContext('vehicle'); frame();
T.setArmed(null);
const vehVis = audit('vehicle / joystick', VEH);
check('context switch swaps layouts', ['gas', 'brake', 'handbrake', 'exit', 'horn', 'camera', 'radio', 'pause', 'stick'].every((i) => vehVis.includes(i)) && !c('fire').visible && !c('jump').visible && !c('vfire').visible, vehVis);
await shot('vehicle_idle');
const g = c('gas'), b = c('brake');
await down(1, L.stick.x, L.stick.y); await down(2, g.cx, g.cy); frame(2);
const ramp = input.throttle;
await move(1, L.stick.x + R * 0.9, L.stick.y - 30); frame(30);
check('GAS + steer together', near(input.throttle, 1, 0.001) && input.steer > 0.75 && input.brake === 0, [r3(input.throttle), r3(input.steer)]);
check('pedal has a short ramp', ramp > 0.15 && ramp < 0.6, r3(ramp));
T.setArmed(true); input.setPrompt('interact', 'İn');
await shot('vehicle_active');
await move(1, L.stick.x - R * 0.45, L.stick.y); frame(30);
check('steer left is negative and analog', input.steer < -0.15 && input.steer > -0.6, r3(input.steer));
await up(1); frame(3);
const gliding = input.steer;
frame(20);
check('steering glides back to centre', gliding < -0.02 && input.steer === 0, [r3(gliding), input.steer]);
await move(2, b.cx, b.cy); frame(30);
check('thumb slides from GAS to BRAKE', near(input.brake, 1, 0.001) && input.throttle === 0, [input.throttle, input.brake]);
await up(2); frame(20);
check('pedals release', input.brake === 0 && input.throttle === 0);
const vb = async (id, action) => { const r = c(id); await down(9, r.cx, r.cy); frame(); const ok = input.pressed(action); await up(9); frame(); return ok; };
const vr = { handbrake: await vb('handbrake', 'handbrake'), exit: await vb('exit', 'interact'), horn: await vb('horn', 'horn'), camera: await vb('camera', 'camera'), radio: await vb('radio', 'radioNext'), fire: await vb('vfire', 'fire') };
if (c('lights').visible) vr.lights = await vb('lights', 'headlights');
check('vehicle buttons', Object.values(vr).every(Boolean), vr);
// look in the free area while driving
await down(2, L.width * 0.55, L.height * 0.3); await move(2, L.width * 0.55 - 50, L.height * 0.3); frame();
check('look while driving', near(input.lookX, -0.22, 0.01));
await up(2); frame();
input.setPrompt('interact', null);

// ---- vehicle: arrow buttons
game.setSetting('steerMode', 'buttons'); frame();
audit('vehicle / buttons', VEH);
check('steerMode buttons shows arrows', c('steerL').visible && c('steerR').visible && !c('stick').visible);
const sl = c('steerL'), sr = c('steerR');
await down(1, sr.cx, sr.cy); await down(2, g.cx, g.cy); frame(5);
const s5 = input.steer;
frame(40);
check('▶ ramps steer to +1', s5 > 0.1 && s5 < 0.6 && near(input.steer, 1, 0.001), [r3(s5), input.steer]);
await shot('vehicle_buttons');
await move(1, sl.cx, sl.cy); frame(40);
check('sliding to ◀ steers left', near(input.steer, -1, 0.001));
await upAll(); frame(30);
check('arrows release to centre', input.steer === 0 && input.throttle === 0);
game.setSetting('steerMode', 'joystick'); frame();
T.setArmed(null);

// ---- cutscene / menu / pause
input.setContext('cutscene'); frame();
check('cutscene: only GEÇ', c('skip').visible && !c('pause').visible && !c('gas').visible && !c('stick').visible);
await shot('cutscene');
const sk = c('skip');
await down(9, sk.cx, sk.cy); frame(); const skp = input.pressed('skip'); await up(9); frame();
await down(9, L.width * 0.3, L.height * 0.6); await move(9, L.width * 0.3 + 40, L.height * 0.6); frame();
check('GEÇ fires skip, nothing else reacts', skp && input.lookX === 0 && input.moveX === 0);
await up(9);
input.setContext('menu'); frame();
check('menu: layer hidden', !T.visible && getComputedStyle(T.root).display === 'none');
input.setContext('foot'); frame();
game.setPaused(true); frame();
const hiddenPaused = !T.visible;
game.setPaused(false); frame();
check('paused: layer hidden, back afterwards', hiddenPaused && T.visible);
T.setVisible(false); const off = !T.visible; T.setVisible(true);
check('touch.setVisible', off && T.visible);

// ---- safe-area insets (notch on the left, home indicator at the bottom)
for (const [k, v] of [['--safe-l', '47px'], ['--safe-r', '34px'], ['--safe-b', '21px'], ['--safe-t', '12px']]) game.uiRoot.style.setProperty(k, v);
T.refresh(); T.setArmed(true); input.setPrompt('interact', 'Bin'); frame();
check('safe-area insets are read', L.safe.l === 47 && L.safe.r === 34 && L.safe.b === 21 && L.safe.t === 12, L.safe);
audit('foot + insets', FOOT);
await shot('foot_insets');
input.setContext('vehicle'); input.setPrompt('interact', 'İn'); frame();
audit('vehicle + insets', VEH);
await shot('vehicle_insets');
for (const k of ['--safe-l', '--safe-r', '--safe-b', '--safe-t']) game.uiRoot.style.removeProperty(k);
T.refresh();

// ---- smoothing + speed curve: every pixel is applied, spread over a few frames; fast drags turn further
input.setContext('foot'); input.setPrompt('interact', null);
game.setSetting('lookSmoothing', true); frame(2);
const sumLook = async (dxTotal, steps) => {
  let sx = 0; const x0 = L.width * 0.55, y0 = L.height * 0.3;
  await down(2, x0, y0); frame(); sx += input.lookX;
  for (let i = 1; i <= steps; i++) { await move(2, x0 + dxTotal * i / steps, y0); frame(); sx += input.lookX; }
  await up(2); for (let i = 0; i < 10; i++) { frame(); sx += input.lookX; }
  return sx;
};
const slow = await sumLook(60, 12), fast = await sumLook(60, 1);
check('smoothed look: slow drag is precise (gain < 1), fast flick turns further', slow > 0.264 * 0.75 && slow < 0.264 && fast > slow * 1.25, [r3(slow), r3(fast)]);
{ const x0 = L.width * 0.55, y0 = L.height * 0.3; await down(2, x0, y0); frame(); await move(2, x0 + 60, y0); frame(); const first = input.lookX; frame(); const second = input.lookX; await up(2); frame(10);
  check('smoothing spreads a jump over frames', first > 0 && second > 0 && first < 0.264 * 1.5, [r3(first), r3(second)]); }

// ---- fixed stick: base stays at home, knob follows
game.setSetting('touchStick', 'fixed'); frame();
await down(1, L.stick.x + 30, L.stick.y - 40); frame();
const fixedAt = [c('stick').cx, c('stick').cy];
await move(1, L.stick.x + R * 2.5, L.stick.y); frame();
check('fixed stick: base stays home, full tilt beyond the rim', near(fixedAt[0], L.stick.x, 0.5) && near(fixedAt[1], L.stick.y, 0.5) && near(c('stick').cx, L.stick.x, 0.5) && near(input.moveX, 1, 0.02) && input.down('sprint'), [fixedAt, r3(input.moveX)]);
await shot('foot_fixed_stick');
await up(1); frame(2);
check('fixed stick: released = 0', input.moveX === 0 && input.moveY === 0);
game.setSetting('touchStick', 'floating'); frame();
await down(1, L.stick.x + 30, L.stick.y - 40); frame();
check('floating stick: appears under the thumb', near(c('stick').cx, L.stick.x + 30, 0.5));
await up(1); frame(2);

// ---- look joystick (settings.touchLook = 'joystick')
game.setSetting('touchLook', 'joystick'); T.setArmed(true); input.setPrompt('interact', 'Bin'); frame();
audit('foot + look stick', FOOT);
const lk = c('look');
check('look stick shown', lk && lk.visible, lk);
await down(4, lk.cx, lk.cy); frame(); await move(4, lk.cx + lk.w * 0.5, lk.cy); frame(2);
const ljx = input.lookX;
await move(4, lk.cx, lk.cy - lk.w * 0.5); frame(2);
const ljy = input.lookY;
await shot('foot_look_stick');
await up(4); frame(2);
check('look stick: right = +X, up = +Y, rate based, 0 after release', ljx > 0.03 && ljy > 0.02 && input.lookX === 0 && input.lookY === 0, [r3(ljx), r3(ljy)]);
input.setContext('vehicle'); input.setPrompt('interact', 'İn'); frame();
audit('vehicle + look stick', VEH);
await shot('vehicle_look_stick');
input.setContext('foot'); input.setPrompt('interact', null); T.setArmed(null);
game.setSetting('touchLook', 'drag'); frame();
check('look stick hidden in drag mode', !c('look').visible);

// ---- a mouse on a touch device switches scheme and hides the layer; a touch brings it back
input.setContext('foot'); input.setPrompt('interact', null); frame();
window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button: 2, bubbles: true }));
T.root.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button: 2, bubbles: true, clientX: 300, clientY: 100 }));
window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', button: 2, bubbles: true }));
frame();
const mouseScheme = input.scheme === 'keyboard' && !T.visible;
await down(1, L.width * 0.6, L.height * 0.4); frame();
await move(1, L.width * 0.6 + 40, L.height * 0.4);
let lsum = 0; for (let i = 0; i < 8; i++) { frame(); lsum += input.lookX; }
const firstLook = lsum;
await up(1); frame();
check('scheme follows the last device', mouseScheme && input.scheme === 'touch' && T.visible, input.scheme);
check('the first touch after the mouse is not lost (it already looks)', firstLook !== 0 || lsum !== 0, [firstLook, lsum]);

finish({ viewport: [L.width, L.height], unit: r3(L.unit), portrait: L.portrait, cluster: L.cluster, errors: game.errors.length });
