import { num, servingMeasure, mergeMeasures } from './calc.js';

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
    packOk ? { name: 'opakowanie', grams: Math.round(pack * 10) / 10 } : null,
  );
}

/** Aktywności z intervals.icu (te same co w Stravie). "0" oznacza właściciela klucza. */
export async function fetchActivities(key, oldest, newest) {
  const q = new URLSearchParams({
    oldest, newest: `${newest}T23:59:59`, fields: 'id,name,type,start_date_local,calories,source',
  });
  const res = await get(`https://intervals.icu/api/v1/athlete/0/activities?${q}`, {
    headers: { Authorization: `Basic ${btoa(`API_KEY:${key}`)}` },
    cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403) throw new Error('intervals.icu odrzuciło klucz API. Sprawdź go w ustawieniach.');
  if (!res.ok) throw new Error(`intervals.icu zwróciło błąd ${res.status}.`);
  return groupActivities(await res.json());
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
