#!/usr/bin/env bash
# REG-01: kontrola SQL na LOKALNYM, jednorazowym PostgreSQL. Nie łączy się z Supabase.
# Role, uprawnienia domyślne i auth.uid() odwzorowują Supabase w zakresie potrzebnym do testu; to nie zastępuje prób na STAGING.
# bash supabase-reg01/reg01_sql_check.sh   (PG_BIN: katalog z initdb; root uruchamia serwer jako użytkownik PG_USER, domyślnie postgres)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); bin=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin | tail -1)}; dir=$(mktemp -d)
run() { if [ "$(id -u)" = 0 ]; then runuser -u "${PG_USER:-postgres}" -- "$@"; else "$@"; fi; }
if [ "$(id -u)" = 0 ]; then chown "${PG_USER:-postgres}" "$dir"; fi
trap 'run "$bin/pg_ctl" -D "$dir/d" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
run "$bin/initdb" -D "$dir/d" -U postgres -A trust >/dev/null
run "$bin/pg_ctl" -D "$dir/d" -w -l "$dir/log" -o "-c listen_addresses='' -k $dir" start >/dev/null
sql() { run "$bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$dir" -U postgres -d postgres "$@"; }
pass=0; fail=0
ok() { pass=$((pass+1)); echo "PASS: $1"; }; bad() { fail=$((fail+1)); echo "FAIL: $1"; }
A=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa; B=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
as() { # as <rola> <konto|-> <sql>
  local sub=""; [ "$2" = - ] || sub="select set_config('request.jwt.claim.sub','$2',false);"
  printf '%s\nset role %s;\n%s\n' "$sub" "$1" "$3" | sql -At 2>&1 | { [ "$2" = - ] && cat || tail -n +2; }; }
deny() { local out; if out=$(as "$2" "$3" "$4"); then bad "$1 (wykonano: $out)"; elif grep -qE "$5" <<<"$out"; then ok "$1"; else bad "$1 ($out)"; fi; }
same() { local out; out=$(as "$2" "$3" "$4") || true; if [ "$out" = "$5" ]; then ok "$1"; else bad "$1 (jest: $out; oczekiwano: $5)"; fi; }

sql <<SQL
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create schema auth; grant usage on schema auth, public to anon, authenticated, service_role, supabase_auth_admin;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid \$\$;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
insert into auth.users values ('$A','a@example.test'),('$B','b@example.test');
SQL
cat "$here/01_terms.sql" | sql
cat "$here/02_testers.sql" | sql
H=$(printf 'a%.0s' $(seq 64)); h() { echo "insert into public.terms_versions(version,lang,url,sha256) values ('$1','$2','regulamin-$1-$2.html','$H');"; }
release() { echo "insert into public.terms_release(version) values('$1') on conflict (only_row) do update set version=excluded.version;"; }
sql -c "$(h 1.0 pl)" -c "$(h 1.0 sv)" -c "$(h 0.9 pl)" -c "$(release 1.0)"
NO='permission denied|row-level security'
mine() { echo "insert into public.terms_acceptances(user_id,version,lang) values('$1','$2','$3')"; }

same 'niezalogowany czyta obowiązującą wersję' anon - "select version from public.terms_current where lang='pl'" 1.0
deny 'niezalogowany nie czyta akceptacji' anon - 'select * from public.terms_acceptances' "$NO"
deny 'niezalogowany nie zapisuje akceptacji' anon - "$(mine $A 1.0 pl)" "$NO"
deny 'F1: konto A w żądaniu uwierzytelnionym przez B: odmowa' authenticated $B "$(mine $A 1.0 pl)" "$NO"
deny 'F1: żądanie bez konta: odmowa, baza nie dopisuje właściciela' authenticated $B "insert into public.terms_acceptances(version,lang) values('1.0','pl')" "$NO|null value"
same 'F1: po obu próbach B nie ma żadnego wpisu' authenticated $B 'select count(*) from public.terms_acceptances' 0
deny 'nie można podać czasu' authenticated $A "insert into public.terms_acceptances(user_id,version,lang,accepted_at) values('$A','1.0','pl','2020-01-01')" "$NO"
deny 'nieobowiązująca wersja odrzucona' authenticated $A "$(mine $A 0.9 pl)" "$NO"
deny 'nieistniejąca wersja odrzucona' authenticated $A "$(mine $A 7.0 pl)" "$NO"
deny 'zły język odrzucony' authenticated $A "$(mine $A 1.0 en)" "$NO"
same 'poprawna akceptacja: konto i czas z bazy' authenticated $A "$(mine $A 1.0 pl); select user_id, lang, accepted_at > now() - interval '1 minute' from public.terms_acceptances" "$A|pl|t"
first=$(sql -Atc "select accepted_at from public.terms_acceptances where user_id='$A'")
deny 'ponowny zapis to duplikat' authenticated $A "$(mine $A 1.0 pl)" 'duplicate key'
deny 'ta sama wersja w innym języku to ta sama akceptacja' authenticated $A "$(mine $A 1.0 sv)" 'duplicate key'
[ "$first" = "$(sql -Atc "select accepted_at from public.terms_acceptances where user_id='$A'")" ] && ok 'pierwsza data bez zmian' || bad 'pierwsza data bez zmian'
deny 'brak zmiany własnego wpisu' authenticated $A "update public.terms_acceptances set lang='sv'" "$NO"
deny 'brak nadpisania przez upsert' authenticated $A "$(mine $A 1.0 pl) on conflict (user_id,version) do update set lang='sv'" "$NO"
deny 'brak usunięcia własnego wpisu' authenticated $A 'delete from public.terms_acceptances' "$NO"
deny 'brak TRUNCATE' authenticated $A 'truncate public.terms_acceptances' "$NO"
same 'konto B nie widzi wpisu A' authenticated $B 'select count(*) from public.terms_acceptances' 0
deny 'użytkownik nie publikuje wersji' authenticated $A "$(h 2.0 pl)" "$NO"
deny 'użytkownik nie zmienia dokumentu' authenticated $A "update public.terms_versions set url='x'" "$NO"
deny 'użytkownik nie zmienia obowiązującej wersji' authenticated $A "update public.terms_release set version='0.9'" "$NO"
deny 'użytkownik nie usuwa obowiązującej wersji' authenticated $A 'delete from public.terms_release' "$NO"
deny 'użytkownik nie pisze przez widok' authenticated $A "$(echo "insert into public.terms_current(version,lang,url) values('9.0','pl','x')")" "$NO|cannot insert"
deny 'sesja bez konta odrzucona' authenticated - "$(mine $A 1.0 pl)" "$NO"

