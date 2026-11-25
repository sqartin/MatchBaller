// Title-screen camera: a slow cinematic reel around the Boğaz Köprüsü (dolly, tower, wide, lateral), cut through a short
// dip to black. Drives game.cameraRig.cinematic() every frame with a reused shot object (no allocation) and owns a dip
// element inside the given host. Without a real camera rig or a world bridge it does nothing (the rig's menu orbit runs).
// createTitleCam(game, host) → { update(realDt, want), stop(), active, shot (index) }
const DIP_IN = 0.45, DIP_OUT = 0.7;
const ease = (t) => t * t * (3 - 2 * t);
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);

export function createTitleCam(game, host) {
  const dip = document.createElement('div');
  dip.className = 'lm-dip';
  host.appendChild(dip);
  const pos = [0, 0, 0], look = [0, 0, 0];
  const shotObj = { position: pos, lookAt: look, fov: 50, blend: 0 };
  let shots = null, idx = 0, t = 0, active = false, dipA = 0, dipShown = -1;

  function rigOk() { const r = game.cameraRig; return !!r && r.isStub !== true && typeof r.cinematic === 'function'; }

  function build() {
    const w = game.world;
    const B = w && w.isStub !== true && w.layout && Array.isArray(w.layout.bridges) ? w.layout.bridges[0] : null;
    if (!B || !Array.isArray(B.towers) || B.towers.length < 2) return null;
    const xm = num(B.xm), z = num(B.z), tW = num(B.towers[0].x), tE = num(B.towers[1].x), th = Math.max(40, num(B.towerHeight, 80));
    // [from xyz, to xyz, look-from xyz, look-to xyz, fov, seconds]
    return [
      [[xm - 40, 9, z + 340], [xm + 12, 12, z + 250], [xm, th * 0.55, z], [xm, th * 0.5, z], 48, 10],
      [[tW + 70, 30, z + 78], [tW + 34, 38, z + 48], [tW, th, z], [tW + 140, th * 0.62, z], 56, 9],
      [[xm + 70, 115, z - 170], [xm + 20, 104, z - 70], [xm - 320, 12, z + 700], [xm - 260, 8, z + 720], 58, 11],
      [[tE + 190, 40, z + 26], [tE + 105, 36, z + 22], [tW, 30, z], [tW + 40, 32, z], 44, 9],
    ];
  }

  function ground(x, z) { const w = game.world; try { return w && typeof w.heightAt === 'function' ? num(w.heightAt(x, z)) : 0; } catch (e) { return 0; } }

  function place(k) {
    const s = shots[idx], a = s[0], b = s[1], la = s[2], lb = s[3];
    const e = ease(Math.min(1, Math.max(0, k)));
    for (let i = 0; i < 3; i++) { pos[i] = a[i] + (b[i] - a[i]) * e; look[i] = la[i] + (lb[i] - la[i]) * e; }
    const g = ground(pos[0], pos[2]) + 5;
    if (pos[1] < g) pos[1] = g;
    shotObj.fov = s[4];
    try { game.cameraRig.cinematic(shotObj); } catch (err) { stop(); }
  }

  function setDip(a) {
    const v = Math.round(a * 100) / 100;
    if (v === dipShown) return;
    dipShown = v;
    dip.style.opacity = String(v);
    dip.style.display = v > 0 ? 'block' : 'none';
  }

  function start() {
    shots = shots || build();
    if (!shots || !rigOk()) return false;
    active = true; idx = 0; t = 0; dipA = 1;
    place(0);
    return true;
  }

  function stop() {
    if (!active) return;
    active = false;
    try { if (rigOk() && typeof game.cameraRig.endCinematic === 'function') game.cameraRig.endCinematic(0); } catch (e) { /* optional */ }
    setDip(0);
  }

  function update(realDt, want) {
    if (!want) { stop(); return; }
    if (!active && !start()) return;
    const dt = Math.min(0.1, Math.max(0, num(realDt)));
    t += dt;
    const dur = shots[idx][5];
    if (t >= dur) { idx = (idx + 1) % shots.length; t = 0; }
    place(t / shots[idx][5]);
    // dip: fade up at the start of a shot, down before its end
    const left = shots[idx][5] - t;
    dipA = t < DIP_OUT ? 1 - t / DIP_OUT : left < DIP_IN ? 1 - left / DIP_IN : 0;
    setDip(Math.max(0, Math.min(1, dipA)));
  }

  return {
    update, stop,
    get active() { return active; },
    get shot() { return idx; },
    dispose() { stop(); dip.remove(); },
  };
}
