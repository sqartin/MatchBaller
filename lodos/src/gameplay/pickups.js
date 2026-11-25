// Pickups: money, health, armor, weapons, ammo and the collectible "Lodos feneri". See ARCHITECTURE.md ("pickups").
// Art lives in pickupModels.js. Rendering: one InstancedMesh per visible model type + one for every glow
// (ground disc + light column), i.e. at most 10 draw calls however many pickups are on screen.
//
// API beyond the contract
//   spawn(type, position, opts) extra opts: ttl (seconds until it disappears), text (notification override),
//     radius (collection radius override), silent (no notification / sound).
//     position: Vector3 | {x,y,z} | [x,y,z] = the GROUND point; the model hovers above it.
//   pickup: { id, type, position (Vector3), amount, weapon, tag, respawn, active (false while waiting to respawn),
//             collected (times), remove() }
//   list: pickup[] (live)          count(tag?) → number of pickups (active or waiting)
//   packages: { collected, total }   counters behind "Lodos feneri 3/12" (set them from the save when restoring)
//   collect(pickup) → bool          force-collect for the player (scripts)
//   lootEnabled (bool, default true)  ammo / money drops from armed gang and police characters (tag 'loot', 60 s)
//
// Rules
//   Collected when the player is on foot within 1.3 m (money and packages also from a vehicle within 2.8 m).
//   Health / armor stay on the ground while the player is already at the maximum.
//   Ammo for a weapon the player does not own yet is kept in reserve until the weapon is found.
import * as THREE from 'three';
import { clamp01, formatMoney } from '../core/util.js';
import { WEAPONS, FIREARM_IDS } from './combatWeapons.js';
import { PICKUP_STYLE, getPickupGeometry, getPickupMaterial, getGlowGeometry, getGlowMaterial, disposePickupModels } from './pickupModels.js';

const TYPES = ['money', 'health', 'armor', 'weapon', 'ammo', 'package'];
const CAP = 48;               // instances per model type
const GLOW_CAP = 96;
const FOOT_RADIUS = 1.3, VEHICLE_RADIUS = 2.8;
const LOOT_TTL = 60;
const COLLECT_ANIM = 0.28, SPAWN_ANIM = 0.35;
const _color = new THREE.Color();

