// Realistic character skins: photographed / scanned human avatars (Microsoft Rocketbox, MIT — assets/CREDITS.md) packed
// by tools/pack-characters.mjs into assets/models/characters/. The procedural model (characterModel.js) stays the
// logical skeleton: the animator, IK, seating, hit boxes, weapon attachment all keep working on its 19 bones. A skin is
// an extra SkinnedMesh (22-bone Biped skeleton) whose bone matrices are derived every rendered frame from the procedural
// bones: world(bone) = procBone.matrixWorld · X  (X = T(offset) · R(rest-equivalent rotation) · S(fit), constant per
// avatar bone), unmapped bones (spine1, toes) follow their parent. The skeleton is updated lazily from the renderer
// (Skeleton.update runs only for visible skinned meshes), so hidden / culled characters cost nothing.
// Far away (beyond nearDist()) the procedural low body is shown instead (switch in characters.js).
// Baked clips (clips.bin: walk / run / idles / talk retargeted into the procedural skeleton, see characterAnim.js).
//
// API
//   createSkinLibrary(game) → lib     one per game (characters.js); every method degrades to null / false when the
//                                     pack is missing (single-file build, file://, fetch error) — callers keep the
//                                     procedural look.
//   lib.ready: Promise<bool>          index.json + clips.bin loaded
//   lib.enabled (bool, default true)  false → procedural bodies everywhere (debug / A-B perf; characters.js reads it)
//   lib.available, lib.index, lib.clips (ClipSet | null)
//   lib.choose(look, preset, seed, kind, outfitOn) → spec { body: avatarId, head: avatarId }   (deterministic)
//   lib.dress(character)              (re)attach the skin matching character.look / preset / outfit; async, safe to call
//                                     again (outfit change) — the latest call wins; returns a Promise<bool>
//   lib.nearDist()                    metres within which the realistic skin is shown (per quality preset)
//   lib.avatarColors(id) → { skin, hair, top, bottom, shoe } | null
//   ClipSet: has(name), meta(name), sample(name, t, out Float32Array(60)) → out (19×Euler XYZ + hips offset xyz)
//
// Skin object (character.skin): { meshes[], spec, near (bool), setNear(bool), setShape(girth|null) (bodyShape.js), dispose(), headO / chestO (skin joint
//   offsets in the procedural HEAD / CHEST bone frame, used by Character.head() / chest()), crown (head joint → top, m) }
import * as THREE from 'three';
import { BONE_COUNT, setCharacterLambert } from './characterModel.js';
import { shapeMatrices } from './bodyShape.js';

const CH = BONE_COUNT * 3 + 3;
const NEAR = { potato: 16, low: 28, medium: 40, high: 60, ultra: 80 };
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4();

// player outfits (activitiesShops OUTFITS) → avatar body, by top type + top colour; Deniz keeps his own head
const PLAYER_HEAD = 'm07';
const PLAYER_BODY = [
  ['jacket', 0x3f6a94, 'm07'], ['tee', 0xf3f1ea, 'm16'], ['jacket', 0x18181b, 'm04'], ['track', 0x138a86, 'm17'], ['suit', 0x1d2a44, 'bm02'],
  ['tank', 0xff7a59, 'sm04'], ['bomber', 0x55633a, 'm05'], ['trench', 0xc9b089, 'm03'], ['overalls', 0xd9d3c4, 'cm05'], ['long', 0x1d1e22, 'm09'],
  ['long', 0xe0674f, 'm06'], ['track', 0xb3202a, 'm10'],
];
const TOP_ALIAS = { bomber: 'jacket', trench: 'suit', tank: 'tee', dress: 'long', vest: 'jacket', overalls: 'uniform' };
const ROLE = { cop: 'cop', swat: 'swat', soldier: 'soldier', worker: 'worker', tourist: 'tourist', gang_a: 'gang_a', gang_b: 'gang_b', riza: 'riza', selin: 'selin', baron: 'baron', komiser: 'komiser' };

function colorDist(a, b) {
  const dr = ((a >> 16) & 255) - ((b >> 16) & 255), dg = ((a >> 8) & 255) - ((b >> 8) & 255), db = (a & 255) - (b & 255);
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) / 255;
}
const hash = (s) => { let h = (s | 0) * 2654435761; h ^= h >>> 15; return (h >>> 0); };

