// Lists opaque scene materials that do not write depth (sky-last ordering check) + transparent ones' render orders.
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game, R } = Q;
game.flow.startup({}); await Q.run(1); game.flow.newGame(); await Q.run(5);
const seen = new Map();
game.scene.traverse((o) => {
  if (!o.material) return;
  for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
    const k = (o.name || o.parent && o.parent.name || o.type) + '|' + (m.name || m.type);
    if (!m.transparent && (!m.depthWrite || !m.depthTest)) seen.set('OPAQUE-NODEPTH ' + k, `ro${o.renderOrder} dw${m.depthWrite} dt${m.depthTest} blend${m.blending}`);
    if (m.transparent) seen.set('T ' + k, `ro${o.renderOrder} dw${m.depthWrite} dt${m.depthTest}`);
  }
});
R.mats = [...seen.entries()].map(([k, v]) => k + ' ' + v);
Q.finish();
