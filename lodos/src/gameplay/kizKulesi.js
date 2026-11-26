// kizKulesi — Kız Kulesi gameplay (created and updated by gameplay/activities.js; not a registered system).
//   · Door: a walk-in zone (kind 'tower', shop 'cafe') in front of the arched door of the tower's base building
//     (world/landmarks.js objects.maidenSite) → world/interiors.js room 'cafe': tea counter with a waiter (menu
//     activitiesShops CAFE_ITEMS, eaten seated, heals), tables, and the spiral stair: its "Kuleye çık" link leaves the
//     room straight onto the viewing balcony at the top of the tower (real world position, ≈ 17.5 m up, iron railing
//     with colliders — only a deliberate jump goes over it, into the sea).
//   · Balcony: at the lantern-room door the interact prompt "Aşağı in" goes back into the café, at the foot of the stair.
//   · Shuttle launch ("Kız Kulesi motoru"): a stop on the Üsküdar ferry pier head ("Kız Kulesi'ne git") and one on the
//     islet's landing jetty ("Üsküdar'a dön"): fade out, pay SHUTTLE_FARE, wait for the colliders at the far stop
//     (world.streaming.ready), teleport, fade in. Not in a vehicle, not during a mission, not with the police in
//     pursuit. Swimming / boating there works too (the jetty takes boats; sea steps + gaps in the islet parapet).
//   The causeway (Kız Kulesi Yolu) still reaches the islet by road.
// API: createKizKulesi(game, { interiors, addZone(z) }) → { site, zone, onTop (bool), busy (bool), stats,
//      goTop() → bool (from inside the café), goDown() → bool (from the balcony), ride(to: 'kule'|'uskudar') → bool,
//      update(dt) (every frame), dispose() }
// Events: 'kizkulesi:top' { on } (balcony reached / left), 'kizkulesi:ride' { to }.
export const SHUTTLE_FARE = 20;
const STOP_R = 1.6, RIDE_FADE = 0.45;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function createKizKulesi(game, { interiors, addZone } = {}) {
  let site = null, zone = null, tryT = 0, prompt = null, onTop = false, ride = null, stopArmed = { kule: true, uskudar: true };
  const markers = [];
  const stats = { rides: 0, tops: 0 };
  const offs = [];
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('activities', 'kizKulesi', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const notify = (text, seconds = 4) => { const u = ui(); if (u) safe(() => u.notify(text, { seconds })); };
  const P = () => game.player;

  function setPrompt(text, short) {
    const key = text || null;
    if (key === prompt) return;
    prompt = key;
    const u = ui();
    if (u) safe(() => u.prompt(key ? 'interact' : null, key || undefined));
    safe(() => game.input.setPrompt('interact', key ? short : null));
  }

  function setup() {
    const w = game.world, lm = real(w) && w.landmarks;
    const s = lm && lm.objects && lm.objects.maidenSite;
    if (!s || !s.door) return false;
    site = s;
    const d = s.door;
    zone = { kind: 'tower', id: 'kiz_kulesi', x: d.x + d.nx * 0.95, z: d.z + d.nz * 0.95, yaw: d.yaw, r: 0.95, marker: null, blip: null, inside: false, armed: true,
      color: 0x4fb3d9, blipType: null, label: 'Kız Kulesi', shown: false, shop: 'cafe', poi: 'viewpoint_kiz_kulesi', poiLabel: 'Kafe ve seyir balkonu', door: d,
      targets: { top: s.top } };
    if (addZone) safe(() => addZone(zone));
    if (real(game.markers)) {
      for (const st of [s.stop, s.uskudar]) if (st) { const m = safe(() => game.markers.add({ position: { x: st.x, y: 0.05, z: st.z }, type: 'ring', radius: 1.1, color: 0x4fb3d9, tag: 'activity' })); if (m) markers.push(m); }
    }
    return true;
  }

  const blocked = () => {
    const w = real(game.wanted) ? game.wanted : null;
    if (w && num(w.level) > 0 && (w.state === undefined || w.state === 'pursuit')) return 'Polis peşindeyken motorcu iskeleden ayrılmaz.';
    if (real(game.missions) && game.missions.active === true) return 'Motor şu an sefer yapmıyor. Önce işini bitir.';
    return null;
  };

  // ------------------------------------------------------------------ the shuttle launch
  function startRide(to) {
    const p = P(), dest = to === 'kule' ? site && site.stop : site && site.uskudar;
    if (ride || !dest || !p || p.inVehicle || p.alive === false || interiors && interiors.phase !== 'street') return false;
    const why = blocked();
    if (why) { notify(why); return false; }
    if (num(p.money) < SHUTTLE_FARE) { notify(`Motor ${SHUTTLE_FARE} ₺. Cebinde o kadar yok.`); safe(() => game.audio.play('ui_back')); return false; }
    safe(() => p.addMoney(-SHUTTLE_FARE));
    p.frozen = true;
    safe(() => p.character && p.character.move(0, 0, 0));
    setPrompt(null);
    const u = ui(); if (u) safe(() => u.fade(1, RIDE_FADE));
    safe(() => game.audio.play('ui_confirm'));
    ride = { to, dest, t: 0, ready: false, moved: false };
    const st = real(game.world) && game.world.streaming;
    if (st && typeof st.ready === 'function') Promise.resolve(safe(() => st.ready(dest.x, dest.z, { timeout: 3 }))).then(() => { if (ride) ride.ready = true; }, () => { if (ride) ride.ready = true; });
    else ride.ready = true;
    return true;
  }
  function updateRide(dt) {
    const p = P();
    ride.t += dt;
    if (!ride.moved && ride.t >= RIDE_FADE + 0.35 && (ride.ready || ride.t > 4)) {
      ride.moved = true;
      const d = ride.dest;
      if (p) safe(() => p.teleport(d.x, num(d.y, 0.05), d.z, num(d.yaw)));
      safe(() => game.cameraRig.snap(true));
      stopArmed[ride.to] = false;
      const u = ui(); if (u) { safe(() => u.fade(0, 0.7)); safe(() => u.hud.showArea(ride.to === 'kule' ? 'Kız Kulesi' : 'Üsküdar İskelesi', ride.to === 'kule' ? 'Kafe ve seyir balkonu' : 'Kız Kulesi motoru')); }
      stats.rides++;
      game.events.emit('kizkulesi:ride', { to: ride.to });
    }
    if (ride.moved && ride.t >= RIDE_FADE + 0.6) { if (p) p.frozen = false; ride = null; }
  }

  // ------------------------------------------------------------------ top of the tower
  function goTop() { return !!(interiors && interiors.inside && interiors.zone === zone && interiors.leave('top')); }
  function goDown() {
    if (!zone || !interiors || !onTopNow()) return false;
    setPrompt(null);
    return !!interiors.enter(zone, { at: 'stairs' });
  }
  function onTopNow() {
    const p = P();
    if (!site || !p || !p.position) return false;
    const dx = p.position.x - site.hatch.x, dz = p.position.z - site.hatch.z;
    return Math.abs(p.position.y - site.balconyY) < 2.2 && dx * dx + dz * dz < 64;
  }

  function update(dt) {
    if (!site) {
      tryT -= dt;
      if (tryT <= 0) { tryT = 1; setup(); }
      return;
    }
    if (ride) { updateRide(dt); return; }
    const p = P();
    if (!p || !p.position || game.mode !== 'play' || p.alive === false || p.inVehicle || game.paused || (interiors && interiors.phase !== 'street')) {
      if (onTop && (!p || p.alive === false || p.inVehicle)) { onTop = false; game.events.emit('kizkulesi:top', { on: false }); }
      setPrompt(null);
      return;
    }
    const px = p.position.x, py = p.position.y, pz = p.position.z;
    const top = onTopNow();
    if (top !== onTop) { onTop = top; if (top) stats.tops++; game.events.emit('kizkulesi:top', { on: top }); }
    let want = null, short = null, act = null;
    if (top) {
      const h = site.hatch;
      if (Math.hypot(px - h.x, pz - h.z) < h.r) { want = 'Aşağı in'; short = 'İn'; act = goDown; }
    } else if (Math.abs(py) < 2.5) {
      for (const [id, st] of [['uskudar', site.stop], ['kule', site.uskudar]]) {
        if (!st) continue;
        const near = Math.hypot(px - st.x, pz - st.z) < STOP_R;
        const arrive = id === 'uskudar' ? 'kule' : 'uskudar';             // the stop you arrive at after riding there
        if (!near) { stopArmed[arrive] = true; continue; }
        if (!stopArmed[arrive]) continue;
        want = id === 'kule' ? `Kız Kulesi'ne git · ${SHUTTLE_FARE} ₺` : `Üsküdar'a dön · ${SHUTTLE_FARE} ₺`;
        short = 'Bin'; act = () => startRide(id);
        break;
      }
    }
    setPrompt(want, short);
    if (act && safe(() => game.input.pressed('interact')) === true) act();
  }

  function onExit(e) {
    if (!e || e.zone !== zone || e.link !== 'top') return;
    const u = ui();
    if (u) safe(() => u.hud.showArea('Kız Kulesi', 'Seyir balkonu'));
    if (stats.tops === 0) notify('Boğaz ayaklarının altında. İnmek için fener odasının kapısına yaklaş.', 5);
  }
  offs.push(game.events.on('interior:exit', onExit));
  offs.push(game.events.on('player:wasted', () => { if (ride) { ride = null; const p = P(); if (p) p.frozen = false; } }));

  return {
    get site() { return site; },
    get zone() { return zone; },
    get onTop() { return onTop; },
    get busy() { return !!ride; },
    stats, goTop, goDown,
    ride: (to) => (site ? startRide(to === 'uskudar' ? 'uskudar' : 'kule') : false),
    update(dt) { safe(() => update(dt)); },
    dispose() {
      for (const off of offs) safe(off); offs.length = 0;
      for (const m of markers) safe(() => m.remove()); markers.length = 0;
      setPrompt(null);
      if (ride) { const p = P(); if (p) p.frozen = false; ride = null; }
    },
  };
}