// ------------------------------------------------------------------------------------------------ clips
class ClipSet {
  constructor(data, list) { this.data = data; this.list = list; }
  has(name) { return !!this.list[name]; }
  meta(name) { return this.list[name] || null; }
  /** Sample clip `name` at time t (seconds, looping) into out[0..CH). */
  sample(name, t, out) {
    const c = this.list[name];
    if (!c) return null;
    const n = c.frames, d = this.data;
    let x = (t / c.dur) % 1; if (x < 0) x += 1;
    const fx = x * n, f0 = Math.floor(fx) % n, f1 = (f0 + 1) % n, u = fx - Math.floor(fx);
    const a = c.offset + f0 * CH, b = c.offset + f1 * CH;
    for (let i = 0; i < CH; i++) {
      let va = d[a + i], vb = d[b + i];
      const dv = vb - va;
      if (dv > Math.PI) vb -= Math.PI * 2; else if (dv < -Math.PI) vb += Math.PI * 2;
      out[i] = va + (vb - va) * u;
    }
    return out;
  }
}

// ------------------------------------------------------------------------------------------------ library
export function createSkinLibrary(game) {
  const base = ((game && game.assets && game.assets.base) || 'assets/') + 'models/characters/';
  const avatarCache = new Map();   // id + '@' + size → Promise<avatar | null>
  const texLoader = new THREE.TextureLoader();
  let program = null;              // shared material factory key (lambert / standard)
  // procedural bodies follow the preset's shading too (potato: Lambert)
  const syncShading = () => { try { setCharacterLambert(!!(game && game.quality && game.quality.lambert)); } catch (e) { /* optional */ } };
  syncShading();
  if (game && game.events) game.events.on('quality:changed', syncShading);

  const lib = {
    available: false, index: null, clips: null, ready: null,
    enabled: true,                 // false: every character shows the procedural body (debug / A-B perf)
    stats: { loaded: 0, failed: 0, dressed: 0 },

    nearDist() { const q = game && game.quality; return NEAR[q && q.name] || 40; },
    avatarColors(id) { const a = lib.index && lib.index.avatars[id]; return a ? a.colors : null; },

    choose(look, preset, seed, kind, outfitOn = false) {
      const av = lib.index && lib.index.avatars;
      if (!av || !look) return null;
      const sex = look.sex === 'f' ? 'f' : 'm';
      const ids = Object.keys(av);
      const pool = (role, sx = sex) => ids.filter((id) => av[id].roles.includes(role) && (!sx || av[id].sex === sx));
      const pickSeeded = (list) => (list.length ? list[hash(seed) % list.length] : null);
      // the player: Deniz's head on the outfit's body
      if (preset === 'player' || kind === 'player') {
        let best = null, bd = Infinity;
        for (const [top, col, id] of PLAYER_BODY) {
          if (!av[id]) continue;
          const d = (top === look.top ? 0 : 1) + colorDist(col, look.topColor | 0);
          if (d < bd) { bd = d; best = id; }
        }
        return best ? { body: best, head: av[PLAYER_HEAD] ? PLAYER_HEAD : best } : null;
      }
      const outfit = !!outfitOn;   // re-dressed (setOutfit): match the clothes
      const role = ROLE[preset];
      if (role && !outfit) {
        let list = pool(role);
        if (!list.length) list = pool(role, null);
        const id = pickSeeded(list);
        if (id) return { body: id, head: id };
      }
      // civilians / outfits: best match of clothing type and colours among the same sex (seed breaks ties)
      const old = look.age === 'old';
      let list = ids.filter((id) => av[id].sex === sex && (av[id].roles.includes('civ') || av[id].roles.includes('civ_old') || av[id].roles.includes('tourist') || av[id].roles.includes('nurse') || (outfit && av[id].roles.includes('worker'))));
      if (!list.length) list = ids.filter((id) => av[id].sex === sex);
      if (!list.length) return null;
      if (!outfit) {
        // plain civilians: an even spread over the pool (old people prefer the older avatars)
        const pref = old ? list.filter((id) => av[id].roles.includes('civ_old')) : list.filter((id) => !av[id].roles.includes('civ_old') && !av[id].roles.includes('nurse'));
        const id = pickSeeded(pref.length ? pref : list);
        return { body: id, head: id };
      }
      let best = list[0], bd = Infinity;
      const tt = TOP_ALIAS[look.top] || look.top;
      for (const id of list) {
        const a = av[id];
        const at = TOP_ALIAS[a.top] || a.top;
        const d = (a.top === look.top ? 0 : at === tt ? 0.3 : 0.8) + (a.bottom === look.bottom ? 0 : 0.3)
          + 1.2 * colorDist(a.colors.top, look.topColor | 0) + 0.6 * colorDist(a.colors.bottom, look.bottomColor | 0) + (hash(seed + id.length * 7) % 100) * 0.0004;
        if (d < bd) { bd = d; best = id; }
      }
      return { body: best, head: best };
    },

    async dress(ch) {
      if (!ch || !ch.model) return false;
      const token = (ch._skinToken = (ch._skinToken | 0) + 1);
      if (!lib.available) { try { await lib.ready; } catch (e) { return false; } }
      if (!lib.available || token !== ch._skinToken || ch._disposed) return false;
      const spec = lib.choose(ch.look, ch.look && (ch.look.preset || ch.preset), ch._seed | 0, ch.kind, !!ch.outfit);
      if (!spec) return false;
      if (ch.skin && ch.skin.spec.body === spec.body && ch.skin.spec.head === spec.head) return true;
      const size = texSize(spec);
      const [b, h] = await Promise.all([loadAvatar(spec.body, size), spec.head !== spec.body ? loadAvatar(spec.head, size) : null]);
      if (token !== ch._skinToken || ch._disposed || !b || (spec.head !== spec.body && !h)) return false;
      if (b.disposed || (h && h.disposed)) return lib.dress(ch);         // freed meanwhile: load again
      const parts = spec.head === spec.body ? [[b, 'all']] : [[b, 'body'], [h, 'head']];
      const near = ch.skin ? ch.skin.near : true;
      if (ch.skin) { ch.skin.dispose(); ch.skin = null; }
      const skin = new Skin(ch.model, parts, spec);
      skin.setNear(near);
      ch.skin = skin;
      lib.stats.dressed++;
      if (typeof ch._onSkin === 'function') ch._onSkin(skin);
      return true;
    },
  };

  const texSize = (spec) => {
    const q = game && game.quality;
    const want = (q && q.textureSize) || 1024;
    // (rendering pass) phones on medium take the 512 set too (1536×1024 per avatar is ~8 MB of GPU memory)
    return want >= 1024 && !(q && q.lowEnd) && !(game.isMobile && q && q.name === 'medium') ? 1024 : 512;
  };

  function makeMaterial(tex) {
    const q = game && game.quality;
    const lambert = !!(q && q.lambert);
    const m = lambert ? new THREE.MeshLambertMaterial({ map: tex }) : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0 });
    m.name = 'skin';
    return m;
  }

  function loadTexture(url) {
    return new Promise((resolve) => {
      texLoader.load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = true;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        try { t.anisotropy = Math.min(4, game.renderer.capabilities.getMaxAnisotropy()); } catch (e) { /* headless */ }
        resolve(t);
      }, undefined, () => resolve(null));
    });
  }

  function loadAvatar(id, size) {
    const a = lib.index && lib.index.avatars[id];
    if (!a) return Promise.resolve(null);
    const sz = a.tex[size] ? size : 512;
    const key = id + '@' + sz;
    let p = avatarCache.get(key);
    if (!p) {
      p = Promise.all([
        fetch(base + a.file).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
        loadTexture(base + a.tex[sz]),
      ]).then(([buf, tex]) => {
        if (!buf || !tex) { lib.stats.failed++; return null; }
        try { const av = buildAvatar(a, buf, makeMaterial(tex)); av.key = key; av.lib = lib; lib.stats.loaded++; return av; } catch (e) { lib.stats.failed++; return null; }
      });
      avatarCache.set(key, p);
    }
    return p;
  }

  // memory: avatars nobody wears any more are kept for a quick re-use, the oldest beyond `spare` are freed (GPU texture
  // + buffers); a later dress() simply loads them again
  const idle = [];
  lib._release = (av) => {
    if (--av.refs > 0) return;
    idle.push(av);
    const spare = game && game.quality && game.quality.lowEnd ? 3 : 10;
    while (idle.length > spare) {
      const old = idle.shift();
      if (old.refs > 0) continue;
      avatarCache.delete(old.key);
      old.geometry.dispose(); old.body.dispose(); old.head.dispose();
      if (old.material.map) old.material.map.dispose();
      old.material.dispose();
      old.disposed = true;
      lib.stats.freed = (lib.stats.freed | 0) + 1;
    }
  };
  lib._retain = (av) => { av.refs = (av.refs | 0) + 1; const i = idle.indexOf(av); if (i >= 0) idle.splice(i, 1); };

  lib.ready = (async () => {
    try {
      if (game && game.assets && game.assets.ready) await game.assets.ready;
      if (game && game.assets && game.assets.available === false) return false;
      const res = await fetch(base + 'index.json', { cache: 'no-cache' });
      if (!res.ok) return false;
      const index = await res.json();
      if (!index || !index.avatars || !Object.keys(index.avatars).length) return false;
      lib.index = index;
      if (index.clips && index.clips.file) {
        try {
          const cr = await fetch(base + index.clips.file);
          if (cr.ok && index.clips.channels === CH) lib.clips = new ClipSet(new Float32Array(await cr.arrayBuffer()), index.clips.list);
        } catch (e) { lib.clips = null; }
      }
      lib.available = true;
    } catch (e) { lib.available = false; }
    return lib.available;
  })();
  return lib;
}

