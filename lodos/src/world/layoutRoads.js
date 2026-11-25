// Road network of the Istanbul map: the authored street plan (named polylines + generated district grids) and the
// planar-graph builder that turns it into nodes + straight edges. Used only by world/layout.js (see its header).
//
// Authoring model: every road is a polyline with a class; a vertex may carry a third value y (elevated expressway:
// the Boğaz Köprüsü and its ramps). The builder cuts all polylines at their mutual intersections, trims overshooting
// tails (trim0 / trim1), then cleans up generated "local" grids: no acute junctions, no stubby edges, random block
// merges in the old towns, dangling ends pruned. District grids are clipped to dry land (offshore < −margin) and kept
// out of reserved sites (mosque courtyards, squares, the bridge corridor).
import { segIntersect, round2 } from './layoutGeom.js';
import { coastX, inlandX, euroInlandX, offshore, marmaraZ, anMarmaraZ, HALIC, KORDON_OFFSET, EURO_OFFSET, CAPES, BUYUKADA, blackInlandZ, pendInlandX } from './layoutCoast.js';
import { BRIDGE, BRIDGES, nearBridge, PIERS, ROUNDABOUT, MOSQUES, GALATA, CLOCK_SQUARE, BAZAAR, ORTAKOY_PLAZA, GALATA_BRIDGE_X, KIZ_KULESI, CAUSEWAY_Z, LIGHTHOUSE_SITE, AIRPORT, MILITARY } from './layoutSites.js';

export { ROUNDABOUT };

/** Defaults per road kind. width is kerb to kerb and always equals 2·lanes·laneWidth + median + parking strips + 2·shoulder (one-way: lanes·laneWidth). */
export const ROAD_KINDS = Object.freeze({
  expressway: { lanes: 3, laneWidth: 3.5, median: 3, shoulder: 1, sidewalk: 0, parking: 'none', speedLimit: 33.3, oneWay: false, rank: 5 },
  boulevard: { lanes: 2, laneWidth: 3.3, median: 4, shoulder: 0, sidewalk: 4, parking: 'none', speedLimit: 16.7, oneWay: false, rank: 4 },
  avenue: { lanes: 2, laneWidth: 3.3, median: 1.6, shoulder: 0, sidewalk: 3.5, parking: 'none', speedLimit: 16.7, oneWay: false, rank: 4 },
  street: { lanes: 1, laneWidth: 3.3, median: 0, shoulder: 0, sidewalk: 2.5, parking: 'both', speedLimit: 13.9, oneWay: false, rank: 2 },
  alley: { lanes: 1, laneWidth: 3.8, median: 0, shoulder: 0, sidewalk: 1.4, parking: 'none', speedLimit: 6.9, oneWay: true, rank: 1 },
  bridge: { lanes: 1, laneWidth: 3.5, median: 0, shoulder: 0, sidewalk: 2, parking: 'none', speedLimit: 13.9, oneWay: false, rank: 3 },
  service: { lanes: 1, laneWidth: 4, median: 0, shoulder: 0, sidewalk: 0, parking: 'none', speedLimit: 11.1, oneWay: false, rank: 2 },
});
export const PARKING_WIDTH = 2.2;

const OLD = { laneWidth: 3.1, parking: 'none', sidewalk: 1.8, speedLimit: 8.3, old: true };
const HILL = { laneWidth: 3.3, parking: 'none', sidewalk: 1.5, speedLimit: 13.9 };
const TRUCK = { lanes: 2, laneWidth: 3.75, speedLimit: 13.9 };

export const kordonX = (z) => inlandX(z, KORDON_OFFSET);
export const euroRoadX = (z) => euroInlandX(z, EURO_OFFSET);

/** Seaward unit normal of the Anatolian coast at z. */
export function seaNormal(z) {
  const m = (coastX(z + 1) - coastX(z - 1)) * 0.5;
  const l = Math.sqrt(1 + m * m);
  return [-1 / l, m / l];
}

/** Point on the Haliç centre line at arc length s (clamped) → [x, z, dirX, dirZ, halfWidth]. */
function halicAt(s) {
  const P = HALIC.pts; let acc = 0, total = 0;
  for (let i = 1; i < P.length; i++) total += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  s = Math.max(0, Math.min(total, s));
  for (let i = 1; i < P.length; i++) {
    const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (acc + l >= s - 1e-9 || i === P.length - 1) {
      const t = (s - acc) / l, dx = (P[i][0] - P[i - 1][0]) / l, dz = (P[i][1] - P[i - 1][1]) / l, f = s / total;
      return [P[i - 1][0] + dx * l * t, P[i - 1][1] + dz * l * t, dx, dz, HALIC.hw0 + (HALIC.hw1 - HALIC.hw0) * f * f, total];
    }
    acc += l;
  }
  return null;
}
/** x of the tunnel portals at the western / eastern map edge (expressways, coast roads). */
export const XW_EDGE = -3790, XE_EDGE = 3340;
/** The European shore ring: Ortaköy → Beşiktaş → Karaköy → around the Haliç → Eminönü → Sarayburnu → Marmara coast. */
function europeanRing() {
  const out = [];
  for (let z = -362; z <= 60; z += 38) out.push([euroRoadX(z), z]);
  const total = halicAt(0)[5], off = 34;
  for (let s = 150; s < total; s += 45) { const [x, z, dx, dz, hw] = halicAt(s); out.push([x - dz * (hw + off), z + dx * (hw + off)]); }
  const [hx, hz, hdx, hdz] = halicAt(total), R = HALIC.hw1 + off + 8, an = Math.atan2(hdx, -hdz);
  for (let k = 0; k <= 6; k++) { const a = an - (k / 6) * Math.PI; out.push([hx + Math.cos(a) * R, hz + Math.sin(a) * R]); }
  for (let s = total - 40; s >= 120; s -= 45) { const [x, z, dx, dz, hw] = halicAt(s); out.push([x + dz * (hw + off), z - dx * (hw + off)]); }
  for (let z = 300; z <= 460; z += 32) out.push([euroRoadX(z), z]);
  for (let x = -244; x >= XW_EDGE; x -= 46) out.push([x, marmaraZ(x) - 34]);
  out.push([XW_EDGE, marmaraZ(XW_EDGE) - 34]);
  // drop points that double back (the joins between the parts)
  const pts = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const p = pts[pts.length - 1], q = out[i];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 18) continue;
    if (pts.length >= 2) { const o = pts[pts.length - 2], ax = p[0] - o[0], az = p[1] - o[1], bx = q[0] - p[0], bz = q[1] - p[1]; if ((ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz)) < 0.2) { pts.pop(); i--; continue; } }
    pts.push(q);
  }
  return pts;
}