export function createPickups(game) {
  const list = [];
  const offs = [];
  const batches = new Map();      // model key → { mesh, n }
  let glow = null, glowN = 0;
  let nextId = 1;
  let group = null;

  function batchFor(key) {
    let b = batches.get(key);
    if (b) return b;
    const geo = getPickupGeometry(key);
    if (!geo || !group) return null;
    const mesh = new THREE.InstancedMesh(geo, getPickupMaterial(), CAP);
    mesh.name = `pickups:${key}`;
    mesh.frustumCulled = false;       // instances move every frame; visibility is handled by distance instead
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    b = { mesh, n: 0 };
    batches.set(key, b);
    return b;
  }
  function ensureGlow() {
    if (glow || !group) return;
    glow = new THREE.InstancedMesh(getGlowGeometry(), getGlowMaterial(), GLOW_CAP);
    glow.name = 'pickups:glow';
    glow.frustumCulled = false;
    glow.count = 0;
    glow.renderOrder = 2;
    glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    glow.setColorAt(0, _color.set(0xffffff));       // allocates instanceColor
    glow.instanceColor.setUsage(THREE.DynamicDrawUsage);
    group.add(glow);
  }

  /** Write a Y-rotation + uniform scale + translation matrix straight into an instance buffer (no allocations). */
  function writeMatrix(arr, i, x, y, z, scale, angle) {
    const o = i * 16, c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    arr[o] = c; arr[o + 1] = 0; arr[o + 2] = -s; arr[o + 3] = 0;
    arr[o + 4] = 0; arr[o + 5] = scale; arr[o + 6] = 0; arr[o + 7] = 0;
    arr[o + 8] = s; arr[o + 9] = 0; arr[o + 10] = c; arr[o + 11] = 0;
    arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
  }

  function readPosition(position, out) {
    if (Array.isArray(position)) out.set(+position[0] || 0, +position[1] || 0, +position[2] || 0);
    else if (position) out.set(+position.x || 0, +position.y || 0, +position.z || 0);
    else out.set(0, 0, 0);
    return out;
  }

  function removePickup(p) {
    const i = list.indexOf(p);
    if (i >= 0) list.splice(i, 1);
    p.active = false; p.removed = true; p.onCollect = null;
  }

  function spawn(type, position, opts) {
    if (TYPES.indexOf(type) < 0) type = 'money';
    opts = opts || {};
    let weapon = null;
    if (type === 'weapon' || type === 'ammo') weapon = FIREARM_IDS.indexOf(opts.weapon) >= 0 ? opts.weapon : 'pistol';
    let amount = +opts.amount;
    if (!(amount > 0)) {
      amount = type === 'money' ? 100 : type === 'health' || type === 'armor' ? 50
        : type === 'weapon' ? WEAPONS[weapon].defaultAmmo : type === 'ammo' ? WEAPONS[weapon].mag : 1;
    }
    const now = game.time.elapsed;
    const p = {
      id: nextId++, type, weapon, amount: Math.round(amount),
      position: readPosition(position, new THREE.Vector3()),
      tag: opts.tag !== undefined ? opts.tag : null,
      respawn: opts.respawn > 0 ? +opts.respawn : 0,
      onCollect: typeof opts.onCollect === 'function' ? opts.onCollect : null,
      text: typeof opts.text === 'string' ? opts.text : null,
      radius: opts.radius > 0 ? +opts.radius : 0,
      silent: !!opts.silent,
      active: true, removed: false, collected: 0,
      _key: type === 'weapon' ? `weapon:${weapon}` : type,
      _phase: (nextId * 0.6180339887) % 1 * Math.PI * 2,
      _bornAt: now, _expireAt: opts.ttl > 0 ? now + opts.ttl : 0, _respawnAt: 0, _collectAt: -1,
      remove() { removePickup(p); },
    };
    if (type === 'package') api.packages.total++;
    list.push(p);
    return p;
  }

  function clear(tag) {
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (tag === undefined || tag === null || p.tag === tag) { list.splice(i, 1); p.active = false; p.removed = true; p.onCollect = null; }
    }
  }

  function notify(text, type) {
    const ui = game.ui;
    if (ui && !ui.isStub && typeof ui.notify === 'function') ui.notify(text, { icon: type, seconds: 3 });
  }

  /** Apply the pickup to the player. Returns false when it must stay on the ground (e.g. health already full). */
  function applyTo(player, p) {
    let text = '';
    switch (p.type) {
      case 'money':
        if (typeof player.addMoney === 'function') player.addMoney(p.amount);
        text = `+${formatMoney(p.amount)}`;
        break;
      case 'health': {
        const max = player.maxHealth > 0 ? player.maxHealth : (player.character && player.character.maxHealth) || 100;
        if (typeof player.health === 'number' && player.health >= max) return false;
        if (typeof player.heal === 'function') player.heal(p.amount);
        text = `Sağlık +${p.amount}`;
        break;
      }
      case 'armor':
        if (typeof player.armor === 'number' && player.armor >= 100) return false;
        if (typeof player.addArmor === 'function') player.addArmor(p.amount);
        text = `Zırh +${p.amount}`;
        break;
      case 'weapon': {
        const inv = player.inventory;
        if (inv && typeof inv.give === 'function') inv.give(p.weapon, p.amount);
        text = `${WEAPONS[p.weapon].name} +${p.amount} ${WEAPONS[p.weapon].unit || 'mermi'}`;
        break;
      }
      case 'ammo': {
        const inv = player.inventory;
        if (inv && typeof inv.addAmmo === 'function') inv.addAmmo(p.weapon, p.amount);
        else if (inv && typeof inv.give === 'function' && typeof inv.has === 'function' && inv.has(p.weapon)) inv.give(p.weapon, p.amount);
        text = WEAPONS[p.weapon].unit === 'roket' ? `${WEAPONS[p.weapon].name} roketi +${p.amount}` : `${WEAPONS[p.weapon].name} mermisi +${p.amount}`;
        break;
      }
      default:
        api.packages.collected++;
        text = `Lodos feneri ${api.packages.collected}/${Math.max(api.packages.total, api.packages.collected)}`;
    }
    if (!p.silent) {
      notify(p.text || text, p.type);
      const audio = game.audio;
      if (audio && !audio.isStub) audio.play(p.type === 'money' ? 'money' : p.type === 'package' ? 'objective' : 'pickup');
    }
    return true;
  }

  function collect(p) {
    if (!p || p.removed || !p.active) return false;
    const player = game.player;
    if (!player || player.isStub) return false;
    if (!applyTo(player, p)) return false;
    const now = game.time.elapsed;
    p.active = false; p.collected++;
    p._collectAt = now;
    if (p.respawn > 0) p._respawnAt = now + p.respawn;
    const cb = p.onCollect;
    if (!(p.respawn > 0)) {
      // keep it in the list only for the short collect animation
      p._expireAt = now + COLLECT_ANIM;
    }
    if (cb) { try { cb(p); } catch (err) { game._report('pickups', 'onCollect', err); } }
    game.events.emit('pickup:collected', { pickup: p, type: p.type, amount: p.amount });
    return true;
  }

  function dropLoot(character) {
    if (!api.lootEnabled || !character || !character.position) return;
    if (character.team !== 'gang' && character.team !== 'police') return;
    const combat = game.combat;
    const inv = combat && !combat.isStub && typeof combat.inventoryOf === 'function' ? combat.inventoryOf(character) : null;
    if (!inv) return;
    let id = inv.current;
    if (FIREARM_IDS.indexOf(id) < 0) {
      id = null;
      const owned = inv.list();
      for (let i = owned.length - 1; i >= 0; i--) if (FIREARM_IDS.indexOf(owned[i]) >= 0) { id = owned[i]; break; }
    }
    if (!id) return;
    const rng = game.rng, pos = character.position;
    const world = game.world;
    let y = world && typeof world.heightAt === 'function' ? world.heightAt(pos.x, pos.z) : pos.y;
    if (typeof y !== 'number' || !isFinite(y) || Math.abs(y - pos.y) > 3) y = pos.y;
    const a = rng.next() * Math.PI * 2;
    spawn('ammo', [pos.x + Math.cos(a) * 0.6, y, pos.z + Math.sin(a) * 0.6], {
      weapon: id, amount: Math.max(WEAPONS[id].lootMin || 4, Math.round(WEAPONS[id].mag * rng.range(0.5, 1.1))), ttl: LOOT_TTL, tag: 'loot',
    });
    if (rng.chance(0.4)) {
      spawn('money', [pos.x - Math.cos(a) * 0.7, y, pos.z - Math.sin(a) * 0.7], { amount: rng.int(4, 24) * 5, ttl: LOOT_TTL, tag: 'loot' });
    }
  }

  const api = {
    name: 'pickups',
    list, spawn, clear, collect,
    packages: { collected: 0, total: 0 },
    lootEnabled: true,
    count(tag) {
      if (tag === undefined) return list.length;
      let n = 0;
      for (let i = 0; i < list.length; i++) if (list[i].tag === tag) n++;
      return n;
    },

    init() {
      group = new THREE.Group();
      group.name = 'pickups';
      game.scene.add(group);
      offs.push(game.events.on('character:died', (e) => { if (e) dropLoot(e.character); }));
    },

    update() {
      const now = game.time.elapsed;
      const player = game.player;
      const hasPlayer = !!player && !player.isStub && !!player.position && player.position.isVector3 && player.alive !== false;
      const inVehicle = hasPlayer && !!player.inVehicle;
      const px = hasPlayer ? player.position.x : 0, py = hasPlayer ? player.position.y : 0, pz = hasPlayer ? player.position.z : 0;
      const cam = game.camera.position;
      const q = game.quality;
      const show = Math.min(170, Math.max(60, (q && q.detailDistance ? q.detailDistance : 130) * 1.2));
      const show2 = show * show;

      batches.forEach(resetBatch);
      glowN = 0;

      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        // lifetime
        if (p._expireAt > 0 && now >= p._expireAt && !(p.respawn > 0 && !p.active)) { list.splice(i, 1); p.active = false; p.removed = true; p.onCollect = null; continue; }
        if (!p.active) {
          if (p._respawnAt > 0 && now >= p._respawnAt) { p.active = true; p._respawnAt = 0; p._bornAt = now; p._collectAt = -1; }
          else if (now - p._collectAt > COLLECT_ANIM) continue;
        }
        const pos = p.position;
        // collection
        if (p.active && hasPlayer) {
          const dx = pos.x - px, dz = pos.z - pz, dy = pos.y - py;
          const far = inVehicle && (p.type === 'money' || p.type === 'package');
          if (!inVehicle || far) {
            const r = p.radius > 0 ? p.radius : far ? VEHICLE_RADIUS : FOOT_RADIUS;
            if (dx * dx + dz * dz < r * r && dy > -2.5 && dy < 2.5 && now - p._bornAt > 0.15) collect(p);
          }
        }
        // drawing
        const cx = pos.x - cam.x, cy = pos.y - cam.y, cz = pos.z - cam.z;
        const d2 = cx * cx + cy * cy + cz * cz;
        if (d2 > show2) continue;
        const style = PICKUP_STYLE[p.type];
        let k = 1, lift = 0, glowK = 1;
        if (!p.active) {                                   // collect pop: swell, rise and fade the glow
          const t = clamp01((now - p._collectAt) / COLLECT_ANIM);
          k = 1 + t * 0.6; lift = t * 0.5; glowK = 1 - t;
          if (t >= 1) continue;
        } else {
          const t = clamp01((now - p._bornAt) / SPAWN_ANIM);
          k = t * (2 - t);
          glowK = k;
          if (p._expireAt > 0 && p._expireAt - now < 5) {  // about to expire: blink
            if (Math.sin((p._expireAt - now) * 14) < -0.2) k *= 0.001;
          }
        }
        const fade = 1 - clamp01((Math.sqrt(d2) - show * 0.85) / (show * 0.15));
        const b = batchFor(p._key);
        if (b && b.n < CAP && k > 0.01) {
          const bob = Math.sin(now * 2.2 + p._phase) * 0.07;
          writeMatrix(b.mesh.instanceMatrix.array, b.n++, pos.x, pos.y + style.hover + bob + lift, pos.z, style.scale * k * fade, now * style.spin + p._phase);
        }
        ensureGlow();
        if (glow && glowN < GLOW_CAP && glowK * fade > 0.01) {
          const pulse = 0.9 + Math.sin(now * 3.1 + p._phase) * 0.1;
          writeMatrix(glow.instanceMatrix.array, glowN, pos.x, pos.y + 0.05, pos.z, 0.95 * pulse * (0.4 + 0.6 * glowK), p._phase);
          const g = glowK * fade * 0.9;
          _color.setHex(style.color);
          const ca = glow.instanceColor.array, o = glowN * 3;
          ca[o] = _color.r * g; ca[o + 1] = _color.g * g; ca[o + 2] = _color.b * g;
          glowN++;
        }
      }

      batches.forEach(commitBatch);
      if (glow) {
        glow.count = glowN;
        glow.visible = glowN > 0;
        if (glowN > 0) { glow.instanceMatrix.needsUpdate = true; glow.instanceColor.needsUpdate = true; }
      }
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      clear();
      batches.forEach((b) => { b.mesh.removeFromParent(); b.mesh.dispose(); });
      batches.clear();
      if (glow) { glow.removeFromParent(); glow.dispose(); glow = null; }
      if (group) { group.removeFromParent(); group = null; }
      disposePickupModels();
    },
  };

  function resetBatch(b) { b.n = 0; }
  function commitBatch(b) {
    b.mesh.count = b.n;
    b.mesh.visible = b.n > 0;
    if (b.n > 0) b.mesh.instanceMatrix.needsUpdate = true;
  }

  return api;
}
