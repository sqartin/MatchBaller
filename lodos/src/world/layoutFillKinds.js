// "Boş arazi kalmasın" (wave 3): what goes INTO the vacant lots that layoutFill.js finds — district- and position-aware
// recipes instead of one flat area per lot. Used only by layoutFill.fillVacant (world/layout.js).
//
// Every lot (axis-aligned rect from the occupancy raster) gets a FRONT (the side nearest to a road) and is cut into
// sub-rects; each sub-rect becomes generic buildings (same records as layoutCity.generateBuildings: apartment blocks,
// schools = 'civic', villas, old-town houses, gecekondu, warehouses / workshops, kiosks), a small neighbourhood MOSQUE
// (landmark type 'mosque' + its "… Avlusu" plaza) or an AREA of an existing type with a `kind` that tells propPlace how
// to dress it (all fill areas: shape 'rect', yaw 0, reserved, fill: true, ids 'fill_<n>'):
//   park:            kind 'oyun' (çocuk parkı / playground), 'park' (mahalle parkı), 'halisaha' (football pitch, fenced,
//                    floodlit), 'site' (green court of an apartment site), 'piknik' (picnic meadow)
//   plaza:           'pazar' (pazar yeri, stall rows), 'avlu' (mosque courtyard), 'okul' (school yard), 'cay' (çay bahçesi),
//                    'meydan' (small square / kiosk)
//   parking:         'otopark' (full bay rows), 'akaryakit' (petrol station forecourt)
//   truck_park:      'tir' (truck park with reserved truck bays)
//   container_yard:  'depo' (storage yard: container stacks + pallets)
//   scrapyard:       'hurda' (scrap yard), 'tasocagi' (quarry: dirt pit, rubble, machines)
//   garden:          'mezarlik' (cemetery: cypress rows + headstones), 'tarla' (fenced farm field), 'zeytinlik' (olive grove),
//                    'meyve' (orchard), 'bahce' (villa / house garden)
//   woods:           'koru' (small wood on the outskirts: sparse pines / oaks)
// Wave 3b ("İstanbul havası"): the urban recipes now PACK lots with rows of buildings (pack(): back-to-back pairs facing
// the street and a lane, tight party-wall gaps, the odd pocket area): mahalle (4–7 storey apartments + "blok" slabs in the
// outer districts), carsi (shop rows with awnings across a 6 m lane), oldRows (Ottoman / Pera houses), sanayiSitesi
// (garage workshop rows), village (köy houses + köy camii in the outskirts); open kinds are now the exception.
// plus landmarks: 'mosque' (≤ 30 neighbourhood mosques, ≥ 330 m apart), 'wind_turbine' (Black Sea plateau), 'pylon' (power line pylons,
// `line` / `index` fields, wires span consecutive pylons of one line) and more roadside 'billboard's along expressways.
import { round2, distSqToSeg } from './layoutGeom.js';
import { offshore } from './layoutCoast.js';

const YAW = [0, 1.5708, 3.1416, -1.5708];                     // face +z, +x, −z, −x (building front = local +Z)
const W = (r) => r.x1 - r.x0, D = (r) => r.z1 - r.z0;
const along = (r, f) => (f & 1 ? D(r) : W(r));
const deep = (r, f) => (f & 1 ? W(r) : D(r));
/** [strip of depth t at the front, the rest behind a gap g] */
function cutFront(r, f, t, g = 0) {
  if (f === 0) return [{ ...r, z0: r.z1 - t }, { ...r, z1: r.z1 - t - g }];
  if (f === 2) return [{ ...r, z1: r.z0 + t }, { ...r, z0: r.z0 + t + g }];
  if (f === 1) return [{ ...r, x0: r.x1 - t }, { ...r, x1: r.x1 - t - g }];
  return [{ ...r, x1: r.x0 + t }, { ...r, x0: r.x0 + t + g }];
}
/** [left part of length t along the front, the rest after a gap g] */
function cutSide(r, f, t, g = 0) {
  if (f & 1) return [{ ...r, z1: r.z0 + t }, { ...r, z0: r.z0 + t + g }];
  return [{ ...r, x1: r.x0 + t }, { ...r, x0: r.x0 + t + g }];
}
const ok = (r, a = 6, b = a) => W(r) >= a && D(r) >= b;

const MOSQUE_NAMES = ['Çınarlı Camii', 'Hacı Ahmet Camii', 'Yeni Mahalle Camii', 'Pınarbaşı Camii', 'Çarşı Camii', 'Tepebaşı Mescidi', 'Şerefiye Camii',
  'Kemeraltı Camii', 'Hürriyet Camii', 'Bahçelievler Camii', 'Selamet Camii', 'Nur Camii', 'Hidayet Camii', 'Gülbahar Camii',
  'Kocataş Camii', 'Yokuşbaşı Mescidi', 'Değirmen Camii', 'Hacı Hüsnü Camii', 'Köy Camii', 'Sarnıçlı Mescit', 'Ayazma Camii', 'Mimar Kasım Camii',
  'Bostanbaşı Camii', 'Tekke Camii', 'Kuyulu Camii', 'Fıstıklı Camii', 'Mollahüsrev Mescidi', 'Çeşmeli Camii', 'Hacı Emine Camii', 'Yeşil Camii'];
