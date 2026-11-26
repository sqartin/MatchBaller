// jobTypes — the five vehicle jobs run by gameplay/jobs.js. Each type: { title, short, button, intro, vehicles,
// counterLabel, noWanted?, siren?, suppressWanted?, begin?(ctx), level(ctx) (set up level ctx.level), update(ctx, dt),
// onCrash?(ctx, collisionEvent), end?(ctx), solve(ctx) (test shortcut: push the current level towards completion) }.
// ctx (jobs.js makeCtx): vehicle, level, data, rng, blip(), marker(), npc(), spawnVehicle(), objective(), counter(),
// setTime(), addTime(), say(), done(pay, { note }), fail(reason), later(sec, fn), discard(npc, sec), track(h), clearLevel().
import * as THREE from 'three';
import { lira } from './eventKit.js';

const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const real = (s) => !!s && s.isStub !== true;
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const _zero = new THREE.Vector3();
const _up = new THREE.Vector3();

function nav(ctx) { const w = ctx.game.world; return w && w.nav ? w.nav : null; }
function sidewalk(ctx, min, max, near) {
  const n = nav(ctx), c = near || ctx.vehicle.position;
  if (!n || !n.randomSidewalkPoint) return null;
  for (let i = 0; i < 6; i++) {
    const p = n.randomSidewalkPoint({ x: c.x, z: c.z }, min, max, ctx.rng);
    if (p && !(ctx.game.world.isWater && ctx.game.world.isWater(p.x, p.z))) return { x: p.x, z: p.z, yaw: p.yaw };
  }
  return null;
}
function lane(ctx, min, max, near) {
  const n = nav(ctx), c = near || ctx.vehicle.position;
  if (!n || !n.randomLanePoint) return null;
  const p = n.randomLanePoint({ x: c.x, z: c.z }, min, max, ctx.rng);
  return p ? { x: p.x, z: p.z, yaw: p.yaw } : null;
}
function routeLen(ctx, a, b) {
  const n = nav(ctx);
  try { const p = n && n.findPath ? n.findPath(a, b) : null; if (p && p.length > 1) return n.pathLength(p); } catch (e) { /* fall through */ }
  return dist2(a, b) * 1.35;
}
function freeSeat(v, from = 1) {
  const occ = v.occupants || [];
  for (let s = v.seatCount - 1; s >= from; s--) { let taken = false; for (const o of occ) if (o && o.seat === s) taken = true; if (!taken) return s; }
  return -1;
}
function faceRoad(ctx, ch, p) {
  const n = nav(ctx), r = n && n.nearestRoad ? n.nearestRoad(p.x, p.z, 30) : null;
  if (r && ch && ch.face) { try { ch.face(Math.atan2(r.x - p.x, r.z - p.z)); } catch (e) { /* optional */ } }
}
const pick = (ctx, arr) => arr[Math.floor(ctx.rng.next() * arr.length) % arr.length];
const speedOf = (v) => Math.abs(num(v.speed));
function teleportNear(ctx, p, back = 6) {
  const v = ctx.vehicle, yaw = num(p.yaw, v.yaw);
  const n = nav(ctx), r = n && n.nearestRoad ? n.nearestRoad(p.x, p.z, 40) : null;
  const x = r ? r.x : p.x - Math.sin(yaw) * back, z = r ? r.z : p.z - Math.cos(yaw) * back;
  v.teleport(x, num(ctx.game.world.heightAt ? ctx.game.world.heightAt(x, z) : 0) + 0.5, z, r ? r.yaw : yaw);
}

