import {
  num, dateKey, shiftDate, estimateBase, activityKcal, targets, entryValues, sumEntries, looksWrong, parseCode,
} from './calc.js';
import { state, save, getKey, setKey, uid, exportJson, parseBackup, replaceState } from './store.js';
import { findProduct, fetchActivities } from './api.js';
import { loadReader, readImage, startCamera } from './scanner.js';

const MEALS = ['Śniadanie', 'Obiad', 'Kolacja', 'Przekąski', 'Na treningu'];
const MACROS = [['protein', 'Białko'], ['fat', 'Tłuszcz'], ['carbs', 'Węglowodany']];
const $ = (id) => document.getElementById(id);
const sheet = $('sheet');

let today = dateKey();
let day = today;
let syncing = false;
let syncError = '';
let lastAttempt = 0;
let camera = null;
let sheetId = 0; // rośnie przy każdej zmianie okna; chroni przed spóźnionymi odpowiedziami

// --- pomocnicze -----------------------------------------------------------

/** Buduje element. Tekst zawsze trafia do DOM jako tekst, nigdy jako HTML. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const fmt = (n, digits = 0) => Number(n).toLocaleString('pl-PL', { maximumFractionDigits: digits });
const field = (n) => (n === null || n === undefined ? '' : String(Math.round(n * 100) / 100).replace('.', ','));

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  // Okno modalne zasłania resztę strony, więc komunikat musi być w nim.
  (sheet.open ? sheet : document.body).append($('toast'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}

function persist() {
  if (save()) return true;
  toast('Nie udało się zapisać. Zrób kopię zapasową i zwolnij miejsce w telefonie.');
  return false;
}

function dayLabel(key) {
  if (key === today) return 'Dzisiaj';
  if (key === shiftDate(today, -1)) return 'Wczoraj';
  if (key === shiftDate(today, 1)) return 'Jutro';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'long' });
}

function defaultMeal() {
  const hour = new Date().getHours();
  if (hour < 11) return MEALS[0];
  if (hour < 17) return MEALS[1];
  return hour < 22 ? MEALS[2] : MEALS[3];
}

const configured = () => state.settings.weight > 0 && state.settings.baseKcal > 0;

// --- okna -----------------------------------------------------------------

function stopCamera() {
  camera?.stop();
  camera = null;
}

function openSheet(title, ...content) {
  stopCamera();
  sheetId += 1;
  document.body.append($('toast'));
  sheet.replaceChildren(
    h('div', { class: 'top' },
      h('button', { class: 'icon', type: 'button', 'aria-label': 'Zamknij', onclick: () => sheet.close() }, '×'),
      h('h1', {}, title)),
    ...content.filter(Boolean),
  );
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  return sheetId;
}

sheet.addEventListener('close', () => {
  // Zdarzenie przychodzi z opóźnieniem: w tym czasie mogło się już otworzyć nowe okno.
  if (sheet.open) return;
  stopCamera();
  sheetId += 1;
  document.body.append($('toast'));
  sheet.replaceChildren();
});

function textInput(label, name, value, { hint, decimal = true, ...rest } = {}) {
  const input = h('input', {
    name, value: value ?? '', autocomplete: 'off', type: 'text', inputMode: decimal ? 'decimal' : 'text', ...rest,
  });
  return h('label', {}, label, input, hint && h('span', { class: 'muted' }, hint));
}

const mealSelect = (value) => h('label', {}, 'Posiłek',
  h('select', { name: 'meal' }, MEALS.map((m) => h('option', { value: m, selected: m === value }, m))));

function form(onsubmit, ...children) {
  return h('form', {
    class: 'stack', noValidate: true,
    onsubmit: (e) => { e.preventDefault(); onsubmit(e.target.elements); },
  }, ...children);
}

function readMacros(f) {
  const v = {};
  for (const [key, label] of [['kcal', 'Kalorie'], ...MACROS]) {
    const raw = f[key].value.trim();
    v[key] = num(raw);
    if (v[key] === null || v[key] < 0) {
      f[key].focus();
      toast(raw ? `${label}: wpisz liczbę.` : `${label}: uzupełnij pole (może być 0).`);
      return null;
    }
  }
  return v;
}

const macroInputs = (v = {}) => h('div', { class: 'two' },
  textInput('Kalorie (kcal)', 'kcal', field(v.kcal)),
  textInput('Białko (g)', 'protein', field(v.protein)),
  textInput('Tłuszcz (g)', 'fat', field(v.fat)),
  textInput('Węglowodany (g)', 'carbs', field(v.carbs)));

// --- ekran główny ---------------------------------------------------------

function macroBar(key, label, eaten, target, trainingCarbs) {
  const over = key !== 'carbs' && eaten > target + 0.5;
  const left = target - eaten;
  return h('div', { class: `macro ${key}${over ? ' over' : ''}` },
    h('div', { class: 'row' },
      h('b', {}, label),
      h('span', { class: 'num' }, `${fmt(eaten)} / ${fmt(target)} g`)),
    h('progress', { max: Math.max(target, 1), value: Math.min(eaten, Math.max(target, 1)), 'aria-label': label }),
    h('p', { class: `note num ${over ? 'warn' : 'muted'}` },
      over ? `${fmt(-left)} g ponad limit` : left < -0.5 ? `${fmt(-left)} g ponad cel` : `zostało ${fmt(Math.max(0, left))} g`,
      key === 'carbs' && trainingCarbs >= 1 ? `. Trening dodał do celu ${fmt(trainingCarbs)} g` : ''));
}

function render() {
  const entries = state.diary[day] || [];
  const eaten = sumEntries(entries);
  const acts = state.activities[day] || [];
  const training = activityKcal(acts, state.excluded, state.settings.activityPct);
  const ready = configured();
  const t = ready ? targets(state.settings, training) : null;
  const left = ready ? t.kcal - eaten.kcal : 0;

  $('app').replaceChildren(
    h('header', { class: 'top' },
      h('button', { class: 'icon', 'aria-label': 'Poprzedni dzień', onclick: () => go(-1) }, '‹'),
      h('button', { class: 'day', 'aria-label': `${dayLabel(day)}. Wróć do dzisiaj`, onclick: () => { day = today; render(); } }, dayLabel(day)),
      h('button', { class: 'icon', 'aria-label': 'Następny dzień', onclick: () => go(1) }, '›'),
      h('button', { class: 'link', onclick: openSettings }, 'Ustawienia')),
    ready
      ? h('div', { class: 'hero' },
        h('p', { class: `big num${left < 0 ? ' over' : ''}` }, fmt(Math.abs(left))),
        h('p', {}, left < 0 ? 'kcal ponad cel' : 'kcal zostało'),
        h('p', { class: 'muted num sumline' },
          `Cel ${fmt(t.kcal)} = ${fmt(t.kcal - training)} + ${fmt(training)} z treningów. Zjedzone ${fmt(eaten.kcal)}.`))
      : h('div', { class: 'setup' },
        h('h2', {}, 'Ustaw swoje zapotrzebowanie'),
        h('p', {}, 'Podaj wagę, kalorie bez treningów oraz limity białka i tłuszczu. Na tej podstawie policzę węglowodany.'),
        h('button', { class: 'btn primary', onclick: openSettings }, 'Otwórz ustawienia')),
    ready
      ? h('div', { class: 'macros' },
        MACROS.map(([k, label]) => macroBar(k, label, eaten[k], t[k], t.trainingCarbs)),
        t.tooLow && h('p', { class: 'warn' }, 'Limity białka i tłuszczu przekraczają cały cel kalorii, więc na węglowodany nic nie zostaje. Obniż limity albo podnieś cel.'))
      : null,
    activitySection(acts),
    ...MEALS.map((m) => mealSection(m, entries.filter((e) => e.meal === m))),
    // Wpisy z posiłkiem spoza listy (np. ze starej kopii) nie mogą zniknąć z ekranu.
    ...[...new Set(entries.map((e) => e.meal))].filter((m) => !MEALS.includes(m))
      .map((m) => mealSection(m, entries.filter((e) => e.meal === m))),
  );
}

function go(days) {
  day = shiftDate(day, days);
  render();
}

function activitySection(acts) {
  const hasKey = !!getKey();
  const covered = day >= shiftDate(today, -14) && day <= today;
  let body;
  if (acts.length) {
    body = acts.map((a) => h('label', { class: `item${state.excluded[a.id] ? ' off' : ''}` },
      h('input', {
        type: 'checkbox', checked: a.kcal !== null && !state.excluded[a.id], disabled: a.kcal === null, 'aria-label': `Doliczaj: ${a.name}`,
        onchange: (e) => {
          if (e.target.checked) delete state.excluded[a.id]; else state.excluded[a.id] = true;
          persist();
          render();
        },
      }),
      h('span', { class: 'grow' }, a.name),
      h('span', { class: 'kcal num' }, a.kcal === null ? 'brak kcal' : `${fmt(a.kcal)} kcal`)));
  } else {
    const text = !hasKey ? 'Podłącz intervals.icu w ustawieniach, a treningi będą doliczać się same.'
      : !covered && day < today ? 'Brak zapisanych aktywności. Pobieram ostatnie 14 dni.'
        : syncing ? 'Pobieram aktywności…' : 'Brak aktywności tego dnia.';
    body = h('p', { class: 'empty muted' }, text);
  }
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, 'Treningi'),
      hasKey && h('button', { class: 'link', disabled: syncing, onclick: () => sync(true) }, syncing ? 'Pobieram…' : 'Odśwież')),
    h('div', { class: 'list' }, body),
    syncError && h('p', { class: 'warn' }, syncError));
}

function mealSection(meal, entries) {
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, meal),
      entries.length > 0 && h('span', { class: 'num sum' }, `${fmt(sumEntries(entries).kcal)} kcal`),
      MEALS.includes(meal) && h('button', { class: 'link', 'aria-label': `Dodaj: ${meal}`, onclick: () => openAdd(meal) }, 'Dodaj')),
    entries.length > 0 && h('div', { class: 'list' }, entries.map((e) => {
      const v = entryValues(e);
      return h('button', { class: 'item', onclick: () => openEntry(e) },
        h('span', { class: 'grow' }, e.name,
          h('span', { class: 'muted num' },
            `${e.total ? '' : `${fmt(e.grams, 1)} g, `}B ${fmt(v.protein)}, T ${fmt(v.fat)}, W ${fmt(v.carbs)}`)),
        h('span', { class: 'kcal num' }, `${fmt(v.kcal)} kcal`));
    })));
}

// --- treningi -------------------------------------------------------------

async function sync(manual = false) {
  const key = getKey();
  if (!key || syncing) return;
  if (!manual && Date.now() - lastAttempt < 5 * 60 * 1000) return;
  lastAttempt = Date.now();
  syncing = true;
  syncError = '';
  render();
  const oldest = shiftDate(today, -14);
  const newest = today;
  try {
    const days = await fetchActivities(key, oldest, newest);
    // Cały zakres jest zastępowany, więc usunięte aktywności też znikają.
    for (let d = oldest; d <= newest; d = shiftDate(d, 1)) {
      if (days[d]) state.activities[d] = days[d]; else delete state.activities[d];
    }
    state.lastSync = Date.now();
    persist();
  } catch (e) {
    syncError = e.message;
  }
  syncing = false;
  render();
}

// --- dodawanie jedzenia ---------------------------------------------------

function openAdd(meal = defaultMeal()) {
  const list = h('div', { class: 'list' });
  const show = (query) => {
    const words = query.toLocaleLowerCase('pl').split(/\s+/).filter(Boolean);
    const found = Object.values(state.products)
      .filter((p) => words.every((w) => `${p.name} ${p.brand}`.toLocaleLowerCase('pl').includes(w)))
      .sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 40);
    list.replaceChildren(...(found.length
      ? found.map((p) => h('button', { class: 'item', type: 'button', onclick: () => openPortion(p, meal) },
        h('span', { class: 'grow' }, p.name, p.brand && h('span', { class: 'muted' }, p.brand)),
        h('span', { class: 'num muted' }, `${fmt(p.per100.kcal)} kcal/100 g`)))
      : [h('p', { class: 'empty muted' }, words.length
        ? 'Nie masz takiego produktu. Wpisz go ręcznie albo zeskanuj kod.'
        : 'Tu pojawią się produkty, które zeskanujesz lub wpiszesz.')]));
  };
  show('');
  openSheet('Dodaj jedzenie', h('div', { class: 'stack' },
    h('div', { class: 'two' },
      h('button', { class: 'btn', onclick: () => openProductForm({}, meal) }, 'Wpisz ręcznie'),
      h('button', { class: 'btn primary', onclick: () => openScanner(meal) }, 'Skanuj kod')),
    textInput('Szukaj w moich produktach', 'q', '', { decimal: false, type: 'search', oninput: (e) => show(e.target.value) }),
    list));
}

function openPortion(product, meal = defaultMeal()) {
  const preview = h('div', { class: 'preview num' });
  const show = (grams) => {
    const v = entryValues({ per100: product.per100, grams: Math.max(0, num(grams) ?? 0) });
    preview.replaceChildren(...[['kcal', 'kcal'], ...MACROS].map(([k, label]) => h('div', {},
      h('b', {}, fmt(v[k], k === 'kcal' ? 0 : 1)), h('span', { class: 'muted' }, k === 'carbs' ? 'Węgle' : label))));
  };
  const start = field(product.grams || 100);
  show(start);
  openSheet(product.name, form((f) => {
    const grams = num(f.grams.value);
    if (!(grams > 0)) { f.grams.focus(); toast('Wpisz, ile gramów.'); return; }
    const saved = { ...product, grams, lastUsed: Date.now() };
    state.products[product.id] = saved;
    (state.diary[day] ||= []).push({
      id: uid(), meal: f.meal.value, name: product.name, grams, per100: product.per100, productId: product.id,
    });
    if (persist()) { sheet.close(); toast(`Dodano: ${product.name}`); }
    render();
  },
  product.brand && h('p', { class: 'muted' }, product.brand),
  preview,
  looksWrong(product.per100) && h('p', { class: 'warn' }, 'Kalorie nie zgadzają się z makroskładnikami. Porównaj dane z etykietą.'),
  h('div', { class: 'two' },
    textInput('Ile gramów (lub ml)', 'grams', start, { oninput: (e) => show(e.target.value), onfocus: (e) => e.target.select() }),
    mealSelect(meal)),
  h('button', { class: 'btn primary' }, day === today ? 'Dodaj' : `Dodaj (${dayLabel(day)})`),
  h('button', { class: 'link', type: 'button', onclick: () => openProductForm(product, meal) }, 'Popraw dane produktu')));
}

/** Nowy produkt (na 100 g, zapamiętany) albo jednorazowy wpis (za całą porcję). */
function openProductForm(product, meal = defaultMeal(), notice = '') {
  const known = !!product.id;
  const mode = h('label', {}, 'Wartości podaję',
    h('select', { name: 'mode', onchange: (e) => { mealRow.hidden = e.target.value === '100'; } },
      h('option', { value: '100' }, 'na 100 g (zapamiętaj produkt)'),
      h('option', { value: 'total' }, 'za całą porcję (jednorazowo)')));
  const mealRow = mealSelect(meal);
  mealRow.hidden = true;
  openSheet(known ? 'Dane produktu' : 'Wpisz ręcznie', form((f) => {
    const name = f.name.value.trim();
    if (!name) { f.name.focus(); toast('Wpisz nazwę.'); return; }
    const values = readMacros(f);
    if (!values) return;
    if (!known && f.mode.value === 'total') {
      (state.diary[day] ||= []).push({ id: uid(), meal: f.meal.value, name, total: values });
      if (persist()) { sheet.close(); toast(`Dodano: ${name}`); }
      render();
      return;
    }
    const sum = values.protein + values.fat + values.carbs;
    if (sum > 105) { toast('Makroskładniki przekraczają 100 g na 100 g produktu. Sprawdź wartości.'); return; }
    const saved = {
      id: product.id || `own-${uid()}`, name, brand: f.brand.value.trim(), per100: values,
      grams: product.grams || null, lastUsed: Date.now(),
    };
    state.products[saved.id] = saved;
    if (persist()) openPortion(saved, meal);
  },
  notice && h('p', {}, notice),
  known && /^\d+$/.test(product.id) && h('p', { class: 'muted num' }, `Kod ${product.id}`),
  textInput('Nazwa', 'name', product.name, { decimal: false }),
  !known && mode,
  textInput('Marka (opcjonalnie)', 'brand', product.brand, { decimal: false }),
  known && h('p', { class: 'muted' }, 'Wartości na 100 g lub 100 ml, przepisane z etykiety:'),
  macroInputs(product.per100),
  mealRow,
  h('button', { class: 'btn primary' }, 'Dalej'),
  state.products[product.id] && h('button', {
    class: 'btn danger', type: 'button', onclick: () => {
      delete state.products[product.id];
      if (persist()) { openAdd(meal); toast('Usunięto z moich produktów. Wpisy w dzienniku zostały.'); }
    },
  }, 'Usuń z moich produktów')));
}

