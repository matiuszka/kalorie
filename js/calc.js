// Czyste obliczenia, bez DOM i bez sieci. Testy: tests/index.html

/** Liczba z pola tekstowego; przyjmuje polski przecinek. Puste lub błędne = null. */
export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return null;
  return Number(s);
}

/** Kalorie i makro z danych z zewnątrz albo null, gdy czegoś brakuje lub jest ujemne. */
export function macros(v) {
  const out = {};
  for (const k of ['kcal', 'protein', 'fat', 'carbs']) {
    out[k] = num(v?.[k]);
    if (out[k] === null || out[k] < 0) return null;
  }
  return out;
}

export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function shiftDate(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days, 12));
}

/** Mifflin-St Jeor razy styl życia BEZ treningów (treningi doliczane są osobno). */
export function estimateBase({ sex, weight, height, age, lifestyle }) {
  const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === 'k' ? -161 : 5);
  return Math.round((bmr * lifestyle) / 10) * 10;
}

/** Suma kalorii z treningów, które mają być liczone. */
export function activityKcal(activities, excluded, pct) {
  const sum = (activities || [])
    .filter((a) => !excluded?.[a.id])
    .reduce((acc, a) => acc + (a.kcal || 0), 0);
  return (sum * pct) / 100;
}

/**
 * Białko i tłuszcz mają stały limit na kg masy ciała, a węglowodany dostają całą resztę.
 * Dzięki temu kalorie z treningu idą w 100% w węgle.
 */
export function targets(settings, trainingKcal = 0) {
  const protein = settings.weight * settings.proteinPerKg;
  const fat = settings.weight * settings.fatPerKg;
  const fixed = protein * 4 + fat * 9;
  const rest = settings.baseKcal + (settings.adjustKcal || 0);
  const kcal = rest + trainingKcal;
  const carbs = Math.max(0, (kcal - fixed) / 4);
  const restCarbs = Math.max(0, (rest - fixed) / 4);
  return { kcal, protein, fat, carbs, trainingCarbs: carbs - restCarbs, tooLow: kcal < fixed };
}

export const ZERO = { kcal: 0, protein: 0, fat: 0, carbs: 0 };

/** Wartości wpisu: z gramatury i danych na 100 g albo podane za całą porcję. */
export function entryValues(e) {
  if (e.total) return { ...ZERO, ...e.total };
  const k = e.grams / 100;
  return {
    kcal: e.per100.kcal * k,
    protein: e.per100.protein * k,
    fat: e.per100.fat * k,
    carbs: e.per100.carbs * k,
  };
}

export function sumEntries(entries) {
  return (entries || []).map(entryValues).reduce((a, v) => ({
    kcal: a.kcal + v.kcal,
    protein: a.protein + v.protein,
    fat: a.fat + v.fat,
    carbs: a.carbs + v.carbs,
  }), ZERO);
}

// --- tydzień --------------------------------------------------------------

/** Poniedziałek tygodnia, w którym jest podany dzień. */
export function weekStart(key) {
  const [y, m, d] = key.split('-').map(Number);
  return shiftDate(key, -((new Date(y, m - 1, d, 12).getDay() + 6) % 7));
}

/** Siedem dni od poniedziałku. Bez ustawionej wagi i kalorii `target` to null. */
export function weekDays({ settings, diary, activities, excluded }, start) {
  const ready = settings.weight > 0 && settings.baseKcal > 0;
  return Array.from({ length: 7 }, (_, i) => {
    const key = shiftDate(start, i);
    const training = activityKcal(activities[key], excluded, settings.activityPct);
    return {
      key,
      logged: !!diary[key]?.length,
      eaten: sumEntries(diary[key]),
      training,
      workouts: (activities[key] || []).filter((a) => a.kcal > 0 && !excluded[a.id]).length,
      target: ready ? targets(settings, training) : null,
    };
  });
}

