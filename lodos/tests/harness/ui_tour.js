// Visual tour of every UI surface at the current viewport + layout audits (no overflow, no clipped text, no overlaps).
import * as THREE from 'three';
import { bootUI, fakeState, shot, audit, overlaps, sleep } from './ui_common.js';

const game = await bootUI();
const ui = game.ui;
const { player, vehicle } = fakeState(game);
const issues = [];
const check = (label, hudToo) => { issues.push(...audit(label)); if (hudToo) issues.push(...overlaps(label)); };
const touch = game.isTouch;
if (touch) game.events.emit('input:scheme', { scheme: 'touch' });

// ---- HUD on foot
ui.hud.setObjective('Rıza Usta\'nın garajına git');
ui.hud.showArea('Eski Çarşı', 'Saat Kulesi Caddesi');
ui.notify('Selin: "Atölyeye uğra, konuşmamız gerek."', { icon: 'phone' });
ui.notify('Oyun kaydedildi', { icon: 'save' });
ui.notify('Yeni görev açıldı: Limanda Kayıp Konteyner', { icon: 'mission' });
ui.prompt('interact', 'Araca bin');
await shot(game, 'hud_foot'); check('hud_foot', true);

// ---- HUD in vehicle, wanted 3
player.inVehicle = true; player.vehicle = vehicle; vehicle.speed = 38.6; vehicle.gear = 4; vehicle.rpm = 0.72; vehicle.health = 640;
game.wanted.level = 3; game.wanted.state = 'pursuit'; player.money = 14250; player.inventory.current = 'smg';
game.events.emit('player:enterVehicle', { vehicle });
ui.prompt(null);
game.advance(4.5); await sleep(350); game.advance(0.4); // area flash and the oldest notes expire
ui.notify('Oyun kaydedildi', { icon: 'save' });
ui.notify('Yeni görev açıldı: Limanda Kayıp Konteyner', { icon: 'mission' });
ui.hud.setObjective('Polisten kurtul');
ui.hud.setTimer('Kalan süre', 8.4);
ui.hud.setCounter('Paket', '3 / 5');
ui.subtitle('Rıza Usta', 'Beş yıl oldu be evlat. Garaj hâlâ aynı, borçlar da öyle.');
await shot(game, 'hud_vehicle'); check('hud_vehicle', true);

// ---- wanted 5, night backdrop, low health, long strings, radio flash
game.scene.background = new THREE.Color(0x05080f); if (game.scene.fog) game.scene.fog.color.set(0x05080f);
game.scene.traverse((o) => { if (o.isLight) o.intensity *= 0.12; });
game.wanted.level = 5; player.health = 18; player.armor = 0; player.money = 1250000; player.inventory.current = 'shotgun';
vehicle.speed = 61; vehicle.gear = 6; vehicle.rpm = 0.95; vehicle.health = 110; vehicle.onFire = true; game.sky.timeOfDay = 23.25;
ui.dialogue.clear();
ui.hud.setObjective('Liman\'daki üç numaralı antrepoya kimseye görünmeden gir ve Baron\'un sevkiyat belgelerinin fotoğrafını çek');
ui.hud.setTimer('Kalan süre', 125); ui.hud.setCounter(null, null);
game.events.emit('radio:changed', { id: 'r1', name: 'Radyo Körfez 98.4' });
ui.notify('Aranma seviyen yükseldi: bütün devriyeler seni arıyor, köprüler tutuldu', { icon: 'wanted' });
await shot(game, 'hud_night_wanted5'); check('hud_night_wanted5', true);
game.wanted.state = 'search';
game.advance(0.5); await sleep(350); game.advance(0.4);
vehicle.speed = -4; vehicle.gear = -1; player.inventory.current = 'fist';
ui.subtitle('Komiser Aydan Tekin', 'Bu şehirde herkes bir şey saklar, Karaca. Ben sadece kimin neyi sakladığını bilmek isterim; gerisi lodosun işi, o hepsinin maskesini düşürür.');
await shot(game, 'hud_search_longsub'); check('hud_search_longsub', true);

