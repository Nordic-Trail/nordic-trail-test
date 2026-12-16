# NORDIC TRAIL — dokumenty robocze, PL
Wersja 0.1 · 9 grudnia 2026 · STAGING. NIE PUBLIKOWAĆ jako obowiązujących dokumentów. Rejestracja pozostaje wyłączona. Pola [DO UZUPEŁNIENIA] wymagają decyzji operatora i weryfikacji prawnej.

## A. Regulamin korzystania z aplikacji — projekt

### 1. Operator i zakres
Operatorem NORDIC TRAIL jest [DO UZUPEŁNIENIA: podmiot, dane kontaktowe i właściwe informacje identyfikacyjne]. Aplikacja umożliwia przeglądanie map, planowanie wypraw, zapisywanie i eksportowanie tras oraz dodawanie punktów dotyczących terenu. STAGING jest środowiskiem testowym; funkcje mogą być zmieniane, ograniczone lub niedostępne. Nie przechowuj w nim jedynych kopii ważnych danych. Zakres dostępu, warunki wieku i zasady udziału w testach: [DO UZUPEŁNIENIA]. 

### 2. Konto
Konto służy do korzystania z funkcji wymagających logowania. Projekt rejestracji przewiduje adres e-mail, hasło, potwierdzenie adresu i odrębną akceptację regulaminu. Chroń dane logowania; w razie utraty dostępu korzystaj z funkcji odzyskiwania hasła. Nie korzystaj z cudzego konta bez uprawnienia. Zasady rozwiązania umowy, zamknięcia konta i kontaktu z operatorem: [DO UZUPEŁNIENIA].

### 3. Mapy i planowanie
Dane mapowe i informacje użytkowników mogą być niekompletne, nieaktualne lub błędne. Wyznaczenie trasy nie potwierdza prawa przejazdu, wejścia, parkowania ani aktualnego stanu drogi. Stosuj obowiązujące przepisy, oznakowanie, ograniczenia właściciela terenu oraz zasady ochrony przyrody. Nie korzystaj z aplikacji w sposób rozpraszający podczas prowadzenia pojazdu. Nie traktuj jej jako usługi ratunkowej lub gwarancji bezpiecznego dotarcia do celu.

### 4. Punkty i treści użytkowników
Dodawaj wyłącznie informacje, do których udostępnienia masz prawo. Nie publikuj danych osobowych innych osób, prywatnych adresów ani informacji naruszających prawa innych. Rozróżniaj punkty prywatne i przeznaczone do publikacji. Publiczne punkty podlegają moderacji; zatwierdzenie nie oznacza potwierdzenia informacji w terenie. Zgłaszaj błędy i zmiany w rzeczywistym stanie dróg. Operator może ograniczyć widoczność treści naruszających zasady, z zachowaniem obowiązujących praw użytkownika. Procedura uzasadnień i odwołań: [DO UZUPEŁNIENIA].

### 5. Zapis i eksport
Trasy mogą być zapisywane lokalnie lub na koncie zgodnie z dostępnymi funkcjami. Usunięcie danych przeglądarki może skasować lokalne zapisy. Eksport GPX pozwala zachować osobną kopię trasy. Nie publikuj tras zawierających informacje o osobach bez właściwego uprawnienia.

### 6. Dostępność, prawa i odpowiedzialność
Aplikacja w fazie testów może zawierać usterki. Powyższe informacje nie wyłączają praw wynikających z obowiązujących przepisów ani odpowiedzialności, której nie można prawnie ograniczyć. Warunki świadczenia usługi, tryb reklamacji, zmiany regulaminu i zasady zakończenia korzystania: [DO UZUPEŁNIENIA przed publikacją].

### 7. Licencje i kontakt
Dane mapowe OpenStreetMap podlegają warunkom właściwej licencji. Pozostałe źródła i biblioteki należy wymienić wraz z wymaganymi oznaczeniami. Kontakt do operatora: [DO UZUPEŁNIENIA].

## B. Polityka prywatności — projekt

### 1. Administrator danych
Administratorem danych jest [DO UZUPEŁNIENIA: nazwa/imię i nazwisko podmiotu odpowiedzialnego, dane kontaktowe, adres do spraw prywatności; inspektor ochrony danych, jeśli wymagany]. 

### 2. Dane i cele
- Konto: adres e-mail, identyfikator konta, informacje o sesji i uwierzytelnianiu. Hasło jest przekazywane do systemu uwierzytelniania Supabase; nie powinno być zapisywane w kodzie ani w zwykłych tabelach aplikacji.
- Punkty i trasy: współrzędne, rodzaj/status punktu, notatki, geometria trasy, nazwa, czas utworzenia/zmiany i powiązanie z kontem w zakresie zapisów na koncie; zgłoszenia i informacje moderacyjne.
- Dane techniczne: adres IP i dane połączenia mogą być przetwarzane przez dostawców usług. Zakres logów, identyfikatorów i metadanych wymaga potwierdzenia.
- Wiadomości: adres e-mail oraz dane potrzebne do dostarczania i obsługi wiadomości uwierzytelniających.
- Rejestracja i akceptacja regulaminu: planowane, jeszcze nieaktywne. Docelowo wersja dokumentu i data akceptacji; sposób bezpiecznego zapisu do weryfikacji.

