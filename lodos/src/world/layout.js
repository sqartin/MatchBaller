// İSTANBUL (Boğaz) — city layout data. generateLayout(seed = WORLD_SEED) → layout: pure, deterministic, JSON-able data
// plus a few pure query functions. No three.js, no DOM. Renderer, traffic, pedestrians, minimap, police and missions all
// read this object (navigation helpers live in world/nav.js: createNav(layout)).
//
// CONVENTIONS
//   Metres. North = −Z, East = +X, South = +Z, West = −X. Ground y = 0, sea level y = −0.5 (SEA_LEVEL), sea bed −4.
//   yaw = rotation about Y, yaw 0 faces +Z, forward = (sin yaw, cos yaw); yaw of a direction (dx, dz) = atan2(dx, dz).
//   Oriented rects (buildings, rect areas, decks): centre (x, z), w along local X = (cos yaw, −sin yaw), d along local
//   Z = (sin yaw, cos yaw). A building's FRONT (door side) is its local +Z face.
//   Right-hand traffic: for travel direction d the right side is (−d.z, d.x).
//   Ids are array indices: layout.nodes[id].id === id (same for edges, buildings, walk.nodes, walk.edges, parkingSpots, blocks).
//
// GEOGRAPHY (SQUARE: 7150 × 7150 m = 51.1 km², bounds x −3800…3350, z −3960…3190. The 7150 × 2500 m third map — z −1400…1100 —
//   with its core and every POI is unchanged; the 4th enlargement adds the northern Boğaz up to the Black Sea and the
//   Marmara with Büyükada and Pendik / Tuzla, see below. Before: 2.5× the 2850 × 2500 m second map.)
//   The Boğaz (strait, 340–600 m wide) runs north → south through the middle and opens into the Marmara in the south.
//   WEST = Avrupa Yakası: Sarıyer (north: wooded hills — Belgrad Ormanı, Emirgan / Maslak korusu —, villas, Rumeli
//   Hisarı fortress at the narrows) · Levent (business towers, NW) · Bebek · Şişli · Beşiktaş / Ortaköy (Ortaköy
//   Camii by the bridge, Dolmabahçe clock tower) · Beyoğlu (Galata Kulesi, old streets) · Kasımpaşa shipyards on the
//   Haliç inlet · the historic peninsula (Sultanahmet / Fatih: domed mosques with minarets, Kapalıçarşı, Ahırkapı
//   Feneri) · Yenikapı (west: Marmara shore, square, lot). The low Galata Köprüsü crosses the Haliç. Offshore in the
//   Marmara: three Adalar islands (scenery: woods + köşk houses, no road). EAST = Anadolu Yakası: Kandilli (north: woods,
//   villas, Anadolu Hisarı on the waterfront) · Beylerbeyi yalıları · Üsküdar (ferry pier = game start, Mihrimah Camii,
//   Kız Kulesi on an islet reached by a causeway) · Altunizade · Çamlıca (east: wooded hill loop road) · Haydarpaşa
//   container port · Hasanpaşa industry · Kadıköy (ferry pier, Altıyol roundabout, stadium) · Moda (beach, seaside park,
//   Kalamış marina) · Fenerbahçe (the point, park, lighthouse) · Caddebostan / Bostancı (Marmara coast road).
//   Expressway RING: "Çevre Yolu" (z = −440) crosses the BOĞAZ KÖPRÜSÜ, "Kuzey Otoyolu" (z = −1180) the FATIH SULTAN
//   MEHMET KÖPRÜSÜ (both suspension bridges, deck 24.5–27 m above the ground, ramps ≤ 5.6 % grade); the at-grade links
//   Hasdal Bağlantı Yolu (x = −1250) and Kavacık Bağlantı Yolu (x = 1200) close the loop; all four arms end in tunnels.
//   The two bridges are the only fixed links between the two sides. The Çamlıca TV tower stands on the eastern hills
//   outside the playable rectangle. Coastal drives: Rumeli Hisarı / Bebek / Çırağan / Kennedy Caddesi (European shore
//   and the Marmara), Anadolu Hisarı / Beylerbeyi Caddesi, Üsküdar Sahil Yolu, Caddebostan Sahil Yolu (Marmara);
//   winding hill roads: Hisarüstü Yolu, Emirgan Korusu Yolu, Kandilli Yolu, Çamlıca Tepesi Yolu. The ground is flat
//   (y = 0) everywhere except decks and the elevated bridges.
//   3rd ENLARGEMENT. WEST (Avrupa): Kemerburgaz woods (north of the Kuzey Otoyolu), Kağıthane (dense apartment blocks)
//   and Bayrampaşa (industry) between the two ring expressways, Eyüp (old town + Eyüp Sultan Camii) and Esenler (dense)
//   down to the D-100 Karayolu (z = 80), Zeytinburnu / Bakırköy on the Marmara, and Yeşilköy with LODOS HAVALİMANI in the
//   south-west corner (fenced airfield, 1250 m runway 09/27, taxiways, apron, terminal, control tower, hangars, cargo gate).
//   EAST (Anadolu): Çekmeköy hills + Alemdağ / Riva woods, Ümraniye (dense), Dudullu (industry), Ataşehir (business
//   towers), Maltepe / Kartal on the Marmara coast, and POYRAZ ASKERİ BÖLGESİ in the north-east (fenced military zone).
//   New expressways: D-100 Karayolu (west z = 80, east z = 300, tunnels at the map edges), Basın Ekspres Yolu (x = −2450),
//   Kuzey Marmara Yolu (x = 2450); the Çevre Yolu / Kuzey Otoyolu / Kennedy Caddesi (→ Florya Sahil Yolu) / Bağdat
//   Caddesi / Caddebostan Sahil Yolu (→ Maltepe / Kartal Sahil Yolu) run on to tunnels at the new edges.
//   4th ENLARGEMENT (square map; cheap ground: sea, forest, villages). NORTH: the Boğaz runs on north (wider, with bays) to the
//   Black Sea (Karadeniz, coast z ≈ −3220…−3470, open sea to the north edge); capes with Rumeli Feneri / Anadolu Feneri
//   lighthouses. Avrupa: Tarabya (yalı villas), Büyükdere (old town grid), Rumeli Kavağı, Kilyos (Black Sea beach) and
//   the Belgrad Ormanı forest inland; Anadolu: Beykoz (seaside town + grid), Anadolu Kavağı, Riva (beach) and the
//   Polonezköy forest. Sarıyer / Beykoz Sahil Yolu continue along the strait, round the capes and along the Black Sea
//   (Kilyos Sahil Yolu → tunnel at the west edge, Riva Sahil Yolu / Şile Yolu → tunnel at the east edge); Büyükdere and
//   Çamlıca Caddesi run north (no tunnels at z −1390 any more); forest roads (Bahçeköy, Kilyos, Zekeriyaköy, Polonezköy,
//   Riva Yolu) close loops with Kemerburgaz / Ömerli. SOUTH: the Marmara; Büyükada (big island, ring road, köşks, pine
//   wood) reached from Maltepe by the low Büyükada Köprüsü (deck, kind 'bridge'); at Kartal the Anatolian coast turns
//   south: Pendik (apartment grid) and Tuzla (industry, Tuzla Tersanesi quay + cranes) on Pendik / Tuzla Sahil Yolu
//   (ends at the shipyard barrier) and Pendik Caddesi (→ tunnel at the south edge). The expressway ring and both bridges
//   are unchanged. The outskirts of the 3rd enlargement got their own shops (burger / clothes / gun / hospital / police).
//   NO EMPTY CITY: generic buildings are spread evenly along the frontages of budget-limited districts, then grow back
//   into their blocks (deeper footprints); every vacant lot that is left in the paved districts becomes an area
//   (layoutFill.js: park / cep parkı / halı saha / meydan / pazar yeri / otopark / mezarlık / tır parkı / depolama /
//   hurda sahası) flagged `fill: true`.
//
// LAYOUT FIELDS
//   seed, name
//   bounds { minX, maxX, minZ, maxZ }      playable extent incl. the water; invisible walls go on this rectangle
//   districts [{ id, name, type, side }]  id = unique district KEY (levent, bebek, sisli, besiktas, ortakoy, beyoglu,
//       kasimpasa, fatih, sultanahmet, beylerbeyi, uskudar, altunizade, haydarpasa, hasanpasa, kadikoy, moda, sariyer,
//       yenikapi, adalar, kandilli, camlica, fenerbahce, bostanci, + kagithane, bayrampasa, eyup, esenler, zeytinburnu, bakirkoy,
//       yesilkoy (the airport), kemerburgaz, umraniye, dudullu, atasehir, maltepe, kartal, cekmekoy, askeri (the military zone),
//       + tarabya, buyukdere, rumelikavagi, belgrad, kilyos, beykoz, anadolukavagi, polonezkoy, riva, pendik, tuzla, buyukada);
//       type = one of the six legacy district TYPES merkez | eski_carsi | kordon | liman | sanayi | yamaclar that drive
//       look, traffic mix and pedestrians; side 'avrupa' | 'anadolu'.
//       NOTE: the `district` field of edges / buildings / blocks / pois and districtAt(x, z).id are the TYPE;
//       districtAt(x, z).key is the unique key (getMinimapData().blocks carry the key so district labels stay apart).
//   nodes [{ id, x, z, y, kind: 'junction'|'bend'|'end'|'roundabout', signal: bool, edges: [edge ids], radius, end }]
//       y = road surface height (0 at grade; > 0 on the elevated bridges and their ramps, which only have bends).
//       radius = half width of the widest road here (+2 at junctions): the junction box for AI and paving.
//       'roundabout' = node on the ring of Altıyol Meydanı. end: null | 'tunnel' | 'barrier' | 'culdesac' | 'pier' (kind 'end' only).
//   edges [{ id, a, b, ax, az, bx, bz, ya, yb, length, dirX, dirZ, yaw, kind, name, width, lanes, laneWidth, oneWay, median,
//            sidewalk, parking, speedLimit, district, rank, ring }]
//       Straight segment from node a to node b; (dirX, dirZ) unit a→b; ya / yb = surface height at a / b (linear in
//       between; length is the HORIZONTAL length). kind: 'expressway'|'avenue'|'boulevard'|'street'|'alley'|
//       'bridge'|'service'. width = kerb to kerb (m). lanes = lanes PER DIRECTION (one-way: total, travel a→b only).
//       median (m, 0 = none), sidewalk (m each side, 0 = none), parking: 'none'|'left'|'right'|'both' relative to a→b (a 2.2 m
//       strip at the kerb, inside width). speedLimit m/s. district = TYPE at the mid point. rank 1..5 (alley..expressway).
//       ring = true on the one-way roundabout carriageway (its pavement exists on the outer side only).
//       'bridge' = the low decks at sea level (Galata Köprüsü, Kız Kulesi Yolu); the suspension bridges are kind
//       'expressway' named "Boğaz Köprüsü" (ramps: "Çevre Yolu") and "Fatih Sultan Mehmet Köprüsü" (ramps: "Kuzey
//       Otoyolu") with ya / yb > 0.
//       One-way roads are the old-town alleys ("… Geçidi") and the ring; an alley segment that would trap traffic is two-way.
//       Lane centre lines (see nav.laneCenter): two-way: lane i (0 = next to the centre line / median) lies
//       median/2 + (i + 0.5)·laneWidth to the right of the travel direction; one-way: (i + 0.5 − lanes/2)·laneWidth, 0 = leftmost.
//       Road corridor (never touched by buildings) = width/2 + sidewalk on both sides.
//   bridges [{ id, name, type: 'suspension', ax, az, bx, bz, dirX, dirZ, length, width, half, z, xm, towers: [{ x, z }],
//            towerHeight, legOffset, mainSpan: [x0, x1], anchors: [x0, x1], profile: [[s, y]] }]
//       south → north: [0] = 'bogaz' (Boğaz Köprüsü, z = −440), [1] = 'fsm' (Fatih Sultan Mehmet Köprüsü, z = −1180).
//       The elevated corridor from the west ramp foot (a) to the east one (b): s = metres from a along (dirX, dirZ);
//       profile = piecewise-linear deck height (same stations as the road nodes). half = corridor half width where
//       heightAt returns the deck. Terrain builds deck / ramps / railings / piers, landmarks the towers and cables.
//   buildings [{ id, x, z, w, d, yaw, height, floors, style, roof, district, seed, poi }]   (1500–12000; towers in Levent + Ataşehir;
//       the vacant-lot fill appends its buildings — mahalle rows of apartments, çarşı shop rows, old-town house rows, sanayi
//       sitesi workshops, schools ('civic'), villas, village houses, warehouses, kiosks, barns — after every POI / airport /
//       base building, ≤ 3.8 × the generated ones (wave 3b "İstanbul havası", layoutFillKinds.pack))
//       style: 'tower'|'office'|'apartment'|'oldtown'|'hotel'|'villa'|'warehouse'|'workshop'|'shop'|'civic';
//       roof: 'flat'|'gable'|'hip' (ridge along local X); height = eaves height (m); seed = per-building int for variation;
//       poi = POI name this building houses, or null.
//   blocks [{ id, nodes: [node ids], points: [[x, z]], x, z, area, district }]   city blocks along road centre lines
//   areas [{ id, type, name, surface, shape, reserved, ... }]   type: 'beach'|'promenade'|'island'|'quay'|'container_yard'|
//       'parking'|'truck_park'|'plaza'|'park'|'stadium'|'scrapyard'|'tank_farm'|'garden'|'woods' (scenery forest: sparse trees,
//       no paths, no buildings unless reserved = false; terrain draws no underlay, the district ground is grass). shape 'rect' { x, z, w, d, yaw } | 'circle'
//       { x, z, radius } | 'poly' { points: [[x, z]], x, z }. surface = what surfaceAt returns there. Roads override areas.
//       Mosque courtyards are plazas named "… Avlusu". Fill areas carry a `kind` (dressing; see layoutFillKinds.js header):
//       park oyun|park|halisaha|site|piknik · plaza pazar|avlu|okul|cay|meydan · parking otopark|akaryakit · truck_park tir ·
//       container_yard depo · scrapyard hurda|tasocagi · garden mezarlik|tarla|zeytinlik|meyve|bahce · woods koru.
//       Added with the 3rd enlargement (pads are listed BEFORE their enclosing area, surfaceAt takes the first match):
//       'runway' | 'taxiway' | 'apron' (asphalt) and 'airfield' (grass, the fenced airside rect) of the airport;
//       'helipad' (sidewalk, circle) | 'motor_pool' (asphalt) | 'firing_range' (dirt) | 'parade_ground' (sidewalk) and
//       'military' (grass, shape 'poly' = the fence polygon; areas of type 'military' are the only polys surfaceAt tests).
//       The landmarks system draws these pads (terrain should leave them to the district ground). Vacant-lot fill areas
//       carry fill: true (ids 'fill_<n>', shape 'rect', yaw 0, reserved) — light props, no walk nodes, ≤ 12 lot bays.
//   airports [{ id, name, area, runway, taxiways, apron, terminal, tower, hangars, gates, parkingSpots, fence, fenceRuns,
//            gate, carPark }]   [0] = Lodos Havalimanı (fictional), all flat at y = 0:
//       runway { ax, az, bx, bz (centre line, threshold a → b), width 45, length, heading (yaw a → b), headingDeg (compass),
//                dirX, dirZ, surfaceY 0, name, thresholds: [{ end 'a'|'b', x, z, yaw (landing / take-off direction from that
//                end), number '09'|'27' }], markings { centreline, edgeLines, thresholdStripes, numbers, aimingPoints,
//                touchdown } (metres), edgeLights, approachLights: [{ end, x, z, bar }] }
//       FOR AIRCRAFT: take off from thresholds[0] (x, z, yaw) — the whole length is clear (no road, no building within
//       60 m of the edges); POI 'airport_runway_start' sits 60 m in from threshold a with yaw along the runway.
//       taxiways [{ ax, az, bx, bz, width }] · apron { x, z, w, d, yaw } · gates [{ id 'A1'…, x, z, yaw }] (terminal side) ·
//       parkingSpots [{ id, kind 'gate'|'apron'|'hangar', gate, x, z, yaw (nose), size (m) }] aircraft stands ·
//       terminal / hangars { building (id), x, z, w, d, door } · tower { x, z, height } · fence (closed polygon) ·
//       fenceRuns [{ ax, az, bx, bz }] (the fence minus the gate opening) · gate { x, z, yaw, width, name, road (edge id) }
//       (Kargo Kapısı: Kargo Yolu ends at a 'barrier' node just outside) · carPark (area 'lot_airport').
//   militaryBases [{ id, name, area, polygon, gate, spawnPoints, helipad, motorPool, range, parade, towers, crate,
//                    buildings, fenceRuns, signs, signText }]   [0] = Poyraz Askeri Bölgesi (fictional):
//       polygon [[x, z]] = the fence (entering it = trespassing; layout area type 'military' with the same points) ·
//       gate { x, z, yaw (heading INTO the base), width (opening), road (edge id of Askeri Bölge Yolu, ends in a
//       'barrier' node outside), barrier { x, z, yaw }, booth { x, z } } · spawnPoints [{ x, z, yaw, kind 'guard'|'patrol'|
//       'tower'|'vehicle'|'heli' }] (all inside) · helipad { x, z, radius } · motorPool { x, z, w, d, yaw, slots: [3 × { x, z,
//       yaw }] } · range { x, z, w, d, targets } · parade · towers [{ x, z, height }] (watchtower landmarks) · crate { x, z }
//       (weapons crate spot) · buildings [ids inside] · fenceRuns · signs [{ x, z, yaw (facing out) }] "ASKERİ BÖLGE — GİRİLMEZ".
//   decks [{ id, type: 'bridge'|'pier'|'jetty', name, x, z, w, d, yaw }]   flat platforms at y = 0 above the water
//       (galata_bridge, causeway, buyukada_bridge, ferry_pier / ferry_head (Üsküdar), kadikoy_*, besiktas_*, eminonu_*, jetty_*,
//       jetty_kizkulesi = the Kız Kulesi landing jetty)
//   landmarks [{ id, type, name, x, z, yaw, size, radius, w?, d?, y?, minarets?, dome? }]   type: 'mosque' (dome radius,
//       minaret count, court [w, d] local; w / d = world-aligned courtyard extent) | 'galata_tower' | 'maiden_tower' |
//       'bridge_tower' | 'bridge_anchor' (cable anchorages, clearance only; both carry bridge: 'bogaz' | 'fsm') | 'tv_tower'
//       (outside the bounds, on the hills) | 'fortress' (key 'rumeli' | 'anadolu'; w / d world-aligned extent)
//       | 'wind_turbine' (size = hub height, yaw = rotor facing; Black Sea plateau) | 'pylon' (power line: line, index —
//       wires span consecutive indices of one line; size = height) | small neighbourhood mosques (small: true, 1–2 minarets)
//       | 'lighthouse' | 'clock_tower' | 'crane' | 'oil_tank' | 'stadium' | 'fountain' | 'gate' (sign: 'airport' | 'military' |
//       undefined = port) | 'billboard' | 'bazaar' | 'control_tower' | 'watchtower'; the tv_tower now stands on the Çamlıca hill;
//       size = height (m), radius = footprint clearance (m), y = base height when not 0.
//   coast { seaLevel, seaBed, coastline: [[x, z]] (ANATOLIAN waterline, north → south to the Fenerbahçe point, then east
//           along the Marmara; land on the left of travel), euroCoastline: [[x, z]] (European waterline incl. the Haliç and
//           the Marmara coast, followed by the closed Adalar loops; land on the right of travel), island: [[x, z]] (Kız
//           Kulesi islet), adalar: [[[x, z]]] (the three Adalar polygons), buyukada: [[x, z]] (Büyükada, 4th enlargement),
//           water: [polygon] (islands not cut out) }
//       The Anatolian line now starts at the eastern edge on the Black Sea coast (west to the Anadolu Feneri cape) and
//       ends going south along the Pendik / Tuzla coast; the European line starts at the western edge on the Black Sea
//       coast (east to the Rumeli Feneri cape); its island loops are the Adalar + Büyükada.
//   boundary { walls: [[x, z]] (closed), hills: [[x, z]], portals: [{ node, type: 'tunnel'|'barrier', name, x, z, yaw (out of the city) }] }
//   pois [{ name, label (Turkish), type, x, z, yaw, district, edge, building }]   edge = road edge id the POI sits on (−1 for
//       hidden packages), building = id or −1. Driving POIs sit at the kerb (or in the lane for race grids / expressway
//       markers / the ferry pier) with yaw along the traffic. Names: ferry_pier (game start, Üsküdar), garage, safehouse,
//       hospital, hospital_2, police_station, gun_shop, gun_shop_2, burger_shop_1..3 (type 'food'), clothing_store_1..2
//       (type 'clothes'), respray, marina_workshop, baron_villa, port_gate, warehouse_13, container_yard, lighthouse
//       (Kız Kulesi), clock_square, scrapyard, stadium_or_terminal, beach_club, viewpoint, expressway_start,
//       expressway_end, package_1..12 (type 'package'), race_1..6 (type 'race'); added with the enlarged map: hospital_3
//       (Sarıyer), police_station_2 (Kandilli), viewpoint_2 (Rumeli Hisarı terrace), viewpoint_3 (Fenerbahçe point),
//       viewpoint_kiz_kulesi ('point' on the Kız Kulesi islet: map badge of the tower café / top terrace);
//       3rd enlargement: airport_terminal (kerb of Terminal Caddesi, owns the terminal), airport_runway_start ('point', yaw
//       along the runway), airport_hangar ('point' at the hangar door, owns it), military_gate ('lane' on Askeri Bölge Yolu
//       heading into the base, ~50 m before the gate).
//       4th enlargement (shops of the outskirts, all 'kerb' with a `face` claim: the POI sits at the kerb right in front
//       of the door of the building it owns): burger_shop_4 Kağıthane, burger_shop_5 Bakırköy, burger_shop_6 Ataşehir,
//       burger_shop_7 Kartal, burger_shop_8 Pendik, clothing_store_3 Kağıthane, clothing_store_4 Zeytinburnu,
//       clothing_store_5 Maltepe, clothing_store_6 Büyükdere, gun_shop_3 Eyüp, gun_shop_4 Ümraniye, gun_shop_5 Kartal,
//       hospital_4 Bakırköy, hospital_5 Ümraniye, police_station_3 Kağıthane, police_station_4 Ataşehir.
//       Both sides have POIs; many missions cross the bridge.
//   parkingSpots [{ id, x, z, yaw, kind: 'kerb'|'lot', edge (id | −1), area (id | null) }]   5.6 × 2.2 m kerb slots, 2.7 × 5.2 m bays
//   signals [{ node, cycle, offset, green: [g0, g1], yellow, allRed, groups: { edgeId: 0|1 } }]   two-phase plans, seconds;
//       timeline of (time + offset) mod cycle: group 0 green g0 · yellow · all red · group 1 green g1 · yellow · all red.
//       Evaluate with nav.signalState(nodeId, edgeId, time) (or signalStateOf(signal, edgeId, time) from this file).
//   walk { nodes: [{ id, x, z, kind: 'corner'|'promenade'|'pier'|'plaza'|'park', road (road node id | −1), edges: [walk edge ids] }],
//          edges: [{ id, a, b, ax, az, bx, bz, length, kind: 'sidewalk'|'crossing'|'promenade'|'path', road (road edge id | −1), width }] }
//       One connected pedestrian graph: sidewalk centre lines, zebra crossings over junction arms, promenades, piers, squares.
//       Nothing walkable passes under the elevated bridge / ramps.
//   stats { nodes, edges, buildings, parkingSpots, signals, walkNodes, walkEdges, roadLength, areas, fillAreas, landmarks, generationMs }, warnings [string]
//       (self-validation; empty when the layout is sound)
//   BELGRAD ORMANI (wave 3, layoutForest.js): offroad = the OFF-ROAD PARKURU record { name, x0, z0, x1, z1 (620 × 620 m rect
//       in woods_belgrad_3), step 4, nx, nz, minY, maxY, track / cross (driving lines [[x, z]]), stream (muddy stream centre
//       line), ramps [{ x, z, yaw, height }], trailhead { x, z, w, d, yaw, entry }, signs [{ x, z, yaw, main? }] }.
//       Inside the rect heightAt / groundAt return the RELIEF (hills up to ~17 m, bowls and a stream channel, never below y = 0, never water) — the exact
//       triangles of the terrain mesh and of the physics heightfields; it blends to y = 0 at the rect border.
//       layout.relief (non-enumerable, not JSON): { meta, heights, surf, inside(x, z), heightAt, surfaceAt, trackDist,
//       streamDist, slopeAt } (see layoutForest.js). areas 'offroad_park' (type 'offroad') and 'trailhead_belgrad' (type
//       'trailhead', dirt lot) are appended last; parkingSpots with a `vehicle` ('suv' | 'pickup') are the trailhead bays
//       (traffic always parks that type there). forest { trails: [[[x, z]...]], clearings: [{ x, z, r }] } walking trails
//       (terrain draws dirt strips; props keep the trees clear). Edge field `unpaved: true` (only on the 'Parkur Yolu'
//       service track, trailhead → Bahçeköy Yolu): surfaceAt 'dirt', isRoad true, nav never offers it to traffic.
//   FUNCTIONS (pure, allocation-free unless noted)
//   heightAt(x, z)       ground / deck height: 0 inland, quay walls down to the sea bed −4, Moda beach slopes, decks 0,
//                        and the DECK height on both suspension bridges and their ramps (whole corridor, incl. over water)
//   isWater(x, z), waterDepthAt(x, z)      water = sea surface above the ground and no deck / bridge; depth in m (0 on land)
//   groundAt(x, z)       terrain height ignoring decks and the bridge;  isSea(x, z)  sea surface present, ignoring decks / bridge
//   surfaceAt(x, z) → 'asphalt'|'sidewalk'|'grass'|'sand'|'dirt'|'water'
//   isRoad(x, z) → bool                    inside a carriageway (kerb to kerb)
//   districtAt(x, z) → { id (TYPE), key, name, type, side }        shared frozen objects
//   poi(name) → POI | null;   getMinimapData() → { bounds, roads, blocks, water, landmarks (without pylons / wind turbines), islands (Kız Kulesi + Adalar + Büyükada), areas } (cached)
//
// Extra exports: getMinimapData(layout), signalStateOf(signal, edgeId, time), corridorHalf(edge), DISTRICTS, SEA_LEVEL.
import { WORLD_SEED } from '../core/config.js';
import { RNG } from '../core/rng.js';
import { buildSegmentGrid, distSqToSeg, round2, hashString } from './layoutGeom.js';
import {
  createCoastQueries, coastX, euroX, marmaraZ, anMarmaraZ, ADALAR, BUYUKADA, CAPES, blackZ, pendX, offshore, quayFactor, onIsland, halicSdf, HALIC, SEA_LEVEL, SEA_BED, BEACH_WIDTH, BEACH_Z0, BEACH_Z1, ISLAND,
} from './layoutCoast.js';
import { buildRoadGraph, ROAD_KINDS, ROUNDABOUT } from './layoutRoads.js';
import { DISTRICTS, DISTRICT_LIST, BOUNDS, PROMENADES, districtAt, authorDecks, authorAreas, authorLandmarks, generateBuildings, resolvePois, shoreClear } from './layoutCity.js';
import { createOccupancy, markCity, fillVacant } from './layoutFill.js';
import { buildAirports, buildMilitaryBases, createAreaIndex } from './layoutAirbase.js';
import { BRIDGES } from './layoutSites.js';
import { buildWalkGraph, buildParking, buildSignals, traceBlocks } from './layoutWalk.js';
import { createRelief, OFFROAD, TRAILHEAD, FOREST_TRAILS, FOREST_CLEARINGS } from './layoutForest.js';
import { jsonExact } from './worldBake.js';

