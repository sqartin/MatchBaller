# LODOS Körfezi

Özgün, açık dünya bir aksiyon oyunu: kurgusal bir Ege liman şehri, 10 görevlik hikâye modu, araç fiziği,
trafik, yayalar, polis takibi, silahlar, gece/gündüz döngüsü ve hava durumu. Telefon (dokunmatik), klavye/fare ve
oyun kumandası ile oynanır. Tarayıcıda (WebGL2) ve Android uygulaması (WebView) olarak çalışır.

## Derleme
```
npm install
node build.mjs                 # dist/ : index.html + game.js + assets/
node tools/serve.mjs 8080      # http://localhost:8080 (dosya:// ile değil, sunucu üzerinden açın)
node android/build-apk.mjs     # release/LodosKorfezi-<sürüm>.apk (Android SDK gerekmez)
```

## Varlıklar
Fotoğrafik dokular, HDR gökyüzleri ve sokak eşyası modelleri Poly Haven'dan (CC0) alınmıştır; liste için
`assets/CREDITS.md`. Yeniden indirmek: `python3 -I tools/fetch-assets.py && node tools/pack-models.mjs`.
Diğer her şey (araçlar, karakterler, binalar, ses, müzik) kodla üretilir.

Mimari ve modül sözleşmesi: `ARCHITECTURE.md`.
