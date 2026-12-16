# NORDIC TRAIL — rejestr decyzji projektowych
Aktualizacja: 29.11.2026. Dokument roboczy projektu (repozytorium jest publiczne; bez danych osobowych, sekretów i prywatnych tras). Nie jest przewodnikiem użytkownika ani deklaracją zgodności prawnej.

## Procedura
Przed każdą zmianą czytać ten rejestr, dokumentację testów i aktualny kod. Rozbieżności zgłaszać przed zmianą. Zatwierdzone decyzje aktualizować z datą; propozycji nie przedstawiać jako decyzji. Zamykać etapy na podstawie konkretnych testów; PASS nie oznacza pełnej certyfikacji. Nie powtarzać niezmienionych testów bez powodu.

## Zatwierdzone kierunki (stan odtworzony z rozmów i dokumentacji)
- MVP dla testerów: 20–22.12.2026, Szwecja, web i Android; scalanie istniejących funkcji zamiast mnożenia prototypów. Darmowe rozwiązania na start; wydatki po akceptacji.
- UI: minimum kontrolek i komunikatów, maksimum czytelności mapy. Panele półprzezroczyste, narzędzia po prawej, dotknięcie mapy zamyka odpowiednie panele; szczegóły w kartach. Karty z czytelnym dostępem do dalszej treści.
- Mapa: grupowanie znaczników; ikony rozróżnialne, własna ikona szlabanu (czerwono-biała belka); samochodowa trasa ciemnoniebieska, piesza ciemnozielona przerywana; żwirowe drogi stonowany brąz, szerokość drogi w karcie, nie osobna niebieska linia.
- Planer: czysta mapa przy otwarciu, zachowanie widoku i warstw przy przejściu między mapami. Zapisane wyprawy przez Moje trasy. Zamknięcie niezapisanych zmian wymaga potwierdzenia. Usuń z mapy nie usuwa zapisu. Start, Cel, Punkt pośredni; etapy samochodowe i piesze odrębne; cofanie, edycja, powrót do parkingu/postoju/biwaku; nakładające się punkty muszą być rozróżnialne. Kliknięcie linii pokazuje szczegóły.
- Routing: samochód nie może być kierowany na szlaki/chodniki niedostępne dla aut. Nie traktować wyniku jako potwierdzenia legalności, bezpieczeństwa czy przejezdności. Brakujące dojścia oznaczać jednoznacznie, bez sztucznego domknięcia; szkice ręczne i odcinki nieobliczone nie wchodzą do śladów GPX. Valhalla na etapie testów wewnętrznych (27.11); ORS izolowana alternatywa. Nie obchodzić limitów; przed dostępem testerów zweryfikować warunki operatora.
- Komunikaty: zwykłe obliczanie nie powinno przerywać wskazywania punktów; dyskretny status. Ostrzeżenia tylko gdy istotne. Rozwijane sekcje ograniczeń, brakujących fragmentów, zapisu i eksportu.
- Prywatność: O aplikacji → Polityka prywatności zawiera informację o przetwarzaniu i przekazywaniu danych (w tym współrzędnych do routingu); nie powielać bez potrzeby w edytorze. Przed usunięciem obecnej zgody zweryfikować podstawę przetwarzania, wymagania operatora i sposób poinformowania użytkownika; nie uznawać samej publikacji polityki za zgodę. Sekcja O aplikacji obejmuje również źródła, ograniczenia i warunki.
- Dane: wierne nazwy zakazów NVDB/STFS, źródło, organ i link; bez własnej interpretacji prawnej. OSM to obserwacje niezweryfikowane, nie prawny zakaz; środki odcinków są orientacyjne. Dane OSM oddzielone od zatwierdzonych punktów Supabase. Nie importować automatycznie.
- Supabase: prywatne/publiczne punkty, publiczne tylko po zatwierdzeniu i read-only dla innych; moderowane zgłoszenia, zachowana historia. RLS i izolacja kont; bez sekretów w kliencie/repozytorium.
- Przewodnik: tylko istotne zmiany funkcjonalne, bez szczegółowych logów technicznych; oddzielnie od rejestru decyzji.

## Planowane, nie wdrożone lub wymagające doprecyzowania
- Mapa satelitarna/ortofotomapa (zatwierdzona 29.11 jako kierunek rozwoju, bez terminu); RAÄ/Fornsök; offline w zakresie MVP do weryfikacji.
- Szczegółowa preferencja routingu pieszego: najkrótsza droga vs preferencja szlaku.
- Do weryfikacji: kompletność powyższego rejestru względem wcześniejszych decyzji i aktualnego kodu.

