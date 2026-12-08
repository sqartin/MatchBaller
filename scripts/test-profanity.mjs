// Kullanıcı adı filtresi testi: küfürlü adlar engellenmeli, masum adlar (Amina, Nazım, Scunthorpe…) geçmeli.
// Kullanım: node scripts/test-profanity.mjs
import { isCleanName } from '../server/profanity.js';
const bad = ['orospu', 'OROSPU çocuğu', 'o.r.o.s.p.u', '0r0spu', 'siiiiktir', 'Sikerim', 'amk', 'a m k', 'AmK123', 'yarrak', 'fuck', 'FuCk_you', 'f.u.c.k', 'phuck', 'fu©k'.replace('©','c'), 'shit', 'motherfucker', 'b1tch', 'n1gg3r', 'hijo de puta', 'puta', 'pendejo', 'Hurensohn', 'scheiße', 'putain', 'vaffanculo', 'caralho', 'сука', 'хуй', 'blyat', 'sharmouta', 'Hitler', 'pussy', 'piç', 'göt', 'ibne', 'gavat', '$1k3r1m', 'аmк', 'oç', 'amcık'];
const good = ['test1as', 'Ali as', 'Kass', 'Kerem', 'Amina', 'Monique', 'Nazım', 'Nazire', 'Therapist', 'Scunthorpe', 'Pedro', 'Vergara', 'Hüreyre', 'Fukuda', 'Computadora', 'Reputation', 'Arthur Erkan', 'Kamil', 'Sıkı Defans', 'Cassandra', 'Assist King', 'Dickson', 'Hancock', 'Shitara', 'Torpedo', 'Concha', 'Huy', 'Hui', 'I am Mert', 'Ahmet', 'Emre Demir', 'Messi10', 'Galatasaray', 'Fenerbahçe', 'Ümit', 'Şükrü', 'Mert58', 'Kocaeli', 'Sikiladze', 'Hebat', 'Gökhan'];
let fail = 0;
for (const n of bad) if (isCleanName(n)) { console.log('HATA kaçtı:', n); fail++; }
for (const n of good) if (!isCleanName(n)) { console.log('HATA yanlış engel:', n); fail++; }
console.log(`${bad.length} kötü, ${good.length} temiz ad denendi, ${fail} hata`);
if (fail) process.exitCode = 1;
