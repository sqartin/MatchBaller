// Interaction test: keyboard navigation (__key), taps (__touch), prompts with the real input module, 'app:back' and
// 'app:visibility'. Run on desktop and with --mobile.
import { bootUI, fakeState, sleep } from './ui_common.js';

const game = await bootUI();
const ui = game.ui, menus = ui.menus;
fakeState(game);
const r = { viewport: `${innerWidth}x${innerHeight}`, touch: game.isTouch, scheme: game.input.scheme };
const fail = [];
const ok = (name, cond) => { r[name] = !!cond; if (!cond) fail.push(name); };
const tick = async (s = 0.05) => { game.advance(s); await sleep(30); game.advance(0.02); };
const key = async (code) => { await window.__key(code, 'down'); await sleep(20); await window.__key(code, 'up'); await tick(); };
const focusText = () => (document.activeElement && document.activeElement.closest('#menu-layer') ? document.activeElement.textContent.trim() : '');
const tap = async (el) => {
  const b = el.getBoundingClientRect(), p = [{ id: 1, x: b.left + b.width / 2, y: b.top + b.height / 2 }];
  await window.__touch(p, 'start'); await sleep(30); await window.__touch(p, 'end'); await sleep(60); await tick();
};
await tick();

// ---- prompt: key cap from input.keyLabel on keyboard, hidden on touch (the touch button carries the caption)
const prompts = [];
game.events.on('input:prompt', (e) => prompts.push(`${e.action}:${e.text}`));
ui.prompt('interact', 'Araca bin'); await tick();
const pEl = document.querySelector('.lh-prompt');
r.promptKey = pEl.querySelector('.lh-key').textContent;
if (game.isTouch) ok('promptHiddenOnTouch', getComputedStyle(pEl).display === 'none' && game.input.getPrompt('interact') === 'Araca bin');
else ok('promptKeyCap', pEl.classList.contains('on') && r.promptKey === game.input.keyLabel('interact') && r.promptKey === 'F');
ui.prompt(null); await tick();
ok('promptForwarded', prompts.join() === 'interact:Araca bin,interact:null');

// ---- app:back / app:visibility
game.events.emit('app:back'); await tick();
ok('backOpensPause', menus.isOpen && menus.current === 'pause' && game.paused && game.input.context === 'menu');
menus.showSettings(); await tick();
game.events.emit('app:back'); await tick();
ok('backPopsScreen', menus.isOpen && menus.current === 'pause');
game.events.emit('app:back'); await tick();
ok('backClosesMenu', !menus.isOpen && !game.paused && game.input.context !== 'menu');
game.events.emit('app:visibility', { hidden: false }); await tick();
ok('visibleDoesNothing', !menus.isOpen);
game.events.emit('app:visibility', { hidden: true }); await tick();
ok('hiddenPauses', menus.isOpen && menus.current === 'pause' && game.paused);
menus.hide(); await tick();
game.setMode('menu'); menus.showMain(); await tick();
game.events.emit('app:back'); await tick();
ok('backKeepsMainMenu', menus.isOpen && menus.current === 'main');
game.events.emit('app:visibility', { hidden: true }); await tick();
ok('hiddenInMenuNoPause', menus.current === 'main' && !game.paused);