## Punkt kontrolny 29.11.2026 — Firefox / MacBook
Wersja staging-integration-20261123, kod integracji OSM 682107b95f1b553fbc0ca0e43b72585dff35cf37.
1. PASS: trzy warstwy OSM dostępne w planerze.
2. PASS: niezależne przełączanie warstw, aktualizacja grup, wyłączenie wszystkich.
3. PASS: zachowanie aktywnych warstw i widoku po zamknięciu planera.
4. PASS: zmieniona widoczność z głównej mapy przenosi się do planera (na podstawie znaczników).
5. PASS: karta OSM otwiera się; źródło, identyfikator, daty, brak weryfikacji, tagi i ostrzeżenie widoczne. Link widoczny, nie testowano jego otwarcia.
6. CZĘŚCIOWY: status obliczonej trasy i widoczne oznaczenia OSM, ale nie potwierdzono całej geometrii ani wszystkich trzech aktywnych warstw. Użytkownik zgłosił trudność w odnalezieniu punktu startu oraz rozpraszające okno zgody podczas wytyczania.
Przycięcie nagłówka przy przewijaniu panelu nie zostało potwierdzone jako błąd.
Propozycje do zatwierdzenia/testów: kontrastowe punkty trasy, priorytet nad OSM, nagłówek Warstwy mapy; dyskretne obliczanie z zachowaniem wymagań prywatności. Nie zmieniono kodu ani mechanizmu zgody w tym punkcie kontrolnym.

## Źródła techniczne
- docs/staging-planner-regression-2026-11-27.md
- docs/staging-osm-observations-integration.md (historyczny opis izolowanego pilotażu)
- przewodnik/index.html
- Historia GitHub i zatwierdzenia użytkownika w rozmowach. Rejestr początkowy nie jest pełnym audytem wszystkich historycznych ustaleń.

## Wdrożenie poprawki STAGING — 29.11.2026
Commit 6be93d83b107fb018baaa00de6d0eef525e4fe4a: kontrastowe niebieskie punkty trasy 36 px, biała obwódka, większe cyfry, spójne grupy i nagłówek Warstwy mapy. Odczyt kodu po zapisie potwierdził zmianę; test wizualny oczekuje. Mechanizm zgody na routing pozostaje bez zmian do weryfikacji prywatności. Nie wymaga nowych zapytań routingowych do testu znaczników.

## Wariant kolorystyczny do testu — 29.11.2026
Commit c47348917608748dcd3c18dfb5abd73ef0655620: przywrócono linię samochodową #173f89; punkty i grupy trasy #1b1b1b, biała obwódka i numeracja, średnica 36 px. Oznaczenie parkingu zachowane. Piesza linia i OSM bez zmian. Wariant czarnych punktów oczekuje akceptacji po teście wizualnym. Zgoda na routing bez zmian.

## Test widoku planera — 29.11.2026
Commit 02c1577c767b6f5fc3a420c778173a0d4793d850: na prośbę użytkownika wyłączono automatyczne dopasowanie widoku po dodaniu startu i punktów pośrednich. Dopasowanie po dodaniu celu, obliczeniu i otwarciu zapisanej wyprawy pozostawiono. Test przeglądarkowy oczekuje. Zrzuty potwierdzają widoczność czarnych punktów i niebieskiej linii na Dalvägen, lecz akceptacja kolorystyki i kontrast z aktywnym OSM nadal do potwierdzenia.

## Potwierdzenie testów — 29.11.2026, Firefox / MacBook
PASS: użytkownik potwierdził zachowanie widoku przy dodawaniu punktów zgodnie z założeniem (02c1577). PASS: poprawka desktop 2ca4bb12505ab2ad8f8a2eed6ba9c466b6a5c6cd — przyciski Start, Punkt pośredni, Cel i Zapisz widoczne; obliczona trasa samochodowa 6,4 km, trzy czytelne czarne punkty, niebieska linia, poprawiona legenda. Test wizualny kolorystyki pozytywny, ostateczna akceptacja czarnych punktów i kontrast z aktywnymi warstwami OSM pozostają do potwierdzenia. Otwarte: podwójny nagłówek edytora desktop, zgoda na routing i polityka prywatności, końcowa regresja OSM. Nie potwierdzono ponownie widoku mobilnego po poprawce desktop.

## Zatwierdzony standard kolorystyczny — 29.11.2026
Użytkownik zatwierdził: samochód #173f89 (ciemnoniebieska linia ciągła po obliczeniu), pieszo #17623d (ciemnozielona linia przerywana), numerowane punkty i grupy trasy #1b1b1b (czarne, biała obwódka i numeracja, pojedynczy punkt 36 px). Oznaczenie parkingu i kolorystyka OSM bez zmian. Ten standard zastępuje wcześniejszy wariant niebieskich punktów.
PASS w Firefox na MacBooku: na zrzucie 20:26:45 widoczna obliczona trasa samochodowa 9,9 km, 0,0 km szkicu, trzy czarne punkty i aktywne oznaczenia OSM, czytelny kontrast. Zamknięto test integracji warstw OSM z trasą samochodową na desktopie. Nie jest to weryfikacja legalności przejazdu ani pełna regresja mobilna. Pozostałe: kontrola trasy pieszej i widoku mobilnego, uporządkowanie komunikatu routingu i polityki prywatności, podwójny nagłówek edytora desktop.