async function lookUp(code, meal) {
  if (state.products[code]) { openPortion(state.products[code], meal); return; }
  const id = openSheet('Szukam produktu', h('p', { class: 'muted num' }, `Kod ${code}`));
  try {
    const p = await findProduct(code);
    if (id !== sheetId) return;
    if (!p) {
      openProductForm({ id: code }, meal, 'Tego produktu nie ma w bazie. Przepisz dane z etykiety, a następnym razem skan go rozpozna.');
    } else if (!p.name || Object.values(p.per100).some((v) => v === null)) {
      openProductForm(p, meal, 'Baza ma tylko część danych. Uzupełnij brakujące pola z etykiety.');
    } else openPortion(p, meal);
  } catch (e) {
    if (id !== sheetId) return;
    openSheet('Nie udało się sprawdzić kodu', h('div', { class: 'stack' },
      h('p', {}, e.message),
      h('button', { class: 'btn primary', onclick: () => lookUp(code, meal) }, 'Spróbuj ponownie'),
      h('button', { class: 'btn', onclick: () => openProductForm({ id: code }, meal) }, 'Wpisz dane ręcznie')));
  }
}

async function openScanner(meal = defaultMeal()) {
  const status = h('p', { class: 'muted', role: 'status' }, 'Uruchamiam kamerę…');
  const video = h('video', { muted: true, autoplay: true });
  video.setAttribute('playsinline', '');
  const torchSlot = h('div', {});
  let done = false;
  const handle = (texts) => {
    if (done) return;
    const code = texts.map(parseCode).find(Boolean);
    if (!code) {
      status.textContent = 'Ten kod nie zawiera numeru produktu. Zeskanuj kod kreskowy z opakowania.';
      return;
    }
    done = true;
    navigator.vibrate?.(60);
    lookUp(code, meal);
  };
  const id = openSheet('Skanuj kod', h('div', { class: 'stack' },
    h('div', { class: 'camera' }, video),
    status, torchSlot,
    h('form', {
      class: 'two', onsubmit: (e) => {
        e.preventDefault();
        const code = parseCode(e.target.elements.code.value);
        if (code) lookUp(code, meal); else toast('Ten numer jest niepełny lub ma literówkę.');
      },
    }, textInput('Albo wpisz numer kodu', 'code', '', { inputMode: 'numeric' }), h('button', { class: 'btn' }, 'Szukaj')),
    h('label', { class: 'btn file' }, 'Wczytaj kod ze zdjęcia', h('input', {
      type: 'file', accept: 'image/*', onchange: async (e) => {
        const [file] = e.target.files;
        e.target.value = '';
        if (!file) return;
        status.textContent = 'Czytam zdjęcie…';
        try {
          const texts = await readImage(file);
          if (id !== sheetId) return;
          if (texts.length) handle(texts); else status.textContent = 'Nie widzę kodu na tym zdjęciu.';
        } catch (err) { status.textContent = err.message; }
      },
    }))));
  try {
    const cam = await startCamera(video, handle, (e) => { status.textContent = e.message; });
    if (id !== sheetId) { cam.stop(); return; }
    camera = cam;
    if (status.textContent === 'Uruchamiam kamerę…') status.textContent = 'Umieść kod kreskowy lub QR w ramce.';
    if (cam.torch) {
      let on = false;
      torchSlot.append(h('button', {
        class: 'btn', onclick: async (e) => {
          try { await cam.torch(!on); on = !on; e.target.textContent = on ? 'Wyłącz latarkę' : 'Włącz latarkę'; } catch { toast('Latarka jest niedostępna.'); }
        },
      }, 'Włącz latarkę'));
    }
  } catch (e) {
    if (id === sheetId) status.textContent = e.message;
  }
}