// ------------------------------------------------------------------------------------------------ taxi
const T_GREET = ['Merhaba usta, şu adrese lütfen. Biraz acelem var.', 'İyi günler. Haritada işaretledim, oraya gidelim.', 'Selam! Toplantıya geç kaldım, bas biraz.', 'Abi, şu köşeye bırakıver beni.', 'Hayırlı işler. Klimayı biraz açar mısın?'];
const T_CRASH = ['Usta, yavaş! Ben daha yaşamak istiyorum.', 'Bu ehliyeti piyangodan mı çıkardın?', 'Bahşişi unut artık kardeşim.', 'Ya sabır… Eve sağ salim gitsem yeter.', 'Arabayı mı sürüyorsun, çarpışan araba mı?', 'Kafamı tavana vurdum ya!'];
const T_FAST = ['Hah, işte bu! Uçur bizi usta.', 'Vay be, Formula sürücüsü müsün?', 'Böyle taksiciyle her gün binerim.'];
const T_BYE = ['Sağ ol usta, üstü kalsın.', 'Eline sağlık, tam vaktinde.', 'Teşekkürler, iyi kazançlar.'];
const T_BYE_BAD = ['Al paranı, bir daha binmem.', 'Şükür kavuşturana…'];

const taxi = {
  title: 'Taksici', short: 'Taksi', button: 'Taksi işi', counterLabel: 'Yolcu', noWanted: true,
  intro: 'Kaldırımda el kaldıranı al, istediği yere zamanında bırak.',
  vehicles: ['taxi'],
  level(ctx) {
    const d = ctx.data;
    d.stage = 'seek'; d.crash = 0; d.npc = null; d.dest = null; d.top = 0; d.lineT = 0; d.boardT = 0;
    const p = sidewalk(ctx, 60, 200 + Math.min(ctx.level * 8, 160));
    if (!p) { ctx.later(1, () => taxi.level(ctx)); return; }
    d.pick = p;
    const npc = ctx.npc({ preset: 'civilian', seed: 1000 + Math.floor(ctx.rng.next() * 99999), position: p, yaw: p.yaw });
    if (!npc || !npc.character) { ctx.later(1, () => taxi.level(ctx)); return; }
    d.npc = npc;
    try { npc.character.setPose('point'); } catch (e) { /* optional */ }
    faceRoad(ctx, npc.character, p);
    ctx.blip(p, { marker: 'ring', radius: 3, label: 'Yolcu' });
    ctx.marker({ type: 'arrow', target: npc.character, height: 2.3 });
    ctx.objective('El kaldıran yolcuyu al.');
  },
  update(ctx, dt) {
    const d = ctx.data, v = ctx.vehicle, sp = speedOf(v), npc = d.npc;
    if (!npc) return;
    const ch = npc.character;
    if (!npc.alive || !ch) { ctx.notify('Yolcu yaralandı, yenisini bul.'); ctx.clearLevel(); taxi.level(ctx); return; }
    d.lineT -= dt;
    if (d.stage === 'seek') {
      const dd = dist2(v.position, d.pick);
      if (dd > 650) { ctx.clearLevel(); taxi.level(ctx); return; }
      if (dd < 11 && sp < 2.5) {
        const seat = freeSeat(v, 2) >= 2 ? freeSeat(v, 2) : freeSeat(v, 1);
        if (seat < 0) return;
        d.seat = seat; d.stage = 'board'; d.boardT = 0;
        try { ch.setPose(null); ch.face(null); } catch (e) { /* optional */ }
        npc.enterVehicle(v, seat);
        ctx.objective('Yolcu biniyor…');
      }
    } else if (d.stage === 'board') {
      d.boardT += dt;
      if (ch.vehicle === v) { taxi.ride(ctx); return; }
      if (dist2(v.position, ch.position) > 30) { d.stage = 'seek'; ctx.objective('El kaldıran yolcuyu al.'); try { npc.setBehavior('idle'); ch.setPose('point'); } catch (e) { /* optional */ } return; }
      if (d.boardT > 9 && sp < 3) { try { ch.enterVehicle(v, d.seat); } catch (e) { /* optional */ } }
    } else if (d.stage === 'ride') {
      if (ch.vehicle !== v) { ctx.fail('Yolcu taksiden indi.'); return; }
      d.top = Math.max(d.top, sp);
      if (sp > 24 && d.crash === 0 && d.lineT <= 0 && !d.fastSaid) { d.fastSaid = true; d.lineT = 6; ctx.say(pick(ctx, T_FAST)); }
      if (dist2(v.position, d.dest) < 12 && sp < 3) {
        npc.exitVehicle();
        const away = sidewalk(ctx, 20, 60, d.dest);
        if (away) ctx.later(0.8, () => { try { npc.goTo(away, {}); } catch (e) { /* optional */ } });
        ctx.discard(npc, 9);
        const fare = Math.round(25 + d.len * 0.09 + ctx.level * 4);
        let tip = Math.round(Math.max(0, ctx.time) * 3 * Math.pow(0.45, d.crash));
        if (d.crash === 0) tip += Math.round(fare * 0.15);
        ctx.say(pick(ctx, d.crash > 1 ? T_BYE_BAD : T_BYE), 'Yolcu', 2.6);
        ctx.done(fare + tip, { note: tip > 0 ? `Bahşiş ${lira(tip)}` : 'Bahşiş yok' });
      }
    }
  },
  ride(ctx) {
    const d = ctx.data;
    const lv = Math.min(ctx.level, 30);
    const dest = lane(ctx, 260 + lv * 14, 520 + lv * 35, d.pick) || lane(ctx, 150, 900, d.pick);
    if (!dest) { ctx.fail('Adres bulunamadı.'); return; }
    d.dest = dest; d.stage = 'ride';
    d.len = routeLen(ctx, ctx.vehicle.position, dest);
    ctx.setTime(Math.round(d.len / (8.6 + lv * 0.14) + 14));
    ctx.blip(dest, { marker: 'beacon', radius: 5, label: 'Varış' });
    ctx.objective('Yolcuyu gideceği yere götür.');
    ctx.say(pick(ctx, T_GREET));
    d.lineT = 4;
  },
  onCrash(ctx, e) {
    const d = ctx.data;
    if (d.stage !== 'ride' || !(num(e.speed) > 5)) return;
    d.crash++;
    if (d.lineT <= 0) { d.lineT = 3.5; ctx.say(pick(ctx, T_CRASH), 'Yolcu', 2.8); }
  },
  solve(ctx) {
    const d = ctx.data, v = ctx.vehicle;
    if (d.stage === 'seek' && d.pick) { teleportNear(ctx, d.pick); v.body && v.body.velocity.set(0, 0, 0); return true; }
    if (d.stage === 'board' && d.npc && d.npc.character) { try { d.npc.character.enterVehicle(v, d.seat); } catch (e) { /* optional */ } return true; }
    if (d.stage === 'ride' && d.dest) { teleportNear(ctx, d.dest); return true; }
    return false;
  },
};