// ------------------------------------------------------------------------------------------------ avatar data
function buildAvatar(a, buf, material) {
  const n = a.verts, L = a.layout;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, L.position, n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, L.uv, n * 2), 2, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, L.joints, n * 4), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, L.weights, n * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, L.index, a.headStart + a.headCount), 1));
  // normals are stored as 4 × int8 (aligned): expose xyz to the shader through an interleaved view
  const nrm = new Int8Array(buf, L.normal, n * 4);
  const ib = new THREE.InterleavedBuffer(nrm, 4);
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(ib, 3, 0, true));
  const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.25);
  const box = new THREE.Box3(new THREE.Vector3(-0.9, -0.3, -0.9), new THREE.Vector3(0.9, 2.1, 0.9));
  g.boundingSphere = sphere; g.boundingBox = box;
  const sub = (start, count) => {
    const s = new THREE.BufferGeometry();
    for (const k in g.attributes) s.setAttribute(k, g.attributes[k]);
    s.setIndex(g.index); s.setDrawRange(start, count);
    s.boundingSphere = sphere; s.boundingBox = box;
    return s;
  };
  // constant per-bone matrices: mapped bones Y = T(o)·R(A)·S(f)·IBM (bone matrix = procBone.matrixWorld · Y);
  // unmapped bones keep W = W(parent) · Lrest and the bone matrix W · IBM
  const f = a.f, bones = a.bones;
  const Y = [], X = [], Lr = [], IBM = [], map = new Int8Array(bones.length), par = new Int8Array(bones.length);
  const curl = [], curlK = new Float32Array(bones.length), curlR = new Uint8Array(bones.length);
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(f, f, f);
  bones.forEach((b, k) => {
    map[k] = b.map; par[k] = b.p;
    IBM[k] = new THREE.Matrix4().fromArray(b.ibm);
    if (b.map >= 0) {
      q.fromArray(b.a); p.fromArray(b.o);
      X[k] = new THREE.Matrix4().compose(p, q, s);
      Y[k] = X[k].clone().multiply(IBM[k]);
    } else Lr[k] = new THREE.Matrix4().fromArray(b.l);
    if (b.curl) { const v = new THREE.Vector3().fromArray(b.curl); curlK[k] = v.length(); curl[k] = v.normalize(); curlR[k] = b.side === 'R' ? 1 : 0; }
  });
  const grip = a.grip ? { l: new THREE.Vector3().fromArray(a.grip.l), r: new THREE.Vector3().fromArray(a.grip.r) } : null;
  return { id: a.file, data: a, geometry: g, body: sub(0, a.headStart), head: sub(a.headStart, a.headCount), material, map, par, X, Y, Lr, IBM, curl, curlK, curlR, grip, count: bones.length };
}