export { DISTRICTS, SEA_LEVEL };

/** Half width of the corridor a road keeps free of buildings: carriageway + sidewalk. */
export const corridorHalf = (edge) => edge.width * 0.5 + edge.sidewalk;

const REQUIRED_POIS = ['ferry_pier', 'garage', 'safehouse', 'hospital', 'police_station', 'gun_shop', 'respray', 'marina_workshop', 'baron_villa',
  'port_gate', 'warehouse_13', 'container_yard', 'lighthouse', 'clock_square', 'scrapyard', 'stadium_or_terminal', 'beach_club', 'viewpoint',
  'expressway_start', 'expressway_end', 'hospital_2', 'gun_shop_2', 'burger_shop_1', 'burger_shop_2', 'burger_shop_3', 'clothing_store_1', 'clothing_store_2',
  'hospital_3', 'police_station_2', 'viewpoint_2', 'viewpoint_3', 'airport_terminal', 'airport_runway_start', 'airport_hangar', 'military_gate',
  'burger_shop_4', 'burger_shop_5', 'burger_shop_6', 'burger_shop_7', 'burger_shop_8', 'clothing_store_3', 'clothing_store_4', 'clothing_store_5', 'clothing_store_6',
  'gun_shop_3', 'gun_shop_4', 'gun_shop_5', 'hospital_4', 'hospital_5', 'police_station_3', 'police_station_4'];

