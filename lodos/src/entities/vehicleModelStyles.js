// Design data for every body style (entities/vehicleModels.js): profile curves and feature lists that the
// generator in vehicleModelBody.js lofts into a shell. All numbers are metres in the vehicle frame
// (+Z forward, +Y up, +X left, origin = centre of the wheelbase on the road). Dimensions come from the frozen
// VEHICLE_DEFS (length, width, height, wheelBase, track, wheel size); everything here is proportion and character.
//
// Curve fields are knot lists [[z, value], ...] with z ASCENDING (rear → front):
//   bottom  underside / bumper bottom line          belt  shoulder (fender-top) line
//   deck    centre-line top of the body (hood, cowl, deck)   roof  centre-line top of the greenhouse (rear base → cowl)
//   plan    half-width factor (1 = full width)       ledge  how far the glass sits inboard of the shoulder
//   crown   lateral crown of the greenhouse top (0 = flat, 0.4 = strongly wrapped windshield)
// Front / rear features are placed with a radial projector: `a` = plan angle in degrees from the centre line
// (0 = dead ahead / dead astern, ~65 = at the wheel arch), `y` = height.

const WHEELS = {
  hatch: { type: 'multi', spokes: 8, rim: 0.66, color: 0xb9bec4, dish: 0.25 },
  sedan: { type: 'multi', spokes: 10, rim: 0.68, color: 0xc3c8cd, dish: 0.2 },
  taxi: { type: 'cap', spokes: 8, rim: 0.64, color: 0xaeb3b8, dish: 0.15 },
  police: { type: 'steel', spokes: 8, rim: 0.64, color: 0x17181a, dish: 0.3 },
  sport: { type: 'twin', spokes: 5, rim: 0.74, color: 0x2a2c30, dish: 0.45 },
  muscle: { type: 'five', spokes: 5, rim: 0.68, color: 0xcfd3d6, dish: 0.75 },
  super: { type: 'ysplit', spokes: 5, rim: 0.77, color: 0x1b1c1f, dish: 0.4 },
  suv: { type: 'five', spokes: 6, rim: 0.66, color: 0x34373b, dish: 0.35 },
  pickup: { type: 'five', spokes: 6, rim: 0.6, color: 0x9a9fa5, dish: 0.6 },
  van: { type: 'cap', spokes: 6, rim: 0.62, color: 0xb4b8bc, dish: 0.15 },
  truck: { type: 'truck', spokes: 10, rim: 0.56, color: 0xc9ccd0, dish: 0.8 },
  rearcoupe: { type: 'lock', spokes: 10, rim: 0.78, color: 0x24262a, dish: 0.35, nut: 0xc8202a },
  reargt: { type: 'lock', spokes: 10, rim: 0.78, color: 0x9ea3a8, dish: 0.3, nut: 0x2a2c30 },
};

/** Shared defaults; each style overrides what gives it character. */
function base(def) {
  const F = def.length / 2, R = -F, fa = def.wheelBase / 2, ra = -fa;
  return {
    F, R, fa, ra,
    nA: 4, nC: 1, nE: 4,
    tuck: 0.07, tm: 0.42, lean: 0.035, hr: 0.05, wr: 0.09, shoulderCrease: false,
    tumble: 0.42, rc: 0.06, roofMinW: 0.3, valley0: 0.2,
    archGap: 0.06, flare: 0.018, flareW: 0.12, cladding: false,
    nose: { len: 0.5, pow: 2.6, pivot: 0.95, lean: [[0, 0], [3, 0]] },
    tail: { len: 0.42, pow: 3.0, pivot: 0.95, lean: [[0, 0], [3, 0]] },
    plan: [[R, 1], [F, 1]],
    crown: [[R, 0.12], [F, 0.12]],
    upMap: [],
    stations: [],
    sideGlass: [], topGlass: [], rearCapGlass: false,
    tone: null,
    bumperF: { top: 0.5, paint: true, chin: 0.03 }, bumperR: { top: 0.5, paint: true, chin: 0.02 },
    front: [], rear: [], seams: [], extras: {},
    skirt: null,
    mirror: { z: 0, y: 0, size: 1 },
    interior: { seat: 0x24262a, rows: 2 },
    exhaust: { x: [0.45], y: 0.24, r: 0.035, dual: false },
    engine: 'front',
    wheel: WHEELS[def.id] || WHEELS[def.body] || WHEELS.sedan,
  };
}