// ------------------------------------------------------------------------------------------------ skin instance
class Skin {
  constructor(model, parts, spec) {
    this.model = model;
    this.spec = spec;
    this.meshes = [];
    this.near = true;
    this._disposed = false;
    this.headO = null; this.chestO = null; this.crown = 0.23;   // joint offsets in the procedural bone frame (hit boxes)
    this.avatars = parts.map((p) => p[0]);
    this._parts = [];
    for (const av of this.avatars) if (av.lib) av.lib._retain(av);
    for (const [av, part] of parts) {
      for (let k = 0; k < av.count; k++) {
        if (av.map[k] === 4 && part !== 'body') { this.headO = new THREE.Vector3().setFromMatrixPosition(av.X[k]); this.crown = av.data.crown || 0.23; }
        if (av.map[k] === 2 && part !== 'head') this.chestO = new THREE.Vector3().setFromMatrixPosition(av.X[k]);
      }
      const geo = part === 'all' ? av.geometry : part === 'body' ? av.body : av.head;
      const bones = [], inv = [];
      for (let i = 0; i < av.count; i++) { bones.push(new THREE.Bone()); inv.push(new THREE.Matrix4()); }
      const skel = new THREE.Skeleton(bones, inv);
      const W = []; for (let i = 0; i < av.count; i++) W.push(new THREE.Matrix4());
      const procBones = model.bones;
      // the renderer calls update() once per frame for visible skinned meshes only
      skel.update = function () {
        const mats = this.boneMatrices, SY = this.shapeY;   // shapeY: body shape (setShape), per-bone X·S·IBM / S·IBM
        for (let k = 0; k < av.count; k++) {
          const mk = av.map[k];
          if (mk >= 0) {
            const M = procBones[mk].matrixWorld;
            W[k].multiplyMatrices(M, av.X[k]);
            _m.multiplyMatrices(M, (SY && SY[k]) || av.Y[k]);
          } else {
            W[k].multiplyMatrices(W[av.par[k] >= 0 ? av.par[k] : 0], av.Lr[k]);
            const ax = av.curl[k];
            if (ax) {
              const hc = model.handCurl, c = hc ? (av.curlR[k] ? hc.R : hc.L) : 0.3;
              W[k].multiply(_r.makeRotationAxis(ax, c * av.curlK[k]));
            }
            _m.multiplyMatrices(W[k], (SY && SY[k]) || av.IBM[k]);
          }
          _m.toArray(mats, k * 16);
        }
        if (this.boneTexture) this.boneTexture.needsUpdate = true;
      };
      skel.shapeY = null;
      this._parts.push({ av, skel, sm: null, Y: null });
      const mesh = new THREE.SkinnedMesh(geo, av.material);
      mesh.bind(skel, new THREE.Matrix4());
      mesh.boundingSphere = geo.boundingSphere;
      mesh.boundingBox = geo.boundingBox;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.name = 'character-skin';
      mesh.frustumCulled = true;
      model.group.add(mesh);
      this.meshes.push(mesh);
    }
    // weapon attach points on the skin's palms (the arm IK then puts the visible hand on the grip)
    const gripAv = parts[0][0];
    if (gripAv.grip && model.rightHand && model.leftHand) {
      this._rh0 = model.rightHand.position.clone(); this._lh0 = model.leftHand.position.clone();
      model.rightHand.position.copy(gripAv.grip.r); model.leftHand.position.copy(gripAv.grip.l);
    }
    // the procedural mesh stays in the scene graph (its bones carry the weapon attach points) but is not drawn
    model.material.visible = false;
  }