## Zachowanie widoku podczas Cofnij/Ponów — 29.11.2026
Użytkownik zgłosił automatyczne oddalenie mapy po cofnięciu punktu pieszego przy punkcie 3. Commit a4249e4d3311d27ff771536bc9ed420ae61db423 usuwa automatyczne fit() ze wspólnej funkcji przywracania historii. Cofnij i Ponów mają zachować środek i zoom mapy. Dane trasy, historia, routing i zapis bez zmian. Test przeglądarkowy oczekuje.

## Potwierdzenie zachowania widoku — 29.11.2026
PASS: użytkownik potwierdził, że po Cofnij mapa zachowała stałą pozycję, a po wskazaniu celu pokazała ogólny widok trasy. Zachowanie zgodne z założeniem; test Ponów nadal otwarty. PASS: zachowanie obliczonego etapu samochodowego i kontynuacja numeracji punktów pieszych, zielony szkic oraz cofnięcie punktu. Limit zapytań osiągnięty, szkic pieszy 1,1 km zachowany; pełne obliczenie etapu pieszego i kontrola z aktywnymi warstwami OSM pozostają otwarte. Nie obchodzić limitów.

## Jednoznaczność oznaczeń OSM — zatwierdzone 29.11.2026
Nadrzędna zasada: ikona, nazwa, podpowiedź i karta informacyjna muszą przekazywać tę samą informację zgodną z klasyfikacją źródłową, zarówno na głównej mapie, jak i w planerze. highway=footway: Ścieżka piesza; highway=path: Ścieżka (nie automatycznie szlak turystyczny); highway=cycleway: Droga rowerowa. barrier=gate: Brama; lift_gate: Szlaban podnoszony; swing_gate: Szlaban obrotowy; bollard: Słupek blokujący. Typ nie potwierdza prawa dostępu ani stanu otwarcia. Nazewnictwo wdrożone w STAGING: 68f74d18b0c6175c16f0508c1152d6477a1de74c i cbf0f3cf5432aeab0025619ad4624dfb41048b62; test przeglądarkowy oczekuje. Grafiki jeszcze niezmienione; należy wykorzystać zatwierdzone wzory i nie utożsamiać wszystkich barier ze szlabanami. Otwarte: audyt połączeń pieszych, przywrócenie zatwierdzonej przerywanej linii pieszej z rozróżnieniem szkicu oraz test mobilny.

## STAGING — 30.11.2026
Commits fe2700028f1c957fcb7b4b2b6f3dde589255567a i 3965af9061b7b7693e4b2d94f67571fa6342cde2: ponowne użycie istniejącego SVG nt-walker bez kijka w pinezkach OSM na obu mapach; przywrócona zielona przerywana linia obliczonej trasy pieszej (10 6); szkic obu trybów jaśniejszy kropkowany (2 9, opacity .48), wariant rozróżnienia szkicu do testu. Routing i dane bez zmian. Nie odnaleziono oryginalnego SVG szlabanu w repozytorium ani wynikach wyszukiwania plików; szlaban i ikona path nadal otwarte. Nie utożsamiać highway=path ze szlakiem turystycznym. Test Samsung oczekuje; publikacja Pages niepotwierdzona.

## Testy mobilne — 30.11.2026, Samsung Internet
PASS: ikona pieszego bez kijka na głównej mapie i w planerze. PASS: zgodność nazw i widocznych danych kart w obu widokach dla footway #636517447, path #1008687166 i gate #453541965. Potwierdzono publikację tych zmian w przeglądarce. Nie testowano jeszcze cycleway, lift_gate, swing_gate ani nowego stylu obliczonej linii pieszej. Do poprawy: różnica przezroczystości kart OSM, informacja o środkach odcinków w ostrzeżeniu karty punktowej bramy, ikony ścieżki, bramy i szlabanów. Nie zmieniono kodu w tym punkcie kontrolnym.

## Ujednolicenie kart OSM — 30.11.2026
Commits 0fbddbae5e7e8eda41dc6217fda316c6a5f00204 i 7e2ca65981918defadadb66548fea3ed9e5e4ee2: usunięto nadpisanie krycia .85 w planerze, zachowując wspólne tło rgba(18,42,29,.40). Ostrzeżenia punktowych przeszkód nie zawierają już informacji o środkach odcinków; informują o niepotwierdzonym stanie otwarcia. Klasyfikacja i grafiki bez zmian. Test mobilny oczekuje.

