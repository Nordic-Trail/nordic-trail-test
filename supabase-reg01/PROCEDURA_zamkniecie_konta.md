# Zamknięcie konta – procedura ręczna (projekt)

Status: do zatwierdzenia i przećwiczenia na koncie testowym. Zawiera decyzje, których jeszcze nie podjęto.

1. **Prośba** z adresu konta. Przy innym adresie: wiadomość zwrotna na adres konta i odpowiedź z niego.
2. **Propozycja eksportu GPX** przed usunięciem.
3. **Spis zależności:** `91_account_dependencies_readonly.sql`. Tylko odczyt.
4. **Gdy historia moderacji = 0:** usunąć własne zgłoszenia i punkty. Trasy znikną razem z kontem.
5. **Gdy historia moderacji > 0, także u zwykłego użytkownika:** zatrzymać się. Baza zablokuje usunięcie punktu lub zgłoszenia. Potrzebna jest decyzja właściciela: usunąć razem z historią albo zachować punkt bez powiązania z osobą. Druga możliwość wymaga zmiany schematu.
6. **Zgłoszenia innych osób** do punktów tego konta: nie usuwać bez osobnej decyzji. To dane innych użytkowników.
7. **Konto administratora** z decyzjami moderacji: poza tą procedurą.
8. **Akceptacja regulaminu:** według przyjętego okresu przechowywania. Do tego czasu blokuje usunięcie konta.
9. Usunąć konto, ponownie uruchomić spis i sprawdzić listę testerów (`reg01.tester_emails`).
10. Krótka notatka: data i wynik, bez adresu i treści danych.

Nie zmieniać kluczy obcych na automatyczne kasowanie.

**Próba przed włączeniem rejestracji (test 15):** dwa konta testowe. Pierwsze proste. Drugie z zatwierdzonym punktem i rozpatrzonym zgłoszeniem.

Otwarte decyzje: punkty 5 i 8, czas obsługi prośby, usuwanie kont niepotwierdzonych i bez akceptacji.