const NAMES = {
  levent: ['Ebulula', 'Gonca', 'Lale', 'Karanfil', 'Zambak', 'Menekşe', 'Çiçek', 'Yasemin', 'Aytar', 'Akasya', 'Manolya', 'Leylak'],
  besiktas: ['Ihlamur', 'Akaretler', 'Spor', 'Yıldız', 'Serencebey', 'Nüzhetiye', 'Mumcu', 'Şair Nedim', 'Abbasağa', 'Sinanpaşa', 'Ortabahçe', 'Hasfırın', 'Köybaşı', 'Vişnezade', 'Türkali', 'Dikilitaş'],
  galata: ['Galip Dede', 'Serdar-ı Ekrem', 'Kumbaracı', 'Hacı Ali', 'Bankalar', 'Yüksek Kaldırım', 'Necatibey', 'Mumhane', 'Kılıç Ali Paşa', 'Boğazkesen', 'Lüleci Hendek', 'Şahkulu', 'Camekan', 'Tersane'],
  fatih: ['Alemdar', 'Soğukçeşme', 'Kabasakal', 'Akbıyık', 'Mahmutpaşa', 'Çakmakçılar', 'Uzunçarşı', 'Tahtakale', 'Vezneciler', 'Fevziye', 'Şehzadebaşı', 'Kalpakçılar', 'Kuyumcular', 'Nuruosmaniye', 'Mercan', 'Kadırga', 'Nakilbent', 'Piyerloti', 'Fırın', 'Yerebatan'],
  uskudar: ['Selmanağa', 'Kuzguncuk', 'Paşalimanı', 'Doğancılar', 'Toptaşı', 'Gündoğumu', 'Valide-i Atik', 'Tavaşi Çeşme', 'Atlas', 'Mimar Sinan', 'Hüdayi', 'İnadiye', 'Sultantepe'],
  kadikoy: ['Bahariye', 'Moda', 'Kuşdili', 'Mühürdar', 'Serasker', 'Güneşli Bahçe', 'Yasa', 'Kadife', 'Caferağa', 'Pavlonya', 'Neşet Ömer', 'Halitağa'],
  sariyer: ['Emirgan', 'Yeniköy', 'Tarabya', 'Kireçburnu', 'Baltalimanı', 'Hisarüstü', 'Reşitpaşa', 'Maslak', 'Ayazağa', 'Kocataş'],
  north: ['Çengelköy', 'Kandilli', 'Vaniköy', 'Beylerbeyi', 'Yalıboyu', 'Burhaniye', 'Kısıklı', 'Bulgurlu', 'Libadiye', 'Ferah', 'Ünalan', 'Kuleli'],
  sanayi: ['Hasanpaşa', 'Gazhane', 'Fikirtepe', 'Dumlupınar', 'Kurbağalıdere', 'Uzunçayır', 'Eğitim', 'Rasimpaşa'],
  kagithane: ['Gürsel', 'Hamidiye', 'Talatpaşa', 'Seyrantepe', 'Çağlayan', 'Nurtepe', 'Hürriyet', 'Gültepe', 'Sanayi', 'Emniyet', 'Ortabayır', 'Yahya Kemal'],
  eyup: ['Nişancı', 'Defterdar', 'Düğmeciler', 'Rami', 'Topçular', 'Islambey', 'Feshane', 'Bahariye', 'Silahtarağa', 'Zal Mahmut', 'Göl', 'Kalenderhane'],
  esenler: ['Atışalanı', 'Menderes', 'Tuna', 'Oruçreis', 'Fevzi Çakmak', 'Kemer', 'Birlik', 'Davutpaşa', 'Turgutreis', 'Namık Kemal', 'Havaalanı', 'Yavuz Selim'],
  bayrampasa: ['Sağmalcılar', 'Kocatepe', 'Altıntepsi', 'Terazidere', 'Muratpaşa', 'Yıldırım', 'Cevatpaşa', 'Vatan', 'Orta', 'İsmetpaşa'],
  zeytinburnu: ['Kazlıçeşme', 'Telsiz', 'Beştelsiz', 'Merkezefendi', 'Seyitnizam', 'Sümer', 'Yenidoğan', 'Ataköy', 'Cevizlik', 'Zuhuratbaba', 'İstasyon', 'Kartaltepe', 'Osmaniye', 'Şenlikköy'],
  umraniye: ['Atakent', 'Çakmak', 'Esenevler', 'Tantavi', 'Ihlamurkuyu', 'Armağanevler', 'Site', 'Namık Kemal', 'Dumlupınar', 'Huzur', 'İnkılap', 'Yamanevler', 'Saray', 'Tepeüstü'],
  atasehir: ['Barbaros', 'Atatürk', 'Mustafa Kemal', 'Kayışdağı', 'Küçükbakkalköy', 'İçerenköy', 'Yenisahra', 'Örnek', 'İnönü', 'Esatpaşa', 'Feneryolu', 'Zümrütevler', 'Cevizli', 'Altayçeşme', 'Gülsuyu', 'Başıbüyük'],
  kartal: ['Yakacık', 'Soğanlık', 'Uğur Mumcu', 'Cumhuriyet', 'Hürriyet', 'Kordonboyu', 'Orhantepe', 'Topselvi', 'Petrol İş', 'Esentepe', 'Yalı', 'Karlıktepe'],
  dudullu: ['Organize Sanayi', 'Dudullu', 'Tatlısu', 'Necip Fazıl', 'Aşağı Dudullu', 'Yukarı Dudullu', 'Parseller', 'Elmalıkent', 'Mimar Sinan', 'Kazım Karabekir'],
  buyukdere: ['Çayırbaşı', 'Kefeliköy', 'Piyasa', 'Mesarburnu', 'Bahçe', 'Yazlık', 'Kireçburnu', 'Derebaşı', 'Ferahevler', 'Pazar'],
  beykoz: ['Paşabahçe', 'Çubuklu', 'Yalıköy', 'İncirköy', 'Kanlıca', 'Göksu', 'Abraham Paşa', 'Ortaçeşme', 'Soğuksu', 'Tokatköy'],
  pendik: ['Bahçelievler', 'Batı', 'Doğu', 'Esenyalı', 'Kaynarca', 'Velibaba', 'Yenişehir', 'Güzelyalı', 'Fevzi Çakmak', 'Dolayoba', 'Çamçeşme', 'Kavakpınar'],
  tuzla: ['Tersane', 'İçmeler', 'Aydınlı', 'Postane', 'Şifa', 'Mimar Sinan', 'Evliya Çelebi', 'Orhanlı', 'Akfırat', 'Aydıntepe'],
  cekmekoy: ['Taşdelen', 'Ömerli', 'Reşadiye', 'Alemdağ', 'Hamidiye', 'Mehmet Akif', 'Nişantepe', 'Sultançiftliği'],
};

/**
 * District street grid clipped to dry land and kept out of `keep` shapes. Lines along x (zs) and along z (xs);
 * jitter tilts / shifts every line a little; alleys = every third line becomes a one-way "… Geçidi".
 */
function grid(R, rng, g) {
  const { box: [x0, z0, x1, z1], xs = [], zs = [], names, margin = 12, jitter = 0, alleys = false, opts = {}, keep = [] } = g;
  const pool = rng.shuffle(names.slice()); let ni = 0;
  const bad = (x, z) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return true;
    if (offshore(x, z) > -margin) return true;
    if (nearBridge(x, z, 46)) return true;
    for (const k of keep) {
      if (k.r !== undefined) { if (Math.hypot(x - k.x, z - k.z) < k.r) return true; }
      else if (Math.abs(x - k.x) < k.w / 2 && Math.abs(z - k.z) < k.d / 2) return true;
    }
    return false;
  };
  const emit = (ax, az, bx, bz, i) => {
    const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 4), runs = [];
    let start = -1;
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, ok = !bad(x, z);
      if (ok && start < 0) start = t;
      if ((!ok || k === n) && start >= 0) { const end = ok ? t : (k - 1) / n; if ((end - start) * L > 36) runs.push([start, end]); start = -1; }
    }
    const alley = alleys && i % 3 === 1, base = pool[ni++ % pool.length];
    for (const [s, e] of runs) {
      let p = [[ax + (bx - ax) * s, az + (bz - az) * s], [ax + (bx - ax) * e, az + (bz - az) * e]];
      if (alley && i % 2) p = p.reverse();
      R(base + (alley ? ' Geçidi' : ' Sokağı'), alley ? 'alley' : 'street', p, { local: true, trim0: true, trim1: true, optional: true, ...opts });
    }
  };
  xs.forEach((x, i) => { const j0 = jitter ? rng.range(-jitter, jitter) : 0, j1 = jitter ? rng.range(-jitter, jitter) : 0; emit(x + j0, z0 - 30, x + j1, z1 + 30, i); });
  zs.forEach((z, i) => { const j0 = jitter ? rng.range(-jitter, jitter) : 0, j1 = jitter ? rng.range(-jitter, jitter) : 0; emit(x0 - 30, z + j0, x1 + 30, z + j1, i + 1); });
}