// ---------------------------------------------------------------------------------------------- sedan (Meltem)
function sedan(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.42, header = cowl - 0.74, rearHeader = ra + 0.36, rearBase = ra - 0.36;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.36], [R + 0.22, 0.27], [ra - 0.5, 0.2], [fa + 0.5, 0.19], [F - 0.18, 0.23], [F, 0.31]];
  s.belt = [[R, 0.9], [R + 0.25, 0.975], [ra, 0.965], [0, 0.925], [cowl, 0.895], [fa, 0.82], [F - 0.16, 0.745], [F, 0.69]];
  s.deck = [[R, 0.9], [R + 0.05, 0.985], [R + 0.16, 1.03], [rearBase, 1.045], [ra, 0.99], [0, 0.94], [cowl, 0.955], [fa, 0.9], [F - 0.42, 0.815], [F - 0.1, 0.74], [F, 0.675]];
  s.roof = [[rearBase, 1.045], [rearHeader - 0.1, 1.375], [rearHeader + 0.08, H - 0.035], [-0.3, H], [header - 0.06, H - 0.03], [header + 0.1, H - 0.075], [cowl, 0.955]];
  s.plan = [[R, 0.955], [ra, 1], [-0.2, 0.985], [fa, 0.99], [F, 0.95]];
  s.ledge = [[rearBase, 0.11], [ra, 0.085], [0, 0.04], [cowl, 0.03]];
  s.crown = [[rearBase, 0.3], [rearHeader, 0.12], [header, 0.12], [cowl, 0.34]];
  const bp = -0.16;                                   // B-pillar (front edge)
  s.upMap = [[cowl, cowl], [bp, bp - 0.02], [bp - 0.085, bp - 0.105], [ra + 0.1, rearHeader + 0.05], [ra - 0.12, rearHeader - 0.1], [rearBase, rearBase]];
  s.stations = [cowl, header, bp, bp - 0.085, ra + 0.1, ra - 0.12, rearBase, R + 0.16, (cowl + header) / 2, F - 0.42];
  s.sideGlass = [[cowl - 0.02, bp], [bp - 0.085, ra + 0.1]];
  s.topGlass = [[cowl, header], [rearHeader - 0.1, rearBase]];
  s.nose = { len: 0.5, pow: 2.5, pivot: 0.95, lean: [[0.2, -0.05], [0.36, 0], [0.5, 0], [0.62, -0.035], [0.8, -0.09]] };
  s.tail = { len: 0.44, pow: 2.9, pivot: 0.95, lean: [[0.25, 0.05], [0.42, 0], [0.6, 0], [0.95, 0.04]] };
  s.bumperF = { top: [[0, 0.5], [30, 0.5], [50, 0.53], [70, 0.56]], paint: true, chin: 0.035 };
  s.bumperR = { top: [[0, 0.56], [40, 0.56], [70, 0.58]], paint: true, chin: 0.025 };
  s.front = [
    { kind: 'grille', center: true, a: 17, y0: 0.545, y1: 0.675, yo: 0.66, tex: 'slats', frame: 'chrome' },
    { kind: 'head', a0: 20.5, a1: 57, y: [0.60, 0.665, 0.74, 0.685], drl: 'under' },
    { kind: 'intake', center: true, a: 26, y0: 0.265, y1: 0.4, tex: 'mesh', part: 'bumper' },
    { kind: 'fog', a0: 34, a1: 52, y0: 0.31, y1: 0.39, part: 'bumper' },
    { kind: 'plate', y: 0.455, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'tail', a0: 24, a1: 62, y: [0.80, 0.83, 0.955, 0.925], wrap: true },
    { kind: 'chrome', center: true, a: 23, y0: 0.905, y1: 0.925 },
    { kind: 'plate', y: 0.8 },
    { kind: 'diffuser', center: true, a: 30, y0: 0.3, y1: 0.4, part: 'bumper' },
    { kind: 'reflector', a0: 36, a1: 52, y0: 0.42, y1: 0.45, part: 'bumper' },
  ];
  s.chmsl = { top: true };
  s.seams = [
    { side: [[cowl + 0.16, 0.3], [cowl + 0.14, 0.86]] },
    { side: [[bp - 0.04, 0.25], [bp - 0.045, 0.9]] },
    { side: [[ra + 0.5, 0.25], [ra + 0.42, 0.45], [ra + 0.16, 0.74], [ra + 0.1, 0.94]] },
    { top: [[cowl - 0.02, 0.0], [cowl + 0.0, 0.5], [cowl + 0.08, 0.72]], mirror: true },
  ];
  s.handles = [[bp + 0.14, 0.86], [ra + 0.3, 0.885]];
  s.skirt = { paint: true, h: 0.07 };
  s.mirror = { z: cowl - 0.2, y: 0.985, size: 1 };
  s.interior = { seat: 0x2b2d31, rows: 2, seatZ: [bp + 0.12, ra + 0.42], seatX: 0.37, floor: 0.33 };
  s.exhaust = { x: [-0.5], y: 0.27, r: 0.034 };
  if (def.livery === 'taxi') {
    s.extras.taxi = { z: bp + 0.05 };
    s.front[0].frame = 'black';
  }
  if (def.livery === 'police') {
    s.extras.police = { z: bp + 0.02 };
    s.front[0].frame = 'black';
    s.extras.pushbar = true;
    const d0 = cowl + 0.16, d1 = ra + 0.42;
    s.tone = (zc) => zc < d0 && zc > d1;
    s.tone2 = 0x10245a;
    s.stations.push(d0, d1);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------- hatch (Sardalya)
function hatch(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.36, header = cowl - 0.66, rearHeader = ra - 0.12, rearBase = R + 0.17;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.36], [R + 0.16, 0.26], [ra - 0.42, 0.2], [fa + 0.42, 0.19], [F - 0.14, 0.23], [F, 0.31]];
  s.belt = [[R, 0.93], [R + 0.14, 1.0], [ra, 0.985], [0, 0.93], [cowl, 0.9], [fa, 0.83], [F - 0.14, 0.755], [F, 0.7]];
  s.deck = [[R, 0.9], [R + 0.06, 0.99], [rearBase, 1.045], [ra, 1.0], [0, 0.95], [cowl, 0.975], [fa, 0.925], [F - 0.36, 0.835], [F - 0.09, 0.755], [F, 0.685]];
  s.roof = [[rearBase, 1.045], [rearHeader - 0.07, 1.385], [rearHeader + 0.1, H - 0.05], [-0.25, H], [header - 0.06, H - 0.03], [header + 0.1, H - 0.08], [cowl, 0.975]];
  s.plan = [[R, 0.96], [ra, 1], [0, 0.985], [fa, 0.99], [F, 0.95]];
  s.ledge = [[rearBase, 0.075], [ra, 0.07], [0, 0.04], [cowl, 0.03]];
  s.crown = [[rearBase, 0.26], [rearHeader, 0.12], [header, 0.12], [cowl, 0.34]];
  const bp = -0.05;
  s.upMap = [[cowl, cowl], [bp, bp - 0.02], [bp - 0.08, bp - 0.1], [ra + 0.02, rearHeader + 0.2], [ra - 0.3, rearHeader - 0.07], [rearBase, rearBase]];
  s.stations = [cowl, header, bp, bp - 0.08, ra + 0.02, ra - 0.3, rearBase, (cowl + header) / 2, F - 0.36];
  s.sideGlass = [[cowl - 0.02, bp], [bp - 0.08, ra + 0.02]];
  s.topGlass = [[cowl, header], [rearHeader - 0.07, rearBase]];
  s.tumble = 0.4;
  s.nose = { len: 0.36, pow: 2.5, pivot: 0.8, lean: [[0.2, -0.045], [0.36, 0], [0.5, 0], [0.62, -0.03], [0.8, -0.08]] };
  s.tail = { len: 0.3, pow: 3.2, pivot: 0.8, lean: [[0.25, 0.04], [0.45, 0], [0.7, 0], [1.05, 0.03]] };
  s.bumperF = { top: [[0, 0.5], [30, 0.5], [52, 0.535], [72, 0.56]], paint: true, chin: 0.03 };
  s.bumperR = { top: [[0, 0.6], [40, 0.6], [72, 0.62]], paint: true, chin: 0.02 };
  s.front = [
    { kind: 'grille', center: true, a: 20, y0: 0.56, y1: 0.655, yo: 0.645, tex: 'mesh', frame: 'black' },
    { kind: 'head', a0: 24, a1: 62, y: [0.6, 0.67, 0.765, 0.69], drl: 'under' },
    { kind: 'intake', center: true, a: 30, y0: 0.26, y1: 0.42, tex: 'mesh', part: 'bumper' },
    { kind: 'fog', a0: 40, a1: 56, y0: 0.32, y1: 0.4, part: 'bumper' },
    { kind: 'plate', y: 0.46, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'tail', a0: 34, a1: 70, y: [0.74, 0.8, 1.0, 0.94], wrap: true },
    { kind: 'plate', y: 0.78 },
    { kind: 'diffuser', center: true, a: 34, y0: 0.3, y1: 0.42, part: 'bumper' },
    { kind: 'reflector', a0: 40, a1: 56, y0: 0.45, y1: 0.48, part: 'bumper' },
  ];
  s.chmsl = { top: true };
  s.roofSpoiler = { len: 0.16 };
  s.seams = [
    { side: [[cowl + 0.14, 0.3], [cowl + 0.12, 0.87]] },
    { side: [[bp - 0.04, 0.25], [bp - 0.04, 0.9]] },
    { side: [[ra + 0.46, 0.25], [ra + 0.4, 0.46], [ra + 0.1, 0.76], [ra + 0.02, 0.95]] },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.48], [cowl + 0.07, 0.68]], mirror: true },
  ];
  s.handles = [[bp + 0.12, 0.865], [ra + 0.28, 0.9]];
  s.skirt = { paint: false, h: 0.06 };
  s.mirror = { z: cowl - 0.18, y: 0.99, size: 0.95 };
  s.interior = { seat: 0x33363b, rows: 2, seatZ: [bp + 0.16, ra + 0.36], seatX: 0.35, floor: 0.33 };
  s.exhaust = { x: [-0.45], y: 0.27, r: 0.03 };
  return s;
}

