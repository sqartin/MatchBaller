// Debug / test hooks. Reachable as window.__LODOS.debug. Never required by gameplay code.
export function createDebug(game) {
  const debug = {
    name: 'debug',
    /** Summary used by automated tests. */
    snapshot() {
      const p = game.player;
      return {
        mode: game.mode, paused: game.paused, ready: game.ready, errors: game.errors.length,
        fps: Math.round(game.stats.fps), drawCalls: game.stats.drawCalls, triangles: game.stats.triangles,
        quality: game.quality.name, renderScale: game.renderScale,
        player: p && !p.isStub && p.position ? { x: +p.position.x.toFixed(2), y: +p.position.y.toFixed(2), z: +p.position.z.toFixed(2), inVehicle: !!p.inVehicle } : null,
        wanted: game.wanted && !game.wanted.isStub ? game.wanted.level : 0,
        mission: game.missions && !game.missions.isStub && game.missions.current ? game.missions.current.id : null,
      };
    },
  };
  return debug;
}
