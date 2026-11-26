// Dating content (pure data) for gameplay/dating.js — original adult characters, Turkish text.
//   PARTNERS[]  { id, name, full, age, job, bio, sex, avatar (Rocketbox id wished for), outfit (look fields),
//                 home: { target {x,z} → a building front found at runtime, label }, likes / dislikes (plans),
//                 food (liked dish id), speedMax (km/h she is comfortable with on a drive), gift { outfit, car, color },
//                 perk { id, name, desc }, lines: { meet[], ask[], yes[], no[], home[], bored, scared } }
//   PLANS       { yemek, kahve, dans, gezinti } → { title, venue ('lokanta' | 'club' | null), objective }
//   MENUS       lokanta dishes (yemek) / drinks (kahve): { id, name, desc, price }
//   THRESHOLDS  [{ at: meter, reward: 'outfit' | 'car' | 'perk' | 'love' }]
export const PLANS = Object.freeze({
  yemek: { title: 'Akşam yemeği', venue: 'lokanta', objective: 'lokantaya götür' },
  kahve: { title: 'Kahve molası', venue: 'lokanta', objective: 'kahve içmeye götür' },
  dans: { title: 'Dans gecesi', venue: 'club', objective: 'gece kulübüne götür' },
  gezinti: { title: 'Boğaz gezintisi', venue: null, objective: 'arabayla sahil boyunca gezdir' },
});
export const MENUS = Object.freeze({
  yemek: [
    { id: 'meze', name: 'Meze tabağı', desc: 'Haydari, fava, deniz börülcesi', price: 180 },
    { id: 'levrek', name: 'Izgara levrek', desc: 'Roka salatası, limon', price: 420 },
    { id: 'kofte', name: 'İnegöl köftesi', desc: 'Piyaz ve közlenmiş biber', price: 260 },
    { id: 'mantar', name: 'Fırında mantar', desc: 'Kaşarlı, sebzeli', price: 220 },
  ],
  kahve: [
    { id: 'turk', name: 'Türk kahvesi', desc: 'Lokum eşliğinde', price: 60 },
    { id: 'cay', name: 'Demlik çay', desc: 'İnce belli bardakta', price: 40 },
    { id: 'salep', name: 'Tarçınlı salep', desc: 'Kış tatlısı gibi', price: 75 },
    { id: 'kunefe', name: 'Künefe + çay', desc: 'Sıcak, peynirli', price: 140 },
  ],
});
export const THRESHOLDS = Object.freeze([{ at: 25, reward: 'outfit' }, { at: 50, reward: 'car' }, { at: 75, reward: 'perk' }, { at: 100, reward: 'love' }]);

