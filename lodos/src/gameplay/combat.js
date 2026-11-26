// Combat system: weapons, inventories, hitscan fire, melee, explosions and auto-aim. See ARCHITECTURE.md ("combat").
// Helpers: combatWeapons.js (catalogue), combatExplosions.js (blasts + chain reactions), combatRockets.js (visible
// projectiles: the rocket launcher), weaponModels.js (meshes).
//
// API beyond the contract
//   WEAPONS[id] also carries: model, reserveMax, reloadTime, recoil, noise, heat, falloffStart, falloffMin, defaultAmmo, sound.
//   WEAPON_IDS, FIREARM_IDS, TUNING (mutable balance knobs), stats { shots, hits, rays, raysPeak, explosions }.
//   inventoryOf(owner) → inventory|null      the inventory created for an entity (loot drops, HUD, AI)
//   isHostile(a, b) → bool                   default team hostility used by autoAim
//   fire(owner, origin, direction, { inventory, spreadMul?=1 })   spreadMul scales the cone (AI accuracy)
//   autoAim(owner, { range, cone, teams, direction? })             direction: optional reference forward (Vector3)
//   reset()                                  drop queued explosions / pending punches / rockets in flight (new game, respawn)
//   autoAim opts.air: true also considers the police helicopter (game.police.heli) when its team is hostile
//   leadAim(origin, target, weaponId, out) → out   unit direction from origin that hits `target` (entity with position
//                                            [+ velocity]) with that weapon's projectile (lead + drop); hitscan: straight
//   aimPoint(target, out) → out              where to aim a blast weapon at an entity (vehicle centre / chest)
//   rockets                                  the projectile pool { active, list, stats { launched, detonated } }
//   modifiers                                null | { melee(owner) → { damage, knock, strike, rate, delay, reach } | null,
//                                            weapon(owner, id) → { spread, reload, rate } | null } — per-owner multipliers
//                                            (gameplay/fitness.js: body stats, fighting styles, weapon skills). Called once
//                                            per melee() / shot / reload / spread query; return a reused object, no allocation.
//                                            strike = characterStrikes STRIKE id passed to owner.punch(kind).
//   Projectile weapons (WEAPONS[id].projectile, e.g. 'rocket'): fire() launches a visible rocket instead of a hitscan
//     ray (same cadence / ammo / reload / 'combat:shot' rules, works for any owner incl. AI), plus backblast smoke behind
//     the tube; it explodes on impact through combat.explode (see combatRockets.js).
//   Bolt-action weapons (WEAPONS[id].bolt): fire() sets model.userData.boltT / boltDur (characterAnim plays the bolt).
//   reload() sets model.userData.reloadT / reloadDur (characterAnim plays the reload); the rocket model's warhead child
//     is hidden while the tube is empty.
//   Inventory extras: owner, isReloading, reloadProgress (0..1), canFire(), spread() (current cone half-angle, rad —
//     crosshair), addAmmo(id, n) → added, clear() (back to fists), setHolstered(bool) (hide the model, e.g. while
//     driving), refreshModel() (re-attach after the hand bone changed), model (current mesh|null), infiniteReserve (bool, for AI),
//     onChange (fn(inventory)|null, called on any ammo / weapon / reload change), serialize() / deserialize(data), dispose().
//     ammo(id?) returns the LIVE slot { mag, reserve } (read-only for callers, no allocation); list() returns a live array.
//     give(id, ammo?) adds the weapon (first magazine loaded, rest to the reserve, auto-selected when holding fists) or,
//     if already owned, adds the rounds to the reserve. Ammo for a weapon that is not owned yet is kept in reserve.
//
// Rules worth knowing
//   Event payloads of 'combat:shot' / 'combat:hit' and the damage `info` objects are pooled: copy what you keep.
//   'combat:hit' also carries { headshot, weapon }.
//   Head shot (×TUNING.headshotMul): a bullet that hits a standing character more than
//   TUNING.headshotHeight (1.45 m) above its feet, or whose ray passes through the head sphere (character.head(),
//   radius TUNING.headRadius) before anything else — the head is a real hit volume even above the collision capsule.
//   fire() opts.spreadMul = 0 gives a perfectly accurate shot (the player's first aimed shot at a head).
//   Vehicles take ×0.6 bullet damage. Cabin rule: a bullet that strikes the upper 45 % of the hull (the glasshouse) of an
//   occupied vehicle has a 35 % chance to also wound the occupant sitting closest to the hit point for 70 % of the
//   bullet's damage. The shooter's own vehicle is never hit.
//   Ray budget: at most TUNING.raysPerFrame hitscan rays per frame. AI shots that do not fit are refused (fire() returns
//   false without spending ammo or cadence) so the player's shots are never dropped; an AI shotgun blast may be cast with
//   fewer, proportionally stronger pellets.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GROUPS } from '../core/config.js';
import { clamp, clamp01 } from '../core/util.js';
import { WEAPONS, WEAPON_IDS, FIREARM_IDS, damageFalloff } from './combatWeapons.js';
import { createWeaponModel, applyGrip, disposeWeaponModels } from './weaponModels.js';
import { createExplosions } from './combatExplosions.js';
import { createRockets, leadDirection } from './combatRockets.js';
import { WEAPON_BACK } from './weaponModels.js';

export { WEAPONS, WEAPON_IDS, FIREARM_IDS };

export const TUNING = {
  raysPerFrame: 32, playerReserve: 10,
  headshotHeight: 1.45, headshotMul: 2, headRadius: 0.14,
  vehicleMul: 0.6, cabinBand: 0.55, cabinChance: 0.35, cabinMul: 0.7,
  heatSpread: 1.6, heatHold: 0.15, heatRecover: 2.5,
  moveSpread: 0.8, airSpread: 1.5,
  drawTime: 0.22,
  meleeRange: 1.5, meleeCos: 0.45, meleeDelay: 0.16, meleeKnock: 2.6,
  impactSoundsPerFrame: 2, decalsPerFrame: 4,
};

const BULLET_MASK = GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.CHARACTER | GROUPS.PROP;
const EPS = 1e-6;
const T_PLAYER = ['gang'], T_PLAYER_WANTED = ['gang', 'police'], T_GANG = ['player', 'police', 'ally'];
const T_POLICE = ['gang'], T_POLICE_WANTED = ['gang', 'player'], T_ALLY = ['gang'];
const UP = new THREE.Vector3(0, 1, 0);

