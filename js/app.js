import {
  num, dateKey, shiftDate, estimateBase, activityKcal, targets, entryValues, sumEntries, looksWrong, parseCode,
  mergeMeasures, amount, weekStart, weekDays, weekSummary, unsentRecords, versionIn,
  PACK, packShare, searchWords, applyMeals, plain, isOilyFish, supplementDay,
} from './calc.js';
import { state, save, getKey, setKey, uid, exportJson, parseBackup, replaceState, linkOf } from './store.js';
import { findProduct, searchProducts, fetchActivities, fetchMeals } from './api.js';
import { BACKENDS } from './backends.js';
import { FOODS } from './foods.js';
import { VERSION } from './version.js';
import { loadReader, readImage, startCamera } from './scanner.js';

const MEALS = ['Śniadanie', 'Obiad', 'Kolacja', 'Przekąski', 'Na treningu'];
const MACROS = [['protein', 'Białko'], ['fat', 'Tłuszcz'], ['carbs', 'Węglowodany']];
const $ = (id) => document.getElementById(id);
const sheet = $('sheet');

let today = dateKey();
let day = today;
let week = null; // poniedziałek oglądanego tygodnia albo null, gdy widać dzień
let syncing = false;
let syncError = '';
let receiving = false;
let receiveError = '';
let lastAttempt = 0;
const sending = new Set(); // id miejsc, do których właśnie wysyłamy
const sendErrors = {};
let newVersion = null; // numer wydania z serwera, gdy różni się od uruchomionego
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

/** Ikona z zestawu w index.html. Przycisk z samą ikoną musi mieć aria-label. */
function glyph(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const use = document.createElementNS(NS, 'use');
  svg.setAttribute('class', 'glyph');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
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

/** Zapis po zmianie wpisów, zwykle z oglądanego dnia: zmienione dni trafiają też do wysłania. */
function persistDiary(days = [day]) {
  for (const b of BACKENDS) for (const d of days) linkOf(b.id).queue[d] = true;
  const ok = persist();
  if (ok) sendChanged();
  return ok;
}

function dayLabel(key) {
  if (key === today) return 'Dzisiaj';
  if (key === shiftDate(today, -1)) return 'Wczoraj';
  if (key === shiftDate(today, 1)) return 'Jutro';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
}

function defaultMeal() {
  const hour = new Date().getHours();
  if (hour < 11) return MEALS[0];
  if (hour < 17) return MEALS[1];
  return hour < 22 ? MEALS[2] : MEALS[3];
}

function portionText({ grams, measure }) {
  if (!measure) return `${fmt(grams, 1)} g`;
  const part = measure.name === PACK && !Number.isInteger(measure.amount);
  return `${part ? `${fmt(measure.amount * 100, 1)}% opakowania` : `${fmt(measure.amount, 2)} × ${measure.name}`} (${fmt(grams)} g)`;
}

const packOf = (measures) => measures?.find((m) => m.name === PACK);

/** Produkt użytkownika albo z wbudowanej listy. */
const findKnown = (id) => state.products[id] || FOODS.find((p) => p.id === id);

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

const bar = (label, value, max) => h('progress', { max: Math.max(max, 1), value: Math.min(value, Math.max(max, 1)), 'aria-label': label });

/** Bez `note` pod paskiem jest to, ile zostało na dziś. */
function macroBar(key, label, eaten, target, trainingCarbs, note) {
  const over = key !== 'carbs' && eaten > target + 0.5;
  const left = target - eaten;
  return h('div', { class: `macro ${key}${over ? ' over' : ''}` },
    h('div', { class: 'row' },
      h('b', {}, label),
      h('span', { class: 'num' }, `${fmt(eaten)} / ${fmt(target)} g`)),
    bar(label, eaten, target),
    h('p', { class: `note num ${over ? 'warn' : 'muted'}` },
      over ? `${fmt(-left)} g ponad limit` : left < -0.5 ? `${fmt(-left)} g ponad cel` : note ?? `zostało ${fmt(Math.max(0, left))} g`,
      key === 'carbs' && trainingCarbs >= 1 ? `. Trening dodał do celu ${fmt(trainingCarbs)} g` : ''));
}

/** Przełącznik widoku i ustawienia, wspólne dla dnia i tygodnia. */
function viewBar() {
  const tab = (label, on, start) => h('button', {
    'aria-pressed': String(on), onclick: () => { if (!on) { week = start(); render(); scrollTo(0, 0); } },
  }, label);
  return h('div', { class: 'views' },
    h('div', { class: 'switch', role: 'group', 'aria-label': 'Widok' },
      tab('Dzień', !week, () => null), tab('Tydzień', !!week, () => weekStart(day))),
    h('button', { class: 'link', onclick: openSettings }, 'Ustawienia'));
}

function render() {
  // W tygodniu nie widać, do którego dnia trafiłby wpis, więc dodawanie jest tylko w widoku dnia.
  document.querySelector('.dock').hidden = !!week;
  if (week) renderWeek(); else renderDay();
}

const updateCard = () => newVersion && h('div', { class: 'update', role: 'status' },
  h('b', {}, 'Jest nowa wersja'),
  h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, 'Odśwież'));

