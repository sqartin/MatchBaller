// health — player health mechanic layered on top of player.js (owned by gameplay/activities.js, which creates it and
// calls update(dt) from its own update; it is NOT a registered system).
//   Regeneration   after REGEN_DELAY s without damage, health slowly refills up to REGEN_CAP of maxHealth (never above).
//                  Food / hospital heal above the cap. Armor absorbing bullets is done by characters.takeDamage.
//   Low health     below LOW_RATIO: heartbeat (audio 'heartbeat' when the bank has it, otherwise a soft low thump made
//                  from 'land'), a stronger postfx.setDamage pulse on each beat (player.js keeps its own vignette), and a
//                  one-off "Sağlık düşük" hint (again only after recovering above the line).
// API: createHealth(game) → { update(dt), reset(), sinceHit (s), regenerating (bool), low (bool), dispose(),
//                            REGEN_DELAY, REGEN_CAP, REGEN_RATE, LOW_RATIO }
// Events: 'health:low' { health }, 'health:regen' { health } (regeneration finished at the cap).
export const REGEN_DELAY = 6, REGEN_CAP = 0.5, REGEN_RATE = 4, LOW_RATIO = 0.3;

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && s.isStub !== true;

export function createHealth(game) {
  const evLow = { health: 0 }, evRegen = { health: 0 };
  let sinceHit = 999, regenerating = false, low = false, hinted = false, beatT = 0, carry = 0;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('activities', 'health', err); return undefined; } };
  const offs = [
    game.events.on('player:damaged', () => { sinceHit = 0; regenerating = false; carry = 0; }),
    game.events.on('player:spawned', () => { sinceHit = 999; low = false; hinted = false; }),
  ];

  function heartbeat(k) {
    const a = game.audio;
    if (!real(a) || typeof a.play !== 'function') return;
    safe(() => {
      if (typeof a.has === 'function' && a.has('heartbeat')) { a.play('heartbeat', { volume: 0.5 + 0.5 * k }); return; }
      a.play('land', { volume: 0.35 + 0.35 * k, pitch: 0.5 });
      a.play('land', { volume: 0.25 + 0.25 * k, pitch: 0.45, delay: 0.17 });
    });
  }

  function update(dt) {
    const p = game.player;
    if (!real(p) || game.mode !== 'play') return;
    if (p.alive === false || p.wasted === true) { regenerating = false; low = false; return; }
    sinceHit += dt;
    const max = num(p.maxHealth, 100) || 100, hp = num(p.health, max), cap = max * REGEN_CAP;
    // regeneration (in whole points so player.heal sees integers; carry the fraction)
    if (sinceHit >= REGEN_DELAY && hp < cap) {
      regenerating = true;
      carry += REGEN_RATE * dt;
      if (carry >= 1) {
        const n = Math.min(Math.floor(carry), cap - hp);
        carry -= Math.floor(carry);
        if (n > 0) safe(() => p.heal(n));
        if (num(p.health) >= cap - 1e-6) { regenerating = false; evRegen.health = num(p.health); game.events.emit('health:regen', evRegen); }
      }
    } else regenerating = false;
    // low health feedback
    const r = num(p.health, max) / max;
    if (r < LOW_RATIO) {
      const k = 1 - r / LOW_RATIO;
      if (!low) { low = true; evLow.health = num(p.health); game.events.emit('health:low', evLow); beatT = 0; }
      beatT -= dt;
      if (beatT <= 0) {
        beatT = 1.05 - 0.4 * k;                       // faster when worse
        heartbeat(k);
        safe(() => game.postfx.setDamage(0.3 + 0.4 * k));
      }
      if (!hinted) {
        hinted = true;
        const u = game.ui;
        if (real(u)) safe(() => u.notify('Sağlık düşük — burger ye ya da hastaneye git.', { icon: 'warn', seconds: 5 }));
      }
    } else {
      low = false;
      if (r > LOW_RATIO + 0.1) hinted = false;
    }
  }

  return {
    REGEN_DELAY, REGEN_CAP, REGEN_RATE, LOW_RATIO,
    update,
    get sinceHit() { return sinceHit; },
    get regenerating() { return regenerating; },
    get low() { return low; },
    reset() { sinceHit = 999; regenerating = false; low = false; hinted = false; carry = 0; },
    dispose() { for (const off of offs) off(); offs.length = 0; },
  };
}
