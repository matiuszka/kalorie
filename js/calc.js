// Czyste obliczenia, bez DOM i bez sieci. Testy: tests/index.html

/** Liczba z pola tekstowego; przyjmuje polski przecinek. Puste lub błędne = null. */
export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return null;
  return Number(s);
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
