#!/usr/bin/env python3
"""Zapisuje posiłki z rozmowy z Claude, żeby aplikacja sama dopisała je do dziennika.

Trafiają do jednej notatki dziennie w kalendarzu intervals.icu. Dane logowania dokłada środowisko
sesji, więc nie ma ich tutaj. Nie zapisuj w repo tego, co ten skrypt wypisze: to dane osobiste.

  posilki.py dodaj 2026-01-31 Obiad "Makaron z pesto" --gramy 350 --kcal 620 --bialko 18 --tluszcz 27 --wegle 74
  posilki.py popraw 2026-01-31 ID --gramy 250 --kcal 440 --bialko 13 --tluszcz 19 --wegle 53
  posilki.py usun 2026-01-31 ID
  posilki.py lista 2026-01-31
"""
import argparse
import datetime
import json
import re
import secrets
import urllib.request

API = 'https://intervals.icu/api/v1/athlete/0/events'
MEALS = ['Śniadanie', 'Obiad', 'Kolacja', 'Przekąski', 'Na treningu']  # jak w js/app.js
FIELDS = {'gramy': 'grams', 'kcal': 'kcal', 'bialko': 'protein', 'tluszcz': 'fat', 'wegle': 'carbs'}


def call(method, url, body=None):
    # Cloudflare przed intervals.icu odrzuca domyślny User-Agent Pythona.
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data, {'Content-Type': 'application/json', 'User-Agent': 'curl/8'}, method=method)
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read() or 'null')


def load(day):
    """Zwraca id notatki z tego dnia (albo None) i zapisane w niej posiłki."""
    for e in call('GET', f'{API}?oldest={day}&newest={day}&category=NOTE'):
        if e.get('external_id') == f'kalorie-{day}':
            found = re.search(r'^kalorie:(\[.*\])\s*$', e.get('description') or '', re.M)
            if not found:
                raise SystemExit('Notatka z tego dnia jest zmieniona i nie da się jej odczytać. Nic nie zapisano.')
            return e['id'], json.loads(found[1])
    return None, []


def line(m):
    if m.get('removed'):
        return f"{m['name']}: usunięte"
    grams = f", {m['grams']:g} g" if m.get('grams') else ''
    return (f"{m['meal']}: {m['name']}{grams}, {m['kcal']:g} kcal, "
            f"B {m['protein']:g}, T {m['fat']:g}, W {m['carbs']:g}")


def store(day, note, meals):
    text = '\n'.join(map(line, meals)) + '\n\nkalorie:' + json.dumps(meals, ensure_ascii=False, separators=(',', ':'))
    if note:
        call('PUT', f'{API}/{note}', {'description': text})
    else:
        call('POST', f'{API}?upsertOnUid=false', {
            'category': 'NOTE', 'start_date_local': f'{day}T00:00:00', 'name': 'Posiłki z rozmowy',
            'external_id': f'kalorie-{day}', 'description': text,
        })
    if load(day)[1] != meals:
        raise SystemExit('Notatka zapisała się inaczej, niż powinna. Sprawdź ją w kalendarzu.')


def positive(text):
    value = float(text.replace(',', '.'))
    if not 0 <= value < 20000:
        raise argparse.ArgumentTypeError('liczba od 0 do 20000')
    return value


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    for cmd in ('dodaj', 'popraw', 'usun', 'lista'):
        s = sub.add_parser(cmd)
        s.add_argument('dzien', type=lambda d: datetime.date.fromisoformat(d).isoformat())
        if cmd == 'dodaj':
            s.add_argument('posilek', choices=MEALS)
            s.add_argument('nazwa')
        elif cmd != 'lista':
            s.add_argument('id')
        if cmd == 'popraw':
            s.add_argument('--posilek', choices=MEALS)
            s.add_argument('--nazwa')
        if cmd in ('dodaj', 'popraw'):
            for f in FIELDS:
                s.add_argument(f'--{f}', type=positive, required=cmd == 'dodaj' and f != 'gramy')
    a = p.parse_args()

    note, meals = load(a.dzien)
    if a.cmd != 'lista':
        if a.cmd == 'dodaj':
            meal = {'id': secrets.token_hex(5), 'rev': 1}
            meals.append(meal)
        else:
            meal = next((m for m in meals if m['id'] == a.id and not m.get('removed')), None)
            if not meal:
                raise SystemExit('Nie ma takiego posiłku tego dnia.')
            meal['rev'] += 1
        if a.cmd == 'usun':
            meal['removed'] = True
        else:
            new = {'meal': a.posilek, 'name': a.nazwa and ' '.join(a.nazwa.split())[:120],
                   **{key: getattr(a, f) for f, key in FIELDS.items()}}
            meal.update({k: v for k, v in new.items() if v is not None})
            calc = 4 * meal['protein'] + 9 * meal['fat'] + 4 * meal['carbs']
            if abs(calc - meal['kcal']) > max(30, meal['kcal'] * 0.25):
                print(f"UWAGA: z makro wychodzi {calc:.0f} kcal, a podano {meal['kcal']:g}. Sprawdź i ewentualnie popraw.")
        store(a.dzien, note, meals)
    for m in meals:
        print(m['id'], line(m))


if __name__ == '__main__':
    main()
