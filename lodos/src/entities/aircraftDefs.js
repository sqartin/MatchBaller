// Aircraft definitions (frozen data) for the 'aircraft' system (entities/aircraft.js).
//   Units: metres, m/s, radians. Body frame: +Z forward, +Y up, +X LEFT (same as the cars); origin = CG.
//   gearH     CG height above the wheel contact patch (parked, level)
//   flight    arcade aero constants used by entities/aircraftFlight.js:
//     kL        lift per (m/s)² per unit CL (m/s² ⋅ s²/m²):  a_lift = kL · V² · CL(alpha)
//     CL0, CLa  CL = CL0 + CLa · alpha  up to aStall (then the lift breaks down)
//     cd0, ki   drag  a_drag = (cd0 + ki · CL²) · V²
//     thrust    static thrust acceleration (m/s²) at full throttle; vProp: speed at which a propeller's thrust is gone
//     maxG      lift is capped at maxG · g (g limiter: the elevator can never pull more)
//     vCtrl     control surfaces reach full authority at this airspeed
//     vRot      rotation speed: on the ground the nose can only be raised near it (takeoff ≈ vRot)
//     vStall    reference stall speed (HUD warning, stall break)
//     pitchRate, rollRate, yawRate (rad/s at full deflection and full authority), kAlpha, kBeta (stability, 1/s)
//     rotMax    max nose-up pitch on the wheels (tail clearance); steerRate nose-wheel turn rate at taxi speed
//     brake     wheel brake deceleration (m/s²); roll: rolling resistance (m/s²)
//     topSpeed  km/h, used by HUD / camera only
export const AIRCRAFT_DEFS = Object.freeze({
  marti: Object.freeze({
    id: 'marti', name: 'Martı', kind: 'prop', reg: 'TC-LDS',
    length: 7.9, width: 9.4, height: 2.75, span: 9.4, gearH: 1.15, mass: 1050, health: 650, topSpeed: 235,
    seats: 2, seat: [[0.3, 0.02, 0.5], [-0.3, 0.02, 0.5]], headroom: 1.05, door: 1.65,
    tail: 4.3, nose: 3.4,
    flight: Object.freeze({
      kL: 0.0235, CL0: 0.15, CLa: 5.0, aStall: 0.27, cd0: 3.3e-4, ki: 0.002, thrust: 4.4, vProp: 95, maxG: 4,
      vCtrl: 30, vRot: 30, vStall: 16.7, pitchRate: 1.0, rollRate: 1.9, yawRate: 0.45, kAlpha: 3.2, kBeta: 2.2, kSide: 1.8,
      rotMax: 0.16, steerRate: 0.9, brake: 4.2, roll: 0.25, idle: 0.05,
    }),
  }),
  simsek: Object.freeze({
    id: 'simsek', name: 'Şimşek', kind: 'jet', reg: 'TC-SMK',
    length: 9.6, width: 7.8, height: 2.9, span: 7.8, gearH: 1.05, mass: 3800, health: 900, topSpeed: 430,
    seats: 1, seat: [[0, 0.1, 1.75]], headroom: 1.0, door: 1.4,
    tail: 4.9, nose: 4.7,
    flight: Object.freeze({
      kL: 0.0064, CL0: 0.08, CLa: 4.4, aStall: 0.3, cd0: 5e-4, ki: 0.0016, thrust: 7.2, vProp: 0, maxG: 6,
      vCtrl: 55, vRot: 48, vStall: 33, pitchRate: 1.3, rollRate: 3.2, yawRate: 0.4, kAlpha: 3.6, kBeta: 2.6, kSide: 1.6,
      rotMax: 0.19, steerRate: 0.75, brake: 5.2, roll: 0.22, idle: 0.08,
    }),
  }),
});
export const AIRCRAFT_IDS = Object.freeze(Object.keys(AIRCRAFT_DEFS));
