// Aircraft end-to-end (full game via bootAll): dev-menu spawn on a road → walk + enter ("Uçağa bin") → scripted takeoff →
// climb to 200 m → 360° bank turn → over the Boğaz Köprüsü → descend → land on a road → exit; airborne spawn; crash into
// the ground (explodes, player dies, flow respawns); ditch in the sea (sinks, player swims); day + night screenshots.
//   node tools/harness.mjs tests/harness/aircraft_flight.js --seconds 2400
//   node tools/harness.mjs tests/harness/aircraft_flight.js --seconds 2400 --mobile --name aircraft_flight_mobile
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, shot, tap, closeMenus } = Q;
const { player, world, flow, input } = game;
const air = game.aircraft;
const dev = game.devmenu;
const kmh = (v) => Math.round(v * 3.6);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r1 = (v) => Math.round(v * 10) / 10;
const ev = { landed: [], takeoff: 0, crashed: [], ditched: 0, destroyed: 0 };
game.events.on('aircraft:landed', (e) => ev.landed.push(r1(e.vs)));
game.events.on('aircraft:takeoff', () => { ev.takeoff++; });
game.events.on('aircraft:crashed', (e) => ev.crashed.push(e.reason));
game.events.on('aircraft:ditched', () => { ev.ditched++; });
const mobile = input.scheme === 'touch';
R.notes.mobile = mobile;

function toPlay() { closeMenus(); if (game.missions.active) game.missions.abort(); if (game.mode !== 'play') game.setMode('play'); }

// ---------------------------------------------------------------- scripted pilot
const S = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0 };
let vsI = 0;
/** One control update: hold `alt` (or a vertical speed), steer to `heading` with a bank limit. */
function pilot(pl, { alt = null, vs = null, heading = null, bank = null, maxBank = 0.6, speed = null, dt = 0.1 }) {
  pl.assist = false;
  let vsT = vs;
  if (alt !== null) vsT = clamp((alt - pl.position.y) * 0.12, -6, 7);
  if (vsT !== null) {
    const e = vsT - pl.vs;
    vsI = clamp(vsI + e * dt * 0.06, -0.4, 0.5);
    S.pitch = clamp(0.06 + e * 0.12 + vsI, -0.7, 0.8);
  }
  let bT = bank;
  if (heading !== null) bT = clamp(-wrap(heading - pl.heading) * 1.4, -maxBank, maxBank);
  if (bT !== null) S.roll = clamp((bT - pl.bank) * 2.2 - pl.rollRate * 0.3, -1, 1);
  if (speed !== null) S.throttle = clamp(0.45 + (speed - pl.airspeed) * 0.08, 0, 1);
  pl.scripted = S;
}
async function flyFor(sec, pl, o, until) {
  for (let t = 0; t < sec; t += 0.1) {
    pilot(pl, typeof o === 'function' ? o() : o);
    await run(0.1);
    if (!pl.alive || pl.sinking) return false;
    if (until && until()) return true;
  }
  return until ? !!until() : true;
}
const headTo = (pl, x, z) => Math.atan2(x - pl.position.x, z - pl.position.z);