// ---------------------------------------------------------------------------------------------- coupe (Poyraz GT)
function coupe(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.68, header = cowl - 0.7, rearHeader = ra + 0.5, rearBase = ra - 0.5;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.32], [R + 0.2, 0.2], [ra - 0.48, 0.14], [fa + 0.48, 0.13], [F - 0.2, 0.15], [F, 0.22]];
  s.belt = [[R, 0.8], [R + 0.2, 0.89], [ra, 0.9], [-0.2, 0.83], [cowl, 0.8], [fa, 0.76], [F - 0.2, 0.62], [F, 0.53]];
  s.deck = [[R, 0.82], [R + 0.04, 0.9], [R + 0.16, 0.935], [rearBase, 0.925], [ra, 0.88], [0, 0.83], [cowl, 0.855], [fa, 0.775], [F - 0.5, 0.69], [F - 0.1, 0.59], [F, 0.52]];
  s.roof = [[rearBase, 0.925], [rearHeader - 0.25, 1.085], [rearHeader + 0.12, H - 0.04], [header - 0.3, H], [header - 0.02, H - 0.03], [header + 0.1, H - 0.075], [cowl, 0.855]];
  s.plan = [[R, 0.95], [ra, 1], [-0.1, 0.955], [fa, 0.985], [F, 0.93]];
  s.ledge = [[rearBase, 0.19], [ra, 0.15], [0, 0.05], [cowl, 0.035]];
  s.crown = [[rearBase, 0.3], [rearHeader, 0.14], [header, 0.14], [cowl, 0.36]];
  s.upMap = [[cowl, cowl], [ra + 0.42, rearHeader + 0.3], [ra + 0.02, rearHeader - 0.1], [rearBase, rearBase]];
  s.stations = [cowl, header, ra + 0.42, ra + 0.02, rearBase, R + 0.16, (cowl + header) / 2, F - 0.5, cowl + 0.6];
  s.sideGlass = [[cowl - 0.02, ra + 0.42]];
  s.topGlass = [[cowl, header], [rearHeader - 0.12, rearBase]];
  s.tumble = 0.5; s.rc = 0.055; s.tuck = 0.08; s.lean = 0.04; s.hr = 0.045; s.wr = 0.1; s.valley0 = 0.3;
  s.archGap = 0.045; s.flare = 0.026; s.flareW = 0.16;
  s.nose = { len: 0.5, pow: 2.3, pivot: 0.9, lean: [[0.13, -0.06], [0.3, 0], [0.4, 0], [0.5, -0.04], [0.7, -0.1]] };
  s.tail = { len: 0.4, pow: 3.0, pivot: 0.9, lean: [[0.2, 0.06], [0.4, 0], [0.6, 0], [0.85, 0.035]] };
  s.bumperF = { top: [[0, 0.42], [35, 0.42], [55, 0.46], [72, 0.5]], paint: true, chin: 0.05 };
  s.bumperR = { top: [[0, 0.52], [40, 0.52], [72, 0.55]], paint: true, chin: 0.03 };
  s.front = [
    { kind: 'head', a0: 27, a1: 60, y: [0.5, 0.565, 0.665, 0.56], drl: 'top' },
    { kind: 'intake', center: true, a: 23, y0: 0.2, y1: 0.39, tex: 'mesh', part: 'bumper', frame: 'black' },
    { kind: 'intake', a0: 31, a1: 54, y0: 0.22, y1: 0.36, tex: 'slats', part: 'bumper' },
    { kind: 'plate', y: 0.3, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'tail', a0: 14, a1: 62, y: [0.74, 0.77, 0.835, 0.81], wrap: true },
    { kind: 'tailbar', center: true, a: 14, y0: 0.785, y1: 0.805 },
    { kind: 'plate', y: 0.62, part: 'bumper-above' },
    { kind: 'diffuser', center: true, a: 38, y0: 0.2, y1: 0.4, part: 'bumper', fins: 4 },
  ];
  s.chmsl = { top: true };
  s.spoiler = { kind: 'duck', z: R + 0.13, h: 0.05, w: 0.74, len: 0.2 };
  s.seams = [
    { side: [[cowl + 0.2, 0.24], [cowl + 0.18, 0.76]] },
    { side: [[ra + 0.56, 0.2], [ra + 0.5, 0.42], [ra + 0.44, 0.84]] },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.5], [cowl + 0.1, 0.74]], mirror: true },
  ];
  s.vents = [{ z0: cowl + 0.42, z1: cowl + 0.2, y0: 0.5, y1: 0.6 }];
  s.handles = [[ra + 0.66, 0.79]];
  s.skirt = { paint: false, h: 0.07, gloss: true };
  s.mirror = { z: cowl - 0.22, y: 0.875, size: 0.9 };
  s.interior = { seat: 0x5a2a22, rows: 1, seatZ: [ra + 0.82], seatX: 0.38, floor: 0.26 };
  s.exhaust = { x: [-0.42, -0.56, 0.42, 0.56], y: 0.25, r: 0.04 };
  return s;
}