/**
 * Średnie z zakończonych dni, które mają wpisy. Dzisiejszy, jeszcze niepełny dzień
 * i dni bez wpisów zaniżałyby wynik. Treningi są sumą z całego tygodnia.
 */
export function weekSummary(days, today) {
  const full = days.filter((d) => d.logged && d.key < today);
  const mean = (pick) => Object.fromEntries(Object.keys(ZERO)
    .map((k) => [k, full.reduce((sum, d) => sum + pick(d)[k], 0) / full.length]));
  const sum = (k) => days.reduce((acc, d) => acc + d[k], 0);
  const eaten = full.length ? mean((d) => d.eaten) : null;
  const target = full.length && full.every((d) => d.target) ? mean((d) => d.target) : null;
  return {
    count: full.length,
    eaten,
    target,
    balance: target ? (eaten.kcal - target.kcal) * full.length : null,
    training: sum('training'),
    workouts: sum('workouts'),
  };
}

// --- wysyłka sum dnia -----------------------------------------------------

/**
 * Sumy jednego dnia do wysłania albo null, gdy nie ma czego wysłać.
 * `clear` oznacza dzień, z którego usunięto wszystkie wpisy już po wysłaniu.
 */
export function dayRecord({ diary, weights }, link, day) {
  const record = { day };
  const before = link.sent[day]; // pusty tekst: dzień z kopii, nie wiadomo, co wysłano
  if (diary[day]?.length) {
    const v = sumEntries(diary[day]);
    record.eaten = { kcal: Math.round(v.kcal), protein: round1(v.protein), fat: round1(v.fat), carbs: round1(v.carbs) };
  } else if (before === '' ? link.queue[day] : /"(eaten|clear)"/.test(before)) {
    record.clear = true;
  }
  if (weights[day] > 0) record.weight = weights[day];
  return Object.keys(record).length > 1 ? record : null;
}

/**
 * Dni, które różnią się od ostatnio wysłanych. Automatycznie idą tylko dni zmienione
 * w aplikacji (`queue`), a z `all` także starsze. Zaplanowane na przyszłość czekają.
 */
export function unsentRecords(state, link, today, all) {
  const keys = all ? [...Object.keys(state.diary), ...Object.keys(state.weights), ...Object.keys(link.queue)] : Object.keys(link.queue);
  return [...new Set(keys)].filter((d) => d <= today).sort()
    .map((d) => dayRecord(state, link, d))
    .filter((r) => r && link.sent[r.day] !== JSON.stringify(r));
}

// --- posiłki z rozmowy ----------------------------------------------------

/**
 * Dopisuje do dziennika posiłki z `mealsFromNotes`. Każdy wchodzi raz, a ponownie tylko z wyższym `rev`,
 * czyli po poprawce w rozmowie. Wpis usunięty w aplikacji nie wraca. Zwraca zmienione dni i nazwy.
 */
export function applyMeals({ diary, inbox }, meals, newId) {
  const days = new Set();
  const names = [];
  for (const { day, id, rev, removed, meal, name, values, grams } of meals) {
    const known = Object.hasOwn(inbox, id);
    if (known && inbox[id] >= rev) continue;
    inbox[id] = rev;
    const list = diary[day] || [];
    const entry = list.find((e) => e.from === id);
    if (removed ? !entry : known && !entry) continue;
    days.add(day);
    if (removed) {
      list.splice(list.indexOf(entry), 1);
      if (!list.length) delete diary[day];
      continue;
    }
    names.push(name);
    // Z gramaturą ilość da się potem poprawić w aplikacji, a kalorie i makro przeliczą się same.
    const food = grams > 0
      ? { grams, per100: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, (v / grams) * 100])), productId: '' }
      : { total: values };
    if (entry) {
      // Ten sam obiekt, bo może być właśnie otwarty w oknie edycji.
      for (const k of ['total', 'per100', 'grams', 'measure', 'productId']) delete entry[k];
      Object.assign(entry, { meal, name, ...food });
    } else (diary[day] ||= []).push({ id: newId(), from: id, meal, name, ...food });
  }
  return { days: [...days], names };
}