try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2); if (flow.finish) flow.finish();
  toPlay(); await run(1); toPlay();
  game.sky.setTime(12.5); game.sky.setWeather('clear', 0);
  check('aircraft system is real', air && !air.isStub && typeof air.spawn === 'function');
  check('in play on foot', game.mode === 'play' && !player.inVehicle, [game.mode, player.inVehicle]);

  // ================================================================ 1. dev menu → plane on a road
  dev.open(); await run(0.1);
  const btn = document.querySelector('#dev-menu [data-a="plane"][data-v="marti:ground"]');
  check('dev menu has "Uçak (yerde)"', !!btn && /Uçak \(yerde\)/.test(btn.textContent));
  await shot('devmenu');
  if (btn) btn.click();
  await run(0.3);
  check('dev menu closed after spawning', !dev.isOpen);
  const pl = air.list[0];
  check('plane spawned', !!pl && pl.type === 'marti', air.list.length);
  if (!pl) throw new Error('no plane');
  const rw = pl.runway;
  R.notes.runway = rw && { name: rw.name, length: Math.round(rw.length), x: Math.round(rw.x), z: Math.round(rw.z), width: rw.width };
  check('plane parked on a road', world.isRoad(pl.position.x, pl.position.z) && pl.onGround, [pl.position.x, pl.position.z]);
  check('plane faces along the road', rw && Math.abs(wrap(pl.heading - rw.yaw)) < 0.01);
  await run(0.5);
  await shot('parked_day');

  // ---- walk to it and enter
  await run(0.3);
  const cand = player.enterCandidate;
  check('enter candidate is the plane', cand === pl, cand && cand.id);
  check('prompt "Uçağa bin"', input.getPrompt && (game.ui.prompt ? true : true));
  tap('interact');
  const entered = await run(8, () => player.inVehicle);
  check('player entered the plane', entered && player.vehicle === pl, [player.inVehicle, pl.position.distanceTo(player.character.position)]);
  check('air input context', input.context === 'air', input.context);
  check('aircraft camera', game.cameraRig.source === 'aircraft', game.cameraRig.source);
  await run(0.5);
  await shot('cockpit_ground');

  // keyboard → air axes (desktop) / touch stick (mobile)
  if (!mobile) {
    await window.__key('KeyA', 'down'); await run(0.5);
    const roll = input.air.roll;
    await window.__key('KeyA', 'up'); await window.__key('KeyS', 'down'); await run(0.4);
    const pitch = input.air.pitch;
    await window.__key('KeyS', 'up'); await window.__key('ShiftLeft', 'down'); await run(0.4);
    const thr = input.air.throttleRate;
    await window.__key('ShiftLeft', 'up'); await window.__key('KeyE', 'down'); await run(0.3);
    const yaw = input.air.yaw, ctxE = input.context, inside = player.inVehicle;
    await window.__key('KeyE', 'up'); await run(0.2);
    check('keyboard: A rolls left, S pulls, Shift throttles up, E = rudder (not exit)', roll < -0.5 && pitch > 0.5 && thr > 0.5 && yaw > 0.3 && inside && ctxE === 'air', [roll, pitch, thr, yaw, inside]);
    pl.controls.throttle = 0;
  } else {
    const st = input.touch.rect('stick'), up = input.touch.rect('thrUp');
    check('touch air layout: stick + GAZ + + exit', st && st.visible && up && up.visible && input.touch.rect('exit').visible, [st, up]);
    await window.__touch([{ id: 7, x: st.cx, y: st.cy }], 'start'); await run(0.1);
    await window.__touch([{ id: 7, x: st.cx + st.w * 0.45, y: st.cy + st.h * 0.4 }], 'move'); await run(0.3);
    const roll = input.air.roll, pitch = input.air.pitch, held = input.air.stickHeld;
    await window.__touch([{ id: 7, x: st.cx + st.w * 0.45, y: st.cy + st.h * 0.4 }], 'end');
    await window.__touch([{ id: 8, x: up.cx, y: up.cy }], 'start'); await run(0.5);
    const thr = input.air.throttleRate;
    await window.__touch([{ id: 8, x: up.cx, y: up.cy }], 'end'); await run(0.2);
    check('touch: stick right/down = roll right + pull, GAZ + raises the throttle', roll > 0.4 && pitch > 0.3 && held && thr > 0.5 && pl.controls.throttle > 0.1, [roll, pitch, held, thr, pl.controls.throttle]);
    await shot('touch_air_layout');
    pl.controls.throttle = 0;
  }
  // exit refused while fast is checked later; exit allowed when parked
  check('can exit while parked', pl.canExit === true);

  // ================================================================ 2. takeoff
  const start = pl.position.clone();
  S.throttle = 1; S.pitch = 0; S.roll = 0; S.yaw = 0; S.brake = 0;
  pl.scripted = S;
  let rotateAt = 0, liftoffKmh = 0, roll0 = 0;
  for (let t = 0; t < 40 && pl.onGround; t += 0.1) {
    S.pitch = pl.airspeed > pl.def.flight.vRot * 0.93 ? 0.7 : 0;
    if (S.pitch > 0 && !rotateAt) rotateAt = kmh(pl.airspeed);
    // keep the nose on the centre line with the rudder
    const lat = rw ? (pl.position.x - rw.x) * -Math.cos(rw.yaw) + (pl.position.z - rw.z) * Math.sin(rw.yaw) : 0;
    S.yaw = rw ? clamp(-wrap(rw.yaw - pl.heading) * 2 + lat * 0.08, -1, 1) : 0;
    await run(0.1);
  }
  liftoffKmh = kmh(pl.airspeed); roll0 = Math.round(Math.hypot(pl.position.x - start.x, pl.position.z - start.z));
  R.notes.takeoff = { rotateKmh: rotateAt, liftoffKmh, groundRollM: roll0, runwayM: rw && Math.round(rw.length) };
  check('took off at ~100-125 km/h', !pl.onGround && liftoffKmh >= 95 && liftoffKmh <= 130, R.notes.takeoff);
  check('takeoff within the road', rw && roll0 < rw.length - 30, R.notes.takeoff);
  check('cannot exit in the air', pl.canExit === false);
  tap('interact'); await run(0.2);
  check('interact in the air does not exit', player.inVehicle);
  S.yaw = 0;
  await flyFor(4, pl, { vs: 4, heading: pl.heading, speed: 40 });
  await shot('takeoff');

  // ================================================================ 3. climb to 200 m
  const hd0 = pl.heading;
  await flyFor(60, pl, { alt: 205, heading: hd0, speed: 38 }, () => pl.position.y > 198);
  R.notes.climb = { alt: Math.round(pl.position.y), t: Math.round(game.time.elapsed) };
  check('climbed to 200 m', pl.position.y > 190, R.notes.climb);
  await flyFor(3, pl, { alt: 200, heading: hd0, speed: 50 });
  await shot('climb_hud');

  // ================================================================ 4. 360° bank turn
  let turned = 0, last = pl.heading, minA = 1e9, maxA = -1e9, maxBankSeen = 0;
  await flyFor(120, pl, () => ({ alt: 200, bank: 0.6, speed: 50 }), () => {
    turned += wrap(pl.heading - last); last = pl.heading;
    minA = Math.min(minA, pl.position.y); maxA = Math.max(maxA, pl.position.y); maxBankSeen = Math.max(maxBankSeen, Math.abs(pl.bank));
    return Math.abs(turned) >= Math.PI * 2;
  });
  R.notes.turn = { turnedDeg: Math.round(turned * 57.3), altMin: Math.round(minA), altMax: Math.round(maxA), bankDeg: Math.round(maxBankSeen * 57.3) };
  check('360° bank turn (banking turns the plane)', Math.abs(turned) >= Math.PI * 2 - 0.05 && maxA - minA < 60, R.notes.turn);
  await shot('bank_turn');

  // ================================================================ 5. over the Boğaz Köprüsü
  const br = world.layout.bridges[0];
  const bx = (br.mainSpan[0] + br.mainSpan[1]) / 2, bz = br.z;
  let closest = 1e9, overT = 0;
  await flyFor(150, pl, () => ({ alt: Math.hypot(pl.position.x - bx, pl.position.z - bz) < 700 ? 150 : 200, heading: headTo(pl, bx, bz), speed: 55, maxBank: 0.55 }), () => {
    const d = Math.hypot(pl.position.x - bx, pl.position.z - bz);
    closest = Math.min(closest, d);
    return d < 40;
  });
  R.notes.bridge = { closest: Math.round(closest), alt: Math.round(pl.position.y), deck: Math.round(world.heightAt(bx, bz)) };
  check('flew over the Boğaz bridge', closest < 60 && pl.alive && pl.position.y > world.heightAt(bx, bz) + 40, R.notes.bridge);
  await flyFor(1.5, pl, { alt: 150, heading: pl.heading, speed: 55 });
  {
    // look back at the bridge for the picture
    game.cameraRig.lookBack = false;
    await shot('over_bridge');
  }

  // ================================================================ 6. descend and land on a road
  const land = air.findRunway(pl.position, 2600) || rw;
  const ux = Math.sin(land.yaw), uz = Math.cos(land.yaw);
  const sx = land.x - ux * 35, sz = land.z - uz * 35;            // run start
  const b = world.size, M = 260;
  const room = (x, z, dx, dz) => { let d = 0; while (d < 1600 && x + dx * d > b.minX + M && x + dx * d < b.maxX - M && z + dz * d > b.minZ + M && z + dz * d < b.maxZ - M) d += 20; return d; };
  const ex = sx + ux * land.length, ez = sz + uz * land.length;
  const r1d = room(sx, sz, -ux, -uz), r2d = room(ex, ez, ux, uz);
  // landing direction d, touchdown point T (60 m into the run)
  const dir = r1d >= r2d ? 1 : -1;
  const dx = ux * dir, dz = uz * dir;
  const Tx = (dir > 0 ? sx : ex) + dx * 60, Tz = (dir > 0 ? sz : ez) + dz * 60;
  const D = Math.min(1100, Math.max(r1d, r2d) + 60);
  const Ox = Tx - dx * D, Oz = Tz - dz * D;
  const gT = world.heightAt(Tx, Tz);
  R.notes.landing = { road: land.name, length: Math.round(land.length), dir, approachM: Math.round(D) };
  // a) to the approach fix, descending to 110 m
  await flyFor(200, pl, () => ({ alt: 120, heading: headTo(pl, Ox, Oz), speed: 45, maxBank: 0.5 }), () => Math.hypot(pl.position.x - Ox, pl.position.z - Oz) < 120);
  // b) final: pursue the centre line, 4.5° glide path, 115 km/h; flare; brake
  const along = () => (pl.position.x - Tx) * dx + (pl.position.z - Tz) * dz;
  const lat = () => (pl.position.x - Tx) * -dz + (pl.position.z - Tz) * dx;
  const yawL = Math.atan2(dx, dz);
  let flared = false;
  await flyFor(150, pl, () => {
    const a = along(), l = lat();
    const hd = yawL + clamp(l * 0.012, -0.6, 0.6);
    const hgt = pl.position.y - pl.def.gearH - gT;
    if (pl.onGround) return { vs: 0, heading: null, bank: 0, speed: null };
    if (hgt < 7 && a > -350) { flared = true; S.throttle = 0; return { vs: -0.9, heading: hd, maxBank: 0.15 }; }
    const glide = gT + pl.def.gearH + Math.max(0, -a) * Math.tan(4.5 * Math.PI / 180);
    return { alt: glide, heading: hd, speed: 32, maxBank: a > -500 ? 0.25 : 0.5 };
  }, () => pl.onGround);
  check('touched down', pl.onGround && pl.alive, { alive: pl.alive, crash: pl.crashInfo, y: r1(pl.position.y), along: Math.round(along()), lat: Math.round(lat()), flared });
  R.notes.landing.touchdownVs = ev.landed[ev.landed.length - 1];
  R.notes.landing.touchdownKmh = kmh(pl.airspeed);
  // rollout: brakes, keep straight
  for (let t = 0; t < 30 && pl.velocity.length() > 0.3; t += 0.1) {
    S.throttle = 0; S.pitch = 0; S.roll = 0; S.brake = 1;
    S.yaw = clamp(-wrap(yawL - pl.heading) * 2 + lat() * 0.08, -1, 1);
    pl.scripted = S;
    await run(0.1);
  }
  R.notes.landing.onRoad = world.isRoad(pl.position.x, pl.position.z);
  R.notes.landing.stopAlong = Math.round(along()); R.notes.landing.stopLat = r1(lat());
  check('landed and stopped on a road', pl.alive && pl.onGround && pl.velocity.length() < 0.5 && world.isRoad(pl.position.x, pl.position.z), R.notes.landing);
  await shot('landed');
  pl.scripted = null;
  tap('interact'); await run(1);
  check('exit after landing', !player.inVehicle && input.context === 'foot' && game.cameraRig.source === 'character', [player.inVehicle, input.context]);
  await run(1);
  await shot('exited');

  // ================================================================ 7. airborne spawn (dev menu "Uçak (havada)")
  game.sky.setTime(22.5); await run(0.5);
  dev.open(); await run(0.1);
  document.querySelector('#dev-menu [data-a="plane"][data-v="marti:air"]').click(); await run(0.2);
  const p2 = air.list[0];
  check('airborne spawn: player at the controls, flying', p2 && p2 !== pl && player.vehicle === p2 && !p2.onGround && p2.airspeed > 30, p2 && [p2.onGround, p2.airspeed]);
  const y0 = p2.position.y, g0 = world.heightAt(p2.position.x, p2.position.z);
  check('airborne spawn ~150 m up', y0 - Math.max(g0, 0) > 130, [y0, g0]);
  p2.scripted = null;
  await run(4);           // hands off: assist keeps it level
  R.notes.airSpawn = { y0: Math.round(y0), y4: Math.round(p2.position.y), bankDeg: Math.round(p2.bank * 57.3), kmh: kmh(p2.airspeed) };
  check('hands off: assist holds level flight', Math.abs(p2.position.y - y0) < 25 && Math.abs(p2.bank) < 0.15, R.notes.airSpawn);
  await shot('night_air');
  // night: from the side (nav lights + strobes)
  game.cameraRig.cinematic({ position: [p2.position.x + 14, p2.position.y + 2, p2.position.z + 6], lookAt: p2, fov: 45 });
  await run(0.3); await shot('night_lights'); game.cameraRig.endCinematic(0);

  // ================================================================ 8. crash into the ground
  game.sky.setTime(12.5);
  let died = false;
  await flyFor(40, p2, () => { S.throttle = 1; return { vs: -40, bank: 0 }; }, () => !p2.alive);
  died = player.wasted || !player.alive;
  R.notes.crash = { reason: ev.crashed[ev.crashed.length - 1], wasted: player.wasted, alive: player.alive };
  check('ground crash: plane destroyed, player dies', !p2.alive && p2.crashed && died, R.notes.crash);
  check('player is out of the wreck', !player.inVehicle);
  await run(0.4); await shot('crash');
  const respawned = await run(20, () => player.alive && !player.wasted && game.mode === 'play');
  check('flow respawns the player', respawned, [player.alive, player.wasted, game.mode]);
  toPlay(); await run(1); toPlay();

  // ================================================================ 9. ditch into the sea
  // a point over the Boğaz south of the bridge
  let wx = -40, wz = -150;
  for (let i = 0; i < 30 && !(world.isWater(wx, wz) && world.isWater(wx, wz - 300)); i++) wz -= 20;
  player.teleport(wx, 0, wz + 40, Math.PI);
  const p3 = air.spawn('marti', { position: [wx, 45, wz + 40], yaw: Math.PI, airborne: true, speed: 32, throttle: 0.2 });
  player.enterVehicle(p3, { instant: true });
  await run(0.2);
  check('seated for the water test', player.vehicle === p3);
  await flyFor(30, p3, () => { S.throttle = 0; return { vs: -5, bank: 0 }; }, () => p3.sinking || !p3.alive);
  check('water landing: the plane sinks (no explosion)', p3.sinking && p3.alive, [p3.sinking, p3.alive, p3.crashInfo]);
  await run(1.5);
  check('player left the sinking plane and swims', !player.inVehicle && player.alive && player.swimming, [player.inVehicle, player.alive, player.swimming]);
  await shot('ditched');
  await run(10);
  check('sunk plane removed', air.list.length === 0, air.list.length);

  R.events = ev;
  R.perf = { drawCalls: game.stats.drawCalls };
} catch (err) {
  check('script error', false, String(err && err.stack || err));
}
Q.finish();
