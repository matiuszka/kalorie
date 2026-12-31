# Zasady pracy nad projektem

Statyczna PWA dla jednej osoby, używana na iPhonie. Czysty HTML, CSS i JavaScript (moduły ES), bez Node, budowania i frameworków. Interfejs, komentarze, dokumentacja i opisy commitów są po polsku.

## Mapa kodu

| Plik | Rola |
|---|---|
| `js/calc.js` | Obliczenia: cele, porcje, miary, rozpoznawanie kodów. Bez DOM i sieci. |
| `js/store.js` | Stan w `localStorage`, klucz API, kopia zapasowa. |
| `js/api.js` | Open Food Facts i intervals.icu. |
| `js/backends.js` | Lista miejsc, do których idą sumy dnia (na razie Intervals.icu). |
| `js/scanner.js` | Kamera i czytnik zxing-wasm. |
| `js/foods.js` | Wbudowane produkty bez kodu kreskowego. |
| `js/version.js` | Numer wydania, po którym aplikacja poznaje nową wersję. |
| `js/app.js` | Ekrany i zdarzenia. |
| `sw.js` | Tryb offline. |
| `tools/posilki.py` | Zapis posiłków z rozmowy, które aplikacja sama odbiera. |
| `tests/tests.js` | Testy obliczeń uruchamiane w przeglądarce. |
| `tests/ui.js` | Testy układu: prawdziwe ekrany w ramkach 320–440 px, na zmyślonych danych. |

## Zasady, których nie wolno złamać

1. **Repo jest publiczne.** Żadnych kluczy, identyfikatorów sportowca, wagi, dziennika ani innych danych osobistych w kodzie, testach, zrzutach i commitach.
2. **Dziennik użytkownika jest tylko w telefonie i nie da się go odtworzyć.** Zmiany kształtu danych muszą czytać stare dane: nowe pola są opcjonalne, a klucz `kalorie:v1` zostaje. Nowe pole we wpisie lub produkcie dodaj też w `parseBackup` i w teście kopii.
3. **Klucz intervals.icu** nie trafia do kopii zapasowej, adresu URL ani logów.
4. **Teksty z zewnątrz** (nazwy produktów i aktywności) wstawiaj tylko przez `h()`. Nigdy `innerHTML`.
5. **CSP w `index.html`** jest celowo ścisłe. Nowy adres sieciowy dopisz jako możliwie wąską ścieżkę. Style i skrypty inline są zablokowane.
6. **Wartości odżywcze** pochodzą ze sprawdzonego źródła, nigdy z pamięci modelu.

## Jak liczone są cele

- Białko i tłuszcz to stały limit w g/kg. Węglowodany dostają całą resztę kalorii, razem z treningiem.
- `entry.grams` to jedyna podstawa obliczeń. `entry.measure` (`{ name, amount }`) służy tylko do wyświetlania i edycji.
- Opakowanie (`PACK`) wpisuje się w procentach, ale `measure.amount` to nadal część całości (40% = 0.4), więc stare wpisy czytają się tak samo.
- Wpis przechowuje kopię `per100`, więc poprawka produktu nie zmienia historii.
- `product.measures === undefined` oznacza produkt sprzed wprowadzenia miar (zostaną dociągnięte z bazy). Pusta tablica oznacza, że miar nie ma.

## Jak działa wysyłka

- Wysyłamy sumy dnia, nigdy listę produktów. Nowe miejsce to obiekt w `js/backends.js` i adres w CSP.
- `state.sync[id]`: `sent` pamięta ostatnio wysłany rekord dnia, a `queue` dni zmienione w aplikacji. Każda zmiana wpisów musi przejść przez `persistDiary()`, inaczej dzień nie wyśle się sam.
- Automatycznie idą tylko dni z `queue`. Starsze wysyła przycisk, bo nadpisują to, co już jest na koncie.
- Waga idzie tylko z datą jej zmiany w ustawieniach (`state.weights`), żeby nie udawać codziennego ważenia.
- W intervals.icu pole liczbowe czyści wartość -1. `null` nic nie zmienia.

## Suplementy

- `state.supplements` to lista `{ id, name, dose, active, fish }`, a `state.taken[dzień][id]` to `true` (wzięty) albo `'fish'` (zastąpiony tłustą rybą). Widok dnia składa `supplementDay()`.
- Ryba tylko podpowiada, zaznacza zawsze użytkownik. Zaliczenie rybą działa, dopóki ryba jest w dzienniku tego dnia. Rozpoznaje ją po nazwie `isOilyFish()`.
- Odhaczenia zapisuje `persist()`, nie `persistDiary()`, bo nigdzie ich nie wysyłamy. Dawek użytkownika nie wpisuj do kodu.

