# LODOS Körfezi — architecture & module contract

Original open-world action game for the browser (mobile first). Fictional Aegean port city **Lodos Körfezi**,
original characters and story. Everything is procedural: **no external assets, no network requests at runtime**.

- Stack: `three@0.172.0` (WebGLRenderer), `cannon-es@0.20.0`, bundled by esbuild into one `dist/game.js`.
- Plain ES modules, plain JavaScript (no TypeScript, no JSX, no workers, no WASM, no `eval`).
- UI language: **Turkish** (all player-facing text). Code, identifiers, comments: English.
- `import * as THREE from 'three'`, addons via `three/addons/...`, physics via `import * as CANNON from 'cannon-es'`.

## 1. Conventions (binding)

| Topic | Rule |
|---|---|
| Units | meters, seconds, kilograms, radians. Speeds in m/s (helpers `kmh()`, `ms()` in `core/util.js`). |
| Axes | Y up. City ground is the plane **y = 0**. Compass: **North = −Z, East = +X, South = +Z, West = −X**. The sea lies to the west; the sun rises in the east and sets over the sea. |
| Traffic | Right-hand traffic. For a travel direction `d = (dx, dz)` the right-hand side is `(−dz, dx)`, the left-hand side is `(dz, −dx)`. |
| Heading | `yaw` = rotation about Y. **yaw 0 faces +Z**; forward = `(sin yaw, 0, cos yaw)`. Vehicles and characters are modeled facing local **+Z**, local **+X is their left**. |
| Input signs | `steer` / `moveX`: **+1 = right**. `moveY`: +1 = forward. |
| Time | `game.time.dt` (scaled sim seconds), `game.time.realDt`, `game.time.elapsed`. Never use `Date.now()` for gameplay. |
| Randomness | World generation uses `RNG` from `core/rng.js` seeded from `WORLD_SEED` (deterministic). Gameplay may use `game.rng`. |
| Allocation | No `new Vector3()` etc. inside per-frame code. Keep module-level temporaries. |
| Errors | Never let an exception escape a hook; guard optional systems with `?.`/`isStub`. `game.errors` must stay empty. |
| Storage | Only through `game.save` (`get/set`), it is already try/catch-guarded. |
| DOM | All UI lives inside `#ui-root` (pointer-events none by default; interactive children opt in with `pointer-events:auto`). Canvas is `#game-canvas`. CSS ships as JS strings injected with `injectCSS(id, css)` from `ui/theme.js`, using the tokens defined there. |
| Budgets | Read every budget from `game.quality` (see `core/config.js`). Target on `medium`: ≤ 220 draw calls, ≤ 350k triangles, 30+ fps on a mid-range phone. Use `InstancedMesh`, merged static geometry, shared materials, texture atlases ≤ 1024². |
| Lights | Scene lights are owned by `sky` (1 directional sun/moon + hemisphere). Other modules may use at most `game.quality.dynamicLights` extra point/spot lights in total, pooled; prefer emissive materials + additive sprites/ground light pools. |
| Shadows | Only the sun casts. Mark important casters (`castShadow`) — buildings, vehicles, characters, large props. |
| Ownership | Each file has one owner. Do not edit files you do not own. Need something from another module? Use its contract API; if it is missing, add a clearly marked `// TODO(contract)` note in your final report instead of editing the other file. |

## 2. Core (already implemented — do not change)

`core/game.js` → `Game`:

```
game.canvas, game.uiRoot, game.root          DOM
game.renderer, game.scene, game.camera       three.js (camera: PerspectiveCamera fov 60, near .3, far 2500)
game.events                                   Events: on(name, fn) → off fn, once, off, emit(name, payload)
game.time                                     { elapsed, realElapsed, dt, realDt, frame, scale, alpha }
game.mode                                     'boot' | 'menu' | 'play' | 'cutscene'      game.setMode(m)   → 'game:mode' {mode, prev}
game.paused                                   game.setPaused(bool)                        → 'game:paused' {paused}
game.settings                                 see DEFAULT_SETTINGS; game.setSetting(key, value) → 'settings:changed' {key, value}
game.quality                                  resolved preset (config.QUALITY[..]); game.setQuality(name) → 'quality:changed' quality
game.viewport                                 { width, height, aspect, pixelRatio }      → 'resize' viewport
game.setRenderScale(0.5..1)                   adaptive resolution (owned by postfx perf governor)
game.isMobile, game.isTouch
game.save                                     Save: get(key, default), set(key, value), remove(key)
game.rng                                      RNG (gameplay randomness)
game.stats                                    { fps, frameMs, drawCalls, triangles }
game.errors                                   [] of caught system errors
game.advance(seconds, {render})               test helper: fixed 60 Hz stepping without real time
```

### System lifecycle
A system is a plain object created by `createX(game)` (see `src/systems.js` for the ordered list; it is stored as `game.<name>`).
Optional hooks, called in registration order:

- `init()` — may be async. Build meshes, register listeners. Other systems registered **before** you are already initialised; all system objects already exist (their methods may be called lazily later).
- `fixedUpdate(h)` — 60 Hz physics substep, *before* the physics world steps. Apply forces / set velocities here.
- `update(dt)` — once per rendered frame after physics. AI, logic, visual sync.
- `lateUpdate(dt)` — after all updates (camera, HUD reads).
- `frameUpdate(realDt)` — every frame even while paused (input, UI, audio fades).

Frame order: `frameUpdate` → N× [`fixedUpdate` → `physics.stepFixed`] → `physics.interpolate(alpha)` → `update` → `lateUpdate` → render (`postfx.render` if present).
When `game.paused` only `frameUpdate` + render run. In mode `'menu'` the world keeps simulating (living backdrop).

App-level events emitted by core: `'app:visibility' { hidden }` (tab hidden / Android activity paused — pause the game and suspend audio),
`'app:back'` (Android hardware back button — close the top-most menu, otherwise open the pause menu), `'app:contextlost'`, `'app:contextrestored'`,
`'loading:progress' { progress, label }`, `'game:ready'`.

Missing / not-yet-loaded systems are absorbing stubs (`sys.isStub === true`, every method is a no-op returning `undefined`).