// --- suplementy -----------------------------------------------------------

/** Bez wielkich liter i polskich znaków, żeby „jablko” znalazło „Jabłko”. */
export const plain = (s) => s.toLocaleLowerCase('pl').replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');

// Tłuste ryby według British Heart Foundation. Tuńczyk celowo się nie liczy.
const OILY_FISH = /(^|[^\p{L}])(losos|makrel|sledz(?!ion)|sardyn|sardel|anchois|szprot|pstrag|wegorz|salmon|mackerel|herring|trout)/u;

export const isOilyFish = (name) => OILY_FISH.test(plain(String(name ?? '')));

/**
 * Suplementy do pokazania w danym dniu: włączone oraz te, które wtedy odhaczono, choć dziś są wyłączone.
 * `eaten` to nazwa tłustej ryby z dziennika. Zaliczenie rybą ('fish') przestaje działać, gdy ryba zniknie z dnia.
 */
export function supplementDay({ supplements, taken, diary }, day) {
  const found = (diary[day] || []).find((e) => isOilyFish(e.name))?.name ?? null;
  return supplements.map((s) => {
    const eaten = s.fish ? found : null;
    const mark = taken[day]?.[s.id];
    const byFish = mark === 'fish' && !!eaten;
    return { ...s, eaten, byFish, done: mark === true || byFish };
  }).filter((s) => s.active || s.done);
}

/** Czy kalorie z grubsza zgadzają się z makro (błonnik, alkohol i słodziki dają odchyłki). */
export function looksWrong(v) {
  const fromMacros = v.protein * 4 + v.carbs * 4 + v.fat * 9;
  if (v.protein + v.fat + v.carbs > 105 || v.kcal > 930) return true;
  return Math.abs(fromMacros - v.kcal) > Math.max(30, v.kcal * 0.25);
}

export function validChecksum(digits) {
  const d = [...digits].map(Number);
  const check = d.pop();
  const sum = d.reverse().reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Numer produktu z kodu kreskowego albo kodu QR / DataMatrix.
 * QR na opakowaniu zwykle prowadzi na stronę reklamową; numer produktu
 * mają tylko kody w standardzie GS1 (np. https://id.gs1.org/01/05900512300108).
 */
export function parseCode(text) {
  const t = String(text ?? '').trim();
  const compact = t.replace(/[\s-]/g, '');
  let code = null;
  if (/^\d+$/.test(compact) && [8, 12, 13, 14].includes(compact.length)) code = compact;
  else {
    const m = t.match(/\/01\/(\d{8,14})(?!\d)/) || t.match(/^\(01\)(\d{14})/)
      || t.match(/^(?:\]d2|\]Q3|\u001d)?01(\d{14})/);
    if (m) code = m[1];
  }
  if (!code || !validChecksum(code)) return null;
  if (code.length === 14 && code.startsWith('000000')) return code.slice(6);
  if (code.length === 14 && code.startsWith('0')) return code.slice(1);
  if (code.length === 12) return `0${code}`;
  return code;
}

/**
 * Zapytanie do wyszukiwarki produktów: same słowa i liczby, małymi literami.
 * Wyszukiwarka czyta składnię Lucene, więc dwukropek, cudzysłów czy „OR” zmieniłyby sens pytania.
 */
export const searchWords = (text) => String(text ?? '').toLocaleLowerCase('pl')
  .replace(/(?<!\d)[.,]|[.,](?!\d)|[^\p{L}\p{M}\p{N}.,]/gu, ' ').trim().split(/\s+/).slice(0, 8).join(' ');

/**
 * Każde słowo musi być w nazwie albo być marką, a produkty sprzedawane w Polsce idą na początek.
 * Marki są w bazie zapisane jako „xx:Piątnica” i porównywane co do wielkości liter, stąd trzy warianty.
 */