// ---------------------------------------------------------------------------------------------- muscle (Karayel)
function muscle(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.9, header = cowl - 0.58, rearHeader = ra + 0.42, rearBase = ra - 0.56;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.36], [R + 0.22, 0.25], [ra - 0.5, 0.19], [fa + 0.5, 0.18], [F - 0.16, 0.2], [F, 0.25]];
  s.belt = [[R, 0.93], [R + 0.18, 1.0], [ra, 1.01], [-0.5, 0.93], [cowl, 0.92], [fa, 0.9], [F - 0.14, 0.87], [F, 0.83]];
  s.deck = [[R, 0.93], [R + 0.03, 1.0], [R + 0.12, 1.035], [rearBase, 1.02], [ra, 0.98], [0, 0.93], [cowl, 0.965], [fa, 0.955], [F - 0.4, 0.915], [F - 0.07, 0.875], [F, 0.815]];
  s.roof = [[rearBase, 1.02], [rearHeader - 0.2, 1.2], [rearHeader + 0.16, H - 0.035], [header - 0.25, H], [header - 0.02, H - 0.025], [header + 0.09, H - 0.07], [cowl, 0.965]];
  s.plan = [[R, 0.975], [ra, 1], [-0.3, 0.955], [fa, 0.98], [F, 0.965]];
  s.ledge = [[rearBase, 0.2], [ra, 0.16], [-0.3, 0.06], [cowl, 0.04]];
  s.crown = [[rearBase, 0.26], [rearHeader, 0.12], [header, 0.12], [cowl, 0.3]];
  s.upMap = [[cowl, cowl], [ra + 0.55, rearHeader + 0.34], [ra + 0.2, rearHeader - 0.02], [rearBase, rearBase]];
  s.stations = [cowl, header, ra + 0.55, ra + 0.2, rearBase, R + 0.12, (cowl + header) / 2, F - 0.4, cowl + 0.5, cowl + 1.0];
  s.sideGlass = [[cowl - 0.02, ra + 0.55]];
  s.topGlass = [[cowl, header], [rearHeader - 0.1, rearBase]];
  s.tumble = 0.46; s.rc = 0.05; s.tuck = 0.06; s.lean = 0.03; s.hr = 0.035; s.wr = 0.07; s.shoulderCrease = true; s.tm = 0.5;
  s.archGap = 0.055; s.flare = 0.022; s.flareW = 0.14;
  s.nose = { len: 0.3, pow: 3.6, pivot: 1.0, lean: [[0.2, -0.07], [0.36, -0.015], [0.52, 0.0], [0.7, 0.0], [0.86, -0.02]] };
  s.tail = { len: 0.3, pow: 3.6, pivot: 1.0, lean: [[0.25, 0.06], [0.45, 0.01], [0.62, 0], [1.0, -0.03]] };
  s.bumperF = { top: [[0, 0.5], [45, 0.5], [75, 0.52]], paint: true, chin: 0.045 };
  s.bumperR = { top: [[0, 0.6], [45, 0.6], [75, 0.6]], paint: true, chin: 0.02 };
  s.front = [
    { kind: 'grille', center: true, a: 49, y0: 0.555, y1: 0.77, yo: 0.77, tex: 'mesh', frame: 'black', wrap: true },
    { kind: 'round', a: [24, 38], y: 0.665, r: 0.075 },
    { kind: 'intake', center: true, a: 34, y0: 0.24, y1: 0.4, tex: 'slats', part: 'bumper' },
    { kind: 'fog', a0: 46, a1: 62, y0: 0.3, y1: 0.36, part: 'bumper' },
    { kind: 'plate', y: 0.455, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'panel', center: true, a: 66, y0: 0.74, y1: 0.93 },
    { kind: 'tail3', a0: 20, a1: 60, y0: 0.775, y1: 0.895 },
    { kind: 'plate', y: 0.5, part: 'bumper' },
    { kind: 'diffuser', center: true, a: 30, y0: 0.27, y1: 0.36, part: 'bumper' },
  ];
  s.chmsl = { top: true };
  s.spoiler = { kind: 'duck', z: R + 0.1, h: 0.06, w: 0.8, len: 0.17 };
  s.scoop = { z: cowl + 0.75, len: 0.85, w: 0.27, h: 0.055 };
  s.stripes = { w: 0.2, gap: 0.09 };
  s.seams = [
    { side: [[cowl + 0.12, 0.26], [cowl + 0.1, 0.88]] },
    { side: [[ra + 0.74, 0.25], [ra + 0.66, 0.5], [ra + 0.6, 0.93]] },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.55], [cowl + 0.06, 0.78]], mirror: true },
  ];
  s.handles = [[ra + 0.84, 0.88]];
  s.skirt = { paint: false, h: 0.06 };
  s.mirror = { z: cowl - 0.2, y: 0.985, size: 0.9 };
  s.interior = { seat: 0x1a1b1d, rows: 1, seatZ: [ra + 0.95], seatX: 0.39, floor: 0.31 };
  s.exhaust = { x: [-0.62, 0.62], y: 0.27, r: 0.05 };
  return s;
}

// ---------------------------------------------------------------------------------------------- super (Fırtına)
function superCar(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.22, header = cowl - 0.92, rearHeader = ra + 0.86, rearBase = ra - 0.12;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.3], [R + 0.2, 0.18], [ra - 0.48, 0.12], [fa + 0.48, 0.11], [F - 0.25, 0.12], [F, 0.17]];
  s.belt = [[R, 0.8], [R + 0.2, 0.86], [ra, 0.87], [ra + 0.6, 0.77], [0.1, 0.69], [cowl, 0.7], [fa, 0.72], [F - 0.3, 0.55], [F, 0.42]];
  s.deck = [[R, 0.8], [R + 0.04, 0.87], [R + 0.18, 0.905], [rearBase, 0.915], [ra + 0.5, 0.82], [0, 0.72], [cowl, 0.715], [fa, 0.68], [F - 0.5, 0.585], [F - 0.1, 0.475], [F, 0.41]];
  s.roof = [[rearBase, 0.915], [rearHeader - 0.3, 1.0], [rearHeader + 0.1, H - 0.03], [header - 0.14, H], [header + 0.06, H - 0.04], [header + 0.2, H - 0.095], [cowl, 0.715]];
  s.plan = [[R, 0.985], [ra, 1], [ra + 0.75, 0.985], [0.25, 0.925], [fa, 0.975], [F, 0.9]];
  s.ledge = [[rearBase, 0.26], [ra + 0.4, 0.2], [0.1, 0.07], [cowl, 0.045]];
  s.crown = [[rearBase, 0.3], [rearHeader, 0.18], [header, 0.18], [cowl, 0.42]];
  s.upMap = [[cowl, cowl], [ra + 0.95, rearHeader + 0.3], [ra + 0.62, rearHeader - 0.02], [rearBase, rearBase]];
  s.stations = [cowl, header, ra + 0.95, ra + 0.62, rearBase, R + 0.18, cowl - 0.3, cowl - 0.62, F - 0.5, F - 0.85];
  s.sideGlass = [[cowl - 0.04, ra + 0.95]];
  s.topGlass = [[cowl, header], [rearHeader - 0.14, rearBase + 0.02]];
  s.tumble = 0.62; s.rc = 0.05; s.tuck = 0.09; s.lean = 0.045; s.hr = 0.04; s.wr = 0.1; s.valley0 = 0.35; s.tm = 0.36; s.roofMinW = 0.34;
  s.archGap = 0.04; s.flare = 0.03; s.flareW = 0.2;
  s.nose = { len: 0.55, pow: 2.1, pivot: 0.9, lean: [[0.1, -0.08], [0.22, 0], [0.3, 0], [0.42, -0.06], [0.6, -0.16]] };
  s.tail = { len: 0.36, pow: 3.2, pivot: 0.9, lean: [[0.18, 0.1], [0.4, 0.02], [0.62, 0], [0.86, 0.03]] };
  s.bumperF = { top: [[0, 0.33], [35, 0.33], [60, 0.37], [75, 0.42]], paint: true, chin: 0.06 };
  s.bumperR = { top: [[0, 0.5], [45, 0.5], [75, 0.52]], paint: false, chin: 0.03, gloss: true };
  s.front = [
    { kind: 'head', a0: 33, a1: 61, y: [0.4, 0.455, 0.585, 0.47], drl: 'edge' },
    { kind: 'intake', center: true, a: 17, y0: 0.16, y1: 0.3, tex: 'mesh', part: 'bumper', frame: 'black' },
    { kind: 'intake', a0: 24, a1: 55, y0: 0.17, y1: 0.31, tex: 'mesh', part: 'bumper', frame: 'black' },
    { kind: 'plate', y: 0.23, part: 'bumper', small: true },
  ];
  s.rear = [
    { kind: 'panel', center: true, a: 66, y0: 0.52, y1: 0.77, tex: 'mesh' },
    { kind: 'tailbar', center: true, a: 64, y0: 0.775, y1: 0.8, tail: true, wrap: true },
    { kind: 'plate', y: 0.63 },
    { kind: 'diffuser', center: true, a: 48, y0: 0.19, y1: 0.46, part: 'bumper', fins: 6 },
  ];
  s.chmsl = { top: true };
  s.spoiler = { kind: 'wing', z: R + 0.2, h: 0.16, w: 0.84, chord: 0.24 };
  s.sideIntake = { z0: ra + 1.0, z1: ra + 0.56, y0: 0.42, y1: 0.66 };
  s.seams = [
    { side: [[cowl - 0.1, 0.18], [cowl - 0.16, 0.66]] },
    { side: [[ra + 1.08, 0.18], [ra + 1.05, 0.7]] },
    { top: [[cowl + 0.04, 0.0], [cowl + 0.06, 0.4], [cowl + 0.2, 0.62]], mirror: true },
  ];
  s.handles = [];
  s.skirt = { paint: false, h: 0.08, gloss: true };
  s.mirror = { z: cowl - 0.42, y: 0.8, size: 0.85, stalk: 0.1 };
  s.interior = { seat: 0x8a3a1c, rows: 1, seatZ: [ra + 1.22], seatX: 0.37, floor: 0.2 };
  s.exhaust = { x: [-0.16, 0.16], y: 0.56, r: 0.05, high: true };
  s.engine = 'rear';
  return s;
}