// ---- cutscene dressing: letterbox + hidden HUD + subtitle, fade midway
ui.hud.setVisible(false); ui.letterbox(true);
await shot(game, 'letterbox_sub', 900); check('letterbox_sub');
const hudOff = getComputedStyle(document.querySelector('.lh-tr')).visibility === 'hidden';
ui.fade(1, 1); game.advance(0.5);
const fadeMid = ui.overlays.fadeAlpha;
await shot(game, 'fade_mid', 120);
let fadeDone = false; ui.fade(0, 0.2).then(() => { fadeDone = true; }); game.advance(0.4); await sleep(10);
ui.letterbox(false); ui.dialogue.clear(); ui.hud.setVisible(true);
ui.hud.setObjective(null); ui.hud.setTimer(null, null);
player.inVehicle = false; game.wanted.level = 0; player.health = 90;

// ---- banners
const banners = [
  ['title', { kind: 'title', title: 'Limanda Kayıp Konteyner', subtitle: 'Selin Aksoy · Liman' }],
  ['passed', { kind: 'passed', title: 'Limanda Kayıp Konteyner', reward: 2500 }],
  ['failed', { kind: 'failed', title: 'Limanda Kayıp Konteyner', subtitle: 'Selin\'in teknesi battı.' }],
  ['wasted', { kind: 'wasted', subtitle: 'Hastane masrafı: 250 ₺' }],
  ['busted', { kind: 'busted', subtitle: 'Kefalet ve rüşvet: 400 ₺' }],
  ['info', { kind: 'info', title: 'Boyahane açıldı', subtitle: 'Aracını boyat, fenerleri söndür.' }],
];
let bannerResolved = 0;
for (const [name, opts] of banners) {
  ui.banner(opts).then(() => { bannerResolved++; });
  game.advance(2.2);
  await shot(game, 'banner_' + name, 700); check('banner_' + name);
}
game.advance(6); await sleep(20);

// ---- menus
game.setMode('menu');
ui.menus.showMain();
await shot(game, 'menu_main'); check('menu_main');
const mainItems = [...document.querySelectorAll('.lm-item')].map((e) => e.lastChild.textContent);
document.querySelectorAll('.lm-item')[1].click();
await shot(game, 'menu_confirm'); check('menu_confirm');
ui.menus.back();
ui.menus.showHowTo();
await shot(game, 'menu_howto'); check('menu_howto');
ui.menus.back();
ui.menus.showAbout();
await shot(game, 'menu_about'); check('menu_about');
ui.menus.back();
ui.menus.showSettings();
for (let i = 0; i < 4; i++) {
  const tab = document.querySelector('.lm-tabs [aria-selected="true"]').textContent;
  await shot(game, 'menu_settings_' + i, 300); check('menu_settings_' + tab);
  document.querySelector('.lm-tabs').focus(); document.querySelector('.lm-tabs')._adjust(1);
}
ui.menus.hide();
game.setMode('play');
ui.menus.showPause();
const pausedOnOpen = game.paused;
await shot(game, 'menu_pause'); check('menu_pause');
ui.menus.showMissions();
await shot(game, 'menu_missions'); check('menu_missions');
ui.menus.back();
ui.menus.showMap();
await shot(game, 'menu_map'); check('menu_map');
ui.menus.hide();
const resumed = !game.paused;
ui.menus.showFailed({ reason: 'Selin\'in teknesi battı. Bir dahaki sefere limandan uzaklaşmadan önce etrafı kolaçan et.' });
await shot(game, 'menu_failed'); check('menu_failed');
ui.menus.hide();

window.__harnessResult = {
  viewport: `${innerWidth}x${innerHeight}`, touch, hudOff, fadeMid: +fadeMid.toFixed(2), fadeDone, bannerResolved, mainItems, pausedOnOpen, resumed,
  issues, errors: game.errors.length,
};
window.__harnessDone = true;