const site = (s, pad = 6) => ({ x: s.x, z: s.z, w: (s.w || (s.court ? s.court[0] : 20)) + pad * 2, d: (s.d || (s.court ? s.court[1] : 20)) + pad * 2 });
const mosqueKeep = (id, pad = 8) => { const m = MOSQUES.find((q) => q.id === id); const rot = Math.abs(Math.sin(m.yaw)) > 0.5; return { x: m.x, z: m.z, w: (rot ? m.court[1] : m.court[0]) + pad * 2, d: (rot ? m.court[0] : m.court[1]) + pad * 2 }; };

/** The authored plan. rng adds the small irregularities of the old towns. */
function authorRoads(rng) {
  const roads = [];
  const R = (name, kind, pts, opts = {}) => { roads.push({ name, kind, pts, ...opts }); };
  const B = BRIDGE, EU = euroRoadX, AN = kordonX;

  // ---- the ring: Çevre Yolu (Boğaz Köprüsü, z = −440) and Kuzey Otoyolu (Fatih Sultan Mehmet Köprüsü, z = −1180),
  // joined by two at-grade expressway links (x = XW / XE) into one loop; every arm ends in a tunnel at the map edge.
  const XW = -1250, XE = 1200, xw = XW_EDGE, xe = XE_EDGE;
  const B2 = BRIDGES[1];
  const ring = (Bk) => { const p = [[xw, Bk.z, 0], [XW, Bk.z, 0]]; for (const [x, y] of Bk.stations) p.push([x, Bk.z, y]); p.push([XE, Bk.z, 0], [xe, Bk.z, 0]); return p; };
  R('Çevre Yolu', 'expressway', ring(B), { end0: 'tunnel', end1: 'tunnel', sections: [{ when: (x) => Math.abs(x - B.xm) < B.Dm + 0.5, name: 'Boğaz Köprüsü' }] });
  R('Kuzey Otoyolu', 'expressway', ring(B2), { end0: 'tunnel', end1: 'tunnel', sections: [{ when: (x) => Math.abs(x - B2.xm) < B2.Dm + 0.5, name: B2.name }] });
  R('Hasdal Bağlantı Yolu', 'expressway', [[XW, B2.z], [XW, B.z]]);
  R('Kavacık Bağlantı Yolu', 'expressway', [[XE, B.z], [XE, B2.z]]);

  // =========================================================================================== AVRUPA YAKASI
  R('Büyükdere Caddesi', 'avenue', [[-880, -2800], [-880, 660]], {
    trim1: true, sections: [{ when: (x, z) => z > -440 && z <= 130, name: 'Halaskargazi Caddesi' }, { when: (x, z) => z > 130, name: 'Vatan Caddesi' }],
  });
  R('Bebek Caddesi', 'avenue', [...[-788, -740, -690, -640, -590].map((z) => [EU(z), z]), [EU(-532), -532]]);
  R('Rumeli Hisarı Caddesi', 'street', [-1125, -1075, -1025, -975, -925, -880, -834, -788].map((z) => [EU(z), z]), { ...HILL });
  R('Nispetiye Caddesi', 'avenue', [[XW - 12, -630], [EU(-630), -630]], { trim0: true });
  // Sarıyer hills between the bridges: two winding roads through the Emirgan woods
  R('Hisarüstü Yolu', 'street', [[EU(-1125), -1125], [-330, -1130], [-410, -1116], [-490, -1082], [-560, -1030], [-640, -1004], [-720, -1016], [-800, -1046], [-880, -1062]], { ...HILL });
  R('Emirgan Korusu Yolu', 'street', [[EU(-880), -880], [-340, -892], [-420, -872], [-500, -900], [-580, -934], [-660, -906], [-740, -872], [-810, -862], [-880, -858]], { ...HILL });
  // Sarıyer north of the Fatih Sultan Mehmet Köprüsü
  R('Sarıyer Caddesi', 'avenue', [[-880, -1300], [-620, -1296], [EU(-1300), -1300]]);
  // … and on along the northern Boğaz (Tarabya, Büyükdere, Rumeli Kavağı), round the Rumeli Feneri cape and west along
  // the Black Sea (Kilyos) to a tunnel at the western edge (4th enlargement)
  R('Sarıyer Sahil Yolu', 'street', [[EU(-1242), -1242], [EU(-1300), -1300], [EU(-1350), -1350], [EU(-1390), -1390], ...northShore('eu')], {
    ...HILL, end0: 'culdesac', end1: 'tunnel',
    sections: [{ when: (x) => x < -1000, name: 'Kilyos Sahil Yolu' }, { when: (x, z) => z < -2950, name: 'Rumeli Kavağı Yolu' },
      { when: (x, z) => z < -2300, name: 'Büyükdere Sahil Yolu' }, { when: (x, z) => z < -1700, name: 'Tarabya Caddesi' }],
  });
  // the western outskirts: Topkapı Caddesi runs from the Çevre Yolu down to the Marmara (Kennedy Caddesi)
  R('Topkapı Caddesi', 'avenue', [[XW, B.z], [XW, 700]], { trim1: true });
  grid(R, rng.fork(11), { box: [-1112, -782, -270, -505], xs: [-1040, -960, -800, -720, -640, -560, -480, -400, -330], zs: [-730, -530], names: NAMES.levent, margin: 30 });
  R('Sahil Yolu', 'boulevard', europeanRing(), {
    end1: 'tunnel',
    sections: [
      { when: (x, z) => z < -150 && x > -400, name: 'Çırağan Caddesi' }, { when: (x, z) => z < 70 && x > -260, name: 'Dolmabahçe Caddesi' },
      { when: (x, z) => z < 150 && x > -800, name: 'Tersane Caddesi' }, { when: (x, z) => x <= -760 && z < 260, name: 'Haliç Yolu' },
      { when: (x, z) => z < 300 && x > -760, name: 'Abdülezel Paşa Caddesi' }, { when: (x) => x < -2120, name: 'Florya Sahil Yolu' }, { when: () => true, name: 'Kennedy Caddesi' },
    ],
  });
  R('Ortaköy Caddesi', 'street', [[EU(-362), -362], [-340, -362], [-340, -395], [XW - 12, -395]], { trim1: true });
  R('Barbaros Bulvarı', 'avenue', [[XW - 12, -210], [EU(-210) + 20, -210]], { trim0: true, trim1: true });
  const ortak = { ...ORTAKOY_PLAZA, w: ORTAKOY_PLAZA.w + 10, d: ORTAKOY_PLAZA.d + 10 };
  grid(R, rng.fork(12), { box: [-1112, -400, -150, -60], xs: [-1040, -960, -800, -720, -640, -560, -480, -400, -320], zs: [-300, -120], names: NAMES.besiktas, keep: [ortak, site(CLOCK_SQUARE)] });
  grid(R, rng.fork(13), { box: [-836, -125, -150, 140], xs: [-720, -640, -560, -480, -350, -300], zs: [-55, -2], names: NAMES.galata, jitter: 0, alleys: true, opts: OLD, keep: [{ x: GALATA.x, z: GALATA.z, r: 26 }], margin: 16 });
  R('Galata Köprüsü', 'bridge', [[GALATA_BRIDGE_X, 60], [GALATA_BRIDGE_X, 320]], { lanes: 2, trim0: true, trim1: true });
  // the historic peninsula
  R('Divanyolu Caddesi', 'avenue', [[XW - 12, 395], [EU(395) + 20, 395]], { trim0: true, trim1: true });
  R('Atatürk Bulvarı', 'avenue', [[-640, 150], [-640, 640]], { trim0: true, trim1: true });
  grid(R, rng.fork(14), {
    box: [-1112, 150, -150, 640], xs: [-1040, -960, -820, -720, -580, -500, -420, -300], zs: [235, 290, 345, 450, 505], names: NAMES.fatih, jitter: 5, alleys: true, opts: OLD, margin: 16,
    keep: [mosqueKeep('sultanahmet'), mosqueKeep('suleymaniye'), mosqueKeep('yenicami'), mosqueKeep('fatih'), site(BAZAAR), { x: GALATA_BRIDGE_X, z: 300, w: 50, d: 50 }, { x: LIGHTHOUSE_SITE.x, z: LIGHTHOUSE_SITE.z, r: 20 }],
  });

  // =========================================================================================== ANADOLU YAKASI
  R('Çamlıca Caddesi', 'avenue', [[820, -2250], [820, 745]], { trim1: true });
  R('Beylerbeyi Caddesi', 'street', [...[-1125, -1075, -1025, -975, -925, -875, -830, -788, -740, -690, -640, -590, -540].map((z) => [inlandX(z, 74), z]), [inlandX(-500, 74), -500], [XE + 12, -500]], {
    ...HILL, trim1: true, sections: [{ when: (x, z) => z < -800, name: 'Anadolu Hisarı Caddesi' }],
  });
  // Kandilli hills between the bridges, Beykoz north of the Fatih Sultan Mehmet Köprüsü
  R('Kandilli Yolu', 'street', [[inlandX(-1125, 74), -1125], [340, -1132], [420, -1112], [500, -1080], [580, -1062], [660, -1078], [740, -1100], [820, -1112], [920, -1100], [1020, -1078], [1110, -1090], [XE, -1104]], { ...HILL });
  R('Beykoz Caddesi', 'avenue', [[XE, -1300], [820, -1300], [600, -1296], [inlandX(-1300, 74), -1300]]);
  R('Beykoz Sahil Yolu', 'street', [[inlandX(-1242, 74), -1242], [inlandX(-1300, 74), -1300], [inlandX(-1350, 74), -1350], [inlandX(-1390, 74), -1390], ...northShore('an')], {
    ...HILL, end0: 'culdesac', end1: 'tunnel',
    sections: [{ when: (x) => x >= 2600, name: 'Şile Yolu' }, { when: (x) => x > 1000, name: 'Riva Sahil Yolu' }, { when: (x, z) => z < -2450, name: 'Anadolu Kavağı Yolu' }],
  });
  // the eastern outskirts: Libadiye Caddesi from the Çevre Yolu down to the Marmara, the Çamlıca hill loop
  R('Libadiye Caddesi', 'avenue', [[XE, B.z], [XE, 960]], { trim1: true });
  R('Çamlıca Tepesi Yolu', 'street', [[XE, -60], [1262, -84], [1318, -140], [1350, -214], [1340, -290], [1296, -340], [XE, -350]], { ...HILL });
  grid(R, rng.fork(21), { box: [240, -782, 1090, -505], xs: [420, 560, 700, 960, 1040], zs: [-720, -620], names: NAMES.north, opts: HILL, margin: 60 });
  R('Seyir Yolu', 'service', [[960, -620], [985, -690], [1004, -742]], { end1: 'culdesac', speedLimit: 8.3 });
  R('Üsküdar Sahil Yolu', 'boulevard', [[AN(-392), -392], ...[-350, -300, -250, -200, -150, -100, -50, 0, 50, 100, 140].map((z) => [AN(z), z]), [AN(166) + 14, 172], [640, 172]], {
    sections: [{ when: (x, z) => z > 150, name: 'Harem Caddesi' }],
  });
  R('Kuleli Caddesi', 'street', [[AN(-392), -392], [XE + 12, -392]], { trim1: true });
  R('Hakimiyeti Milliye Caddesi', 'avenue', [[AN(-190), -190], [XE + 12, -190]], { trim1: true });
  R('Tıbbiye Caddesi', 'avenue', [[640, -392], [640, 745]], { trim1: true });
  const usq = { x: 330, z: -212, w: 64, d: 26 };
  grid(R, rng.fork(22), { box: [240, -400, 636, 166], xs: [340, 400, 460, 520, 580], zs: [-330, -265, -110, -40, 30, 100], names: NAMES.uskudar, jitter: 4, alleys: true, opts: OLD, keep: [mosqueKeep('mihrimah', 6), usq] });
  grid(R, rng.fork(23), { box: [644, -400, 1092, 166], xs: [720, 900, 1000], zs: [-300, -100, 0, 100], names: NAMES.north });
  R('Kız Kulesi Yolu', 'bridge', [[AN(CAUSEWAY_Z) + 10, CAUSEWAY_Z], [KIZ_KULESI.x + 9, CAUSEWAY_Z]], { trim0: true, end1: 'culdesac', speedLimit: 8.3 });
  const up = PIERS.uskudar;
  R('İskele Yolu', 'service', [[up.base[0] - up.n[0] * 10, up.base[1] - up.n[1] * 10], [up.base[0] + up.n[0] * 150, up.base[1] + up.n[1] * 150]], { sidewalk: 2.5, trim0: true, end1: 'pier', speedLimit: 8.3 });
  // Haydarpaşa port
  R('Liman Yolu', 'service', [[640, 300], [360, 300]], TRUCK);
  R('Rıhtım Yolu', 'service', [[360, 172], [360, 432]], { ...TRUCK, trim0: true, end1: 'barrier' });
  R('Konteyner Yolu', 'service', [[360, 384], [640, 384]]);
  grid(R, rng.fork(24), { box: [644, 176, 1092, 600], xs: [720, 900, 1000], zs: [255, 350, 450, 530], names: NAMES.sanayi, keep: [{ x: 930, z: 660, w: 160, d: 130 }] });
  // Kadıköy / Moda
  R('Rıhtım Caddesi', 'boulevard', [[AN(484) + 2, 446], ...[484, 520, 560, 600, 640, 680].map((z) => [AN(z), z]), [AN(708) + 20, 724], [xe, 724]], {
    end1: 'tunnel', sections: [{ when: (x, z) => z > 600 && x < AN(650) + 30, name: 'Moda Caddesi' }, { when: (x, z) => z > 700, name: 'Bağdat Caddesi' }],
  });
  R('Söğütlüçeşme Caddesi', 'avenue', [[AN(560), 560], [XE + 12, 560]], { trim1: true });
  R('Kadıköy Caddesi', 'avenue', [[AN(484) + 2, 446], [640, 446]]);
  grid(R, rng.fork(25), { box: [AN(500) + 10, 450, 818, 712], xs: [500, 560, 720], zs: [505, 615, 670], names: NAMES.kadikoy, jitter: 0, opts: { parking: 'none' }, keep: [{ x: ROUNDABOUT.x, z: ROUNDABOUT.z, r: 40 }] });
  R('Marina Yolu', 'street', [[560, 724], [560, 768], [470, 768]], { trim0: true, end1: 'culdesac', parking: 'right' });
  // Fenerbahçe point and the Caddebostan coast road (Kadıköy → Bostancı along the Marmara)
  R('Fenerbahçe Caddesi', 'street', [[640, 724], [640, 800], [628, 860], [612, 912]], { parking: 'right' });
  R('Fener Yolu', 'street', [[666, 900], [650, 942], [612, 968]], { ...HILL, trim0: true, end1: 'culdesac' });
  R('Caddebostan Sahil Yolu', 'boulevard', [[568, 903], [612, 912], [700, 929], [800, 909], [900, 913], [1000, 921], [1100, 926], [1200, 922], [1300, 916],
    ...[1600, 1900, 2200, 2500, 2800].map((x) => [x, r2(anMarmaraZ(x) - 48)]), ...pendikShore()], {
    end0: 'culdesac', end1: 'barrier',
    sections: [{ when: (x, z) => z > 2050, name: 'Tuzla Sahil Yolu' }, { when: (x, z) => z > 960, name: 'Pendik Sahil Yolu' },
      { when: (x) => x > 2450, name: 'Kartal Sahil Yolu' }, { when: (x) => x > 1400, name: 'Maltepe Sahil Yolu' }],
  });
  R('Caddebostan Caddesi', 'street', [[900, 724], [900, 960]], { trim1: true });
  R('Suadiye Caddesi', 'street', [[1060, 724], [1060, 960]], { trim1: true, parking: 'right' });
  authorOutskirts(R, rng, { XW, XE, xw, xe });
  authorSquare(R, rng);
  // (last, so the ids / random streams of everything authored before stay as they were)
  // Parkur Yolu: unpaved forest track from Bahçeköy Yolu to the OFF-ROAD PARKURU trailhead (layoutForest.js); traffic keeps out
  R('Parkur Yolu', 'service', [[-2190, -1900], [-2400, -1932], [-2588, -1960]], { end1: 'culdesac', speedLimit: 8.3, unpaved: true });
  return roads;
}

