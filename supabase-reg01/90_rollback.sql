-- REG-01: wycofanie listy testerów. Uruchomić dopiero, gdy rejestracja na serwerze jest WYŁĄCZONA
-- i hook Before User Created jest odłączony. W innej kolejności hook bez funkcji zablokuje tworzenie kont błędem.
-- Tabele terms_versions, terms_release i terms_acceptances celowo zostają: to dowody akceptacji, a bramka nadal ich potrzebuje.
begin;
drop function reg01.before_user_created(jsonb);
drop table reg01.tester_emails;
drop schema reg01;
commit;
