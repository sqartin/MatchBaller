// Climb-out survey: drop the player into the sea in front of many different shore edges (quay walls on both banks,
// the Haydarpaşa port, piers, the Galata bridge, jetties, Adalar quays, the Kız Kulesi islet rocks, moored boats,
// the suspension-bridge towers) and swim straight at the edge. Records whether / how the character climbs out.
//   node tools/harness.mjs tests/harness/climb_survey.js --seconds 900
import * as THREE from 'three';
import { bootQA } from './qa_common.js';
import { euroX, coastX, marmaraZ, anMarmaraZ, blackZ, pendX, HALIC, ADALAR, BUYUKADA, ISLAND } from '../../src/world/layoutCoast.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot, closeMenus } = Q;
const { player } = game;
const rig = game.cameraRig;
const r2 = (v) => Math.round(v * 100) / 100;
const ch = () => player.character;
const CS = game.characters;
const SHOTS = !!globalThis.__climbShots;

function steer(x, z, mag = 1) {
  const p = player.position, f = rig.forwardXZ;
  let dx = x - p.x, dz = z - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  drive({ moveY: (dx * f.x + dz * f.z) * mag, moveX: (-dx * f.z + dz * f.x) * mag });
}
const deep = (x, z) => CS.waterColumn(x, z) > 1.6 && CS.floorAt(x, CS.seaLevel + 4, z, null) < CS.seaLevel - 1;

/** From an inland target (tx, tz) march along (nx, nz) to the first deep water, then 2.5 m further. */
function startFor(tx, tz, nx, nz) {
  for (let s = 0; s < 80; s += 0.25) { const x = tx + nx * s, z = tz + nz * s; if (deep(x, z) && deep(x + nx * 2.5, z + nz * 2.5)) return [x + nx * 2.5, z + nz * 2.5]; }
  return null;
}

async function trySite(name, tx, tz, nx, nz, opts = {}) {
  if (!opts.boat && !(CS.floorAt(tx, CS.seaLevel + 4, tz, null) > CS.seaLevel) && game.world.isSea(tx, tz)) { R.notes.sites.push({ name, skip: 'target not land' }); console.log('[skip] ' + name); return null; }
  const st = startFor(tx, tz, nx, nz);
  if (!st) { R.notes.sites.push({ name, skip: 'no water' }); console.log('[skip] ' + name); return null; }
  const [sx, sz] = st;
  player.teleport(sx, CS.seaLevel - 1.3, sz, Math.atan2(-nx, -nz)); rig.snap && rig.snap(true);
  await run(0.8);
  if (!ch().swimming) await run(0.6);
  const rec = { name, start: [r2(sx), r2(sz)], swimming: ch().swimming };
  let climbDur = 0, saw = -1, t = 0, out = false, maxSpanY = -9, peakStep = 0, prevY = player.position.y;
  const beach = CS.waterColumn(tx + nx * 30, tz + nz * 30) < 3.2;
  for (; t < (opts.sec || (beach ? 25 : 9)); t += 0.1) {
    if (opts.jump && t > 2.5 && ((t * 10) | 0) % 10 === 0) Q.tap('jump');
    steer(tx, tz);
    await run(0.1);
    const y = player.position.y; peakStep = Math.max(peakStep, Math.abs(y - prevY)); prevY = y;
    if (ch().climbing && saw < 0) { saw = r2(t); if (SHOTS) await shot('climb_' + name.replace(/\W+/g, '_')); }
    if (ch().climbing) { maxSpanY = Math.max(maxSpanY, y); climbDur = r2(climbDur + 0.1); }
    if (!ch().swimming && !ch().climbing && ch().onGround && y > CS.seaLevel) { out = true; break; }
  }
  release();
  await run(out ? 1.5 : 0.6);
  if (out && (ch().swimming || player.position.y < CS.seaLevel)) { out = false; rec.fellBack = true; }
  rec.climbed = out; rec.sawClimb = saw; rec.t = r2(t); rec.end = [r2(player.position.x), r2(player.position.y), r2(player.position.z)];
  rec.top = r2(player.position.y - CS.seaLevel); rec.state = ch().state; rec.maxStepPerSlice = r2(peakStep); rec.climbDur = climbDur;
  if (!out) {
    const c = ch(), b = c.body, p = b ? b.position : player.position, sea = CS.seaLevel;
    let dx = tx - p.x, dz = tz - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const rows = [];
    for (let r = 0; r <= 2.5; r += 0.25) rows.push([r, r2(CS.floorAt(p.x + dx * r, sea + 5, p.z + dz * r, b) - sea)]);
    rec.profile = rows; rec.dist = r2(l);
    if (globalThis.__climbDiag && b) {
      const log = [], orig = CS.ray;
      CS.ray = (ax, ay, az, bx, by, bz, ig) => { const h = orig(ax, ay, az, bx, by, bz, ig); log.push([[ax, ay, az].map(r2), [bx, by, bz].map(r2), h ? [h.point.x, h.point.y, h.point.z, h.normal.y].map(r2) : null]); return h; };
      const res = c._ledgeScan(b, dx, dz, false);
      CS.ray = orig;
      rec.diag = { res, log: log.slice(0, 40) };
    }
  }
  R.notes.sites.push(rec);
  console.log('[site] ' + JSON.stringify(rec));
  release();
  return rec;
}