/** Shore road vertices north of the old map: along the strait bank (European: 34 m inland, Anatolian: 74 m), a chord
 *  round the cape and along the Black Sea coast (70 m inland) to the map edge. */
function northShore(side) {
  const eu = side === 'eu', cape = eu ? CAPES.euro : CAPES.anat, out = [];
  for (let z = -1440; z > cape[1] + 90; z -= 50) out.push([r2(eu ? euroRoadX(z) : inlandX(z, 74)), z]);
  const x0 = eu ? cape[0] - 90 : cape[0] + 90, xEnd = eu ? XW_EDGE : XE_EDGE, step = eu ? -70 : 70;
  for (let x = x0; eu ? x > xEnd + 35 : x < xEnd - 35; x += step) out.push([r2(x), r2(blackInlandZ(x, 70))]);
  out.push([xEnd, r2(blackInlandZ(xEnd, 70))]);
  return out;
}
/** Kartal → Pendik → Tuzla shore road vertices (50 m inland of the coast that turns south at the Kartal corner). */
function pendikShore() {
  const c = CAPES.pendik, out = [[r2(pendInlandX(c[1] - 48, 50)), r2(c[1] - 48)]];
  for (let z = 980; z <= 2940; z += 80) out.push([r2(pendInlandX(z, 50)), z]);
  return out;
}

