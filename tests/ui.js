// Testy układu: otwierają prawdziwe ekrany w ramkach o szerokości iPhone'ów i mierzą, czy nic się nie rozjeżdża.
// Aplikacja w ramce dostaje zmyślone dane i atrapy pamięci, sieci, kamery i zegara. Prawdziwego dziennika nie dotyka.

const PHONES = [[320, 568], [375, 667], [393, 852], [440, 956]];
const KEY = 'kalorie:v1';
const NOW = [2026, 8, 30, 12]; // stała data, żeby wynik nie zależał od dnia; 27 września to długa nazwa: „niedz., 27 września”
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// --- zmyślone dane ----------------------------------------------------------

const settings = { weight: 80, baseKcal: 2200, adjustKcal: -300, proteinPerKg: 1.8, fatPerKg: 1, activityPct: 100 };
const LONG = 'Płatki owsiane górskie pełnoziarniste z suszoną żurawiną i orzechami';
const per100 = { kcal: 372.5, protein: 13.5, fat: 17.2, carbs: 158.7 };
const measures = [{ name: 'opakowanie', grams: 1000 }, { name: 'łyżeczka', grams: 12.5, own: true }];
const product = { id: '5900512300108', name: LONG, brand: 'Przykładowa Spółdzielnia Mleczarska', per100, measures, lastUsed: 2, grams: 1000, measure: { name: 'opakowanie', amount: 1 } };
const products = { [product.id]: product, own: { id: 'own', name: 'Jabłko', brand: '', per100, measures: [], lastUsed: 1, grams: 150 } };
const entry = (meal, name, grams, measure) => ({ id: meal + name, meal, name, grams, measure, per100, productId: product.id });
const meals = [
  entry('Śniadanie', LONG, 25, { name: 'łyżeczka', amount: 2 }),
  entry('Śniadanie', 'Jabłko', 150),
  { id: 't', meal: 'Obiad', name: 'Obiad w restauracji', total: { kcal: 1250, protein: 45, fat: 60, carbs: 130 } },
  entry('Przekąski', 'Bezglutenowopełnoziarnistowielozbożowe', 1000, { name: 'opakowanie', amount: 1 }),
  entry('Przekąski', 'Jogurt', 375, { name: 'opakowanie', amount: 0.375 }),
  entry('Na treningu', 'Żel', 40),
];
const activities = [
  { id: '1', name: 'Zwift - Climb Portal: Col du Tourmalet at 100% Elevation in Watopia', type: 'VirtualRide', kcal: 1723 },
  { id: '2', name: 'Spacer', type: 'Walk', kcal: null },
];
const days = (value) => Object.fromEntries(['2026-09-30', '2026-09-29', '2026-09-28', '2026-09-27'].map((d) => [d, value]));
const full = { version: 1, settings, products, diary: days(meals), activities: days(activities), excluded: {} };
const over = { ...full, settings: { ...settings, baseKcal: 1500 }, activities: {}, diary: days([...meals, ...meals.map((e) => ({ ...e, id: `${e.id}2` }))]) };

const salmon = { ...product, id: 'fish', name: 'Łosoś atlantycki wędzony na zimno w plastrach', measures: [] };
const fish = { ...full, products: { fish: salmon }, diary: days([...meals, { ...entry('Kolacja', salmon.name, 120), productId: 'fish' }]) };
const pills = [
  { id: 'omega3', name: 'Omega 3', dose: '1 porcja', active: true, fish: true },
  { id: 'k', name: 'Bardzo długa nazwa suplementu na 40 znaków', dose: 'Dawka podzielona na trzy części po posiłku', active: true, fish: false },
  { id: 'a', name: 'Ashwagandha', dose: '', active: false, fish: false },
];

// --- ekrany -----------------------------------------------------------------

