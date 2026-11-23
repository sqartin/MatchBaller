// fx/skid — tyre skid marks: one dynamic ground ribbon mesh (ONE draw call) shared by every wheel in the game.
// Segments live in a ring buffer of game.quality.skidMax quads; a strip is addressed by an arbitrary key
// (one per wheel). Marks are soft-edged, darken with intensity, fade with age and fade out smoothly just before
// their slot is recycled, so nothing ever pops.
//
//   createSkid(game) → {
//     mesh,
//     skid(key, position, width, intensity)   append to the ribbon `key` (call every frame while the wheel slips)
//     endSkid(key)                            finish the current strip (tapers out)
//     update(time), clear(), rebuild(), dispose(),  segments (count in use), capacity
//   }
// A strip also ends by itself when it is not fed for 0.3 s or the wheel jumps more than 4 m.
import * as THREE from 'three';

const SEG_LEN = 0.55;          // metres per committed segment
const MIN_MOVE = 0.05;         // do not touch the open segment below this travel (direction would be noise)
const STALE = 0.3;             // seconds without input after which a strip is considered finished
const JUMP = 4;                // metres between two inputs that break a strip
const LIFT = 0.022;            // metres above the contact point
const LIFE = 50;               // seconds until a mark has fully faded
const VSTRIDE = 7;             // x y z | u alpha birth slot
const SSTRIDE = VSTRIDE * 4;