// ------------------------------------------------------------------------------------------------ ambulance
const A_LINES = ['Ah… bacağım… teşekkürler.', 'Çok şükür geldiniz.', 'Başım dönüyor, yavaş sür lütfen.', 'Nefes alamıyorum…'];
function hospitals(ctx) {
  const w = ctx.game.world, out = [];
  for (const n of ['hospital', 'hospital_2', 'hospital_3', 'hospital_4', 'hospital_5']) { const p = w && w.poi ? w.poi(n) : null; if (p) out.push(p); }
  return out;
}
const ambulance = {
  title: 'Ambulans', short: 'Ambulans', button: 'Ambulans işi', counterLabel: 'Seviye', siren: true,
  intro: 'Yaralıları bul, en yakın hastaneye yetiştir.',
  vehicles: ['ambulans'],
  level(ctx) {
    const d = ctx.data, v = ctx.vehicle, n = ctx.level;
    d.patients = []; d.aboard = []; d.delivered = 0; d.total = n; d.hosp = null; d.hb = null;
    d.cap = Math.max(1, v.seatCount - 1);
    for (let i = 0; i < n; i++) {
      const p = sidewalk(ctx, 70, 180 + Math.min(n, 12) * 28);
      if (!p) continue;
      const npc = ctx.npc({ preset: 'civilian', seed: 5000 + Math.floor(ctx.rng.next() * 99999), position: p, yaw: p.yaw, health: 60 });
      if (!npc || !npc.character) continue;
      const pt = { npc, p, state: 'wait', t: 0, h: null, m: null };
      ctx.later(0.3 + i * 0.05, () => { try { if (npc.character.ragdoll) npc.character.ragdoll(_zero, 900); } catch (e) { /* optional */ } });
      pt.h = ctx.blip(p, { marker: null, label: 'Yaralı', route: i === 0 });
      pt.m = ctx.marker({ type: 'arrow', target: npc.character, height: 1.6, color: 0xff5a5f });
      d.patients.push(pt);
    }
    d.total = d.patients.length;
    if (!d.total) { ctx.later(1, () => ambulance.level(ctx)); return; }
    ctx.setTime(32 + 24 * d.total);
    ctx.objective(d.total === 1 ? 'Yaralıyı al.' : `${d.total} yaralıyı topla (${d.cap} kişilik yer var).`);
  },
  update(ctx, dt) {
    const d = ctx.data, v = ctx.vehicle, sp = speedOf(v);
    for (const pt of d.patients) {
      const ch = pt.npc.character;
      if (pt.state === 'done') continue;
      if (!pt.npc.alive || !ch) { ctx.fail('Yaralı hayatını kaybetti.'); return; }
      if (pt.state === 'wait') {
        if (d.aboard.length + d.patients.filter((q) => q.state === 'board').length >= d.cap) continue;
        if (dist2(v.position, ch.position) < 9 && sp < 2.5) {
          const seat = freeSeat(v, 1);
          if (seat < 0) continue;
          pt.state = 'board'; pt.t = 0; pt.seat = seat;
          try { ch._ragDur = 0; } catch (e) { /* private: lets the ragdoll get up now */ }
          ctx.later(1.4, () => { if (pt.state === 'board') pt.npc.enterVehicle(v, seat); });
        }
      } else if (pt.state === 'board') {
        pt.t += dt;
        if (ch.vehicle === v) {
          pt.state = 'aboard'; d.aboard.push(pt);
          if (pt.h) pt.h.remove(); if (pt.m) pt.m.remove();
          ctx.addTime(6);
          ctx.say(pick(ctx, A_LINES), 'Yaralı', 2.6);
        } else if (pt.t > 3 && sp < 3) { try { ch.enterVehicle(v, pt.seat); } catch (e) { /* optional */ } }
      }
    }
    // route to the nearest hospital while carrying somebody
    if (d.aboard.length && !d.hb) {
      let best = null, bd = Infinity;
      for (const h of hospitals(ctx)) { const dd = dist2(v.position, h); if (dd < bd) { bd = dd; best = h; } }
      if (best) { d.hosp = best; d.hb = ctx.blip(best, { marker: 'beacon', radius: 6, label: 'Hastane' }); }
      const waiting = d.patients.some((q) => q.state === 'wait');
      ctx.objective(waiting && d.aboard.length < d.cap ? 'Diğer yaralıları al ya da hastaneye git.' : 'Yaralıları hastaneye yetiştir.');
    }
    if (d.aboard.length && d.hosp && dist2(v.position, d.hosp) < 16 && sp < 3) {
      for (const pt of d.aboard) { pt.state = 'done'; try { pt.npc.exitVehicle(); } catch (e) { /* optional */ } ctx.discard(pt.npc, 6); }
      d.delivered += d.aboard.length;
      ctx.addTime(8 + 4 * d.aboard.length);
      ctx.notify(`${d.aboard.length} yaralı teslim edildi.`, 2.5);
      d.aboard = [];
      if (d.hb) { d.hb.remove(); d.hb = null; }
      try { ctx.game.audio.play('checkpoint'); } catch (e) { /* optional */ }
      if (d.delivered >= d.total) { const n = d.total; ctx.done(70 * n + 30 * n * n); return; }
      ctx.objective('Kalan yaralıları al.');
    }
    ctx.counter('Hasta', `${d.delivered}/${d.total}`);
  },
  solve(ctx) {
    const d = ctx.data, v = ctx.vehicle;
    const w = d.patients.find((q) => q.state === 'wait');
    if (d.aboard.length >= d.cap || (!w && d.aboard.length)) { if (d.hosp) teleportNear(ctx, d.hosp); return true; }
    if (w) { const ch = w.npc.character; v.teleport(ch.position.x + 3, num(ctx.game.world.heightAt ? ctx.game.world.heightAt(ch.position.x, ch.position.z) : 0) + 0.5, ch.position.z, v.yaw); return true; }
    const b = d.patients.find((q) => q.state === 'board');
    if (b) { try { b.npc.character.enterVehicle(v, b.seat); } catch (e) { /* optional */ } return true; }
    return false;
  },
};

