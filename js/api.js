import { num, macros, servingMeasure, mergeMeasures, PACK, searchQuery } from './calc.js';

async function get(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal, credentials: 'omit' });
  } catch {
    throw new Error(navigator.onLine === false ? 'Brak internetu.' : 'Serwer nie odpowiada. Spróbuj ponownie.');
  } finally {
    clearTimeout(timer);
  }
}

/** Zwraca produkt albo null, gdy bazy nie ma. Brakujące wartości mają null. */
export async function findProduct(code) {
  // product_quantity przychodzi tylko razem z quantity, z którego baza je wylicza.
  const fields = 'product_name,product_name_pl,brands,nutriments,serving_size,serving_quantity,quantity,product_quantity,product_quantity_unit';
  const res = await get(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Baza produktów zwróciła błąd ${res.status}.`);
  const data = await res.json();
  if (!data.product || data.status === 0) return null;
  return fromOpenFoodFacts(code, data.product);
}

/**
 * Szuka produktów po nazwie i marce. Wyniki służą tylko do wyboru: pełne dane pobiera potem findProduct.
 * Baza zabrania szukania przy każdej literze, więc wołaj to dopiero po naciśnięciu przycisku.
 */
export async function searchProducts(text) {
  const res = await get('https://search.openfoodfacts.org/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      q: searchQuery(text), langs: ['pl', 'en'], page_size: 30, boost_phrase: true,
      fields: ['code', 'product_name', 'product_name_pl', 'brands', 'quantity', 'nutriments'],
    }),
  });
  if (res.status === 429 || res.status === 503) throw new Error('Baza produktów jest teraz przeciążona. Spróbuj za minutę.');
  if (!res.ok) throw new Error(`Baza produktów zwróciła błąd ${res.status}.`);
  return fromSearch((await res.json()).hits);
}

/** Wyniki, które da się wybrać. Marki przychodzą tu jako lista z przedrostkiem języka, np. „xx:Piątnica”. */
export function fromSearch(hits) {
  return (hits || [])
    .filter((p) => /^\d+$/.test(p.code) && (p.product_name_pl || p.product_name))
    .map((p) => ({
      ...fromOpenFoodFacts(p.code, { ...p, brands: [p.brands || ''].flat().join(',').replace(/^[a-z]{2}:/, '') }), quantity: p.quantity || '',
    }));
}

export function fromOpenFoodFacts(code, p) {
  const n = p.nutriments || {};
  const val = (k) => {
    const v = num(n[k]);
    return v === null || v < 0 ? null : Math.round(v * 10) / 10;
  };
  const kj = val('energy-kj_100g') ?? val('energy_100g');
  return {
    id: code,
    name: p.product_name_pl || p.product_name || '',
    brand: (p.brands || '').split(',')[0].trim(),
    per100: {
      kcal: val('energy-kcal_100g') ?? (kj === null ? null : Math.round(kj / 4.184)),
      protein: val('proteins_100g'),
      fat: val('fat_100g'),
      carbs: val('carbohydrates_100g'),
    },
    measures: productMeasures(p),
  };
}

function productMeasures(p) {
  const pack = num(p.product_quantity);
  const packOk = pack > 0 && pack <= 5000 && ['g', 'ml', undefined, null, ''].includes(p.product_quantity_unit);
  return mergeMeasures(
    servingMeasure(p.serving_size, num(p.serving_quantity)),
    packOk ? { name: PACK, grams: Math.round(pack * 10) / 10 } : null,
  );
}

/** Aktywności z intervals.icu (te same co w Stravie). "0" oznacza właściciela klucza. */
export async function fetchActivities(key, oldest, newest) {
  const q = new URLSearchParams({
    oldest, newest: `${newest}T23:59:59`, fields: 'id,name,type,start_date_local,calories,source',
  });
  return groupActivities(await (await intervals(key, `activities?${q}`)).json());
}

/** Posiłki, które Claude zapisał z rozmowy jako notatki w kalendarzu (tools/posilki.py). */
export async function fetchMeals(key, oldest, newest) {
  const q = new URLSearchParams({ oldest, newest, category: 'NOTE', fields: 'id,start_date_local,description' });
  return mealsFromNotes(await (await intervals(key, `events?${q}`)).json());
}

/** Zwykłe notatki i uszkodzone pozycje są pomijane. */
export function mealsFromNotes(events) {
  return events.flatMap((e) => {
    const day = String(e.start_date_local || '').slice(0, 10);
    let list;
    try { list = JSON.parse(/^kalorie:(\[.*\])\s*$/m.exec(e.description || '')[1]); } catch { return []; }
    return list.map((m) => ({
      day, id: String(m?.id), rev: num(m?.rev), removed: !!m?.removed,
      meal: String(m?.meal ?? '').slice(0, 40), name: String(m?.name ?? '').trim().slice(0, 120),
      values: macros(m), grams: num(m?.grams),
    }));
  }).filter((m) => /^\d{4}-\d\d-\d\d$/.test(m.day) && /^[a-z0-9]{1,40}$/.test(m.id) && m.rev > 0
    && (m.removed || (m.meal && m.name && m.values)));
}

async function intervals(key, path, { headers, ...options } = {}) {
  let auth;
  try { auth = btoa(`API_KEY:${key}`); } catch { throw new Error('Klucz API ma niedozwolone znaki. Wklej go jeszcze raz.'); }
  const res = await get(`https://intervals.icu/api/v1/athlete/0/${path}`, {
    ...options, headers: { ...headers, Authorization: `Basic ${auth}` }, cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403) throw new Error('intervals.icu odrzuciło klucz API. Sprawdź go w ustawieniach.');
  if (!res.ok) throw new Error(`intervals.icu zwróciło błąd ${res.status}.`);
  return res;
}

/** Zapisuje sumy dni w intervals.icu. Zmieniają się tylko wysłane pola, reszta dnia zostaje. */
export async function sendWellness(key, records) {
  for (let i = 0; i < records.length; i += 100) {
    await intervals(key, 'wellness-bulk', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(records.slice(i, i + 100).map(toWellness)),
    });
  }
}

/** Według autora intervals.icu wartość -1 czyści pole; null jest pomijany. */
export function toWellness({ day, eaten, clear, weight }) {
  const v = clear ? { kcal: -1, protein: -1, fat: -1, carbs: -1 } : eaten;
  return {
    id: day,
    ...(v && { kcalConsumed: v.kcal, carbohydrates: v.carbs, protein: v.protein, fatTotal: v.fat }),
    ...(weight && { weight }),
  };
}

export function groupActivities(list) {
  const days = {};
  for (const a of list) {
    const day = String(a.start_date_local || '').slice(0, 10);
    if (!day) continue;
    (days[day] ||= []).push({ id: String(a.id), name: a.name || a.type || 'Aktywność', type: a.type || '', kcal: num(a.calories) });
  }
  return days;
}