## Potwierdzenie poprawki kart — 30.11.2026
PASS na Samsung Internet: karta bramy #453541965 w planerze ma półprzezroczyste tło zgodne z główną mapą i kontekstowe ostrzeżenie o niepotwierdzonym stanie otwarcia. Publikacja poprawki w planerze potwierdzona. Częściowe przycięcie nagłówka na zrzucie przy przewinięciu do ostrzeżenia nie stanowi potwierdzonego błędu. Pozostałe typy przeszkód i ikony nadal do testów.

## Wariant ikon przeszkód — 30.11.2026
Commits 9383a2a2a228574ef87acdb8cf91cc8bfac6cf86 i 5837ed9c3701b5a01a1ae7c33ec9bf6a0dba9399: odrębne SVG dla gate, lift_gate, swing_gate, bollard na obu mapach; zachowano brązowe tło. Belki czerwono-białe według zatwierdzonego kierunku, nowe grafiki (nie odzyskany oryginał) do akceptacji. Strzałki oznaczają mechanizm, nie stan otwarcia. Legenda głównej mapy zaktualizowana: ikony przeszkód, zatwierdzony pieszy bez kijka, nazwy Droga rowerowa i Ścieżka. Nie zmieniono routingu ani danych. Test przeglądarkowy i akceptacja grafik oczekują.

## Nazewnictwo warstw planera — 30.11.2026
Na prośbę użytkownika zmieniono etykiety warstw Samochód → Trasa samochodem oraz Pieszo → Trasa pieszo (commit fab658bbe6500b717e0ec3507b9ca5d8e72fde4c). Kafelki wyboru trybu i funkcjonalność bez zmian. Test przeglądarkowy oczekuje.

## Potwierdzenie nazw warstw — 30.11.2026
PASS na Samsung Internet: panel Warstwy mapy pokazuje Trasa samochodem, Trasa pieszo i Punkty trasy. Kafelki Samochód i Pieszo zachowane. Test dotyczy nazw i wyglądu; nie powtarzano testu przełączania warstw. Ikony przeszkód nadal oczekują na test wizualny.

## Szlabany i przeszkody — 30.11.2026
Użytkownik zatwierdził zachowanie nazwy warstwy „Szlabany i przeszkody” oraz czerwony poziomy pasek na słupku. Commits 221023cdc5d2d19345c1a3141b6f49ee5ec58a8a i a22045fda756a092ef925cd9841c4ed825a0af15: poprawiony bollard, obsługa block (Blokada blokowa) i jersey_barrier (Zapora prefabrykowana) w obu mapach, nowe grafiki do akceptacji, material w bezpiecznych tagach, kontekstowe ostrzeżenia dla przeszkód. Legenda głównej mapy zaktualizowana. Kontrola statyczna odczytanego kodu potwierdza symbole, nazwę i zachowanie liczebności pilotażu. Dane Tumba–Lida bez zmian (29 przeszkód), nie dodano fikcyjnych obiektów; nowe typy nie występują w aktualnej paczce. Nie potwierdzono publikacji Pages ani renderowania na Samsungu. Rozszerzenie rzeczywistej paczki wymaga osobnego przeglądu źródła i kontraktu liczebności.

## Ikona OSM Ścieżka — zatwierdzenie 30.11.2026
Użytkownik zaakceptował wizualizację białej wijącej się wstęgi, szerokiej u dołu i zwężającej się ku górze. Zachować istniejący niebieski znacznik bez dodatkowej poświaty; oznacza highway=path, nie potwierdzony szlak turystyczny ani prawo dostępu. Przybliżone odwzorowanie wektorowe wdrożono w obu mapach STAGING: 9bb9695a95a0d2916a7c867f9a2fe60b73fa1b86 i 71869b9c66a3a8b834352e45472225abfed50ee7. Test wizualny na Samsungu oczekuje; publikacja Pages niepotwierdzona.

## Wyjaśnienia kategorii ścieżek — 30.11.2026
Na prośbę użytkownika dodano do kart OSM krótkie opisy path (ogólne przeznaczenie), footway (głównie piesi) i cycleway (głównie rowerzyści), zachowując krótkie nazwy znaczników. Typ nie stanowi potwierdzenia prawa dostępu; ostrzeżenie zaleca sprawdzenie miejscowego oznakowania. Obie mapy: 1878d5d8fb26a90ab4f3c70fc0df31aeac1bc5dc, 54ae6637473e5866d5aa337fa7fc787e6dc6efe9. Bez zmian routingu, ikon i danych. Publikacja i test wizualny oczekują.

## Test ikon i synchronizacja legendy — 30.11.2026
Zrzuty z Samsung Internet: w planerze widoczna nowa ikona path, brama i szlabany obrotowe; w legendzie głównej mapy pozostała stara ikona path i stary opis. Commit 18d89454849ba045480ee3ce49aa7eea0b0fd1e0 synchronizuje grafikę SVG z mapą i skraca opisy trzech kategorii ścieżek zgodnie z kartami. Kontrola statyczna PASS; odświeżona legenda i karty oczekują na test mobilny. Nie potwierdzono publikacji tej poprawki na Pages. Nie zmieniano danych ani routingu.

