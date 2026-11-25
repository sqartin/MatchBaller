// Skyline colour check: from the Üsküdar ferry pier across the strait at noon, screenshots with LOD/HLOD on and off
// (and the far building material's glass tint toggled) to compare the far silhouettes with the fog / horizon colour.
//   node tools/harness.mjs tests/harness/stream_skyline.js --mobile --quality potato --seconds 300
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game } = Q;
const cam = game.camera;
const pier = game.world.poi('ferry_pier');
const px = pier.x + 25, pz = pier.z - 120;
let look = [-1, -0.15];
function applyCam() {
  const y = (game.world.surfaceY ? game.world.surfaceY(px, pz) : 0) + 3;
  cam.position.set(px + 6, y, pz + 1); cam.lookAt(px - 30, y + 0.6, pz + look[1] * 30); cam.updateMatrixWorld(true);
}
if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
game.addSystem('skyCam', { lateUpdate: applyCam });
game.sky.setTime(13);
Q.putFoot(pier.x, pier.z, 0);
await Q.run(3);
const settle = async () => { for (let i = 0; i < 4; i++) { game.advance(1 / 60); applyCam(); game.render(1 / 60); } await Q.yieldNow(); };
const pix = (label) => {
  // average colour of a band just above the horizon line (centre of the screen) — far silhouettes / sky
  const c = game.renderer.domElement, g = game.renderer.getContext(), w = c.width, h = c.height, out = new Uint8Array(4);
  const rows = [];
  for (const fy of [0.45, 0.5, 0.55]) { let r = 0, gg = 0, b = 0, n = 0; for (let fx = 0.1; fx < 0.9; fx += 0.05) { g.readPixels(Math.floor(w * fx), Math.floor(h * (1 - fy)), 1, 1, g.RGBA, g.UNSIGNED_BYTE, out); r += out[0]; gg += out[1]; b += out[2]; n++; } rows.push([Math.round(r / n), Math.round(gg / n), Math.round(b / n)]); }
  return rows;
};
const R = Q.R;
await settle(); R.on = pix(); await window.__shot(game.quality.name + '_lod_on');
game.lod.setEnabled(false); await settle(); R.off = pix(); await window.__shot(game.quality.name + '_lod_off');
game.lod.setEnabled(true); await settle();
R.fog = game.scene.fog ? game.scene.fog.color.getHexString() : null;
Q.finish();
