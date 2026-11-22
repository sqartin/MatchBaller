// STUB — replaced by the real minimap (radar + full map + GPS route). See ARCHITECTURE.md ("ui").
// INTERFACE: createMinimap(game, container: HTMLElement) → { update(dt), setVisible(bool), resize(), openFullMap(el), dispose() }
// It reads game.ui.blips.list ([{ target, type, color, label, route, tag }]) every frame.
export function createMinimap(game, container) {
  return { update() {}, setVisible() {}, resize() {}, openFullMap() {}, dispose() {} };
}