/**
 * The fourth enlargement (square map, x −3800…3350, z −3960…3190): the northern Boğaz with Tarabya, Büyükdere,
 * Rumeli Kavağı, Kilyos and the Belgrad forest (Avrupa) and Beykoz, Anadolu Kavağı, Polonezköy and Riva (Anadolu) up to
 * the Black Sea; in the south Büyükada (reached by the low Büyükada Köprüsü from Maltepe) and Pendik / Tuzla on the coast
 * that turns south at Kartal. The shore roads (Sarıyer / Beykoz Sahil Yolu, Kartal Sahil Yolu) are extended in authorRoads.
 */
function authorSquare(R, rng) {
  const EU = euroRoadX, AN = (z) => inlandX(z, 74);
  // ---------------------------------------------------------------- Avrupa: Tarabya / Büyükdere / Belgrad / Kilyos
  R('Yeniköy Yokuşu', 'street', [[-880, -1650], [r2(EU(-1650) + 15), -1650]], { ...HILL, trim1: true });
  R('Tarabya Yokuşu', 'street', [[-880, -1950], [r2(EU(-1950) + 15), -1950]], { ...HILL, trim1: true });
  R('Bahçeköy Caddesi', 'street', [[r2(EU(-2250) + 15), -2250], [-880, -2250], [-1100, -2240], [-1400, -2280], [-1700, -2260], [-2000, -2210], [-2150, -2150]], { ...HILL, trim0: true });
  R('Bahçeköy Yolu', 'street', [[-2150, -2150], [-2190, -1900], [-2120, -1650], [-2170, -1450], [-2150, -1315]], { ...HILL });
  R('Kilyos Yolu', 'street', [[-2150, -2150], [-2350, -2450], [-2550, -2750], [-2750, -3050], [-2850, -3300], [-2860, r2(blackInlandZ(-2860, 22))]], { ...HILL, trim1: true });
  R('Rumeli Kavağı Caddesi', 'street', [[-880, -2800], [r2(EU(-2800) + 15), -2800]], { ...HILL, trim1: true });
  R('Zekeriyaköy Yolu', 'street', [[-880, -2800], [-1200, -2830], [-1600, -2790], [-2000, -2820], [-2400, -2800], [-2700, -2900]], { ...HILL, trim1: true });
  grid(R, rng.fork(51), { box: [-1000, -2760, -700, -2330], xs: [-800, -720], zs: [-2420, -2520, -2620, -2720], names: NAMES.buyukdere, margin: 50, opts: { ...OLD, old: false } });
  // ---------------------------------------------------------------- Anadolu: Beykoz / Anadolu Kavağı / Polonezköy / Riva
  R('Beykoz Yokuşu', 'street', [[r2(AN(-1650) - 15), -1650], [820, -1650]], { ...HILL, trim0: true });
  R('Polonezköy Yolu', 'street', [[r2(AN(-2250) - 15), -2250], [820, -2250], [1100, -2270], [1400, -2230], [1700, -2250], [2000, -2290], [2250, -2250]], { ...HILL, trim0: true });
  R('Riva Yolu', 'street', [[2250, -1296], [2230, -1600], [2270, -1950], [2250, -2250], [2290, -2600], [2320, -2950], [2310, r2(blackInlandZ(2310, 22))]], { ...HILL, trim1: true });
  grid(R, rng.fork(52), { box: [560, -2180, 800, -1450], xs: [640, 730], zs: [-1550, -1760, -1900, -2050], names: NAMES.beykoz, margin: 40 });
  // ---------------------------------------------------------------- Pendik / Tuzla
  R('Pendik Caddesi', 'avenue', [[3150, 850], [3150, 3180]], { trim0: true, end1: 'tunnel', sections: [{ when: (x, z) => z > 2050, name: 'Tuzla Caddesi' }] });
  grid(R, rng.fork(53), { box: [2880, 1000, 3330, 2040], xs: [3060, 3250], zs: [1150, 1350, 1550, 1750, 1950], names: NAMES.pendik, margin: 30 });
  grid(R, rng.fork(54), { box: [2850, 2120, 3330, 3150], xs: [2960, 3250], zs: [2300, 2550, 2800, 3050], names: NAMES.tuzla, margin: 30, opts: { parking: 'none' } });
  // ---------------------------------------------------------------- Büyükada: the low bridge from Maltepe + the island ring
  const I = BUYUKADA, ring = [];
  for (let k = 0; k <= 16; k++) { const a = -Math.PI / 2 + (k % 16) * (Math.PI * 2) / 16; ring.push([r2(I.x + Math.cos(a) * 255), r2(I.z + Math.sin(a) * 175)]); }
  R('Büyükada Köprüsü', 'bridge', [[I.x, 870], ring[0]], { lanes: 2, trim0: true });
  R('Büyükada Çevre Yolu', 'street', ring, { ...HILL, speedLimit: 11.1 });
}

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * The third enlargement (2.5 × the area): the western outskirts (Kağıthane, Bayrampaşa, Eyüp, Esenler, Zeytinburnu,
 * Bakırköy, Yeşilköy with Lodos Havalimanı, Kemerburgaz woods) and the eastern ones (Ümraniye, Dudullu, Ataşehir,
 * Maltepe, Kartal, Çekmeköy, Poyraz Askeri Bölgesi). Expressways: the D-100 (west z = 80, east z = 300), the Basın
 * Ekspres Yolu (x = −2450) and the Kuzey Marmara Yolu (x = 2450); the Çevre Yolu / Kuzey Otoyolu run on to the new edges.
 * Every new district also reaches the core by an avenue with sidewalks (one pedestrian graph per side).
 */
