-- REG-01 / Nordic-Trail-Staging. 1 z 3: wersje i akceptacje regulaminu.
-- NIE URUCHAMIAĆ bez osobnej zgody właściciela. Zmiana addytywna: nie dotyka istniejących tabel, polityk ani funkcji.
begin;

create table public.terms_versions (
  version text not null check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}$'),
  lang text not null check (lang in ('pl', 'sv', 'en')),
  url text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  published_at timestamptz not null default now(),
  primary key (version, lang),
  check (url = 'regulamin-' || version || '-' || lang || '.html')
);
comment on table public.terms_versions is 'REG-01: opublikowane wersje regulaminu. Wpis jest niezmienny; o tym, co obowiązuje, decyduje terms_release.';

-- Opublikowanej wersji nie można zmienić ani usunąć. Dotyczy także administratora bazy działającego zwykłym UPDATE/DELETE.
create function public.terms_versions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'terms_versions: opublikowana wersja jest niezmienna';
end $$;
create trigger terms_versions_immutable before update or delete on public.terms_versions
  for each row execute function public.terms_versions_guard();
create trigger terms_versions_no_truncate before truncate on public.terms_versions
  for each statement execute function public.terms_versions_guard();

-- Obowiązująca wersja to JEDEN wiersz wskazujący numer wersji, wspólny dla wszystkich języków.
-- Dwie obowiązujące wersje są niemożliwe z budowy tabeli, niezależnie od równoległych transakcji i poziomu izolacji.
-- Klucz obcy wymaga istniejącego dokumentu polskiego; inne języki tej samej wersji obowiązują razem z nim.
create table public.terms_release (
  only_row boolean primary key default true check (only_row),
  version text not null,
  base_lang text not null default 'pl' check (base_lang = 'pl'),
  foreign key (version, base_lang) references public.terms_versions (version, lang) on update restrict on delete restrict
);
comment on table public.terms_release is 'REG-01: jedyny wiersz z numerem obowiązującej wersji regulaminu.';

-- Jeden spójny odczyt dla aplikacji. security_invoker: obowiązują uprawnienia i RLS pytającego.
create view public.terms_current with (security_invoker = true) as
  select v.version, v.lang, v.url from public.terms_release r join public.terms_versions v on v.version = r.version;

create table public.terms_acceptances (
  user_id uuid not null references auth.users (id) on delete restrict,
  version text not null,
  lang text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, version),
  foreign key (version, lang) references public.terms_versions (version, lang) on update restrict on delete restrict
);
comment on table public.terms_acceptances is 'REG-01: akceptacje regulaminu. Konto podaje żądanie i musi być zgodne z kontem, które je uwierzytelnia; czas nadaje baza. Bez IP i danych urządzenia. ON DELETE RESTRICT do czasu decyzji o przechowywaniu.';

alter table public.terms_versions enable row level security;
alter table public.terms_release enable row level security;
alter table public.terms_acceptances enable row level security;

-- Supabase nadaje nowym tabelom szerokie uprawnienia domyślne. Najpierw odbieramy wszystko.
revoke all on public.terms_versions, public.terms_release, public.terms_current, public.terms_acceptances from public, anon, authenticated;
revoke all on function public.terms_versions_guard() from public, anon, authenticated;

grant select on public.terms_versions, public.terms_release, public.terms_current to anon, authenticated;
grant select on public.terms_acceptances to authenticated;
-- Czasu nie można podać. Konto trzeba podać, ale przejdzie tylko własne (polityka niżej). Brak konta w żądaniu = odmowa:
-- dzięki temu zgoda kliknięta na koncie A nie zapisze się kontu B, gdy sesja zmieni się tuż przed wysłaniem.
grant insert (user_id, version, lang) on public.terms_acceptances to authenticated;

create policy terms_versions_read on public.terms_versions
  for select to anon, authenticated using (true);
create policy terms_release_read on public.terms_release
  for select to anon, authenticated using (true);
create policy terms_acceptances_read_own on public.terms_acceptances
  for select to authenticated using (user_id = (select auth.uid()));
create policy terms_acceptances_accept_current on public.terms_acceptances
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.terms_current c
                where c.version = terms_acceptances.version and c.lang = terms_acceptances.lang)
  );

commit;