/** Replaces the single centre node of Lodos Meydanı by a one-way ring (traffic keeps the island on its left). */
function expandRoundabout(graph) {
  const { nodes, edges } = graph;
  const c = nodes.findIndex((n) => n.edges.length && Math.hypot(n.x - ROUNDABOUT.x, n.z - ROUNDABOUT.z) < 3);
  if (c < 0) { graph.warnings.push('roundabout centre not found'); return; }
  const R = ROUNDABOUT.radius, lanes = 2, laneWidth = 3.6;
  const props = { name: ROUNDABOUT.name, kind: 'avenue', lanes, laneWidth, median: 0, oneWay: true, parking: 'none', sidewalk: 3, speedLimit: 8.3, width: lanes * laneWidth, rank: ROAD_KINDS.avenue.rank };
  const ringNode = (ang) => { nodes.push({ x: ROUNDABOUT.x + R * Math.cos(ang), z: ROUNDABOUT.z + R * Math.sin(ang), y: 0, edges: [], end: null, ring: true }); return nodes.length - 1; };
  const arms = nodes[c].edges.map((ei) => {
    const e = edges[ei], o = nodes[e.a === c ? e.b : e.a];
    return { ei, ang: Math.atan2(o.z - ROUNDABOUT.z, o.x - ROUNDABOUT.x) };
  }).sort((p, q) => p.ang - q.ang);
  nodes[c].edges = [];
  const ring = [];
  arms.forEach((arm, i) => {
    const n = ringNode(arm.ang), e = edges[arm.ei];
    if (e.a === c) e.a = n; else e.b = n;
    nodes[n].edges.push(arm.ei); ring.push(n);
    let gap = arms[(i + 1) % arms.length].ang - arm.ang; if (gap <= 0) gap += Math.PI * 2;
    const segs = Math.ceil(gap / (50 * Math.PI / 180) - 1e-9);
    for (let k = 1; k < segs; k++) ring.push(ringNode(arm.ang + (gap * k) / segs));
  });
  for (let j = 0; j < ring.length; j++) {
    const a = ring[(j + 1) % ring.length], b = ring[j];            // decreasing angle = island on the left
    nodes[a].edges.push(edges.length); nodes[b].edges.push(edges.length);
    edges.push({ a, b, road: { name: props.name }, props, alive: true, ring: true });
  }
}

