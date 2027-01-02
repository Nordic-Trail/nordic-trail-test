-- REG-01 / Nordic-Trail-Staging. 2 z 3: zamknięta lista testerów dla mechanizmu Before User Created.
-- NIE URUCHAMIAĆ bez osobnej zgody właściciela.
-- SAMA FUNKCJA NIC NIE BLOKUJE. Trzeba ją podłączyć w Supabase jako hook Before User Created (reg01.before_user_created)
-- i sprawdzić odmowę PRZED włączeniem rejestracji. Adresów testerów nie zapisywać w repozytorium.
begin;

create schema reg01;
revoke all on schema reg01 from public, anon, authenticated;

create table reg01.tester_emails (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  added_at timestamptz not null default now()
);
comment on table reg01.tester_emails is 'REG-01: adresy zaproszonych testerów. Dane osobowe: usunąć po teście.';
alter table reg01.tester_emails enable row level security;
revoke all on reg01.tester_emails from public, anon, authenticated;

-- Brak adresu, brak na liście i każdy błąd kończą się odmową (błąd funkcji zatrzymuje tworzenie konta).
create function reg01.before_user_created(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from reg01.tester_emails t where t.email = lower(btrim(event -> 'user' ->> 'email'))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'NT_INVITE_ONLY'));
end $$;
revoke all on function reg01.before_user_created(jsonb) from public, anon, authenticated;

grant usage on schema reg01 to supabase_auth_admin;
grant select on reg01.tester_emails to supabase_auth_admin;
grant execute on function reg01.before_user_created(jsonb) to supabase_auth_admin;
create policy tester_emails_auth_only on reg01.tester_emails for select to supabase_auth_admin using (true);

commit;

-- Dodanie testera (wykonać osobno, adres małymi literami):
--   insert into reg01.tester_emails (email) values ('adres@example.test');