// ------------------------------------------------------------------------------------------------ fire
const FIRE_CARS = ['hatch', 'sedan', 'van', 'pickup', 'suv', 'hatch'];
const fire = {
  title: 'İtfaiye', short: 'İtfaiye', button: 'İtfaiye işi', counterLabel: 'Seviye', siren: true,
  intro: 'Yanan araçlara yetiş. Ateş düğmesiyle su topunu nişanla.',
  vehicles: ['itfaiye'],
  level(ctx) {
    const d = ctx.data, n = Math.min(ctx.level, 6);
    const site = lane(ctx, 150, 300 + Math.min(ctx.level, 15) * 20);
    if (!site) { ctx.later(1, () => fire.level(ctx)); return; }
    d.site = site; d.fires = [];
    const fx = Math.sin(site.yaw), fz = Math.cos(site.yaw), rx = -fz, rz = fx;
    for (let i = 0; i < n; i++) {
      const along = (i - (n - 1) / 2) * 9, side = (i % 2 ? 1 : -1) * 2.2;
      const p = { x: site.x + fx * along + rx * side, z: site.z + fz * along + rz * side, yaw: site.yaw + (ctx.rng.next() - 0.5) * 0.8 };
      const car = ctx.spawnVehicle(pick(ctx, FIRE_CARS), p, { mode: 'parked' });
      if (!car) continue;
      car.health = car.maxHealth * 0.3;
      car.onFire = true; car.burnTime = 999;
      const f = { car, hp: 2.2 + Math.min(ctx.level, 20) * 0.08, out: false, m: null };
      f.m = ctx.marker({ type: 'arrow', target: car, height: num(car.def && car.def.height, 1.6) + 1.2, color: 0xff5a5f });
      d.fires.push(f);
    }
    if (!d.fires.length) { ctx.later(1, () => fire.level(ctx)); return; }
    d.siteBlip = ctx.blip(site, { marker: null, label: 'Yangın' });
    if (real(ctx.game.peds)) { try { ctx.game.peds.panic({ x: site.x, y: 0, z: site.z }, 30, 8); } catch (e) { /* optional */ } }
    const len = routeLen(ctx, ctx.vehicle.position, site);
    ctx.setTime(Math.round(40 + 14 * d.fires.length + len / 9));
    ctx.objective(d.fires.length === 1 ? 'Yanan araca yetiş ve söndür.' : `${d.fires.length} aracı söndür. Su topu: ateş düğmesi.`);
  },
  update(ctx, dt) {
    const d = ctx.data, cannon = ctx.game.jobs && ctx.game.jobs.cannon;
    if (!d.fires) return;
    let left = 0;
    for (const f of d.fires) {
      if (f.out) continue;
      const car = f.car;
      if (car.alive === false) { ctx.fail('Araç patladı, yangın kontrolden çıktı.'); return; }
      left++;
      car.onFire = true; car.burnTime = Math.max(num(car.burnTime), 30);
      _up.copy(car.position); _up.y += 1;
      if (cannon && cannon.active && cannon.hits(_up, 3.4)) {
        f.hp -= dt;
        if (f.hp <= 0) {
          f.out = true; left--;
          car.onFire = false; car.burnTime = 0; if (car.health < car.maxHealth * 0.45) car.health = car.maxHealth * 0.45;
          if (f.m) f.m.remove();
          try { ctx.game.fx.emit('smoke', { position: car.position, count: 10, scale: 1.6 }); ctx.game.audio.play('splash', { position: car.position }); } catch (e) { /* optional */ }
        }
      }
    }
    if (d.siteBlip && dist2(ctx.vehicle.position, d.site) < 45) { d.siteBlip.remove(); d.siteBlip = null; }
    ctx.counter('Yangın', `${d.fires.length - left}/${d.fires.length}`);
    if (left === 0) { const n = d.fires.length; ctx.done(90 * ctx.level + 30 * n * n); }
  },
  end(ctx) { const d = ctx.data; if (d.fires) for (const f of d.fires) if (!f.out && f.car) { f.car.onFire = false; f.car.burnTime = 0; } },
  solve(ctx) {
    const d = ctx.data;
    if (!d.fires) return false;
    const f = d.fires.find((q) => !q.out);
    if (!f) return false;
    if (dist2(ctx.vehicle.position, f.car.position) > 20) { teleportNear(ctx, { x: f.car.position.x, z: f.car.position.z + 12, yaw: Math.PI }); return true; }
    f.hp = 0.001; f.car.onFire = false; f.out = true; if (f.m) f.m.remove();
    return true;
  },
};

