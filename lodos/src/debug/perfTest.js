// On-device performance test (dev menu → Performans → "Performans testi"). Measures the real frame rate of this phone
// in several configurations (current, view distance 30 / 700 m, low resolution, rendering off) and prints a verdict:
// which part limits the frame rate (CPU logic, pixels, draw calls / compositing). The result panel is plain text so
// the player can screenshot it.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function measure(ms) {
  return new Promise((resolve) => {
    let n = 0, t0 = 0, worst = 0, last = 0;
    const step = (t) => {
      if (!t0) { t0 = t; last = t; } else { n++; if (t - last > worst) worst = t - last; last = t; }
      if (t - t0 >= ms) resolve({ fps: n / ((t - t0) / 1000), worst });
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

let running = false;
export async function runPerfTest(game) {
  if (running) return null;
  running = true;
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(8,12,18,.86);color:#e8edf2;font:13px/1.45 monospace;padding:14px 18px;overflow:auto;white-space:pre-wrap;-webkit-user-select:text;user-select:text';
  document.body.appendChild(el);
  const lines = [];
  const print = (s) => { lines.push(s); el.textContent = lines.join('\n'); };
  const S = game.settings, r = game.renderer;
  const keep = { view: S.viewDistance, prof: game.profiler.enabled, render: game.render, pr: r.getPixelRatio() };
  const res = {};
  game.perfLock = true;   // freeze the resolution / preset governor (fx/postfxGovernor.js) while measuring
  try {
    const c = r.domElement;
    print('LODOS performans testi  v' + (game.version || ''));
    print('GPU: ' + (game.gpuInfo || '?'));
    print('Otomatik çözünürlük ölçeği: ' + (game.renderScale || 1).toFixed(2) + ' (test sırasında sabit)');
    print('Kalite: ' + game.quality.name + (game.autoQuality ? ' (otomatik)' : '') + '   Tuval: ' + c.width + 'x' + c.height + '   dpr ' + (window.devicePixelRatio || 1).toFixed(2));
    print('Tarayıcı: ' + ((navigator.userAgent.match(/Chrome\/[\d.]+/) || [''])[0]) + '   çekirdek ' + (navigator.hardwareConcurrency || '?') + '   bellek ' + (navigator.deviceMemory || '?') + ' GB');
    print('');
    print('Ölçülüyor, yaklaşık 30 sn dokunma...');
    const phase = async (key, label, setup) => {
      if (setup) await setup();
      await wait(1500);
      game.profiler.reset();
      const m = await measure(3500);
      const cpu = game.profiler.frames ? game.profiler.frameMs / game.profiler.frames : 0;
      res[key] = { fps: m.fps, cpu, calls: game.stats.drawCalls, tris: game.stats.triangles, top: game.profiler.top ? game.profiler.top(4) : '' };
      print(label.padEnd(24) + m.fps.toFixed(1).padStart(6) + ' fps   JS ' + cpu.toFixed(1).padStart(5) + ' ms   çizim ' + String(res[key].calls).padStart(3) + '   üçgen ' + Math.round(res[key].tris / 1000) + 'b   en uzun kare ' + Math.round(m.worst) + ' ms');
    };
    game.profiler.enabled = true;
    await phase('now', 'Şu anki ayar');
    await phase('v30', 'Görüş 30 m', () => game.setSetting('viewDistance', '30'));
    await phase('v700', 'Görüş 700 m', () => game.setSetting('viewDistance', '700'));
    game.setSetting('viewDistance', keep.view);
    await phase('lowres', 'Çözünürlük %40', () => { r.setPixelRatio(keep.pr * 0.4); });
    r.setPixelRatio(keep.pr); game.resize();
    await phase('norender', 'Çizim kapalı (yalnız JS)', () => { game.render = () => {}; });
    game.render = keep.render;
    await phase('again', 'Şu anki ayar (tekrar)');
    print('');
    print('JS dağılımı: ' + res.now.top);
    const base = (res.now.fps + res.again.fps) / 2, up = (k) => res[k].fps / Math.max(1, base);
    let verdict;
    if (base >= 55) verdict = 'Kare hızı zaten ekran sınırında (' + base.toFixed(0) + ' fps).';
    else if (up('norender') < 1.25) verdict = 'DARBOĞAZ: İŞLEMCİ (oyun mantığı / JS). Çizimi kapatmak bile hızlandırmıyor.';
    else if (up('lowres') > 1.25) verdict = 'DARBOĞAZ: EKRAN KARTI PİKSEL YÜKÜ. Çözünürlük düşünce hızlanıyor.';
    else if (up('v30') > 1.2) verdict = 'DARBOĞAZ: SAHNE (çizim çağrısı / üçgen). Görüş mesafesi kısalınca hızlanıyor.';
    else verdict = 'DARBOĞAZ: ÇİZİMİN SABİT MALİYETİ (WebView / tuval birleştirme / sürücü). Çözünürlük ve mesafe etkilemiyor, çizim kapanınca hızlanıyor.';
    print(verdict);
    print('');
    print('Bu ekranın görüntüsünü al ve gönder. Kapatmak için dokun.');
    res.verdict = verdict;
    try { localStorage.setItem('lodos.perftest', JSON.stringify(res)); } catch (e) { /* optional */ }
  } catch (err) {
    print('Hata: ' + (err && err.message));
  } finally {
    game.render = keep.render; r.setPixelRatio(keep.pr); game.resize();
    if (S.viewDistance !== keep.view) game.setSetting('viewDistance', keep.view);
    game.profiler.enabled = keep.prof;
    game.perfLock = false;
    running = false;
  }
  await wait(600);
  el.addEventListener('pointerup', () => el.remove());
  game.perfTestResult = res;
  return res;
}
