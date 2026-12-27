// Wszystkie dane są tylko w tym urządzeniu (localStorage).
import { num } from './calc.js';

const KEY = 'kalorie:v1';
const SECRET = 'kalorie:intervals-key';

const empty = () => ({
  version: 1,
  settings: { weight: null, baseKcal: null, adjustKcal: 0, proteinPerKg: 1.8, fatPerKg: 1, activityPct: 100 },
  diary: {},
  products: {},
  activities: {},
  excluded: {},
  lastSync: null,
});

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

export const getKey = () => localStorage.getItem(SECRET) || '';
export const setKey = (k) => (k ? localStorage.setItem(SECRET, k) : localStorage.removeItem(SECRET));

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Kopia zapasowa. Klucz intervals.icu celowo do niej nie trafia. */
export const exportJson = () => JSON.stringify({ app: 'kalorie', ...state }, null, 1);

const macros = (v) => {
  if (!isObj(v)) return null;
  const out = {};
  for (const k of ['kcal', 'protein', 'fat', 'carbs']) {
    out[k] = num(v[k]);
    if (out[k] === null || out[k] < 0) return null;
  }
  return out;
};

export function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('To nie jest plik kopii zapasowej.'); }
  if (!isObj(d) || d.app !== 'kalorie' || d.version !== 1 || !isObj(d.diary)) {
    throw new Error('To nie jest kopia zapasowa tej aplikacji.');
  }
  const out = empty();
  for (const k of Object.keys(out.settings)) {
    const v = num(d.settings?.[k]);
    if (v !== null) out.settings[k] = v;
  }
  for (const [day, list] of Object.entries(d.diary)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(list)) throw new Error('Kopia jest uszkodzona.');
    out.diary[day] = list.map((e) => {
      const total = macros(e?.total);
      const per100 = macros(e?.per100);
      const grams = num(e?.grams);
      if (!total && !(per100 && grams !== null)) throw new Error('Kopia jest uszkodzona.');
      const common = { id: uid(), meal: String(e.meal), name: String(e.name) };
      return total ? { ...common, total } : { ...common, per100, grams, productId: String(e.productId ?? '') };
    });
  }
  for (const [id, p] of Object.entries(isObj(d.products) ? d.products : {})) {
    const per100 = macros(p?.per100);
    if (!per100) continue;
    out.products[id] = {
      id, name: String(p.name), brand: String(p.brand ?? ''), per100,
      grams: num(p.grams), lastUsed: num(p.lastUsed) ?? 0,
    };
  }
  for (const [day, list] of Object.entries(isObj(d.activities) ? d.activities : {})) {
    if (!Array.isArray(list)) continue;
    out.activities[day] = list.map((a) => ({
      id: String(a.id), name: String(a.name), type: String(a.type), kcal: num(a.kcal),
    }));
  }
  if (isObj(d.excluded)) for (const id of Object.keys(d.excluded)) out.excluded[id] = true;
  return out;
}

export function replaceState(next) {
  const previous = state;
  state = next;
  if (save()) return true;
  state = previous;
  return false;
}