const settingsOpen = async (p) => { p.click('Ustawienia'); await p.settle(); p.doc.querySelectorAll('details').forEach((d) => { d.open = true; }); };
const pickProduct = async (p, name) => { p.click('#manual'); await p.settle(); p.click(name); };
const newRelease = (url) => new Response(url.endsWith('js/version.js') ? "export const VERSION = '9999';" : '[]');
const hits = [
  { code: '5900512300108', product_name: LONG, brands: ['xx:Przykładowa Spółdzielnia Mleczarska'], quantity: '1000 g', nutriments: { 'energy-kcal_100g': 372.5 } },
  { code: '5900512300115', product_name: 'Płatki' },
];
const found = (list) => (url) => new Response(url.includes('search.') ? JSON.stringify({ hits: list }) : '[]');
const fromChat = (url) => new Response(url.includes('/events?') ? JSON.stringify([{
  start_date_local: '2026-09-30T00:00:00',
  description: `kalorie:${JSON.stringify([{ id: 'a1', rev: 1, meal: 'Kolacja', name: 'Makaron z sosem pomidorowym, kurczakiem i parmezanem', grams: 450, kcal: 720, protein: 48, fat: 18, carbs: 90 }])}`,
}]) : '[]');
const typeQuery = async (p) => {
  p.click('#manual');
  await p.settle();
  const box = p.doc.querySelector('[name=q]');
  box.value = 'płatki';
  box.dispatchEvent(new p.win.Event('input'));
};
const searchOnline = async (p) => { await typeQuery(p); p.click('Szukaj w'); };
const SCREENS = [
  { name: 'pierwsze uruchomienie', data: null },
  { name: 'pełny dzień', data: full },
  { name: 'inny dzień', data: full, open: (p) => { for (let i = 0; i < 3; i += 1) p.click('Poprzedni dzień'); } },
  { name: 'ponad limit', data: over },
  { name: 'limity większe niż cel', data: { ...full, settings: { ...settings, baseKcal: 900 }, activities: {} } },
  { name: 'błąd pobierania treningów', data: full, key: 'atrapa', network: () => new Response('', { status: 401 }) },
  { name: 'niewysłane dni', data: full, key: 'atrapa' },
  { name: 'po wysłaniu', data: full, key: 'atrapa', open: (p) => p.click('Wyślij teraz') },
  { name: 'błąd wysyłki', data: full, key: 'atrapa', network: () => new Response('', { status: 401 }), open: (p) => p.click('Wyślij teraz') },
  { name: 'posiłek z rozmowy', data: full, key: 'atrapa', network: fromChat },
  { name: 'wpis z rozmowy', data: full, key: 'atrapa', network: fromChat, open: (p) => p.click('Makaron z sosem') },
  { name: 'ryba w dzienniku', data: { ...fish, supplements: pills } },
  { name: 'omega 3 z ryby', data: { ...fish, supplements: pills }, open: (p) => p.doc.querySelector('[data-supplement=omega3]').click() },
  { name: 'dodawanie ryby', data: { ...fish, diary: {} }, open: (p) => pickProduct(p, 'Łosoś') },
  { name: 'suplementy', data: { ...full, supplements: pills }, open: (p) => p.click('Zmień suplementy') },
  { name: 'suplementy, wszystkie usunięte', data: { ...full, supplements: [] }, open: (p) => p.click('Zmień suplementy') },
  { name: 'popraw suplement', data: { ...full, supplements: pills }, open: async (p) => { p.click('Zmień suplementy'); await p.settle(); p.click('Popraw: Omega 3'); } },
  { name: 'nowy suplement', data: full, open: async (p) => { p.click('Zmień suplementy'); await p.settle(); p.click('Dodaj suplement'); } },
  { name: 'tydzień', data: full, open: (p) => p.click('Tydzień') },
  { name: 'tydzień ponad limit', data: over, open: (p) => p.click('Tydzień') },
  { name: 'tydzień na przełomie miesięcy', data: full, open: (p) => { p.click('Tydzień'); for (let i = 0; i < 4; i += 1) p.click('Poprzedni tydzień'); } },
  { name: 'tydzień, pusto', data: null, open: (p) => p.click('Tydzień') },
  { name: 'nowa wersja', data: full, network: newRelease },
  { name: 'nowa wersja, tydzień', data: full, network: newRelease, open: (p) => p.click('Tydzień') },
  { name: 'nowa wersja, ustawienia', data: full, network: newRelease, open: settingsOpen },
  { name: 'dodaj jedzenie', data: full, open: (p) => p.click('#manual') },
  { name: 'dodaj jedzenie, pusto', data: null, open: (p) => p.click('#manual') },
  { name: 'szukanie, moje produkty', data: full, open: typeQuery },
  { name: 'szukanie w bazie', data: full, network: found(hits), open: searchOnline },
  { name: 'szukanie bez wyników', data: null, network: found([]), open: searchOnline },
  { name: 'szukanie, błąd', data: full, network: () => new Response('', { status: 503 }), open: searchOnline },
  { name: 'porcja z miarą', data: full, open: (p) => pickProduct(p, LONG) },
  { name: 'porcja w procentach', data: full, open: async (p) => { await pickProduct(p, LONG); await p.settle(); p.click('25% opakowania'); } },
  { name: 'porcja w łyżeczkach', data: full, open: async (p) => {
    await pickProduct(p, LONG);
    await p.settle();
    const measure = p.doc.querySelector('[name=measure]');
    measure.value = 'łyżeczka';
    measure.dispatchEvent(new p.win.Event('change'));
  } },
  { name: 'porcja bez wagi opakowania', data: full, open: (p) => pickProduct(p, 'Jabłko') },
  { name: 'porcja, własne miary', data: full, open: async (p) => { await pickProduct(p, LONG); await p.settle(); p.doc.querySelector('details').open = true; } },
  { name: 'porcja w innym dniu', data: full, open: async (p) => { for (let i = 0; i < 3; i += 1) p.click('Poprzedni dzień'); await pickProduct(p, 'Jabłko'); } },
  { name: 'wpisz ręcznie', data: full, open: (p) => pickProduct(p, 'Wpisz ręcznie') },
  { name: 'wpisz ręcznie za porcję', data: full, open: async (p) => {
    await pickProduct(p, 'Wpisz ręcznie');
    const mode = p.doc.querySelector('[name=mode]');
    mode.value = 'total';
    mode.dispatchEvent(new p.win.Event('change'));
  } },
  { name: 'popraw dane produktu', data: full, open: async (p) => { await pickProduct(p, LONG); await p.settle(); p.click('Popraw dane produktu'); } },
  { name: 'skaner', data: full, open: (p) => p.click('#scan') },
  { name: 'wpis z dziennika', data: full, open: (p) => p.click(LONG) },
  { name: 'wpis z częścią opakowania', data: full, open: (p) => p.click('Jogurt') },
  { name: 'wpis za całą porcję', data: full, open: (p) => p.click('Obiad w restauracji') },
  { name: 'ustawienia', data: full, key: 'atrapa', open: settingsOpen },
  { name: 'ustawienia, pusto', data: null, open: settingsOpen },
];