export function searchQuery(text) {
  const upper = (w) => w.toLocaleUpperCase('pl');
  const all = searchWords(text).split(' ').map((w) => {
    const brands = [w, upper(w[0]) + w.slice(1), upper(w)].map((b) => `"xx:${b}"`);
    return `(${w} OR brands:(${brands.join(' OR ')}))`;
  }).join(' AND ');
  return `(${all}) OR ((${all}) AND countries:"en:poland")^50`;
}

// --- miary (kromka, sztuka, opakowanie…) ----------------------------------

// Nazwy porcji spotykane w Open Food Facts. Klucz to początek słowa.
const UNIT_WORDS = [
  [/^(krom|slice of bread)/, 'kromka'], [/^(plast|slice|scheibe|tranche)/, 'plaster'],
  [/^(kost|cube|square|carr|riegelst)/, 'kostka'], [/^(szt|piece|pcs?$|st(ü|u)ck|unit|biscuit|cookie|ciast|wrap|tortill|bun|roll|buł)/, 'sztuka'],
  [/^(baton|bar$|bars$|riegel)/, 'baton'], [/^(łyżecz|teaspoon|tsp)/, 'łyżeczka'], [/^(łyż|tablespoon|tbsp)/, 'łyżka'],
  [/^(szklan|glass|cup)/, 'szklanka'], [/^(butel|bottle)/, 'butelka'], [/^(pusz|can$)/, 'puszka'], [/^(garś|handful)/, 'garść'],
];

const round1 = (n) => Math.round(n * 10) / 10;

/** "7 Pieces (29 g)" i 29 → sztuka 4,1 g. Bez rozpoznanego słowa → porcja 29 g. */
export function servingMeasure(text, grams) {
  if (!(grams > 0) || grams > 2000) return null;
  const m = String(text ?? '').toLocaleLowerCase('pl').trim()
    .match(/^(\d+(?:[.,]\d+)?)?\s*([\p{L}][\p{L} ]*)/u);
  const name = m && UNIT_WORDS.find(([re]) => re.test(m[2]))?.[1];
  const count = m?.[1] ? num(m[1]) : 1;
  if (name && count > 0) return { name, grams: round1(grams / count) };
  // "Porcja 100 g" nic nie wnosi, bo i tak można wpisać gramy.
  return grams === 100 ? null : { name: 'porcja', grams: round1(grams) };
}

/** Lista miar bez powtórzeń nazw; późniejsze (własne) zastępują wcześniejsze. */
export function mergeMeasures(...lists) {
  const byName = new Map();
  for (const m of lists.flat()) if (m && m.name && m.grams > 0) byName.set(m.name, m);
  return [...byName.values()];
}

/** Ilość z pola: "1,5", "1/2", "½", "1 ½". */
export function amount(text) {
  const t = String(text ?? '').trim().replace('½', ' 1/2').replace('¼', ' 1/4').replace('¾', ' 3/4').trim();
  const m = t.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/);
  if (m) return Number(m[3]) ? Number(m[1] || 0) + Number(m[2]) / Number(m[3]) : null;
  return num(t);
}

/** Miara całego opakowania. W polu podaje się ją w procentach, a w danych zostaje część całości: 40% to amount 0.4. */
export const PACK = 'opakowanie';

/** Część opakowania z pola procentów: "40" i "40%" to 0.4, a ułamek "1/2" to pół opakowania. */
export function packShare(text) {
  const t = String(text ?? '').replace('%', '');
  const n = amount(t);
  return n === null || /[/½¼¾]/.test(t) ? n : n / 100;
}

/** Numer wydania z treści js/version.js albo null, gdy to coś innego (np. strona logowania do Wi-Fi). */
export const versionIn = (text) => /\bVERSION = '([^']+)'/.exec(text)?.[1] ?? null;