const OUTER_MERKEZ = new Set(['kagithane', 'esenler', 'umraniye', 'pendik', 'kartal', 'zeytinburnu', 'atasehir']);
const FOREST_KEYS = new Set(['belgrad', 'polonezkoy', 'kemerburgaz', 'cekmekoy', 'camlica', 'kandilli', 'sariyer']);
const COAST_KEYS = new Set(['tarabya', 'rumelikavagi', 'anadolukavagi', 'beylerbeyi', 'kandilli', 'kilyos', 'riva', 'sariyer', 'beykoz']);
const PLATEAU_KEYS = new Set(['kilyos', 'riva', 'polonezkoy', 'belgrad', 'anadolukavagi', 'rumelikavagi']);
const SURFACE = { park: 'grass', garden: 'grass', woods: 'grass', plaza: 'sidewalk', parking: 'asphalt', truck_park: 'asphalt', container_yard: 'asphalt', scrapyard: 'dirt' };
const NAMES = {
  oyun: 'Çocuk Parkı', park: 'Mahalle Parkı', halisaha: 'Halı Saha', site: 'Site Bahçesi', piknik: 'Piknik Alanı',
  pazar: 'Pazar Yeri', avlu: 'Avlusu', okul: 'Okul Bahçesi', cay: 'Çay Bahçesi', meydan: 'Meydan',
  otopark: 'Otopark', akaryakit: 'Akaryakıt İstasyonu', tir: 'Tır Parkı', depo: 'Depolama Sahası', hurda: 'Hurda Sahası', tasocagi: 'Taş Ocağı',
  mezarlik: 'Mezarlık', tarla: 'Tarla', zeytinlik: 'Zeytinlik', meyve: 'Meyve Bahçesi', bahce: 'Bahçe', koru: 'Koru',
};

/** Nearest-road index over the edges (60 m cells). nearest(x, z, max) → { d (m to the kerb + sidewalk), e } | null */
export function createRoadIndex(edges) {
  const C = 60, grid = new Map();
  edges.forEach((e, i) => {
    const pad = 70;
    for (let cx = Math.floor((Math.min(e.ax, e.bx) - pad) / C); cx <= Math.floor((Math.max(e.ax, e.bx) + pad) / C); cx++) {
      for (let cz = Math.floor((Math.min(e.az, e.bz) - pad) / C); cz <= Math.floor((Math.max(e.az, e.bz) + pad) / C); cz++) {
        const k = cx * 65536 + cz; let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(i);
      }
    }
  });
  return {
    nearest(x, z) {
      const l = grid.get(Math.floor(x / C) * 65536 + Math.floor(z / C)); if (!l) return null;
      let best = null, bd = Infinity;
      for (const i of l) { const e = edges[i], d = Math.sqrt(distSqToSeg(x, z, e.ax, e.az, e.bx, e.bz)) - e.width * 0.5 - e.sidewalk; if (d < bd) { bd = d; best = e; } }
      return best ? { d: bd, e: best } : null;
    },
  };
}

/**
 * Recipe context: { areas, buildings, landmarks, districtAt, rng, roads (createRoadIndex), cap (max new buildings),
 * used, pace() (building allowance so far), n (areas added), mosques / turbines / quarries (budgets), mosqueNames }.
 */