deny 'opublikowany skrót jest niezmienny także dla administratora' postgres - "update public.terms_versions set sha256=repeat('b',64)" 'niezmienna'
deny 'opublikowanej wersji nie można usunąć' postgres - "delete from public.terms_versions where version='0.9'" 'niezmienna'
deny 'TRUNCATE wersji zablokowany' postgres - 'truncate public.terms_versions cascade' 'niezmienna'
deny 'drugi wiersz obowiązującej wersji' postgres - "insert into public.terms_release(version) values('0.9')" 'duplicate key'
deny 'drugi wiersz z innym kluczem' postgres - "insert into public.terms_release(only_row,version) values(false,'0.9')" 'check constraint'
deny 'obowiązująca wersja musi mieć dokument polski' postgres - "$(h 4.0 sv) update public.terms_release set version='4.0'" 'violates foreign key'
deny 'adres niezgodny z wersją' postgres - "insert into public.terms_versions values('3.0','pl','https://zly.test/x.html','$H')" 'check constraint'
deny 'konto z akceptacją nie znika po cichu' postgres - "delete from auth.users where id='$A'" 'terms_acceptances'
sed -e 's/<WERSJA>/2.0/g' -e "s/<SHA256>/$H/" "$here/03_publish_terms.sql.szablon" | sql && ok 'szablon publikacji działa po podstawieniu wartości' || bad 'szablon publikacji'
if sql <"$here/03_publish_terms.sql.szablon" >/dev/null 2>&1; then bad 'szablon bez wartości musi się nie udać'; else ok 'szablon bez wartości się nie udaje'; fi
same 'po zmianie obowiązuje wersja 2.0; nieudana publikacja jej nie wyłączyła' anon - 'select version from public.terms_current' 2.0
deny 'dawna wersja nie przyjmuje już akceptacji' authenticated $B "$(mine $B 1.0 pl)" "$NO"
same 'stary wpis A zostaje, nowa akceptacja osobno' authenticated $A "$(mine $A 2.0 pl); select string_agg(version,',' order by version) from public.terms_acceptances" 1.0,2.0
# F2: dwie prawdziwe, równoległe transakcje publikują różne wersje w różnych językach. Pierwsza czeka otwarta, druga startuje w trakcie.
for level in 'read committed' 'repeatable read' serializable; do
  n=$((${n:-10}+2)); x=$n.0; y=$((n+1)).0
  one="begin isolation level $level; select count(*) from public.terms_current; $(h $x pl) $(h $x sv) $(release $x) select pg_sleep(1.2); commit;"
  two="begin isolation level $level; select count(*) from public.terms_current; select pg_sleep(0.4); $(h $y sv) $(h $y pl) $(release $y) commit;"
  sql -c "$one" >/dev/null 2>&1 & p1=$!; sql -c "$two" >/dev/null 2>"$dir/two" & p2=$!; a=0; b=0; wait $p1 || a=1; wait $p2 || b=1
  got=$(sql -Atc "select count(distinct version)||'|'||count(*)||'|'||min(version) from public.terms_current")
  if { [ "$got" = "1|2|$x" ] || [ "$got" = "1|2|$y" ]; } && [ $((a+b)) -le 1 ]; then ok "F2: równoległa publikacja, $level: jedna obowiązująca wersja w obu językach ($got; odrzucone transakcje: $((a+b)))"; else bad "F2: $level ($got, $a/$b)"; fi
