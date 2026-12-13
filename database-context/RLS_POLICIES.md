# Polityki RLS i uprawnienia — Nordic-Trail-Staging

Migawka 2026-12-13, odczyt wyłącznie metadanych public. Wszystkie 6 tabel ma RLS włączone, FORCE RLS wyłączone. Nie wykonywano modyfikacji ani testów na kontach. Nie jest to pełny audyt bezpieczeństwa.

## point_reports_insert_public_only

- Tabela: point_reports
- Operacja: INSERT
- Role: authenticated
- Typ: PERMISSIVE
- USING: —
- WITH CHECK: `((user_id = ( SELECT auth.uid() AS uid)) AND (review_status = 'pending'::text) AND (EXISTS ( SELECT 1    FROM map_points p   WHERE ((p.id = point_reports.point_id) AND (p.visibility = 'public'::text) AND (p.review_status = 'approved'::text)))))`

## point_reports_read_own

- Tabela: point_reports
- Operacja: SELECT
- Role: authenticated
- Typ: PERMISSIVE
- USING: `(user_id = ( SELECT auth.uid() AS uid))`
- WITH CHECK: —

## map_points_delete_own_private_draft

- Tabela: map_points
- Operacja: DELETE
- Role: authenticated
- Typ: PERMISSIVE
- USING: `((( SELECT auth.uid() AS uid) IS NOT NULL) AND (user_id = ( SELECT auth.uid() AS uid)) AND (visibility = 'private'::text) AND (review_status = 'draft'::text))`
- WITH CHECK: —

## map_points_insert_draft

- Tabela: map_points
- Operacja: INSERT
- Role: authenticated
- Typ: PERMISSIVE
- USING: —
- WITH CHECK: `((user_id = ( SELECT auth.uid() AS uid)) AND (visibility = 'private'::text) AND (review_status = 'draft'::text))`

## map_points_read_approved_or_own

- Tabela: map_points
- Operacja: SELECT
- Role: anon, authenticated
- Typ: PERMISSIVE
- USING: `(((visibility = 'public'::text) AND (review_status = 'approved'::text)) OR ((auth.uid() IS NOT NULL) AND (user_id = ( SELECT auth.uid() AS uid))))`
- WITH CHECK: —

## saved_routes_delete_own

- Tabela: saved_routes
- Operacja: DELETE
- Role: authenticated
- Typ: PERMISSIVE
- USING: `(( SELECT auth.uid() AS uid) = user_id)`
- WITH CHECK: —

## saved_routes_insert_own

- Tabela: saved_routes
- Operacja: INSERT
- Role: authenticated
- Typ: PERMISSIVE
- USING: —
- WITH CHECK: `(( SELECT auth.uid() AS uid) = user_id)`

## saved_routes_select_own

- Tabela: saved_routes
- Operacja: SELECT
- Role: authenticated
- Typ: PERMISSIVE
- USING: `(( SELECT auth.uid() AS uid) = user_id)`
- WITH CHECK: —

## saved_routes_update_own

- Tabela: saved_routes
- Operacja: UPDATE
- Role: authenticated
- Typ: PERMISSIVE
- USING: `(( SELECT auth.uid() AS uid) = user_id)`
- WITH CHECK: `(( SELECT auth.uid() AS uid) = user_id)`

## Uprawnienia tabelowe

| Tabela | Rola | Uprawnienie |
|---|---|---|
| point_reports | authenticated | INSERT |
| point_reports | authenticated | SELECT |
| map_points | anon | SELECT |
| map_points | authenticated | INSERT |
| map_points | authenticated | SELECT |
| map_points | authenticated | DELETE |
| saved_routes | authenticated | INSERT |
| saved_routes | authenticated | SELECT |
| saved_routes | authenticated | DELETE |

## Uprawnienia kolumnowe UPDATE

| Tabela | Kolumna | Rola | Uprawnienie |
|---|---|---|---|
| saved_routes | item | authenticated | UPDATE |

## Zasady integracji

- UPDATE saved_routes jest ograniczone do item; revision nadaje trigger. Nie rozszerzać GRANT.
- DELETE własnej trasy jest dopuszczone na poziomie bazy; zweryfikować UI i adapter.
- Brak bezpośredniego UPDATE map_points dla zwykłego klienta; zachować istniejące RPC.
- Nie rozszerzać dostępu do app_admins ani historii moderacji. Nie wyłączać RLS, nie stosować klucza uprzywilejowanego w kliencie.
- Przed wdrożeniem wykonać osobno testy dwóch zwykłych kont i administratora na danych syntetycznych, w tym odmowę odczytu, edycji i usuwania cudzych danych, zmianę sesji i revision.
