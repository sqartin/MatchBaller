// armorModel — procedural model of the police 'tank' (VEHICLE_DEFS.tank, body 'tank'): a tracked armoured vehicle with a
// rotating turret. buildTankModel(def, opts) returns the VehicleModel interface of entities/vehicleModels.js
// (group, wheels[FL, FR, RL, RR] {pivot, spin}, anchors, setLights, setColor, setDamage, setLOD, dispose) plus:
//   turret   Object3D (rotation.y = turret yaw relative to the hull, written by ai/armor.js)
//   gun      Object3D child of turret (rotation.x = elevation, negative = up)
//   muzzle   Vector3 in gun space (barrel tip)
// The four physics wheels are the end road wheels inside the tracks; the middle road wheels copy their spin.
// Geometry is built once and shared; per instance only the paint material is unique. ~9 draw calls (LOD0), 4 (LOD1).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let shared = null;

function colorize(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function clean(g) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}
/** Side profile (z, y) points extruded across x (centred). */
function prism(pts, width) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
  // shape x → z, shape y → y, extrude z → x
  g.rotateY(-Math.PI / 2);          // shape x → +z, extrusion → −x
  g.translate(width / 2, 0, 0);
  return g;
}
function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function cyl(r0, r1, h, seg, x, y, z, axis) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function buildShared(def) {
  const L = def.length, W = def.width, F = L / 2, R = -F;
  const trackW = 0.56, tx = W / 2 - trackW / 2, hullW = W - trackW * 2 + 0.06;
  // --- paint parts (multiplied by the instance colour)
  const paint = [];
  paint.push(prism([[R + 0.05, 0.55], [F - 0.55, 0.55], [F, 0.95], [F - 1.25, 1.42], [R + 0.25, 1.42], [R, 1.2]], hullW));
  // fenders over the tracks + side skirts
  for (const sx of [1, -1]) {
    paint.push(box(trackW + 0.08, 0.06, L - 0.3, sx * tx, 1.2, -0.05));
    paint.push(prism([[R + 0.35, 0.72], [F - 0.55, 0.72], [F - 0.2, 1.17], [R + 0.15, 1.17]], 0.05).translate(sx * (W / 2 + 0.02), 0, 0));
  }
  paint.push(box(hullW * 0.9, 0.18, 0.5, 0, 1.5, R + 0.45));                     // engine deck grille block
  const paintGeo = mergeGeometries(paint.map((g) => colorize(clean(g), 0xffffff)));
  // --- fixed-colour parts: tracks, wheels hubs, stripes, details
  const fixed = [];
  const rub = 0x1a1b1c, steel = 0x3c3f42, white = 0xe8eaec;
  for (const sx of [1, -1]) {
    const s = new THREE.Shape(), r = 0.45, a = R + 0.45, b = F - 0.5, top = 1.15, bot = 0.0;
    s.moveTo(a, bot); s.lineTo(b - 0.15, bot); s.quadraticCurveTo(b + r, bot + 0.05, b + r * 0.85, 0.62);
    s.lineTo(b + 0.15, top); s.lineTo(a - 0.05, top); s.quadraticCurveTo(a - r, top - 0.1, a - r * 0.9, 0.5); s.closePath();
    const outer = new THREE.ExtrudeGeometry(s, { depth: trackW, bevelEnabled: false });
    outer.rotateY(-Math.PI / 2); outer.translate(sx * tx + trackW / 2, 0, 0);
    fixed.push(colorize(clean(outer), rub));
    for (let k = 0; k < 14; k++) {      // track grousers on the ground run (read as links)
      const z = a + (b - a) * (k + 0.5) / 14;
      fixed.push(colorize(clean(box(trackW + 0.02, 0.05, 0.12, sx * tx, 0.02, z)), steel));
    }
    // white police band along the skirt
    fixed.push(colorize(clean(box(0.02, 0.12, L - 1.4, sx * (W / 2 + 0.05), 0.98, -0.1)), white));
  }
  fixed.push(colorize(clean(box(hullW * 0.86, 0.1, 0.06, 0, 1.0, F - 0.06)), steel));      // bumper bar
  for (const sx of [1, -1]) fixed.push(colorize(clean(cyl(0.08, 0.08, 0.6, 8, sx * 0.55, 1.05, R + 0.02, 'z')), steel));   // tow hooks / exhaust boxes
  const fixedGeo = mergeGeometries(fixed);
  // --- road wheel (spins about x)
  const wheelGeo = colorize(clean(mergeGeometries([
    clean(cyl(0.36, 0.36, 0.42, 14, 0, 0, 0, 'x')),
    clean(cyl(0.16, 0.16, 0.46, 8, 0, 0, 0, 'x')),
  ])), steel);
  // --- turret (origin = turret ring centre on the hull roof)
  const tp = [[-1.5, 0], [1.05, 0], [1.25, 0.28], [0.95, 0.62], [-1.2, 0.62], [-1.6, 0.35]];
  const turretPaint = [prism(tp, 2.0)];
  for (const sx of [1, -1]) turretPaint.push(prism([[-1.3, 0.02], [0.9, 0.02], [0.75, 0.58], [-1.1, 0.58]], 0.2).translate(sx * 1.06, 0, 0));
  turretPaint.push(cyl(0.34, 0.38, 0.26, 12, 0.45, 0.74, -0.45));                       // commander cupola
  const turretGeo = mergeGeometries(turretPaint.map((g) => colorize(clean(g), 0xffffff)));
  const turretFixed = mergeGeometries([
    colorize(clean(box(1.0, 0.14, 0.32, 0, 0.7, -0.1)), 0x101215),                       // light bar base
    colorize(clean(cyl(0.025, 0.025, 1.2, 5, -0.6, 1.1, -1.2)), steel),                   // antenna
    colorize(clean(box(0.36, 0.3, 0.5, 0, 0.32, 1.25)), steel),                           // mantlet
  ]);
  // --- gun (origin = trunnion, barrel along +z)
  const gunGeo = colorize(clean(mergeGeometries([
    clean(cyl(0.12, 0.1, 3.4, 10, 0, 0, 1.9, 'z')),
    clean(cyl(0.16, 0.16, 0.36, 10, 0, 0, 3.55, 'z')),                                     // muzzle brake
    clean(cyl(0.15, 0.15, 0.7, 10, 0, 0, 0.55, 'z')),                                      // fume extractor
  ])), 0x2c3034);
  // --- lights
  const lamp = box(0.22, 0.12, 0.05, 0, 0, 0);
  const sirenR = box(0.36, 0.12, 0.22, 0.24, 0.83, -0.1), sirenB = box(0.36, 0.12, 0.22, -0.24, 0.83, -0.1);
  const unitBlob = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  // far LOD: hull + tracks + turret in one coloured mesh
  const farGeo = mergeGeometries([
    colorize(clean(prism([[R + 0.05, 0.1], [F - 0.4, 0.1], [F, 0.9], [F - 1.25, 1.42], [R + 0.25, 1.42], [R, 1.2]], W)), 0x2a3038),
    colorize(clean(prism(tp, 2.0).translate(0, 1.42, -0.3)), 0x2a3038),
    colorize(clean(cyl(0.11, 0.11, 3.4, 6, 0, 1.75, 1.8, 'z')), 0x22262a),
  ]);
  const mats = {
    fixed: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.25 }),
    gun: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.6 }),
    far: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.2 }),
    blob: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  const wheelZ = [-1.55, -0.52, 0.52, 1.55].map((k) => k * (def.wheelBase / 3.1));
  return { paintGeo, fixedGeo, wheelGeo, turretGeo, turretFixed, gunGeo, lamp, sirenR, sirenB, unitBlob, farGeo, mats, tx, wheelZ };
}