### Harness (how you test your module)
`tests/harness/<name>.js` is an entry you write; run it with
`node tools/harness.mjs tests/harness/<name>.js --seconds 6 [--mobile] [--portrait] [--quality low|medium|high|ultra]`.
It bundles, runs headless Chromium (software WebGL, slow: drive logic with `game.advance(sec)`), prints console + errors +
`window.__harnessResult`, and saves screenshots to `.harness/<name>/*.png` — **open them with the Read tool and judge the visuals yourself**.
Helpers in the page: `await __shot('label')`, `__harnessDone = true`, `await __touch([{id,x,y}], 'start'|'move'|'end')`, `await __key('KeyW','down'|'up')`, `await __mouse('move'|'down'|'up', x, y)`.
Boot only what you need, importing the factories yourself (so other people's half-written modules are not bundled):

```js
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
const game = await bootWith({ physics: createPhysics, world: createWorld }, { camera: { position: [10, 6, -14], lookAt: [0, 1, 0] } });
```
Unlisted systems are stubs. With no `sky` a neutral daylight rig is added; with no `cameraRig` the camera stays where you put it.
`world/world.js` is currently a flat test ground (y = 0, a few 10 m reference blocks) until the real city lands.
`src/debug/bootAll.js` → `boot()` loads everything from `src/systems.js` (full game; do not use it while other modules are in flux).
Do not run `node build.mjs`, `npm install` or `git commit` — the integrator does that.

## 3. Shared entity shape

Everything that can be targeted, damaged or tracked exposes:

```
kind: 'player' | 'ped' | 'npc' | 'cop' | 'vehicle' | 'prop'
team: 'player' | 'civilian' | 'police' | 'gang' | 'ally'      (config.TEAMS)
position: THREE.Vector3 (live reference)      velocity: THREE.Vector3 (live)
health, maxHealth, alive (bool)               takeDamage(amount, info) → actual damage dealt
```
`info = { source?: entity, type: 'bullet'|'melee'|'vehicle'|'explosion'|'fall'|'fire'|'water', point?: Vector3, direction?: Vector3, weapon?: string }`.
Physics bodies point back at their owner: `body.userData = { entity }` (`game.physics.entityOf(body)`).

## 4. System contracts

Signatures marked ✱ are relied upon by other modules — implement them exactly. You may add more.

### input — `core/input.js` (+ `ui/touch.js` touch controls)
```
✱ moveX, moveY            -1..1 analog (on foot: strafe/forward relative to camera)
✱ lookX, lookY            camera look delta for THIS frame in radians (sensitivity + invertY already applied; + = look right / look up)
✱ throttle 0..1, brake 0..1, steer -1..1 (+ = right), handbrake bool          (vehicle context)
✱ down(action), pressed(action), released(action)      pressed/released are true for exactly one frame
✱ context                 'foot' | 'vehicle' | 'menu' | 'cutscene';  setContext(ctx) → 'input:context' {context}
✱ scheme                  'keyboard' | 'touch' | 'gamepad' (last device used) → 'input:scheme' {scheme}
✱ setEnabled(bool)        gameplay actions off (cutscene/menu); 'pause' and 'skip' always work
✱ vibrate(msOrPattern)    haptics if available and settings.vibration
✱ setPrompt(action, text|null)   contextual action label (touch button caption + highlight; HUD shows key hint)
  pointerLocked, requestPointerLock()
```
Actions: `interact` (enter/exit vehicle, talk — F/E), `jump` (Space), `sprint` (Shift), `fire` (LMB), `aim` (RMB), `reload` (R),
`nextWeapon` (Q / wheel), `prevWeapon`, `horn` (H), `headlights` (L), `radioNext` (.), `radioPrev` (,), `camera` (C),
`lookBack` (B), `pause` (Esc / P), `map` (M), `skip` (Enter), `handbrake` (Space in vehicle).
Keyboard driving: W throttle, S brake, A/D steer. Gamepad supported (standard mapping).

### audio — `audio/audio.js` (+ helper files in `audio/`)
```
✱ unlock()                               call from a user gesture; safe to call repeatedly;  unlocked: bool
✱ play(name, opts?) → handle|null        one-shot. opts { position?: Vector3-like, volume?=1, pitch?=1, delay?=0 }
✱ loop(name, opts?) → { setVolume(v), setPitch(p), setPosition(v3), stop(fadeSec=0.1) }
✱ createEngine(vehicleDef) → { update({ rpm: 0..1, throttle: 0..1, speed: m/s, gear?: int, slip?: 0..1, onGround?: bool }, position: Vector3, isPlayer: bool), dispose() }
✱ setListener(position, forward, up)     called every frame by cameraRig
✱ radio: { stations: [{id, name}], current: id|null, set(id|null), next(), prev(), setActive(bool) }   → 'radio:changed' {id, name}
  (audio/radio.js + radioData.js: 7 live-timeline stations + police scanner, per-vehicle memory, parked-car stereo, settings.radioVolume;
   recorded songs = assets/radio (Kevin MacLeod, CC BY 4.0, tools/radio-gen.mjs); DJ / ads / news as text → 'radio:caption' (ui/hudRadio.js))
✱ music(cue|null)                        adaptive score outside the radio: 'menu' | 'tension' | 'chase' | 'calm' | 'finale' | null
✱ duck(amount 0..1, seconds)             lower music under dialogue
✱ setPaused(bool)
```
One-shot names (all must exist): `ui_click ui_hover ui_back ui_confirm pickup money objective mission_passed mission_failed wasted busted
gun_pistol gun_smg gun_shotgun gun_rifle gun_empty reload punch bullet_impact bullet_flesh ricochet explosion
crash_small crash_medium crash_big glass metal_scrape door_open door_close engine_start horn_tap footstep jump land
ped_scream siren_chirp checkpoint countdown_beep countdown_go phone_ring wanted_up wanted_clear splash thunder prop_hit`.
Loop names: `siren horn skid rain fire alarm wind_rush`.
Ambience (sea, city hum, wind, rain, gulls/night crickets) is internal: audio pulls `game.world.ambientAt(listenerPos)`, `game.sky.nightFactor`, `game.sky.rain`.

### physics — `physics/physics.js` (implemented — read the file)
```
✱ CANNON, world (CANNON.World, gravity = config.GRAVITY = 14 m/s², SAP broadphase, sleeping on), groups (= config.GROUPS), masks (default mask per group)
✱ materials: { ground, vehicle, character, prop }
✱ addGroundPlane(y=0) → body                      infinite static plane
✱ addStaticBox({ position:[x,y,z], halfExtents:[hx,hy,hz], yaw?=0, quaternion?, entity?, group?=STATIC, material? }) → body
✱ addStaticCylinder({ position, radius, height, entity? }) → body
✱ addBody(body, { entity? }) / removeBody(body)   sets body.userData.entity
✱ raycast(from, to, { mask?=ALL, ignoreBody?, ignoreBodies? }) → hit|null
      hit = { point: Vector3, normal: Vector3, distance, body, entity }   (object is reused — copy what you keep)
✱ queryRadius(position, radius, mask?) → body[]   (reused array)
✱ onCollide(body, fn({ other, otherEntity, speed, point, normal }))   speed = relative impact speed (m/s) along the contact normal
✱ entityOf(body) → entity|null
✱ setPose(body, x, y, z, quat?, keepVelocity?)     teleport helper (resets interpolation state, wakes the body)
✱ stepFixed(h), interpolate(alpha)                called by core. After interpolate, read body.interpolatedPosition / interpolatedQuaternion for visuals.
  setDebug(bool)
```
The world (not physics) decides what the ground is. Static geometry is boxes/cylinders/planes only.

### world — `world/world.js` (+ `layout.js` data, `nav.js` navigation, `cityMesh.js`, `props.js`)
```
✱ size { minX, maxX, minZ, maxZ }
✱ layout                         deterministic data (see world/layout.js header for the exact schema)
✱ nav                            see world/nav.js header (road graph, lanes, A*, sidewalks, spawn helpers)
✱ poi(name) → { name, label, type, x, z, yaw, district }      pois: array of all
✱ heightAt(x, z) → ground y      (0 in the city, slopes down on the beach)
✱ isWater(x, z), waterDepthAt(x, z)       sea level is y = -0.5; deep water (> 1.2 m) is lethal for vehicles
✱ surfaceAt(x, z) → 'asphalt' | 'sidewalk' | 'grass' | 'sand' | 'dirt' | 'water'
✱ isRoad(x, z) → bool
✱ districtAt(x, z) → { id, name }
✱ ambientAt(pos) → { sea: 0..1, city: 0..1, park: 0..1 }
✱ getMinimapData() → { bounds, roads: [{ ax, az, bx, bz, width, kind }], blocks: [{ x, z, w, d, district }], water: [polygon [[x,z]..]], landmarks: [...] }
✱ findSpawn(near: Vector3, { kind: 'car'|'foot', min, max }) → { x, z, yaw } | null
```
Build-time world bake (perf): `node build.mjs` runs tools/bakeWorld.mjs → `dist/assets/world/world.bin` (gzip, ~1.1 MB: layout data,
building variety contexts, the shore-walk prop lattice mask; see src/world/worldBake.js). Its id is compiled into game.js
(`__WORLD_BAKE__`); bootWith() fetches it before the systems are created and createWorldData() / buildings / props use it
(identical results). Harness bundles (no id), file:// pages or a missing / stale file fall back to generating at runtime.

### sky — `world/sky.js` (sky dome, sun/moon/stars, clouds, lighting, weather, ocean, environment map)
```
✱ timeOfDay 0..24 (float hours), setTime(h), timeScale (game minutes per real second, default 1), setTimePaused(bool)
✱ sunDirection: Vector3 (unit, towards the light source — sun by day, moon by night)
✱ nightFactor 0..1 (0 = full day, 1 = deep night)       isNight: bool
✱ weather: 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';  setWeather(type, transitionSec=12)
✱ rain 0..1, wetness 0..1 (roads), wind: Vector3 (m/s)
✱ sun: DirectionalLight, hemi: HemisphereLight
✱ uniforms: { time, night, wetness, rain, wind (Vector3), sunDir (Vector3), sunColor (Color), fogColor (Color) }   each `{ value }`, shared by reference with other shaders (vegetation sway, wet roads, windows)
  sky owns `renderer.toneMappingExposure` (base exposure by time of day); postfx.setExposure() is a multiplier on top
✱ setShadowFocus(position)       shadow frustum follows this point (called by cameraRig)
  → events 'time:hour' {hour}, 'weather:changed' {weather}
```

### fx — `fx/particles.js` (+ `fx/skid.js`, `fx/decals.js`)
```
✱ emit(type, { position, velocity?, normal?, count?, scale?, color? })
      types: smoke exhaust tire_smoke dust sparks muzzle hit_puff debris glass fire explosion water_splash leaves
✱ emitter(type, { position, rate, scale? }) → { position: Vector3 (move it), rate, active, stop() }
✱ tracer(from, to, color?)
✱ skid(key, position, width, intensity 0..1) / endSkid(key)       ground skid ribbons, one ribbon per key
✱ decal(type 'bullet'|'scorch'|'oil', position, normal, size)
✱ flash(position, color, intensity, seconds)                      pooled light flash (muzzle, explosion)
```
### markers — `gameplay/markers.js`
```
✱ add({ position | target (entity), type: 'ring' | 'beacon' | 'arrow' | 'checkpoint', color?, radius?=3, next?: Vector3 }) → marker { position, visible, setColor(c), remove() }
✱ clear(tag?)
```
Purely visual 3D objective markers (glowing ground ring, tall light beacon, bobbing arrow above an entity, race checkpoint arch).

### vehicles — `entities/vehicles.js` (+ `vehiclePhysics.js`, `vehicleHandling.js`, `vehicleModels.js`, frozen `vehicleDefs.js`)
```
✱ list: Vehicle[]
✱ spawn(typeId, { position: [x,y,z] | Vector3, yaw?=0, color?: hex, mode?='physics', plate?: string }) → Vehicle
✱ despawn(vehicle)
✱ nearest(position, maxDist, filter?) → Vehicle|null
Vehicle:
✱ kind 'vehicle', id, type (def id), def, team, group (THREE.Group), body (CANNON.Body)
✱ position (Vector3 live), yaw, velocity (Vector3 live), speed (signed m/s along forward), forward: Vector3
✱ controls { throttle: -1..1 (negative = reverse), brake: 0..1, steer: -1..1 (+ right), handbrake: bool }
✱ driver: entity|null, occupants: entity[]
✱ health, maxHealth (1000), alive, takeDamage(amount, info), repair(), explode()
✱ onFire: bool, wheelsOnGround: 0..4, slip: 0..1, rpm: 0..1, gear: int
✱ mode: 'physics' | 'kinematic' | 'parked';  setMode(m)
      kinematic = cheap rail mode for traffic: setKinematic(x, z, yaw, speed) each frame; still collides with the player
✱ teleport(x, y, z, yaw)        resets velocities
✱ doorPosition(side 'left'|'right', out) → Vector3 world position a character stands at to enter
✱ seatPosition(index, out) → Vector3 world;  seatCount
✱ lights { headlights: bool|'auto', brake (auto), reverse (auto), siren: bool, indicators? }, horn(bool)
✱ setColor(hex), locked: bool, engineOn: bool, isPlayerVehicle: bool (set by player)
  → events 'vehicle:collision' { vehicle, other, otherEntity, speed, point, normal }, 'vehicle:damaged' { vehicle, amount, info }, 'vehicle:destroyed' { vehicle, info }
```
`vehicleModels.js`: `buildVehicleModel(def, { color, plate }) → { group, wheels: [{pivot, spin}]×4 (FL, FR, RL, RR), anchors, setLights(state), setColor(hex), setDamage(0..1), setLOD(level), dispose() }` — the exact interface is documented in the header of `entities/vehicleModels.js`.

### characters — `entities/characters.js` (+ `characterModel.js`, `characterAnim.js`)
```
✱ list: Character[]
✱ create({ preset?: string, seed?: int, position?, yaw?, physics?=true, kind?='ped', team?='civilian', name?, health?=100 }) → Character
✱ remove(character)
   presets: 'player' (Deniz), 'riza', 'selin', 'baron', 'komiser', 'cop', 'gang_a', 'gang_b', 'civilian' (random look from seed), 'worker', 'tourist'
Character:
✱ kind, team, name, group (origin at feet), position (live), yaw, velocity (live), onGround, radius (0.35), height (1.78)
✱ move(dirX, dirZ, speed)       world-space direction + desired speed in m/s (0 = stop). WALK 1.6, RUN 5.2, SPRINT 7.2 exported constants
✱ face(yaw|null)                 lock facing (strafe/aim); null = face movement direction
✱ jump()
✱ state: 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'aim' | 'drive' | 'ragdoll' | 'dead' | 'pose'
✱ setPose(name|null)             scripted poses: 'talk' | 'cower' | 'hands_up' | 'sit' | 'lean' | 'phone' | 'point' | 'cheer'
✱ setAim(on, pitch?=0), recoil(), punch()
✱ rightHand: Object3D (weapon attach), muzzle(out) → world Vector3, head(out), chest(out)
✱ health, maxHealth, armor, alive, takeDamage(amount, info)     → 'character:damaged' { character, amount, info }, 'character:died' { character, info }
✱ ragdoll(impulse: Vector3, seconds?=2.5)    knocked down then gets up if alive
✱ enterVehicle(vehicle, seat=0)  attaches seated (hidden legs ok); exitVehicle(side='left')
✱ vehicle: Vehicle|null
✱ teleport(x, y, z, yaw), setPhysics(bool) (far LOD: no body), setVisible(bool)
✱ body: CANNON.Body|null (group CHARACTER, userData.entity = character)
```
Characters are updated by the `characters` system itself (fixedUpdate + update).

### combat — `gameplay/combat.js`, pickups — `gameplay/pickups.js`
```
✱ WEAPONS: { fist, pistol, smg, shotgun, rifle }   each { id, name (TR), damage, rpm, range, spread, mag, auto, pellets?, melee? }
✱ createInventory(owner) → { current: id, ammo(id) → { mag, reserve }, give(id, ammo), select(id), next(), prev(), has(id), reload(), list() }
✱ fire(owner: Character, origin: Vector3, direction: Vector3, { inventory }) → bool      handles cadence, ammo, spread, raycast, damage, fx, audio
✱ melee(owner)
✱ explode(position, { radius?=7, damage?=250, source? })
✱ autoAim(owner, { range?=45, cone?=0.5 rad, teams?: string[] }) → entity|null
  → events 'combat:shot' { owner, position, weapon }, 'combat:hit' { owner, target, damage, point }, 'combat:kill' { owner, victim, weapon }
pickups:
✱ spawn(type 'money'|'health'|'armor'|'weapon'|'ammo'|'package', position, { amount?, weapon?, respawn?: sec, tag?, onCollect? }) → pickup { remove() }
✱ clear(tag?)      → event 'pickup:collected' { pickup, type, amount }
```

### player — `entities/player.js`
```
✱ kind 'player', team 'player', character: Character, vehicle: Vehicle|null, inVehicle: bool
✱ position (Vector3 live; follows the vehicle while driving), yaw, velocity, health, armor, alive
✱ money, addMoney(delta)                       → 'player:money' { money, delta }
✱ inventory (combat inventory)
✱ spawn({ x, y?, z, yaw }), teleport(x, y, z, yaw)
✱ enterVehicle(vehicle, { instant? }), exitVehicle({ instant? })      → 'player:enterVehicle' { vehicle }, 'player:exitVehicle' { vehicle }
✱ setControl(bool)   (false during cutscenes), frozen
✱ heal(n), addArmor(n), takeDamage(amount, info)
✱ kill(info)        → 'player:wasted' {};  arrest() → 'player:busted' {}       (flow handles the respawn sequence)
```

### cameraRig — `core/camera.js`
```
✱ follow(target, mode 'character' | 'vehicle')       target = { position, yaw, velocity? }
✱ yaw, pitch            orbit angles driven by input.lookX/lookY
✱ aimRay(outOrigin, outDir)        ray through the screen centre (shooting)
✱ forwardXZ: Vector3     camera forward flattened (movement reference)
✱ cinematic({ position, lookAt, fov?, blend?=0 }) / endCinematic(blend=0.6)       scripted shots
✱ orbit(center, { radius, height, speed })           menu / cutscene orbit; orbit(null) stops
✱ shake(intensity 0..1, seconds)
✱ cycleView()            near / far / hood (vehicle);  lookBack: bool
```
Also calls `audio.setListener` and `sky.setShadowFocus` every frame. Camera boom ray-casts against STATIC to avoid clipping.

### culling — `core/culling.js` (+ `core/cullRaster.js`)
CPU frustum + occlusion culling. `game.render()` calls `culling.beforeRender()` / `afterRender()` around every render:
objects it culls get `visible = false` for that render only (owners never see the change; shadow casters are shown again
for the shadow pass). Occluders = building footprint boxes rasterised into a small software depth buffer (Hi-Z).
```
  enabled (occlusion, setting 'occlusion' default true), frustum, setEnabled(on, { all? }),
  stats { tested, occluded, frustumCulled, occluders, shadowSkipped, ms, rasterMs, instCells, instHidden }, debug,
  testBox(x0, y0, z0, x1, y1, z1, occlude?) → 0 visible | 1 occluded | 2 off-screen, testBoxShadow(...),
  registerInstanced(staticInstancedMesh, { cell }), isOccluded(object3D)
```
Big static InstancedMesh batches must not span the city with one bounding sphere: use `registerInstanced` or a cell
window (world/props.js `cull()` compacts its instance buffers to the visible 32 m cells every frame).

### aiDrivers — `ai/aiDrivers.js`, traffic — `ai/traffic.js`
```
aiDrivers:
✱ attach(vehicle, opts?) → Driver;  detach(vehicle)
Driver:
✱ cruise({ speed? })                          follow lanes, obey junction priority, random turns
✱ goto(point, { speed?, obey?=true, arriveRadius?=6, onArrive? })      routes over world.nav
✱ follow(targetEntity, { distance?=12, speed? })
✱ chase(targetEntity, { aggression?=0.6, speed? })                       pursuit / ramming (police, enemies)
✱ flee(fromEntity, { speed? })
✱ race(checkpoints: Vector3[], { skill?=0.7, loop?=false, onCheckpoint?, onFinish? })
✱ stop()         state: string, arrived: bool
traffic:
✱ enabled, density 0..1, setDensity(d), setEnabled(bool), clearArea(position, radius)
✱ list: Vehicle[] currently owned by traffic (moving + parked)
✱ release(vehicle)     traffic stops managing it (the player or a mission took it)
```
### peds — `ai/peds.js`, npcs — `ai/npcs.js`
```
peds:
✱ enabled, density, setDensity(d), setEnabled(bool), clearArea(position, radius), panic(position, radius, seconds?)
✱ list: Character[]
npcs (scripted / combat actors):
✱ spawn({ preset, name?, team, position, yaw?, weapon?: id, health?, accuracy?=0.5, behavior?='idle', tag? }) → Npc
✱ clear(tag?), list
Npc:
✱ character, alive, team
✱ setBehavior('idle' | 'guard' | 'patrol' | 'attack' | 'follow' | 'flee' | 'cower', params?)
✱ attack(target), follow(target, distance?), goTo(point, { run?, onArrive? }), patrol(points)
✱ enterVehicle(vehicle, seat?), exitVehicle()
✱ onDeath: fn|null, remove()
```
### wanted — `gameplay/wanted.js`, police — `ai/police.js`
```
wanted:
✱ level 0..5, setLevel(n), add(points, reason), clear()
✱ state: 'none' | 'pursuit' | 'search'      (search = out of sight, cooling down)
✱ lock(bool)  maxLevel (cap, default 5)  suppressed (bool: crimes ignored)
  → 'wanted:changed' { level, prev }, 'wanted:state' { state }
police:
✱ enabled, setEnabled(bool), units: []      spawns pursuit cars / foot officers / roadblocks according to wanted.level, performs arrests
```
Crime sources (wanted listens): 'combat:shot' near witnesses, 'combat:kill', vehicle hits on peds, car theft, hitting police.

### missions — `story/missions.js` (+ `story/cutscene.js`, `story/data/*.js`)
```
✱ list: [{ id, title, giver, brief, reward, unlocked, done }]
✱ current: { id, title } | null,  active: bool
✱ start(id), abort(), retry()
✱ progress: { done: string[] }  persisted in save under 'story'
  → 'mission:started' { id, title }, 'mission:passed' { id, title, reward }, 'mission:failed' { id, reason }, 'mission:objective' { text }
```
### activities — `gameplay/activities.js`
Shops and side content: respray garage (clears wanted, repairs), weapon shop, hospital/police respawn points, taxi fares, street races, hidden packages.

### ui — `ui/ui.js` (+ `hud.js`, `menus.js`, `dialogue.js`, `minimap.js`)
```
✱ hud.setVisible(bool), hud.setObjective(text|null), hud.setTimer(label, seconds|null), hud.setCounter(label, value|null)
✱ hud.showArea(name)            district / street name flash;   hud.showVehicle(name)
✱ subtitle(who|null, text, seconds?) → Promise     resolves when the line ends or is skipped
✱ notify(text, { icon?, seconds?=4 })
✱ banner({ kind: 'passed'|'failed'|'wasted'|'busted'|'title'|'info', title, subtitle?, reward?, seconds?=4 }) → Promise
✱ fade(alpha 0..1, seconds) → Promise;   letterbox(bool)
✱ prompt(action|null, text?)    contextual hint ("F  Araca bin")
✱ blips.add({ target: entity | {x,z} | Vector3, type: 'objective'|'enemy'|'friend'|'vehicle'|'mission'|'shop'|'police'|'pickup'|'safehouse', color?, label?, route?: bool, tag? }) → blip { remove(), setTarget(t) }
✱ blips.clear(tag?)
✱ menus.showMain(), menus.showPause(), menus.showSettings(), menus.showMap(), menus.showFailed({ reason, onRetry, onQuit }), menus.hide(), menus.isOpen
✱ loading(progress 0..1, label?) / loading(null)
```
DOM layers inside `#ui-root` (z-index): `#hud-layer` 10 · `#touch-layer` 20 (owned by `ui/touch.js`) · `#fx-layer` 25 (fade, letterbox, banners) · `#menu-layer` 30.
Screen zones (landscape): minimap top-left · objective/timer top-centre · wanted/money/weapon top-right (touch pause button sits in the very corner; HUD keeps 60px clear there when `input.scheme === 'touch'`) · joystick bottom-left · action buttons bottom-right · speedometer + subtitles + prompts bottom-centre · notifications under the minimap.
HUD pulls live values itself each frame (player health/armor/money/weapon/ammo, wanted level, vehicle speed, clock, radio).

### postfx — `fx/postfx.js`
```
✱ render(realDt)                 full frame (composer or direct), honours game.quality + adaptive resolution
✱ setDamage(0..1)   red vignette pulse      setSpeed(0..1)   speed blur/fov streaks
✱ setSaturation(0..1.2)  (wasted = 0.1)      setExposure(v)
```
### flow — `gameplay/flow.js`
```
✱ startup(hotData?)              main menu on boot (living-city backdrop)
✱ newGame(), continueGame(), saveGame(), hasSave: bool
✱ respawn(kind 'wasted'|'busted')
```

## 5. Story bible (short)

**Lodos Körfezi** — a fictional Aegean port city: glass-tower *Merkez* (downtown), red-roofed *Eski Çarşı* (old bazaar, clock tower),
container port *Liman*, beach strip *Kordon* (palms, hotels, lighthouse *Fener*), hillside villas *Yamaçlar*, industrial *Sanayi*.
*Lodos* is the south-west storm wind; the city says "Lodos esince herkesin maskesi düşer".

- **Deniz Karaca** (player) — former rally mechanic, back in town after 5 years to save the family garage.
- **Rıza Usta** — old garage owner, Deniz's mentor (warm, dry humour).
- **Selin Aksoy** — fixer / tech brain, runs a boat repair shop as a front.
- **Haldun "Baron" Vural** — owns half the port; the antagonist.
- **Komiser Aydan Tekin** — a commissioner who is not entirely clean, not entirely dirty.

Tone: sun-bleached crime drama with dry humour. No real brands, places, songs or people.

## 6. Photographic assets (Poly Haven, CC0) — `game.assets` (src/core/assets.js)

Real PBR textures, HDR sky panoramas and prop models downloaded by `tools/fetch-assets.py` + `tools/pack-models.mjs` into
`lodos/assets/` (committed; credits in `assets/CREDITS.md`). Served next to the page under `assets/` (dist, Android, and
the harness/e2e servers — both now serve over http, so `fetch` works in tests). `await game.assets.ready` happens before any
system init. **Every use must keep a procedural fallback** for when `game.assets.available` is false (single-file build).

- Texture slots (1024², `albedo` sRGB / `normal` GL / `arm` = AO·roughness·metalness in R·G·B): asphalt, asphalt_worn,
  sidewalk, plaza, cobble, concrete, sand, grass, dirt, rock, plaster, plaster_old, brick, roof_tiles, metal_corrugated, concrete_wall.
  `const t = await game.assets.texture('asphalt', { repeat: [u, v] })` → `{ albedo, normal, arm }`. Use with
  MeshStandardMaterial `{ map: albedo, normalMap: normal, aoMap/roughnessMap/metalnessMap: arm }` (aoMap needs uv1 — or skip AO).
- Skies: `game.assets.skyKeys` → keyframes `night 0, dawn 5.6, sunrise 6.6, morning 8.5, noon 12.5, afternoon 15.5, late 17.8,
  sunset 19.2, dusk 20.1` (+ `overcast`, hour −1) — one location photographed through a day. `await game.assets.sky(key)` →
  equirect RGBM texture (linear rgb = tex.rgb * tex.a * meta.maxValue), with sunAzimuth / sunElevation measured per key.
- Models (`game.assets.modelIds`, `modelInfo(id)` → triangles / size in metres): painted_wooden_bench, Barrel_01, barrel_03,
  old_tyre, wooden_crate_01/02, plastic_monobloc_chair_01, outdoor_table_chair_set_01, planter_pot_clay, metal_trash_can,
  street_lamp_01 (3.9 m), street_lamp_02 (1.7 m wall/short lamp), fire_hydrant, concrete_road_barrier_02, utility_box_01,
  exterior_aircon_unit, modular_street_seating, covered_car, WetFloorSign_01, trashbag, plastic_crate_02, wooden_barrels_01,
  security_light. `await game.assets.modelParts(id)` → `[{ geometry, material }]` (origin at base centre) for InstancedMesh;
  `await game.assets.model(id)` → a Group clone.
- Adding more: edit the lists in `tools/fetch-assets.py`, run it, then `node tools/pack-models.mjs`. Only the hosts
  api.polyhaven.com / dl.polyhaven.org (and ambientcg.com) are reachable from this environment. Keep everything CC0.

## Downloaded model packs (v2.10)
- `assets/models/characters/` — Microsoft Rocketbox avatars (MIT) packed by `tools/pack-characters.mjs`; `src/entities/characterSkins.js` skins the hidden procedural rig (which still drives animation, IK, seating, hitboxes). Procedural bodies remain the fallback and far LOD.
- `assets/trees/` — photo-textured trees (CC0 leaf/bark photos) baked by `tools/bake-tree-textures.py` + `tools/bake-trees.mjs`; runtime in `src/world/treeModels.js` and `src/world/groundCover.js`. Procedural trees remain the fallback.

## Vehicles v2.12 — downloaded models, two-wheelers, boats
- `assets/models/vehicles/` — packed GLBs (`tools/pack-vehicles.mjs <download dir>`; sources / licences in `assets/CREDITS.md`):
  `yildirim` (Khronos "CarConcept", CC-BY 4.0, rebadged "Yıldırım EV"), `kartal` (motorbike), `lodos23` (speedboat),
  `cektiri` (fishing skiff) — previs-props CC0. Loaded by `entities/vehicleModelExtra.js` during `vehicles.init`; each has
  a procedural fallback (lofted body / procedural bike / hull). Vertex-coloured (no textures), detail-shader layout, so lamps,
  plates, paint tint, wear, dents and LODs work as on the procedural cars. `tools/inspect-glb.mjs` prints a GLB's tree.
- `vehicleDefs`: optional `glb`, `kind: 'bike' | 'boat'`, `riderPose` ('ride' = astride pose in characterAnim), `helmet`,
  `draft` (boats). New ids: `yildirim`, `kartal`, `serce` (scooter), `yunus` (jet ski), `lodos23`, `cektiri`.
- Bikes run the normal raycast sim on a narrow virtual track, held upright by vehicles.js; the drawn model + seated rider lean
  into turns (`vehicle.lean`); a crash above 8.5 m/s throws the rider off; traffic bikes show a stand-in rider.
- Boats: `entities/boatPhysics.js` BoatSim (buoyancy on sea level −0.5 + swell, planing, stern thrust only in the water →
  no driving on land, aground friction, self-righting). Spray + foam wake (`fx/boatWake.js`, one draw call). Moored at the
  piers by `entities/vehicleMarina.js` (vehicles.marina). Board from a pier or while swimming alongside; leaving puts the
  player on a pier / quay next to the hull when there is one, else into the water.
- Lighting: `fx/vehicleGlow.js` instanced lamp halos (one draw call), potato paint = Phong + fresnel sheen
  (`vehicleModelMaterials.setPaintShading`), medium+ keep the clearcoat PBR paint with the sky env map.
- Dev menu "Araç" tab: Motosiklet / Deniz araçları groups; boats spawn on the nearest open water (or the nearest mooring)
  with the player aboard (`devmenu.cheats.spawnBoat`).

## Vehicles v2.13 — downloaded traffic cars (textured packs)
- `tools/pack-cars.mjs <download dir> [id ...]` packs the traffic cars into `assets/models/vehicles/<id>.glb` + one texture
  atlas per car `<id>.webp` (1024 high) / `<id>@512.webp` (sources, authors, licences in `assets/CREDITS.md`; logos painted
  out, fictional names / plates): `sardalya` (hatch), `taksi` (taxi), `meltem` (sedan, police), `bozkir` (suv, police_suv),
  `yoruk` (pickup), `hamal` (van, swat — a 7 m minibus), `otobus` (new def, 12 m city bus, trafficWeight 0) — gazebo_models
  CC-BY 3.0 / Webots CC-BY 4.0 + Apache-2.0 — and the vertex-coloured `firtina` (super; three.js "Ferrari 458" CC-BY 4.0, an
  open spider: `GLB_INFO.open`). The defs follow the models' real dimensions (wheelBase / track / wheelRadius / length).
- Textured GLB layout: `body` (POSITION, NORMAL, TEXCOORD_0 normalized u16, COLOR_0, _AUX), optional `glass`, `wheel`, `far`.
  `vehicleModelExtra.texType` builds the type record with `type.tex` (the atlas, 512 variant when `quality.textureSize` <
  1024); `vehicleModels` then gives the per-vehicle detail material that map (`createDetailMaterial(map)`), uses it for the
  wheels too and leaves the paint mesh empty → 5–6 draws at LOD0, 1 at LOD1, near ≤ 9k triangles.
- Detail shader: atlas alpha 0.5..1 = paint mask (tint where `aux.w · (2a − 1) > 0.5`; WebP drops colour under alpha 0);
  uv.x > 1.5 samples the shared livery / plate atlas (`uAtlas`; > 3.5 without the plate offset) so taxi signs, checker
  bands, POLİS decals (`sideDecal`, hugging the side surface) and plates work on textured cars; lamp glow is limited to
  unpainted texels (`uTexd`).
- Still procedural (and the fallback of every pack): `sport`, `muscle`, `truck`, the Akbaba pair, the armour.

## Side events v3 — jobs, races, stadium (`gameplay/jobs.js`, `races.js`, `stadium.js`)
- Registered after `activities`: `jobs` (vehicle jobs: taxi / ambulans / itfaiye / police vigilante / serce courier, endless
  levels, perks saved under `jobs`), `races` (6 open races: 2 street, 2 motorbike, 2 boat; records under `races`),
  `stadium` (Kadıköy Stadyumu gate → 8 Parkuru / Yıkım Derbisi / Toprak Parkuru; records under `stadium`). Races and stadium
  events run through `missions.launch` (side missions). Helpers: `eventKit.js` (Path, TrackDriver off-road AI, instanced
  course rings + start flags), `eventUI.js` (event key plate J / 2 / tap, nitro plate, race panel, results card, picker;
  shared instance at `game.jobs.ui`), `raceRunner.js`, `jobTypes.js`, `waterCannon.js` (fire-truck monitor, FIRE button).
- New vehicle defs `ambulans` (Hamal pack, livery 'ambulance') and `itfaiye` (procedural truck, livery 'fire'); atlas regions
  `ATLAS.ambulance` / `ATLAS.fire`. ui blips may carry `badge` (a minimapIcons PLACE kind) — drawn as that badge, never
  pinned to the radar edge.

## Body stats, skills, gyms (`gameplay/fitness.js`, `gym.js`)
- System `fitness` (game.fitness; registered after `stadium`): San Andreas style body stats Kas / Yağ / Dayanıklılık (0..100)
  and skills (0..1000: Acemi < 350 ≤ Orta < 1000 = Usta) for pistol / smg / rifle / shotgun / sniper (hits, kills, head
  shots), driving, motorbike, cycling (bicycles: def.pedal), flying, swimming. Saved under `fitness` (flow:saved, newGame
  resets, continue reloads). Data + rules: `fitnessData.js`; DOM (sprint-stamina bar under the health bars, stat toasts,
  pause-menu "İstatistikler" panel): `fitnessUI.js`. Dev menu: Oyuncu → "Vücut ve beceriler" (`devmenu.cheats.fitness(kind)`).
- Hooks it drives (all optional, default = old behaviour): `combat.modifiers` { melee(owner), weapon(owner, id) }
  (damage / knock / strike / cadence / reach; spread / reload / fire rate), `playerFoot` asks `fitness.canSprint()`,
  `sprintSpeed(base)`, `assistRange(weaponId)`; Character `swimMul` / `climbRate`; VehicleSim `gripMul` / `stabMul`;
  Vehicle `throwMul` (bikes); Aircraft `skillK` (aircraftFlight). Muscle raises `character.maxHealth` (100 + 0.3·kas).
- Body shape: `entities/bodyShape.js` widens bones across their length inside the bone matrices (realistic skin:
  `skin.setShape(girth)`; procedural body: own `skeleton.update`) — no new geometry, animation / IK untouched.
- Fighting styles (temel, boks, kickboks, sokak): combos of strikes from `entities/characterStrikes.js` (jab, hook,
  uppercut, kicks, knee, elbow) played through `character.punch(kind)` → `anim.punch(kind)`; NPCs with
  `character.fightStyle` use them too. `anim.overlay` (fn(anim, T, dt, hipsY) → hipsY) = exercise poses.
- System `gym` (game.gym): three "Demir Spor" gyms (Üsküdar near the start, Beşiktaş, Kadıköy) on free buildings found
  at runtime (facade on a sidewalk), fronts in 3 draw calls, map badge 'gym' (minimapIcons). Interior = room kind 'gym'
  (`gymRoom.js`, registered in `interiorRooms.ROOM_BUILDERS`) entered through `activities.interiors`; minigames
  (`gymGames.js`): bench / dumbbells (alternate taps), treadmill / bike (pace zone; fall off the treadmill), punching bag
  (timed hits), trainer sparring → style learned. Gym gains are capped per game day.

## Gear v1 — parachute, jetpack, bicycles (`gameplay/gear.js`, system `gear` after `stadium`)
- Helpers: `gearParachute.js` (freefall / canopy motor + ram-air canopy, lines, pack), `gearJetpack.js` (backpack, flames,
  thruster loop 'fire', hover / up / down motor), `gearBicycle.js` (crank sets, pedalling pose, mashing, bunny hop,
  surfaces, ambient cyclists), `gearUI.js` (altimeter, touch plates via `input.touch.addZone`, key hints).
- Character hooks (`characters.js`, gear block): `character.gearMotor { fixed(ch, h, body) → bool }` takes over the fixed
  step (NORMAL phase, after ragdoll / climb), `gearPose` (→ `anim.in.gear`; a seated rider reads `vehicle.gearPose`),
  `gearMove(out, consume)`, `resetFall()`. Pose layer `entities/characterAnimGear.js` (freefall / chute / jetpack / pedal).
- Parachute: save key `gear { chute }`; any fall < −9 m/s with > 20 m below starts the freefall; "Paraşüt aç" (Space /
  plate) → canopy; no parachute = crash (normal fall damage) or swim. `playerVehicle.exit()` asks `gear.bailOut(plane)`
  while airborne (automatic parachute, "Paraşütle atla" hint via `gear.bailHint`). Pickups: Galata gallery (+ ticket lift),
  bridge tower tops, Kız Kulesi balcony; airport hangar counter 150 ₺. Camera: aircraft chase on a proxy while falling.
- Jetpack: dev menu, pickups at the military helipad / behind airport Hangar 2; Space·YUKARI up, Ctrl·X·AŞAĞI down;
  pistol / SMG only while flying; dropped when entering a vehicle, lost on death.
- Bicycles: `vehicleDefs` `pedal: true` (kind 'bike'): `kumru` (citybike), `cekirge` (bmx), `karaca` (mtb, `offroad`);
  models `entities/vehicleModelBicycle.js` (via `vehicleModelExtra.extraType`), one-gear handling in `vehicleHandling`
  (pedal defs: launch target = 75 % of the top speed), no engine sound / exhaust / radio, `throwSpeed`. Racks near
  POIs (+ Belgrad trail head) spawn a parked bicycle when the player comes within 140 m. Dev menu: Araç → Bisiklet,
  Ekipman (Paraşüt ver, Jetpack, Serbest düşüş, Uçaktan atla).

## Leisure v3 — casino, barber / tattoo, dating (`gameplay/casino.js`, `salon.js`, `dating.js`)
- Registered after `activities`: `casino`, `salon`, `dating`. Their walk-in places are NOT world POIs: `gameplay/venues.js`
  picks a real layout building near a target point (front face on a sidewalk + road, away from POIs / other venues),
  dresses its door (lit name sign, canopy, floor ring; built only within ~260 m) and enters a `world/interiors.js` room on
  foot. Rooms live in `world/leisureRooms.js` (registered into `interiorRooms.ROOM_BUILDERS`): `casino`, `barber`,
  `tattoo`, `lokanta`, `club`; specs add `spots` (interaction points the modules read through `interiors.spec`).
  `activitiesShops.SHOP_KINDS` has matching entries (never POI-matched) for titles; minimap badges `casino`, `barber`,
  `tattoo`, `date` (minimapIcons PLACE).
- Casino "Altın Boğaz Kulüp" (Beşiktaş): rules in `casinoGames.js` (European roulette, blackjack S17 3:2 + double,
  3-reel slot RTP ≈ 90.5 %, 6-horse race with ≈ 15 % margin), panels in `ui/casinoUI.js` (#casino-layer z 28); table
  limits `casino.LIMITS`; stats saved under `casino`.
- Salon: 3 barbers + 2 tattoo parlours; look rendering in `entities/charStyle.js` (head-texture repaint by bind-pose
  rasteriser, hair / beard shells built from the scan's own scalp triangles on the HEAD bone, tattoo decal SkinnedMeshes
  sharing the body skeleton and inked only on skin-coloured texels). Saved under `style`.
- Dating: 4 partners (`datingData.js`), plans yemek / kahve (lokanta, Moda), dans (club, Beyoğlu, rhythm minigame),
  gezinti (rated drive); phone calls on `time:hour`; meter rewards (outfit, car, perk, cash); saved under `dating`.
  UI `ui/datingUI.js` (#date-layer z 28).

## Property v3 — homes, businesses, garages (`gameplay/property.js`, `propertyData.js`)
- Registered after `activities` (with `modShop`): 5 homes (Hasanpaşa gecekondu, Moda / Beşiktaş flats, Levent çatı katı,
  Tarabya yalısı) + 4 businesses (Üsküdar çay ocağı, Şişli dönerci, Ataşehir oto galeri, Ortaköy gece kulübü). Placement
  is resolved at runtime: the kerb parking spot nearest a hint is the door (sidewalk point on its right-hand side), the
  next spots on the same edge are the home's garage slots.
- For sale: red "SATILIK" boards with the price (one merged unlit mesh for all boards: `gameplay/siteSigns.js` atlas),
  green door ring (markers streamed within 170 m), minimap badge `forsale` labelled "Satılık · name · price"
  (`gameplay/placeIcons.js` adds PLACE kinds `forsale` / `home` / `business` / `tuning` via `minimapIcons.GLYPH_EXTRA`).
  Walking into the ring opens a confirm card (`ui/modShopUI.js createConfirm`).
- Homes: interior via a second `world/interiors.js` instance (room kinds in `world/interiorHomes.js`, registered into
  `interiorRooms.ROOM_BUILDERS`; specs add `bed`, `wardrobe`, `wardrobeView`, `wardrobeStand`). Bed → "Uyu ve kaydet":
  clock → 08:00, full health, `flow.saveGame()` with the save position patched to the street door (also on any autosave
  while inside). Wardrobe = outfits already owned (`activities.wardrobe`). Garage slots store the vehicle the player
  leaves in them (type, colour, plate, health, `vehicle.mods`); stored cars are spawned while the player is within 190 m.
- Businesses: income / 24 per game hour (sleeping counts) up to `cap`; collect at the door. Save key `property`.

## Mod shop v3 — Kaporta Ustası + Hızlı Boya (`gameplay/modShop.js`, `modParts.js`, `modData.js`)
- 3 tuning bays + 4 pay'n'spray bays (parking-lot bays nearest hints), drive-in portals (one merged mesh), badges `tuning`
  / `respray`. Tuning menu `ui/modShopUI.js` (bottom-sheet carousels, live preview, camera orbit). `modShop.apply(vehicle,
  mods)` is the single entry (property garages restore through it); `vehicle.mods` holds the bought parts.
- Visuals (`modParts.createModVisual`): spoiler / scoop / skirts / exhaust tips / 6 rim designs in ONE extra mesh that
  shares the car's own detail material (paint-masked parts follow `uPaint`, rim vertices tagged `WHEEL_ID + i` ride the
  wheels through `uWheel`) — works for procedural and textured cars alike; neon = one additive ground quad; nitro flame
  cones only while boosting; paint finish (matte / pearl / gloss) swaps the procedural paint mesh material; tint = tinted
  clone of the clean glass; lowering offsets the body meshes and lifts the wheel pivots.
- Gameplay: nitro (N / NİTRO, 2–10 shots, forward force + flame), hydraulics (G / ZIPLA hop, steer = tilt), engine /
  brake upgrades via a per-vehicle handling clone (`vehicle.sim.H`), bass boost (`vehicle.bassBoost` → lowshelf in
  `audio/radio.js`, scaled by the radio volume). Hızlı Boya: refused while `wanted.state === 'pursuit'`, else door, fade,
  repair + random colour + wanted cleared, 100 ₺ (first visit free; save key `modShop`).