## Legenda mapy — kierunek zatwierdzony 30.11.2026
Po analizie zrzutów HORSPISTE użytkownik zaakceptował tematyczne uporządkowanie legendy z myślą o rozwoju warstw i ikon. Kierunek: bezpośredni dostęp z mapy, niezależnie od panelu warstw; osobny wysuwany panel w stylu NT, stały nagłówek i zamknięcie, przewijana treść. Kategorie: planowane trasy, szlabany i przeszkody, drogi i ograniczenia, ścieżki piesze i rowerowe, punkty NORDIC TRAIL, oznaczenia mapy podstawowej (tylko faktycznie dostępne oznaczenia). Dalsze kategorie wraz z wdrożeniem nowych warstw. Krótkie wyjaśnienia i zastrzeżenia źródłowe w legendzie, szczegółowa instrukcja w przewodniku. Forma rozwijania kategorii pozostaje decyzją wykonawczą; domyślnie prosty podział nagłówkami, możliwość zwijania przy rozbudowie. Wniosek ze zrzutu Samsung Internet: nowa ikona path i krótkie opisy trzech kategorii są widoczne w legendzie — PASS wizualny. Nowy układ panelu jeszcze niewdrożony.

## Paleta interfejsu — wariant do testów 30.11.2026
Na prośbę użytkownika dodano do planu rozwoju wariant chłodnej szałwii z oliwkowym akcentem. Robocze wartości: tła paneli i kart #435B55, aktywne przyciski i zaznaczenia #626D35, elementy drugorzędne #526861, obramowania #85968C, jasny tekst i ikony #F7F9F6. Zachować dotychczasową przezroczystość paneli jako punkt wyjścia; kontrast sprawdzić na jasnym i ciemnym podkładzie mapy oraz na Samsungu, szczególnie po nałożeniu przezroczystości. Nie zmieniać zatwierdzonych kolorów tras, pinezek, warstw OSM i ostrzeżeń. Najpierw wariant wizualny STAGING do oceny; nie jest to finalna akceptacja wartości HEX ani wdrożenie palety w kodzie aplikacji. Priorytet stabilnego MVP pozostaje bez zmian.

## Osobny panel legendy — wdrożenie 30.11.2026
Użytkownik zatwierdził schemat panelu i polecił kontynuację. STAGING: f9793b925d80ceb7b73f0ea96d45bdf02cb0311a (główna mapa) i fdcd2cd1670cf4acb1f9688286e5c10e8b910b99 (planer). Osobny przycisk obok Warstw, panel otwierany od dołu z nieruchomym nagłówkiem, przewijaną treścią, zamknięciem X, kliknięciem poza panelem i standardową obsługą Escape. W głównej mapie 13 pozycji OSM i NT; w planerze 17 pozycji OSM i tras (samochód, pieszy, szkice, brak połączenia, punkt). Uwzględniono jedynie oznaczenia dostępne w danym widoku. Zachowane ikony, kolory oraz zastrzeżenia źródłowe. Panel ma robocze ciemnozielone tło o kryciu 94% dla czytelności; nie wdrażano palety szałwia/oliwka. Kontrola statyczna odczytanego kodu PASS: unikalne ID, liczba pozycji, sekcje, przewijanie, obsługa otwarcia. Publikacja Pages i rzeczywisty test interakcji na Samsungu oczekują. Nie zmieniano danych, routingu ani logowania.

## Zamknięcie etapu legendy — 30.11.2026
Użytkownik potwierdził oba sposoby zamykania legendy (X oraz dotknięcie poza panelem). Wraz z wcześniejszymi testami wizualnymi głównej mapy i planera, przewijania, stałego nagłówka i kontrastu próbek oznacza to PASS zakresu bieżącego testu mobilnego. Etap legendy zamknięty; ponowna regresja po zmianach interfejsu. Następny etap: audyt wyznaczania tras pieszych na granicy lasu i zabudowań. Nie zmieniano kodu aplikacji.

## Audyt routingu pieszego — obserwacja mobilna 30.11.2026
Zrzuty z Samsunga pokazują obliczony pieszy przebieg z trzema punktami i dłuższym obejściem na granicy lasu i zabudowań; zatwierdzona zielona przerywana linia widoczna (PASS wizualny). Karta bramy OSM node 5095446924 pokazuje barrier=gate bez jawnego access/foot. W paczce pilotażowej Tumba–Lida odnotowano pobliski highway=footway z access=no oraz ścieżki z motor_vehicle=no. Jest to hipoteza wpływu danych dostępu na przebieg, nie potwierdzenie przyczyny. Paczka zawiera środki odcinków, bez pełnej geometrii i węzłów; odczyt bieżącego API OSM niedostępny w narzędziu. Nie znosić ograniczeń dostępu, nie interpretować otwartej bramy jako prawa dostępu. Kolejny krok: osobny test dwóch punktów, odczyt długości obliczonego odcinka i kontrola topologii/znaczników źródłowych. Bez nowych zapytań Valhalla i bez zmian kodu routingu.