  /** Body shape (bodyShape.girthProfile per procedural bone, null = the avatar as modelled). */
  setShape(girth) {
    for (const part of this._parts) {
      if (!girth) { part.skel.shapeY = null; continue; }
      const av = part.av;
      const sm = shapeMatrices(av.IBM, (k) => av.par[k], (k) => av.map[k], girth, part.sm || (part.sm = []));
      const Y = part.Y || (part.Y = []);
      let any = false;
      for (let k = 0; k < av.count; k++) {
        if (!sm[k]) { Y[k] = null; continue; }
        any = true;
        const m = Y[k] || new THREE.Matrix4();
        Y[k] = av.map[k] >= 0 ? m.multiplyMatrices(av.X[k], sm[k]) : m.copy(sm[k]);
      }
      part.skel.shapeY = any ? Y : null;
    }
  }

  /** Near: realistic skin; far: the procedural low body. */
  setNear(on) {
    if (this._disposed || on === this.near) return;
    this.near = on;
    for (const m of this.meshes) m.visible = on;
    this.model.material.visible = !on;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const m of this.meshes) { if (m.parent) m.parent.remove(m); m.skeleton.dispose(); }
    this.meshes.length = 0;
    for (const av of this.avatars) if (av.lib) av.lib._release(av);
    if (this.model && this.model.material) this.model.material.visible = true;
    if (this._rh0 && this.model.rightHand) { this.model.rightHand.position.copy(this._rh0); this.model.leftHand.position.copy(this._lh0); }
  }
}