// ---- keyboard navigation on the main menu
if (!game.isTouch) {
  const first = focusText();
  await key('ArrowDown'); const second = focusText();
  await key('ArrowUp');
  ok('kbArrows', first.includes('Devam Et') && second.includes('Yeni Oyun') && focusText() === first);
  await key('ArrowDown'); await key('Enter');
  ok('kbEnterOpensConfirm', !!document.querySelector('.lm-modal'));
  await key('Escape');
  ok('kbEscClosesConfirm', !document.querySelector('.lm-modal') && menus.current === 'main');
  await key('ArrowDown'); await key('Enter');
  ok('kbOpensSettings', menus.current === 'settings');
  r.settingsFocus = focusText().slice(0, 30);
  await key('KeyE'); const tab1 = document.querySelector('.lm-tabs [aria-selected="true"]').textContent;
  await key('KeyQ'); const tab0 = document.querySelector('.lm-tabs [aria-selected="true"]').textContent;
  ok('kbTabs', tab1 === 'Ses' && tab0 === 'Grafik');
  await key('ArrowDown');
  const q0 = game.settings.quality;
  await key('ArrowRight'); const q1 = game.settings.quality; await key('ArrowLeft');
  ok('kbAdjustsSetting', q1 !== q0 && game.settings.quality === q0);
  await key('Escape');
  ok('kbEscBack', menus.current === 'main');
  await key('ArrowUp'); await key('ArrowUp'); await key('Enter');
  ok('kbContinue', !menus.isOpen && game.flow.calls.includes('continue'));
  game.setMode('play'); await tick();
  await key('Escape'); await tick(0.3);
  ok('kbEscPauses', menus.current === 'pause' && game.paused);
  await key('Escape'); await tick(0.3);
  ok('kbEscResumes', !menus.isOpen && !game.paused);
} else {
  // ---- taps
  const items = [...document.querySelectorAll('.lm-item')];
  await tap(items.find((e) => e.textContent.includes('Ayarlar')));
  ok('tapOpensSettings', menus.current === 'settings');
  const sub0 = game.settings.subtitles;
  await tap([...document.querySelectorAll('.lm-tabs button')].find((e) => e.textContent.includes('Oynanış')));
  ok('tapTab', document.querySelector('.lm-tabs [aria-selected="true"]').textContent === 'Oynanış');
  const row = [...document.querySelectorAll('.lm-row')].find((e) => e.textContent.includes('Altyazılar'));
  row.scrollIntoView({ block: 'center' }); await tap(row);
  ok('tapTogglesSetting', game.settings.subtitles !== sub0);
  game.setSetting('subtitles', sub0);
  await tap(document.querySelector('.lm-back'));
  ok('tapBack', menus.current === 'main');
  await tap([...document.querySelectorAll('.lm-item')].find((e) => e.textContent.includes('Devam Et')));
  ok('tapContinue', !menus.isOpen && game.flow.calls.includes('continue'));
  game.setMode('play'); await tick(0.3);
  const pr = game.input.touch.rect('pause');
  const p = [{ id: 1, x: pr.cx, y: pr.cy }];
  await window.__touch(p, 'start'); await sleep(30); await tick(); await window.__touch(p, 'end'); await sleep(40); await tick(0.3);
  ok('tapPauseButton', menus.current === 'pause' && game.paused);
  await tap([...document.querySelectorAll('.lm-item')].find((e) => e.textContent.includes('Devam Et')));
  ok('tapResume', !menus.isOpen && !game.paused);
  // HUD keeps clear of the pause button and the bottom stack sits between stick and cluster
  const tr = document.querySelector('.lh-tr').getBoundingClientRect(), lay = game.input.touch.layout;
  ok('pauseCornerFree', tr.right <= lay.pause.x + 1 || tr.bottom <= lay.pause.y);
  ui.subtitle('Selin', 'Tekne hazır. Lodos dinmeden çıkmamız lazım, yoksa sabaha kadar buradayız.'); await tick(0.3);
  const sb = document.querySelector('.lh-sub').getBoundingClientRect();
  if (!lay.portrait) ok('subInLane', sb.left >= lay.stick.x && sb.right <= lay.cluster.x + 1);
  else ok('subAboveControls', sb.bottom <= Math.min(lay.cluster.y, lay.stick.y - lay.stick.r) + 1);
  // a tap on the line skips it
  let done = false; ui.subtitle('Selin', 'İkinci satır.').then(() => { done = true; });
  await tap(document.querySelector('.lh-sub')); await tick(0.5); await tap(document.querySelector('.lh-sub')); await tick(0.5); await sleep(20);
  ok('tapSkipsSubtitle', done);
}

r.fail = fail; r.errors = game.errors.length;
window.__harnessResult = r;
window.__harnessDone = true;