## Routing pieszy — powtórzenie testu 30.11.2026
Na nowo obliczona trasa (poprzednia niezapisana) pokazuje w karcie odcinka 1→2 długość 1,0 km, status obliczony OSM i brak ostrzeżenia o niedochodzeniu do punktu. Obejście ponownie zaobserwowane, lecz identyczność współrzędnych niepotwierdzona. Odczyt pełnej geometrii i powiązań węzłów z API OSM niedostępny w użytym narzędziu; przyczyna nadal nieustalona. Następny krok: odczyt współrzędnych publicznych punktów testowych z kolejności punktów, bez ponownego obliczania; porównanie odległości w linii prostej i sprawdzenie topologii. Bez zmian routingu.

## Routing pieszy — dwa testy kontrolne na Samsungu 30.11.2026
PASS funkcjonalny i wizualny: odcinek dwupunktowy 2,8 km oraz trasa z punktem pośrednim (1→2: 705 m, 2→3: 1,9 km; łącznie około 2,6 km, długość drugiego odcinka zaokrąglona). Karty odcinków pokazują obliczony przebieg OSM i zastrzeżenie o niepotwierdzonym prawie dostępu; brak widocznego ostrzeżenia o niedochodzeniu do punktów. Przebieg z punktem pośrednim jest inny, zgodny wizualnie z siecią ścieżek. Nie potwierdzono identyczności współrzędnych końcowych ani pełnej topologii i legalności dostępu. Dotychczasowy profil pedestrian pozostaje bez zmian; przyczyna wcześniejszego obejścia przy zabudowaniach pozostaje hipotezą. Podstawowe testy mobilne routingu pieszego i kart odcinków zaliczone; osobny test faktycznego braku połączenia i regresja mieszanej trasy pozostają otwarte. Nie wykonywano dodatkowych zapytań do Valhalla.

## Routing pieszy — test zachowania nieobliczonego odcinka 30.11.2026
PASS wizualny: dwa punkty, odległość w linii prostej 402 m, bledsza zielona kropkowana linia, karta „Szkic · przebieg nieobliczony”, zastrzeżenie dostępu oraz komunikat potwierdzający zapis. Nie ustalono powodu braku obliczenia (brak odpowiedzi/połączenia lub limit), ponieważ zrzuty nie zawierają komunikatu silnika ani budżetu. Nie potwierdzono zachowania po ponownym otwarciu ani ręcznego szkicu. Zauważono niejednoznaczny komunikat zapisu „szkice: 0” mimo nieobliczonego odcinka; licznik ręcznych szkiców wymaga jasnego określenia lub pominięcia w krótkim komunikacie. Bez zmian routingu.

## Trasa mieszana — częściowy test mobilny 30.11.2026
Zrzuty pokazują cztery numerowane punkty, odrębne kolory szkiców samochodowego i pieszego, poprawne karty 1→2 (samochód, 192 m w linii prostej) i 2→3 (pieszo, 107 m w linii prostej), oba odcinki wyraźnie oznaczone jako nieobliczone. PASS prezentacji szkicu mieszanego i numeracji. Brak potwierdzenia obliczenia etapów, zachowania wcześniej obliczonego odcinka i przyczyny pozostawienia szkiców; sprawdzić komunikat/budżet bez ponawiania zapytań. Nie obchodzić limitów. Bez zmian routingu.

## Potwierdzenie limitu routingu — 30.11.2026
Zrzuty z Samsunga potwierdzają 0 z 6 pozostałych zapytań w sesji testowej, zablokowany przycisk obliczeń, ostrzeżenie i zachowanie szkiców mieszanej trasy. PASS obsługi limitu; pełne obliczenie mieszanej trasy pozostaje otwarte. Nie można retrospektywnie ustalić przyczyny wcześniejszego szkicu pieszego 402 m. Zauważono dodatkowo niespójny równoległy komunikat „Cel dodany. Sprawdź wynik obliczenia przebiegu trasy.” mimo wyczerpanego limitu; do uporządkowania wraz z komunikatami zapisu i otwierania tras. Bez zmian algorytmu i bez dodatkowych zapytań.

