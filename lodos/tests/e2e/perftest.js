// e2e: dev-menu performance test runs to the end and restores the settings.
await sleep(1200);
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(5000);
const before = { view: game.settings.viewDistance, pr: game.renderer.getPixelRatio() };
game.devmenu && game.devmenu.open && game.devmenu.open(); await sleep(500);
const b = document.querySelector('[data-a="perftest"]'); assert(!!b, 'perf test button exists');
b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); b.click();
for (let i = 0; i < 80 && !(game.perfTestResult && game.perfTestResult.verdict); i++) await sleep(1000);
const res = game.perfTestResult;
await shot('result');
assert(res && res.verdict, 'verdict produced');
assert(game.settings.viewDistance === before.view && Math.abs(game.renderer.getPixelRatio() - before.pr) < 0.01, 'settings restored');
const errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
assert(errors.length === 0, 'no game errors');
return { res, errors };
