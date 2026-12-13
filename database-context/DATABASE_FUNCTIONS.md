# Funkcje i triggery — Nordic-Trail-Staging

Migawka metadanych public z 2026-12-13. Bez odczytu danych użytkowników, uruchamiania RPC lub modyfikacji bazy. Nie publikowano treści funkcji uprzywilejowanych; ich implementacja wymaga osobnego audytu. EXECUTE dla authenticated nie oznacza uprawnień administratora.

| Funkcja | Argumenty | Wynik | SECURITY DEFINER | anon EXECUTE | authenticated EXECUTE |
|---|---|---|---|---|---|
| validate_point_report_kind | — | trigger | true | false | false |
| force_pending_report | — | trigger | true | false | false |
| rls_auto_enable | — | event_trigger | true | false | false |
| update_private_map_point | p_point_id bigint, p_kind text, p_status text, p_note text, p_lat double precision, p_lon double precision | void | true | false | true |
| admin_pending_point_reports | — | TABLE(report_id bigint, point_id bigint, report_type text, report_note text, created_at timestamp with time zone, point_kind text, point_status text, point_note text, lat double precision, lon double precision) | true | false | true |
| admin_pending_map_points | — | TABLE(id bigint, created_at timestamp with time zone, kind text, status text, note text, lat double precision, lon double precision, user_id uuid) | true | false | true |
| moderate_map_point | p_point_id bigint, p_decision text | void | true | false | true |
| moderate_point_report | p_report_id bigint, p_decision text | void | true | false | true |
| admin_pending_map_points_v2 | — | TABLE(id bigint, created_at timestamp with time zone, kind text, status text, note text, lat double precision, lon double precision, user_id uuid, name text) | true | false | true |
| nt_saved_routes_new_revision | — | trigger | false | false | false |
| submit_map_point_for_review | p_point_id bigint | void | true | false | true |
| update_private_map_point_v2 | p_point_id bigint, p_kind text, p_status text, p_note text, p_lat double precision, p_lon double precision, p_name text | void | true | false | true |

## Triggery

- `CREATE TRIGGER validate_report_kind BEFORE INSERT OR UPDATE ON public.point_reports FOR EACH ROW EXECUTE FUNCTION validate_point_report_kind()`

- `CREATE TRIGGER force_pending_on_insert BEFORE INSERT ON public.point_reports FOR EACH ROW EXECUTE FUNCTION force_pending_report()`

- `CREATE TRIGGER nt_saved_routes_new_revision BEFORE INSERT OR UPDATE ON public.saved_routes FOR EACH ROW EXECUTE FUNCTION nt_saved_routes_new_revision()`

## Zasady

- UI22 korzysta z submit_map_point_for_review, update_private_map_point_v2, moderate_map_point, admin_pending_map_points_v2. Nie zastępować przez bezpośrednią edycję visibility/review_status.
- Zachować kontrolę właściciela, administratora oraz revision. Przed zmianami zweryfikować ciała funkcji, search_path, uprawnienia i zachowanie w testach izolacji kont.
- Nie rozszerzać GRANT EXECUTE ani nie usuwać starszych funkcji bez osobnej zgody.