function authorOutskirts(R, rng, { XW, XE, xw, xe }) {
  const ZB = BRIDGE.z, ZN = BRIDGES[1].z;
  const TRUCK2 = { lanes: 2, laneWidth: 3.75, speedLimit: 13.9 };
  const IND = { parking: 'none' };
  // ---------------------------------------------------------------- west
  R('D-100 Karayolu', 'expressway', [[xw, 80], [XW, 80]], { end0: 'tunnel' });
  R('Basın Ekspres Yolu', 'expressway', [[-2450, ZN], [-2450, 80]]);
  R('Kağıthane Caddesi', 'avenue', [[-1850, ZN], [-1850, 720]], {
    trim1: true, sections: [{ when: (x, z) => z > 80, name: 'İncirli Caddesi' }, { when: (x, z) => z > ZB, name: 'Eyüp Sultan Caddesi' }],
  });
  R('Esenler Caddesi', 'avenue', [[-3150, ZN], [-3150, 80]]);
  R('Bayrampaşa Caddesi', 'avenue', [[-3600, ZN], [-3600, 80]]);
  R('Cendere Caddesi', 'avenue', [[-3600, -900], [XW, -900]]);
  R('Hamidiye Caddesi', 'avenue', [[-3600, -630], [XW, -630]]);
  R('Alibeyköy Caddesi', 'avenue', [[-3600, -210], [XW, -210]]);
  R('Yeşilköy Caddesi', 'avenue', [[-2090, 80], [-2090, 720]], { trim1: true });
  R('Millet Caddesi', 'avenue', [[-2090, 395], [XW, 395]]);
  R('Kemerburgaz Yolu', 'street', [[-1850, ZN], [-1900, -1250], [-2010, -1300], [-2150, -1315], [-2300, -1300], [-2400, -1250], [-2450, ZN]], { ...HILL });
  R('Göktürk Yolu', 'street', [[-2450, ZN], [-2500, -1250], [-2640, -1296], [-2820, -1306], [-3000, -1292], [-3100, -1250], [-3150, ZN]], { ...HILL });
  // Lodos Havalimanı: terminal road, car park access, cargo gate (barrier) — the airside has no public roads
  const A = AIRPORT;
  R('Havalimanı Yolu', 'avenue', [[-2700, 80], [-2700, 150]]);
  R('Terminal Caddesi', 'avenue', [[A.gate.x, 150], [-2090, 150]]);
  R('Kargo Yolu', 'service', [[A.gate.x, 80], [A.gate.x, A.gate.z - 11]], { ...TRUCK2, end1: 'barrier' });
  const maslak = { x: -1340, z: -800, w: 174, d: 544 };
  grid(R, rng.fork(31), { box: [-2440, -1140, -1262, -485], xs: [-2300, -2150, -2000, -1700, -1550, -1400], zs: [-1040, -770, -540], names: NAMES.kagithane, margin: 30, keep: [maslak] });
  grid(R, rng.fork(32), { box: [-3780, -1140, -2460, -485], xs: [-3450, -3300, -3000, -2800, -2600], zs: [-1040, -770, -540], names: NAMES.bayrampasa, opts: IND });
  grid(R, rng.fork(33), { box: [-2440, -398, -1262, 38], xs: [-2300, -2150, -2000, -1720, -1520, -1400], zs: [-320, -110, -20], names: NAMES.eyup, jitter: 4, opts: { ...OLD, old: false }, keep: [mosqueKeep('eyupsultan')] });
  grid(R, rng.fork(34), { box: [-3780, -398, -2460, 38], xs: [-3450, -3300, -3000, -2850, -2700, -2550], zs: [-320, -110, -20], names: NAMES.esenler });
  grid(R, rng.fork(35), { box: [-2080, 125, -1262, 720], xs: [-1990, -1700, -1550, -1400], zs: [215, 300, 490, 580], names: NAMES.zeytinburnu, margin: 30, keep: [{ x: -1340, z: 560, w: 140, d: 80 }] });
  // ---------------------------------------------------------------- east
  R('D-100 Karayolu', 'expressway', [[XE, 300], [xe, 300]], { end1: 'tunnel' });
  R('Kuzey Marmara Yolu', 'expressway', [[2450, ZN], [2450, 300]]);
  R('Alemdağ Caddesi', 'avenue', [[1850, ZN], [1850, 1000]], {
    trim1: true, sections: [{ when: (x, z) => z > 724, name: 'Maltepe Caddesi' }, { when: (x, z) => z > 300, name: 'Ataşehir Caddesi' }, { when: (x, z) => z > ZB, name: 'Şerifali Caddesi' }],
  });
  R('Kartal Caddesi', 'avenue', [[2900, ZB], [2900, 1000]], { trim1: true, sections: [{ when: (x, z) => z < 300, name: 'Dudullu Caddesi' }] });
  R('Ümraniye Caddesi', 'avenue', [[XE, -190], [2900, -190]]);
  R('Ataşehir Bulvarı', 'avenue', [[XE, 560], [2900, 560]]);
  R('Çekmeköy Yolu', 'street', [[XE, -1104], [1300, -1080], [1450, -1040], [1600, -1010], [1750, -990], [1850, -980], [2000, -1000], [2150, -960], [2300, -920], [2450, MILITARY.road.z]], { ...HILL });
  R('Ömerli Yolu', 'street', [[1850, ZN], [1900, -1250], [2050, -1300], [2250, -1296], [2400, -1250], [2450, ZN]], { ...HILL });
  R('Askeri Bölge Yolu', 'service', [[MILITARY.road.x0, MILITARY.road.z], [MILITARY.road.x1, MILITARY.road.z]], { end1: 'barrier', speedLimit: 11.1 });
  grid(R, rng.fork(41), { box: [1190, -398, 2440, 258], xs: [1380, 1550, 1700, 2000, 2150, 2300], zs: [-330, -60, 60, 180], names: NAMES.umraniye, margin: 30, keep: [{ x: 1306, z: -217, w: 132, d: 330 }] });
  grid(R, rng.fork(42), { box: [2460, -398, 3330, 258], xs: [2600, 2750, 3050, 3200], zs: [-300, -60, 100], names: NAMES.dudullu, opts: IND });
  grid(R, rng.fork(43), { box: [1190, 345, 2440, 960], xs: [1380, 1550, 1700, 2000, 2150, 2300], zs: [440, 640, 815], names: NAMES.atasehir, margin: 30 });
  grid(R, rng.fork(44), { box: [2460, 345, 3330, 960], xs: [2600, 2750, 3050, 3200], zs: [440, 640, 815], names: NAMES.kartal, margin: 30 });
  grid(R, rng.fork(45), { box: [1400, -1140, 2440, -485], xs: [1600, 2150], zs: [-700], names: NAMES.cekmekoy, opts: HILL, margin: 30 });
}