### 3. Podstawy prawne — do zatwierdzenia
Proponowana podstawa dla danych niezbędnych do realizacji usługi konta i zapisów: art. 6 ust. 1 lit. b RODO, jeśli relacja umowna rzeczywiście to uzasadnia. Dla ochrony przed nadużyciami i moderacji: art. 6 ust. 1 lit. f, po ocenie niezbędności i interesów osób. Dla obowiązków prawnych: lit. c, jeśli konkretny obowiązek ma zastosowanie. Dla dobrowolnego routingu online: [DO UZUPEŁNIENIA po analizie właściwej podstawy, obecnie mechanizm zgody na routing]. Nie utożsamiać akceptacji regulaminu ani przeczytania polityki prywatności ze zgodą na wszystkie operacje. Ustalić konsekwencje niepodania poszczególnych danych.

### 4. Odbiorcy i usługi zewnętrzne
W aktualnej wersji zidentyfikowano: Supabase (uwierzytelnianie i dane konta, projekt STAGING w regionie UE), Brevo (dostarczanie poczty), GitHub Pages (hosting), OpenStreetMap (kafelki/dane mapowe), Valhalla/FOSSGIS (routing online), jsDelivr (biblioteki). Kod planera wskazuje także API OpenStreetMap. Dostawcy mogą otrzymywać dane połączenia; usługa routingu otrzymuje współrzędne i rodzaj podróży, a przy kontroli dróg może otrzymać geometrię odcinka. Zweryfikować role każdego dostawcy, warunki świadczenia usług, umowy powierzenia, podwykonawców i ewentualne transfery poza EOG oraz ich podstawy i zabezpieczenia. Nie deklarować braku transferów bez weryfikacji.

### 5. Prywatne i publiczne zapisy
Prywatne zapisy na koncie nie są przeznaczone do publikacji. Punkty oznaczone do publikacji i zatwierdzone mogą być dostępne innym osobom. Zakres rzeczywiście widocznych pól, danych autora oraz skutki wycofania publikacji wymagają potwierdzenia przed wydaniem regulaminu.

### 6. Pamięć urządzenia i routing
Aplikacja wykorzystuje pamięć lokalną m.in. dla ustawień, szkiców i zapisów lokalnych oraz pamięć sesji przeglądarki dla logowania. Obecny wybór routingu jest zapisywany lokalnie i można go zmienić w sekcji O aplikacji. Bez tego wyboru aplikacja umożliwia szkic lokalny bez obliczeń online. Zweryfikować wszystkie mechanizmy przechowywania i podstawy ich użycia według szwedzkich zasad ochrony prywatności w komunikacji elektronicznej. Zgoda na routing nie jest warunkiem utworzenia konta.

### 7. Okresy przechowywania
[DO UZUPEŁNIENIA osobno: konto, prywatne i publiczne punkty, trasy, zgłoszenia, logi, kopie zapasowe, e-mail i zapisy akceptacji]. Należy ustalić procedurę usuwania konta oraz danych powiązanych, w tym wyjątków prawnych i cyklu kopii zapasowych. Nie obiecywać funkcji samodzielnego usunięcia konta, której jeszcze nie ma.

### 8. Prawa osób
W zakresie przewidzianym przez RODO przysługuje prawo dostępu, sprostowania, usunięcia, ograniczenia przetwarzania, przenoszenia danych, sprzeciwu i cofnięcia zgody, jeśli zgoda stanowi podstawę przetwarzania. Cofnięcie zgody nie wpływa na zgodność z prawem wcześniejszego przetwarzania. Kontakt w sprawie praw: [DO UZUPEŁNIENIA]. Skargę można złożyć do właściwego organu nadzorczego, w Szwecji Integritetsskyddsmyndigheten (IMY), https://www.imy.se/.

### 9. Bezpieczeństwo i decyzje automatyczne
Aplikacja wykorzystuje uwierzytelnianie oraz kontrolę dostępu na poziomie danych; nie oznacza to gwarancji całkowitego bezpieczeństwa. Zweryfikować środki techniczne i organizacyjne oraz procedury incydentów. Ustalić, czy istnieje zautomatyzowane podejmowanie decyzji w rozumieniu art. 22 RODO; nie utożsamiać obliczenia trasy z taką decyzją bez analizy.

## C. Lista przed publikacją
- Ustalenie operatora, kontaktu, warunków wieku i podstaw prawnych; konsultacja z odpowiedzialnym dorosłym/prawnikiem, jeśli potrzebna.
- Weryfikacja dostawców, licencji, transferów, retencji, widoczności danych, procedury zamknięcia konta oraz praw użytkowników.
- Weryfikacja wymagań ochrony konsumentów i ewentualnych obowiązków dotyczących treści publicznych.
- Przygotowanie dokumentów PL/SV/EN, zatwierdzenie wersji oraz sprawdzenie dostępności bez logowania.
- Weryfikacja ustawień potwierdzania e-mail, ograniczeń nadużyć, zapisu wersji akceptowanego regulaminu i możliwości zmiany dobrowolnych ustawień.
- Nie aktywować rejestracji przed zakończeniem powyższych punktów.

## Źródła do weryfikacji
- RODO, art. 5–7, 12–14, 15–22: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679
- IMY, zakres polityki prywatności: https://www.imy.se/vanliga-fragor-och-svar/vad-ska-en-integritetspolicy-innehalla/
- IMY, podstawy prawne: https://www.imy.se/verksamhet/dataskydd/det-har-galler-enligt-gdpr/rattslig-grund/
- IMY, różnica między akceptacją umowy a zgodą: https://www.imy.se/privatperson/dataskydd/vi-guidar-dig/for-dig-som-kund/
- PTS, pamięć urządzenia i cookies: https://www.pts.se/internet-och-telefoni/kakor-cookies/
