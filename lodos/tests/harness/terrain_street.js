// Street-level shots: signalled junction, old-town alley, quay walls on both shores, the Moda beach, the Üsküdar
// promenade, Galata Köprüsü, the Kız Kulesi causeway, the port, a tunnel, the Boğaz Köprüsü ramp / deck / the fenced
// space under the viaduct, the hills, the marina, night + rain on the bridge.
import { bootTerrain } from './terrain_common.js';
const { game, terrain, layout, shot } = await bootTerrain();
const rows = [], br = layout.bridges[0];
const sig = layout.nodes.find((n) => n.signal && n.edges.length === 4 && layout.districtAt(n.x, n.z).id === 'merkez' && n.x > -60);
rows.push(await shot('junction', [sig.x - 22, 6, sig.z + 26], [sig.x, 0, sig.z]));
const old = layout.edges.find((e) => e.district === 'eski_carsi' && e.kind === 'alley');
rows.push(await shot('oldtown', [old.ax - old.dirX * 4 + 0.6, 1.7, old.az - old.dirZ * 4], [old.bx, 0.6, old.bz]));
rows.push(await shot('quay_eu', [-240, 3, -60], [-200, -1, -140]));
rows.push(await shot('quay_an', [262, 2.5, -20], [236, -1, -110]));
rows.push(await shot('moda_beach', [420, 2, 650], [340, 0, 630]));
rows.push(await shot('promenade_uskudar', [258, 1.9, -60], [250, 0.5, -150]));
rows.push(await shot('galata_bridge', [-262, 2.4, 110], [-262, 0.5, 260]));
rows.push(await shot('causeway', [250, 4, 52], [120, 1, 40]));
rows.push(await shot('port', [380, 14, 160], [330, 0, 300]));
rows.push(await shot('tunnel', [1020, 3, -436], [1100, 2.5, -436]));
rows.push(await shot('ramp_street', [-560, 1.8, -400], [-680, 5, -440]));
rows.push(await shot('under_viaduct', [-420, 2, -410], [-330, 12, -440]));
rows.push(await shot('deck_drive', [br.towers[0].x - 120, br.profile ? layout.heightAt(br.towers[0].x - 120, br.z + 7) + 1.6 : 26, br.z + 7], [br.towers[0].x + 60, 26, br.z + 7]));
rows.push(await shot('hills', [600, 12, 600], [1100, 40, 700]));
rows.push(await shot('marina', [470, 10, 700], [390, 0, 760]));
game.sky.setWeather('rain', 0); game.sky.setTime(21.5); game.advance(90);
rows.push(await shot('night_rain_bridge', [br.xm + 40, 30, br.z + 120], [br.xm, 24, br.z]));
game.sky.setTime(17.8); game.advance(1);
rows.push(await shot('dusk_rain', [sig.x - 30, 1.7, sig.z + 2.2], [sig.x + 40, 0.5, sig.z + 1]));
window.__harnessResult = { stats: terrain.stats, wet: game.sky.wetness, rows, errors: game.errors.length };
window.__harnessDone = true;