// ---------------------------------------------------------------------------------------------- suv (Bozkır)
function suv(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height - 0.045;                         // roof rails add the rest
  const cowl = fa - 0.42, header = cowl - 0.6, rearHeader = R + 0.5, rearBase = R + 0.14;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.5], [R + 0.2, 0.36], [ra - 0.55, 0.29], [fa + 0.55, 0.28], [F - 0.16, 0.34], [F, 0.44]];
  s.belt = [[R, 1.09], [R + 0.16, 1.16], [ra, 1.145], [0, 1.1], [cowl, 1.08], [fa, 1.03], [F - 0.14, 0.99], [F, 0.93]];
  s.deck = [[R, 1.06], [R + 0.05, 1.15], [rearBase, 1.2], [ra, 1.165], [0, 1.12], [cowl, 1.15], [fa, 1.115], [F - 0.4, 1.06], [F - 0.08, 0.99], [F, 0.915]];
  s.roof = [[rearBase, 1.2], [rearHeader - 0.07, 1.595], [rearHeader + 0.08, H - 0.035], [ra + 0.6, H], [header - 0.08, H - 0.02], [header + 0.09, H - 0.075], [cowl, 1.15]];
  s.plan = [[R, 0.97], [ra, 1], [0, 0.99], [fa, 1], [F, 0.965]];
  s.ledge = [[rearBase, 0.07], [ra, 0.06], [0, 0.04], [cowl, 0.03]];
  s.crown = [[rearBase, 0.2], [rearHeader, 0.1], [header, 0.1], [cowl, 0.3]];
  const bp = -0.12, cp = ra + 0.18;
  s.upMap = [[cowl, cowl], [bp, bp - 0.02], [bp - 0.09, bp - 0.11], [cp, cp - 0.03], [cp - 0.1, cp - 0.14], [ra - 0.5, rearHeader + 0.12], [rearBase, rearBase]];
  s.stations = [cowl, header, bp, bp - 0.09, cp, cp - 0.1, ra - 0.5, rearBase, (cowl + header) / 2, F - 0.4, rearHeader - 0.07];
  s.sideGlass = [[cowl - 0.02, bp], [bp - 0.09, cp], [cp - 0.1, ra - 0.5]];
  s.topGlass = [[cowl, header], [rearHeader - 0.07, rearBase]];
  s.tumble = 0.3; s.rc = 0.07; s.tuck = 0.06; s.lean = 0.03; s.hr = 0.05; s.wr = 0.1; s.shoulderCrease = false;
  s.archGap = 0.075; s.flare = 0.012; s.flareW = 0.1; s.cladding = true;
  s.nose = { len: 0.36, pow: 3.2, pivot: 0.95, lean: [[0.3, -0.07], [0.5, -0.01], [0.66, 0], [0.86, 0], [1.05, -0.05]] };
  s.tail = { len: 0.32, pow: 3.6, pivot: 0.95, lean: [[0.35, 0.06], [0.6, 0], [0.9, 0], [1.2, 0.02]] };
  s.bumperF = { top: [[0, 0.62], [40, 0.62], [75, 0.66]], paint: false, chin: 0.05, skid: true };
  s.bumperR = { top: [[0, 0.66], [45, 0.66], [75, 0.68]], paint: false, chin: 0.03, skid: true };
  s.front = [
    { kind: 'grille', center: true, a: 26, y0: 0.7, y1: 0.93, yo: 0.92, tex: 'slats', frame: 'chrome' },
    { kind: 'head', a0: 30, a1: 62, y: [0.82, 0.83, 0.955, 0.925], drl: 'under' },
    { kind: 'intake', center: true, a: 32, y0: 0.42, y1: 0.56, tex: 'mesh', part: 'bumper' },
    { kind: 'fog', a0: 42, a1: 58, y0: 0.46, y1: 0.54, part: 'bumper' },
    { kind: 'plate', y: 0.645, part: 'bumper-above' },
  ];
  s.rear = [
    { kind: 'tail', a0: 40, a1: 64, y: [0.92, 0.94, 1.17, 1.15], wrap: true },
    { kind: 'tailbar', center: true, a: 40, y0: 1.085, y1: 1.11 },
    { kind: 'plate', y: 0.9 },
    { kind: 'reflector', a0: 40, a1: 58, y0: 0.52, y1: 0.555, part: 'bumper' },
  ];
  s.chmsl = { top: true };
  s.roofSpoiler = { len: 0.2 };
  s.rails = { z0: ra - 0.25, z1: header - 0.1, h: 0.045 };
  s.seams = [
    { side: [[cowl + 0.16, 0.44], [cowl + 0.14, 1.04]] },
    { side: [[bp - 0.045, 0.36], [bp - 0.05, 1.08]] },
    { side: [[ra + 0.58, 0.36], [ra + 0.5, 0.62], [ra + 0.26, 0.96], [cp - 0.05, 1.12]] },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.52], [cowl + 0.08, 0.76]], mirror: true },
  ];
  s.handles = [[bp + 0.14, 1.04], [ra + 0.42, 1.065]];
  s.skirt = { paint: false, h: 0.1, step: true };
  s.mirror = { z: cowl - 0.2, y: 1.17, size: 1.15 };
  s.interior = { seat: 0x3a3229, rows: 2, seatZ: [bp + 0.14, ra + 0.4], seatX: 0.4, floor: 0.46 };
  s.exhaust = { x: [-0.55, 0.55], y: 0.4, r: 0.04, flat: true };
  if (def.livery === 'police') {                       // 'police_suv': white body, navy doors, light bar, push bar
    s.extras.police = { z: bp + 0.04 };
    s.extras.pushbar = true;
    s.front[0].frame = 'black';
    const d0 = cowl + 0.16, d1 = ra + 0.58;
    s.tone = (zc) => zc < d0 && zc > d1;
    s.tone2 = 0x10245a;
    s.stations.push(d0, d1);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------- pickup (Yörük)
function pickup(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = fa - 0.5, header = cowl - 0.5, cabBack = -0.42, bed0 = cabBack - 0.1;
  s.cowl = cowl; s.header = header; s.rearHeader = cabBack; s.rearBase = bed0;
  const rail = 1.2;
  s.bottom = [[R, 0.52], [R + 0.2, 0.4], [ra - 0.6, 0.33], [fa + 0.6, 0.32], [F - 0.16, 0.4], [F, 0.5]];
  s.belt = [[R, rail - 0.02], [R + 0.1, rail], [bed0, rail], [0, 1.16], [cowl, 1.13], [fa, 1.1], [F - 0.14, 1.07], [F, 1.01]];
  s.deck = [[R, rail - 0.02], [R + 0.1, rail], [bed0, rail], [0, 1.17], [cowl, 1.2], [fa, 1.185], [F - 0.4, 1.14], [F - 0.07, 1.08], [F, 1.0]];
  s.roof = [[bed0, rail], [bed0 + 0.035, 1.42], [cabBack, H - 0.06], [cabBack + 0.14, H - 0.015], [header - 0.25, H], [header - 0.04, H - 0.025], [header + 0.08, H - 0.08], [cowl, 1.2]];
  s.plan = [[R, 0.985], [ra, 1], [0, 0.985], [fa, 1], [F, 0.975]];
  s.ledge = [[bed0, 0.05], [0, 0.04], [cowl, 0.03]];
  s.crown = [[bed0, 0.06], [cabBack, 0.08], [header, 0.1], [cowl, 0.28]];
  const bp = cabBack + 0.34;
  s.upMap = [[cowl, cowl], [bp, bp], [bp - 0.1, bp - 0.1], [cabBack + 0.08, cabBack + 0.08], [bed0, bed0]];
  s.stations = [cowl, header, bp, bp - 0.1, cabBack + 0.08, cabBack, bed0 + 0.035, bed0, bed0 - 0.03, (cowl + header) / 2, F - 0.4, R + 0.1, ra + 0.9];
  s.sideGlass = [[cowl - 0.02, bp], [bp - 0.1, cabBack + 0.08]];
  s.topGlass = [[cowl, header], [cabBack, bed0 + 0.035]];
  s.tumble = 0.3; s.rc = 0.065; s.tuck = 0.05; s.lean = 0.025; s.hr = 0.035; s.wr = 0.07; s.shoulderCrease = true; s.tm = 0.5;
  s.archGap = 0.085; s.flare = 0.012; s.flareW = 0.1; s.cladding = true;
  s.nose = { len: 0.3, pow: 4.2, pivot: 1.0, lean: [[0.36, -0.07], [0.56, -0.01], [0.72, 0], [0.95, 0], [1.12, -0.04]] };
  s.tail = { len: 0.16, pow: 5.5, pivot: 1.0, lean: [[0.3, 0.02], [0.6, 0], [1.3, 0]] };
  s.bumperF = { top: [[0, 0.7], [45, 0.7], [75, 0.72]], paint: false, chin: 0.03, chrome: true };
  s.bumperR = { top: [[0, 0.64], [45, 0.64], [78, 0.64]], paint: false, chin: 0.0, chrome: true, stepBumper: true };
  s.front = [
    { kind: 'grille', center: true, a: 34, y0: 0.76, y1: 1.03, yo: 1.02, tex: 'slats', frame: 'chrome', bars: 3 },
    { kind: 'head', a0: 37, a1: 58, y: [0.86, 0.86, 1.04, 1.02], drl: 'frame' },
    { kind: 'intake', center: true, a: 30, y0: 0.5, y1: 0.63, tex: 'mesh', part: 'bumper' },
    { kind: 'fog', a0: 44, a1: 58, y0: 0.53, y1: 0.61, part: 'bumper' },
    { kind: 'plate', y: 0.56, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'tail', a0: 33.5, a1: 42, y: [0.8, 0.8, 1.14, 1.14], vertical: true },
    { kind: 'plate', y: 0.55, part: 'bumper' },
    { kind: 'tailgate', center: true, a: 31, y0: 0.72, y1: 1.16 },
  ];
  s.chmsl = { cab: true };
  s.bed = { z0: bed0 - 0.07, z1: R + 0.08, floor: 0.78, wall: 0.07 };
  s.seams = [
    { side: [[cowl + 0.18, 0.5], [cowl + 0.16, 1.09]] },
    { side: [[bp - 0.05, 0.4], [bp - 0.05, 1.12]] },
    { side: [[bed0 - 0.02, 0.4], [bed0 - 0.02, 1.18]] },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.55], [cowl + 0.08, 0.8]], mirror: true },
  ];
  s.handles = [[bp + 0.14, 1.09]];
  s.skirt = { paint: false, h: 0.1, step: true };
  s.mirror = { z: cowl - 0.2, y: 1.23, size: 1.25 };
  s.interior = { seat: 0x3d3a36, rows: 1, seatZ: [cabBack + 0.42], seatX: 0.42, floor: 0.52 };
  s.exhaust = { x: [-0.7], y: 0.42, r: 0.045, side: true };
  return s;
}