function openEntry(entry) {
  const list = state.diary[day];
  openSheet(entry.name, form((f) => {
    if (entry.total) {
      const v = readMacros(f);
      if (!v) return;
      entry.total = v;
    } else {
      const grams = num(f.grams.value);
      if (!(grams > 0)) { f.grams.focus(); toast('Wpisz, ile gramów.'); return; }
      entry.grams = grams;
    }
    entry.meal = f.meal.value;
    if (persist()) sheet.close();
    render();
  },
  entry.total ? macroInputs(entry.total) : textInput('Ile gramów (lub ml)', 'grams', field(entry.grams)),
  mealSelect(entry.meal),
  h('button', { class: 'btn primary' }, 'Zapisz'),
  h('button', {
    class: 'btn danger', type: 'button', onclick: () => {
      list.splice(list.indexOf(entry), 1);
      if (!list.length) delete state.diary[day];
      if (persist()) sheet.close();
      render();
    },
  }, 'Usuń z dziennika')));
}

// --- ustawienia -----------------------------------------------------------

function openSettings() {
  const s = state.settings;
  const summary = h('p', { class: 'num' });
  const read = (f) => ({
    weight: num(f.weight.value), baseKcal: num(f.baseKcal.value), adjustKcal: num(f.adjustKcal.value || '0'),
    proteinPerKg: num(f.proteinPerKg.value), fatPerKg: num(f.fatPerKg.value), activityPct: num(f.activityPct.value),
  });
  const valid = (v) => v.weight > 0 && v.baseKcal > 0 && v.adjustKcal !== null
    && v.proteinPerKg !== null && v.proteinPerKg >= 0 && v.fatPerKg !== null && v.fatPerKg >= 0
    && v.activityPct !== null && v.activityPct >= 0 && v.activityPct <= 100;
  const update = () => {
    const v = read(el.elements);
    if (!valid(v)) { summary.textContent = 'Uzupełnij wagę i kalorie, a pokażę podział na makro.'; return; }
    const t = targets(v);
    summary.textContent = `Dzień bez treningu: ${fmt(t.kcal)} kcal, białko ${fmt(t.protein)} g, tłuszcz ${fmt(t.fat)} g, węglowodany ${fmt(t.carbs)} g. `
      + `Każde 100 kcal z treningu to do +${fmt((v.activityPct / 100) * 25)} g węglowodanów.`;
  };
  const el = form((f) => {
    const v = read(f);
    if (!valid(v)) { toast('Sprawdź wagę, kalorie, limity i procent (0–100).'); return; }
    Object.assign(s, v);
    const key = f.apiKey.value.trim();
    if (key) { setKey(key); lastAttempt = 0; }
    if (persist()) { sheet.close(); toast('Zapisano ustawienia.'); }
    render();
    sync();
  },
  textInput('Waga (kg)', 'weight', field(s.weight), { oninput: () => update() }),
  textInput('Kalorie na dzień bez treningu', 'baseKcal', field(s.baseKcal), { hint: 'Nie wliczaj tu treningów, bo dodają się same.', oninput: () => update() }),
  h('details', {}, h('summary', { class: 'link' }, 'Nie wiem ile, policz'),
    h('div', { class: 'stack' },
      h('div', { class: 'two' },
        h('label', {}, 'Płeć (do wzoru)', h('select', { name: 'sex' }, h('option', { value: 'm' }, 'Mężczyzna'), h('option', { value: 'k' }, 'Kobieta'))),
        textInput('Wiek', 'age', ''), textInput('Wzrost (cm)', 'height', ''),
        h('label', {}, 'Dzień poza treningiem', h('select', { name: 'lifestyle' },
          h('option', { value: '1.2' }, 'Głównie siedzę'), h('option', { value: '1.35' }, 'Trochę chodzę'), h('option', { value: '1.5' }, 'Pracuję fizycznie')))),
      h('button', {
        class: 'btn', type: 'button', onclick: () => {
          const f = el.elements;
          const [weight, age, height] = [f.weight, f.age, f.height].map((i) => num(i.value));
          if (!(weight > 0 && age > 0 && height > 0)) { toast('Podaj wagę, wiek i wzrost.'); return; }
          f.baseKcal.value = estimateBase({ sex: f.sex.value, weight, age, height, lifestyle: Number(f.lifestyle.value) });
          update();
        },
      }, 'Policz'),
      h('p', { class: 'muted' }, 'To szacunek ze wzoru Mifflina-St Jeora. Popraw go, gdy zobaczysz, jak zmienia się waga.'))),
  textInput('Korekta kalorii', 'adjustKcal', field(s.adjustKcal), { decimal: false, hint: 'Np. -300, gdy chcesz schudnąć. 0 bez zmian.', oninput: () => update() }),
  h('div', { class: 'two' },
    textInput('Limit białka (g/kg)', 'proteinPerKg', field(s.proteinPerKg), { oninput: () => update() }),
    textInput('Limit tłuszczu (g/kg)', 'fatPerKg', field(s.fatPerKg), { oninput: () => update() })),
  summary,
  h('fieldset', {}, h('legend', {}, 'Treningi z intervals.icu'),
    textInput('Klucz API', 'apiKey', '', {
      decimal: false, type: 'password', autocapitalize: 'off', spellcheck: false, placeholder: getKey() ? 'Zapisany. Wpisz nowy, aby zmienić' : '',
      hint: 'Znajdziesz go w intervals.icu: Settings, Developer Settings. Zostaje tylko w tym telefonie.',
    }),
    getKey() && h('button', {
      class: 'btn danger', type: 'button', onclick: () => { setKey(''); syncError = ''; openSettings(); render(); toast('Usunięto klucz.'); },
    }, 'Usuń zapisany klucz'),
    textInput('Ile kalorii z treningu doliczać (%)', 'activityPct', field(s.activityPct), { oninput: () => update() })),
  h('button', { class: 'btn primary' }, 'Zapisz ustawienia'));
  update();
  openSheet('Ustawienia', el, h('fieldset', {}, h('legend', {}, 'Kopia zapasowa'),
    h('p', { class: 'muted' }, 'Dziennik jest tylko w tym telefonie. Co jakiś czas zapisz kopię w Plikach. Klucz API do niej nie trafia.'),
    h('div', { class: 'two' },
      h('button', { class: 'btn', onclick: exportBackup }, 'Zapisz kopię'),
      h('label', { class: 'btn file' }, 'Wczytaj kopię', h('input', { type: 'file', accept: '.json,application/json', onchange: importBackup }))),
    h('p', { class: 'muted' }, 'Dane produktów: Open Food Facts, licencja ODbL.')));
}

