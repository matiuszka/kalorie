import * as c from '../js/calc.js';
import { fromOpenFoodFacts, fromSearch, groupActivities, mealsFromNotes, toWellness } from '../js/api.js';
import { FOODS } from '../js/foods.js';
import { parseBackup } from '../js/store.js';
import { VERSION } from '../js/version.js';

const out = [];
let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  out.push(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${ok ? '' : `: ${JSON.stringify(got)} zamiast ${JSON.stringify(want)}`}`);
};
const throws = (name, fn) => { let t = false; try { fn(); } catch { t = true; } eq(name, t, true); };

eq('przecinek', c.num('1,5'), 1.5);
eq('puste pole', c.num(''), null);
eq('śmieci', c.num('12abc'), null);
eq('ujemna', c.num('-300'), -300);
eq('zmiana miesiąca', c.shiftDate('2026-03-01', -1), '2026-02-28');
eq('zmiana czasu', c.shiftDate('2026-10-25', 1), '2026-10-26');
eq('zmiana roku', c.shiftDate('2026-12-31', 1), '2027-01-01');

const s = { weight: 80, baseKcal: 2200, adjustKcal: 0, proteinPerKg: 2, fatPerKg: 1 };
const rest = c.targets(s);
const ride = c.targets(s, 800);
eq('białko na kg', rest.protein, 160);
eq('węgle = reszta', rest.carbs, (2200 - 640 - 720) / 4);
eq('trening nie rusza białka i tłuszczu', [ride.protein, ride.fat], [160, 80]);
eq('trening idzie w węgle', ride.carbs - rest.carbs, 200);
eq('węgle za trening', ride.trainingCarbs, 200);
eq('za mało kalorii', [c.targets({ ...s, baseKcal: 1000 }).carbs, c.targets({ ...s, baseKcal: 1000 }).tooLow], [0, true]);
eq('makro składa się na cel', ride.protein * 4 + ride.fat * 9 + ride.carbs * 4, ride.kcal);

const acts = [{ id: 'a', kcal: 700 }, { id: 'b', kcal: 100 }, { id: 'c', kcal: null }];
eq('suma treningów', c.activityKcal(acts, {}, 100), 800);
eq('wyłączony trening', c.activityKcal(acts, { b: true }, 50), 350);

const per100 = { kcal: 200, protein: 10, fat: 4, carbs: 30 };
eq('porcja', c.entryValues({ per100, grams: 150 }), { kcal: 300, protein: 15, fat: 6, carbs: 45 });
eq('suma z wpisem za porcję', c.sumEntries([{ per100, grams: 100 }, { total: { kcal: 50, protein: 1, fat: 1, carbs: 9 } }]).kcal, 250);
eq('spójne dane', c.looksWrong(per100), false);
eq('niespójne dane', c.looksWrong({ kcal: 50, protein: 10, fat: 20, carbs: 30 }), true);

eq('EAN-13', c.parseCode('5900512300108'), '5900512300108');
eq('EAN z odstępami', c.parseCode('5 900512 300108'), '5900512300108');
eq('literówka w EAN', c.parseCode('5900512300109'), null);
eq('EAN-8', c.parseCode('96385074'), '96385074');
eq('UPC-A', c.parseCode('036000291452'), '0036000291452');
eq('QR GS1', c.parseCode('https://id.gs1.org/01/05900512300108/10/ABC?17=261231'), '5900512300108');
eq('DataMatrix GS1', c.parseCode('010590051230010817261231'), '5900512300108');
eq('GTIN-14 z EAN-8', c.parseCode('00000096385074'), '96385074');
eq('zwykły QR', c.parseCode('https://example.com/konkurs'), null);

eq('OFF: przeliczenie z kJ i braki', fromOpenFoodFacts('1', { product_name: 'X', nutriments: { 'energy-kj_100g': 418.4, proteins_100g: '1.25' } }).per100,
  { kcal: 100, protein: 1.3, fat: null, carbs: null });
eq('grupowanie aktywności', groupActivities([{ id: 1, name: 'Zwift', type: 'VirtualRide', start_date_local: '2026-12-22T20:39:23', calories: 723 }]),
  { '2026-12-22': [{ id: '1', name: 'Zwift', type: 'VirtualRide', kcal: 723 }] });

eq('porcja z nazwą', c.servingMeasure('1 Cube (5.55 g)', 5.55), { name: 'kostka', grams: 5.6 });
eq('porcja z kilku sztuk', c.servingMeasure('7 Pieces (29 g)', 29), { name: 'sztuka', grams: 4.1 });
eq('kromki po polsku', c.servingMeasure('2 kromki (76 g)', 76), { name: 'kromka', grams: 38 });
eq('porcja bez nazwy', c.servingMeasure('40 g', 40), { name: 'porcja', grams: 40 });
eq('porcja "1 serving"', c.servingMeasure('1 serving (130 g)', 130), { name: 'porcja', grams: 130 });
eq('porcja 100 g pominięta', c.servingMeasure('100g', 100), null);
eq('brak porcji', c.servingMeasure('', null), null);
eq('własna miara zastępuje', c.mergeMeasures([{ name: 'kromka', grams: 30 }], { name: 'kromka', grams: 38 }), [{ name: 'kromka', grams: 38 }]);
eq('ilości', ['1,5', '1/2', '½', '1½', '1 1/4', '1/0', 'x', ''].map(c.amount), [1.5, 0.5, 0.5, 1.5, 1.25, null, null, null]);
eq('szukanie: bez składni Lucene', c.searchWords(' Mleko "3,2%" OR brands:Łaciate (UHT)-1L. '), 'mleko 3,2 or brands łaciate uht 1l');
eq('szukanie: same znaki', c.searchWords('"*?'), '');
eq('szukanie: nazwa lub marka, Polska wyżej', c.searchQuery('Łaciate'),
  '((łaciate OR brands:("xx:łaciate" OR "xx:Łaciate" OR "xx:ŁACIATE"))) OR (((łaciate OR brands:("xx:łaciate" OR "xx:Łaciate" OR "xx:ŁACIATE"))) AND countries:"en:poland")^50');
eq('szukanie: marka bez przedrostka, bez nazwy odpada', fromSearch([
  { code: '1', product_name: 'Skyr plain', product_name_pl: 'Skyr', brands: ['xx:Piątnica', 'xx:B'], quantity: '150 g', nutriments: { 'energy-kcal_100g': 63.4 } },
  { code: '2' },
  { code: '3', product_name: 'Baton', brands: null },
]).map((p) => [p.id, p.name, p.brand, p.quantity, p.per100.kcal]), [['1', 'Skyr', 'Piątnica', '150 g', 63.4], ['3', 'Baton', '', '', null]]);
eq('szukanie: brak wyników', fromSearch(undefined), []);
eq('OFF: miary', fromOpenFoodFacts('1', { nutriments: {}, serving_size: '2 slices (50 g)', serving_quantity: '50', product_quantity: 500, product_quantity_unit: 'g' }).measures,
  [{ name: 'plaster', grams: 25 }, { name: 'opakowanie', grams: 500 }]);
eq('część opakowania', ['40', '40%', '12,5', '1/2', '½', '150', 'x', ''].map(c.packShare), [0.4, 0.4, 0.125, 0.5, 0.5, 1.5, null, null]);
eq('wbudowane: unikalne id', new Set(FOODS.map((f) => f.id)).size, FOODS.length);
eq('wbudowane: spójne kalorie', FOODS.filter((f) => c.looksWrong(f.per100)).map((f) => f.name), []);
eq('wbudowane: poprawne miary', FOODS.filter((f) => !f.measures.length || f.measures.some((m) => !(m.grams > 0 && m.grams <= 1000))).map((f) => f.name), []);

eq('poniedziałek tygodnia', ['2026-12-21', '2026-12-27', '2027-01-01', '2026-10-25'].map(c.weekStart), ['2026-12-21', '2026-12-21', '2026-12-28', '2026-10-19']);
const total = (kcal) => ({ total: { kcal, protein: 100, fat: 50, carbs: 200 } });
const weekData = {
  settings: { ...s, activityPct: 100 },
  diary: { '2026-12-21': [total(1000), total(1000)], '2026-12-22': [total(3200)], '2026-12-24': [], '2026-12-25': [total(300)] },
  activities: { '2026-12-22': [{ id: 'a', kcal: 800 }, { id: 'b', kcal: 500 }, { id: 'c', kcal: null }] },
  excluded: { b: true },
};
const days = c.weekDays(weekData, '2026-12-21');
eq('tydzień: dni', [days.length, days[0].key, days[6].key], [7, '2026-12-21', '2026-12-27']);
eq('tydzień: cel z treningiem danego dnia', days.slice(0, 2).map((d) => d.target.kcal), [2200, 3000]);
const week = c.weekSummary(days, '2026-12-25');
eq('tydzień: bez dzisiaj i dni pustych', [week.count, week.eaten.kcal, week.target.kcal, week.balance], [2, 2600, 2600, 0]);
eq('tydzień: średnie makro', [week.eaten.protein, week.target.protein], [150, 160]);
eq('tydzień: treningi bez odznaczonych', [week.workouts, week.training], [1, 800]);
eq('tydzień: tylko dzisiaj', c.weekSummary(days, '2026-12-21').eaten, null);
const bare = c.weekSummary(c.weekDays({ ...weekData, settings: { ...s, weight: null, activityPct: 100 } }, '2026-12-21'), '2026-12-25');
eq('tydzień: bez ustawień', [bare.eaten.kcal, bare.target, bare.balance], [2600, null, null]);

const box = {
  diary: { '2026-12-20': [total(500)], '2026-12-21': [{ per100, grams: 33 }], '2026-12-30': [total(900)] },
  weights: { '2026-12-21': 79.5, '2026-12-19': 80 },
};
const link = { sent: {}, queue: { '2026-12-21': true, '2026-12-30': true } };
const auto = c.unsentRecords(box, link, '2026-12-22', false);
eq('wysyłka: tylko zmienione dni, bez przyszłych', auto, [{ day: '2026-12-21', eaten: { kcal: 66, protein: 3.3, fat: 1.3, carbs: 9.9 }, weight: 79.5 }]);
eq('wysyłka: przycisk obejmuje starsze dni', c.unsentRecords(box, link, '2026-12-22', true).map((r) => r.day), ['2026-12-19', '2026-12-20', '2026-12-21']);
eq('wysyłka: pola intervals.icu', toWellness(auto[0]), { id: '2026-12-21', kcalConsumed: 66, carbohydrates: 9.9, protein: 3.3, fatTotal: 1.3, weight: 79.5 });
eq('wysyłka: sama waga nie rusza makro', toWellness({ day: '2026-12-19', weight: 80 }), { id: '2026-12-19', weight: 80 });
eq('wysyłka: wysłany dzień nie wraca', c.unsentRecords(box, { ...link, sent: { '2026-12-21': JSON.stringify(auto[0]) } }, '2026-12-22', false), []);
const gone = (sent) => c.unsentRecords({ diary: {}, weights: {} }, { sent, queue: { '2026-12-21': true } }, '2026-12-22', false);
eq('wysyłka: usunięty dzień jest czyszczony', gone({ '2026-12-21': JSON.stringify(auto[0]) }).map(toWellness), [{ id: '2026-12-21', kcalConsumed: -1, carbohydrates: -1, protein: -1, fatTotal: -1 }]);
eq('wysyłka: niewysłany i już wyczyszczony dzień pomijany', [gone({}), gone({ '2026-12-21': '{"day":"2026-12-21","clear":true}' }), gone({ '2026-12-21': '{"day":"2026-12-21","weight":80}' })], [[], [], []]);

const note = (list, day = '2026-12-21') => ({ start_date_local: `${day}T00:00:00`, description: `Obiad: opis\n\nkalorie:${JSON.stringify(list)}` });
const soup = { id: 'a1', rev: 1, meal: 'Obiad', name: 'Żurek "z" <b>', grams: 400, kcal: 300, protein: 12, fat: 16, carbs: 28 };
const parsed = mealsFromNotes([note([soup]), { start_date_local: '2026-12-21T00:00:00', description: 'Zwykła notatka' }, { start_date_local: '2026-12-21T00:00:00' }, { description: 'kalorie:[zepsute]' },
  note([null, { ...soup, id: '__proto__' }, { ...soup, kcal: -1 }, { ...soup, fat: undefined }, { ...soup, name: ' ' }, { ...soup, rev: 0 }])]);
eq('rozmowa: tylko poprawne posiłki', parsed, [{ day: '2026-12-21', id: 'a1', rev: 1, removed: false, meal: 'Obiad', name: 'Żurek "z" <b>', values: { kcal: 300, protein: 12, fat: 16, carbs: 28 }, grams: 400 }]);
const chat = { diary: { '2026-12-21': [{ id: 'x', meal: 'Obiad', name: 'mój', total: per100 }] }, inbox: {} };
const receive = (...list) => c.applyMeals(chat, mealsFromNotes([note(list)]), () => 'nowe');
const kcals = () => (chat.diary['2026-12-21'] || []).map((e) => Math.round(c.entryValues(e).kcal));
eq('rozmowa: nowy posiłek', [receive(soup), kcals()], [{ days: ['2026-12-21'], names: ['Żurek "z" <b>'] }, [200, 300]]);
eq('rozmowa: drugi raz nic nie zmienia', [receive(soup).days, kcals()], [[], [200, 300]]);
chat.diary['2026-12-21'][1].grams = 200;
eq('rozmowa: ilość poprawiona w aplikacji zostaje', [receive(soup).days, kcals()], [[], [200, 150]]);
const open = chat.diary['2026-12-21'][1];
eq('rozmowa: poprawka zmienia ten sam wpis', [receive({ ...soup, rev: 2, grams: undefined, kcal: 500 }).days.length, kcals(), open.total.kcal, open.id, 'grams' in open], [1, [200, 500], 500, 'nowe', false]);
eq('rozmowa: wycofany posiłek', [receive({ id: 'a1', rev: 3, removed: true }), kcals()], [{ days: ['2026-12-21'], names: [] }, [200]]);
receive({ ...soup, id: 'b2' });
chat.diary['2026-12-21'].pop();
eq('rozmowa: usunięty w aplikacji nie wraca', [receive({ ...soup, id: 'b2', rev: 2 }).days, kcals()], [[], [200]]);
eq('rozmowa: wycofany przed odebraniem', [receive({ id: 'c3', rev: 2, removed: true }).days, chat.inbox], [[], { a1: 3, b2: 2, c3: 2 }]);

eq('wersja: numer z pliku na serwerze', c.versionIn(await (await fetch('../js/version.js', { cache: 'no-store' })).text()), VERSION);
eq('wersja: obca strona zamiast pliku', c.versionIn('<!doctype html><title>Zaloguj się do Wi-Fi</title>'), null);

throws('obcy plik kopii', () => parseBackup('{"a":1}'));
throws('uszkodzona kopia', () => parseBackup('{"app":"kalorie","version":1,"diary":{"2026-01-01":[{"name":"x"}]}}'));
eq('dobra kopia', parseBackup(JSON.stringify({ app: 'kalorie', version: 1, settings: { weight: 80 }, diary: { '2026-01-01': [{ meal: 'Obiad', name: 'x', per100, grams: 50 }] } })).diary['2026-01-01'][0].grams, 50);
const withMeasures = parseBackup(JSON.stringify({ app: 'kalorie', version: 1, diary: { '2026-01-01': [{ meal: 'Obiad', name: 'x', per100, grams: 76, measure: { name: 'kromka', amount: 2 } }] }, products: { a: { name: 'x', per100, measures: [{ name: 'kromka', grams: 38, own: true }] }, b: { name: 'stary', per100 } } }));
eq('kopia zachowuje miary', [withMeasures.diary['2026-01-01'][0].measure, withMeasures.products.a.measures, withMeasures.products.b.measures], [{ name: 'kromka', amount: 2 }, [{ name: 'kromka', grams: 38, own: true }], undefined]);
const withSync = parseBackup(JSON.stringify({ app: 'kalorie', version: 1, diary: {}, settings: { autoSend: 0 }, weights: { '2026-01-01': 80, x: 1 }, sync: { intervals: { sent: { '2026-01-01': '{}' }, queue: { '2026-01-02': true }, at: 5 } } }));
eq('kopia: wagi i wysyłka', [withSync.settings.autoSend, withSync.weights, withSync.sync], [0, { '2026-01-01': 80 }, { intervals: { sent: { '2026-01-01': '' }, queue: { '2026-01-02': true }, at: null } }]);
const withChat = parseBackup(JSON.stringify({ app: 'kalorie', version: 1, inbox: { a1: 2, b2: 'x' }, diary: { '2026-01-01': [{ meal: 'Obiad', name: 'x', from: 'a1', total: per100 }] } }));
eq('kopia: posiłki z rozmowy', [withChat.inbox, withChat.diary['2026-01-01'][0].from], [{ a1: 2 }, 'a1']);
const pills = [{ id: 'o', name: 'Omega 3', active: true, fish: true }, { id: 'k', name: 'Kreatyna', active: true }, { id: 'a', name: 'Ashwagandha', active: false }];
const marks = (taken, ...names) => c.supplementDay({ supplements: pills, taken: { d: taken }, diary: { d: names.map((name) => ({ name })) } }, 'd').map((x) => [x.id, x.done, x.byFish, x.eaten]);
eq('tłuste ryby', ['Łosoś pieczony', 'Filet z łososia', 'ŚLEDŹ w oleju', 'Pasta z makreli', 'Pstrąg'].map(c.isOilyFish), [true, true, true, true, true]);
eq('to nie tłuste ryby', ['Tuńczyk w wodzie', 'Dorsz', 'Śledziona', 'Kurczak', '', undefined].map(c.isOilyFish), [false, false, false, false, false, false]);
eq('suplementy: wyłączony ukryty, ryba tylko podpowiada', marks({}, 'Ryż', 'Łosoś'), [['o', false, false, 'Łosoś'], ['k', false, false, null]]);
eq('suplementy: zaliczone rybą', marks({ o: 'fish', k: true }, 'Łosoś').map((x) => x.slice(1, 3)), [[true, true], [true, false]]);
eq('suplementy: bez ryby zaliczenie znika, kapsułka zostaje', [marks({ o: 'fish' })[0][1], marks({ o: true })[0][1]], [false, true]);
eq('suplementy: dawne odhaczenie wyłączonego widać', marks({ a: true }).map((x) => x[0]), ['o', 'k', 'a']);
const withPills = parseBackup(JSON.stringify({ app: 'kalorie', version: 1, diary: {}, supplements: [{ id: 'o', name: 'Omega 3', dose: '1 porcja', active: false, fish: true }, { id: 'x' }], taken: { '2026-01-01': { o: 'fish', k: true, z: 1 }, '2026-01-02': { z: 0 }, zly: { o: true } } }));
eq('kopia: suplementy', [withPills.supplements, withPills.taken], [[{ id: 'o', name: 'Omega 3', dose: '1 porcja', active: false, fish: true }], { '2026-01-01': { o: 'fish', k: true } }]);
eq('kopia: pusta lista suplementów zostaje', parseBackup('{"app":"kalorie","version":1,"diary":{},"supplements":[]}').supplements, []);
const old = parseBackup('{"app":"kalorie","version":1,"diary":{}}');
eq('stara kopia bez wysyłki', [old.settings.autoSend, old.weights, old.sync, old.inbox], [1, {}, {}, {}]);

eq('stara kopia dostaje listę suplementów', [old.supplements.length, old.supplements.filter((x) => x.fish).map((x) => x.id), old.taken], [5, ['omega3'], {}]);

document.getElementById('out').textContent = `${failed ? `NIEPOWODZENIA: ${failed}` : `Wszystkie testy przeszły (${out.length})`}\n\n${out.join('\n')}`;
document.title = failed ? 'BŁĄD' : 'OK';