// ------------------------------------------------------------------------------------------------ police (vigilante)
const P_CARS = ['sedan', 'hatch', 'muscle', 'suv'];
const police = {
  title: 'Asayiş', short: 'Asayiş', button: 'Asayiş görevi', counterLabel: 'Seviye', siren: true, suppressWanted: true,
  intro: 'İşaretli şüphelileri durdur. Teslim olmazlarsa etkisiz hale getir.',
  vehicles: ['police', 'police_suv', 'swat'],
  level(ctx) {
    const d = ctx.data, n = Math.min(ctx.level, 4);
    const p = lane(ctx, 130, 260 + Math.min(ctx.level, 12) * 15);
    if (!p) { ctx.later(1, () => police.level(ctx)); return; }
    const car = ctx.spawnVehicle(n > 2 ? 'suv' : pick(ctx, P_CARS), p, { mode: 'physics', color: 0x23262b });
    if (!car) { ctx.later(1, () => police.level(ctx)); return; }
    d.car = car; d.crooks = []; d.bailed = false; d.stuckT = 0; d.cb = null;
    for (let i = 0; i < n && i < car.seatCount; i++) {
      const dp = new THREE.Vector3(); try { car.doorPosition(i % 2 ? 'right' : 'left', dp); } catch (e) { dp.copy(car.position); }
      const npc = ctx.npc({ preset: i % 2 ? 'gang_b' : 'gang_a', seed: 300 + i * 17 + ctx.level, team: 'gang', position: dp, weapon: ctx.level >= 4 ? 'smg' : 'pistol', accuracy: Math.min(0.45, 0.16 + ctx.level * 0.025), health: 90 + Math.min(ctx.level, 10) * 6 });
      if (!npc || !npc.character) continue;
      npc.enterVehicle(car, i);
      d.crooks.push({ npc, m: null, b: null });
    }
    d.cb = ctx.blip(car, { type: 'enemy', marker: 'arrow', height: num(car.def && car.def.height, 1.5) + 1.2, color3: 0xff5a5f, route: false, label: 'Şüpheli' });
    ctx.later(2.2, () => {
      const ad = ctx.game.aiDrivers;
      if (real(ad) && car.alive !== false) { try { const drv = ad.attach(car); d.drv = drv; drv.flee(ctx.game.player.vehicle || ctx.game.player, { speed: 18 + Math.min(ctx.level, 10) * 1.2 }); } catch (e) { /* optional */ } }
    });
    ctx.setTime(110 + 25 * n);
    ctx.objective(n === 1 ? 'Şüpheliyi durdur.' : `${n} şüpheliyi durdur.`);
    try { ctx.game.audio.play('siren_chirp'); } catch (e) { /* optional */ }
  },
  bail(ctx) {
    const d = ctx.data;
    d.bailed = true;
    if (d.cb) { d.cb.remove(); d.cb = null; }
    const ad = ctx.game.aiDrivers; if (real(ad) && d.car) { try { ad.detach(d.car); } catch (e) { /* optional */ } }
    if (d.car && d.car.controls) { d.car.controls.throttle = 0; d.car.controls.brake = 1; }
    const target = ctx.game.player.character || ctx.game.player;
    for (const c of d.crooks) {
      if (!c.npc.alive) continue;
      try { c.npc.exitVehicle(); } catch (e) { /* optional */ }
      ctx.later(0.8, () => { try { c.npc.attack(target); } catch (e) { /* optional */ } });
      c.b = ctx.blip(c.npc.character, { type: 'enemy', marker: 'arrow', height: 2.3, color3: 0xff5a5f, route: false });
    }
    ctx.objective('Şüpheliler kaçıyor. Etkisiz hale getir.');
  },
  update(ctx, dt) {
    const d = ctx.data, car = d.car, v = ctx.vehicle;
    if (!car) return;
    let alive = 0;
    for (const c of d.crooks) { if (c.npc.alive) alive++; else if (c.b) { c.b.remove(); c.b = null; } }
    ctx.counter('Şüpheli', `${d.crooks.length - alive}/${d.crooks.length}`);
    if (alive === 0) { const n = d.crooks.length || 1; ctx.done(140 * ctx.level + 60 * n * n); return; }
    if (!d.bailed) {
      const dd = dist2(car.position, v.position);
      if (dd < 30 && speedOf(car) < 1.5) d.stuckT += dt; else d.stuckT = 0;
      if (car.alive === false || car.health < car.maxHealth * 0.4 || d.stuckT > 2.5) police.bail(ctx);
      else if (dd > 750) ctx.fail('Şüpheliler kaçtı.');
    }
  },
  end(ctx) { const d = ctx.data, ad = ctx.game.aiDrivers; if (d.car && real(ad)) { try { ad.detach(d.car); } catch (e) { /* optional */ } } },
  solve(ctx) {
    const d = ctx.data;
    if (!d.car) return false;
    for (const c of d.crooks) if (c.npc.alive && c.npc.character) { try { c.npc.character.takeDamage(9999, { type: 'bullet', source: ctx.game.player.character }); } catch (e) { /* optional */ } }
    return true;
  },
};

