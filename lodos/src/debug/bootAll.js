// Full boot: every system from src/systems.js. Used by the shipped game and the end-to-end tests.
import { bootWith } from './boot.js';
import { SYSTEMS } from '../systems.js';

/** @param {{only?: string[], without?: string[], start?: boolean, mode?: string, camera?: object}} [opts] */
export function boot(opts = {}) {
  const map = {};
  for (const [name, factory] of SYSTEMS) {
    const on = opts.only ? opts.only.includes(name) : !(opts.without && opts.without.includes(name));
    if (on) map[name] = factory;
  }
  return bootWith(map, opts);
}