/** Working graph → final nodes / edges (compact ids, rounded coordinates). */
function finalizeRoads(graph) {
  const idOf = new Int32Array(graph.nodes.length).fill(-1);
  const nodes = [], edges = [];
  graph.nodes.forEach((n, i) => {
    if (!n.edges.length) return;
    idOf[i] = nodes.length;
    nodes.push({ id: nodes.length, x: round2(n.x), z: round2(n.z), y: round2(n.y || 0), kind: n.ring ? 'roundabout' : 'junction', signal: false, edges: [], radius: 0, end: n.end || null });
  });
  for (const g of graph.edges) {
    if (!g.alive) continue;
    const a = nodes[idOf[g.a]], b = nodes[idOf[g.b]], p = g.props;
    const length = Math.hypot(b.x - a.x, b.z - a.z), dirX = (b.x - a.x) / length, dirZ = (b.z - a.z) / length;
    const e = {
      id: edges.length, a: a.id, b: b.id, ax: a.x, az: a.z, bx: b.x, bz: b.z, ya: a.y, yb: b.y, length, dirX, dirZ, yaw: Math.atan2(dirX, dirZ),
      kind: p.kind, name: p.name, width: p.width, lanes: p.lanes, laneWidth: p.laneWidth, oneWay: p.oneWay, median: p.median, sidewalk: p.sidewalk,
      parking: p.parking, speedLimit: p.speedLimit, district: districtAt((a.x + b.x) * 0.5, (a.z + b.z) * 0.5).id, rank: p.rank, ring: !!g.ring,
    };
    if (p.unpaved) e.unpaved = true;
    a.edges.push(e.id); b.edges.push(e.id); edges.push(e);
  }
  openTraps(nodes, edges);
  for (const n of nodes) {
    let half = 0; for (const id of n.edges) half = Math.max(half, edges[id].width * 0.5);
    if (n.kind !== 'roundabout') n.kind = n.edges.length === 1 ? 'end' : n.edges.length === 2 ? 'bend' : 'junction';
    n.radius = round2(half + (n.edges.length >= 3 ? 2 : 0));
    if (n.kind !== 'end') n.end = null; else if (!n.end) n.end = 'culdesac';
  }
  return { nodes, edges };
}