async function exportBackup() {
  const name = `kalorie-kopia-${dateKey()}.json`;
  const file = new File([exportJson()], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function importBackup(e) {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  try {
    const next = parseBackup(await file.text());
    const days = Object.keys(next.diary).length;
    openSheet('Wczytać kopię?', h('div', { class: 'stack' },
      h('p', {}, `Kopia zastąpi wszystko, co jest teraz w aplikacji. Dni dziennika: ${days} w kopii, ${Object.keys(state.diary).length} teraz. Produkty: ${Object.keys(next.products).length} w kopii, ${Object.keys(state.products).length} teraz.`),
      h('button', {
        class: 'btn primary', onclick: () => {
          if (replaceState(next)) { sheet.close(); toast('Wczytano kopię.'); lastAttempt = 0; } else toast('Brak miejsca. Nic nie zmieniono.');
          render();
          sync();
        },
      }, 'Zastąp dane kopią'),
      h('button', { class: 'btn', onclick: () => sheet.close() }, 'Anuluj')));
  } catch (err) { toast(err.message); }
}

// --- start ----------------------------------------------------------------

$('manual').addEventListener('click', () => openAdd());
$('scan').addEventListener('click', () => openScanner());

function wake() {
  const now = dateKey();
  if (now !== today) {
    if (day === today) day = now;
    today = now;
    render();
  }
  sync();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wake();
  else if (camera) sheet.close(); // iOS i tak zatrzymuje kamerę w tle
});

render();
sync();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => setTimeout(() => loadReader().catch(() => {}), 1500)); // żeby skaner był gotowy także offline
}