// --- ramka z aplikacją --------------------------------------------------------

function memory(data, key) {
  const items = new Map();
  if (data) items.set(KEY, JSON.stringify(data));
  if (key) items.set('kalorie:intervals-key', key);
  return {
    getItem: (k) => items.get(k) ?? null, setItem: (k, v) => { items.set(k, String(v)); }, removeItem: (k) => { items.delete(k); },
  };
}

async function openApp(screen, [width, height], html) {
  const frame = document.createElement('iframe');
  Object.assign(frame, { width, height, srcdoc: '<!doctype html><html lang="pl"><head></head><body></body></html>' });
  // Ramka ma obramowanie, które nie może zabrać szerokości ekranu.
  frame.style.boxSizing = 'content-box';
  const loaded = new Promise((r) => { frame.onload = r; });
  document.getElementById('stage').replaceChildren(frame);
  await loaded;
  const win = frame.contentWindow;
  const doc = frame.contentDocument;

  const fake = memory(screen.data, screen.key);
  Object.defineProperty(win, 'localStorage', { value: fake });
  // Bez tej pewności nie wolno uruchomić aplikacji: pisałaby po prawdziwym dzienniku.
  if (win.localStorage !== fake) throw new Error('Przeglądarka nie pozwala podstawić pamięci. Testy przerwane.');
  const RealDate = win.Date;
  const now = new RealDate(...NOW).getTime();
  win.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }

    static now() { return now; }
  };
  win.fetch = async (url) => (screen.network ? screen.network(String(url)) : new Response('[]'));
  const stub = (name, value) => Object.defineProperty(win.navigator, name, { value, configurable: true });
  stub('serviceWorker', { register: () => new Promise(() => {}) });
  stub('storage', {});
  stub('mediaDevices', { getUserMedia: () => Promise.reject(new DOMException('', 'NotAllowedError')) });

  const errors = [];
  win.addEventListener('error', (e) => errors.push(e.message));
  win.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

  const source = new DOMParser().parseFromString(html, 'text/html');
  const root = new URL('../', location.href);
  const assets = [];
  const attach = (tag, props, parent) => {
    const el = doc.createElement(tag);
    assets.push(new Promise((resolve, reject) => {
      el.onload = resolve;
      el.onerror = () => reject(new Error(`Nie wczytano ${props.href || props.src}`));
    }));
    parent.append(Object.assign(el, props));
  };
  source.querySelectorAll('link[rel=stylesheet]').forEach((l) => attach('link', { rel: 'stylesheet', href: new URL(l.getAttribute('href'), root).href }, doc.head));
  await Promise.all(assets);
  const scripts = [...source.querySelectorAll('script[src]')].map((s) => new URL(s.getAttribute('src'), root).href);
  source.querySelectorAll('script, noscript').forEach((s) => s.remove());
  doc.body.append(...[...source.body.childNodes].map((n) => doc.importNode(n, true)));
  scripts.forEach((src) => attach('script', { type: 'module', src }, doc.head));
  await Promise.all(assets);

  const scope = () => doc.querySelector('dialog[open]') || doc.body;
  const page = {
    win, doc, errors, scope,
    settle: () => pause(20),
    /** Klika przez selektor #id albo przez początek nazwy widocznej lub aria-label (działa też dla samych ikon). */
    click(target) {
      const el = target.startsWith('#') ? doc.querySelector(target)
        : [...scope().querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent).startsWith(target));
      if (!el) throw new Error(`Nie ma przycisku „${target}”`);
      el.click();
    },
  };
  await page.settle();
  return page;
}

