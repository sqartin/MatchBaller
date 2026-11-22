// Absorbing placeholder used while a real system is not implemented / not loaded in a harness.
// Any method call is a no-op returning undefined; list-like props are empty arrays.
const LISTS = new Set(['list', 'all', 'units', 'stations', 'weapons']);
const HOOKS = new Set(['init', 'fixedUpdate', 'update', 'lateUpdate', 'frameUpdate', 'dispose', 'render', 'step', 'stepFixed', 'interpolate', 'then']);
export function makeStub(name) {
  const noop = () => undefined;
  return new Proxy({ name, isStub: true }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || HOOKS.has(prop)) return undefined;
      if (LISTS.has(prop)) return [];
      return noop;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}
