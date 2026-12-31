# Kalorie

Prywatny dziennik kalorii na iPhone'a: skaner kodów, miary domowe i treningi doliczane automatycznie.

**Aplikacja:** https://matiuszka.github.io/kalorie/

## Instalacja na iPhonie

1. Otwórz adres w Safari i wybierz Udostępnij → „Dodaj do ekranu początkowego”.
2. Uruchom aplikację z ikony i otwórz **Ustawienia**: waga, kalorie na dzień bez treningu, limity białka i tłuszczu.
3. Wklej klucz API z intervals.icu (Settings → Developer Settings), jeśli chcesz doliczać treningi i wysyłać tam sumy dnia.

Ikona i Safari mają osobną pamięć, więc używaj tylko ikony. Usunięcie ikony może skasować dziennik, dlatego co jakiś czas użyj „Zapisz kopię” w Ustawieniach.

## Aktualizacja

Nowe wydanie pobiera się samo przy uruchomieniu z internetem. Gdy aplikacja czekała w tle, po powrocie pokaże „Jest nowa wersja” z przyciskiem „Odśwież”. Dziennik zostaje. Numer wersji jest na dole Ustawień.

## Co potrafi

- **Skanowanie:** EAN-8, EAN-13, UPC-A oraz QR i DataMatrix w standardzie GS1. Zwykły QR z linkiem reklamowym nie zawiera numeru produktu.
- **Wyszukiwanie po nazwie:** wpisz nazwę lub markę pod plusem. Najpierw widać Twoje produkty, a „Szukaj w Open Food Facts” (albo „szukaj” na klawiaturze) sprawdza całą bazę. Produkty sprzedawane w Polsce są na początku.
- **Opakowanie:** po skanie widać jego wagę i kalorie, a zjedzoną część można podać w procentach. Gdy baza nie zna wagi, wystarczy raz przepisać ją z etykiety.
- **Miary:** porcja z bazy, a do tego własne, np. kromka, sztuka lub łyżka. Można zważyć kilka sztuk naraz, a aplikacja policzy wagę jednej.
- **Wpisy ręczne:** na 100 g (produkt zostaje zapamiętany) albo za całą porcję.
- **Posiłki z rozmowy:** opisz Claude w projekcie, co zjadłeś, albo pokaż zdjęcie. Claude szacuje kalorie i makro, a wpis pojawia się w dzienniku po otwarciu aplikacji. Ilość można potem poprawić jak w każdym wpisie. Wymaga klucza intervals.icu w ustawieniach. Aplikacja odbiera posiłki z ostatnich 14 dni.
- **Treningi:** z ostatnich 14 dni, po otwarciu aplikacji i po powrocie do niej (nie częściej niż co 5 minut) oraz po „Odśwież”. Każdy można odznaczyć.
- **Wysyłka do Intervals.icu:** kalorie, białko, tłuszcz i węglowodany zjedzone danego dnia trafiają tam po każdej zmianie w dzienniku, a waga po zmianie w ustawieniach. Bez internetu czekają na następną okazję. „Wyślij teraz” na dole dnia wysyła też starsze dni. Automat można wyłączyć w ustawieniach.
- **Tydzień:** kalorie każdego dnia względem celu, a do tego średnia dzienna, bilans, średnie makro i suma treningów. Dotknij dnia, aby go otworzyć.
- **Suplementy:** lista do odhaczania na dole dnia. Pod „Zmień” włączasz te, które teraz bierzesz, wpisujesz dawki i dodajesz własne. Wyłączony na czas przerwy znika z dnia, a dawne odhaczenia zostają. Gdy w dzienniku jest tłusta ryba (np. łosoś, makrela, śledź), aplikacja podpowie, że omega 3 można zaliczyć rybą. Tę samą możliwość masz przy dodawaniu ryby. Odhaczenia zostają w telefonie.
- **Offline:** dziennik i zapisane produkty działają bez internetu.

## Jak liczy

- Cel dnia = kalorie bez treningu + korekta + kalorie z treningów.
- Białko i tłuszcz mają limit w g/kg masy ciała. Trening go nie zmienia.
- Węglowodany dostają całą resztę, więc każde 100 kcal z treningu to do 25 g węglowodanów więcej.
- Podsumowanie tygodnia (od poniedziałku) liczy średnią i bilans tylko z zakończonych dni, które mają wpisy. Cele także dawnych dni wynikają z obecnych ustawień.

## Dane i prywatność

- Produkty pochodzą z [Open Food Facts](https://world.openfoodfacts.org) (licencja ODbL). Trafia tam tylko numer kodu albo szukana nazwa, dopiero gdy naciśniesz „Szukaj”.
- Treningi pochodzą z [intervals.icu](https://intervals.icu).
- Do intervals.icu trafiają tylko sumy dnia i waga, o ile podasz klucz. Zastępują to, co jest tam w tych polach. Lista produktów zostaje w telefonie.
- Wyjątkiem są posiłki z rozmowy: Claude zapisuje je w kalendarzu intervals.icu jako notatkę „Posiłki z rozmowy”, skąd odbiera je aplikacja. Notatkę można potem usunąć, wpis w dzienniku zostanie.
- Pełny dziennik i klucz API są tylko w pamięci przeglądarki telefonu. Klucza nie ma w repo ani w kopii zapasowej.

## Uruchomienie lokalne

Nie ma budowania ani zależności do instalowania:

```bash
python3 -m http.server 8123 --bind 127.0.0.1
```

Aplikacja: http://localhost:8123/, testy: http://localhost:8123/tests/index.html (obliczenia) i http://localhost:8123/tests/ui.html (układ ekranów)

Zasady pracy nad kodem, także dla agentów AI, są w [AGENTS.md](AGENTS.md).