// ---------------------------------------------------------------------------------------------- van (Hamal)
function van(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const cowl = F - 0.62, header = cowl - 0.72;
  s.cowl = cowl; s.header = header; s.rearHeader = R + 0.1; s.rearBase = R;
  s.bottom = [[R, 0.38], [R + 0.15, 0.27], [ra - 0.5, 0.23], [fa + 0.5, 0.22], [F - 0.14, 0.26], [F, 0.34]];
  s.belt = [[R, 1.17], [ra, 1.17], [0, 1.15], [cowl - 0.3, 1.13], [cowl, 1.1], [F - 0.14, 0.98], [F, 0.9]];
  s.deck = [[R, 1.19], [0, 1.17], [cowl - 0.3, 1.15], [cowl, 1.14], [F - 0.3, 1.02], [F - 0.07, 0.93], [F, 0.85]];
  s.roof = [[R, H - 0.1], [R + 0.05, H - 0.03], [R + 0.3, H - 0.005], [0, H], [header - 0.2, H - 0.01], [header, H - 0.06], [header + 0.14, H - 0.17], [cowl, 1.14]];
  s.plan = [[R, 0.99], [ra, 1], [fa, 1], [F, 0.95]];
  s.ledge = [[R, 0.035], [cowl, 0.03]];
  s.crown = [[R, 0.07], [header, 0.08], [cowl, 0.3]];
  const bp = fa - 0.6;
  s.upMap = [[cowl, cowl], [bp, bp - 0.02], [bp - 0.1, bp - 0.12], [R, R]];
  s.stations = [cowl, header, bp, bp - 0.1, (cowl + header) / 2, cowl - 0.2, F - 0.3, R + 0.05, R + 0.3, 0.2, -0.75, header + 0.14];
  s.nC = 2;
  s.sideGlass = [[cowl - 0.04, bp]];
  s.topGlass = [[cowl, header]];
  s.rearCapGlass = true;
  s.tumble = 0.16; s.rc = 0.1; s.tuck = 0.05; s.lean = 0.02; s.hr = 0.03; s.wr = 0.06; s.tm = 0.5;
  s.archGap = 0.07; s.flare = 0.01; s.flareW = 0.09;
  s.nose = { len: 0.4, pow: 2.9, pivot: 0.9, lean: [[0.26, -0.05], [0.42, 0], [0.6, 0], [0.8, -0.04], [1.0, -0.12]] };
  s.tail = { len: 0.14, pow: 5, pivot: 1.0, lean: [[0.3, 0.02], [0.5, 0], [2.2, 0]] };
  s.bumperF = { top: [[0, 0.56], [40, 0.56], [75, 0.6]], paint: false, chin: 0.03 };
  s.bumperR = { top: [[0, 0.5], [45, 0.5], [80, 0.5]], paint: false, chin: 0.0 };
  s.front = [
    { kind: 'grille', center: true, a: 22, y0: 0.62, y1: 0.76, yo: 0.75, tex: 'slats', frame: 'black' },
    { kind: 'head', a0: 27, a1: 64, y: [0.66, 0.7, 0.9, 0.8], drl: 'under' },
    { kind: 'intake', center: true, a: 30, y0: 0.3, y1: 0.46, tex: 'mesh', part: 'bumper' },
    { kind: 'fog', a0: 42, a1: 56, y0: 0.36, y1: 0.44, part: 'bumper' },
    { kind: 'plate', y: 0.5, part: 'bumper' },
  ];
  s.rear = [
    { kind: 'tail', a0: 33.5, a1: 42, y: [0.78, 0.78, 1.42, 1.42], vertical: true },
    { kind: 'plate', y: 0.8 },
    { kind: 'doorseam', y0: 0.52, y1: H - 0.12 },
  ];
  s.chmsl = { cap: true };
  s.seams = [
    { side: [[cowl - 0.12, 0.34], [cowl - 0.14, 1.1]] },
    { side: [[bp - 0.05, 0.28], [bp - 0.05, 1.13]] },
    { side: [[bp - 0.1, 1.165], [ra + 0.5, 1.165]] },
    { side: [[ra + 0.52, 0.28], [ra + 0.5, 1.165]] },
    { side: [[bp - 0.1, 0.62], [ra - 0.6, 0.62]], wide: true },
    { top: [[cowl - 0.02, 0.0], [cowl, 0.55], [cowl + 0.06, 0.8]], mirror: true },
  ];
  s.handles = [[bp + 0.14, 1.07], [bp - 0.22, 1.07]];
  s.skirt = { paint: false, h: 0.09 };
  s.mirror = { z: cowl - 0.36, y: 1.3, size: 1.3, tall: true };
  s.interior = { seat: 0x34363a, rows: 1, seatZ: [bp + 0.22], seatX: 0.42, floor: 0.5, bulkhead: bp - 0.2 };
  s.exhaust = { x: [-0.6], y: 0.3, r: 0.035 };
  if (def.livery === 'ambulance') s.extras.police = { z: bp - 0.3, uv: 'ambulance' };   // procedural fallback of 'ambulans'
  if (def.livery === 'police') {                       // 'swat' armoured van: light bar, push bar, lettering, steel wheels
    s.extras.police = { z: bp - 0.3 };
    s.extras.pushbar = true;
    s.front[0].frame = 'black';
    s.wheel = WHEELS.police;
  }
  return s;
}

