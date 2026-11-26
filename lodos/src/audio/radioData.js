// Radio programme data (src/audio/radio.js): fictional Istanbul stations, their DJs, music, jingles, adverts, news,
// talk segments and the police scanner. Text only (no voice-over): DJ talk / ads / news are shown as radio captions.
// All brands, products, people and stations here are invented. Music: procedural styles from music.js ('gen') and
// recorded tracks by Kevin MacLeod (incompetech.com, CC BY 4.0 — assets/radio, tools/radio-gen.mjs) ('rec').
//
// Tokens filled in at display time from the game state (radio.js fill()):
//   {saat} 21.40  {hava} hava durumu cümlesi  {semt} oyuncunun bulunduğu semt  {aranan} aranma seviyesine göre cümle
//   {yildiz} aranma yıldızı sayısı  {istasyon} istasyon adı  {frekans} frekans  {dj} sunucu
//
// STATION fields
//   id, name, freq, genre, dj, color (HUD accent), jingle { root (midi), notes [semitones], wave, tempo (s / note) }
//   music [{ gen: styleId, n }|{ rec: trackId }]   the playlist (gen slots last 150–210 s)
//   fallback styleId                               plays a missing recorded track (single-file build / no assets)
//   bed styleId                                    music bed under adverts / news / talk (quiet)
//   intros / outros [text]                         DJ lines over the start / end of a song
//   idents [text]                                  station ident captions read with the jingle
//   ads (per break 0–2), news (bool | chance), talk [segment] (talk station)
//   police: true → only offered in police vehicles (scanner, no music)

