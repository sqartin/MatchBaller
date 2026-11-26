// Vehicle catalogue: geometry dimensions + headline stats. FROZEN CONTRACT shared by
// entities/vehicleModels.js (mesh), entities/vehiclePhysics.js (handling) and AI / missions.
// All brand / model names are fictional. Units: meters, kg, km/h.
// Local frame: +Z forward, +Y up, +X left. Origin = center of the wheelbase on the ground plane (y = 0 is the road).
// Optional fields (added with the downloaded models / two-wheelers / boats):
//   glb        id of a packed model in assets/models/vehicles (tools/pack-vehicles.mjs / tools/pack-cars.mjs —
//              textured traffic cars: sardalya, taksi, meltem, bozkir, yoruk, otobus; vehicleModelExtra.js). The
//              lofted `body` style stays the fallback when the pack is not available.
//   kind       'bike' (two-wheeler: the raycast sim runs on a narrow virtual track kept upright, the model leans into
//              turns, the rider falls off in a hard crash) | 'boat' (entities/boatPhysics.js: buoyancy, planing; origin =
//              keel bottom instead of the road) | undefined (car)
//   riderPose  characterAnim pose of the driver / passengers instead of 'drive' / 'passenger' (bikes, jet ski)
//   helmet     traffic / ambient riders get a helmet (bikes)
//   pedal      bicycles (kind 'bike', bodies citybike / bmx / mtb: entities/vehicleModelBicycle.js, gameplay/gearBicycle.js):
//              no engine sound / exhaust / radio, pedalling rider pose; throwSpeed = impact (m/s) that throws the rider
//              off (default 8.5); offroad = keeps its pace on dirt / grass (MTB)
export const VEHICLE_DEFS = Object.freeze({
  hatch:  { id: 'hatch',  name: 'Sardalya',   body: 'hatch',  glb: 'sardalya', livery: null, length: 4.00, width: 1.74, height: 1.55, wheelBase: 2.52, track: 1.54, wheelRadius: 0.32, wheelWidth: 0.21, mass: 1100, topSpeed: 165, accel: 0.55, drive: 'fwd', grip: 0.95, seats: 4, trafficWeight: 5 },
  sedan:  { id: 'sedan',  name: 'Meltem',     body: 'sedan',  glb: 'meltem', livery: null, length: 4.69, width: 1.85, height: 1.46, wheelBase: 2.92, track: 1.60, wheelRadius: 0.36, wheelWidth: 0.235, mass: 1400, topSpeed: 185, accel: 0.60, drive: 'fwd', grip: 1.00, seats: 4, trafficWeight: 6 },
  taxi:   { id: 'taxi',   name: 'Meltem Taksi', body: 'sedan', glb: 'taksi', livery: 'taxi', length: 4.54, width: 1.76, height: 1.51, wheelBase: 2.82, track: 1.50, wheelRadius: 0.30, wheelWidth: 0.21, mass: 1450, topSpeed: 180, accel: 0.60, drive: 'fwd', grip: 1.00, seats: 4, trafficWeight: 3 },
  police: { id: 'police', name: 'Emniyet Meltem', body: 'sedan', glb: 'meltem', livery: 'police', length: 4.69, width: 1.85, height: 1.46, wheelBase: 2.92, track: 1.60, wheelRadius: 0.36, wheelWidth: 0.235, mass: 1550, topSpeed: 215, accel: 0.80, drive: 'rwd', grip: 1.10, seats: 4, trafficWeight: 0 },
  sport:  { id: 'sport',  name: 'Poyraz GT',  body: 'coupe',  livery: null,     length: 4.40, width: 1.90, height: 1.25, wheelBase: 2.60, track: 1.62, wheelRadius: 0.33, wheelWidth: 0.26, mass: 1350, topSpeed: 260, accel: 0.90, drive: 'rwd', grip: 1.15, seats: 2, trafficWeight: 1.5 },
  muscle: { id: 'muscle', name: 'Karayel',    body: 'muscle', livery: null,     length: 4.85, width: 1.92, height: 1.35, wheelBase: 2.85, track: 1.60, wheelRadius: 0.35, wheelWidth: 0.27, mass: 1650, topSpeed: 230, accel: 0.85, drive: 'rwd', grip: 1.00, seats: 2, trafficWeight: 1.5 },
  super:  { id: 'super',  name: 'Fırtına',    body: 'super',  glb: 'firtina', livery: null, length: 4.52, width: 1.95, height: 1.22, wheelBase: 2.65, track: 1.68, wheelRadius: 0.36, wheelWidth: 0.27, mass: 1450, topSpeed: 310, accel: 1.00, drive: 'awd', grip: 1.25, seats: 2, trafficWeight: 0.4 },
  suv:    { id: 'suv',    name: 'Bozkır',     body: 'suv',    glb: 'bozkir', livery: null, length: 4.82, width: 2.06, height: 2.07, wheelBase: 3.23, track: 1.92, wheelRadius: 0.45, wheelWidth: 0.31, mass: 2000, topSpeed: 180, accel: 0.60, drive: 'awd', grip: 1.00, seats: 4, trafficWeight: 4 },
  pickup: { id: 'pickup', name: 'Yörük',      body: 'pickup', glb: 'yoruk', livery: null, length: 5.66, width: 2.02, height: 1.87, wheelBase: 3.55, track: 1.84, wheelRadius: 0.42, wheelWidth: 0.29, mass: 2100, topSpeed: 165, accel: 0.55, drive: 'rwd', grip: 0.95, seats: 2, trafficWeight: 3 },
  van:    { id: 'van',    name: 'Hamal',      body: 'van',    glb: 'hamal', livery: null, length: 7.00, width: 2.00, height: 2.67, wheelBase: 4.33, track: 1.72, wheelRadius: 0.38, wheelWidth: 0.24, mass: 2900, topSpeed: 150, accel: 0.45, drive: 'fwd', grip: 0.90, seats: 2, trafficWeight: 3 },
  truck:  { id: 'truck',  name: 'Kervan',     body: 'truck',  livery: null,     length: 6.80, width: 2.30, height: 3.00, wheelBase: 4.00, track: 1.90, wheelRadius: 0.45, wheelWidth: 0.30, mass: 5000, topSpeed: 120, accel: 0.35, drive: 'rwd', grip: 0.85, seats: 2, trafficWeight: 1.5 },
  // rear-engine family (rare in traffic): track-focused coupe with a swan-neck wing, and the AWD grand tourer with an active spoiler
  akbaba_rs:    { id: 'akbaba_rs',    name: 'Akbaba RS',    body: 'rearcoupe', livery: null, length: 4.57, width: 1.92, height: 1.32, wheelBase: 2.46, track: 1.62, wheelRadius: 0.34, wheelWidth: 0.30, mass: 1450, topSpeed: 296, accel: 1.0, drive: 'rwd', grip: 1.28, seats: 2, trafficWeight: 0.25 },
  akbaba_turbo: { id: 'akbaba_turbo', name: 'Akbaba Turbo', body: 'reargt',    livery: null, length: 4.54, width: 1.90, height: 1.30, wheelBase: 2.45, track: 1.62, wheelRadius: 0.34, wheelWidth: 0.29, mass: 1640, topSpeed: 330, accel: 1.05, drive: 'awd', grip: 1.22, seats: 2, trafficWeight: 0.25 },
  // police response vehicles (wanted levels 4–5; trafficWeight 0 = never in civilian traffic) — added by the police module
  police_suv: { id: 'police_suv', name: 'Emniyet Bozkır', body: 'suv', glb: 'bozkir', livery: 'police', length: 4.82, width: 2.06, height: 2.07, wheelBase: 3.23, track: 1.92, wheelRadius: 0.45, wheelWidth: 0.31, mass: 2150, topSpeed: 200, accel: 0.72, drive: 'awd', grip: 1.05, seats: 4, trafficWeight: 0 },
  swat:   { id: 'swat',   name: 'Özel Harekat Zırhlısı', body: 'van', glb: 'hamal', livery: 'police', length: 7.00, width: 2.00, height: 2.67, wheelBase: 4.33, track: 1.72, wheelRadius: 0.38, wheelWidth: 0.24, mass: 3600, topSpeed: 165, accel: 0.55, drive: 'awd', grip: 0.95, seats: 4, trafficWeight: 0 },
  // job vehicles (gameplay/jobs.js: paramedic / firefighter jobs; trafficWeight 0 = parked at the hospitals / depots only).
  // 'ambulans' = the Hamal minibus pack with the ambulance livery (white, red band, AMBULANS lettering, red/blue bar);
  // 'itfaiye' = the procedural Kervan truck in fire-brigade red (İTFAİYE box + door lettering, light bar; jobs.js adds
  // the roof water cannon at runtime).
  ambulans: { id: 'ambulans', name: 'Ambulans', body: 'van', glb: 'hamal', livery: 'ambulance', length: 7.00, width: 2.00, height: 2.67, wheelBase: 4.33, track: 1.72, wheelRadius: 0.38, wheelWidth: 0.24, mass: 2900, topSpeed: 150, accel: 0.45, drive: 'fwd', grip: 0.90, seats: 4, trafficWeight: 0 },
  itfaiye:  { id: 'itfaiye',  name: 'İtfaiye Aracı', body: 'truck', livery: 'fire', length: 6.80, width: 2.30, height: 3.00, wheelBase: 4.00, track: 1.90, wheelRadius: 0.45, wheelWidth: 0.30, mass: 5000, topSpeed: 120, accel: 0.35, drive: 'rwd', grip: 0.85, seats: 2, trafficWeight: 0 },
  // city bus (gazebo "Bus", CC-BY 3.0, textured pack): not in random traffic (12 m), spawned by missions / the dev menu
  otobus: { id: 'otobus', name: 'Belediye Otobüsü', body: 'van', glb: 'otobus', livery: null, length: 12.0, width: 2.55, height: 3.55, wheelBase: 5.77, track: 2.09, wheelRadius: 0.57, wheelWidth: 0.33, mass: 11000, topSpeed: 95, accel: 0.3, drive: 'rwd', grip: 0.85, seats: 2, trafficWeight: 0 },
  // downloaded model (Khronos "CarConcept", CC-BY 4.0, rebadged): electric grand tourer, rare in traffic
  yildirim: { id: 'yildirim', name: 'Yıldırım EV', body: 'super', glb: 'yildirim', livery: null, length: 4.36, width: 2.20, height: 1.15, wheelBase: 2.80, track: 1.96, wheelRadius: 0.385, wheelWidth: 0.28, mass: 1750, topSpeed: 280, accel: 1.05, drive: 'awd', grip: 1.24, seats: 2, trafficWeight: 0.35 },
  // two-wheelers (kind 'bike'): `track` is the virtual outrigger track of the raycast sim, the wheels are drawn in line
  kartal: { id: 'kartal', name: 'Kartal 600', kind: 'bike', body: 'bike', glb: 'kartal', riderPose: 'ride', helmet: true, livery: null, length: 2.08, width: 0.80, height: 1.13, wheelBase: 1.455, track: 0.56, wheelRadius: 0.31, wheelWidth: 0.16, mass: 260, topSpeed: 215, accel: 0.95, drive: 'rwd', grip: 1.08, seats: 2, trafficWeight: 0.9 },
  serce:  { id: 'serce',  name: 'Serçe 125',  kind: 'bike', body: 'scooter', riderPose: 'drive', helmet: true, livery: null, length: 1.86, width: 0.72, height: 1.22, wheelBase: 1.30, track: 0.5, wheelRadius: 0.25, wheelWidth: 0.12, mass: 150, topSpeed: 105, accel: 0.42, drive: 'rwd', grip: 0.95, seats: 2, trafficWeight: 1.4 },
  // bicycles (pedal: true, gameplay/gearBicycle.js: pedalling, tap-to-pedal, bunny hop; parked at bike racks / dev menu)
  kumru:   { id: 'kumru',   name: 'Kumru Şehir Bisikleti', kind: 'bike', pedal: true, body: 'citybike', riderPose: 'ride', livery: null, length: 1.84, width: 0.64, height: 1.12, wheelBase: 1.1, track: 0.5, wheelRadius: 0.35, wheelWidth: 0.04, mass: 95, topSpeed: 36, accel: 0.3, drive: 'rwd', grip: 0.9, seats: 1, trafficWeight: 0, throwSpeed: 5.5 },
  cekirge: { id: 'cekirge', name: 'Çekirge BMX', kind: 'bike', pedal: true, body: 'bmx', riderPose: 'ride', livery: null, length: 1.5, width: 0.7, height: 1.0, wheelBase: 0.92, track: 0.5, wheelRadius: 0.255, wheelWidth: 0.056, mass: 85, topSpeed: 34, accel: 0.38, drive: 'rwd', grip: 0.95, seats: 1, trafficWeight: 0, throwSpeed: 6 },
  karaca:  { id: 'karaca',  name: 'Karaca Dağ Bisikleti', kind: 'bike', pedal: true, body: 'mtb', riderPose: 'ride', livery: null, length: 1.86, width: 0.8, height: 1.12, wheelBase: 1.12, track: 0.5, wheelRadius: 0.36, wheelWidth: 0.062, mass: 92, topSpeed: 40, accel: 0.34, drive: 'rwd', grip: 1.0, seats: 1, trafficWeight: 0, throwSpeed: 6, offroad: true },
  // boats (kind 'boat', never in road traffic; moored at the piers by vehicleMarina.js). Origin y = 0 is the keel.
  yunus:   { id: 'yunus',   name: 'Yunus Jet Ski', kind: 'boat', body: 'jetski', riderPose: 'ride', livery: null, length: 3.10, width: 1.18, height: 1.12, wheelBase: 2.0, track: 0.9, wheelRadius: 0.3, wheelWidth: 0.1, mass: 420, topSpeed: 100, accel: 0.95, drive: 'rwd', grip: 1, seats: 2, trafficWeight: 0, draft: 0.2 },
  lodos23: { id: 'lodos23', name: 'Lodos 23 Sürat Teknesi', kind: 'boat', body: 'speedboat', glb: 'lodos23', livery: null, length: 6.30, width: 2.28, height: 1.52, wheelBase: 4.0, track: 1.8, wheelRadius: 0.3, wheelWidth: 0.1, mass: 1400, topSpeed: 88, accel: 0.75, drive: 'rwd', grip: 1, seats: 4, trafficWeight: 0, draft: 0.32 },
  cektiri: { id: 'cektiri', name: 'Çektiri Balıkçı Kayığı', kind: 'boat', body: 'skiff', glb: 'cektiri', livery: null, length: 3.60, width: 1.25, height: 0.60, wheelBase: 2.4, track: 1.0, wheelRadius: 0.3, wheelWidth: 0.1, mass: 320, topSpeed: 32, accel: 0.4, drive: 'rwd', grip: 1, seats: 2, trafficWeight: 0, draft: 0.18 },
  tank:   { id: 'tank',   name: 'Kale Zırhlısı', body: 'tank', livery: 'police', length: 6.60, width: 3.00, height: 2.35, wheelBase: 4.20, track: 2.30, wheelRadius: 0.42, wheelWidth: 0.50, mass: 9000, topSpeed: 75, accel: 0.32, drive: 'awd', grip: 1.30, seats: 2, trafficWeight: 0 },
});
export const VEHICLE_IDS = Object.freeze(Object.keys(VEHICLE_DEFS));