/** Arrivals (node, edge) that leave no way on except a U-turn, e.g. a street ending where only one-way alleys flow in. */
function findTraps(nodes, edges) {
  const traps = [];
  for (const n of nodes) {
    if (n.edges.length < 2) continue;
    for (const id of n.edges) {
      const from = edges[id];
      if (from.oneWay && from.b !== n.id) continue;                 // nobody arrives over this edge
      if (!n.edges.some((o) => o !== id && (!edges[o].oneWay || edges[o].a === n.id))) traps.push({ node: n, edge: from });
    }
  }
  return traps;
}

/** Opens such traps by turning the blocking one-way alley segment into a narrow two-way old-town street. */
function openTraps(nodes, edges) {
  const twoWay = (alley) => Object.assign(alley, { kind: 'street', oneWay: false, lanes: 1, laneWidth: 3.1, width: 6.2, sidewalk: 1.8, speedLimit: 8.3, rank: ROAD_KINDS.street.rank });
  // nodes that one-way alleys only leave (or only enter): one of them becomes two-way
  for (const n of nodes) {
    const list = n.edges.map((id) => edges[id]);
    if (list.length < 2) continue;
    const ins = list.filter((e) => !e.oneWay || e.b === n.id).length, outs = list.filter((e) => !e.oneWay || e.a === n.id).length;
    if (!ins || !outs) twoWay(list.find((e) => e.oneWay));
  }
  for (let guard = 0; guard < 64; guard++) {
    const traps = findTraps(nodes, edges);
    if (!traps.length) return;
    const fixed = new Set();
    for (const { node, edge } of traps) {
      if (fixed.has(node.id)) continue;
      fixed.add(node.id);
      const id = node.edges.find((k) => k !== edge.id && edges[k].oneWay);
      if (id !== undefined) twoWay(edges[id]);
    }
  }
}

/** true when every node can drive to every other node (one-way streets respected). */
function stronglyConnected(nodes, edges) {
  for (const reverse of [false, true]) {
    const seen = new Uint8Array(nodes.length); const stack = [0]; seen[0] = 1; let count = 0;
    while (stack.length) {
      const n = stack.pop(); count++;
      for (const id of nodes[n].edges) {
        const e = edges[id], o = e.a === n ? e.b : e.a;
        if (e.oneWay && (e.a === n) === reverse) continue;
        if (!seen[o]) { seen[o] = 1; stack.push(o); }
      }
    }
    if (count !== nodes.length) return false;
  }
  return true;
}

/** Signal colour of the arm `edgeId` of a signal plan at `time` (seconds). */
export function signalStateOf(signal, edgeId, time) {
  const group = signal.groups[edgeId];
  if (group === undefined) return 'green';
  let t = (time + signal.offset) % signal.cycle; if (t < 0) t += signal.cycle;
  if (group === 1) t -= signal.green[0] + signal.yellow + signal.allRed;
  if (t < 0) return 'red';
  const g = signal.green[group];
  return t < g ? 'green' : t < g + signal.yellow ? 'yellow' : 'red';
}

