// Wszystkie dane są tylko w tym urządzeniu (localStorage).
import { num, macros } from './calc.js';

const KEY = 'kalorie:v1';
const SECRET = 'kalorie:intervals-key';

// Bez dawek, bo repo jest publiczne. Dawkę wpisuje się w aplikacji. `fish`: może go zastąpić tłusta ryba.
const SUPPLEMENTS = [['omega3', 'Omega 3'], ['kreatyna', 'Kreatyna'], ['beta-alanina', 'Beta-alanina'], ['kolagen', 'Kolagen'], ['ashwagandha', 'Ashwagandha']]
  .map(([id, name]) => ({ id, name, dose: '', active: true, fish: id === 'omega3' }));

const empty = () => ({
  version: 1,
  settings: { weight: null, baseKcal: null, adjustKcal: 0, proteinPerKg: 1.8, fatPerKg: 1, activityPct: 100, autoSend: 1 },
  diary: {},
  products: {},
  activities: {},
  excluded: {},
  weights: {}, // waga z dnia, w którym zmieniono ją w ustawieniach
  inbox: {}, // posiłki odebrane z rozmowy z Claude: id i numer ostatniej poprawki
  supplements: SUPPLEMENTS.map((s) => ({ ...s })),
  taken: {}, // odhaczone suplementy: dzień, id i true albo 'fish', gdy zastąpiła go ryba
  sync: {}, // stan wysyłki osobno dla każdego miejsca z backends.js
  lastSync: null,
});

const DAY = /^\d{4}-\d\d-\d\d$/;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return empty();
  const base = empty();
  const data = JSON.parse(raw);
  return { ...base, ...data, settings: { ...base.settings, ...data.settings } };
}

export let state = load();

/** Zwraca false, gdy telefon odmówił zapisu (np. brak miejsca). */
export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Stan wysyłki: co ostatnio poszło (`sent`), które dni zmieniono (`queue`) i kiedy się udało (`at`). */
export const linkOf = (id) => (state.sync[id] ||= { sent: {}, queue: {}, at: null });

export const getKey = () => localStorage.getItem(SECRET) || '';
export const setKey = (k) => (k ? localStorage.setItem(SECRET, k) : localStorage.removeItem(SECRET));

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Kopia zapasowa. Klucz intervals.icu celowo do niej nie trafia. */
export const exportJson = () => JSON.stringify({ app: 'kalorie', ...state }, null, 1);

const text = (v, max = 40) => String(v ?? '').trim().slice(0, max);

const measureList = (list) => (Array.isArray(list) ? list : [])
  .map((m) => ({ name: text(m?.name), grams: num(m?.grams), ...(m?.own ? { own: true } : {}) }))
  .filter((m) => m.name && m.grams > 0);

const usedMeasure = (m) => {
  const n = num(m?.amount);
  return isObj(m) && text(m.name) && n > 0 ? { name: text(m.name), amount: n } : undefined;
};

export function parseBackup(json) {
  let d;
  try { d = JSON.parse(json); } catch { throw new Error('To nie jest plik kopii zapasowej.'); }
  if (!isObj(d) || d.app !== 'kalorie' || d.version !== 1 || !isObj(d.diary)) {
    throw new Error('To nie jest kopia zapasowa tej aplikacji.');
  }
  const out = empty();
  for (const k of Object.keys(out.settings)) {
    const v = num(d.settings?.[k]);
    if (v !== null) out.settings[k] = v;
  }
  for (const [day, list] of Object.entries(d.diary)) {
    if (!DAY.test(day) || !Array.isArray(list)) throw new Error('Kopia jest uszkodzona.');
    out.diary[day] = list.map((e) => {
      const total = macros(e?.total);
      const per100 = macros(e?.per100);
      const grams = num(e?.grams);
      if (!total && !(per100 && grams !== null)) throw new Error('Kopia jest uszkodzona.');
      const common = { id: uid(), meal: String(e.meal), name: String(e.name), ...(e.from ? { from: String(e.from) } : {}) };
      return total ? { ...common, total } : { ...common, per100, grams, productId: String(e.productId ?? ''), measure: usedMeasure(e.measure) };
    });
  }
  for (const [id, p] of Object.entries(isObj(d.products) ? d.products : {})) {
    const per100 = macros(p?.per100);
    if (!per100) continue;
    out.products[id] = {
      id, name: String(p.name), brand: String(p.brand ?? ''), per100,
      grams: num(p.grams), lastUsed: num(p.lastUsed) ?? 0, measure: usedMeasure(p.measure),
      // Brak pola oznacza produkt sprzed wprowadzenia miar: zostaną dociągnięte z bazy.
      ...(Array.isArray(p.measures) ? { measures: measureList(p.measures) } : {}),
    };
  }
  for (const [day, list] of Object.entries(isObj(d.activities) ? d.activities : {})) {
    if (!Array.isArray(list)) continue;
    out.activities[day] = list.map((a) => ({
      id: String(a.id), name: String(a.name), type: String(a.type), kcal: num(a.kcal),
    }));
  }
  if (isObj(d.excluded)) for (const id of Object.keys(d.excluded)) out.excluded[id] = true;
  for (const [day, kg] of Object.entries(isObj(d.weights) ? d.weights : {})) {
    if (DAY.test(day) && num(kg) > 0) out.weights[day] = num(kg);
  }
  for (const [id, rev] of Object.entries(isObj(d.inbox) ? d.inbox : {})) if (num(rev) > 0) out.inbox[id] = num(rev);
  // Brak pola oznacza kopię sprzed suplementów, a pusta lista to wybór użytkownika.
  if (Array.isArray(d.supplements)) {
    out.supplements = d.supplements.filter((s) => text(s?.id) && text(s?.name))
      .map((s) => ({ id: text(s.id), name: text(s.name), dose: text(s.dose), active: s.active !== false, fish: s.fish === true }));
  }
  for (const [day, marks] of Object.entries(isObj(d.taken) ? d.taken : {})) {
    const list = Object.entries(isObj(marks) ? marks : {}).filter(([, v]) => v === true || v === 'fish');
    if (DAY.test(day) && list.length) out.taken[day] = Object.fromEntries(list);
  }
  // Nie wiadomo, co wysłano po zrobieniu kopii, więc każdy dzień liczy się jako niewysłany.
  for (const [id, link] of Object.entries(isObj(d.sync) ? d.sync : {})) {
    const days = (o) => Object.keys(isObj(o) ? o : {}).filter((day) => DAY.test(day));
    out.sync[id] = {
      sent: Object.fromEntries(days(link?.sent).map((day) => [day, ''])),
      queue: Object.fromEntries(days(link?.queue).map((day) => [day, true])),
      at: null,
    };
  }
  return out;
}

export function replaceState(next) {
  const previous = state;
  state = next;
  if (save()) return true;
  state = previous;
  return false;
}
