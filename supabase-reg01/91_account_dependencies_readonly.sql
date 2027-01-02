-- REG-01: TYLKO ODCZYT. Liczba danych powiązanych z kontem przed jego zamknięciem. Nic nie usuwa i nie pokazuje treści.
-- Podstaw identyfikator konta w miejsce <ID_KONTA>. Każda liczba większa od 0 wymaga decyzji z PROCEDURA_zamkniecie_konta.md.
with a as (select '<ID_KONTA>'::uuid as id)
select * from (
  select 'trasy na koncie' as dane, (select count(*) from public.saved_routes r, a where r.user_id = a.id) as liczba
  union all select 'punkty prywatne', (select count(*) from public.map_points p, a where p.user_id = a.id and p.visibility = 'private' and p.review_status = 'draft')
  union all select 'punkty publiczne lub po moderacji', (select count(*) from public.map_points p, a where p.user_id = a.id and not (p.visibility = 'private' and p.review_status = 'draft'))
  union all select 'historia moderacji jego punktów', (select count(*) from public.point_moderation_history h join public.map_points p on p.id = h.point_id, a where p.user_id = a.id)
  union all select 'jego zgłoszenia', (select count(*) from public.point_reports r, a where r.user_id = a.id)
  union all select 'historia moderacji jego zgłoszeń', (select count(*) from public.moderation_history h join public.point_reports r on r.id = h.report_id, a where r.user_id = a.id)
  union all select 'zgłoszenia innych osób do jego punktów', (select count(*) from public.point_reports r join public.map_points p on p.id = r.point_id, a where p.user_id = a.id and r.user_id <> a.id)
  union all select 'jego decyzje jako administratora', (select count(*) from public.moderation_history h, a where h.admin_id = a.id) + (select count(*) from public.point_moderation_history h, a where h.admin_id = a.id)
  union all select 'akceptacje regulaminu', (select count(*) from public.terms_acceptances t, a where t.user_id = a.id)
) s order by dane collate "C";