/** Minimap / overview data of a layout (see ARCHITECTURE.md "world"). Cached on the layout. */
export function getMinimapData(layout) {
  return layout.getMinimapData();
}

/** The suspension bridge records (see the header), south → north, for the expressway edges with y > 0. */
function buildBridges(edges) {
  return BRIDGES.map((B) => {
    const ax = B.footW, bx = B.footE;
    const wide = edges.filter((e) => e.kind === 'expressway' && (e.ya > 0 || e.yb > 0) && Math.abs(e.az - B.z) < 1);
    const width = wide.length ? wide[0].width : 26;
    return {
      id: B.id, name: B.name, type: 'suspension', ax: round2(ax), az: B.z, bx: round2(bx), bz: B.z, dirX: 1, dirZ: 0, length: round2(bx - ax),
      width, half: round2(width * 0.5 + 2.2), z: B.z, xm: round2(B.xm),
      towers: [{ x: round2(B.towerW), z: B.z }, { x: round2(B.towerE), z: B.z }], towerHeight: B.towerHeight, legOffset: B.legOffset,
      mainSpan: [round2(B.towerW), round2(B.towerE)], anchors: [round2(B.anchorW), round2(B.anchorE)],
      profile: B.stations.map(([x, y]) => [round2(x - ax), y]),
    };
  });
}

/** Water polygon (Black Sea + strait + Haliç + Marmara, as one simple loop slightly larger than the bounds) and the
 *  European waterline (Black Sea coast from the western edge to the Rumeli Feneri cape, down the strait, round the Haliç,
 *  west along the Marmara; then the closed island loops: the three Adalar and Büyükada). */
function traceWater() {
  const M = 60, b = { minX: BOUNDS.minX - M, maxX: BOUNDS.maxX + M, minZ: BOUNDS.minZ - M, maxZ: BOUNDS.maxZ + M };
  const P = HALIC.pts; let total = 0; const acc = [0];
  for (let i = 1; i < P.length; i++) { total += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); acc.push(total); }
  const at = (s) => { let i = 1; while (i < P.length - 1 && acc[i] < s) i++; const l = acc[i] - acc[i - 1], t = (s - acc[i - 1]) / l, dx = (P[i][0] - P[i - 1][0]) / l, dz = (P[i][1] - P[i - 1][1]) / l, f = s / total; return [P[i - 1][0] + dx * l * t, P[i - 1][1] + dz * l * t, dx, dz, HALIC.hw0 + (HALIC.hw1 - HALIC.hw0) * f * f]; };
  const euro = [];
  const inStrait = (x, z) => x > euroX(z) - 0.5;
  // the Black Sea coast (Kilyos) east to the Rumeli Feneri cape
  const [ecx, ecz] = CAPES.euro;
  for (let x = b.minX; x < ecx - 8; x += 20) euro.push([x, blackZ(x)]);
  euro.push([ecx, ecz]);
  // European bank down to the Haliç
  for (let z = Math.ceil((ecz + 4) / 10) * 10; z < 240; z += 10) { const x = euroX(z); if (halicSdf(x, z) > 0) euro.push([x, z]); else break; }
  for (let s = 0; s <= total; s += 12) { const [x, z, dx, dz, hw] = at(s), q = [x - dz * hw, z + dx * hw]; if (!inStrait(q[0], q[1])) euro.push(q); }
  { const [x, z, dx, dz] = at(total), a0 = Math.atan2(dx, -dz); for (let k = 1; k < 12; k++) { const a = a0 - (k / 12) * Math.PI; euro.push([x + Math.cos(a) * HALIC.hw1, z + Math.sin(a) * HALIC.hw1]); } }
  for (let s = total; s >= 0; s -= 12) { const [x, z, dx, dz, hw] = at(s), q = [x + dz * hw, z - dx * hw]; if (!inStrait(q[0], q[1])) euro.push(q); }
  let zc = 300; for (; zc < 700; zc += 1) if (zc >= marmaraZ(euroX(zc))) break;
  for (let z = euro[euro.length - 1][1] + 6; z < zc; z += 10) { const x = euroX(z); if (halicSdf(x, z) > 0) euro.push([x, z]); }
  const xc = euroX(zc);
  for (let x = xc; x >= b.minX; x -= 20) euro.push([x, marmaraZ(x)]);
  euro.push([b.minX, marmaraZ(b.minX)]);
  // Anatolian waterline: Black Sea coast (Riva) west to the Anadolu Feneri cape, down the strait to the Fenerbahçe point,
  // east along the Marmara to the Kartal corner, south along the Pendik / Tuzla coast
  const anat = anatolianWaterline(b);
  const water = [...euro, [b.minX, b.maxZ], ...anat.slice().reverse(), [b.maxX, b.minZ], [b.minX, b.minZ]].map(([x, z]) => [round2(x), round2(z)]);
  // the island loops follow the European line (land on the right of travel, like the European bank)
  const loops = [...ADALAR, BUYUKADA].map((a) => [...a.pts, a.pts[0]]);
  const r = (p) => p.map(([x, z]) => [round2(x), round2(z)]);
  return { water, euro: r([...euro, ...loops.flat()]), anat: r(anat), adalar: loops.slice(0, ADALAR.length).map((l) => r(l.slice(0, -1))), buyukada: r(BUYUKADA.pts) };
}

/** Anatolian waterline polyline (land to the left of travel): the Black Sea coast from the eastern edge west to the
 *  Anadolu Feneri cape, the strait bank north → south until it meets the Marmara coast at the Fenerbahçe point, the
 *  Marmara coast east to the Kartal corner, then the Pendik / Tuzla coast south beyond the bounds. */
function anatolianWaterline(b) {
  let zs = 700;
  while (zs < b.maxZ + 200 && anMarmaraZ(coastX(zs)) > zs) zs += 0.5;
  const out = [];
  const [acx, acz] = CAPES.anat, [pcx, pcz] = CAPES.pendik;
  for (let x = b.maxX; x > acx + 8; x -= 20) out.push([x, blackZ(x)]);
  out.push([acx, acz]);
  for (let z = Math.ceil((acz + 4) / 10) * 10; z < zs; z += 10) out.push([coastX(z), z]);
  const xs = coastX(zs);
  out.push([xs, zs]);
  for (let x = Math.ceil((xs + 4) / 20) * 20; x < pcx - 8; x += 20) out.push([x, anMarmaraZ(x)]);
  out.push([pcx, pcz]);
  for (let z = Math.ceil((pcz + 4) / 10) * 10; z <= b.maxZ; z += 10) out.push([pendX(z), z]);
  return out;
}

/**
 * Terrain / road queries of a layout from its data (edges, decks, bridges). `prev` reuses already built parts.
 * Shared by generateLayout and layoutFromData (the build-time bake, tools/bakeWorld.mjs).
 */