export const RADIO_STATIONS = [
  {
    id: 'lodos', name: 'Lodos FM', freq: '98.4', genre: 'Synthwave · pop', dj: 'DJ Poyraz', color: '#ff8a4c',
    jingle: { root: 57, notes: [0, 7, 12, 16, 19], wave: 'sawtooth', tempo: 0.11 },
    music: [{ gen: 'lodos' }, { gen: 'lodos' }, { gen: 'lodos' }, { gen: 'lodos' }],
    fallback: 'lodos', bed: 'lodos', ads: 2, news: 0.35,
    idents: ['Lodos FM, 98.4! Rüzgâr hep güneyden eser.', 'Burası Lodos FM. Şehrin en sıcak rüzgârı.', 'Lodos FM 98.4 — gece gündüz, sahil yolunda.'],
    intros: [
      'Akşamüstü trafiğinde camları açın, sesi sonuna kadar verin. İşte geliyor!',
      'Boğaz köprüsünde sıkışanlar, bu parça sizin için. Kornaya değil ritme basın!',
      'Stüdyoda {saat}. Dışarıda {hava} Biz yine de neon ışıklarındayız.',
      'Dinleyicimiz Ayşe Kadıköy\'den yazmış: "Poyraz, bunu çal yoksa vapuru kaçıracağım." Yetiş Ayşe!',
      'Synthesizer\'ları ısıttık, kahvemizi tazeledik. Sırada seksenlerden kalma bir his var.',
      'Bu parçayı yazan grup, şarkıyı Galata\'da bir çatı katında kaydetmiş. Komşular hâlâ şikâyetçi.',
    ],
    outros: [
      'Bu parça kulağımızda, rüzgâr arkamızda. Lodos FM\'desiniz.',
      'İşte buydu! Telefonlar kilitlendi, mesajlar yağıyor. Sakin olun, devam ediyoruz.',
      'Güzeldi değil mi? Şimdi kısa bir ara, sakın frekansı değiştirmeyin.',
    ],
  },
  {
    id: 'kordon', name: 'Moda FM', freq: '91.2', genre: 'Lo-fi · chill', dj: 'Melis', color: '#9fc9ff',
    jingle: { root: 60, notes: [0, 4, 7, 11, 14], wave: 'triangle', tempo: 0.16 },
    music: [{ gen: 'kordon' }, { rec: 'cloud_dancer' }, { gen: 'kordon' }, { gen: 'kordon' }],
    fallback: 'kordon', bed: 'kordon', ads: 1, news: 0.2,
    idents: ['Moda FM 91.2. Yavaşla biraz.', 'Moda FM — çay demli, ritim yumuşak.', 'Moda FM. Martılar ve biz.'],
    intros: [
      'Moda sahilinde güneş batıyor. Telefonu bırakın, şu ritme kulak verin.',
      'Ders çalışanlara, gece vardiyasındakilere, trafikte bekleyenlere selam olsun.',
      'Saat {saat}. {hava} Böyle havada en iyisi bir bardak çay ve bu parça.',
      'Bugün dinleyicilerimiz en çok neyi sordu biliyor musunuz? "Bu şarkının adı ne?" Bilmiyoruz. Ama güzel.',
      'Şimdi bir süre konuşmuyorum. Sadece müzik.',
    ],
    outros: [
      'Ne güzel aktı gitti. Moda FM\'desiniz.',
      'Bir nefes alın. Evet, şimdi bir tane daha.',
    ],
  },
  {
    id: 'anadolu', name: 'Anadolu Ekspres', freq: '94.6', genre: 'Hicaz groove · dünya', dj: 'Kemal Abi', color: '#ffcf5a',
    jingle: { root: 50, notes: [0, 1, 4, 5, 7, 12], wave: 'sawtooth', tempo: 0.1, scale: 'hicaz' },
    music: [{ gen: 'anadolu' }, { rec: 'tabuk' }, { gen: 'anadolu' }, { rec: 'digya' }, { gen: 'anadolu' }],
    fallback: 'anadolu', bed: 'anadolu', ads: 1, news: 0.3,
    idents: ['Anadolu Ekspres! Kalkış Haydarpaşa, varış gönlünüz.', 'Anadolu Ekspres 94.6 — bağlama değil ama ona yakın.', 'Ekspres yine raylarda!'],
    intros: [
      'Hey gidi günler hey! Kemal Abi burada, darbukalar hazır, hicaz makamında bir yolculuk başlıyor.',
      'Bu parçayı Sivas\'tan Silivri\'ye kadar dinleyen bütün kamyoncu kardeşlerime gönderiyorum.',
      'Yeğenim aradı, "Abi bu ne biçim ritim" dedi. Dedim ki oğlum bu ritim değil, bu yol!',
      'Saat {saat}, yollar uzun, mola yerinde çay taze. Devam ediyoruz.',
      '{semt} civarında dinleyenler, el sallayın. Ben görmüyorum ama olsun.',
    ],
    outros: [
      'Ooof ooof! Bu ne güzel bir parçaydı yahu.',
      'Ekspres bir sonraki istasyona yaklaşıyor. Kemerlerinizi bağlamayın, bu tren o tren değil.',
    ],
  },
  {
    id: 'gece', name: 'Gece Vardiyası', freq: '103.3', genre: 'Tekno · elektronik', dj: 'Nöbetçi', color: '#b48cff',
    jingle: { root: 45, notes: [0, 0, 12, 0, 10, 0], wave: 'square', tempo: 0.09 },
    music: [{ gen: 'gece' }, { rec: 'club_seamus' }, { gen: 'gece' }, { gen: 'gece' }],
    fallback: 'gece', bed: 'gece', ads: 1, news: 0.15,
    idents: ['Gece Vardiyası. Şehir uyurken biz çalışırız.', '103.3 — Gece Vardiyası. Bas, bas, bas.', 'Gece Vardiyası. Işıkları kapatın.'],
    intros: [
      'Saat {saat}. Kimi uyuyor, kimi dans ediyor, kimi direksiyonda. Hepinize: bas!',
      'Karaköy\'deki depo partisinden canlı bağlantı yok. Çünkü depo yok. Ama ritim var.',
      'Bu parçada 4 dakika boyunca tek bir nota var. Ve mükemmel.',
      '{hava} Bize fark etmez. Yer altındayız.',
    ],
    outros: [
      'Nöbetçi burada. Kimse gitmiyor.',
      'Kulakları dinlendirmek yok. Devam.',
    ],
  },
  {
    id: 'bogaz', name: 'Boğaz Rock', freq: '101.7', genre: 'Rock', dj: 'Kaan "Distorsiyon" Bey', color: '#ff5468',
    jingle: { root: 40, notes: [0, 7, 12, 10, 7], wave: 'sawtooth', tempo: 0.13, drive: true },
    music: [{ rec: 'volatile_reaction' }, { rec: 'rocket_power' }, { rec: 'killers' }, { rec: 'hard_boiled' }],
    fallback: 'chase', bed: 'chase', ads: 2, news: 0,
    idents: ['Boğaz Rock 101.7! Sesi aç, köprüyü salla!', 'Boğaz Rock. Burada kimse yavaşlamaz.', 'Rock\'n\'roll Boğaz\'da yaşıyor. 101.7!'],
    intros: [
      'Gitarları akort etmedik çünkü gerek yok! Kaan Bey burada, sesi açın!',
      'Bu parça, trafikte kendini yarış pilotu sanan herkes için. Kemerinizi takın ama!',
      '{aranan}',
      'Davulcumuzun bagetleri yine kırıldı. Yenisini aldık, bu parçada onu da kırdık.',
      'Dinleyicimiz Murat yazmış: "Abi Boğaz Rock dinlerken hız sınırını aşıyorum." Murat, yapma.',
    ],
    outros: [
      'İşte bu! Kulaklarınız çınlıyorsa doğru istasyondasınız.',
      'Amfiler hâlâ sıcak. Bir dakika soğusun, döneceğiz.',
    ],
  },
  {
    id: 'kaldirim', name: 'Kaldırım FM', freq: '88.0', genre: 'Rap · beat', dj: 'MC Martı', color: '#46e0a8',
    jingle: { root: 49, notes: [0, 1, 4, 0, 7], wave: 'square', tempo: 0.12, scale: 'hicaz' },
    music: [{ rec: 'hitman' }, { gen: 'trap' }, { rec: 'cipher' }, { gen: 'trap' }],
    fallback: 'trap', bed: 'trap', ads: 2, news: 0.25,
    idents: ['Kaldırım FM — sokaktan, sokak için.', '88.0 Kaldırım FM. Mikrofon açık.', 'Kaldırım FM! Martı uçar, beat düşer.'],
    intros: [
      'Yo yo yo, MC Martı burada! {semt} semtinin kaldırımlarından selam olsun!',
      'Bu beat o kadar ağır ki köprü onay vermedi. Yine de çalıyoruz.',
      'Mahallenin çocukları stüdyoya geldi, simit getirdiler. Saygılar!',
      '{aranan}',
      'Saat {saat}. Kafiyeler sıcak, beat soğuk. Dinle.',
    ],
    outros: [
      'Kaldırım FM. Sokak konuşur, biz dinleriz.',
      'Bu parça ağırdı kardeşim. Bir nefes, devam.',
    ],
  },
  {
    id: 'cayocagi', name: 'Çay Ocağı Radyo', freq: '96.0', genre: 'Sohbet · haber · swing', dj: 'Sabri Hoca', color: '#e8b27a',
    jingle: { root: 55, notes: [0, 4, 7, 12, 7, 4, 0], wave: 'triangle', tempo: 0.1 },
    music: [{ rec: 'le_grand_chase' }, { talk: 2 }, { rec: 'hillbilly_swing' }, { talk: 2 }, { rec: 'sergios_magic_dustbin' }, { talk: 2 }],
    fallback: 'kordon', bed: 'kordon', ads: 2, news: 1,
    idents: ['Çay Ocağı Radyo — demli sohbet, taze haber.', 'Çay Ocağı Radyo 96.0. Bir çay söyleyin, dinleyin.', 'Burası Çay Ocağı Radyo. Tavşan kanı yayın.'],
    intros: [
      'Şimdi biraz eski usul bir şarkı. Nermin Hanım ayakta, Sabri Hoca oturduğu yerden eşlik ediyor.',
      'Bu şarkıyı dedem gramofonda dinlerdi. Gramofon gitti, şarkı kaldı.',
      'Çaylar tazelendi. Müzik geliyor.',
    ],
    outros: [
      'Ah, ne güzeldi. Nerede o eski günler. Neyse, haberler geliyor!',
      'Şarkı bitti, çay soğudu. Bir tane daha söyleyelim.',
    ],
  },
  {
    id: 'telsiz', name: 'Polis Telsizi', freq: 'Kanal 4', genre: 'Emniyet frekansı', dj: 'Merkez', color: '#5aa8ff', police: true,
    jingle: null, music: [], fallback: null, bed: null, ads: 0, news: 0, idents: [], intros: [], outros: [],
  },
];