// --- pomiary ------------------------------------------------------------------

const short = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 45 ? `${t.slice(0, 45)}…` : t; };
const describe = (el) => `„${short(el.getAttribute('aria-label') || el.textContent || el.name || el.className || el.tagName)}”`;

/** Zwraca listę usterek układu widocznych na ekranie. */
function inspect({ win, doc, scope }) {
  const found = new Set();
  const root = scope();
  const width = doc.documentElement.clientWidth;
  const css = (el) => win.getComputedStyle(el);
  const visible = (el) => el.getClientRects().length > 0 && css(el).visibility !== 'hidden' && css(el).opacity !== '0'
    && !el.parentElement.closest('details:not([open]) > :not(summary)') && !el.matches('details:not([open]) > :not(summary)');
  const all = [...root.querySelectorAll('*')].filter(visible);

  const scroller = root === doc.body ? doc.documentElement : root;
  if (scroller.scrollWidth > scroller.clientWidth) found.add(`ekran przewija się w bok o ${scroller.scrollWidth - scroller.clientWidth} px`);

  const range = doc.createRange();
  const rects = (node, from, to) => { range.setStart(node, from); range.setEnd(node, to); return [...range.getClientRects()].filter((r) => r.width > 0); };
  const boxes = [];
  for (const el of all) {
    const box = el.getBoundingClientRect();
    if (box.left < -1 || box.right > width + 1) found.add(`${describe(el)} wychodzi poza ekran`);
    if (el.matches('button, input, select, video, progress, .btn')) boxes.push({ el, ...box.toJSON() });

    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.data.trim() || el.matches('option, select')) continue;
      if (/\b(null|undefined|NaN)\b|\[object/.test(node.data)) found.add(`na ekranie jest tekst „${short(node.data)}”`);
      const lines = rects(node, 0, node.length);
      for (const r of lines) {
        // Prostokąt tekstu jest wyższy niż same litery, dlatego góra i dół są przycięte.
        boxes.push({ el, left: r.left, right: r.right, top: r.top + r.height * 0.2, bottom: r.bottom - r.height * 0.2 });
        for (let up = el; up && up !== root; up = up.parentElement) {
          const b = up.getBoundingClientRect();
          if (css(up).display === 'inline') continue;
          if (r.left < b.left - 1 || r.right > b.right + 1) found.add(`tekst „${short(node.data)}” wystaje z ${describe(up)}`);
          if (up.matches('button, .btn') && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) found.add(`tekst wystaje z przycisku ${describe(up)}`);
        }
      }
      // Krótkie słowo złamane w środku znaczy, że kolumna jest za wąska.
      for (const w of node.data.matchAll(/[^\s/-]+/g)) {
        if (w[0].length <= 20 && new Set(rects(node, w.index, w.index + w[0].length).map((r) => Math.round(r.top))).size > 1) found.add(`słowo „${w[0]}” jest złamane w środku`);
      }
      const tops = new Set(lines.map((r) => Math.round(r.top)));
      if (tops.size > 1 && el.matches('.num:not(p, .muted), .item > .num, .dock *, .top button, .views button, .date *, .kcal *, .head *, .chips *, .two > .btn')) found.add(`„${short(node.data)}” nie mieści się w jednej linii`);
    }

    if (el.matches('button, select, summary, .btn, input:not([type=checkbox])') && box.height < 43.5) found.add(`${describe(el)} jest za niskie na palec: ${Math.round(box.height)} px`);
    if (el.matches('button') && box.width < 43.5) found.add(`${describe(el)} jest za wąskie na palec: ${Math.round(box.width)} px`);
    if (el.matches('select, input:not([type=checkbox])')) {
      const style = css(el);
      if (parseFloat(style.fontSize) < 16) found.add(`pole ${describe(el)} ma czcionkę poniżej 16 px, iOS powiększy stronę`);
      const texts = el.matches('select') ? [...el.options].map((o) => o.text) : [el.value || el.placeholder];
      const pen = doc.createElement('canvas').getContext('2d');
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (el.matches('select') ? 18 : 0); // 18 px na strzałkę
      // Nazwę i markę wpisuje użytkownik, więc mogą być dowolnie długie.
      for (const text of ['name', 'brand'].includes(el.name) ? [] : texts) {
        const long = pen.measureText(text).width - room;
        if (long > 1) found.add(`pole „${el.name}” ucina „${text}” o ${Math.round(long)} px`);
      }
    }
  }

  // Elementy na stałe przyklejone do ekranu z założenia zasłaniają treść, więc porównujemy je tylko między sobą.
  const layer = (el) => el.closest('.dock, #toast');
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1)) {
      if (a.el.contains(b.el) || b.el.contains(a.el) || layer(a.el) !== layer(b.el)) continue;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) found.add(`${describe(a.el)} nachodzi na ${describe(b.el)}`);
    }
  });

  for (const row of root.querySelectorAll('.two')) {
    const fields = [...row.querySelectorAll('input:not([type=file]), select, .btn')].filter(visible).map((el) => ({ el, box: el.getBoundingClientRect() }));
    fields.forEach((a, i) => fields.slice(i + 1).forEach((b) => {
      const shared = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (shared > 0 && Math.abs(a.box.top - b.box.top) > 1) found.add(`${describe(a.el)} i ${describe(b.el)} nie stoją w jednej linii`);
    }));
  }

  const dock = doc.querySelector('.dock');
  if (root === doc.body && dock && visible(dock)) {
    win.scrollTo(0, doc.documentElement.scrollHeight);
    const last = Math.max(...[...doc.querySelectorAll('#app *')].map((el) => el.getBoundingClientRect().bottom));
    if (last > dock.getBoundingClientRect().top) found.add('dolny pasek zasłania koniec strony');
    win.scrollTo(0, 0);
  }
  return [...found];
}