function terrainQueries(edges, decks, bridges, prev) {
  const coastQ = createCoastQueries(decks, bridges);
  const edgeGrid = buildSegmentGrid(edges, 40, (e) => e.width * 0.5 + e.sidewalk + 7);
  const relief = (prev && prev.relief) || createRelief();
  const heightAt = (x, z) => (relief.inside(x, z) ? relief.heightAt(x, z) : coastQ.heightAt(x, z));
  const groundAt = (x, z) => (relief.inside(x, z) ? relief.heightAt(x, z) : coastQ.groundAt(x, z));
  const roadClass = (x, z) => {            // 2 = carriageway, 3 = unpaved carriageway, 1 = sidewalk, 0 = neither
    if (!(x >= edgeGrid.minX && x < edgeGrid.maxX && z >= edgeGrid.minZ && z < edgeGrid.maxZ)) return 0;
    const c = Math.floor((z - edgeGrid.minZ) / edgeGrid.cell) * edgeGrid.nx + Math.floor((x - edgeGrid.minX) / edgeGrid.cell);
    let walk = 0;
    for (let k = edgeGrid.cellStart[c]; k < edgeGrid.cellStart[c + 1]; k++) {
      const e = edges[edgeGrid.cells[k]], d2 = distSqToSeg(x, z, e.ax, e.az, e.bx, e.bz), h = e.width * 0.5;
      if (d2 <= h * h) return e.unpaved ? 3 : 2;
      if (e.sidewalk > 0 && d2 <= (h + e.sidewalk) * (h + e.sidewalk)) walk = 1;
    }
    return walk;
  };
  const isRoad = (x, z) => roadClass(x, z) >= 2 && !coastQ.isWater(x, z);
  return { coastQ, edgeGrid, relief, heightAt, groundAt, roadClass, isRoad };
}

/** Adds the pure query functions (heightAt … getMinimapData) and the non-enumerable relief to a layout data object. */
function attachQueries(layout, Q, poiByName) {
  const { coastQ, relief, roadClass } = Q;
  const { buildings, areas, landmarks, coast, edges } = layout;
  const T = TRAILHEAD;
  const DEFAULT_SURFACE = { merkez: 'sidewalk', eski_carsi: 'sidewalk', liman: 'asphalt', sanayi: 'dirt', yamaclar: 'grass', kordon: 'grass' };
  const areaIndex = createAreaIndex(areas);
  const promRuns = PROMENADES.map(([side, z0, z1, w]) => ({ an: side === 'an', z0, z1, w }));
  const surfaceAt = (x, z) => {
    if (coastQ.isWater(x, z)) return 'water';
    const rc = roadClass(x, z);
    if (rc === 2) return 'asphalt';
    if (rc === 3) return 'dirt';
    if (rc === 1 || coastQ.onDeck(x, z)) return 'sidewalk';
    const u = offshore(x, z);
    if (u > -60) {                          // shore strip: promenades, the Moda beach, paved quays, the islet
      if (onIsland(x, z)) return 'sidewalk';
      if (u > -BEACH_WIDTH && quayFactor(z, x) < 0.5) return 'sand';
      for (const r of promRuns) if (z >= r.z0 && z <= r.z1 && u > -r.w && (x > 0) === r.an) return 'sidewalk';
      if (u > -14) return 'sidewalk';
    }
    const rs = relief.surfaceAt(x, z);
    if (rs) return rs;
    if (Math.abs(x - T.x) <= T.w / 2 && Math.abs(z - T.z) <= T.d / 2) return 'dirt';
    return areaIndex.surfaceAt(x, z) || DEFAULT_SURFACE[districtAt(x, z).id];
  };
  const island = coast.island;
  let minimap = null;
  Object.assign(layout, {
    heightAt: Q.heightAt, isWater: coastQ.isWater, waterDepthAt: coastQ.waterDepthAt, groundAt: Q.groundAt, isSea: coastQ.isSea,
    surfaceAt, isRoad: Q.isRoad, districtAt,
    poi: (name) => poiByName.get(name) || null,
    getMinimapData() {
      if (!minimap) {
        minimap = {
          bounds: { ...BOUNDS },
          roads: edges.map((e) => ({ ax: e.ax, az: e.az, bx: e.bx, bz: e.bz, width: e.width, kind: e.kind })),
          blocks: buildings.map((b) => ({ x: b.x, z: b.z, w: b.w, d: b.d, yaw: b.yaw, district: districtAt(b.x, b.z).key })),
          water: coast.water,
          // (power-line pylons and wind turbines are scenery, not map landmarks)
          landmarks: landmarks.filter((l) => l.type !== 'pylon' && l.type !== 'wind_turbine').map((l) => ({ type: l.type, name: l.name, x: l.x, z: l.z, yaw: l.yaw, size: l.size })),
          islands: [island, ...coast.adalar, coast.buyukada],
          areas: areas.map((a) => ({ type: a.type, shape: a.shape, x: a.x, z: a.z, w: a.w, d: a.d, yaw: a.yaw, radius: a.radius, points: a.points })),
        };
      }
      return minimap;
    },
  });
  // the relief grid + queries (not JSON data: non-enumerable)
  Object.defineProperty(layout, 'relief', { value: relief, enumerable: false, configurable: true });
  return layout;
}

/** JSON text of a layout's data part (what layoutFromData restores). -0 values (yaw, bridge profiles) are written as the
 *  JSON number -0, which JSON.parse restores as -0 (JSON.stringify alone would write 0). */
export function layoutToJSON(layout) {
  return jsonExact(layout);
}
/**
 * Rebuilds a full layout (data + query functions) from layoutToJSON text or the parsed object — the build-time bake
 * (tools/bakeWorld.mjs → dist/assets/world/). Identical to generateLayout(seed) except stats.generationMs and object
 * identity of coast.island (a copy of the island area's points).
 */
export function layoutFromData(src) {
  const layout = typeof src === 'string' ? JSON.parse(src) : src;
  const Q = terrainQueries(layout.edges, layout.decks, layout.bridges, null);
  const poiByName = new Map(layout.pois.map((p) => [p.name, p]));
  // key order as generateLayout (stats / warnings before the functions)
  return attachQueries(layout, Q, poiByName);
}

