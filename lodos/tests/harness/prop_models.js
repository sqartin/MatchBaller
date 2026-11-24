// Diagnostics for the photographic prop models: per-part bounding boxes / triangles (used to tune MODEL_FIT in props.js).
import { bootWith } from '../../src/debug/boot.js';
const game = await bootWith({}, { camera: { position: [0, 3, 8], lookAt: [0, 1, 0] } });
await game.assets.ready;
const info = {};
for (const id of game.assets.modelIds) {
  const parts = await game.assets.modelParts(id);
  info[id] = parts ? parts.map((p) => {
    p.geometry.computeBoundingBox(); const b = p.geometry.boundingBox, f = (v) => +v.toFixed(2);
    return `${(p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3}t ${p.material.transparent ? 'T ' : ''}[${f(b.min.x)},${f(b.min.y)},${f(b.min.z)}]..[${f(b.max.x)},${f(b.max.y)},${f(b.max.z)}] ${p.material.name}`;
  }) : null;
}
window.__harnessResult = info; window.__harnessDone = true;