/** Hosts besides the station DJ (talk segments / news). */
export const NEWS_ANCHOR = 'Haber Masası';
export const COHOST = 'Nermin Hanım';

/** Radio adverts — invented products, read over a quiet bed. Each ad = lines [who?, text]. */
export const ADS = [
  [['Spiker', 'Saçlarınız lodosta mı uçuşuyor?'], ['Spiker', 'Yeni LODOSTOP saç spreyi! Fırtınada bile kıpırdamaz.'], ['Spiker', 'Kafanız da kıpırdamaz. Uyarı: kafa hareketlerini kısıtlayabilir.']],
  [['Spiker', 'Simitçi Yusuf Usta\'dan büyük kampanya!'], ['Spiker', 'İki simit alana üçüncüsü martılara bedava.'], ['Spiker', 'Martılar zaten alıyor, biz de resmîleştirdik.']],
  [['Spiker', 'Arabanız mı çizildi, kaportanız mı göçtü?'], ['Spiker', 'Göçük Ahmet Oto! "Nasıl olduysa" sorusunu sormayız.'], ['Spiker', 'Kurşun deliği? Dolu tanesi deriz. Göçük Ahmet — Sanayi Sitesi, 3. sokak.']],
  [['Spiker', 'Vapurda simit, martıda refleks!'], ['Spiker', 'MARTIMATİK kuş kovucu şemsiye. Açın, martı kaçsın.'], ['Spiker', 'Kapatın, martı geri gelsin. Martılar bu reklamın tarafı değildir.']],
  [['Spiker', 'Trafikte sinirleriniz mi bozuluyor?'], ['Spiker', 'Sakinlik Çayı Kornasız Harman! Her yudumda yarım şerit sabır.'], ['Spiker', 'Yan etkileri: aşırı sakinlik, yeşil ışıkta uyuyakalma.']],
  [['Spiker', 'Kendi apartmanınızın yöneticisi olmak ister misiniz?'], ['Spiker', 'Hayır mı? Kimse istemez. Ama "Yönetici Akademisi" ile aidat toplamayı 3 haftada öğrenin!'], ['Spiker', 'Kapıları çalmak, asansör tartışmaları ve kalorifer savaşları dahil.']],
  [['Spiker', 'Ev mi arıyorsunuz? Boğaz manzaralı, metrobüse 5 dakika!'], ['Spiker', 'Manzara için balkona çıkıp sola eğilmeniz yeterli.'], ['Spiker', '5 dakika da koşarak. Emlak Kral — "Fiyat sormayın, siz de üzülürsünüz."']],
  [['Spiker', 'Kumpircinin gözdesi, patatesin ustası: Kumpir Kulesi!'], ['Spiker', 'Yirmi iki malzeme, tek patates. Fiziğe meydan okuyoruz.'], ['Spiker', 'Ortaköy\'de değiliz ama gönlümüz orada.']],
  [['Spiker', 'Telefonunuzun şarjı mı bitti? Pil Baba geldi!'], ['Spiker', 'Bir saatte yüzde bir şarj, ömür boyu garanti.'], ['Spiker', 'Garanti süresi Pil Baba\'nın ömrüyle sınırlıdır.']],
  [['Spiker', 'Sürat teknesi kiralamak hiç bu kadar kolay olmamıştı!'], ['Spiker', 'Lodos Marin: dalgalar bizden, can yeleği sizden.'], ['Spiker', 'Lütfen can yeleğinizi getirin. Bizimkiler hep kayboluyor.']],
  [['Spiker', 'Arabanız yıkanmayı mı bekliyor?'], ['Spiker', 'Köpük Kardeşler Oto Yıkama: içini, dışını, gizli bölmesini.'], ['Spiker', 'Bagajda ne bulursak sormuyoruz. Sormuyoruz dedik.']],
  [['Spiker', 'Döner mi istiyorsunuz, iskender mi? Neden ikisi birden olmasın?'], ['Spiker', 'Dönskender! Yeni lezzet, eski kalori.'], ['Spiker', 'Döner Diyarı — gece 4\'e kadar açık, sabah 4\'ten sonra pişman.']],
];