export function generateLayout(seed = WORLD_SEED) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const rng = new RNG(seed);
  const warnings = [];

  // ---- roads
  const graph = buildRoadGraph(rng.fork(1));
  expandRoundabout(graph);
  warnings.push(...graph.warnings);
  const { nodes, edges } = finalizeRoads(graph);
  if (!stronglyConnected(nodes, edges)) warnings.push('road graph is not strongly connected');
  if (findTraps(nodes, edges).length) warnings.push('a junction can only be left by a U-turn');

  // ---- terrain queries
  const decks = authorDecks();
  const bridges = buildBridges(edges);
  const Q = terrainQueries(edges, decks, bridges, null);
  const { coastQ, edgeGrid, relief, isRoad } = Q;

  // ---- city content
  const areas = authorAreas();
  const landmarks = authorLandmarks(decks);
  const buildings = generateBuildings({ rng: rng.fork(2), nodes, edges, edgeGrid, areas, landmarks, decks, warnings });
  const pois = resolvePois({ edges, buildings, decks, queries: coastQ, warnings });
  const airports = buildAirports({ buildings, edges, landmarks });
  const militaryBases = buildMilitaryBases({ buildings, edges, landmarks });
  // vacant land → content (after the POIs / airport / base claimed their buildings: fill buildings are appended)
  const occ = createOccupancy(BOUNDS);
  markCity(occ, { edges, nodes, areas, landmarks, decks, buildings, shoreClear });
  for (const p of pois) occ.markCircle(p.x, p.z, 30);         // mission / shop spots: offsets around a POI stay clear of fill
  occ.markRect({ x: OFFROAD.cx, z: OFFROAD.cz, w: OFFROAD.x1 - OFFROAD.x0, d: OFFROAD.z1 - OFFROAD.z0, yaw: 0 }, 6);
  occ.markRect(TRAILHEAD, 8);
  for (const t of FOREST_TRAILS) for (let i = 0; i + 1 < t.length; i++) occ.markSeg(t[i][0], t[i][1], t[i + 1][0], t[i + 1][1], 5);
  for (const cl of FOREST_CLEARINGS) occ.markCircle(cl.x, cl.z, cl.r + 4);
  const filled = fillVacant({ occ, areas, buildings, landmarks, edges, districtAt, rng: rng.fork(4) });
  const parkingSpots = buildParking({ edges, nodes, areas, rng: rng.fork(3) });
  // Belgrad Ormanı: the OFF-ROAD PARKURU relief + its trailhead car park (SUVs / pickups ready to take)
  const T = TRAILHEAD;
  areas.push({ id: 'offroad_park', type: 'offroad', name: OFFROAD.name, surface: 'dirt', shape: 'rect', x: OFFROAD.cx, z: OFFROAD.cz, w: OFFROAD.x1 - OFFROAD.x0, d: OFFROAD.z1 - OFFROAD.z0, yaw: 0, reserved: true });
  areas.push({ id: 'trailhead_belgrad', type: 'trailhead', name: 'Off-Road Parkuru Otoparkı', surface: 'dirt', shape: 'rect', x: T.x, z: T.z, w: T.w, d: T.d, yaw: 0, reserved: true });
  ['suv', 'pickup', 'suv', 'suv', 'pickup', 'suv'].forEach((vehicle, i) => {
    const row = i % 2, k = i >> 1;                                     // two rows, noses towards the park (west)
    parkingSpots.push({ id: parkingSpots.length, x: round2(T.x + (row ? 1 : -1) * (T.w / 2 - 5)), z: round2(T.z - 16 + k * 14), yaw: round2(-Math.PI / 2), kind: 'lot', edge: -1, area: 'trailhead_belgrad', vehicle });
  });
  const signals = buildSignals({ nodes, edges });
  const walkGraph = buildWalkGraph({ nodes, edges, areas, decks, buildings });
  const blocks = traceBlocks({ nodes, edges, districtAt });

  // ---- coast + boundary
  const island = areas.find((a) => a.id === 'island').points;
  const traced = traceWater();
  const coast = { seaLevel: SEA_LEVEL, seaBed: SEA_BED, coastline: traced.anat, euroCoastline: traced.euro, island, adalar: traced.adalar, buyukada: traced.buyukada, water: [traced.water] };
  const portals = nodes.filter((n) => n.end === 'tunnel' || n.end === 'barrier').map((n) => {
    const e = edges[n.edges[0]], out = e.a === n.id ? -1 : 1;
    return { node: n.id, type: n.end, name: e.name, x: n.x, z: n.z, yaw: Math.round(Math.atan2(e.dirX * out, e.dirZ * out) * 10000) / 10000 };
  });
  const boundary = {
    walls: [[BOUNDS.minX, BOUNDS.minZ], [BOUNDS.maxX, BOUNDS.minZ], [BOUNDS.maxX, BOUNDS.maxZ], [BOUNDS.minX, BOUNDS.maxZ]],
    hills: [[BOUNDS.minX, BOUNDS.minZ], [BOUNDS.maxX, BOUNDS.minZ], [BOUNDS.maxX, BOUNDS.maxZ], [BOUNDS.minX, BOUNDS.maxZ]],
    portals,
  };

  // ---- final rounding of derived edge values (after generation used the exact ones)
  let roadLength = 0;
  for (const e of edges) {
    roadLength += e.length;
    e.length = round2(e.length); e.dirX = Math.round(e.dirX * 1e6) / 1e6; e.dirZ = Math.round(e.dirZ * 1e6) / 1e6; e.yaw = Math.round(e.yaw * 1e5) / 1e5;
  }

  // ---- self-validation
  const poiByName = new Map(pois.map((p) => [p.name, p]));
  for (const name of REQUIRED_POIS) if (!poiByName.has(name)) warnings.push(`missing POI "${name}"`);
  for (let i = 1; i <= 12; i++) if (!poiByName.has(`package_${i}`)) warnings.push(`missing POI "package_${i}"`);
  for (let i = 1; i <= 6; i++) if (!poiByName.has(`race_${i}`)) warnings.push(`missing POI "race_${i}"`);
  for (const p of pois) if (p.edge >= 0 && !isRoad(p.x, p.z)) warnings.push(`POI "${p.name}" is not on a road`);
  if (buildings.length < 1500 || buildings.length > 12000) warnings.push(`building count ${buildings.length} outside 1500–12000`);
  if (parkingSpots.length < 150) warnings.push(`only ${parkingSpots.length} parking spots`);
  if (walkGraph.dropped > 0) warnings.push(`${walkGraph.dropped} sidewalk nodes were not connected`);
  for (const e of edges) {
    if (e.kind === 'bridge' || e.name === 'İskele Yolu' || e.ya > 0 || e.yb > 0) continue;
    if (coastQ.isWater((e.ax + e.bx) * 0.5, (e.az + e.bz) * 0.5)) warnings.push(`road "${e.name}" runs into the water`);
  }
  for (const e of edges) {                 // elevated roads: only bends, nothing crosses underneath
    if (!(e.ya > 0 || e.yb > 0)) continue;
    for (const id of [e.a, e.b]) if (nodes[id].y > 0 && nodes[id].edges.length !== 2) warnings.push(`elevated node ${id} is a junction`);
    if (Math.abs(e.yb - e.ya) / e.length > 0.0601) warnings.push(`ramp edge ${e.id} is steeper than 6 %`);
  }
  for (const br of bridges) {
    for (const e of edges) {
      if (e.kind === 'expressway') continue;
      for (let k = 0; k <= 8; k++) { const x = e.ax + (e.bx - e.ax) * k / 8, z = e.az + (e.bz - e.az) * k / 8; if (x > br.ax && x < br.bx && Math.abs(z - br.z) < br.half + e.width * 0.5 + e.sidewalk) { warnings.push(`road "${e.name}" passes under the bridge`); k = 9; } }
    }
  }

  const layout = {
    seed, name: 'İstanbul',
    bounds: { ...BOUNDS },
    districts: DISTRICT_LIST.map((d) => ({ ...d })),
    nodes, edges, bridges, buildings, blocks, areas, decks, landmarks, coast, boundary, pois, parkingSpots, signals, airports, militaryBases,
    offroad: relief.meta, forest: { trails: FOREST_TRAILS.map((t) => t.map((p) => p.slice())), clearings: FOREST_CLEARINGS.map((c) => ({ ...c })) },
    walk: { nodes: walkGraph.nodes, edges: walkGraph.edges },
    stats: null, warnings,
  };
  attachQueries(layout, Q, poiByName);
  layout.stats = {
    nodes: nodes.length, edges: edges.length, buildings: buildings.length, blocks: blocks.length, parkingSpots: parkingSpots.length,
    signals: signals.length, walkNodes: walkGraph.nodes.length, walkEdges: walkGraph.edges.length, roadLength: Math.round(roadLength),
    areas: areas.length, fillAreas: filled, landmarks: landmarks.length,
    generationMs: 0,
  };
  layout.stats.generationMs = typeof performance !== 'undefined' ? Math.round((performance.now() - t0) * 10) / 10 : 0;
  return layout;
}

/** Stable fingerprint of the data part of a layout (functions and timing excluded). */
export function layoutHash(layout) {
  return hashString(JSON.stringify(layout, (k, v) => (k === 'generationMs' ? 0 : v)));
}