export const PARTNERS = Object.freeze([
  {
    id: 'aylin', name: 'Aylin', full: 'Aylin Demirtaş', age: 27, job: 'Barista ve illüstratör', sex: 'f', avatar: 'f13',
    bio: 'Moda\'da bir kafede çalışıyor, boş vaktinde martı ve vapur çiziyor. Sakin, meraklı, hızdan hiç hoşlanmaz.',
    outfit: { top: 'tee', bottom: 'pants', hat: null, glasses: false, topColor: 0xe8a5a0, bottomColor: 0x2b3a4e, shoeColor: 0xf0f0ee },
    home: { target: { x: 470, z: 600 }, label: 'Moda sahil kafesi' },
    likes: ['kahve', 'gezinti'], dislikes: ['dans'], food: 'salep', speedMax: 70,
    gift: { outfit: 'kordon', car: 'hatch', color: 0xe8a5a0 },
    perk: { id: 'ilham', name: 'Sanatçı dostu', desc: 'Berber ve dövmeciler yarı fiyatına' },
    lines: {
      meet: ['Bu kadar dikkatli bakan biri bu kafeye pek uğramaz.', 'Ben Aylin. Martı çizmeye çalışıyordum, sen hepsini kaçırdın.'],
      ask: ['Bir kahveye ne dersin? Boğaz\'a bakan bir yer biliyorum.', 'Arabayla sahil yolundan yavaş yavaş gitsek mi?', 'Bu akşam bir yerde oturup sohbet edelim mi?'],
      yes: ['Tamam, ama yavaş sür. Manzarayı kaçırmak istemem.'], no: ['Bugün çok yorgunum, başka zaman.'],
      home: ['Bugün çok güzeldi. Kendine iyi bak, Deniz.'], bored: 'Aylin beklemekten sıkıldı ve kafeye döndü.', scared: 'Aylin korktu: "Bu kadar polis nedir Deniz?"',
    },
  },
  {
    id: 'elif', name: 'Elif', full: 'Dr. Elif Sarı', age: 33, job: 'Acil servis doktoru', sex: 'f', avatar: 'mf01',
    bio: 'Kadıköy Devlet Hastanesi\'nde nöbetten nöbete koşuyor. Disiplinli, esprili; güzel bir yemeğe asla hayır demez.',
    outfit: { top: 'long', bottom: 'pants', hat: null, glasses: false, topColor: 0xf7f9f9, bottomColor: 0xeef2f2, shoeColor: 0xffffff },
    home: { target: { x: 760, z: 545 }, label: 'Kadıköy Devlet Hastanesi önü' },
    likes: ['yemek', 'kahve'], dislikes: [], food: 'levrek', speedMax: 90,
    gift: { outfit: 'gece', car: 'sedan', color: 0x2d5f8a },
    perk: { id: 'doktor', name: 'Hastanede tanıdık', desc: 'Hastane masrafı ödemezsin' },
    lines: {
      meet: ['Yaralı mısın, yoksa sadece kafein mi arıyorsun?', 'Elif. Nöbet bitti, beş dakikam var. Kullan bakalım.'],
      ask: ['Nöbetten çıktım, kurt gibi açım. Bir lokanta bul.', 'Bir kahve, sonra yine hastane. Gelir misin?'],
      yes: ['Anlaştık. Ama hız sınırına dikkat, trafik kazası dikmekten bıktım.'], no: ['Ameliyata çağırdılar, sonra konuşuruz.'],
      home: ['Teşekkürler Deniz. Uzun zamandır böyle gülmemiştim.'], bored: 'Elif nöbete çağrıldı, hastaneye döndü.', scared: 'Elif: "Silah sesi duydum, ben gidiyorum!"',
    },
  },
  {
    id: 'zeynep', name: 'Zeynep', full: 'Av. Zeynep Kaya', age: 30, job: 'Ceza avukatı', sex: 'f', avatar: 'bf01',
    bio: 'Beşiktaş\'ta kendi bürosu var, akşamları sahaflarda dolaşıyor. Hırslı, hızlı konuşan, dans pistini seven biri.',
    outfit: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0x18181b, accent: 0xf2f2ee, bottomColor: 0x18181b, shoeColor: 0x111111 },
    home: { target: { x: -260, z: -90 }, label: 'Dolmabahçe sahafları' },
    likes: ['dans', 'yemek'], dislikes: ['kahve'], food: 'meze', speedMax: 110,
    gift: { outfit: 'takim', car: 'sport', color: 0x14161a },
    perk: { id: 'avukat', name: 'Avukatın var', desc: 'Tutuklanınca kefalet ödemez, mühimmatını korursun' },
    lines: {
      meet: ['Bu kitabı ben gördüm, avukatım, dikkat et.', 'Zeynep Kaya. Kartımı al, bir gün lazım olur.'],
      ask: ['Bu akşam dans etmek istiyorum, beni kulübe götür.', 'Davayı kazandım! Kutlama yemeği senden.'],
      yes: ['Harika. Arabayı sen sür, ben müzik seçerim.'], no: ['Yarın duruşma var, dosyalara gömüldüm.'],
      home: ['İyi gece Deniz. Başın belaya girerse beni ara.'], bored: 'Zeynep beklemeyi sevmez. Taksiye binip gitti.', scared: 'Zeynep: "Bunu mahkemede savunamam Deniz!"',
    },
  },
  {
    id: 'kerem', name: 'Kerem', full: 'Kerem Aslan', age: 29, job: 'Aşçı', sex: 'm', avatar: 'm06',
    bio: 'Üsküdar iskelesinin yanındaki lokantada şef yardımcısı. Neşeli, hızlı arabaları ve iyi yemeği seviyor.',
    outfit: { top: 'long', bottom: 'pants', hat: null, glasses: false, topColor: 0x6b4a32, bottomColor: 0x22252b, shoeColor: 0x2a1a12 },
    home: { target: { x: 175, z: -160 }, label: 'Üsküdar iskelesi' },
    likes: ['yemek', 'gezinti'], dislikes: [], food: 'kofte', speedMax: 140,
    gift: { outfit: 'bomber', car: 'pickup', color: 0x8a5a30 },
    perk: { id: 'sef', name: 'Şefin sofrası', desc: 'Her buluşmadan sonra sağlığın tamamen dolar' },
    lines: {
      meet: ['Köfteyi kim bu kadar uzaktan koklar? Sen olmalısın.', 'Kerem. Mutfaktan beş dakika kaçtım.'],
      ask: ['Başka bir şefin yemeğini tatmak istiyorum, gidelim mi?', 'Biraz gaza basalım mı? Sahil yolu boş.'],
      yes: ['Süper! Sen sür, ben yol tarifi vermem, kaybolmak da güzel.'], no: ['Akşam servisi var, kaçamam.'],
      home: ['Bir dahaki sefere yemek benden. Söz.'], bored: 'Kerem mutfağa geri çağrıldı.', scared: 'Kerem: "Abi bu polis işi bana göre değil!"',
    },
  },
]);
