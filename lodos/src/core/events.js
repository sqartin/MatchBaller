// Minimal synchronous event bus. Listener errors never break the emitter.
// Perf (wave 3): emit() does not allocate. The listener array is copy-on-write while an emit of that event runs
// (on / off during an emit replace the array instead of mutating it), so the semantics are the same as iterating a
// copy: listeners added during an emit are not called by it, listeners removed during it still are.
class Listeners {
  constructor() { this.a = []; this.iter = 0; }
  get length() { return this.a.length; }   // (tests count listeners through _m)
}
export class Events {
  constructor() { this._m = new Map(); }
  _rec(name) {
    let r = this._m.get(name);
    if (!r) { r = new Listeners(); this._m.set(name, r); }
    return r;
  }
  on(name, fn) {
    const r = this._rec(name);
    if (r.iter > 0) r.a = r.a.slice();
    r.a.push(fn);
    return () => this.off(name, fn);
  }
  once(name, fn) {
    const off = this.on(name, (p) => { off(); fn(p); });
    return off;
  }
  off(name, fn) {
    const r = this._m.get(name);
    if (!r) return;
    const i = r.a.indexOf(fn);
    if (i < 0) return;
    if (r.iter > 0) r.a = r.a.slice();
    r.a.splice(i, 1);
  }
  emit(name, payload) {
    const r = this._m.get(name);
    if (!r) return;
    const list = r.a;
    if (list.length === 0) return;
    r.iter++;
    try {
      for (let i = 0; i < list.length; i++) {
        try { list[i](payload); } catch (err) { console.error(`[events] listener for "${name}" threw`, err); }
      }
    } finally { r.iter--; }
  }
}