## 30.11.2026 — Prywatność i kolorystyka: decyzje oraz testy mobilne
PASS mobilny (Samsung): brak automatycznego okna zgody po wyborze celu, dostęp do O aplikacji z menu planera, czytelna informacja o routingu, domyślnie odznaczona zgoda. Zamknięcie panelu i obliczenia po zmianie zgody niepotwierdzone. Zadanie przed MVP dla testerów (cel 20–22.12.2026): zweryfikować warunki operatora, podstawę prawną i możliwość przeniesienia wyboru dotyczącego routingu do rejestracji, z możliwością późniejszej zmiany ustawień i uzupełnioną polityką prywatności. Nie usuwać świadomej zgody bez weryfikacji; obecny mechanizm sesyjny pozostaje na testy.
Porównanie mobilne wariantu grafitowo-szałwiowego (98770a75) i starej zieleni: użytkownik preferuje jasny grafit, zaakceptował korekty kontrastu. Wariant opt-in theme=graphite: tło #435B55, karty #354944, przyciski dodatkowe #526861, aktywne #626D35, tekst #F7F9F6; poprawka a12a0f7f8c66f0eab0253c5eff99f4508afac049: jasny odnośnik Powrót do mapy, grafit kart Moje trasy, jasne obramowania i cień ikon. Dotychczasowe wartości przezroczystości, geometria, kolory tras i ostrzeżeń bez zmian. Pomarańczowy tylko jako potencjalny przyszły detal, bez wdrożenia. Publikacja i test korekty oczekują; główna mapa jeszcze w dotychczasowej palecie.

## 30.11.2026 — zatwierdzenie palety grafitowo-szałwiowej
PASS wizualny na Samsungu dla planera a12a0f7f: jasny odnośnik, obramowania przycisków, grafitowe karty Moje trasy. Użytkownik zatwierdził paletę jako obowiązującą. Commit 269107ce79ba39c5bef4781bb8cffd96725a04c5 zastosował ją w głównej mapie STAGING i ustawił iframe planera na theme=graphite z wersją a12a0f7f. Kolory tras, ostrzeżeń i istniejące wartości przezroczystości bez zmian, pomarańczowy tylko jako przyszły potencjalny detal. Test publikacji i głównej mapy oraz regresja pozostałych paneli oczekują.

## 30.11.2026 — regresja zintegrowanej palety i zapis tras na Samsungu
PASS wizualny publikacji 269107ce: główna mapa, legenda, warstwy, panel główny z O aplikacji, zintegrowany planer, narzędzia, kompaktowy i rozwinięty edytor. Potwierdzono drugi nagłówek Podsumowanie wyprawy. Drobne pozostałości zieleni w komunikatach i polach do kosmetycznej korekty; etap palety zamknięty w zakresie wizualnym.
PASS otwarcia zapisanej trasy pieszej: trzy punkty, obliczona zielona przerywana linia, krótki komunikat otwarcia, karta punktu z właściwym typem etapu. PASS zachowania zmienionej nazwy punktu po zapisie i ponownym otwarciu (potwierdzenie użytkownika). Dwie pozycje o tej samej nazwie z różnymi datami: odczyt kodu potwierdza, że Otwórz ustawia editingRouteId=null, a Edytuj ustawia ID; zapis po Otwórz tworzy kopię po potwierdzeniu kolizji nazwy. Zapis po Edytuj aktualizuje istniejącą pozycję po potwierdzeniu. Nie stwierdzono utraty danych; do decyzji UX: spójne, jawne Zapisz zmiany / Zapisz jako nową trasę. Test aktualizacji istniejącej trasy przez Edytuj oczekuje. Nie potwierdzono liczby zapytań sieciowych ani identyczności całej geometrii po edycji. Bez zmian kodu aplikacji.

## 30.11.2026 — Automatyczne wersjonowanie tras
Użytkownik zatwierdził automatyczne sufiksy .1, .2, .3 zamiast ostrzeżenia o kolizji nazwy. Wdrożenie planner 398ce64b16368b8e9bd610957e82f56fa087c6bf, integracja d95e70b10a4a92f3a9acd17fd7f0e69aa55b537b. Każdy zapis tworzy odrębną wersję, także po Edytuj; brak nadpisywania. Liczniki wersji przechowywane w archiwum lokalnym, zachowane wcześniejsze zapisy i limit 30 tras. 11 testów logiki PASS, w tym kontynuacja po usunięciu wersji. Samsung PASS: zapis .1 i ponowny zapis .1 jako .2; obie wersje na liście z odrębnymi datami, komunikaty poprawne, brak zgłoszenia dodatkowego okna. Oryginał poza widoczną częścią ostatniej listy; zachowanie numeracji po usunięciu niepotwierdzone na urządzeniu. Podstawowy etap wersjonowania zamknięty. Pozostałe testy: usunięcie tylko z mapy bez kasowania archiwum, GPX, regresja edycji i szkiców.

