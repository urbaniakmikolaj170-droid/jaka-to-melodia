# Jaka to melodia? – gra klasowa

Node.js + Express + Socket.IO. Muzyka gra tylko na komputerze prowadzącego, telefony mają przycisk BUZZ.
Kolejność zgłoszeń i czas (punkty) ustala wyłącznie serwer.

## Uruchomienie lokalne
1. Zainstaluj Node.js 18+ (nodejs.org).
2. W folderze projektu: `npm install`, potem `npm start`.
3. Otwórz http://localhost:3000. (`npm test` uruchamia testy logiki gry.)
Lokalnie telefony muszą być w tej samej sieci – do gry przez internet wdróż aplikację (niżej).

## Wdrożenie publiczne (GitHub + Render)
1. Wgraj folder do nowego repozytorium na GitHub (bez `node_modules`).
2. render.com → New → Web Service (lub Blueprint – plik `render.yaml` jest gotowy) → wybierz repozytorium.
3. Build: `npm install`, Start: `npm start`, plan Free. Render obsługuje WebSocket i HTTPS.
4. Po wdrożeniu dostaniesz adres `https://nazwa.onrender.com`. Darmowy plan usypia aplikację po bezczynności – otwórz stronę ~1 min przed lekcją.
Uwaga: pokoje są w pamięci serwera; restart serwera kasuje trwające gry.

## Przebieg lekcji
1. Wejdź na adres aplikacji na komputerze. Wpisz nazwy drużyn i uczestników.
2. Dodaj utwory: linki YouTube (można sprawdzić przyciskiem „Sprawdź”) i/lub pliki MP3/WAV/M4A/OGG.
3. Kliknij ROZPOCZNIJ GRĘ – pojawią się kody QR. Każda drużyna skanuje swój kod (niebieski/czerwony) swoim telefonem.
   Zielona kropka na dole ekranu oznacza połączony telefon. Okno QR wrócisz przyciskiem „Telefony / QR”.
4. START RUNDY → muzyka gra (max 10 s) → BUZZ zatrzymuje muzykę. Kliknij uczestnika, który odpowiedział,
   potem POPRAWNA/BŁĘDNA. Po błędnej odpowiedzi druga drużyna dostaje szansę (muzyka wznawia się, a zegar stoi na czas odpowiedzi).
5. Pełny ekran: przycisk „Pełny ekran”. Na tablicy nie ma tytułów ani listy utworów.
6. ZAKOŃCZ GRĘ → ekran końcowy z konfetti.

## Uwagi
- Biblioteka (zwłaszcza pliki audio) jest w pamięci przeglądarki prowadzącego – nie odświeżaj strony w trakcie gry.
  Odświeżenie telefonu jest bezpieczne: łączy się ponownie sam z tym samym adresem.
- Przeglądarka może wymagać jednego kliknięcia na stronie, zanim pozwoli na dźwięk (START RUNDY jest takim kliknięciem).
- YouTube: tylko oficjalny odtwarzacz IFrame; filmy z zablokowanym osadzaniem zgłoszą błąd.
