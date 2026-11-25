// Building variety pass (wave 3): street + aerial views of 6 districts by day, per-chunk triangle stats.
//   node tools/harness.mjs tests/harness/building_var.js --name building_var_before|building_var_after --seconds 1500
import { run } from './building_ist.js';
const SIX = ['kadikoy', 'fatih', 'beyoglu', 'atasehir', 'uskudar', 'besiktas'];
await run({ views: SIX.map((k) => [k, { turn: 0.3 }]), aerials: SIX, noNight: true });