function renderDay() {
  const entries = state.diary[day] || [];
  const eaten = sumEntries(entries);
  const acts = state.activities[day] || [];
  const training = activityKcal(acts, state.excluded, state.settings.activityPct);
  const ready = configured();
  const t = ready ? targets(state.settings, training) : null;
  const left = ready ? t.kcal - eaten.kcal : 0;

  $('app').replaceChildren(
    updateCard() || '',
    viewBar(),
    h('header', { class: 'top' },
      h('button', { class: 'icon', 'aria-label': 'Poprzedni dzień', onclick: () => go(-1) }, '‹'),
      h('button', { class: 'day', 'aria-label': `${dayLabel(day)}. Wróć do dzisiaj`, onclick: () => { day = today; render(); } }, dayLabel(day)),
      h('button', { class: 'icon', 'aria-label': 'Następny dzień', onclick: () => go(1) }, '›')),
    ready
      ? h('div', { class: 'hero' },
        h('p', { class: `big num${left < 0 ? ' over' : ''}` }, fmt(Math.abs(left))),
        h('p', {}, left < 0 ? 'kcal ponad cel' : 'kcal zostało'),
        h('p', { class: 'muted num sumline' },
          `Cel ${fmt(t.kcal)} = ${fmt(t.kcal - training)} + ${fmt(training)} z treningów. Zjedzone ${fmt(eaten.kcal)}.`))
      : setupCard(),
    ready
      ? h('div', { class: 'macros' },
        MACROS.map(([k, label]) => macroBar(k, label, eaten[k], t[k], t.trainingCarbs)),
        t.tooLow && h('p', { class: 'warn' }, 'Limity białka i tłuszczu przekraczają cały cel kalorii, więc na węglowodany nic nie zostaje. Obniż limity albo podnieś cel.'))
      : '', // replaceChildren wypisałoby null jako tekst
    activitySection(acts),
    ...MEALS.map((m) => mealSection(m, entries.filter((e) => e.meal === m))),
    // Wpisy z posiłkiem spoza listy (np. ze starej kopii) nie mogą zniknąć z ekranu.
    ...[...new Set(entries.map((e) => e.meal))].filter((m) => !MEALS.includes(m))
      .map((m) => mealSection(m, entries.filter((e) => e.meal === m))),
    supplementSection(),
    ...BACKENDS.filter((b) => b.ready()).map(sendSection),
  );
}

const setupCard = () => h('div', { class: 'setup' },
  h('h2', {}, 'Ustaw swoje zapotrzebowanie'),
  h('p', {}, 'Podaj wagę, kalorie bez treningów oraz limity białka i tłuszczu. Na tej podstawie policzę węglowodany.'),
  h('button', { class: 'btn primary', onclick: openSettings }, 'Otwórz ustawienia'));

function go(days) {
  day = shiftDate(day, days);
  render();
}

// --- tydzień --------------------------------------------------------------