## Posiłki z rozmowy

Gdy właściciel mówi lub pokazuje na zdjęciu, co zjadł, oszacuj to i zapisz przez `tools/posilki.py` (opis użycia jest w pliku). Nie trzeba do tego zmian w kodzie ani commita.

- Ustal składniki i gramaturę, a wartości na 100 g weź z etykiety, Open Food Facts albo USDA. Policz sumę za porcję i podaj `--gramy`, żeby ilość dało się poprawić w aplikacji.
- Dzień i posiłek bierz z czasu lokalnego właściciela, nie z zegara kontenera. Dopytaj tylko wtedy, gdy brak informacji mocno zmienia wynik.
- W odpowiedzi podaj kalorie, makro i przyjęte założenia, żeby łatwo było je poprawić. Poprawka to `popraw`, nie drugi wpis.
- Droga: notatka w kalendarzu intervals.icu, jedna na dzień, z linią `kalorie:[…]`. Aplikacja czyta ją w `receive()` i niczego tam nie usuwa ani nie zmienia.
- `state.inbox[id]` pamięta odebrany `rev`, a `entry.from` łączy wpis z posiłkiem. Wyższy `rev` nadpisuje wpis, a wpis usunięty w aplikacji nie wraca.
- Posiłków nie zapisuj w repo ani w pamięci projektu.

## Pułapki

- Zdarzenie `close` okna `<dialog>` przychodzi z opóźnieniem. Po operacji asynchronicznej porównaj `sheetId`, zanim zmienisz okno.
- Safari na iPhonie nie ma `BarcodeDetector`, a kamera działa tylko przez HTTPS lub na localhost.
- Pola liczbowe mają `type="text"` i `inputmode="decimal"`, bo użytkownik wpisuje przecinek. Czytaj je przez `num()` lub `amount()`.
- Pola formularza muszą mieć czcionkę co najmniej 16 px, inaczej iOS powiększa stronę.
- Daty licz lokalnie przez `dateKey` i `shiftDate`, nie przez `toISOString`.
- Open Food Facts zwraca `product_quantity` tylko wtedy, gdy w `fields` jest też `quantity`. Zmianę listy pól sprawdź na żywym API, bo testy tego nie wykryją.
- Szukanie po nazwie idzie do `search.openfoodfacts.org/search`, bo API v2 nie szuka w tekście. Pytaj tylko po naciśnięciu przycisku: szukanie przy każdej literze grozi blokadą adresu IP. Tekst przepuść przez `searchWords()`, bo wyszukiwarka czyta składnię Lucene. Tam `brands` jest listą („xx:Piątnica”), a w API v2 tekstem.
- Treningi pobieramy z intervals.icu zamiast ze Stravy: kalorie są te same, a nie trzeba OAuth ani sekretu aplikacji. Aktywności, które intervals.icu ma ze Stravy, mogą przyjść bez kalorii.

## Zmiana i sprawdzenie

```bash
python3 -m http.server 8123 --bind 127.0.0.1
```

Testuj pod `127.0.0.1`, nie `localhost`: to osobna pamięć przeglądarki, a pod `localhost` właściciel może mieć swoje dane. Zanim wyczyścisz lub nadpiszesz `localStorage`, sprawdź, co w nim jest.

1. Otwórz http://127.0.0.1:8123/tests/index.html. Tytuł karty musi brzmieć `OK`. Nowa logika w `calc.js` dostaje test.
2. Otwórz http://127.0.0.1:8123/tests/ui.html. Tytuł karty też musi brzmieć `OK`. Nowy ekran lub stan dopisz do `SCREENS` w `tests/ui.js`. Jeden ekran obejrzysz przez `?szerokosc=320&ekran=skaner`.
3. Przejdź zmieniony ekran w szerokości 375 px, w jasnym i ciemnym motywie. Konsola ma być bez błędów.
4. Gdy dochodzi plik aplikacji, dopisz go do `SHELL` w `sw.js` i podbij `CACHE`.
5. Przy zmianie wersji zxing-wasm popraw razem adres i sumy kontrolne w `js/scanner.js` oraz ścieżkę w CSP.
6. Podbij `VERSION` w `js/version.js` przy każdej zmianie aplikacji. Numer ma być wyższy niż na aktualnym `main`, także gdy w międzyczasie scalono inną gałąź. Bez tego telefon nie pokaże „Jest nowa wersja”.
7. Zaktualizuj README, jeśli zmieniło się coś widocznego dla użytkownika.

## Publikacja

GitHub Pages publikuje gałąź `main` od razu po wypchnięciu, więc push do `main` to wydanie. Pracuj na gałęzi i publikuj dopiero po testach oraz za zgodą właściciela.