/** News — the anchor reads 3 of these plus weather / traffic. Templates may use the tokens above. */
export const NEWS = [
  'Belediye, martılarla yapılan simit anlaşmazlığında arabulucu atadı. Martılar görüşmeye simitsiz gelmeyi reddetti.',
  'Boğaz\'da dün gece görülen ışıklı nesnenin bir yunus sürüsüne takılan neon tabela olduğu anlaşıldı.',
  'Kadıköy\'de bir vatandaş, otoparkta yer bulduğunu iddia etti. Uzmanlar iddiayı inceliyor.',
  'Şehir hatları vapurlarında yeni dönem: Artık simit martıya değil, yolcuya verilecek. Martılar itiraz etti.',
  'Liman bölgesinde gece yapılan baskında 3 ton sahte lokum ele geçirildi. Lokumların tadının da sahte olduğu açıklandı.',
  'Kız Kulesi çevresindeki tekne trafiği yaz boyunca yüzde kırk arttı. Kule açıklama yapmadı.',
  'Hafta sonu düzenlenecek Boğaz yüzme yarışının parkuru, sürat teknesi kullanıcılarının "biraz dikkatli olması" ricasıyla açıklandı.',
  'Bir taksici, yolcuya kısa yoldan gideceğini söyledi ve gerçekten kısa yoldan gitti. Olay sosyal medyada gündem oldu.',
  'Emniyet, şehirde artan araç hırsızlıklarına karşı sürücüleri arabalarını kilitlemeye çağırdı. "Anahtarı da üstünde bırakmayın" denildi.',
  'Sanayi sitesinde bir oto boyacısı, aynı aracı bu ay yedinci kez farklı renge boyadığını açıkladı. Müşteri "renk arıyorum" dedi.',
];
export const NEWS_CRIME = [
  // read when the player is wanted ({yildiz} ≥ 1)
  'Son dakika: {semt} civarında polisin peşine düştüğü bir şüpheli şehri birbirine katıyor. Aranma seviyesi {yildiz} yıldız!',
  'Emniyet sözcüsü: "Şüpheliyi kısa sürede yakalayacağız." Şüpheli şu an muhtemelen bu radyoyu dinliyor.',
  'Vatandaşlar uyarıldı: {semt} bölgesinde hızla seyreden araçlardan uzak durun. Özellikle de bizi dinleyen o araçtan.',
];
export const TRAFFIC = [
  'Trafik durumu: köprü bağlantı yolları yoğun, sahil yolu akıcı. {semt} civarında bir sürücü tek başına yarışıyor gibi.',
  'Trafik: Altıyol\'da göbek her zamanki gibi kafası karışık. Lütfen sinyal verin, en azından deneyin.',
  'Trafikte son durum: otoyol akıyor, ara sokaklar çay ocağı kadar kalabalık.',
];
export const WEATHER = [
  'Hava durumu: {hava} Lodos uyarısı her zamanki gibi geçerli.',
  'Meteoroloji: {hava} Şemsiyenizi yanınıza alın, nasılsa unutacaksınız.',
];