function weekLabel(start) {
  if (start === weekStart(today)) return 'Ten tydzień';
  const date = (key, options) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('pl-PL', options);
  };
  const end = shiftDate(start, 6);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${Number(start.slice(8))}–${date(end, { day: 'numeric', month: 'long' })}`;
  const short = { day: 'numeric', month: 'short' };
  return `${date(start, short)} – ${date(end, short)}`;
}

function weekRow(d) {
  const [y, m, n] = d.key.split('-').map(Number);
  const name = d.key === today ? 'Dziś' : new Date(y, m - 1, n).toLocaleDateString('pl-PL', { weekday: 'short' });
  const over = d.target && d.eaten.kcal > d.target.kcal + 0.5;
  return h('button', { class: `item weekday${over ? ' over' : ''}`, onclick: () => { day = d.key; week = null; render(); scrollTo(0, 0); } },
    h('span', { class: 'date num' }, h('b', {}, name), h('span', { class: 'muted' }, `${n}.${String(m).padStart(2, '0')}`)),
    h('span', { class: 'grow' }, d.logged
      ? d.target && bar('Zjedzone kalorie względem celu', d.eaten.kcal, d.target.kcal)
      : h('span', { class: 'muted' }, d.key > today ? '' : 'Brak wpisów')),
    h('span', { class: 'kcal num' }, d.logged && `${fmt(d.eaten.kcal)} kcal`,
      d.target && h('span', { class: over ? 'warn' : 'muted' },
        over ? `${fmt(d.eaten.kcal - d.target.kcal)} ponad cel` : `cel ${fmt(d.target.kcal)}`)));
}

function renderWeek() {
  const days = weekDays(state, week);
  const s = weekSummary(days, today);
  const move = (n) => { week = shiftDate(week, n); render(); };
  const balance = s.target && (Math.abs(s.balance) < 0.5 ? 'dokładnie w celu'
    : `${fmt(Math.abs(s.balance))} kcal ${s.balance > 0 ? 'ponad cel' : 'poniżej celu'}`);
  $('app').replaceChildren(...[
    updateCard(),
    viewBar(),
    h('header', { class: 'top' },
      h('button', { class: 'icon', 'aria-label': 'Poprzedni tydzień', onclick: () => move(-7) }, '‹'),
      h('button', {
        class: 'day', 'aria-label': `${weekLabel(week)}. Wróć do tego tygodnia`, onclick: () => { week = weekStart(today); render(); },
      }, weekLabel(week)),
      h('button', { class: 'icon', 'aria-label': 'Następny tydzień', onclick: () => move(7) }, '›')),
    configured() ? null : setupCard(),
    s.count
      ? h('div', { class: 'hero' },
        h('p', { class: 'big num' }, fmt(s.eaten.kcal)),
        h('p', {}, 'kcal średnio dziennie'),
        h('p', { class: 'muted num sumline' },
          s.target && `Średni cel ${fmt(s.target.kcal)}. Razem ${balance}. `,
          `Liczone dni: ${s.count}${days.some((d) => d.key === today && d.logged) ? ', bez dzisiejszego' : ''}.`))
      : h('p', { class: 'muted nosummary' }, week > today ? 'Ten tydzień jeszcze się nie zaczął.'
        : days.some((d) => d.logged) ? 'Podsumowanie pojawi się, gdy skończy się pierwszy dzień z wpisami.'
          : 'W tym tygodniu nie ma wpisów.'),
    h('div', { class: 'list' }, days.map(weekRow)),
    s.target && h('section', {},
      h('div', { class: 'head' }, h('h2', {}, 'Średnio dziennie')),
      h('div', { class: 'macros' }, MACROS.map(([k, label]) => macroBar(k, label, s.eaten[k], s.target[k], 0,
        `${fmt(Math.max(0, s.target[k] - s.eaten[k]))} g poniżej ${k === 'carbs' ? 'celu' : 'limitu'}`)))),
    s.workouts > 0 && h('section', {},
      h('div', { class: 'head' }, h('h2', {}, 'Treningi'),
        h('span', { class: 'num' }, `${s.workouts}, razem +${fmt(s.training)} kcal`))),
  ].filter(Boolean));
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
    [...new Set([syncError, receiveError])].filter(Boolean).map((text) => h('p', { class: 'warn' }, text)));
}

function mealSection(meal, entries) {
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, meal),
      entries.length > 0 && h('span', { class: 'num sum' }, `${fmt(sumEntries(entries).kcal)} kcal`),
      MEALS.includes(meal) && h('button', { class: 'icon add', 'aria-label': `Dodaj: ${meal}`, onclick: () => openAdd(meal) }, glyph('plus'))),
    entries.length > 0 && h('div', { class: 'list' }, entries.map((e) => {
      const v = entryValues(e);
      return h('button', { class: 'item', onclick: () => openEntry(e) },
        h('span', { class: 'grow' }, e.name,
          h('span', { class: 'muted num' },
            `${e.total ? '' : `${portionText(e)}, `}B ${fmt(v.protein)}, T ${fmt(v.fat)}, W ${fmt(v.carbs)}`)),
        h('span', { class: 'kcal num' }, `${fmt(v.kcal)} kcal`));
    })));
}

// --- suplementy -----------------------------------------------------------

/** `how`: true to wzięty, 'fish' to zastąpiony rybą, a false usuwa odhaczenie. */
function markSupplement(id, how) {
  const marks = (state.taken[day] ||= {});
  if (how) marks[id] = how; else delete marks[id];
  if (!Object.keys(marks).length) delete state.taken[day];
}

function supplementSection() {
  const list = supplementDay(state, day);
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, 'Suplementy'),
      list.length > 0 && h('span', { class: 'num sum' }, `${list.filter((s) => s.done).length} z ${list.length}`),
      h('button', { class: 'link', 'aria-label': 'Zmień suplementy', onclick: openSupplements }, 'Zmień')),
    h('div', { class: 'list' }, list.length ? list.map((s) => h('label', { class: 'item' },
      h('input', {
        type: 'checkbox', checked: s.done, 'data-supplement': s.id,
        onchange: (e) => {
          markSupplement(s.id, e.target.checked && (s.eaten ? 'fish' : true));
          persist();
          render();
        },
      }),
      h('span', { class: 'grow' }, s.name,
        s.byFish ? h('span', { class: 'muted' }, `Z ryby: ${s.eaten}`)
          : s.eaten && !s.done ? h('span', { class: 'muted' }, `W dzienniku jest ryba: ${s.eaten}. Możesz pominąć suplement i zaznaczyć.`)
            : s.dose && h('span', { class: 'muted' }, s.dose))))
      : h('p', { class: 'empty muted' }, 'Nie masz włączonych suplementów.')));
}

/** Lista wszystkich suplementów. Wyłączony znika z kolejnych dni, a dawne odhaczenia zostają. */
function openSupplements() {
  openSheet('Suplementy', h('div', { class: 'stack' },
    h('p', { class: 'muted' }, 'Zaznacz te, które teraz bierzesz. W czasie przerwy wystarczy odznaczyć.'),
    state.supplements.length > 0 && h('div', { class: 'list' }, state.supplements.map((s) => h('div', { class: 'item' },
      h('label', { class: 'check grow' },
        h('input', { type: 'checkbox', checked: s.active, onchange: (e) => { s.active = e.target.checked; persist(); render(); } }),
        h('span', {}, s.name, s.dose && h('span', { class: 'muted' }, s.dose))),
      h('button', { class: 'link', type: 'button', 'aria-label': `Popraw: ${s.name}`, onclick: () => openSupplement(s) }, 'Popraw')))),
    h('button', { class: 'btn', type: 'button', onclick: () => openSupplement() }, 'Dodaj suplement')));
}

function openSupplement(known) {
  const s = known || { id: uid(), name: '', dose: '', active: true, fish: false };
  const done = () => { if (persist()) openSupplements(); render(); };
  openSheet(known ? known.name : 'Nowy suplement', form((f) => {
    const name = f.name.value.trim();
    if (!name) { f.name.focus(); toast('Wpisz nazwę.'); return; }
    Object.assign(s, { name, dose: f.dose.value.trim(), fish: f.fish.checked });
    if (!known) state.supplements.push(s);
    done();
  },
  textInput('Nazwa', 'name', s.name, { decimal: false, maxLength: 40 }),
  textInput('Dawka (opcjonalnie)', 'dose', s.dose, { decimal: false, maxLength: 40, hint: 'Np. 1 porcja rano.' }),
  h('label', { class: 'check' },
    h('input', { type: 'checkbox', name: 'fish', checked: s.fish }),
    h('span', {}, 'Może go zastąpić tłusta ryba',
      h('span', { class: 'muted' }, 'Gdy w dzienniku będzie np. łosoś, makrela albo śledź, aplikacja to podpowie.'))),
  h('button', { class: 'btn primary' }, 'Zapisz'),
  known && h('button', {
    class: 'btn danger', type: 'button', onclick: () => {
      state.supplements = state.supplements.filter((x) => x !== known);
      done();
    },
  }, 'Usuń z listy')));
}

// --- treningi -------------------------------------------------------------

/** Posiłki z rozmowy z Claude. Bez limitu 5 minut, bo zwykle wraca się tu prosto z rozmowy. */
async function receive() {
  const key = getKey();
  if (!key || receiving || navigator.onLine === false) return;
  receiving = true;
  const before = receiveError;
  receiveError = '';
  try {
    const meals = await fetchMeals(key, shiftDate(today, -14), today);
    if (key === getKey()) {
      const seen = JSON.stringify(state.inbox);
      const { days, names } = applyMeals(state, meals, uid);
      if (days.length) {
        if (persistDiary(days) && names.length) toast(names.length === 1 ? `Z rozmowy: ${names[0]}` : `Posiłki z rozmowy: ${names.length}`);
        render();
      } else if (seen !== JSON.stringify(state.inbox)) persist();
    }
  } catch (e) {
    receiveError = e.message;
  }
  receiving = false;
  if (receiveError !== before) render();
}

async function sync(manual = false) {
  receive();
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

// --- wysyłka sum dnia -----------------------------------------------------

function sendSection(b) {
  const link = linkOf(b.id);
  const busy = sending.has(b.id);
  const n = unsentRecords(state, link, today, true).length;
  const at = link.at && new Date(link.at).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return h('section', {},
    h('div', { class: 'head' }, h('h2', {}, b.name),
      h('button', { class: 'link', disabled: busy || !n, onclick: () => send(b, true) }, busy ? 'Wysyłam…' : 'Wyślij teraz')),
    h('p', { class: 'muted num' },
      n ? `Niewysłane sumy: ${n} ${n === 1 ? 'dzień' : 'dni'}.` : 'Wszystko wysłane.', at && ` Ostatnia wysyłka: ${at}.`),
    sendErrors[b.id] && h('p', { class: 'warn' }, sendErrors[b.id]));
}

/** Z `all` wysyła też dni sprzed włączenia wysyłki i sprzed wczytania kopii. */
async function send(b, all = false) {
  if (!b.ready() || sending.has(b.id)) return;
  const link = linkOf(b.id);
  const { sent } = link; // zmiana klucza w trakcie podmienia ten obiekt, więc nowe konto zaczyna od zera
  const records = unsentRecords(state, link, today, all);
  if (!records.length) return;
  sending.add(b.id);
  delete sendErrors[b.id];
  render();
  let ok = false;
  try {
    await b.send(records);
    ok = true;
    for (const r of records) sent[r.day] = JSON.stringify(r);
    link.at = Date.now();
    // Dzień zmieniony w trakcie wysyłania różni się od wysłanego, więc zostaje w kolejce.
    const changed = new Set(unsentRecords(state, link, today, false).map((r) => r.day));
    for (const d of Object.keys(link.queue)) if (d <= today && !changed.has(d)) delete link.queue[d];
    persist();
  } catch (e) {
    sendErrors[b.id] = e.message;
  }
  sending.delete(b.id);
  render();
  if (ok) sendChanged();
}

function sendChanged() {
  if (state.settings.autoSend) BACKENDS.forEach((b) => send(b));
}

// --- dodawanie jedzenia ---------------------------------------------------

function productRow(p, detail, onclick) {
  const { kcal } = p.per100;
  return h('button', { class: 'item', type: 'button', onclick },
    h('span', { class: 'grow' }, p.name, detail && h('span', { class: 'muted' }, detail)),
    h('span', { class: 'num muted' }, kcal === null ? 'brak kcal' : `${fmt(kcal)} kcal/100 g`));
}

function openAdd(meal = defaultMeal()) {
  const list = h('div', { class: 'list' });
  const online = h('div', { class: 'stack' });
  let query = '';
  const show = (text) => {
    query = text;
    const words = plain(query).split(/\s+/).filter(Boolean);
    const matches = (p) => words.every((w) => plain(`${p.name} ${p.brand || ''}`).includes(w));
    // Najpierw Twoje produkty, potem wbudowane, których jeszcze nie używasz.
    const found = [
      ...Object.values(state.products).filter(matches).sort((a, b) => b.lastUsed - a.lastUsed),
      ...FOODS.filter((p) => !state.products[p.id] && matches(p)),
    ].slice(0, words.length ? 40 : 100);
    list.replaceChildren(...(found.length
      ? found.map((p) => productRow(p, p.brand, () => openPortion(p, meal)))
      : [h('p', { class: 'empty muted' }, words.length
        ? 'Nie masz takiego produktu wśród swoich.'
        : 'Tu pojawią się produkty, które dodasz.')]));
    online.replaceChildren(...(searchWords(query).length > 1
      ? [h('button', { class: 'btn primary', type: 'button', onclick: searchOnline }, 'Szukaj w Open Food Facts')] : []));
  };
  const searchOnline = async () => {
    if (searchWords(query).length < 2) { toast('Wpisz co najmniej dwie litery.'); return; }
    const status = h('p', { class: 'muted', role: 'status' }, 'Szukam w bazie…');
    online.replaceChildren(status);
    document.activeElement?.blur(); // chowa klawiaturę, która zasłania wyniki
    try {
      const found = await searchProducts(query);
      if (!status.isConnected) return; // zmieniono tekst, zamknięto okno albo ruszyło nowe szukanie
      status.textContent = found.length ? 'Z bazy Open Food Facts' : 'Nie ma takiego produktu w bazie. Spróbuj krótszej nazwy z polskimi znakami, zeskanuj kod albo wpisz go ręcznie.';
      if (!found.length) return;
      online.append(h('div', { class: 'list' }, found.map((p) => productRow(p,
        [p.brand, p.quantity].filter(Boolean).join(' · '), () => lookUp(p.id, meal)))));
      status.scrollIntoView({ block: 'start' });
    } catch (e) {
      if (!status.isConnected) return;
      status.textContent = e.message;
      online.append(h('button', { class: 'btn', type: 'button', onclick: searchOnline }, 'Spróbuj ponownie'));
    }
  };
  show('');
  openSheet('Dodaj jedzenie', h('div', { class: 'stack' },
    h('form', { class: 'search', noValidate: true, onsubmit: (e) => { e.preventDefault(); searchOnline(); } },
      textInput('Szukaj produktu', 'q', '', {
        decimal: false, type: 'search', enterKeyHint: 'search', oninput: (e) => show(e.target.value),
      }),
      h('button', { class: 'btn primary square', type: 'button', 'aria-label': 'Skanuj kod', onclick: () => openScanner(meal) }, glyph('scan'))),
    h('button', { class: 'btn', type: 'button', onclick: () => openProductForm({}, meal) }, 'Wpisz ręcznie'),
    list, online));
}

/** Pola ilości i miary. Zwraca { nodes, read }, gdzie read() daje { grams, measure } albo null. */
function amountPicker(product, start, onchange) {
  let measures = product.measures || [];
  const GRAMS = '';
  let previous = null; // ilość sprzed zmiany miary
  const changed = () => { previous = read(); onchange(); };
  const input = textInput('Ile', 'amount', '', { oninput: () => changed(), onfocus: (e) => e.target.select() });
  const box = input.querySelector('input');
  const select = h('select', { name: 'measure' });
  const packInfo = h('p', { class: 'muted num' });
  const packChips = h('div', { class: 'chips' }, [25, 50, 75, 100].map((n) => h('button', {
    class: 'btn', type: 'button', 'aria-label': `${n}% opakowania`,
    onclick: () => { select.value = PACK; box.value = String(n); showUnit(); changed(); },
  }, `${n}%`)));
  /** Opakowanie podaje się w procentach, więc ma własne przyciski i podpis pola. */
  const showUnit = () => {
    const pack = packOf(measures);
    chips.hidden = [GRAMS, PACK].includes(select.value);
    packInfo.hidden = !pack;
    packChips.hidden = !pack;
    if (pack) packInfo.textContent = `Całe opakowanie: ${fmt(pack.grams, 1)} g, ${fmt(entryValues({ per100: product.per100, grams: pack.grams }).kcal)} kcal`;
    input.firstChild.data = select.value === PACK ? 'Ile %' : 'Ile';
  };
  const one = () => (select.value === PACK ? '100' : '1');
  const chips = h('div', { class: 'chips' }, [['½', 0.5], ['1', 1], ['1½', 1.5], ['2', 2], ['3', 3]].map(([label, n]) => h('button', {
    class: 'btn', type: 'button', onclick: () => { box.value = field(n); changed(); },
  }, label)));
  const fillOptions = (chosen) => {
    select.replaceChildren(
      h('option', { value: GRAMS }, 'g / ml'),
      ...measures.map((m) => h('option', { value: m.name }, `${m.name === PACK ? '% opakowania' : m.name} (${fmt(m.grams, 1)} g)`)),
    );
    select.value = measures.some((m) => m.name === chosen) ? chosen : GRAMS;
    showUnit();
  };
  const read = () => {
    const n = select.value === PACK ? packShare(box.value) : amount(box.value);
    if (!(n > 0)) return null;
    const m = measures.find((x) => x.name === select.value);
    return m ? { grams: n * m.grams, measure: { name: m.name, amount: n } } : { grams: n, measure: undefined };
  };
  select.addEventListener('change', () => {
    showUnit();
    // Przy przejściu na gramy zostaje ta sama waga, a przy wyborze miary zaczynamy od jednej.
    box.value = select.value === GRAMS ? field(previous?.grams ?? 100) : one();
    changed();
  });
  // Miara mogła zostać usunięta albo zmieniona, wtedy pokazujemy zapisane gramy.
  const known = measures.find((m) => m.name === start.measure?.name);
  const same = known && Math.abs(known.grams * start.measure.amount - start.grams) < 0.6;
  fillOptions(same ? known.name : GRAMS);
  box.value = field(same ? start.measure.amount * (known.name === PACK ? 100 : 1) : start.grams);
  previous = read();
  return {
    nodes: [h('div', { class: 'two amount' }, input, h('label', {}, 'Miara', select)), chips, packInfo, packChips],
    read,
    input: box,
    /** Podmienia listę miar; opcjonalnie wybiera jedną z nich. */
    update(list, choose) {
      const chosen = select.value;
      measures = list;
      fillOptions(choose ?? chosen);
      if (choose) box.value = one();
      changed();
    },
  };
}

/** Od czego zacząć: ostatnie użycie, potem pierwsza miara, a na końcu 100 g. */
function startingAmount(product) {
  if (product.lastUsed && product.grams) return { grams: product.grams, measure: product.measure };
  const m = product.measures?.find((x) => x.name !== PACK);
  return m ? { grams: m.grams, measure: { name: m.name, amount: 1 } } : { grams: product.grams || 100 };
}

function openPortion(source, meal = defaultMeal(), startWith = null) {
  const product = { ...source };
  const preview = h('div', { class: 'preview num' });
  const weight = h('p', { class: 'muted num' });
  const show = () => {
    const got = picker.read();
    const v = entryValues({ per100: product.per100, grams: got?.grams ?? 0 });
    preview.replaceChildren(...[['kcal', 'kcal'], ...MACROS].map(([k, label]) => h('div', {},
      h('b', {}, fmt(v[k], k === 'kcal' ? 0 : 1)), h('span', { class: 'muted' }, k === 'carbs' ? 'Węgle' : label))));
    const pack = packOf(product.measures);
    weight.textContent = got && (got.measure || pack)
      ? `Razem ${fmt(got.grams, 1)} g${pack ? `, czyli ${fmt((got.grams / pack.grams) * 100)}% opakowania` : ''}` : '';
  };
  const picker = amountPicker(product, startWith || startingAmount(product), () => show());
  show();
  // Przy tłustej rybie można od razu zaliczyć omega 3.
  const replaced = isOilyFish(product.name) ? supplementDay(state, day).filter((s) => s.fish && !s.done) : [];
  const own = h('div', { class: 'stack' });
  const id = openSheet(product.name, form((f) => {
    const got = picker.read();
    if (!got) { picker.input.focus(); toast('Wpisz ilość większą od zera.'); return; }
    state.products[product.id] = { ...product, ...got, lastUsed: Date.now() };
    (state.diary[day] ||= []).push({
      id: uid(), meal: f.meal.value, name: product.name, ...got, per100: product.per100, productId: product.id,
    });
    if (f.replace?.checked) for (const s of replaced) markSupplement(s.id, 'fish');
    if (persistDiary()) { sheet.close(); toast(`Dodano: ${product.name}`); }
    render();
  },
  product.brand && h('p', { class: 'muted' }, product.brand),
  product.approx && h('p', { class: 'muted' }, 'Wartości orientacyjne z bazy USDA.'),
  preview, weight,
  looksWrong(product.per100) && h('p', { class: 'warn' }, 'Kalorie nie zgadzają się z makroskładnikami. Porównaj dane z etykietą.'),
  ...picker.nodes,
  mealSelect(meal),
  replaced.length > 0 && h('label', { class: 'check' },
    h('input', { type: 'checkbox', name: 'replace' }),
    h('span', {}, `Zalicz: ${replaced.map((s) => s.name).join(', ')}`, h('span', { class: 'muted' }, 'Tłusta ryba zamiast suplementu.'))),
  h('button', { class: 'btn primary' }, day === today ? 'Dodaj' : `Dodaj (${dayLabel(day)})`)),
  own,
  h('button', { class: 'link', type: 'button', onclick: () => openProductForm(product, meal) }, 'Popraw dane produktu'));

  const setMeasures = (list, choose) => {
    product.measures = list;
    // Miarę zapamiętujemy od razu, nawet jeśli produkt nie trafi teraz do dziennika.
    state.products[product.id] = { ...(state.products[product.id] || { ...product, lastUsed: 0 }), measures: list };
    if (!persist()) return;
    picker.update(list, choose);
    drawOwn();
  };
  const drawOwn = () => own.replaceChildren(...[
    !packOf(product.measures) && packEditor((grams) => setMeasures(mergeMeasures(product.measures || [], { name: PACK, grams, own: true }), PACK)),
    measureEditor(product.measures || [], setMeasures),
  ].filter(Boolean));
  drawOwn();

  // Produkty zapisane przed wprowadzeniem miar: dociągamy porcję i opakowanie w tle.
  if (!product.measures && /^\d+$/.test(product.id)) {
    findProduct(product.id).then((p) => {
      const list = mergeMeasures(p?.measures || [], product.measures || []);
      if (state.products[product.id]) { state.products[product.id].measures = list; save(); }
      if (id !== sheetId) return;
      product.measures = list;
      picker.update(list);
      drawOwn();
    }).catch(() => {}); // bez internetu zostają gramy i własne miary
  }
}

/** Baza często nie zna wagi opakowania, a bez niej nie da się liczyć procentów. */
function packEditor(onsave) {
  const input = textInput('Waga opakowania (g)', 'pack', '');
  return h('form', {
    class: 'stack pack', noValidate: true, onsubmit: (e) => {
      e.preventDefault();
      const grams = Math.round(num(e.target.elements.pack.value) * 10) / 10;
      if (!(grams > 0)) { e.target.elements.pack.focus(); toast('Wpisz wagę opakowania z etykiety.'); return; }
      onsave(grams);
      toast(`Zapisano: opakowanie = ${fmt(grams, 1)} g`);
    },
  },
  h('p', { class: 'muted' }, 'Nie znam wagi opakowania. Przepisz ją z etykiety, a ilość podasz też w procentach.'),
  h('div', { class: 'search' }, input, h('button', { class: 'btn' }, 'Zapisz')));
}

function measureEditor(measures, onsave) {
  const name = textInput('Nazwa', 'measureName', '', { decimal: false, placeholder: 'np. kromka' });
  name.querySelector('input').setAttribute('list', 'measure-names');
  const total = textInput('Waga na wadze (g)', 'measureTotal', '');
  const count = textInput('Ile sztuk ważysz', 'measureCount', '1');
  const val = (label) => label.querySelector('input').value;
  return h('details', {}, h('summary', { class: 'link' }, 'Własne miary: kromka, sztuka, łyżka…'),
    h('form', {
      class: 'stack', noValidate: true, onsubmit: (e) => {
        e.preventDefault();
        const label = val(name).trim().toLocaleLowerCase('pl').slice(0, 40);
        const grams = num(val(total)) / num(val(count));
        if (!label) { name.querySelector('input').focus(); toast('Wpisz nazwę miary.'); return; }
        if (!(num(val(total)) > 0) || !(num(val(count)) > 0)) { toast('Wpisz wagę i liczbę sztuk.'); return; }
        onsave(mergeMeasures(measures, { name: label, grams: Math.round(grams * 10) / 10 || 0.1, own: true }), label);
        toast(`Zapisano: ${label} = ${fmt(grams, 1)} g`);
      },
    },
    h('p', { class: 'muted' }, 'Zważ np. 5 kromek naraz, a policzę wagę jednej.'),
    name, h('div', { class: 'two' }, total, count),
    h('datalist', { id: 'measure-names' }, ['kromka', 'sztuka', 'plaster', 'kostka', 'łyżka', 'łyżeczka', 'szklanka', 'garść', 'porcja', 'bidon', 'miarka'].map((v) => h('option', { value: v }))),
    h('button', { class: 'btn' }, 'Zapisz miarę')),
    measures.length > 0 && h('div', { class: 'list measures' }, measures.map((m) => h('div', { class: 'item' },
      h('span', { class: 'grow' }, m.name), h('span', { class: 'num muted' }, `${fmt(m.grams, 1)} g`),
      h('button', {
        class: 'icon', type: 'button', 'aria-label': `Usuń miarę ${m.name}`, onclick: () => onsave(measures.filter((x) => x !== m)),
      }, '×')))));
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
      if (persistDiary()) { sheet.close(); toast(`Dodano: ${name}`); }
      render();
      return;
    }
    const sum = values.protein + values.fat + values.carbs;
    if (sum > 105) { toast('Makroskładniki przekraczają 100 g na 100 g produktu. Sprawdź wartości.'); return; }
    const { approx, ...kept } = product; // po poprawce to już dane użytkownika, nie orientacyjne
    const saved = {
      ...kept, id: product.id || `own-${uid()}`, name, brand: f.brand.value.trim(), per100: values,
      lastUsed: product.lastUsed || 0, measures: product.measures || [],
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
  const measures = findKnown(entry.productId)?.measures;
  const picker = entry.total ? null : amountPicker({ measures, per100: entry.per100 }, entry, () => {});
  openSheet(entry.name, form((f) => {
    if (entry.total) {
      const v = readMacros(f);
      if (!v) return;
      entry.total = v;
    } else {
      const got = picker.read();
      if (!got) { picker.input.focus(); toast('Wpisz ilość większą od zera.'); return; }
      Object.assign(entry, got);
    }
    entry.meal = f.meal.value;
    if (persistDiary()) sheet.close();
    render();
  },
  entry.from && h('p', { class: 'muted' }, 'Szacunek z rozmowy z Claude.'),
  ...(entry.total ? [macroInputs(entry.total)] : picker.nodes),
  mealSelect(entry.meal),
  h('button', { class: 'btn primary' }, 'Zapisz'),
  h('button', {
    class: 'btn danger', type: 'button', onclick: () => {
      // Wpisu może już nie być, gdy w tym czasie wycofano go w rozmowie.
      if (list.includes(entry)) list.splice(list.indexOf(entry), 1);
      if (!list.length) delete state.diary[day];
      if (persistDiary()) sheet.close();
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
    autoSend: f.autoSend.checked ? 1 : 0,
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
    if (v.weight !== s.weight) {
      state.weights[today] = v.weight;
      for (const b of BACKENDS) linkOf(b.id).queue[today] = true;
    }
    Object.assign(s, v);
    const key = f.apiKey.value.trim();
    if (key && key !== getKey()) {
      setKey(key);
      lastAttempt = 0;
      // Nowy klucz może należeć do innego konta, na którym nic jeszcze nie ma.
      Object.assign(linkOf('intervals'), { sent: {}, at: null });
      delete sendErrors.intervals;
    }
    if (persist()) { sheet.close(); toast('Zapisano ustawienia.'); }
    render();
    sync();
    sendChanged();
  },
  textInput('Waga (kg)', 'weight', field(s.weight), { oninput: () => update() }),
  textInput('Kalorie na dzień bez treningu', 'baseKcal', field(s.baseKcal), { hint: 'Nie wliczaj tu treningów, bo dodają się same.', oninput: () => update() }),
  h('details', {}, h('summary', { class: 'link' }, 'Nie wiem ile, policz'),
    h('div', { class: 'stack' },
      h('div', { class: 'two' },
        h('label', { class: 'wide' }, 'Płeć (do wzoru)', h('select', { name: 'sex' }, h('option', { value: 'm' }, 'Mężczyzna'), h('option', { value: 'k' }, 'Kobieta'))),
        textInput('Wiek', 'age', ''), textInput('Wzrost (cm)', 'height', ''),
        h('label', { class: 'wide' }, 'Dzień poza treningiem', h('select', { name: 'lifestyle' },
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
  h('fieldset', {}, h('legend', {}, 'Intervals.icu'),
    textInput('Klucz API', 'apiKey', '', {
      decimal: false, type: 'password', autocapitalize: 'off', spellcheck: false, placeholder: getKey() ? 'Zapisany, możesz zmienić' : '',
      hint: 'Znajdziesz go w intervals.icu: Settings, Developer Settings. Zostaje tylko w tym telefonie.',
    }),
    getKey() && h('button', {
      class: 'btn danger', type: 'button', onclick: () => { setKey(''); syncError = ''; delete sendErrors.intervals; openSettings(); render(); toast('Usunięto klucz.'); },
    }, 'Usuń zapisany klucz'),
    textInput('Ile kalorii z treningu doliczać (%)', 'activityPct', field(s.activityPct), { oninput: () => update() }),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', name: 'autoSend', checked: !!s.autoSend }),
      h('span', {}, 'Wysyłaj sumy dnia automatycznie',
        h('span', { class: 'muted' }, 'Kalorie, białko, tłuszcz i węglowodany po każdej zmianie w dzienniku, a waga po zmianie w ustawieniach. Zastąpią to, co jest tam w tych polach.')))),
  h('button', { class: 'btn primary' }, 'Zapisz ustawienia'));
  update();
  openSheet('Ustawienia', el, h('fieldset', {}, h('legend', {}, 'Kopia zapasowa'),
    h('p', { class: 'muted' }, 'Dziennik jest tylko w tym telefonie. Co jakiś czas zapisz kopię w Plikach. Klucz API do niej nie trafia.'),
    h('div', { class: 'two' },
      h('button', { class: 'btn', onclick: exportBackup }, 'Zapisz kopię'),
      h('label', { class: 'btn file' }, 'Wczytaj kopię', h('input', { type: 'file', accept: '.json,application/json', onchange: importBackup }))),
    h('p', { class: 'muted' }, 'Dane produktów: Open Food Facts, licencja ODbL.'),
    h('p', { class: 'muted num' }, `Wersja aplikacji: ${VERSION}${newVersion ? `. Jest nowsza: ${newVersion}` : ''}.`)));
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
          // Dni wysłane już po zrobieniu kopii też mogą wymagać poprawienia.
          for (const [id, link] of Object.entries(state.sync)) {
            const target = (next.sync[id] ||= { sent: {}, queue: {}, at: null });
            for (const d of Object.keys(link.sent)) target.sent[d] = '';
          }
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

/** Aplikacja potrafi czekać w tle przez całe wydanie, więc po powrocie porównujemy numer z serwerem. */
async function checkVersion() {
  let found;
  try {
    const r = await fetch('js/version.js', { cache: 'no-store' });
    found = r.ok ? versionIn(await r.text()) : null;
  } catch { return; } // bez internetu sprawdzimy następnym razem
  if (!found) return;
  const next = found === VERSION ? null : found;
  if (next === newVersion) return;
  newVersion = next;
  render();
}

function wake() {
  const now = dateKey();
  if (now !== today) {
    if (day === today) day = now;
    today = now;
    render();
  }
  sync();
  sendChanged();
  checkVersion();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wake();
  else if (camera) sheet.close(); // iOS i tak zatrzymuje kamerę w tle
});

window.addEventListener('online', () => { receive(); sendChanged(); checkVersion(); });

render();
sync();
sendChanged();
checkVersion();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => setTimeout(() => loadReader().catch(() => {}), 1500)); // żeby skaner był gotowy także offline
}