try {
  game.setMode('play'); closeMenus();
  if (game.peds && game.peds.setEnabled) game.peds.setEnabled(false);
  if (game.traffic && game.traffic.setEnabled) game.traffic.setEnabled(false);
  if (game.police && game.police.setEnabled) game.police.setEnabled(false);
  if (game.wanted) game.wanted.suppressed = true;
  if (game.sky && game.sky.setTime) { game.sky.setTime(13); game.sky.setTimePaused && game.sky.setTimePaused(true); }
  R.notes.sites = [];
  const only = globalThis.__climbOnly || null;
  const want = (n) => !only || only.some((o) => n.includes(o));
  const STEP = globalThis.__climbStep || 400;
  // ---- European quay (land west): swim west
  for (let z = -3300; z <= 500; z += STEP) { const x = euroX(z); if (want('euro')) await trySite('euro z' + z, x - 2, z, 1, 0); }
  // ---- Anatolian quay / promenade / port / beach (land east): swim east
  for (let z = -3300; z <= 1000; z += STEP) { const x = coastX(z); if (want('anat')) await trySite('anat z' + z, x + 2, z, -1, 0); }
  // ---- Marmara coasts (land north), Black Sea (land south), Pendik (land east)
  for (let x = -3700; x <= -200; x += STEP) if (want('marmara')) await trySite('marmara x' + x, x, marmaraZ(x) - 2, 0, 1);
  for (let x = 500; x <= 3400; x += STEP) if (want('anmarmara')) await trySite('anmarmara x' + x, x, anMarmaraZ(x) - 2, 0, 1);
  for (let x = -3700; x <= 3400; x += STEP * 2) if (want('black')) await trySite('black x' + x, x, blackZ(x) + 2, 0, -1);
  for (let z = 1100; z <= 2900; z += STEP) if (want('pendik')) await trySite('pendik z' + z, pendX(z) + 2, z, -1, 0);
  // ---- Haliç banks (both sides of the inlet)
  for (let i = 1; i < HALIC.pts.length; i++) { const [x, z] = HALIC.pts[i]; if (want('halic')) { await trySite('halic N ' + i, x, z - 75, 0, 1); await trySite('halic S ' + i, x, z + 75, 0, -1); } }
  // ---- islands
  if (want('buyukada')) for (const a of [0, 1.6, 3.1, 4.7]) await trySite('buyukada ' + a, BUYUKADA.x + Math.cos(a) * (BUYUKADA.rx - 40), BUYUKADA.z + Math.sin(a) * (BUYUKADA.rz - 40), Math.cos(a), Math.sin(a));
  if (want('adalar')) for (const isl of ADALAR) await trySite('adalar ' + isl.id, isl.x, isl.z + isl.r - 10, 0, 1);
  // ---- decks: piers / bridge / jetty
  const decks = game.world.layout.decks || [];
  const seen = {};
  for (const d of decks) {
    seen[d.type] = (seen[d.type] || 0) + 1; if (seen[d.type] > (globalThis.__climbDecks || 30)) continue;
    const longW = d.w >= d.d, yaw = d.yaw || 0;
    const ax = Math.cos(yaw), az = -Math.sin(yaw), bx = Math.sin(yaw), bz = Math.cos(yaw);
    const nx = longW ? bx : ax, nz = longW ? bz : az;                 // across the short side
    if (want(d.type)) await trySite(d.type + ' ' + (d.name || d.id), d.x, d.z, nx, nz);
  }
  // ---- Kız Kulesi islet rocks
  if (want('islet')) await trySite('islet rocks', ISLAND.x + ISLAND.rx - 6, ISLAND.z, 1, 0);
  // ---- Adalar quay
  // ---- boats in open water (each type), approached across the hull
  if (want('boat')) {
    R.notes.boats = [];
    for (const [i, type] of ['yunus', 'cektiri', 'lodos23'].entries()) {
      const bx = euroX(-700) + 45 + i * 25, bz = -700;
      player.teleport(bx + 9, CS.seaLevel - 1.3, bz, 0); await run(0.3);
      const v = game.vehicles.spawn(type, { position: [bx, 0, bz], yaw: 0 });
      await run(2.5);
      R.notes.boats.push({ type, pos: [r2(v.position.x), r2(v.position.y), r2(v.position.z)] });
      await trySite('boat ' + type, v.position.x, v.position.z, 1, 0, { sec: 9, boat: true });
      R.notes.boats[i].after = [r2(v.position.x), r2(v.position.y), r2(v.position.z)];
      player.teleport(bx + 30, CS.seaLevel - 1.3, bz, 0); await run(0.2);
      game.vehicles.despawn(v);
    }
  }
  // ---- suspension bridge tower foot
  const br = (game.world.layout.bridges || [])[0];
  if (br && br.towers && want('tower')) for (const tw of br.towers) if (CS.waterColumn(tw.x + 8, tw.z) > 1.5 || CS.waterColumn(tw.x - 8, tw.z) > 1.5) { await trySite('bridge tower', tw.x, tw.z, CS.waterColumn(tw.x + 8, tw.z) > 1.5 ? 1 : -1, 0); break; }
  const fails = R.notes.sites.filter((s) => !s.skip && !s.climbed);
  R.notes.summary = { tried: R.notes.sites.filter((s) => !s.skip).length, failed: fails.map((s) => s.name) };
  check('climbed out at every surveyed edge', fails.length === 0, R.notes.summary);
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
Q.finish();
