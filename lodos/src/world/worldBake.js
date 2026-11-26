// World bake (build time → runtime). The deterministic, quality-independent heavy world data is computed once by
// tools/bakeWorld.mjs (node, called by build.mjs) and shipped as dist/assets/world/world.bin; at runtime it replaces the
// generation work of the boot (≈ 1 s on a desktop CPU, 6–8 s on a weak phone):
//   layout        generateLayout(WORLD_SEED) data (layout.js layoutToJSON / layoutFromData: the query functions are rebuilt)
//   ctx           buildings.js buildingContexts() records per layout.buildings index (+ budget.plain)
//   sahil         propPlace.js shore-walk lattice: bit set of the 9 m lattice points whose offshore() lies in [−16, −5]
// Everything is EXACT: the runtime produces the same numbers as the generators (they stay the fallback when the bake is
// missing / stale / unreadable — harness bundles, file:// pages, single-file builds).
//
// File: optional gzip around  'LWB1' · u32 header length · header JSON (utf-8) · sections (8-byte aligned)
//   header { id, seed, sections: { name: { off, len } } }      id = content hash, also compiled into the bundle as
//   __WORLD_BAKE__ (build.mjs define) — a bake is only used by the bundle it was built with.
//
// API
//   loadWorldBake(base = 'assets/') → Promise<bool>   fetch + decode (never throws); call before createWorldData()
//   worldBake() → { id, seed, json(name) → parsed JSON | null, bytes(name) → Uint8Array | null } | null
//   bakeId()    → the id this bundle expects (null when the bundle was not built with a bake)
//   encodeWorldBake(seed, sections: { name: Uint8Array | string }) → Uint8Array (uncompressed; node / build)
//   jsonExact(value) → JSON text that keeps −0 (written as the JSON number -0, which JSON.parse restores)

/* global __WORLD_BAKE__ */
const BAKE_ID = typeof __WORLD_BAKE__ !== 'undefined' ? __WORLD_BAKE__ : null;
let bake = null;

export const bakeId = () => BAKE_ID;
export const worldBake = () => bake;

export function jsonExact(value) {
  const NEG0 = '\u0001neg0';
  return JSON.stringify(value, (k, v) => (typeof v === 'number' && v === 0 && 1 / v < 0 ? NEG0 : v)).split(JSON.stringify(NEG0)).join('-0');
}

function fnv(bytes) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) { h1 = Math.imul(h1 ^ bytes[i], 0x01000193); h2 = Math.imul(h2 ^ bytes[i], 0x5bd1e995); }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function encodeWorldBake(seed, sections) {
  const enc = new TextEncoder();
  const bufs = {}, meta = {};
  let off = 0, total = 0;
  for (const name of Object.keys(sections)) { const v = sections[name]; bufs[name] = typeof v === 'string' ? enc.encode(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); total += bufs[name].length; }
  const all = new Uint8Array(total); let p = 0;
  for (const name of Object.keys(bufs)) { all.set(bufs[name], p); p += bufs[name].length; }
  const id = fnv(all);
  for (const name of Object.keys(bufs)) { meta[name] = { off, len: bufs[name].length }; off += Math.ceil(bufs[name].length / 8) * 8; }
  const head = enc.encode(JSON.stringify({ id, seed, sections: meta }));
  const start = Math.ceil((8 + head.length) / 8) * 8;
  const out = new Uint8Array(start + off);
  out.set([0x4c, 0x57, 0x42, 0x31], 0);                         // 'LWB1'
  new DataView(out.buffer).setUint32(4, head.length, true);
  out.set(head, 8);
  for (const name of Object.keys(bufs)) out.set(bufs[name], start + meta[name].off);
  return { bytes: out, id };
}

export function decodeWorldBake(u8) {
  if (!(u8 && u8.length > 8 && u8[0] === 0x4c && u8[1] === 0x57 && u8[2] === 0x42 && u8[3] === 0x31)) return null;
  const hl = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(4, true);
  const dec = new TextDecoder();
  const head = JSON.parse(dec.decode(u8.subarray(8, 8 + hl)));
  const start = Math.ceil((8 + hl) / 8) * 8;
  const S = head.sections || {};
  const bytes = (name) => { const s = S[name]; return s ? u8.subarray(start + s.off, start + s.off + s.len) : null; };
  return {
    id: head.id, seed: head.seed, bytes,
    json(name) { const b = bytes(name); return b ? JSON.parse(dec.decode(b)) : null; },
  };
}

async function gunzip(buf) {
  const u8 = new Uint8Array(buf);
  if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;               // already plain (a server decoded it)
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip')));
  return new Uint8Array(await ds.arrayBuffer());
}

export async function loadWorldBake(base = 'assets/') {
  if (bake) return true;
  if (!BAKE_ID || typeof fetch !== 'function') return false;
  try {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return false;
    const res = await fetch(base + 'world/world.bin', { cache: 'no-cache' });
    if (!res.ok) return false;
    const u8 = await gunzip(await res.arrayBuffer());
    const b = u8 ? decodeWorldBake(u8) : null;
    if (!b || b.id !== BAKE_ID) { if (b) console.warn('[world] bake id mismatch, generating'); return false; }
    bake = b;
    return true;
  } catch (e) { console.warn('[world] bake not loaded', e && e.message); return false; }
}