const VERT = /* glsl */`
attribute vec4 aSkid;                 // u (-1..1 across), alpha, birth time, slot index
uniform float uTime;
uniform float uHead;
uniform float uCap;
varying vec3 vSkid;
#include <fog_pars_vertex>
void main() {
  float age = uTime - aSkid.z;
  float fade = 1.0 - smoothstep(${(LIFE * 0.55).toFixed(1)}, ${LIFE.toFixed(1)}, age);
  float ahead = mod(aSkid.w - uHead + uCap, uCap);            // slots until this one is overwritten
  fade *= clamp(ahead / (uCap * 0.12), 0.0, 1.0);
  vSkid = vec3(aSkid.x, aSkid.y * fade, 0.0);
  vec4 mvPosition = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform vec3 uTint;
varying vec3 vSkid;
#include <fog_pars_fragment>
void main() {
  float u = abs(vSkid.x);
  float edge = 1.0 - smoothstep(0.5, 1.0, u);
  float tread = 0.8 + 0.2 * smoothstep(0.1, 0.42, u);          // slightly lighter centre groove
  float a = vSkid.y * edge * tread;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  #endif
  gl_FragColor = vec4(uTint, a * 0.82);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSkid(game) {
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uHead: { value: 0 }, uCap: { value: 1 }, uTint: { value: new THREE.Color(0.012, 0.012, 0.014) },
    }]),
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.name = 'fx-skid';
  mesh.frustumCulled = false;      // the ribbon is scattered all over the map; one cheap draw call, never culled
  mesh.renderOrder = 1;
  mesh.visible = false;
  game.scene.add(mesh);

  let cap = 0, data = null, buffer = null, head = 0, used = 0, now = 0;
  let owner = null;                // Int32Array: strip generation that last wrote each slot
  let dirtyMin = Infinity, dirtyMax = -1;
  const range = { start: 0, count: 0 };
  const strips = new Map();        // key → strip state
  const free = [];                 // recycled strip states
  let generation = 1;

  function rebuild() {
    cap = Math.max(8, game.quality.skidMax | 0);
    data = new Float32Array(cap * SSTRIDE);
    owner = new Int32Array(cap);
    const index = new Uint16Array(cap * 6);
    for (let i = 0; i < cap; i++) {
      const v = i * 4, o = i * 6;
      index[o] = v; index[o + 1] = v + 2; index[o + 2] = v + 1;
      index[o + 3] = v + 1; index[o + 4] = v + 2; index[o + 5] = v + 3;
      for (let k = 0; k < 4; k++) data[(v + k) * VSTRIDE + 6] = i;
    }
    mesh.geometry.dispose();
    const geo = new THREE.BufferGeometry();
    buffer = new THREE.InterleavedBuffer(data, VSTRIDE);
    buffer.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
    geo.setAttribute('aSkid', new THREE.InterleavedBufferAttribute(buffer, 4, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    mesh.geometry = geo;
    material.uniforms.uCap.value = cap;
    head = 0; used = 0;
    dirtyMin = Infinity; dirtyMax = -1;
    for (const st of strips.values()) free.push(st);
    strips.clear();
    mesh.visible = false;
  }

  function touch(slot) {
    if (slot < dirtyMin) dirtyMin = slot;
    if (slot > dirtyMax) dirtyMax = slot;
  }

  function writeVertex(slot, k, x, y, z, u, alpha) {
    const o = (slot * 4 + k) * VSTRIDE;
    data[o] = x; data[o + 1] = y; data[o + 2] = z;
    data[o + 3] = u; data[o + 4] = alpha; data[o + 5] = now;
  }

  function setEndAlpha(slot, alpha) {
    data[(slot * 4 + 2) * VSTRIDE + 4] = alpha;
    data[(slot * 4 + 3) * VSTRIDE + 4] = alpha;
    touch(slot);
  }

  function begin(st, p) {
    st.active = true; st.hasEdge = false; st.slot = -1; st.last = -1;
    st.px = p.x; st.py = p.y; st.pz = p.z;
    st.alpha = 0;                  // strips taper in from nothing
    st.gen = generation++;
    st.time = now;
  }

  function skid(key, position, width, intensity) {
    if (!data || !position) return;
    const x = position.x, y = position.y, z = position.z;
    if (!(x + y + z === x + y + z)) return;                    // NaN / undefined guard
    const a = intensity > 0 ? (intensity < 1 ? intensity : 1) : 0;
    const w = (width > 0.02 ? (width < 3 ? width : 3) : 0.2) * 0.5;
    let st = strips.get(key);
    if (!st) {
      st = free.pop() || { active: false, hasEdge: false, slot: -1, last: -1, gen: 0, time: 0, alpha: 0, px: 0, py: 0, pz: 0, lx: 0, lz: 0, rx: 0, rz: 0 };
      st.active = false;
      strips.set(key, st);
    }
    const dx = x - st.px, dz = z - st.pz, dy = y - st.py;
    if (!st.active || now - st.time > STALE || dx * dx + dz * dz + dy * dy > JUMP * JUMP) {
      if (st.active) taper(st);
      begin(st, position);
      return;
    }
    st.time = now;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < MIN_MOVE) return;
    const nx = (-dz / d) * w, nz = (dx / d) * w;
    const yy = st.py + LIFT;
    if (!st.hasEdge) {
      st.lx = st.px - nx; st.lz = st.pz - nz; st.rx = st.px + nx; st.rz = st.pz + nz;
      st.hasEdge = true;
    }
    if (st.slot < 0) {
      st.slot = head;
      owner[head] = st.gen;
      head = (head + 1) % cap;
      if (used < cap) used++;
      writeVertex(st.slot, 0, st.lx, yy, st.lz, -1, st.alpha);
      writeVertex(st.slot, 1, st.rx, yy, st.rz, 1, st.alpha);
    }
    writeVertex(st.slot, 2, x - nx, y + LIFT, z - nz, -1, a);
    writeVertex(st.slot, 3, x + nx, y + LIFT, z + nz, 1, a);
    touch(st.slot);
    st.last = st.slot;
    if (d >= SEG_LEN) {            // commit: the next segment starts from this edge
      st.px = x; st.py = y; st.pz = z;
      st.lx = x - nx; st.lz = z - nz; st.rx = x + nx; st.rz = z + nz;
      st.alpha = a;
      st.slot = -1;
    }
  }

  function taper(st) {
    if (st.last >= 0 && owner[st.last] === st.gen) setEndAlpha(st.last, 0);
    st.active = false; st.slot = -1; st.last = -1;
  }

  function endSkid(key) {
    const st = strips.get(key);
    if (!st) return;
    if (st.active) taper(st);
    strips.delete(key);
    free.push(st);
  }

  function update(time) {
    now = time;
    if (!data) return;
    const u = material.uniforms;
    u.uTime.value = time;
    u.uHead.value = head;
    if (dirtyMax >= 0) {
      range.start = dirtyMin * SSTRIDE;
      range.count = (dirtyMax - dirtyMin + 1) * SSTRIDE;
      buffer.updateRanges.length = 0;
      buffer.updateRanges.push(range);
      buffer.needsUpdate = true;
      dirtyMin = Infinity; dirtyMax = -1;
      mesh.geometry.setDrawRange(0, used * 6);
      mesh.visible = used > 0;
    }
  }

  function clear() {
    if (!data) return;
    for (let i = 0; i < cap * 4; i++) data[i * VSTRIDE + 4] = 0;
    for (const st of strips.values()) free.push(st);
    strips.clear();
    head = 0; used = 0;
    buffer.updateRanges.length = 0;
    buffer.needsUpdate = true;
    dirtyMin = Infinity; dirtyMax = -1;
    mesh.geometry.setDrawRange(0, 0);
    mesh.visible = false;
  }

  function dispose() {
    game.scene.remove(mesh);
    mesh.geometry.dispose();
    material.dispose();
    strips.clear();
    data = null;
  }

  rebuild();
  return {
    mesh, skid, endSkid, update, clear, rebuild, dispose,
    get segments() { return used; },
    get capacity() { return cap; },
  };
}