// ------------------------------------------------------------------------------------------------ courier (scooter)
const courier = {
  title: 'Kurye', short: 'Kurye', button: 'Kurye işi', counterLabel: 'Seviye', noWanted: true,
  intro: 'Paketleri sıcak sıcak kapılara bırak. Yavaşla, dur, teslim et.',
  vehicles: ['serce'],
  level(ctx) {
    const d = ctx.data, n = Math.min(ctx.level, 8);
    d.drops = [];
    let prev = ctx.vehicle.position;
    for (let i = 0; i < n; i++) {
      const p = sidewalk(ctx, 60, 160 + Math.min(ctx.level, 10) * 18, prev);
      if (!p) continue;
      prev = p;
      d.drops.push({ p, done: false, h: ctx.blip(p, { marker: 'ring', radius: 2.4, label: 'Teslimat', route: i === 0 }) });
    }
    if (!d.drops.length) { ctx.later(1, () => courier.level(ctx)); return; }
    ctx.setTime(30 + 22 * d.drops.length);
    ctx.objective(d.drops.length === 1 ? 'Paketi teslim et.' : `${d.drops.length} paketi teslim et.`);
  },
  update(ctx) {
    const d = ctx.data, v = ctx.vehicle;
    if (!d.drops) return;
    let left = 0;
    for (const q of d.drops) {
      if (q.done) continue;
      if (dist2(v.position, q.p) < 5 && speedOf(v) < 6) {
        q.done = true; q.h.remove(); ctx.addTime(3);
        try { ctx.game.audio.play('pickup'); } catch (e) { /* optional */ }
        const nx = d.drops.find((r) => !r.done);
        if (nx && nx.h && nx.h.b) nx.h.b.route = true;
        continue;
      }
      left++;
    }
    ctx.counter('Paket', `${d.drops.length - left}/${d.drops.length}`);
    if (left === 0) { const n = d.drops.length; ctx.done(35 * n + 10 * ctx.level + Math.round(Math.max(0, ctx.time) * 2)); }
  },
  solve(ctx) {
    const d = ctx.data, q = d.drops && d.drops.find((r) => !r.done);
    if (!q) return false;
    ctx.vehicle.teleport(q.p.x, num(ctx.game.world.heightAt ? ctx.game.world.heightAt(q.p.x, q.p.z) : 0) + 0.4, q.p.z, ctx.vehicle.yaw);
    return true;
  },
};

export const JOB_TYPES = { taxi, ambulance, fire, police, courier };