/** Talk-show segments on Çay Ocağı Radyo (host = station DJ, co-host = COHOST). */
export const TALK = [
  [['Sabri Hoca', 'Nermin Hanım, şimdi bir dinleyicimiz bağlandı. Buyurun efendim, yayındasınız.'], ['Dinleyici', 'Hocam merhaba, ben komşumun arabası yüzünden üç gündür evden çıkamıyorum.'], ['Nermin Hanım', 'Nasıl yani, kapınızın önüne mi park ediyor?'], ['Dinleyici', 'Yok, salonumun ortasına. Uzun hikâye.'], ['Sabri Hoca', 'Efendim hikâyeyi reklamdan sonra dinleyelim.']],
  [['Nermin Hanım', 'Sabri Hoca, bugün konumuz: çay kaç dakika demlenmeli?'], ['Sabri Hoca', 'On beş dakika, bir saniye fazla olmaz.'], ['Nermin Hanım', 'Dinleyicilerimiz on iki diyor.'], ['Sabri Hoca', 'Dinleyicilerimiz yanılıyor. Hat açık, itiraz eden arasın.'], ['Nermin Hanım', 'Hat kilitlendi hocam.']],
  [['Sabri Hoca', 'Bugün size bir öğüt: arabanızı kimseye emanet etmeyin.'], ['Nermin Hanım', 'Neden hocam?'], ['Sabri Hoca', 'Geçen hafta bir genç "bir dakika bakacağım" dedi, arabam hâlâ bir dakikadır geri gelmedi.'], ['Nermin Hanım', 'Hocam o bir hafta oldu.'], ['Sabri Hoca', 'Bilirim, ben de saatime bakmıyorum artık.']],
  [['Dinleyici', 'Alo, Çay Ocağı mı? Ben bir şarkı istiyorum.'], ['Sabri Hoca', 'Buyurun, hangi şarkı?'], ['Dinleyici', 'Adını bilmiyorum, şöyle tıngır mıngır bir şey.'], ['Nermin Hanım', 'Tamam, en tıngır mıngır olanı çalacağız.'], ['Sabri Hoca', 'Bu radyoda her şarkı tıngır mıngırdır efendim.']],
  [['Nermin Hanım', 'Şimdi bir anket yaptık: İstanbul\'da en sevdiğiniz ses ne?'], ['Sabri Hoca', 'Vapur düdüğü!'], ['Nermin Hanım', 'Birinci martı sesi, ikinci vapur düdüğü, üçüncü de... polis sireni.'], ['Sabri Hoca', 'Polis sirenini kim sever ya?'], ['Nermin Hanım', 'Galiba şu an araba kullanan biri, hocam.']],
  [['Sabri Hoca', '{semt} tarafından bir dinleyicimiz yazmış: "Hocam havalar nasıl olacak?"'], ['Nermin Hanım', '{hava}'], ['Sabri Hoca', 'Duydunuz. Siz de pencereden bakın, bizden daha iyi görürsünüz.']],
];

