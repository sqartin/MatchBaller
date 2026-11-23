// Coast, sea bed and island model of Lodos Körfezi. Pure analytic functions (no tables), shared by the layout
// generator and — through layout.heightAt / isWater / waterDepthAt — by every other system.
//
// The mainland waterline is a single-valued curve x = coastX(z): the sea is WEST of it. `offshore(x, z)` is the signed
// distance to that curve (+ = out at sea, − = inland). Shore profile by offshore distance u:
//   beach   u ≤ −14 → 0 · smooth slope through −0.5 at u = 0 (waterline) to −3 at u = 45 · −4 sea bed from u = 80
//   quay    0 on land, vertical wall, −4 in the water (port in the north, marina in the south; blended over 60 / 30 m)
// Fener Adası is an ellipse with a short rocky slope. Decks (piers, the causeway) are flat at y = 0 over the water.
import { pointInRect } from './layoutGeom.js';

export const SEA_LEVEL = -0.5;
export const SEA_BED = -4;
export const BEACH_TOP = 14;        // m inland of the waterline where the sand starts to fall
export const BEACH_WIDTH = 30;      // m of sand inland of the waterline
export const KORDON_OFFSET = 58;    // boulevard centre line, m inland of the waterline
export const PALM_OFFSET = 163;     // "Palmiye Sokağı" (back street of the beach strip), m inland of the waterline
export const QUAY_X = -720;         // straight port quay line
export const PORT_Z0 = -400, PORT_Z1 = -340;      // port quay fully formed north of PORT_Z0, natural shore south of PORT_Z1
export const MARINA_Z0 = 590, MARINA_Z1 = 620;    // marina quay fully formed south of MARINA_Z1
export const ISLAND = Object.freeze({ x: -890, z: 60, rx: 62, rz: 50 });

const sstep = (a, b, v) => { let t = (v - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

/** Waterline x for a given z (sea to the west). */
export function coastX(z) {
  const g = (z - 60) / 340;
  const natural = -800 + 190 * Math.exp(-g * g) + 10 * Math.sin(z / 95 + 1);
  const port = 1 - sstep(PORT_Z0, PORT_Z1, z);
  return natural + (QUAY_X - natural) * port;
}

/** Signed distance to the mainland waterline: + at sea, − inland. */
export function offshore(x, z) {
  const slope = (coastX(z + 1) - coastX(z - 1)) * 0.5;
  return (coastX(z) - x) / Math.sqrt(1 + slope * slope);
}

/** Point `dist` metres inland of the waterline at z (dist < 0 = out at sea). Returns x; the curve stays single-valued. */
export function inlandX(z, dist) {
  const slope = (coastX(z + 1) - coastX(z - 1)) * 0.5;
  return coastX(z) + dist * Math.sqrt(1 + slope * slope);
}

/** 0 = natural beach, 1 = vertical quay wall. */
export function quayFactor(z) {
  const port = 1 - sstep(PORT_Z0, PORT_Z1, z);
  const marina = sstep(MARINA_Z0, MARINA_Z1, z);
  return port > marina ? port : marina;
}

function beachProfile(u) {
  if (u <= -BEACH_TOP) return 0;
  if (u >= 80) return SEA_BED;
  if (u <= 45) return -3 * Math.pow((u + BEACH_TOP) / (45 + BEACH_TOP), 1.245);
  return -3 - sstep(45, 80, u);
}

function islandHeight(x, z) {
  const dx = (x - ISLAND.x) / ISLAND.rx, dz = (z - ISLAND.z) / ISLAND.rz;
  const e = Math.sqrt(dx * dx + dz * dz);
  if (e > 1.8) return SEA_BED;
  const u = (e - 1) * ISLAND.rz;            // approx. metres outside the island rim
  if (u <= -6) return 0;
  if (u >= 26) return SEA_BED;
  if (u <= 0) return SEA_LEVEL * sstep(-6, 0, u);
  return SEA_LEVEL + (SEA_BED - SEA_LEVEL) * sstep(0, 26, u);
}

/**
 * Builds the terrain query functions for a given set of decks (oriented rects { x, z, w, d, yaw } lying at y = 0).
 * Returned functions are pure and allocation-free.
 */
export function createCoastQueries(decks) {
  let deckMinX = Infinity, deckMaxX = -Infinity;
  for (const d of decks) {
    const r = Math.hypot(d.w, d.d) * 0.5;
    deckMinX = Math.min(deckMinX, d.x - r); deckMaxX = Math.max(deckMaxX, d.x + r);
  }
  const onDeck = (x, z) => {
    if (x < deckMinX || x > deckMaxX) return false;
    for (let i = 0; i < decks.length; i++) if (pointInRect(x, z, decks[i])) return true;
    return false;
  };
  const groundAt = (x, z) => {
    if (!(x === x) || !(z === z)) return 0;
    const u = offshore(x, z);
    if (u <= -BEACH_TOP) return 0;
    const q = quayFactor(z);
    let h = beachProfile(u);
    if (q > 0) h += ((u < 0 ? 0 : SEA_BED) - h) * q;
    if (x < ISLAND.x + ISLAND.rx * 1.9) { const hi = islandHeight(x, z); if (hi > h) h = hi; }
    return h;
  };
  /** Ground / deck height (what a wheel or a foot stands on). */
  const heightAt = (x, z) => {
    const h = groundAt(x, z);
    return h < 0 && onDeck(x, z) ? 0 : h;
  };
  const isWater = (x, z) => groundAt(x, z) < SEA_LEVEL && !onDeck(x, z);
  const waterDepthAt = (x, z) => {
    const h = groundAt(x, z);
    return h < SEA_LEVEL && !onDeck(x, z) ? SEA_LEVEL - h : 0;
  };
  return { heightAt, groundAt, isWater, waterDepthAt, onDeck };
}

/** True on the island (above the waterline). */
export function onIsland(x, z) {
  const dx = (x - ISLAND.x) / ISLAND.rx, dz = (z - ISLAND.z) / ISLAND.rz;
  return dx * dx + dz * dz <= 1;
}