// ---------------------------------------------------------------------------------------------- truck (Kervan)
function truck(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const cabH = 2.52, cabR = 1.22;                       // cab-over-engine cab from cabR to F, cargo box behind
  const cowl = F - 0.09, header = F - 0.36;
  s.cowl = cowl; s.header = header; s.rearHeader = cabR + 0.02; s.rearBase = cabR;
  s.bodyRear = cabR;                                     // the lofted shell ends here (flat cab back)
  s.cabWidth = 2.24;
  s.bottom = [[cabR, 0.72], [fa - 0.75, 0.72], [fa + 0.62, 0.7], [F - 0.12, 0.6], [F, 0.64]];
  s.belt = [[cabR, 1.5], [F - 0.3, 1.5], [F - 0.1, 1.48], [F, 1.42]];
  s.deck = [[cabR, 1.52], [F - 0.3, 1.52], [F - 0.06, 1.49], [F, 1.4]];
  s.roof = [[cabR, cabH - 0.02], [cabR + 0.3, cabH], [header - 0.3, cabH], [header - 0.08, cabH - 0.03], [header + 0.05, cabH - 0.14], [cowl, 1.52]];
  s.plan = [[cabR, 1], [F, 0.985]];
  s.ledge = [[cabR, 0.03], [F, 0.03]];
  s.crown = [[cabR, 0.04], [header, 0.05], [cowl, 0.2]];
  const bp = fa - 0.12;
  s.upMap = [[cowl, cowl], [bp, bp], [bp - 0.12, bp - 0.12], [cabR, cabR]];
  s.stations = [cowl, header, bp, bp - 0.12, header + 0.05, header - 0.08, cabR + 0.3, cabR + 0.02, F - 0.2, header - 0.5];
  s.nC = 2;
  s.sideGlass = [[header - 0.02, bp]];
  s.topGlass = [[cowl, header]];
  s.tumble = 0.1; s.rc = 0.1; s.tuck = 0.03; s.lean = 0.015; s.hr = 0.03; s.wr = 0.07; s.tm = 0.5;
  s.archGap = 0.1; s.flare = 0.0; s.flareW = 0.1; s.cladding = true;
  s.nose = { len: 0.2, pow: 4.5, pivot: 1.1, lean: [[0.6, -0.03], [0.8, 0], [1.3, 0], [1.6, -0.01]] };
  s.tail = { len: 0.05, pow: 8, pivot: 1.0, lean: [[0, 0], [3, 0]], flat: true };
  s.bumperF = { top: [[0, 0.96], [45, 0.96], [80, 0.96]], paint: false, chin: 0.0 };
  s.bumperR = null;
  s.front = [
    { kind: 'grille', center: true, a: 30, y0: 1.02, y1: 1.4, yo: 1.38, tex: 'slats', frame: 'chrome', bars: 4 },
    { kind: 'head', a0: 28, a1: 50, y: [0.72, 0.72, 0.9, 0.9], drl: 'none', part: 'bumper' },
    { kind: 'fog', a0: 34, a1: 48, y0: 0.74, y1: 0.8, part: 'bumper', amber: true },
    { kind: 'intake', center: true, a: 22, y0: 0.7, y1: 0.9, tex: 'mesh', part: 'bumper' },
    { kind: 'plate', y: 0.99, part: 'bumper-above' },
  ];
  s.rear = [];
  s.box = { z0: R + 0.02, z1: cabR - 0.14, y0: 1.08, y1: def.height, w: def.width };
  s.seams = [
    { side: [[F - 0.2, 0.9], [F - 0.22, 1.47]] },
    { side: [[bp - 0.06, 0.95], [bp - 0.06, 1.47]] },
  ];
  s.handles = [[bp + 0.16, 1.38]];
  s.skirt = null;
  s.steps = true;
  s.mirror = { z: F - 0.2, y: 1.95, size: 1.6, tall: true, arm: 0.3 };
  s.interior = { seat: 0x2e3034, rows: 1, seatZ: [fa + 0.42], seatX: 0.62, floor: 1.05, high: true };
  s.exhaust = { x: [-0.8], y: 0.55, r: 0.06, side: true };
  s.visor = true;
  if (def.livery === 'fire') s.extras.police = { z: (cabR + header) / 2, uv: 'fire' };      // 'itfaiye': light bar + door panels
  return s;
}