function resolveProps(road, mx, mz) {
  let name = road.name, kind = road.kind, over = road;
  if (road.sections) for (const s of road.sections) if (s.when(mx, mz)) { name = s.name || name; kind = s.kind || kind; over = { ...road, ...s, lanes: s.lanes, laneWidth: s.laneWidth, median: s.median, sidewalk: s.sidewalk, parking: s.parking, speedLimit: s.speedLimit }; break; }
  const d = ROAD_KINDS[kind];
  const pick = (k) => (over[k] !== undefined ? over[k] : d[k]);
  const lanes = pick('lanes'), laneWidth = pick('laneWidth'), median = pick('median'), oneWay = pick('oneWay'), parking = pick('parking');
  const strips = parking === 'both' ? 2 : parking === 'none' ? 0 : 1;
  const width = (oneWay ? lanes : lanes * 2) * laneWidth + median + strips * PARKING_WIDTH + 2 * d.shoulder;
  return { name, kind, lanes, laneWidth, median, oneWay, parking, sidewalk: pick('sidewalk'), speedLimit: pick('speedLimit'), width: round2(width), rank: d.rank, unpaved: !!road.unpaved };
}

/**
 * Builds the graph. Returns { nodes, edges, warnings } with working structures:
 *   node { x, z, edges: number[] (indices into edges), end: string|null }
 *   edge { a, b, road (authored road object), props (resolved class values), alive }
 */