/** @returns VehicleModel (see entities/vehicleModels.js) + { turret, gun, muzzle } */
export function buildTankModel(def, opts = {}) {
  if (!shared) shared = buildShared(def);
  const S = shared;
  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;
  let colorHex = typeof opts.color === 'number' ? opts.color : 0x2c3542;
  let damage = 0, lod = 0, disposed = false;
  const paintMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: colorHex, roughness: 0.62, metalness: 0.35 });
  const turretMat = paintMat;
  const headMat = new THREE.MeshBasicMaterial({ color: 0x333333 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x220000 });
  const redMat = new THREE.MeshBasicMaterial({ color: 0x300000 });
  const blueMat = new THREE.MeshBasicMaterial({ color: 0x000830 });

  const hull = new THREE.Mesh(S.paintGeo, paintMat); hull.castShadow = true; hull.receiveShadow = true;
  const fixed = new THREE.Mesh(S.fixedGeo, S.mats.fixed); fixed.castShadow = true; fixed.receiveShadow = true;
  const far = new THREE.Mesh(S.farGeo, S.mats.far); far.visible = false; far.castShadow = true;
  group.add(hull, fixed, far);

  // physics wheels = the end road wheels (FL, FR, RL, RR)
  const wheels = [], spins = [], wheelMeshes = [];
  const zF = S.wheelZ[3], zR = S.wheelZ[0];
  for (const [sx, z] of [[1, zF], [-1, zF], [1, zR], [-1, zR]]) {
    const pivot = new THREE.Object3D(); pivot.position.set(sx * S.tx, def.wheelRadius, z);
    const spin = new THREE.Object3D();
    const m = new THREE.Mesh(S.wheelGeo, S.mats.fixed); spin.add(m);
    pivot.add(spin); group.add(pivot);
    wheels.push({ pivot, spin }); wheelMeshes.push(m);
  }
  for (const sx of [1, -1]) for (const z of [S.wheelZ[1], S.wheelZ[2]]) {      // middle road wheels copy the spin
    const s = new THREE.Object3D(); s.position.set(sx * S.tx, def.wheelRadius, z);
    const m = new THREE.Mesh(S.wheelGeo, S.mats.fixed); s.add(m); group.add(s); spins.push(s); wheelMeshes.push(m);
  }

  // turret + gun
  const turret = new THREE.Object3D(); turret.position.set(0, 1.42, -0.3);
  const tMesh = new THREE.Mesh(S.turretGeo, turretMat); tMesh.castShadow = true; tMesh.receiveShadow = true;
  const tFix = new THREE.Mesh(S.turretFixed, S.mats.fixed); tFix.castShadow = true;
  const sR = new THREE.Mesh(S.sirenR, redMat), sB = new THREE.Mesh(S.sirenB, blueMat);
  turret.add(tMesh, tFix, sR, sB);
  const gun = new THREE.Object3D(); gun.position.set(0, 0.34, 1.2);
  const gMesh = new THREE.Mesh(S.gunGeo, S.mats.gun); gMesh.castShadow = true;
  gun.add(gMesh); turret.add(gun);
  group.add(turret);
  const muzzle = new THREE.Vector3(0, 0, 3.75);

  // lamps
  const F = def.length / 2, R = -F;
  const lamps = [];
  for (const sx of [1, -1]) {
    const h = new THREE.Mesh(S.lamp, headMat); h.position.set(sx * 0.75, 1.0, F - 0.32); h.rotation.x = -0.5; group.add(h); lamps.push(h);
    const t = new THREE.Mesh(S.lamp, tailMat); t.position.set(sx * 0.8, 1.15, R - 0.01); group.add(t); lamps.push(t);
  }
  const blob = new THREE.Mesh(S.unitBlob, S.mats.blob);
  blob.scale.set(def.width * 1.15, 1, def.length * 1.08); blob.position.y = 0.03; blob.renderOrder = 1;
  group.add(blob);

  const anchors = {
    headlights: [new THREE.Vector3(0.75, 1.0, F - 0.3), new THREE.Vector3(-0.75, 1.0, F - 0.3)],
    taillights: [new THREE.Vector3(0.8, 1.15, R), new THREE.Vector3(-0.8, 1.15, R)],
    exhaust: [new THREE.Vector3(0.55, 1.05, R - 0.1), new THREE.Vector3(-0.55, 1.05, R - 0.1)],
    engine: new THREE.Vector3(0, 1.5, R + 0.8),
    siren: new THREE.Vector3(0, 2.3, -0.4),
  };
  const _c = new THREE.Color();
  const repaint = () => {
    _c.setHex(colorHex);
    const k = 1 - damage * 0.75;
    paintMat.color.setRGB(_c.r * k, _c.g * k, _c.b * k);
  };
  repaint();

  const model = {
    group, wheels, anchors, type: def.id, lod: 0, turret, gun, muzzle,
    setLights(s) {
      if (disposed || !s) return;
      const alive = damage < 1;
      const head = alive ? Math.min(1, Math.max(0, +s.head || 0)) : 0, brake = alive ? Math.min(1, Math.max(0, +s.brake || 0)) : 0;
      headMat.color.setScalar(0.2 + head * 2.6);
      tailMat.color.setRGB(0.15 + head * 0.5 + brake * 2.4, 0, 0);
      if (s.siren && alive) {
        const t = (+s.time || 0) * 1.9, ph = t - Math.floor(t), fl = (ph % 0.5) * 2;
        const on = fl < 0.22 || (fl > 0.34 && fl < 0.56) ? 1 : 0.05;
        redMat.color.setRGB(ph < 0.5 ? on * 4 : 0.2, 0, 0);
        blueMat.color.setRGB(0, ph < 0.5 ? 0.02 : on * 0.6, ph < 0.5 ? 0.2 : on * 4);
      } else { redMat.color.setRGB(0.2, 0, 0); blueMat.color.setRGB(0, 0.02, 0.2); }
      const r = wheels[0].spin.rotation.x;
      for (let i = 0; i < spins.length; i++) spins[i].rotation.x = r;
    },
    setColor(hex) {
      if (disposed || typeof hex !== 'number') return;
      colorHex = hex; repaint();
    },
    setDamage(d) {
      if (disposed) return;
      damage = d > 0 ? (d < 1 ? d : 1) : 0;
      repaint();
    },
    setLOD(level) {
      level = level ? 1 : 0;
      if (disposed || level === lod) return;
      lod = level; model.lod = level;
      const near = level === 0;
      hull.visible = near; fixed.visible = near; turret.visible = near;
      for (let i = 0; i < wheelMeshes.length; i++) wheelMeshes[i].visible = near;
      for (let i = 0; i < lamps.length; i++) lamps[i].visible = near;
      far.visible = !near;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      paintMat.dispose(); headMat.dispose(); tailMat.dispose(); redMat.dispose(); blueMat.dispose();
      if (group.parent) group.parent.remove(group);
    },
  };
  return model;
}