## 30.11.2026 — Test Usuń z mapy
PASS na Samsungu: potwierdzenie usunięcia bieżącego widoku, zniknięcie punktów trasy z mapy, zachowanie wersji .1 i .2 na liście Moje trasy, komunikat o zachowaniu archiwum. Bez zmian kodu. Do późniejszej kosmetyki: zastąpienie natywnego okna potwierdzenia grafitowym panelem, z zachowaniem ostrzeżenia o utracie niezapisanych zmian. Następny test: eksport GPX zapisanej obliczonej trasy.

## 30.11.2026 — Eksport GPX i import do Locus Map
PASS testu mobilnego eksportu zapisanej obliczonej trasy pieszej oraz importu do Locus Map. Zrzuty potwierdzają wyświetlenie geometrii, odrębne ślady Pieszo — 1 (OSM) 706 m i Pieszo — 2 (OSM) 1,9 km oraz punkty Start, Punkt 2, Cel wycieczki. Kolor niebieski jest sposobem prezentacji w aplikacji odbiorcy. Niewielka różnica długości może wynikać z metody pomiaru; przyczyny nie zweryfikowano. Nie potwierdzono zgodności ze wszystkimi aplikacjami, prowadzenia nawigacji ani eksportu trasy z nieobliczonymi odcinkami. Kolejny test: GPX z brakującym przebiegiem, bez nowych zapytań routingowych; potwierdzić brak eksportu nieobliczonego odcinka jako śladu. Bez zmian kodu.

## 30.11.2026 — Zamknięcie podstawowych testów GPX
PASS na Samsungu: blokada eksportu całkowicie nieobliczonego szkicu (komunikat o braku wyznaczonych odcinków). PASS częściowego eksportu: zrzut pokazuje dwa obliczone odcinki i szkic 3–4, ostrzeżenie o pominięciu jednego odcinka. Ponowny bezpośredni odczyt dwóch przesłanych plików GPX 1.1 potwierdził 3 i 4 punkty wyprawy, po dwa ślady (19 i 74 punkty geometrii), identyczną kolejność współrzędnych obu śladów. Dodatkowy punkt zachowany bez sztucznego przedłużenia geometrii. Podstawowe testy GPX zamknięte. Do kosmetycznej korekty: odmiana liczebników i własny panel potwierdzenia eksportu częściowego, zachować ostrzeżenia. Następny etap: regresja Cofnij/Ponów na istniejącej trasie z dodanym szkicem, bez obliczeń online. Bez zmian kodu.

## 30.11.2026 — Regresja Cofnij/Ponów
Użytkownik potwierdził działanie obu funkcji na Samsungu po teście dodania szkicu do zapisanej trasy. PASS funkcjonalny według potwierdzenia użytkownika; brak osobnego potwierdzenia pozycji/zoomu, numeracji i geometrii po obu operacjach. Bez zmian kodu. Następny test: ponowne otwarcie zapisanego szkicu i kontrola karty odcinka.

## 30.11.2026 — Ponowne otwarcie zapisanego szkicu
PASS wizualny na Samsungu: pieszy odcinek 1–2, odległość w linii prostej 402 m, kropkowana linia, status Szkic · przebieg nieobliczony oraz ostrzeżenie o niepotwierdzonej dostępności i prawie przejazdu lub przejścia. Zachowano status szkicu po ponownym otwarciu. Nie potwierdzono niezależnie ruchu sieciowego. Bez zmian kodu. Kolejny test: ponowne otwarcie zapisanej trasy mieszanej i kontrola typów odcinków bez routingu online.

## 30.11.2026 — Ponowne otwarcie szkicu trasy mieszanej
PASS wizualny na Samsungu: samochód 1–2 (192 m w linii prostej), pieszo 2–3 (107 m), zachowane odpowiednio niebieski i zielony szkic, status nieobliczony i ostrzeżenia. Pełne obliczenie mieszanej trasy i trzeci odcinek niepotwierdzone. Bez zmian kodu. Następny test: ręczny szkic brakującego fragmentu, zapis i odczyt, bez nowych zapytań routingowych.

## 30.11.2026 — Ręczny szkic brakującego fragmentu
Kontrola zapisanej trasy pieszej: odchylenia końców 3/3 m i 3/4 m, prawidłowy brak przycisku rysowania; całkowicie nieobliczona trasa również nie udostępnia tego przycisku. Izolowany test syntetyczny gap-sketch-test.html (commit dc4d56ecfee4b56c69b76db0efa34fd48f15fcf9) z przerwą ok. 111 m, odrębnymi kluczami archiwum, bez obliczeń online i eksportu GPX. Samsung PASS: dodanie dwóch punktów pomocniczych, fioletowa geometria, zachowanie zielonego odcinka, komunikat długości i ostrzeżenie, zapis wyprawy i ponowny odczyt szkicu (potwierdzenie użytkownika i zrzut). Podstawowy test zamknięty w środowisku syntetycznym; osobna regresja przesuwania, usuwania punktów szkicu i anulowania pozostaje otwarta. Bez zmian głównego planera.