// --------------------------------------------------------------------------- rear-engine pair (Akbaba RS / Akbaba Turbo)
// Teardrop roofline that runs from the windshield header in one falling curve over a shallow rear glass and the engine
// lid to a rounded tail; hood sits lower than the front fenders (round lamps on the fender fronts), wide rear haunches.
// 'rearcoupe' (RS): splitter, hood + fender-top vents, swan-neck double-element wing, centre exhausts, black diffuser.
// 'reargt' (Turbo): smooth bumpers, side intakes ahead of the rear wheels, full-width light bar, active spoiler
// (lift light id: rises with speed, see vehicleModels.js), outboard exhausts.
function rearEngine(def) {
  const s = base(def);
  const { F, R, fa, ra } = s;
  const H = def.height;
  const gt = def.body === 'reargt';
  const cowl = fa - 0.52, header = cowl - 0.74, rearHeader = -0.58, rearBase = ra - 0.28;
  s.cowl = cowl; s.header = header; s.rearHeader = rearHeader; s.rearBase = rearBase;
  s.bottom = [[R, 0.34], [R + 0.22, 0.2], [ra - 0.45, 0.14], [fa + 0.45, 0.13], [F - 0.22, gt ? 0.15 : 0.13], [F, gt ? 0.22 : 0.19]];
  s.belt = [[R, 0.76], [R + 0.18, 0.86], [ra - 0.2, 0.935], [ra + 0.3, 0.915], [ra + 0.85, 0.84], [0, 0.815], [cowl, 0.805], [fa, 0.8], [F - 0.32, 0.735], [F, 0.56]];
  s.deck = [[R, 0.76], [R + 0.06, 0.83], [R + 0.22, 0.885], [rearBase, 0.975], [ra, 0.96], [0, 0.85], [cowl, 0.845], [fa, 0.725], [F - 0.45, 0.665], [F - 0.12, 0.56], [F, 0.49]];
  s.roof = [[rearBase, 0.975], [rearBase + 0.3, 1.06], [rearHeader - 0.05, H - 0.07], [rearHeader + 0.25, H - 0.018], [header - 0.3, H], [header - 0.05, H - 0.012], [header + 0.1, H - 0.06], [cowl, 0.845]];
  s.plan = [[R, 0.9], [R + 0.35, 0.98], [ra, 1], [ra + 0.55, 0.985], [0, 0.93], [fa - 0.3, 0.95], [fa, 0.975], [F - 0.3, 0.93], [F, 0.8]];
  s.ledge = [[rearBase, 0.22], [ra, 0.2], [ra + 0.5, 0.12], [0, 0.06], [cowl, 0.04]];
  s.crown = [[rearBase, 0.32], [rearHeader, 0.2], [header, 0.18], [cowl, 0.4]];
  const qz = -1.0;                                     // rear end of the side glass (lower station)
  s.upMap = [[cowl, cowl], [qz, -0.56], [qz - 0.2, -0.86], [rearBase, rearBase]];
  s.stations = [cowl, header, qz, qz - 0.2, rearBase, R + 0.2, (cowl + header) / 2, F - 0.45, cowl + 0.5, -0.4, ra + 0.55, F - 0.2];
  s.sideGlass = [[cowl - 0.03, qz]];
  s.topGlass = [[cowl, header], [rearHeader - 0.06, rearBase + 0.03]];
  s.tumble = 0.56; s.rc = 0.055; s.tuck = 0.085; s.lean = 0.04; s.hr = 0.045; s.wr = 0.1; s.valley0 = 0.3; s.tm = 0.4; s.roofMinW = 0.32;
  s.archGap = 0.04; s.flare = gt ? 0.03 : 0.036; s.flareW = 0.2;
  s.nose = { len: 0.55, pow: 2.2, pivot: 0.95, lean: [[0.14, -0.07], [0.3, 0], [0.42, 0], [0.55, -0.06], [0.75, -0.16]] };
  s.tail = { len: 0.5, pow: 2.3, pivot: 0.95, lean: [[0.2, 0.07], [0.38, 0.01], [0.56, 0], [0.8, 0.09]] };
  s.bumperF = { top: [[0, 0.36], [35, 0.36], [60, 0.4], [75, 0.44]], paint: true, chin: gt ? 0.035 : 0.05 };
  s.bumperR = gt ? { top: [[0, 0.5], [45, 0.5], [75, 0.53]], paint: true, chin: 0.03 } : { top: [[0, 0.46], [45, 0.46], [75, 0.5]], paint: false, gloss: true, chin: 0.03 };
  s.front = [
    { kind: 'round', a: [44], y: 0.575, r: 0.1, ring: true },
    { kind: 'intake', center: true, a: gt ? 12 : 15, y0: 0.18, y1: gt ? 0.3 : 0.33, tex: 'mesh', part: 'bumper', frame: 'black' },
    { kind: 'intake', a0: 22, a1: 46, y0: 0.18, y1: gt ? 0.34 : 0.37, tex: gt ? 'slats' : 'mesh', part: 'bumper', frame: 'black' },
    { kind: 'fog', a0: 27, a1: 47, y0: 0.385, y1: 0.405, part: 'bumper', amber: true },
    { kind: 'plate', y: 0.375, part: 'bumper', small: true },
  ];
  s.rear = gt ? [
    { kind: 'tailbar', center: true, a: 62, y0: 0.705, y1: 0.74, tail: true, wrap: true },
    { kind: 'panel', center: true, a: 22, y0: 0.755, y1: 0.8, tex: 'slats' },
    { kind: 'plate', y: 0.6 },
    { kind: 'diffuser', center: true, a: 40, y0: 0.2, y1: 0.4, part: 'bumper', fins: 4 },
  ] : [
    { kind: 'tailbar', center: true, a: 63, y0: 0.705, y1: 0.73, tail: true, wrap: true },
    { kind: 'panel', center: true, a: 26, y0: 0.6, y1: 0.68, tex: 'mesh' },
    { kind: 'plate', y: 0.56 },
    { kind: 'diffuser', center: true, a: 50, y0: 0.18, y1: 0.44, part: 'bumper', fins: 6 },
  ];
  s.chmsl = { top: true };
  s.spoiler = gt
    ? { kind: 'active', z: R + 0.3, h: 0.012, w: 0.7, len: 0.26 }
    : { kind: 'wing', swan: true, z: R + 0.22, h: 0.3, w: 0.9, chord: 0.3 };
  if (gt) s.sideIntake = { z0: ra + 0.86, z1: ra + 0.44, y0: 0.6, y1: 0.78 };
  else {
    s.splitter = { depth: 0.03, w: 0.64 };
    s.hoodVents = [
      { x0: 0.08, x1: 0.3, z0: F - 0.42, z1: F - 0.75 },             // twin hood nostrils
      { x0: 0.6, x1: 0.78, z0: fa + 0.12, z1: fa - 0.2 },            // fender-top louvres over the front wheels
    ];
  }
  s.seams = [
    { side: [[cowl + 0.18, 0.2], [cowl + 0.16, 0.76]] },
    { side: [[qz + 0.12, 0.2], [qz + 0.08, 0.5], [qz + 0.02, 0.8]] },
    { top: [[cowl - 0.02, 0.0], [cowl + 0.02, 0.44], [cowl + 0.12, 0.66]], mirror: true },
  ];
  s.handles = [[qz + 0.22, 0.78]];
  s.skirt = { paint: false, h: 0.07, gloss: true };
  s.mirror = { z: cowl - 0.2, y: 0.88, size: 0.85, stalk: 0.08 };
  s.interior = { seat: gt ? 0x6b4a33 : 0x1d1e21, rows: 1, seatZ: [-0.32], seatX: 0.37, floor: 0.22 };
  s.exhaust = gt ? { x: [-0.5, -0.38, 0.38, 0.5], y: 0.3, r: 0.042 } : { x: [-0.09, 0.09], y: 0.34, r: 0.05 };
  s.engine = 'rear'; s.engineZ = R + 0.55;
  return s;
}

const BUILDERS = { rearcoupe: rearEngine, reargt: rearEngine, hatch, sedan, coupe, muscle, super: superCar, suv, pickup, van, truck };

/** @returns {object} style spec for a vehicle def (fresh object every call). */
export function getStyle(def) {
  return (BUILDERS[def.body] || sedan)(def);
}