export function createRecipes(c) {
  const rng = c.rng;
  const pickW = (list0) => { const list = list0.filter((m) => m[1] > 0); let t = 0; for (const [, w] of list) t += w; let p = rng.next() * t; for (const [k, w] of list) { p -= w; if (p <= 0) return k; } return list[list.length - 1][0]; };
  const canBuild = (n = 1) => c.used + n <= c.cap && c.used + n <= c.pace();

  function area(r, type, kind, name) {
    if (!ok(r, 5)) return null;
    const d = c.districtAt((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    const a = {
      id: `fill_${c.n++}`, type, kind, name: name || `${NAMES[kind] || kind} (${d.name})`, surface: SURFACE[type] || 'grass', shape: 'rect', reserved: true, fill: true,
      x: round2((r.x0 + r.x1) / 2), z: round2((r.z0 + r.z1) / 2), w: round2(W(r)), d: round2(D(r)), yaw: 0,
    };
    c.areas.push(a);
    return a;
  }
  /** One building of width w (along the front) × depth d at setback s from the front of r, offset `off` along it. */
  function building(r, f, w, d, s, off, style, floors, height, roof) {
    w = Math.max(8, w); d = Math.max(8, d);
    if (along(r, f) < w + 1 || deep(r, f) < d + s + 0.5) return null;
    const lim = (along(r, f) - w) / 2 - 0.5; off = Math.max(-lim, Math.min(lim, off));
    const mx = (r.x0 + r.x1) / 2, mz = (r.z0 + r.z1) / 2;
    let x, z;
    if (f === 0) { x = mx + off; z = r.z1 - s - d / 2; } else if (f === 2) { x = mx + off; z = r.z0 + s + d / 2; }
    else if (f === 1) { z = mz + off; x = r.x1 - s - d / 2; } else { z = mz + off; x = r.x0 + s + d / 2; }
    const b = {
      id: c.buildings.length, x: round2(x), z: round2(z), w: round2(w), d: round2(d), yaw: YAW[f], height: round2(height), floors, style, roof,
      district: c.districtAt(x, z).id, seed: (rng.next() * 0x7fffffff) | 0, poi: null,
    };
    if (b.district === 'eski_carsi') { b.floors = Math.min(4, Math.max(2, floors)); b.height = round2(Math.max(height, b.floors * 3.2)); }
    c.buildings.push(b); c.used++;
    return b;
  }
  /** A row of n buildings along the front of strip r (equal gaps). spec(i) → [w, d, style, floors, height, roof]. */
  function row(r, f, n, gap, setback, spec) {
    const A = along(r, f) - 2, specs = [];
    for (let i = 0; i < n; i++) specs.push(spec(i));
    let total = 0; for (const s of specs) total += s[0];
    const scale = Math.min(1, (A - gap * (n - 1)) / total);
    if (scale < 0.6) return 0;
    let t = -A / 2, made = 0;
    const g = n > 1 ? (A - total * scale) / (n - 1) : 0;
    for (const s of specs) {
      const w = s[0] * scale, off = n > 1 ? t + w / 2 : 0;
      if (building(r, f, w, s[1], setback, off, s[2], s[3], s[4], s[5])) made++;
      t += w + g;
    }
    return made;
  }
  /**
   * "İstanbul havası" (wave 3b): pack a lot with ROWS of buildings parallel to the front, the way a mahalle fills its
   * block — row 0 faces the street, the next one stands back to back with it (3 m back yards), then a 6–8 m lane and
   * the next pair (facing the lane), … Widths come from spec(); gaps are tight (party walls) and now and then a slot is
   * left to `pocket(rect, face)` (cep parkı, çay bahçesi, bakkal, otopark …) so no two rows read alike.
   * spec() → [w, d, style, floors, height, roof]; opts { gap: [a, b], yard, lane, pocketP, pocket, maxRows }.
   */
  function pack(r, f, spec, o = {}) {
    const [g0, g1] = o.gap || [0.4, 2.5], yard = o.yard ?? 3, lane = o.lane ?? 7, maxRows = o.maxRows ?? 8;
    let rest = r, made = 0, rowI = 0;
    while (rowI < maxRows) {
      const s0 = spec(), depth = s0[1];
      if (deep(rest, f) < depth + 1) break;
      const [strip, next] = cutFront(rest, f, depth + 1.5, rowI % 2 ? lane : yard);
      const face = rowI % 2 ? (f + 2) % 4 : f;                     // back-to-back pairs; the second faces the lane behind
      // walk along the strip: buildings of spec widths, tight gaps, the odd pocket
      const A = along(strip, f) - 1;
      let t = 0, first = true, pend = s0;
      while (t < A - 7.5) {
        const s = first ? pend : spec(); first = false;
        let w = s[0];
        if (o.pocket && t > 0 && rng.chance(o.pocketP ?? 0.1) && A - t > 14) {
          const pw = Math.min(A - t - 0.7, rng.range(14, 26)), sub = sliceAlong(strip, f, t + 0.7, pw);   // 0.7: clear of the last house
          if (sub) o.pocket(sub, face);
          t += pw + 1.4; continue;
        }
        if (t + w > A - 1.1) { w = A - 1.1 - t; if (w < 8) break; }
        if (!canBuild()) {                                          // budget spent: the rest of the lot stays green / parking
          const tail = sliceAlong(strip, f, t + 0.7, A - t - 0.7); if (tail && o.pocket && ok(tail, 8)) area(tail, rng.chance(0.5) ? 'parking' : 'park', rng.chance(0.5) ? 'otopark' : 'park');
          if (next && ok(next, 8)) area(next, 'park', 'park');
          return made;
        }
        const sub = sliceAlong(strip, f, t, w + 1.1);
        if (sub && building(sub, face, w, Math.min(s[1], deep(sub, f) - 0.9), 0.3, 0, s[2], s[3], s[4], s[5])) made++;
        t += w + rng.range(g0, g1);
      }
      rowI++;
      rest = next;
      if (!next || deep(next, f) < 8) { rest = null; break; }
    }
    // leftover depth behind the last row (never the rows just built): a back garden / lane
    if (rest && rowI > 0 && deep(rest, f) >= 8 && along(rest, f) >= 8 && o.back) o.back(rest, f);
    return made;
  }
  /** Sub-rect of r: length w along the front, starting t metres from the left end of the front. */
  function sliceAlong(r, f, t, w) {
    if (f & 1) { const z0 = r.z0 + 0.5 + t; return z0 + w <= r.z1 + 0.01 ? { ...r, z0, z1: z0 + w } : null; }
    const x0 = r.x0 + 0.5 + t; return x0 + w <= r.x1 + 0.01 ? { ...r, x0, x1: x0 + w } : null;
  }
  // per district key: storeys of the mahalle apartments (Istanbul: 4–7, now and then a taller one)
  const MAH_FLOORS = { kagithane: [4, 7], esenler: [4, 6], eyup: [3, 5], zeytinburnu: [4, 7], bakirkoy: [5, 8], umraniye: [4, 7], atasehir: [6, 10], kartal: [4, 7],
    pendik: [4, 6], maltepe: [4, 6], altunizade: [5, 8], sisli: [6, 9], yenikapi: [4, 6], bostanci: [5, 8], beykoz: [2, 4], buyukdere: [3, 5], tarabya: [3, 4], buyukada: [2, 3] };
  const BLOK_KEYS = new Set([...OUTER_MERKEZ, 'yenikapi', 'maltepe', 'bostanci', 'bakirkoy', 'altunizade']);
  const mahSpec = (key, dk) => () => {
    const [a, b] = MAH_FLOORS[key] || (dk === 'kordon' ? [3, 6] : dk === 'eski_carsi' ? [2, 4] : [4, 7]);
    // outer districts: now and then a 1980s–2000s "blok" (long slab, 7–11 storeys) between the mahalle apartments
    if (BLOK_KEYS.has(key) && rng.chance(0.3)) { const fl = rng.int(Math.max(7, b), b + 4); return [rng.range(24, 34), rng.range(13, 16), 'apartment', fl, fl * 3.0, 'flat']; }
    const fl = rng.chance(0.08) ? b + rng.int(1, 3) : rng.int(a, b);
    return [rng.range(14, 24), rng.range(11, 15), 'apartment', fl, fl * 3.05, rng.chance(0.8) ? 'flat' : 'hip'];
  };
  const oldSpec = () => { const fl = rng.int(2, 3); return [rng.range(8, 13), rng.range(9, 12), 'oldtown', fl, fl * 3.2, rng.chance(0.6) ? 'gable' : 'hip']; };
  const shopSpec = () => { const fl = rng.int(1, 3); return [rng.range(8, 13), rng.range(9, 12), 'shop', fl, fl * 3.4, 'flat']; };
  const workSpec = () => [rng.range(14, 24), rng.range(12, 16), 'workshop', 1 + (rng.chance(0.35) ? 1 : 0), rng.range(4.5, 7.5), rng.chance(0.6) ? 'flat' : 'gable'];
  const houseSpec = () => { const fl = rng.int(1, 3); return [rng.range(8, 12), rng.range(8, 11), rng.chance(0.55) ? 'oldtown' : 'villa', fl, fl * 2.95, rng.chance(0.75) ? 'gable' : 'hip']; };
  const aptSpec = (dk) => () => { const fl = dk === 'merkez' ? rng.int(5, 9) : dk === 'kordon' ? rng.int(4, 6) : dk === 'sanayi' ? rng.int(3, 5) : rng.int(3, 4); return [rng.range(20, 30), rng.range(12, 16), 'apartment', fl, fl * 3.05, rng.chance(0.75) ? 'flat' : 'hip']; };

  // ------------------------------------------------------------------ pieces
  const R = {
    playground(r) { area(r, 'park', 'oyun'); },
    park(r) { area(r, 'park', 'park'); },
    pitch(r, f) {                                                   // halı saha 24 × 42 + a strip of lot / benches
      const A = along(r, f), Dp = deep(r, f);
      const lenAlong = A >= Dp;                                     // pitch long side along the longer side of r
      if (Math.max(A, Dp) < 40 || Math.min(A, Dp) < 24) return R.playground(r);
      const pr = lenAlong ? cutFront(r, f, Math.min(Dp, 30), 2) : cutSide(r, f, Math.min(A, 30), 2);
      area(pr[0], 'park', 'halisaha');
      if (ok(pr[1], 10)) (rng.chance(0.5) ? R.carpark : R.playground)(pr[1], f);
    },
    carpark(r) { area(r, 'parking', 'otopark'); },
    market(r, f) {
      if (deep(r, f) > 60) { const [a, b] = cutFront(r, f, 50, 2); area(a, 'plaza', 'pazar'); R.carpark(b, f); } else area(r, 'plaza', 'pazar');
    },
    tea(r, f) {                                                     // çay bahçesi ≤ 40 m deep, a park behind
      if (deep(r, f) > 48) { const [a, b] = cutFront(r, f, 40, 2); area(a, 'plaza', 'cay'); return R.park(b, f); }
      area(r, 'plaza', 'cay');
    },
    square(r, f) {                                                  // meydan + kiosk
      if (canBuild() && along(r, f) > 22 && deep(r, f) > 18) {
        const [a, b] = cutFront(r, f, 11, 1);
        if (building(a, f, Math.min(14, along(a, f) - 4), 9, 1, 0, 'shop', 1, 3.6, 'flat')) { area(b, 'plaza', 'meydan'); return; }
        area(r, 'plaza', 'meydan'); return;
      }
      area(r, 'plaza', 'meydan');
    },
    cemetery(r) { area(r, 'garden', 'mezarlik'); },
    petrol(r, f) {                                                  // forecourt at the road, shop behind
      if (canBuild() && deep(r, f) > 30) {
        const [a, b] = cutFront(r, f, Math.min(28, deep(r, f) - 12), 0.5);
        area(a, 'parking', 'akaryakit');
        if (!building(b, f, Math.min(18, along(b, f) - 2), Math.min(10, deep(b, f) - 1), 0.5, 0, 'shop', 1, 4.2, 'flat') || deep(b, f) > 22) R.park(cutFront(b, f, 11.5, 1)[1]);
        return;
      }
      area(r, 'parking', 'akaryakit');
    },
    apartments(r, f, dk) {                                          // 1–3 blocks at the front, garden / playground behind
      const A = along(r, f), n = Math.max(1, Math.min(3, Math.floor(A / 30)));
      if (!canBuild(n) || deep(r, f) < 18) return R.playground(r, f);
      const depth = Math.min(deep(r, f) - 2, 18), [a, b] = cutFront(r, f, depth + 3, 2);
      if (!row(a, f, n, 9, 2.5, aptSpec(dk))) return R.playground(r, f);
      if (ok(b, 10)) area(b, 'park', deep(b, f) > 20 ? 'site' : 'park');
    },
    site(r, f, dk) {                                                // apartment site: blocks along the front and the back, green court
      const n = Math.max(2, Math.min(3, Math.floor(along(r, f) / 30)));
      if (!canBuild(n * 2) || deep(r, f) < 62) return R.apartments(r, f, dk);
      const [a, rest] = cutFront(r, f, 19, 2), [mid, back] = cutFront(rest, f, deep(rest, f) - 19, 2);
      row(a, f, n, 9, 2.5, aptSpec(dk));
      row(back, (f + 2) % 4, n, 9, 1.5, aptSpec(dk));             // back row faces the court
      area(mid, 'park', 'site');
    },
    school(r, f) {
      if (!canBuild() || along(r, f) < 44 || deep(r, f) < 44) return R.apartments(r, f, 'merkez');
      const [a, b] = cutFront(r, f, 17, 2), fl = rng.int(3, 4);
      if (!building(a, f, Math.min(along(a, f) - 6, rng.range(38, 56)), 15, 1.5, 0, 'civic', fl, fl * 3.6, rng.chance(0.5) ? 'hip' : 'flat')) return R.playground(r, f);
      if (deep(b, f) > 46 && along(b, f) > 30) { const [y, p] = cutFront(b, f, deep(b, f) - 32, 2); area(y, 'plaza', 'okul', `Okul Bahçesi (${c.districtAt(y.x0, y.z0).name})`); R.pitch(p, f); }
      else area(b, 'plaza', 'okul');
    },
    mosque(r, f, then) {
      const A = along(r, f), Dp = deep(r, f), mx = (r.x0 + r.x1) / 2, mz = (r.z0 + r.z1) / 2;
      const dome = Math.min(7, Math.max(5, Math.min(A, Dp) / 5.2)), rad = dome * 1.6 + 4, S = dome * 2.3;
      const cw = Math.min(A - 1, Math.max(2 * rad + 2, S + 12)), cd = Math.min(Dp - 1, Math.max(2 * rad + 2, S + 18));
      if (c.mosques <= 0 || cw < 2 * rad + 1 || cd < Math.max(2 * rad + 1, S + 15) || c.landmarks.some((l) => l.type === 'mosque' && Math.hypot(l.x - mx, l.z - mz) < 330)) return then(r, f);
      const [a, b] = cutFront(r, f, cd, 1.5);
      const [cr] = cutSide(a, f, (along(a, f) - cw) / 2 + cw);
      const court = cutSide(cr, f, (along(a, f) - cw) / 2)[1];
      const x = (court.x0 + court.x1) / 2, z = (court.z0 + court.z1) / 2, i = c.landmarks.filter((l) => l.type === 'mosque').length;
      if (c.landmarks.some((l) => l.type === 'mosque' && Math.hypot(l.x - x, l.z - z) < 360)) return then(r, f);
      const name = MOSQUE_NAMES[(c.mosqueNames++) % MOSQUE_NAMES.length], minarets = dome >= 6.2 && rng.chance(0.5) ? 2 : 1;
      c.landmarks.push({
        id: `mosque_${i + 1}`, type: 'mosque', name, x: round2(x), z: round2(z), yaw: Math.round(YAW[f] * 1000) / 1000, size: Math.round(dome * 3.4 + 8), radius: round2(rad),
        minarets, dome: round2(dome), key: `mahalle_${c.mosqueNames}`, court: [round2(cw), round2(cd)], w: round2(W(court)), d: round2(D(court)), small: true,
      });
      area(court, 'plaza', 'avlu', `${name} Avlusu`);
      c.mosques--;
      for (const side of [cutSide(a, f, (along(a, f) - cw) / 2 - 1.5)[0], cutSide(a, f, (along(a, f) + cw) / 2 + 1.5)[1]]) if (ok(side, 8)) area(side, 'garden', 'mezarlik', `Hazire (${name})`);
      if (ok(b, 10)) then(b, f);
    },
    oldHouses(r, f) {                                              // 2–4 old-town houses side by side at the front
      const n = Math.max(1, Math.min(4, Math.floor(along(r, f) / 14)));
      if (!canBuild(n) || deep(r, f) < 13) return R.cemetery(r, f);
      const [a, b] = cutFront(r, f, 13, 1);
      row(a, f, n, 0.6, 0.8, () => { const fl = rng.int(2, 3); return [rng.range(10, 14), rng.range(10, 12), 'oldtown', fl, fl * 3.2, rng.chance(0.6) ? 'gable' : 'hip']; });
      if (ok(b, 8)) area(b, 'garden', deep(b, f) > 14 && rng.chance(0.4) ? 'mezarlik' : 'bahce');
    },
    gecekondu(r, f) {                                               // small one–two storey houses in two loose rows, gardens between
      const n = Math.max(2, Math.min(5, Math.floor(along(r, f) / 13)));
      if (!canBuild(n) || deep(r, f) < 12) return R.garden(r, f);
      const [a, b] = cutFront(r, f, 11, 1);
      const spec = () => { const fl = rng.int(1, 2); return [rng.range(8, 11), rng.range(8, 10), rng.chance(0.6) ? 'oldtown' : 'villa', fl, fl * 2.9, rng.chance(0.7) ? 'gable' : 'hip']; };
      row(a, f, n, 4, rng.range(0.6, 1.8), spec);
      if (deep(b, f) > 26 && canBuild(n)) { const [g, back] = cutFront(b, f, deep(b, f) - 11, 1); area(g, 'garden', 'bahce', `Gecekondu Bahçeleri (${c.districtAt(g.x0, g.z0).name})`); row(back, (f + 2) % 4, Math.max(1, n - 1), 5, 1, spec); }
      else if (ok(b, 6)) area(b, 'garden', 'bahce');
    },
    villas(r, f) {                                                  // 1–3 villas with gardens
      const n = Math.max(1, Math.min(3, Math.floor(along(r, f) / 34)));
      if (!canBuild(n) || deep(r, f) < 22) return R.garden(r, f);
      const [a, b] = cutFront(r, f, Math.min(deep(r, f), 26), 0);
      const strips = []; let rest = a;
      for (let i = 0; i < n; i++) { const [s, t] = cutSide(rest, f, along(a, f) / n - (i < n - 1 ? 1 : 0), i < n - 1 ? 1 : 0); strips.push(s); rest = t; }
      for (const s of strips) {
        const w = Math.min(along(s, f) - 8, rng.range(13, 18)), d = rng.range(10, 13), fl = rng.int(2, 3);
        if (!building(s, f, w, d, rng.range(5, 8), rng.range(-2, 2), 'villa', fl, fl * 3.2, rng.chance(0.5) ? 'hip' : 'gable')) continue;
        const [, back] = cutFront(s, f, Math.min(deep(s, f), d + 8.5), 1);
        if (ok(back, 6)) area(back, 'garden', 'bahce', `Villa Bahçesi (${c.districtAt(s.x0, s.z0).name})`);
      }
      if (ok(b, 10)) R.garden(b, f);
    },
    garden(r) { area(r, 'garden', 'bahce'); },
    // ---- wave 3b: dense İstanbul fabric
    /** a small gap in a row of houses: cep parkı, çay bahçesi, bakkal / büfe, otopark, halı saha or a tiny cemetery */
    pocket(r, f, dk) {
      const s = Math.min(W(r), D(r));
      const k = pickW([['playground', 2], ['tea', dk === 'sanayi' ? 0.6 : 1.4], ['kiosk', 1.6], ['carpark', 1.4], ['cemetery', dk === 'eski_carsi' ? 1.2 : 0.4], ['park', 0.8]]);
      if (k === 'kiosk') {                                         // bakkal / büfe: one-storey shop + a tiny meydan
        if (canBuild() && along(r, f) >= 10 && deep(r, f) >= 10) {
          const [a, b] = cutFront(r, f, 10, 0.5);
          if (building(a, f, Math.min(12, along(a, f) - 1.2), Math.min(9, deep(a, f) - 1), 0.5, 0, 'shop', 1, 3.6, 'flat')) { if (ok(b, 6)) area(b, 'plaza', 'meydan'); return; }
        }
        return area(r, 'plaza', 'meydan');
      }
      if (s < 12 && k !== 'carpark') return area(r, 'plaza', 'meydan');
      return R[k](r, f, dk);
    },
    /** dense mahalle: rows of 4–7 storey apartments (cumba, balconies, roof tanks come with the style) */
    mahalle(r, f, dk, key) {
      const n = pack(r, f, mahSpec(key, dk), { gap: [0.3, 2.6], yard: 3, lane: rng.range(6, 8), pocketP: 0.09, pocket: (q, ff) => R.pocket(q, ff, dk), back: (q, ff) => R.pocket(q, ff, dk) });
      if (!n) R.playground(r, f);
    },
    /** çarşı: a bazaar lane — shop rows (awnings, kepenk) facing each other across a 6 m lane, old houses behind */
    carsi(r, f, dk, key) {
      if (deep(r, f) < 30) return R.mahalle(r, f, dk, key);
      const n = pack(r, f, shopSpec, { gap: [0, 0.6], yard: 2, lane: 6, maxRows: 2, pocketP: 0.05, pocket: (q, ff) => R.pocket(q, ff, dk),
        back: (q, ff) => (dk === 'eski_carsi' ? R.oldRows(q, ff, dk, key) : R.mahalle(q, ff, dk, key)) });
      if (!n) R.oldRows(r, f, dk, key);
    },
    /** old town: rows of 2–3 storey Ottoman wooden / Pera houses, almost no gaps, a hazire / çay bahçesi now and then */
    oldRows(r, f, dk) {
      const n = pack(r, f, oldSpec, { gap: [0, 0.8], yard: 3, lane: rng.range(5, 7), pocketP: 0.08, pocket: (q, ff) => R.pocket(q, ff, dk), back: (q, ff) => R.garden(q, ff) });
      if (!n) R.cemetery(r, f);
    },
    /** sanayi sitesi: rows of small garage workshops facing service lanes, a warehouse at the back of big lots */
    sanayiSitesi(r, f, dk) {
      const n = pack(r, f, workSpec, { gap: [0, 1.2], yard: 2.5, lane: rng.range(9, 12), maxRows: 4, pocketP: 0.12,
        pocket: (q, ff) => (rng.chance(0.5) ? R.depot : rng.chance(0.5) ? R.scrap : R.carpark)(q, ff), back: (q, ff) => (deep(q, f) >= 30 ? R.warehouse(q, ff) : R.depot(q, ff)) });
      if (!n) R.yard(r, f);
    },
    /** köy: houses with gardens along the road, a köy camii on big lots, fields behind */
    village(r, f, dk) {
      if (deep(r, f) > 50 && rng.chance(0.25)) return R.mosque(r, f, (b, ff) => (b === r ? R.gecekondu(b, ff) : R.village(b, ff, dk)));
      const depth = Math.min(deep(r, f), 40), [a, b] = deep(r, f) > 46 ? cutFront(r, f, depth, 2) : [r, null];
      const n = pack(a, f, houseSpec, { gap: [9, 20], yard: 6, lane: 5, maxRows: 2, pocketP: 0.15, pocket: (q) => R.garden(q), back: (q) => R.garden(q) });
      if (!n) R.gecekondu(a, f);
      if (b && ok(b, 10)) R[pickW([['field', 3], ['olive', 2], ['orchard', 2]])](b, f);
    },
    // ---- industry
    warehouse(r, f) {
      const A = along(r, f), n = A > 90 ? 2 : 1;
      if (!canBuild(n) || deep(r, f) < 30) return R.yard(r, f);
      const depth = Math.min(deep(r, f) - 14, rng.range(22, 30)), [a, b] = cutFront(r, f, depth + 3, 2);
      row(a, f, n, 10, 2, () => [rng.range(30, 46), depth, 'warehouse', 1, rng.range(8, 12), 'gable']);
      if (!ok(b, 10)) return;
      // wave 3b: big lots get a second row of warehouses across a 14 m truck lane, the yard only at the very back
      if (deep(b, f) > depth + 18 && canBuild(n)) {
        const [lane, back] = cutFront(b, f, 14, 0), [a2, b2] = cutFront(back, f, Math.min(deep(back, f), depth + 3), 1);
        area(lane, 'truck_park', 'tir');
        row(a2, (f + 2) % 4, n, 10, 2, () => [rng.range(30, 46), Math.min(depth, deep(a2, f) - 3), 'warehouse', 1, rng.range(8, 12), 'gable']);
        if (ok(b2, 10)) (deep(b2, f) > 30 ? R.sanayiSitesi : R.depot)(b2, f);
        return;
      }
      (deep(b, f) > 24 && rng.chance(0.5) ? R.truck : R.depot)(b, f);
    },
    workshop(r, f) {
      if (!canBuild() || deep(r, f) < 22) return R.yard(r, f);
      const [a, b] = cutFront(r, f, 18, 1.5);
      if (!building(a, f, Math.min(along(a, f) - 3, rng.range(18, 30)), 16, 1.5, 0, 'workshop', 1, rng.range(5, 7.5), rng.chance(0.5) ? 'flat' : 'gable')) return R.yard(r, f);
      if (ok(b, 8)) (rng.chance(0.5) ? R.scrap : R.depot)(b, f);
    },
    truck(r) { area(r, 'truck_park', 'tir'); },
    depot(r) { area(r, 'container_yard', 'depo'); },
    scrap(r) { area(r, 'scrapyard', 'hurda'); },
    yard(r, f) { (rng.chance(0.5) ? R.depot : R.truck)(r, f); },
    // ---- outskirts
    field(r) { area(r, 'garden', 'tarla'); },
    olive(r) { area(r, 'garden', 'zeytinlik'); },
    orchard(r) { area(r, 'garden', 'meyve'); },
    picnic(r) { area(r, 'park', 'piknik'); },
    wood(r) { area(r, 'woods', 'koru'); },
    quarry(r, f) { if (c.quarries-- > 0) area(r, 'scrapyard', 'tasocagi'); else R.field(r, f); },
    farm(r, f) {                                                    // barn at the road + field / orchard behind
      if (canBuild() && deep(r, f) > 40 && along(r, f) > 24) {
        const [a, b] = cutFront(r, f, 14, 1);
        building(a, f, rng.range(12, 18), rng.range(9, 11), 1.5, rng.range(-4, 4), 'workshop', 1, rng.range(4.5, 6), 'gable');
        return (rng.chance(0.5) ? R.field : R.orchard)(b, f);
      }
      (rng.chance(0.6) ? R.field : R.olive)(r, f);
    },
  };

  /** Urban lot (merkez / eski_carsi / kordon / sanayi / liman). */
  function urban(r, f, d, front) {
    const s = Math.min(W(r), D(r)), dk = d.id, key = d.key, outer = OUTER_MERKEZ.has(key), main = front && front.e.rank >= 3;
    let mix;
    // wave 3b: dense mahalle fabric first (rows of apartments / old houses / shops / workshops); open kinds are the exception
    if (dk === 'merkez') {
      mix = s >= 68 ? [['mahalle', 9], ['site', 1], ['school', 1.2], ['mosque', 1.4], ['market', 0.6], ['pitch', 0.6], ['carsi', main ? 1.5 : 0.4], ['gecekondu', outer ? 0.6 : 0]]
        : s >= 44 ? [['mahalle', 8], ['school', 0.6], ['mosque', 0.9], ['pitch', 0.8], ['carpark', 0.6], ['market', 0.4], ['playground', 0.4], ['petrol', main ? 0.6 : 0], ['carsi', main ? 1.5 : 0.3], ['gecekondu', outer ? 0.8 : 0]]
          : s >= 24 ? [['mahalle', 6], ['pitch', 0.4], ['playground', 0.6], ['carpark', 0.6], ['petrol', main ? 0.4 : 0], ['square', 0.5], ['carsi', main ? 1 : 0], ['gecekondu', outer ? 0.8 : 0]]
            : [['mahalle', 4], ['playground', 1], ['square', 1], ['carpark', 0.6]];
    } else if (dk === 'eski_carsi') {
      mix = s >= 44 ? [['mosque', 1.6], ['carsi', 3], ['oldRows', 5], ['cemetery', 0.6], ['tea', 0.6], ['mahalle', 1]]
        : s >= 24 ? [['oldRows', 5], ['carsi', 1.5], ['cemetery', 0.7], ['tea', 0.5], ['mosque', 0.6]]
          : [['oldRows', 4], ['cemetery', 0.6], ['tea', 0.6], ['square', 0.6]];
    } else if (dk === 'kordon') {
      const sea = offshore((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2) > -200;
      mix = s >= 44 ? [['mahalle', 5], ['villas', 1.5], ['park', 0.6], ['tea', sea ? 1.2 : 0.2], ['pitch', 0.5], ['carpark', 0.4], ['mosque', 0.6], ['carsi', main ? 1 : 0]]
        : [['mahalle', 4], ['tea', sea ? 1 : 0.3], ['villas', 1.2], ['playground', 0.5], ['carpark', 0.4]];
    } else {
      mix = s >= 44 ? [['sanayiSitesi', 3], ['warehouse', 5], ['depot', 0.6], ['truck', 0.6], ['scrap', 0.3], ['petrol', main ? 0.5 : 0], ['gecekondu', dk === 'sanayi' ? 0.4 : 0]]
        : [['sanayiSitesi', 4], ['workshop', 2], ['truck', 0.4], ['depot', 0.4], ['scrap', 0.3], ['carpark', 0.3]];
    }
    const k = pickW(mix.filter((m) => m[1] > 0));
    if (k === 'mosque') return R.mosque(r, f, (b, ff) => (b === r ? (dk === 'eski_carsi' ? R.oldRows : R.mahalle)(b, ff, dk, key) : (dk === 'eski_carsi' ? R.oldRows : R.mahalle)(b, ff, dk, key)));
    return R[k](r, f, dk, key);
  }

  /** Outskirts lot (yamaçlar: forests, villages, farmland, coast). */
  function outskirts(r, f, d, front) {
    const s = Math.min(W(r), D(r)), key = d.key, mx = (r.x0 + r.x1) / 2, mz = (r.z0 + r.z1) / 2;
    const u = offshore(mx, mz), roadside = front && front.d < 26, forest = FOREST_KEYS.has(key);
    if (u > -170 && COAST_KEYS.has(key) && roadside && s < 90 && rng.chance(0.6)) return rng.chance(0.4) ? R.tea(r, f) : R.villas(r, f);
    // the Black Sea plateau: big fields with wind turbines
    if (PLATEAU_KEYS.has(key) && mz < -2650 && s >= 60 && c.turbines > 0 && !roadside) {
      if (!c.landmarks.some((l) => l.type === 'wind_turbine' && Math.hypot(l.x - mx, l.z - mz) < 190)) {
        c.landmarks.push({ id: `wind_turbine_${c.landmarks.filter((l) => l.type === 'wind_turbine').length + 1}`, type: 'wind_turbine', name: 'Rüzgâr Türbini', x: round2(mx), z: round2(mz), yaw: round2(rng.range(-0.4, 0.4)), size: 58, radius: 5 });
        c.turbines--;
        const lr = { x0: mx - 7, x1: mx + 7, z0: mz - 7, z1: mz + 7 };
        // the field around the tower: four strips (the tower base stays out of every area)
        for (const q of [{ ...r, z1: lr.z0 }, { ...r, z0: lr.z1 }, { ...r, z0: lr.z0, z1: lr.z1, x1: lr.x0 }, { ...r, z0: lr.z0, z1: lr.z1, x0: lr.x1 }]) if (ok(q, 6)) R.field(q, f);
        return;
      }
    }
    if (roadside) {
      if (s >= 70 && deep(r, f) > 60) {                             // village front + farmland behind
        const [a, b] = cutFront(r, f, 34, 2);
        R[pickW([['village', 4], ['villas', 2], ['farm', 1.5], ['gecekondu', forest ? 0 : 1], ['cemetery', 0.5]])](a, f, d.id);
        return R[pickW([['field', 3], ['olive', 2], ['orchard', 2], ['wood', forest ? 3 : 0.5], ['quarry', forest ? 0.3 : 0]])](b, f);
      }
      return R[pickW([['village', 4], ['villas', 2.5], ['farm', 2], ['olive', 0.8], ['orchard', 0.8], ['cemetery', 0.5], ['picnic', forest ? 0.8 : 0.15], ['gecekondu', forest ? 0.3 : 1]])](r, f, d.id);
    }
    if (forest) return R[pickW([['wood', 8], ['field', 1], ['olive', 0.6], ['picnic', 0.4], ['quarry', 0.25]])](r, f);
    return R[pickW([['field', 3], ['olive', 2], ['orchard', 2], ['wood', 2.5], ['cemetery', 0.3]])](r, f);
  }

  return { urban, outskirts, area };
}

/** Front side of rect r: the side whose outside midpoint lies nearest to a road. → [face, nearest | null] */
export function frontOf(r, roads) {
  const mx = (r.x0 + r.x1) / 2, mz = (r.z0 + r.z1) / 2;
  const probes = [[mx, r.z1 + 4], [r.x1 + 4, mz], [mx, r.z0 - 4], [r.x0 - 4, mz]];
  let best = 0, bd = Infinity, bn = null;
  probes.forEach(([x, z], f) => { const n = roads.nearest(x, z); if (n && n.d < bd) { bd = n.d; best = f; bn = n; } });
  return [best, bn];
}
