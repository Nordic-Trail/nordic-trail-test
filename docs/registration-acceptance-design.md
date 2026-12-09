# UI14 — model akceptacji regulaminu (projekt techniczny)
9 grudnia 2026 · STAGING · do przeglądu przed wdrożeniem.

## Rozdzielenie dokumentów i ustawień
- Regulamin: wymagane świadome potwierdzenie konkretnej opublikowanej wersji przed rozpoczęciem korzystania z funkcji konta.
- Polityka prywatności: informacja dostępna bez logowania; jej udostępnienie nie stanowi zgody na wszystkie operacje przetwarzania.
- Routing: niezależne, opcjonalne ustawienie, z możliwością wycofania; obecny mechanizm nie zmienia się w UI14.

## Proponowane dane
- Wersje regulaminu: identyfikator wersji, język, data publikacji, odnośnik do niezmiennej treści lub jej skrót; status obowiązywania ustalany przez operatora.
- Rejestr akceptacji: identyfikator użytkownika, identyfikator zaakceptowanej wersji, język dokumentu i czas akceptacji nadany przez serwer.
- Unikalność akceptacji dla pary konto–wersja. Nie zbierać dodatkowych danych identyfikujących, takich jak IP, bez uzasadnienia.
- Okres przechowywania i usuwanie powiązanych rekordów wymagają decyzji przed wdrożeniem.

## Proponowany przebieg
1. Formularz pokazuje opublikowany regulamin i osobne pole jego akceptacji, bez domyślnego zaznaczenia.
2. Użytkownik potwierdza e-mail. Nie ufać wersji, identyfikatorowi konta ani czasowi akceptacji przekazanym wyłącznie przez klienta lub user_metadata.
3. Po potwierdzeniu konta aplikacja odczytuje aktualną wersję dokumentu z serwera i uzyskuje wyraźne potwierdzenie, jeśli brak wiarygodnego zapisu dla tej wersji.
4. Operacja serwerowa zapisuje akceptację dla uwierzytelnionego użytkownika (auth.uid()), sprawdza aktualność wersji i nadaje czas. Ponowienie jest idempotentne. Brak zapisu lub błąd nie może zostać uznany za akceptację.
5. Docelowe egzekwowanie warunku dla chronionych funkcji wymaga analizy istniejących RLS i RPC, testów oraz osobnej akceptacji migracji. Ustalić przejście dla istniejących kont testowych. Nie nadawać roli administratora z metadanych rejestracji.
6. Nowa wersja regulaminu: użytkownik ma dostęp do treści i informacji o zmianach. Zasady ponownej akceptacji wymagają zatwierdzenia prawnego.

## Kryteria bezpieczeństwa przed włączeniem
- RLS na tabelach dostępnych przez API; brak dostępu anonimowego do prywatnych akceptacji, brak możliwości odczytu cudzych rekordów i samodzielnej edycji historii.
- Ograniczony zapis przez sprawdzoną operację serwerową, bez kluczy tajnych w kliencie.
- Testy: niepotwierdzone konto, brak akceptacji, stara wersja, próba zapisu dla innej osoby, ponowienie zapisu, błąd sieci oraz dobrowolny routing wyłączony.
- Potwierdzić ustawienia rejestracji i weryfikacji e-mail w Supabase, ograniczenia nadużyć i kompletność dokumentów.
- Ustalić sposób udokumentowania akceptacji w momencie zawarcia umowy; powyższa ścieżka po potwierdzeniu adresu jest propozycją, nie ostatecznym rozwiązaniem prawnym.

## Stan
Projekt techniczny, nie migracja SQL. Nie utworzono tabel, funkcji RPC ani reguł RLS. Rejestracja i zapis akceptacji pozostają nieaktywne.
