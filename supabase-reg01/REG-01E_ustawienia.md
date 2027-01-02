# REG-01E: ustawienia Supabase STAGING

Wykonuje ChatGPT po osobnym zleceniu właściciela. Ten plik niczego nie zmienia.

## Kolejność

1. Opublikować nową confirm.html i sprawdzić, że działa pod adresem z szablonu.
2. **Confirm signup** (Authentication → Emails): temat „Rozpoczęto zakładanie konta NORDIC TRAIL”, treść z `1_confirm_signup_bez_linku.html`. Zapisać datę i godzinę zmiany.
3. **Reset password**: temat „Ustaw hasło – NORDIC TRAIL”, treść z `2_reset_password_ustaw_haslo.html`.
4. Odczytać ważność linków z wiadomości i liczbę niepotwierdzonych kont (sama liczba, bez adresów).
5. Odczekać ważność linków, licząc **od godziny z kroku 2**.
6. Limit wysyłki: jedna rejestracja to dwie wiadomości.
7. Próby 10–18 na syntetycznych adresach. Rejestrację otworzyć dopiero po zaliczeniu 10–15, 17 i 18.

## Warunki bezpieczeństwa

- Szablon „Confirm signup” **nigdy** nie może zawierać `{{ .ConfirmationURL }}`, `{{ .Token }}` ani `{{ .TokenHash }}`. Tamten link potwierdza adres, ale zostawia hasło wpisane przez osobę, która pierwsza podała adres.
- W szablonie „Reset password” adres musi kończyć się na `type=recovery`.
- „Require current password when updating” zostaje wyłączone. „Confirm email” zostaje włączone.

## Próby na STAGING

Obca osoba = drugi, syntetyczny użytkownik testu. X = jej hasło, Y = hasło właściciela skrzynki.

| Nr | Próba | Oczekiwany wynik |
|---|---|---|
| 10 | Obca osoba rejestruje adres z X przez API. Właściciel ustawia Y | X nie loguje w żadnym momencie |
| 11 | Jak 10, ale strona zamknięta zaraz po potwierdzeniu adresu | X nie loguje, reset działa |
| 12 | Wielokrotne logowanie X wprost przez API podczas potwierdzania | brak wydanego tokenu |
| 13 | Ponowna rejestracja z X po potwierdzeniu, przed zapisem Y | X nie działa |
| 14 | Treść pierwszej wiadomości, także w źródle | brak linku, kodu i tokenu |
| 15 | Osoba spoza listy testerów | odmowa, brak konta |
| 16 | Reset istniejącego konta: stara sesja | odnowienie odrzucone; zapisać, jak długo działa stary access token (najwyżej godzinę) |
| 17 | Istniejące konto z X, w resecie ponownie X | „To hasło jest już ustawione”, brak sukcesu |
| 18 | Istniejące konto, reset X → Y | X odrzucone, Y działa |

## Wycofanie

Wyłączyć rejestrację na serwerze. Zostawić confirm.html i **oba** szablony. Szablonu „Confirm signup” nie przywracać do wersji z linkiem.