/** Police scanner chatter (police vehicles). Lines are [who, text]; quiet and loud variants follow the wanted level. */
export const SCANNER_CALM = [
  ['Merkez', 'Tüm ekiplere, {semt} bölgesinde trafik kazası bildirimi. En yakın ekip intikal etsin.'],
  ['Ekip 12', 'Merkez, 12 numaralı ekip. Devriye normal, olağan bir durum yok. Simit molası veriyoruz.'],
  ['Merkez', 'Anlaşıldı 12. Bana da bir tane alın.'],
  ['Merkez', 'Dikkat, sahil yolunda hız sınırını aşan beyaz bir minibüs. Plakası okunamadı.'],
  ['Ekip 7', 'Merkez, 7. Rıhtım bölgesinde şüpheli bir tekne gözlemliyoruz. Yaklaşıyoruz.'],
  ['Ekip 7', 'Merkez, iptal. Tekne değil, büyük bir martıymış.'],
  ['Merkez', 'Tüm ekiplere: kayıp bir kedi ihbarı. Sarı, şişman, adı Paşa. Kendisi muhtemelen balıkçıların yanında.'],
  ['Ekip 3', 'Merkez, Altıyol\'da trafik ışıkları yine arızalı. Göbekte trafiği biz yönetiyoruz.'],
  ['Merkez', 'Anlaşıldı. Saat {saat}, vardiya değişimine bir saat var. Dikkatli olun.'],
  ['Ekip 21', 'Merkez, 21. Çalıntı araç ihbarı aldık, kırmızı bir sedan. Arıyoruz.'],
];
export const SCANNER_HOT = [
  ['Merkez', 'Tüm ekiplere acil! {semt} bölgesinde silahlı şüpheli. Aranma seviyesi {yildiz}. Dikkatli yaklaşın!'],
  ['Ekip 4', 'Merkez, şüpheliyi gözümüzle gördük! Takipteyiz, destek istiyoruz!'],
  ['Merkez', 'Destek yolda. Helikopter ekibi havalanıyor.'],
  ['Ekip 9', 'Merkez, şüpheli bir polis aracı kullanıyor olabilir! Tekrar ediyorum, polis aracı!'],
  ['Merkez', 'Bütün ekiplere: şüpheli {semt} yönünde ilerliyor. Yol kesin!'],
  ['Ekip 15', 'Merkez, şüpheli çok hızlı! Bu sürüş... bu sürüş gerçekten iyi.'],
  ['Merkez', '15, yorum istemiyoruz. Takibe devam!'],
];

