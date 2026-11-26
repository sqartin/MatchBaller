// Minimap badges for the property / tuning features (ui/minimapIcons.js PLACE + GLYPH_EXTRA extension point).
//   registerPlaceIcons()  idempotent: adds PLACE kinds 'forsale' (Satılık: house + price tag), 'home' (owned home: green
//                         house with a key), 'business' (owned business: ₺ coin), 'tuning' (Kaporta Ustası: wrench + spoiler).
//   Blips use them through blips.add({ …, badge: kind }).
import { PLACE, GLYPH_EXTRA } from '../ui/minimapIcons.js';

let done = false;
function house(c) {
  c.moveTo(0, -0.62); c.lineTo(0.64, -0.04); c.lineTo(0.46, -0.04); c.lineTo(0.46, 0.56); c.lineTo(-0.46, 0.56);
  c.lineTo(-0.46, -0.04); c.lineTo(-0.64, -0.04); c.closePath(); c.fill();
}
export function registerPlaceIcons() {
  if (done) return;
  done = true;
  if (!PLACE || !GLYPH_EXTRA) return;
  PLACE.forsale = { color: '#c0392b', label: 'Satılık mülk', prio: 58 };
  PLACE.home = { color: '#2f9e58', label: 'Evin', prio: 88 };
  PLACE.business = { color: '#1f6f8b', label: 'İşletmen', prio: 57 };
  PLACE.tuning = { color: '#b8801c', label: 'Kaporta Ustası', prio: 66 };
  GLYPH_EXTRA.forsale = (c, bg) => {
    house(c);
    c.fillStyle = bg; c.font = "800 0.62px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('₺', 0, 0.22);
  };
  GLYPH_EXTRA.home = (c, bg) => {
    house(c);
    c.fillStyle = bg; c.beginPath(); c.arc(-0.08, 0.16, 0.11, 0, Math.PI * 2); c.fill(); c.fillRect(-0.04, 0.16, 0.3, 0.07); c.fillRect(0.16, 0.2, 0.06, 0.12);
  };
  GLYPH_EXTRA.business = (c, bg) => {
    c.beginPath(); c.arc(0, 0, 0.6, 0, Math.PI * 2); c.fill();
    c.fillStyle = bg; c.font = "800 0.86px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('₺', 0, 0.06);
  };
  GLYPH_EXTRA.tuning = (c) => {
    // car silhouette with a rear wing
    c.beginPath();
    c.moveTo(-0.68, 0.24); c.lineTo(-0.68, 0.02); c.lineTo(-0.3, -0.06); c.lineTo(-0.12, -0.3); c.lineTo(0.3, -0.3); c.lineTo(0.5, -0.06);
    c.lineTo(0.68, 0.0); c.lineTo(0.68, 0.24); c.closePath(); c.fill();
    c.fillRect(0.4, -0.52, 0.32, 0.08); c.fillRect(0.52, -0.46, 0.06, 0.4);
    c.beginPath(); c.arc(-0.36, 0.3, 0.17, 0, Math.PI * 2); c.moveTo(0.55, 0.3); c.arc(0.38, 0.3, 0.17, 0, Math.PI * 2); c.fill();
  };
}
/** blips.add() that keeps the badge (ui.blips.add copies only the contract fields; the minimap reads blip.badge). */
export function addBadgeBlip(blips, opts) {
  const b = blips && typeof blips.add === 'function' ? blips.add(opts) : null;
  if (b && opts && opts.badge) b.badge = opts.badge;
  return b;
}