done
sql -c "$(release 2.0)"
for i in 1 2 3 4; do as authenticated $B "$(mine $B 2.0 pl)" >/dev/null 2>&1 & done; wait
same 'równoczesne zapisy dają jeden wpis' authenticated $B 'select count(*) from public.terms_acceptances' 1

hook() { echo "select reg01.before_user_created('$1'::jsonb)"; }; REFUSE='{"error": {"message": "NT_INVITE_ONLY", "http_code": 403}}'
same 'pusta lista: odmowa' supabase_auth_admin - "$(hook '{"user":{"email":"tester@example.test"}}')" "$REFUSE"
sql -c "insert into reg01.tester_emails(email) values('tester@example.test')"
same 'osoba z listy, inna wielkość liter: zgoda' supabase_auth_admin - "$(hook '{"user":{"email":" Tester@Example.TEST "}}')" '{}'
same 'osoba spoza listy: odmowa' supabase_auth_admin - "$(hook '{"user":{"email":"obcy@example.test"}}')" "$REFUSE"
same 'brak adresu: odmowa' supabase_auth_admin - "$(hook '{"user":{"phone":"1"}}')" "$REFUSE"
same 'puste zdarzenie: odmowa' supabase_auth_admin - "$(hook '{}')" "$REFUSE"
deny 'adres wielkimi literami nie wejdzie na listę po cichu' postgres - "insert into reg01.tester_emails(email) values('Ala@Example.test')" 'check constraint'
for role in anon authenticated; do
  deny "$role nie czyta listy" $role - 'select * from reg01.tester_emails' "$NO"
  deny "$role nie dopisuje się do listy" $role - "insert into reg01.tester_emails values('x@example.test')" "$NO"
  deny "$role nie uruchamia funkcji" $role - "$(hook '{}')" "$NO"
done
deny 'usługa Auth tylko czyta listę' supabase_auth_admin - "insert into reg01.tester_emails values('x@example.test')" "$NO"
# Zamknięcie konta: tabele uproszczone do kolumn i kluczy opisanych w audycie REG-01A.
sql <<SQL
create table public.saved_routes (user_id uuid references auth.users(id) on delete cascade, route_id text, primary key(user_id,route_id));
create table public.map_points (id bigint primary key, user_id uuid references auth.users(id) on delete restrict, visibility text, review_status text);
create table public.point_reports (id bigint primary key, point_id bigint references public.map_points(id), user_id uuid references auth.users(id) on delete restrict, review_status text);
create table public.point_moderation_history (id bigint primary key, point_id bigint references public.map_points(id), admin_id uuid references auth.users(id));
create table public.moderation_history (id bigint primary key, report_id bigint references public.point_reports(id), admin_id uuid references auth.users(id));
insert into public.saved_routes values('$B','r1'); insert into public.map_points values(1,'$B','public','approved'),(2,'$B','private','draft'),(3,'$A','public','approved');
insert into public.point_reports values(1,3,'$B','approved'),(2,1,'$A','pending'); insert into public.point_moderation_history values(1,1,'$A'); insert into public.moderation_history values(1,1,'$A');
SQL
dep=$(sed "s/<ID_KONTA>/$B/" "$here/91_account_dependencies_readonly.sql" | sql -At)
want=$'akceptacje regulaminu|1\nhistoria moderacji jego punktów|1\nhistoria moderacji jego zgłoszeń|1\njego decyzje jako administratora|0\njego zgłoszenia|1\npunkty prywatne|1\npunkty publiczne lub po moderacji|1\ntrasy na koncie|1\nzgłoszenia innych osób do jego punktów|1'
[ "$dep" = "$want" ] && ok 'zwykłe konto z moderowanym punktem i rozpatrzonym zgłoszeniem: spis zależności jest pełny' || bad "spis zależności ($dep)"
deny 'takiego konta nie da się usunąć jednym poleceniem' postgres - "begin; delete from public.terms_acceptances where user_id='$B'; delete from auth.users where id='$B'" 'violates foreign key'
sql -c 'alter table reg01.tester_emails rename to zepsuta'
deny 'awaria listy zatrzymuje funkcję błędem, a nie zgodą' supabase_auth_admin - "$(hook '{"user":{"email":"tester@example.test"}}')" 'does not exist'
sql -c 'alter table reg01.zepsuta rename to tester_emails'
sql <"$here/90_rollback.sql"
same 'po wycofaniu dowody akceptacji zostają' postgres - 'select count(*) from public.terms_acceptances' 3
[ "$(sql -Atc "select count(*) from pg_namespace where nspname='reg01'")" = 0 ] && ok 'po wycofaniu lista testerów usunięta' || bad 'lista testerów po wycofaniu'
echo "REG-01 SQL: $pass/$((pass+fail)) PASS"; [ "$fail" = 0 ]