/** Weather phrases by sky.weather ('clear' | 'cloudy' | 'rain' | 'storm' | 'fog'); night variants for clear. */
export const WEATHER_PHRASE = {
  clear: 'Hava açık ve güneşli, lodos hafif esiyor.',
  clearNight: 'Gökyüzü açık, yıldızlar Boğaz\'ın üstünde.',
  cloudy: 'Hava parçalı bulutlu, ara ara serin.',
  rain: 'Yağmur yağıyor, yollar kaygan.',
  storm: 'Fırtına uyarısı var, deniz kabarık, tekneler limanda kalsın.',
  fog: 'Boğaz\'da yoğun sis var, vapur seferlerinde aksama olabilir.',
};
/** By wanted level 0..5 (the {aranan} token). */
export const WANTED_PHRASE = [
  'Polis telsizleri bugün sessiz. Şehir sakin, keyfinize bakın.',
  'Duyduğumuza göre bir sürücü polislerle ufak bir anlaşmazlık yaşıyor. Biz karışmayalım.',
  'Polis birini arıyor. Siz değilsiniz, değil mi? Değilsiniz. Devam edelim.',
  'Şehirde büyük bir kovalamaca var! Sirenler bizim davulu bastırıyor.',
  'Helikopterler havada, barikatlar kuruldu. Kimse bu kadar dikkat çekmemişti!',
  'Haber merkezimize göre şehirde olağanüstü bir takip var. Ordu bile alarmda. Lütfen sakin olun!',
];

/** Invented titles / artists for the procedural songs (by music.js style). */
export const GEN_SONGS = {
  lodos: { titles: ['Sahil Yolu 1987', 'Neon Lodos', 'Kaset Kalbim', 'Gün Batımı Otobanı', 'Kıyıda Bir Yaz', 'Kırmızı Işıkta Dans'], artists: ['Mor Kaset', 'Gece Mavisi', 'Neon Martılar', 'Kıyı Ekspresi'] },
  kordon: { titles: ['Moda Akşamları', 'Çay Bahçesi', 'Yağmurlu Vapur', 'Ders Arası', 'Balkonda Kedi'], artists: ['Yavaş Mod', 'Kedi Kaset', 'Rıhtım Lo-fi'] },
  anadolu: { titles: ['Hicaz Yolu', 'Kervan', 'Mola Yeri', 'Toz Duman', 'Bozkır Rüzgârı'], artists: ['Ekspres Topluluğu', 'Kemençe Kardeşler', 'Yol Arkadaşları'] },
  gece: { titles: ['Depo 03:00', 'Yer Altı', 'Vardiya Sonu', 'Karanlık Rıhtım', 'Bas Basınç'], artists: ['Nöbetçi', 'Beton Ses', 'Vinç Operatörü'] },
  trap: { titles: ['Kaldırım Taşı', 'Arabesk Gece', 'Mahalle Kuralı', 'Martı Bakışı', 'Sokak Lambası'], artists: ['MC Martı', 'Genç Usta', 'Simit Gang', 'Köşe Başı'] },
  chase: { titles: ['Köprüde Kovalamaca', 'Kırmızı Çizgi', 'Gaz Pedalı'], artists: ['Distorsiyon', 'Boğaz Kurtları'] },
};