// module-level temporaries (no per-shot allocations)
const _dir = new THREE.Vector3(), _right = new THREE.Vector3(), _up2 = new THREE.Vector3(), _pd = new THREE.Vector3();
const _end = new THREE.Vector3(), _hp = new THREE.Vector3(), _hn = new THREE.Vector3(), _v0 = new THREE.Vector3();
const _eye = new THREE.Vector3(), _tp = new THREE.Vector3(), _fwd = new THREE.Vector3(), _mp = new THREE.Vector3();
const _ci = new CANNON.Vec3(), _cp = new CANNON.Vec3();
const _ignore = [null, null];
const _rayOpts = { mask: BULLET_MASK, ignoreBodies: _ignore };
const _losOpts = { mask: GROUPS.STATIC };
const _queryPos = new THREE.Vector3();
const _hc = new THREE.Vector3();
const _headHit = { body: null, entity: null, point: new THREE.Vector3(), normal: new THREE.Vector3(), distance: 0 };

export function createCombat(game) {
  const _expEvt = { position: null, radius: 7, source: null }; // reused 'combat:explosion' payload
  const events = game.events;
  const inventories = new WeakMap();
  const meleeState = new WeakMap();
  const modsMelee = (owner) => { const m = combat.modifiers; return m && typeof m.melee === 'function' ? m.melee(owner) : null; };
  const modsWeapon = (owner, id) => { const m = combat.modifiers; return owner && m && typeof m.weapon === 'function' ? m.weapon(owner, id) : null; };
  const mul = (v) => (typeof v === 'number' && v > 0 && v < 100 ? v : 1);
  const reloading = [];          // inventories with a reload in progress
  const offs = [];
  const stats = { shots: 0, hits: 0, rays: 0, raysPeak: 0, explosions: 0 };

  // ------------------------------------------------------------------ pooled payloads
  const infos = [];
  for (let i = 0; i < 16; i++) infos.push({ source: null, type: 'bullet', point: new THREE.Vector3(), direction: new THREE.Vector3(), weapon: '', headshot: false });
  let infoN = 0;
  function nextInfo(source, type, point, direction, weapon) {
    const info = infos[infoN]; infoN = (infoN + 1) % infos.length;
    info.source = source; info.type = type; info.weapon = weapon; info.headshot = false;
    info.point.copy(point); info.direction.copy(direction);
    return info;
  }
  const shotEvt = { owner: null, position: new THREE.Vector3(), weapon: '', noise: 0 };
  const hitEvt = { owner: null, target: null, damage: 0, point: new THREE.Vector3(), headshot: false, weapon: '' };
  function emitHit(owner, target, damage, point, headshot, weapon) {
    stats.hits++;
    hitEvt.owner = owner; hitEvt.target = target; hitEvt.damage = damage; hitEvt.headshot = !!headshot; hitEvt.weapon = weapon;
    hitEvt.point.copy(point);
    events.emit('combat:hit', hitEvt);
    hitEvt.owner = null; hitEvt.target = null;
  }

  const explosions = createExplosions(game, { nextInfo, emitHit });
  const rockets = createRockets(game, { nextInfo, emitHit, explode: (pos, o) => combat.explode(pos, o) });

  // ------------------------------------------------------------------ feedback helpers (guard stubs, reuse option objects)
  const fxOpts = { position: new THREE.Vector3(), normal: new THREE.Vector3(), scale: 1, color: undefined, count: undefined };
  function emitFx(type, position, normal, scale, color, count) {
    const fx = game.fx;
    if (!fx || fx.isStub) return;
    fxOpts.position.copy(position); fxOpts.normal.copy(normal); fxOpts.scale = scale; fxOpts.color = color; fxOpts.count = count;
    fx.emit(type, fxOpts);
  }
  const sndOpts = { position: null, volume: 1, pitch: 1 };
  const sndPos = new THREE.Vector3();
  function playAt(name, position, volume, pitchJitter) {
    const audio = game.audio;
    if (!audio || audio.isStub) return;
    if (position) { sndPos.copy(position); sndOpts.position = sndPos; } else sndOpts.position = null;
    sndOpts.volume = volume;
    sndOpts.pitch = pitchJitter ? 1 + (game.rng.next() - 0.5) * pitchJitter : 1;
    audio.play(name, sndOpts);
  }
  let fbFrame = -1, impactSounds = 0, decals = 0;
  function frameBudgets() {
    const f = game.time.frame;
    if (f === fbFrame) return;
    fbFrame = f; impactSounds = 0; decals = 0; stats.rays = 0;
  }
  function impactSound(name, position, volume) {
    if (impactSounds >= TUNING.impactSoundsPerFrame) return;
    impactSounds++;
    playAt(name, position, volume, 0.12);
  }
  function ray(from, to, opts) {
    stats.rays++;
    if (stats.rays > stats.raysPeak) stats.raysPeak = stats.rays;
    return game.physics.raycast(from, to, opts);
  }

  function isPlayer(owner) {
    if (!owner) return false;
    if (owner.kind === 'player') return true;
    const p = game.player;
    return !!p && !p.isStub && p.character === owner;
  }
  function wantedLevel() {
    const w = game.wanted;
    return w && !w.isStub && typeof w.level === 'number' ? w.level : 0;
  }
  function defaultTeams(owner) {
    switch (owner.team) {
      case 'player': return wantedLevel() > 0 ? T_PLAYER_WANTED : T_PLAYER;
      case 'gang': return T_GANG;
      case 'police': return wantedLevel() > 0 ? T_POLICE_WANTED : T_POLICE;
      case 'ally': return T_ALLY;
      default: return null;
    }
  }
  function isHostile(a, b) {
    if (!a || !b || a === b) return false;
    const teams = defaultTeams(a);
    return !!teams && teams.indexOf(b.team) >= 0;
  }

  // ------------------------------------------------------------------ inventory
  function createInventory(owner) {
    const slots = {};
    for (const id of WEAPON_IDS) slots[id] = { mag: 0, reserve: 0, owned: id === 'fist' };
    const owned = ['fist'];
    const models = {};
    let holstered = false;

    const changed = () => { if (typeof inv.onChange === 'function') { try { inv.onChange(inv); } catch (err) { game._report('combat', 'inventory.onChange', err); } } };
    const rebuildOwned = () => { owned.length = 0; for (const id of WEAPON_IDS) if (slots[id].owned) owned.push(id); };
    function attach() {
      if (inv.model) { inv.model.removeFromParent(); inv.model = null; }
      const hand = owner && owner.rightHand;
      if (holstered || inv.current === 'fist' || !hand || !hand.isObject3D) return;
      let m = models[inv.current];
      if (!m) { m = models[inv.current] = createWeaponModel(inv.current); if (!m) return; }
      applyGrip(m, inv.current);
      hand.add(m);
      inv.model = m;
      syncModel();
    }
    /** Moving parts / animation timers of the held model follow the inventory state. */
    function syncModel() {
      const m = inv.model;
      if (!m) return;
      const ud = m.userData;
      if (ud.warhead) ud.warhead.visible = slots[inv.current].mag > 0;
      if (!inv.isReloading) ud.reloadT = 0;
      else { ud.reloadDur = Math.max(1e-3, inv._reloadEnd - inv._reloadStart); ud.reloadT = Math.max(0, inv._reloadEnd - game.time.elapsed); }
    }
    function cancelReload() {
      if (!inv.isReloading) return;
      inv.isReloading = false;
      if (inv.model) inv.model.userData.reloadT = 0;
      const i = reloading.indexOf(inv);
      if (i >= 0) reloading.splice(i, 1);
    }

    const inv = {
      owner, current: 'fist', isReloading: false, onChange: null, model: null, infiniteReserve: false,
      _nextShot: 0, _readyAt: 0, _heat: 0, _lastShot: -10, _dryAt: -10, _reloadStart: 0, _reloadEnd: 0,

      ammo(id) { return slots[id || inv.current] || slots.fist; },
      has(id) { return !!slots[id] && slots[id].owned; },
      list() { return owned; },

      give(id, ammo) {
        const w = WEAPONS[id], s = slots[id];
        if (!w || !s || w.melee) return false;
        let n = ammo === undefined || ammo === null ? w.defaultAmmo : Math.floor(ammo);
        if (!(n >= 0)) n = 0;
        if (!s.owned) {
          s.owned = true;
          rebuildOwned();
          n += s.reserve; s.reserve = 0;                    // rounds collected before owning the weapon
          s.mag = Math.min(w.mag, n);
          s.reserve = Math.min(w.reserveMax, n - s.mag);
          if (inv.current === 'fist') inv.select(id); else changed();
        } else {
          s.reserve = Math.min(w.reserveMax, s.reserve + n);
          if (id === inv.current && s.mag === 0 && !inv.isReloading) inv.reload(); else changed();
        }
        return true;
      },
      addAmmo(id, n) {
        const w = WEAPONS[id], s = slots[id];
        if (!w || !s || w.melee || !(n > 0)) return 0;
        const before = s.reserve;
        s.reserve = Math.min(w.reserveMax, s.reserve + Math.floor(n));
        if (s.owned && id === inv.current && s.mag === 0 && !inv.isReloading) inv.reload(); else changed();
        return s.reserve - before;
      },
      select(id) {
        if (!inv.has(id)) return false;
        if (id === inv.current) return true;
        cancelReload();
        inv.current = id;
        inv._heat = 0;
        inv._readyAt = game.time.elapsed + (id === 'fist' ? 0 : TUNING.drawTime);
        inv._nextShot = 0;
        attach();
        const s = slots[id];
        if (!WEAPONS[id].melee && s.mag === 0 && s.reserve > 0) inv.reload(); else changed();
        return true;
      },
      next() { const i = owned.indexOf(inv.current); return inv.select(owned[(i + 1) % owned.length]); },
      prev() { const i = owned.indexOf(inv.current); return inv.select(owned[(i - 1 + owned.length) % owned.length]); },

      reload() {
        const w = WEAPONS[inv.current], s = slots[inv.current];
        if (w.melee || inv.isReloading || s.mag >= w.mag || (s.reserve <= 0 && !inv.infiniteReserve)) return false;
        const now = game.time.elapsed;
        inv.isReloading = true;
        const wm = modsWeapon(owner, w.id);
        inv._reloadStart = now; inv._reloadEnd = now + w.reloadTime * (wm ? mul(wm.reload) : 1);
        reloading.push(inv);
        syncModel();
        const pos = isPlayer(owner) ? null : (owner && owner.position) || null;
        playAt('reload', pos, pos ? 0.8 : 1, 0.06);
        changed();
        return true;
      },
      _finishReload() {
        const w = WEAPONS[inv.current], s = slots[inv.current];
        inv.isReloading = false;
        const need = w.mag - s.mag;
        const n = inv.infiniteReserve ? need : Math.min(need, s.reserve);
        s.mag += n;
        if (!inv.infiniteReserve) s.reserve -= n;
        syncModel();
        changed();
      },
      get reloadProgress() {
        if (!inv.isReloading) return 1;
        return clamp01((game.time.elapsed - inv._reloadStart) / Math.max(1e-3, inv._reloadEnd - inv._reloadStart));
      },
      canFire() {
        const w = WEAPONS[inv.current], now = game.time.elapsed;
        if (w.melee) return true;
        return !inv.isReloading && slots[inv.current].mag > 0 && now >= inv._readyAt && now + EPS >= inv._nextShot;
      },
      /** Current cone half-angle in radians (heat + movement), for crosshairs. */
      spread() { return spreadOf(inv, WEAPONS[inv.current], 1, game.time.elapsed); },

      clear() {
        cancelReload();
        for (const id of WEAPON_IDS) { const s = slots[id]; s.mag = 0; s.reserve = 0; s.owned = id === 'fist'; }
        rebuildOwned();
        inv.current = 'fist';
        attach();
        changed();
      },
      setHolstered(on) { on = !!on; if (on === holstered) return; holstered = on; attach(); },
      refreshModel() { attach(); },

      serialize() {
        const weapons = {};
        for (const id of FIREARM_IDS) { const s = slots[id]; if (s.owned || s.reserve > 0) weapons[id] = { owned: s.owned, mag: s.mag, reserve: s.reserve }; }
        return { current: inv.current, weapons };
      },
      deserialize(data) {
        inv.clear();
        const ws = data && data.weapons;
        if (ws && typeof ws === 'object') {
          for (const id of FIREARM_IDS) {
            const d = ws[id], w = WEAPONS[id], s = slots[id];
            if (!d || typeof d !== 'object') continue;
            s.owned = d.owned !== false;
            s.mag = s.owned ? clamp(Math.floor(+d.mag) || 0, 0, w.mag) : 0;
            s.reserve = clamp(Math.floor(+d.reserve) || 0, 0, w.reserveMax);
          }
          rebuildOwned();
        }
        if (data && inv.has(data.current)) inv.select(data.current);
        changed();
      },
      _syncModel: syncModel,
      dispose() {
        cancelReload();
        if (inv.model) { inv.model.removeFromParent(); inv.model = null; }
        for (const id of Object.keys(models)) delete models[id];
        inv.onChange = null;
        if (owner && inventories.get(owner) === inv) inventories.delete(owner);
      },
    };
    if (owner && typeof owner === 'object') inventories.set(owner, inv);
    return inv;
  }

  function spreadOf(inv, w, spreadMul, now) {
    if (w.melee) return 0;
    let heat = inv._heat;
    const idle = now - inv._lastShot - TUNING.heatHold;
    if (idle > 0) heat = Math.max(0, heat - idle * TUNING.heatRecover);
    let move = 1;
    const o = inv.owner, v = o && o.velocity;
    if (v) {
      const sp = Math.hypot(v.x, v.z);
      if (sp > 0.2) move += clamp01(sp / 6) * TUNING.moveSpread;
      if (o.onGround === false && !o.vehicle) move *= TUNING.airSpread;
    }
    const wm = modsWeapon(o, w.id);
    const s = w.spread * (1 + heat * TUNING.heatSpread) * move * spreadMul * (wm ? mul(wm.spread) : 1);
    return s > 0 && isFinite(s) ? s : 0;
  }

  // ------------------------------------------------------------------ fire
  function fire(owner, origin, direction, opts) {
    const inv = opts && opts.inventory;
    if (!owner || !inv || !origin || !direction || owner.alive === false) return false;
    const w = WEAPONS[inv.current];
    if (!w) return false;
    if (w.melee) return melee(owner);
    const physics = game.physics;
    if (!physics || physics.isStub) return false;
    const now = game.time.elapsed;
    if (inv.isReloading || now < inv._readyAt || now + EPS < inv._nextShot) return false;
    const dl = Math.sqrt(direction.x * direction.x + direction.y * direction.y + direction.z * direction.z);
    if (!(dl > 1e-6) || !isFinite(dl) || !isFinite(origin.x + origin.y + origin.z)) return false;

    const slot = inv.ammo(inv.current);
    if (slot.mag <= 0) {
      if (!inv.reload() && now - inv._dryAt > 0.28) {
        inv._dryAt = now;
        playAt('gun_empty', isPlayer(owner) ? null : origin, 0.9, 0);
      }
      return false;
    }

    if (w.projectile) return fireProjectile(owner, inv, w, slot, origin, direction, dl, now, opts.spreadMul >= 0 ? opts.spreadMul : 1);

    frameBudgets();
    const player = isPlayer(owner);
    let pellets = w.pellets;
    if (!player) {
      const avail = TUNING.raysPerFrame - TUNING.playerReserve - stats.rays;
      if (avail < 1) return false;
      if (pellets > avail) pellets = avail;
    } else {
      const avail = TUNING.raysPerFrame - stats.rays;
      if (pellets > avail) pellets = Math.max(1, avail);
    }
    const pelletScale = w.pellets / pellets;

    // cadence: carry the sub-frame remainder so the average rate matches rpm exactly at any frame rate
    const wmr = modsWeapon(owner, w.id);
    const interval = (60 / w.rpm) * (wmr ? mul(wmr.rate) : 1);
    const frame = Math.max(game.time.dt || 0, 1 / 60) * 1.01;
    inv._nextShot = (inv._nextShot > 0 && now - inv._nextShot < frame) ? inv._nextShot + interval : now + interval;

    slot.mag--;
    let spreadMul = opts.spreadMul;
    if (!(spreadMul >= 0)) spreadMul = 1;
    const spread = spreadOf(inv, w, spreadMul, now);
    // heat bookkeeping (lazy decay since the previous shot)
    const idle = now - inv._lastShot - TUNING.heatHold;
    if (idle > 0) inv._heat = Math.max(0, inv._heat - idle * TUNING.heatRecover);
    inv._heat = Math.min(1, inv._heat + w.heat);
    inv._lastShot = now;

    _dir.set(direction.x / dl, direction.y / dl, direction.z / dl);
    // orthonormal basis around the aim direction
    if (Math.abs(_dir.y) > 0.99) _right.set(1, 0, 0); else _right.crossVectors(_dir, UP).normalize();
    _up2.crossVectors(_right, _dir);

    _ignore[0] = owner.body || null;
    _ignore[1] = (owner.vehicle && owner.vehicle.body) || null;
    _rayOpts.mask = BULLET_MASK;

    // A muzzle poking through a wall must not shoot past it: one ray from the chest to the muzzle.
    let blocked = false;
    if (!owner.vehicle && typeof owner.chest === 'function') {
      _v0.copy(origin);
      owner.chest(_v0);
      if (isFinite(_v0.x + _v0.y + _v0.z) && _v0.distanceToSquared(origin) > 0.01) {
        const hit = ray(_v0, origin, _losOpts);
        if (hit) { blocked = true; _hp.copy(hit.point); _hn.copy(hit.normal); }
      }
    }
    const rng = game.rng;
    if (blocked) {
      emitFx('hit_puff', _hp, _hn, 0.7);
      impactSound('bullet_impact', _hp, 0.7);
    } else {
      const tracerEvery = pellets > 4 ? 2 : 1;
      for (let i = 0; i < pellets; i++) {
        // stratified sample of the cone: even angular sectors, uniform radius
        const ang = ((i + rng.next()) / pellets) * Math.PI * 2;
        const rad = Math.tan(spread * Math.sqrt(rng.next()));
        const cx = Math.cos(ang) * rad, cy = Math.sin(ang) * rad;
        _pd.set(_dir.x + _right.x * cx + _up2.x * cy, _dir.y + _right.y * cx + _up2.y * cy, _dir.z + _right.z * cx + _up2.z * cy).normalize();
        _end.set(origin.x + _pd.x * w.range, origin.y + _pd.y * w.range, origin.z + _pd.z * w.range);
        let hit = ray(origin, _end, _rayOpts);
        const head = headRay(owner, origin, _pd, hit ? hit.distance : w.range, hit ? hit.entity : null);
        if (head) hit = head;
        if (hit) {
          _end.copy(hit.point);
          resolveHit(owner, w, hit, w.damage * pelletScale, _pd, !!head);
        }
        if (i % tracerEvery === 0 && game.fx && !game.fx.isStub) game.fx.tracer(origin, _end, w.tracer);
      }
    }
    _ignore[0] = null; _ignore[1] = null;

    // muzzle feedback
    emitFx('muzzle', origin, _dir, 0.6 + w.recoil * 0.6);
    if (game.fx && !game.fx.isStub) game.fx.flash(origin, 0xffc070, 1.2 + w.recoil * 1.6, 0.06);
    if (player) playAt(w.sound, null, 1.1, 0.05); else playAt(w.sound, origin, 1, 0.08);
    shotDone(owner, inv, w, slot, origin, player);
    return true;
  }

  /** Shared tail of a shot: recoil, camera / haptics, bolt timer, 'combat:shot', auto reload. */
  function shotDone(owner, inv, w, slot, origin, player) {
    if (typeof owner.recoil === 'function') owner.recoil();
    if (player) {
      const rig = game.cameraRig;
      if (rig && !rig.isStub) rig.shake(w.shake > 0 ? w.shake : 0.05 + w.recoil * 0.13, 0.1 + w.recoil * 0.08 + (w.shake > 0.3 ? 0.2 : 0));
      if (game.input && !game.input.isStub) game.input.vibrate(8 + Math.round(w.recoil * 28) + (w.projectile ? 40 : 0));
    }
    if (w.bolt && inv.model && slot.mag > 0) { const ud = inv.model.userData; ud.boltDur = 60 / w.rpm; ud.boltT = ud.boltDur; }
    if (inv.model) inv._syncModel();

    stats.shots++;
    shotEvt.owner = owner; shotEvt.weapon = w.id; shotEvt.noise = w.noise; shotEvt.position.copy(origin);
    events.emit('combat:shot', shotEvt);
    shotEvt.owner = null;

    if (slot.mag === 0) { if (!inv.reload() && typeof inv.onChange === 'function') inv.onChange(inv); }
    else if (typeof inv.onChange === 'function') inv.onChange(inv);
  }

  // ------------------------------------------------------------------ projectile weapons (rocket launcher)
  const _bb = new THREE.Vector3(), _bbN = new THREE.Vector3(), _bbV = new THREE.Vector3();
  const _bbFx = { position: new THREE.Vector3(), normal: new THREE.Vector3(), velocity: new THREE.Vector3(), scale: 0.85, count: 6 };
  function fireProjectile(owner, inv, w, slot, origin, direction, dl, now, spreadMul) {
    const player = isPlayer(owner);
    const interval = 60 / w.rpm;
    inv._nextShot = now + interval;
    slot.mag--;
    const spread = spreadOf(inv, w, spreadMul, now);
    inv._lastShot = now;
    _dir.set(direction.x / dl, direction.y / dl, direction.z / dl);
    if (spread > 0) {
      if (Math.abs(_dir.y) > 0.99) _right.set(1, 0, 0); else _right.crossVectors(_dir, UP).normalize();
      _up2.crossVectors(_right, _dir);
      const ang = game.rng.next() * Math.PI * 2, rad = Math.tan(spread * Math.sqrt(game.rng.next()));
      _dir.addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_up2, Math.sin(ang) * rad).normalize();
    }
    // a muzzle poking through a wall: the rocket leaves from the chest side of it (and hits that wall)
    _v0.copy(origin);
    if (!owner.vehicle && typeof owner.chest === 'function') {
      owner.chest(_mp);
      if (isFinite(_mp.x + _mp.y + _mp.z) && _mp.distanceToSquared(origin) > 0.01) {
        const physics = game.physics;
        const hit = physics && !physics.isStub ? ray(_mp, origin, _losOpts) : null;
        if (hit) _v0.copy(hit.point).addScaledVector(_dir, -0.3);
      }
    }
    rockets.launch(owner, w, _v0, _dir);

    // feedback: muzzle flash + smoke forward, backblast behind the tube
    emitFx('muzzle', origin, _dir, 1.6);
    const fx = game.fx;
    if (fx && !fx.isStub) {
      fx.flash(origin, 0xffb060, 4, 0.12);
      const back = WEAPON_BACK[w.id], m = inv.model;
      if (back && m && m.parent) { m.updateWorldMatrix(true, false); _bb.set(back[0], back[1], back[2]).applyMatrix4(m.matrixWorld); }
      else _bb.copy(origin).addScaledVector(_dir, -1.1);
      _bbN.copy(_dir).negate();
      const bb = (w.projectile && w.projectile.backblast) || 3;
      _bbV.copy(_bbN).multiplyScalar(bb * 2).y += 1.5;
      _bbFx.position.copy(_bb); _bbFx.normal.copy(_bbN); _bbFx.velocity.copy(_bbV);
      fx.emit('tire_smoke', _bbFx);
      emitFx('muzzle', _bb, _bbN, 1.1);
      emitFx('dust', _bb, _bbN, 0.9, 0x9a8f7a, 5);
    }
    playAt(w.sound, player ? null : origin, player ? 1.15 : 1, 0.04);
    shotDone(owner, inv, w, slot, origin, player);
    return true;
  }

  /** Aim point on an entity for a blast weapon: vehicle centre (a little up), else the chest. */
  function aimPoint(target, out) {
    if (!target || !target.position) return out;
    if (target.kind === 'vehicle') return out.set(target.position.x, target.position.y + (target.type === 'heli' ? 0 : 0.6), target.position.z);
    if (typeof target.chest === 'function') { const c = target.chest(out); if (c && c !== out) out.copy(c); if (isFinite(out.x + out.y + out.z)) return out; }
    return out.set(target.position.x, target.position.y + 1.1, target.position.z);
  }
  const _la = new THREE.Vector3(), _lv = new THREE.Vector3();
  function leadAim(origin, target, weaponId, out) {
    out = out || new THREE.Vector3();
    if (!origin || !target || !target.position) return out.set(0, 0, 1);
    aimPoint(target, _la);
    const w = WEAPONS[weaponId], P = w && w.projectile;
    const v = target.velocity && isFinite(target.velocity.x) ? target.velocity
      : target.body && target.body.velocity ? _lv.set(target.body.velocity.x, target.body.velocity.y, target.body.velocity.z) : null;
    if (!P) { out.subVectors(_la, origin); const l = out.length(); return l > 1e-6 ? out.multiplyScalar(1 / l) : out.set(0, 0, 1); }
    return leadDirection(origin, _la, v, P.speed, P.gravity, out);
  }

  /**
   * Closest head sphere along the ray (origin o, unit direction d) nearer than maxDist; the character the physics ray
   * already hit may be up to 0.4 m further (the ray clipped its capsule just below the head). Returns the shared
   * _headHit or null.
   */
  function headRay(owner, o, d, maxDist, hitEntity) {
    const chars = game.characters;
    const list = chars && !chars.isStub ? chars.list : null;
    if (!Array.isArray(list)) return null;
    const R = TUNING.headRadius, r2 = R * R;
    let best = Infinity, found = null;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c === owner || c.alive === false || c.vehicle || c.state === 'ragdoll' || !c.position || typeof c.head !== 'function') continue;
      const limit = c === hitEntity ? maxDist + 0.4 : maxDist;
      // cheap reject against an approximate head point first (head() walks the bone chain)
      const px = c.position.x - o.x, py = c.position.y + 1.65 - o.y, pz = c.position.z - o.z;
      const t0 = px * d.x + py * d.y + pz * d.z;
      if (t0 < 0 || t0 > limit + 0.6) continue;
      const qx = px - d.x * t0, qy = py - d.y * t0, qz = pz - d.z * t0;
      if (qx * qx + qy * qy + qz * qz > 0.5) continue;
      c.head(_hc);
      const lx = _hc.x - o.x, ly = _hc.y - o.y, lz = _hc.z - o.z;
      const tc = lx * d.x + ly * d.y + lz * d.z;
      if (tc <= 0) continue;
      const d2 = lx * lx + ly * ly + lz * lz - tc * tc;
      if (d2 > r2) continue;
      const t = tc - Math.sqrt(r2 - d2);
      if (t < 0.05 || t > limit || t >= best) continue;
      best = t; found = c;
    }
    if (!found) return null;
    found.head(_hc);
    _headHit.point.copy(o).addScaledVector(d, best);
    _headHit.normal.subVectors(_headHit.point, _hc).normalize();
    _headHit.distance = best; _headHit.entity = found; _headHit.body = found.body || null;
    return _headHit;
  }

  /** Apply one bullet to whatever the ray hit. `hit` is the shared raycast result: everything is copied first. */
  function resolveHit(owner, w, hit, baseDamage, dir, headHit) {
    const body = hit.body, entity = hit.entity, dist = hit.distance;
    _hp.copy(hit.point); _hn.copy(hit.normal);
    const group = body ? body.collisionFilterGroup : (headHit ? GROUPS.CHARACTER : GROUPS.STATIC);
    const dmg = baseDamage * damageFalloff(w, dist);
    const canDamage = !!entity && typeof entity.takeDamage === 'function';

    if (entity && entity.kind === 'vehicle') {
      emitFx('sparks', _hp, _hn, 0.8);
      impactSound(game.rng.next() < 0.3 ? 'ricochet' : 'bullet_impact', _hp, 0.8);
      push(body, dir, 45);
      if (canDamage && entity.alive !== false) {
        const info = nextInfo(owner, 'bullet', _hp, dir, w.id);
        let dealt = entity.takeDamage(dmg * TUNING.vehicleMul, info);
        if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = dmg * TUNING.vehicleMul;
        emitHit(owner, entity, dealt, _hp, false, w.id);
      }
      cabinHit(owner, w, entity, body, dmg, dir);
      return;
    }
    if (canDamage && ((group & GROUPS.CHARACTER) !== 0 || entity.kind === 'ped' || entity.kind === 'npc' || entity.kind === 'cop' || entity.kind === 'player')) {
      let amount = dmg, head = false;
      if (entity.alive !== false && !entity.vehicle && entity.state !== 'ragdoll' && entity.position
        && (headHit || _hp.y - entity.position.y > TUNING.headshotHeight)) { amount *= TUNING.headshotMul; head = true; }
      emitFx('hit_puff', _hp, _hn, head ? 1.1 : 0.8, 0x8f1d1d);
      impactSound('bullet_flesh', _hp, 0.9);
      if (entity.alive !== false) {
        const info = nextInfo(owner, 'bullet', _hp, dir, w.id);
        info.headshot = head;
        let dealt = entity.takeDamage(amount, info);
        if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = amount;
        emitHit(owner, entity, dealt, _hp, head, w.id);
      }
      return;
    }
    // static world or a knockable prop
    emitFx('hit_puff', _hp, _hn, 0.7);
    if ((group & GROUPS.PROP) !== 0) {
      impactSound('bullet_impact', _hp, 0.7);
      push(body, dir, 22);
      if (canDamage && entity.alive !== false) {
        const info = nextInfo(owner, 'bullet', _hp, dir, w.id);
        let dealt = entity.takeDamage(dmg, info);
        if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = dmg;
        emitHit(owner, entity, dealt, _hp, false, w.id);
      }
      return;
    }
    impactSound(game.rng.next() < 0.1 ? 'ricochet' : 'bullet_impact', _hp, 0.7);
    if (decals < TUNING.decalsPerFrame && game.fx && !game.fx.isStub) { decals++; game.fx.decal('bullet', _hp, _hn, 0.12); }
  }

  /** Small physical nudge at the hit point (dynamic bodies only). */
  function push(body, dir, impulse) {
    if (!body || body.type !== CANNON.Body.DYNAMIC || !(body.mass > 0)) return;
    _ci.set(dir.x * impulse, dir.y * impulse, dir.z * impulse);
    _cp.set(_hp.x - body.position.x, _hp.y - body.position.y, _hp.z - body.position.z);
    body.wakeUp();
    body.applyImpulse(_ci, _cp);
  }

  /** Cabin rule (see header): bullets through the glasshouse may wound an occupant. */
  function cabinHit(owner, w, vehicle, body, dmg, dir) {
    if (vehicle.alive === false || !body || !body.aabb) return;
    const lo = body.aabb.lowerBound.y, hi = body.aabb.upperBound.y;
    if (!(hi > lo) || (_hp.y - lo) / (hi - lo) < TUNING.cabinBand) return;
    const occ = vehicle.occupants;
    let best = null, bestD = Infinity;
    if (Array.isArray(occ)) {
      for (let i = 0; i < occ.length; i++) {
        const o = occ[i];
        if (!o || o === owner || o.alive === false || !o.position) continue;
        const d = o.position.distanceToSquared(_hp);
        if (d < bestD) { bestD = d; best = o; }
      }
    }
    const drv = vehicle.driver;
    if (!best && drv && drv !== owner && drv.alive !== false && typeof drv.takeDamage === 'function') best = drv;
    if (!best || typeof best.takeDamage !== 'function') return;
    if (game.rng.next() >= TUNING.cabinChance) return;
    const info = nextInfo(owner, 'bullet', _hp, dir, w.id);
    let dealt = best.takeDamage(dmg * TUNING.cabinMul, info);
    if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = dmg * TUNING.cabinMul;
    emitFx('glass', _hp, _hn, 0.6);
    emitHit(owner, best, dealt, _hp, false, w.id);
  }

  // ------------------------------------------------------------------ melee
  const punches = [];
  for (let i = 0; i < 8; i++) punches.push({ owner: null, time: 0, dmg: 1, knock: 1, reach: 0 });
  let punchesActive = 0;

  function melee(owner) {
    if (!owner || !owner.position || owner.alive === false) return false;
    const now = game.time.elapsed;
    let st = meleeState.get(owner);
    if (!st) { st = { next: 0 }; meleeState.set(owner, st); }
    if (now + EPS < st.next) return false;
    const mm = modsMelee(owner);
    st.next = now + (60 / WEAPONS.fist.rpm) * (mm ? mul(mm.rate) : 1);
    if (typeof owner.punch === 'function') owner.punch(mm ? mm.strike | 0 : 0);
    const dmg = mm ? mul(mm.damage) : 1, knock = mm ? mul(mm.knock) : 1, reach = mm && typeof mm.reach === 'number' ? clamp(mm.reach, -0.5, 1) : 0;
    for (let i = 0; i < punches.length; i++) {
      const p = punches[i];
      if (p.owner) continue;
      p.owner = owner; p.time = now + TUNING.meleeDelay * (mm ? mul(mm.delay) : 1); p.dmg = dmg; p.knock = knock; p.reach = reach; punchesActive++;
      return true;
    }
    landPunch(owner, dmg, knock, reach);        // pool exhausted: resolve at once
    return true;
  }

  function landPunch(owner, dmgMul = 1, knockMul = 1, reachAdd = 0) {
    if (!owner || owner.alive === false || !owner.position) return;
    const physics = game.physics;
    if (!physics || physics.isStub) return;
    const yaw = typeof owner.yaw === 'number' && isFinite(owner.yaw) ? owner.yaw : 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    _queryPos.set(owner.position.x, owner.position.y + 1, owner.position.z);
    const found = physics.queryRadius(_queryPos, TUNING.meleeRange + reachAdd + 0.4, GROUPS.CHARACTER);
    let best = null, bestScore = Infinity;
    for (let i = 0; i < found.length; i++) {
      const e = physics.entityOf(found[i]);
      if (!e || e === owner || e.alive === false || !e.position || typeof e.takeDamage !== 'function') continue;
      const dx = e.position.x - owner.position.x, dz = e.position.z - owner.position.z, dy = e.position.y - owner.position.y;
      if (dy > 1.6 || dy < -1.6) continue;
      const d = Math.hypot(dx, dz);
      const reach = TUNING.meleeRange + reachAdd + (e.radius || 0.35);
      if (d > reach) continue;
      const cos = d > 1e-3 ? (dx * fx + dz * fz) / d : 1;
      if (cos < TUNING.meleeCos) continue;
      const score = d * (2 - cos);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (!best) return;
    const w = WEAPONS.fist;
    const amount = (w.damageMin + game.rng.next() * (w.damageMax - w.damageMin)) * dmgMul;
    _mp.set(best.position.x, best.position.y + 1.35, best.position.z);
    _fwd.set(best.position.x - owner.position.x, 0, best.position.z - owner.position.z);
    if (_fwd.lengthSq() < 1e-6) _fwd.set(fx, 0, fz); else _fwd.normalize();
    const info = nextInfo(owner, 'melee', _mp, _fwd, 'fist');
    let dealt = best.takeDamage(amount, info);
    if (typeof dealt !== 'number' || !isFinite(dealt)) dealt = amount;
    const body = best.body;
    if (body && body.type === CANNON.Body.DYNAMIC && body.mass > 0) {
      const k = TUNING.meleeKnock * knockMul * Math.min(body.mass, 90);
      _ci.set(_fwd.x * k, k * 0.25, _fwd.z * k);
      _cp.set(0, 0, 0);
      body.wakeUp();
      body.applyImpulse(_ci, _cp);
    }
    _hn.copy(_fwd).negate();
    emitFx('hit_puff', _mp, _hn, 0.6);
    playAt('punch', isPlayer(owner) ? null : _mp, 1, 0.14);
    if (isPlayer(owner)) {
      const rig = game.cameraRig;
      if (rig && !rig.isStub) rig.shake(0.12, 0.12);
      if (game.input && !game.input.isStub) game.input.vibrate(18);
    }
    emitHit(owner, best, dealt, _mp, false, 'fist');
  }

  // ------------------------------------------------------------------ auto-aim
  const excluded = [null, null, null];

  function autoAim(owner, opts) {
    if (!owner || !owner.position) return null;
    const physics = game.physics;
    let range = opts && opts.range, cone = opts && opts.cone;
    if (!(range > 0)) range = 45;
    if (!(cone > 0)) cone = 0.5;
    const teams = (opts && opts.teams) || defaultTeams(owner);
    if (!teams || teams.length === 0) return null;

    _eye.set(owner.position.x, owner.position.y + 1.55, owner.position.z);
    if (typeof owner.head === 'function') { owner.head(_eye); if (!isFinite(_eye.x + _eye.y + _eye.z)) _eye.set(owner.position.x, owner.position.y + 1.55, owner.position.z); }
    // reference forward: explicit → camera (player) → facing
    const ref = opts && opts.direction;
    const rig = game.cameraRig;
    if (ref && isFinite(ref.x + ref.z) && (ref.x !== 0 || ref.z !== 0)) _fwd.set(ref.x, 0, ref.z);
    else if (isPlayer(owner) && rig && !rig.isStub && rig.forwardXZ && rig.forwardXZ.isVector3 && rig.forwardXZ.lengthSq() > 1e-6) _fwd.set(rig.forwardXZ.x, 0, rig.forwardXZ.z);
    else { const yaw = typeof owner.yaw === 'number' && isFinite(owner.yaw) ? owner.yaw : 0; _fwd.set(Math.sin(yaw), 0, Math.cos(yaw)); }
    _fwd.normalize();

    const chars = game.characters && game.characters.list;
    const vehicles = game.vehicles && game.vehicles.list;
    excluded[0] = excluded[1] = excluded[2] = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      let best = null, bestScore = Infinity, bestDist = 0;
      if (Array.isArray(chars)) {
        for (let i = 0; i < chars.length; i++) {
          const c = chars[i];
          if (!c || c === owner || c.alive === false || c.vehicle || !c.position || teams.indexOf(c.team) < 0) continue;
          if (c === excluded[0] || c === excluded[1]) continue;
          const s = scoreTarget(c.position, 1.1, range, cone);
          if (s < bestScore) { bestScore = s; best = c; bestDist = _scoreDist; }
        }
      }
      if (Array.isArray(vehicles)) {
        for (let i = 0; i < vehicles.length; i++) {
          const v = vehicles[i];
          if (!v || v.alive === false || !v.position || v === owner.vehicle) continue;
          const drv = v.driver;
          if (!drv || drv === owner || drv.alive === false || teams.indexOf(drv.team) < 0) continue;
          if (v === excluded[0] || v === excluded[1]) continue;
          const s = scoreTarget(v.position, 0.8, range, cone);
          if (s < bestScore) { bestScore = s; best = v; bestDist = _scoreDist; }
        }
      }
      if (opts && opts.air) {
        const pu = game.police && !game.police.isStub ? game.police.heli : null;
        const h = pu ? (pu.heli || pu) : null;
        if (h && h.kind === 'vehicle' && h.alive !== false && h.position && teams.indexOf(h.team) >= 0 && h !== excluded[0] && h !== excluded[1]) {
          const s = scoreTarget(h.position, 0, range, cone, true);
          if (s < bestScore) { bestScore = s; best = h; bestDist = _scoreDist; }
        }
      }
      if (!best) break;
      if (!physics || physics.isStub) return best;
      const up = best.kind === 'vehicle' ? (best.type === 'heli' ? 0 : 0.8) : 1.1;
      _tp.set(best.position.x, best.position.y + up, best.position.z);
      frameBudgets();
      const hit = ray(_eye, _tp, _losOpts);
      if (!hit || hit.distance >= bestDist - 0.4) { excluded[0] = excluded[1] = null; return best; }
      excluded[attempt] = best;
    }
    excluded[0] = excluded[1] = excluded[2] = null;
    return null;
  }
  let _scoreDist = 0;
  /** Weighted angle/distance score (lower is better); Infinity when outside the range or the cone. */
  function scoreTarget(pos, up, range, cone, air) {
    const dx = pos.x - _eye.x, dz = pos.z - _eye.z, dy = pos.y + up - _eye.y;
    const d2 = Math.hypot(dx, dz);
    const dist = Math.sqrt(d2 * d2 + dy * dy);
    if (!(dist <= range) || dist < 0.05 || (!air && Math.abs(dy) > range * 0.6)) return Infinity;
    const cos = d2 > 1e-3 ? clamp((dx * _fwd.x + dz * _fwd.z) / d2, -1, 1) : 1;
    const angle = Math.acos(cos);
    const limit = dist < 3 ? cone * 2 : cone;       // forgiving at point-blank range
    if (angle > limit) return Infinity;
    _scoreDist = dist;
    return (angle / limit) * 0.65 + (dist / range) * 0.35;
  }

  // ------------------------------------------------------------------ system
  const combat = {
    name: 'combat',
    WEAPONS, WEAPON_IDS, FIREARM_IDS, TUNING, stats,
    modifiers: null,
    createInventory, fire, melee, autoAim, isHostile, leadAim, aimPoint, rockets,
    inventoryOf(owner) { return (owner && inventories.get(owner)) || null; },
    explode(position, opts) {
      explosions.explode(position, opts); stats.explosions = explosions.count;
      if (position) { _expEvt.position = position; _expEvt.radius = (opts && opts.radius) || 7; _expEvt.source = (opts && opts.source) || null; game.events.emit('combat:explosion', _expEvt); }
    },

    init() {
      const kill = (victim, info) => {
        if (!victim || !info || !info.source) return;
        events.emit('combat:kill', { owner: info.source, victim, weapon: info.weapon || info.type || '' });
      };
      offs.push(events.on('character:died', (e) => { if (e) kill(e.character, e.info); }));
      offs.push(events.on('vehicle:destroyed', (e) => { if (e) kill(e.vehicle, e.info); }));
      offs.push(events.on('quality:changed', applyQuality));
      applyQuality();
    },

    update() {
      const now = game.time.elapsed;
      for (let i = reloading.length - 1; i >= 0; i--) {
        const inv = reloading[i];
        if (!inv.isReloading) { reloading.splice(i, 1); continue; }
        if (now + EPS >= inv._reloadEnd) { reloading.splice(i, 1); inv._finishReload(); }
      }
      if (punchesActive > 0) {
        for (let i = 0; i < punches.length; i++) {
          const p = punches[i];
          if (!p.owner || p.time > now) continue;
          const owner = p.owner;
          p.owner = null; punchesActive--;
          landPunch(owner, p.dmg, p.knock, p.reach);
        }
      }
      rockets.update(game.time.dt);
      explosions.update();
      stats.explosions = explosions.count;
    },

    reset() {
      explosions.clear();
      rockets.clear();
      for (const p of punches) p.owner = null;
      punchesActive = 0;
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      combat.reset();
      for (const inv of reloading) inv.isReloading = false;
      reloading.length = 0;
      rockets.dispose();
      disposeWeaponModels();
    },
  };

  function applyQuality() {
    const low = !!(game.quality && (game.quality.name === 'low' || game.quality.name === 'potato' || game.quality.lowEnd));
    TUNING.raysPerFrame = low ? 24 : 32;
    TUNING.decalsPerFrame = low ? 2 : 4;
  }

  return combat;
}
