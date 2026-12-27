# Kalorie

Prywatny dziennik kalorii na iPhone'a: skaner kodów, ręczne wpisy i treningi doliczane automatycznie.

## Jak liczy

- Cel dnia = kalorie bez treningu + korekta + kalorie z treningów.
- Białko i tłuszcz mają limit w g/kg masy ciała. Trening go nie zmienia.
- Węglowodany dostają całą resztę, więc każde 100 kcal z treningu to do 25 g węglowodanów więcej.

## Skąd są dane

- **Produkty:** [Open Food Facts](https://world.openfoodfacts.org) (licencja ODbL). Brakujący produkt wpisuje się raz z etykiety, a potem skan go rozpoznaje.
- **Treningi:** intervals.icu, ostatnie 14 dni, przy otwarciu aplikacji i po powrocie do niej (nie częściej niż co 5 minut) oraz po „Odśwież”.
- **Kody:** EAN-8, EAN-13, UPC-A oraz QR i DataMatrix w standardzie GS1. Zwykły QR z linkiem reklamowym nie zawiera numeru produktu.

## Prywatność

Dziennik i klucz API są tylko w pamięci przeglądarki telefonu (`localStorage`). Klucza nie ma w repo ani w kopii zapasowej. Do Open Food Facts trafia tylko numer kodu.

## Praca nad kodem

Czysty HTML, CSS i JavaScript, bez budowania i instalowania zależności.

```bash
python3 -m http.server 8123 --bind 127.0.0.1
```

Aplikacja: http://localhost:8123, testy: http://localhost:8123/tests/

Czytnik kodów to [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.9 z jsDelivr. Przy zmianie wersji trzeba poprawić adres i sumy kontrolne w `js/scanner.js` oraz adres w CSP w `index.html`. Po zmianie listy plików aplikacji podbij `CACHE` w `sw.js`.