export function buildRoadGraph(rng) {
  const roads = authorRoads(rng);
  const warnings = [];
  const nodes = [];
  const hash = new Map(), HC = 8, hk = (cx, cz) => cx * 65536 + cz;
  const findNode = (x, z, r) => {
    let best = -1, bd = r * r;
    const cx0 = Math.floor((x - r) / HC), cx1 = Math.floor((x + r) / HC), cz0 = Math.floor((z - r) / HC), cz1 = Math.floor((z + r) / HC);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const list = hash.get(hk(cx, cz)); if (!list) continue;
      for (const i of list) { const dx = nodes[i].x - x, dz = nodes[i].z - z, d = dx * dx + dz * dz; if (d < bd || (d === bd && i < best)) { bd = d; best = i; } }
    }
    return best;
  };
  const nodeAt = (x, z, r, y = 0) => {
    let i = findNode(x, z, r);
    if (i < 0) {
      i = nodes.length; nodes.push({ x, z, y: y || 0, edges: [], end: null, uses: 0 });
      const k = hk(Math.floor(x / HC), Math.floor(z / HC)); let list = hash.get(k); if (!list) hash.set(k, (list = [])); list.push(i);
    } else if (y) nodes[i].y = y;
    return i;
  };

  // 1. vertices become nodes; 2. pairwise intersections become cuts
  const cuts = roads.map((road) => road.pts.map((p, i) => ({ p: i, node: nodeAt(p[0], p[1], 2.5, p[2] || 0) })));
  const segs = [];
  roads.forEach((road, r) => { for (let i = 0; i < road.pts.length - 1; i++) segs.push({ r, i, ax: road.pts[i][0], az: road.pts[i][1], bx: road.pts[i + 1][0], bz: road.pts[i + 1][1] }); });
  // candidate pairs through a coarse grid (each pair is tested once, in index order)
  const GC = 120, cellsOf = (g) => { const out = []; for (let cx = Math.floor((Math.min(g.ax, g.bx) - 2) / GC); cx <= Math.floor((Math.max(g.ax, g.bx) + 2) / GC); cx++) for (let cz = Math.floor((Math.min(g.az, g.bz) - 2) / GC); cz <= Math.floor((Math.max(g.az, g.bz) + 2) / GC); cz++) out.push(cx * 4096 + cz); return out; };
  const sgrid = new Map();
  segs.forEach((g, i) => { g.cells = cellsOf(g); for (const c of g.cells) { let l = sgrid.get(c); if (!l) sgrid.set(c, (l = [])); l.push(i); } });
  const seenPair = new Set();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], cand = [];
    for (const c of s.cells) for (const j of sgrid.get(c)) if (j > i && !seenPair.has(i * 100000 + j)) { seenPair.add(i * 100000 + j); cand.push(j); }
    cand.sort((p, q) => p - q);
    for (const j of cand) {
      const q = segs[j];
      if (s.r === q.r) continue;
      if (Math.max(s.ax, s.bx) < Math.min(q.ax, q.bx) - 2 || Math.max(q.ax, q.bx) < Math.min(s.ax, s.bx) - 2) continue;
      if (Math.max(s.az, s.bz) < Math.min(q.az, q.bz) - 2 || Math.max(q.az, q.bz) < Math.min(s.az, s.bz) - 2) continue;
      const hit = segIntersect(s.ax, s.az, s.bx, s.bz, q.ax, q.az, q.bx, q.bz, 1.5);
      if (!hit) continue;
      // keep the through road straight: take the point from the segment that is cut in its interior
      const interiorS = hit.t > 1e-6 && hit.t < 1 - 1e-6;
      const x = interiorS ? s.ax + (s.bx - s.ax) * hit.t : q.ax + (q.bx - q.ax) * hit.u;
      const z = interiorS ? s.az + (s.bz - s.az) * hit.t : q.az + (q.bz - q.az) * hit.u;
      const n = nodeAt(x, z, 2.5);
      cuts[s.r].push({ p: s.i + hit.t, node: n, cross: true });
      cuts[q.r].push({ p: q.i + hit.u, node: n, cross: true });
    }
  }

  // 3. order cuts along each road, trim overshoot, emit edges
  const edges = [];
  roads.forEach((road, r) => {
    const list = cuts[r].sort((a, b) => a.p - b.p);
    const seq = [];
    for (const c of list) if (!seq.length || seq[seq.length - 1].node !== c.node) seq.push(c);
    // a vertex that coincides with a crossing counts as a crossing
    const crossNodes = new Set(list.filter((c) => c.cross).map((c) => c.node));
    let i0 = 0, i1 = seq.length - 1;
    if (road.trim0) { while (i0 < i1 && !crossNodes.has(seq[i0].node)) i0++; }
    if (road.trim1) { while (i1 > i0 && !crossNodes.has(seq[i1].node)) i1--; }
    if ((road.trim0 || road.trim1) && i1 - i0 < 1) { if (!road.optional) warnings.push(`road "${road.name}" trimmed away`); return; }
    const ids = [];
    for (let i = i0; i <= i1; i++) ids.push(seq[i].node);
    for (let i = 0; i < ids.length - 1; i++) {
      const a = nodes[ids[i]], b = nodes[ids[i + 1]];
      const props = resolveProps(road, (a.x + b.x) * 0.5, (a.z + b.z) * 0.5);
      const e = { a: ids[i], b: ids[i + 1], road, props, alive: true };
      a.edges.push(edges.length); b.edges.push(edges.length); edges.push(e);
    }
    if (road.end0) nodes[ids[0]].end = road.end0;
    if (road.end1) nodes[ids[ids.length - 1]].end = road.end1;
  });

  // ---- cleanup helpers
  const deg = (n) => nodes[n].edges.length;
  const other = (e, n) => (edges[e].a === n ? edges[e].b : edges[e].a);
  const len = (e) => Math.hypot(nodes[edges[e].a].x - nodes[edges[e].b].x, nodes[edges[e].a].z - nodes[edges[e].b].z);
  const removeEdge = (e) => {
    const ed = edges[e]; if (!ed.alive) return;
    ed.alive = false;
    nodes[ed.a].edges.splice(nodes[ed.a].edges.indexOf(e), 1);
    nodes[ed.b].edges.splice(nodes[ed.b].edges.indexOf(e), 1);
  };
  const dirFrom = (e, n) => { const o = nodes[other(e, n)], c = nodes[n]; const l = Math.hypot(o.x - c.x, o.z - c.z) || 1; return [(o.x - c.x) / l, (o.z - c.z) / l]; };
  const isLocal = (e) => !!edges[e].road.local;
  const isRoundabout = (n) => Math.hypot(nodes[n].x - ROUNDABOUT.x, nodes[n].z - ROUNDABOUT.z) < 3;
  const connected = () => {
    let start = -1, total = 0;
    for (let i = 0; i < nodes.length; i++) if (nodes[i].edges.length) { total++; if (start < 0) start = i; }
    const seen = new Uint8Array(nodes.length); const stack = [start]; seen[start] = 1; let count = 0;
    while (stack.length) { const n = stack.pop(); count++; for (const e of nodes[n].edges) { const o = other(e, n); if (!seen[o]) { seen[o] = 1; stack.push(o); } } }
    return count === total;
  };

  // 4. local grid hygiene: stubby links and acute junctions
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let e = 0; e < edges.length; e++) {
      if (!edges[e].alive || !isLocal(e)) continue;
      if (len(e) < 26 && deg(edges[e].a) >= 3 && deg(edges[e].b) >= 3) { removeEdge(e); changed = true; }
    }
    for (let n = 0; n < nodes.length; n++) {
      const list = nodes[n].edges;
      if (list.length < 2 || isRoundabout(n)) continue;
      let hit = -1;
      for (let i = 0; i < list.length && hit < 0; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const d1 = dirFrom(list[i], n), d2 = dirFrom(list[j], n);
          if (d1[0] * d2[0] + d1[1] * d2[1] < 0.82) continue; // wider than ~35°
          const li = isLocal(list[i]), lj = isLocal(list[j]);
          if (!li && !lj) { if (pass === 0) warnings.push(`acute junction at ${Math.round(nodes[n].x)},${Math.round(nodes[n].z)} (${edges[list[i]].props.name} / ${edges[list[j]].props.name})`); continue; }
          hit = li && lj ? (len(list[i]) < len(list[j]) ? list[i] : list[j]) : (li ? list[i] : list[j]);
          break;
        }
      }
      if (hit >= 0) { removeEdge(hit); changed = true; }
    }
    if (!changed) break;
  }

  // 5. old town: merge a few blocks at random (keeps every node at degree ≥ 2 and the graph connected)
  const nearSquare = () => false;
  const candidates = [];
  for (let e = 0; e < edges.length; e++) if (edges[e].alive && edges[e].road.old && !nearSquare(e)) candidates.push(e);
  rng.shuffle(candidates);
  let merges = Math.round(candidates.length * 0.14);
  for (const e of candidates) {
    if (merges <= 0) break;
    const ed = edges[e];
    if (deg(ed.a) < 3 || deg(ed.b) < 3) continue;
    removeEdge(e);
    if (connected()) merges--; else { ed.alive = true; nodes[ed.a].edges.push(e); nodes[ed.b].edges.push(e); }
  }

  // 6. prune dangling local tails
  for (let again = true; again;) {
    again = false;
    for (let n = 0; n < nodes.length; n++) {
      if (deg(n) !== 1 || nodes[n].end) continue;
      const e = nodes[n].edges[0];
      if (isLocal(e)) { removeEdge(e); again = true; }
    }
  }

  // 7. dissolve needless degree-2 nodes: collinear continuations and gentle bends that sit right next to a junction
  const sameRoad = (e1, e2) => edges[e1].road === edges[e2].road && edges[e1].props.name === edges[e2].props.name && edges[e1].props.kind === edges[e2].props.kind;
  for (let again = true; again;) {
    again = false;
    for (let n = 0; n < nodes.length; n++) {
      if (deg(n) !== 2 || nodes[n].end || nodes[n].y) continue;
      const [e1, e2] = nodes[n].edges;
      if (!sameRoad(e1, e2)) continue;
      const d1 = dirFrom(e1, n), d2 = dirFrom(e2, n);
      const cos = -(d1[0] * d2[0] + d1[1] * d2[1]);            // 1 = perfectly straight
      const o1 = other(e1, n), o2 = other(e2, n);
      if (nodes[o1].y || nodes[o2].y) continue;
      const nearJunction = (deg(o1) >= 3 && len(e1) < 20) || (deg(o2) >= 3 && len(e2) < 20);
      const stub = len(e1) < 8 || len(e2) < 8;
      if (!(cos > 0.9995 || (nearJunction && cos > 0.96) || (stub && cos > 0.7))) continue;
      if (o1 === o2 || nodes[o1].edges.some((e) => other(e, o1) === o2)) continue;
      // keep the authored direction: first = the edge that ends at n
      const first = edges[e1].b === n ? e1 : e2, second = first === e1 ? e2 : e1;
      if (edges[first].b !== n || edges[second].a !== n) continue;
      const from = edges[first].a, to = edges[second].b;
      removeEdge(first); removeEdge(second);
      const e = { a: from, b: to, road: edges[first].road, props: edges[first].props, alive: true };
      nodes[from].edges.push(edges.length); nodes[to].edges.push(edges.length); edges.push(e);
      again = true;
    }
  }
  // 8. a last pass: merged edges may have created new acute corners with local streets
  for (let n = 0; n < nodes.length; n++) {
    const list = nodes[n].edges;
    if (list.length < 3 || isRoundabout(n)) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const d1 = dirFrom(list[i], n), d2 = dirFrom(list[j], n);
      if (d1[0] * d2[0] + d1[1] * d2[1] < 0.82) continue;
      const li = isLocal(list[i]), lj = isLocal(list[j]);
      if (!li && !lj) continue;
      const hit = li && lj ? (len(list[i]) < len(list[j]) ? list[i] : list[j]) : (li ? list[i] : list[j]);
      removeEdge(hit); i = list.length; break;
    }
  }
  for (let again = true; again;) {
    again = false;
    for (let n = 0; n < nodes.length; n++) {
      if (deg(n) !== 1 || nodes[n].end) continue;
      const e = nodes[n].edges[0];
      if (isLocal(e) || len(e) < 12) { removeEdge(e); again = true; }
    }
  }
  if (!connected()) warnings.push('road graph is not connected');
  return { nodes, edges, roads, warnings };
}