// --- przebieg -------------------------------------------------------------------

const out = [];
let failed = 0;
const only = new URLSearchParams(location.search); // ?ekran=skaner&szerokosc=320 zostawia jeden ekran do obejrzenia
try {
  const html = await (await fetch('../index.html', { cache: 'no-cache' })).text();
  for (const phone of PHONES.filter(([w]) => !only.has('szerokosc') || w === Number(only.get('szerokosc')))) {
    for (const screen of SCREENS.filter((s) => !only.has('ekran') || s.name === only.get('ekran'))) {
      let problems;
      try {
        const page = await openApp(screen, phone, html);
        await screen.open?.(page);
        await page.settle();
        problems = [...inspect(page), ...page.errors.map((e) => `błąd w konsoli: ${e}`)];
      } catch (e) {
        problems = [e.message];
      }
      if (problems.length) failed += 1;
      out.push(`${problems.length ? 'BŁĄD' : 'OK  '} ${phone[0]} px, ${screen.name}${problems.map((p) => `\n       ${p}`).join('')}`);
    }
  }
  if (!out.length) { failed = 1; out.push('Nie ma takiego ekranu.'); }
} catch (e) {
  failed += 1;
  out.push(`BŁĄD ${e.message}`);
}
document.getElementById('out').textContent = `${failed ? `NIEPOWODZENIA: ${failed}` : `Wszystkie ekrany całe (${out.length})`}\n\n${out.join('\n')}`;
document.title = failed ? 'BŁĄD' : 'OK';
