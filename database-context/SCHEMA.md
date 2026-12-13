# Schemat Nordic-Trail-Staging

Migawka metadanych public z 2026-12-13. Tylko odczyt katalogów PostgreSQL, bez danych użytkowników. Nie jest migracją. Wszystkie sześć tabel ma RLS włączone, FORCE RLS wyłączone. Przed zmianami ponownie zweryfikować schemat.

## app_admins

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| user_id | uuid | NO | — |
| created_at | timestamp with time zone | NO | now() |

Ograniczenia:

- app_admins_pkey: `PRIMARY KEY (user_id)`
- app_admins_user_id_fkey: `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`

Indeksy:

- `CREATE UNIQUE INDEX app_admins_pkey ON public.app_admins USING btree (user_id)`

## map_points

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| id | bigint | NO | BY DEFAULT |
| created_at | timestamp with time zone | NO | now() |
| kind | text | NO | — |
| status | text | NO | — |
| note | text | YES | — |
| lat | double precision | NO | — |
| lon | double precision | NO | — |
| user_id | uuid | NO | auth.uid() |
| visibility | text | NO | 'private'::text |
| review_status | text | NO | 'draft'::text |
| name | text | YES | — |

Ograniczenia:

- Map_poits_pkey: `PRIMARY KEY (id)`
- map_points_coordinates_valid: `CHECK ((((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision)) AND ((lon >= ('-180'::integer)::double precision) AND (lon <= (180)::double precision)) AND ((lat)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text])) AND ((lon)::text <> ALL (ARRAY['NaN'::text, 'Infinity'::text, '-Infinity'::text]))))`
- map_points_kind_check: `CHECK ((kind = ANY (ARRAY['gate'::text, 'closed'::text, 'place'::text])))`
- map_points_name_valid: `CHECK (((name IS NULL) OR ((length(name) <= 100) AND (name ~ '[^[:space:]]'::text))))`
- map_points_note_length_valid: `CHECK ((length(COALESCE(note, ''::text)) <= 2000))`
- map_points_review_visibility_check: `CHECK ((((review_status = 'draft'::text) AND (visibility = 'private'::text)) OR ((review_status = 'pending'::text) AND (visibility = 'private'::text)) OR ((review_status = 'approved'::text) AND (visibility = 'public'::text)) OR ((review_status = 'rejected'::text) AND (visibility = 'private'::text))))`
- map_points_status_check: `CHECK ((((kind = 'gate'::text) AND (status = ANY (ARRAY['Otwarty'::text, 'Zamknięty'::text, 'Nieznany'::text]))) OR ((kind = 'closed'::text) AND (status = ANY (ARRAY['Przejezdna'::text, 'Nieprzejezdna'::text, 'Do sprawdzenia'::text]))) OR ((kind = 'place'::text) AND (status = ANY (ARRAY['Dostępne'::text, 'Niedostępne'::text, 'Nieokreślony'::text])))))`
- map_points_user_id_fkey: `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT`

Indeksy:

- `CREATE UNIQUE INDEX "Map_poits_pkey" ON public.map_points USING btree (id)`

## moderation_history

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| id | bigint | NO | BY DEFAULT |
| report_id | bigint | NO | — |
| admin_id | uuid | NO | — |
| old_status | text | NO | — |
| new_status | text | NO | — |
| created_at | timestamp with time zone | NO | now() |

Ograniczenia:

- moderation_history_admin_id_fkey: `FOREIGN KEY (admin_id) REFERENCES auth.users(id)`
- moderation_history_new_status_check: `CHECK ((new_status = ANY (ARRAY['approved'::text, 'rejected'::text])))`
- moderation_history_pkey: `PRIMARY KEY (id)`
- moderation_history_report_id_fkey: `FOREIGN KEY (report_id) REFERENCES point_reports(id)`

Indeksy:

- `CREATE UNIQUE INDEX moderation_history_pkey ON public.moderation_history USING btree (id)`

## point_moderation_history

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| id | bigint | NO | BY DEFAULT |
| point_id | bigint | NO | — |
| admin_id | uuid | NO | — |
| old_status | text | NO | — |
| new_status | text | NO | — |
| created_at | timestamp with time zone | NO | now() |

Ograniczenia:

- point_moderation_history_admin_id_fkey: `FOREIGN KEY (admin_id) REFERENCES auth.users(id)`
- point_moderation_history_new_status_check: `CHECK ((new_status = ANY (ARRAY['approved'::text, 'rejected'::text])))`
- point_moderation_history_old_status_check: `CHECK ((old_status = 'pending'::text))`
- point_moderation_history_pkey: `PRIMARY KEY (id)`
- point_moderation_history_point_id_fkey: `FOREIGN KEY (point_id) REFERENCES map_points(id)`

Indeksy:

- `CREATE UNIQUE INDEX point_moderation_history_pkey ON public.point_moderation_history USING btree (id)`

## point_reports

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| id | bigint | NO | BY DEFAULT |
| created_at | timestamp with time zone | NO | now() |
| point_id | bigint | NO | — |
| user_id | uuid | NO | auth.uid() |
| report_type | text | NO | — |
| review_status | text | NO | 'pending'::text |
| note | text | YES | — |

Ograniczenia:

- point_reports_pkey: `PRIMARY KEY (id)`
- point_reports_point_id_fkey: `FOREIGN KEY (point_id) REFERENCES map_points(id)`
- point_reports_status_check: `CHECK ((review_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))`
- point_reports_type_check: `CHECK ((report_type = ANY (ARRAY['gate_removed'::text, 'gate_status'::text, 'closure_risk'::text, 'private_road'::text, 'incorrect_info'::text, 'other'::text, 'road_unblocked'::text])))`
- point_reports_user_id_fkey: `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT`

Indeksy:

- `CREATE UNIQUE INDEX point_reports_pkey ON public.point_reports USING btree (id)`
- `CREATE UNIQUE INDEX point_reports_one_pending_per_user_type ON public.point_reports USING btree (user_id, point_id, report_type) WHERE (review_status = 'pending'::text)`

## saved_routes

| Kolumna | Typ | Nullable | Domyślna / identity |
|---|---|---|---|
| user_id | uuid | NO | auth.uid() |
| route_id | text | NO | — |
| item | jsonb | NO | — |
| created_at | timestamp with time zone | NO | now() |
| revision | uuid | NO | gen_random_uuid() |

Ograniczenia:

- saved_routes_item_valid: `CHECK ((((jsonb_typeof(item) = 'object'::text) AND ((item ->> 'id'::text) = route_id) AND (jsonb_typeof((item -> 'name'::text)) = 'string'::text) AND ((char_length((item ->> 'name'::text)) >= 1) AND (char_length((item ->> 'name'::text)) <= 100)) AND (((item -> 'data'::text) -> 'version'::text) = '2'::jsonb) AND (jsonb_typeof((((item -> 'data'::text) -> 'trip'::text) -> 'waypoints'::text)) = 'array'::text) AND (jsonb_typeof(((item -> 'data'::text) -> 'routes'::text)) = 'object'::text) AND (jsonb_typeof((item -> 'manualGaps'::text)) = 'array'::text) AND (octet_length((item)::text) <= 5000000)) IS TRUE))`
- saved_routes_pkey: `PRIMARY KEY (user_id, route_id)`
- saved_routes_route_id_check: `CHECK (((char_length(route_id) >= 1) AND (char_length(route_id) <= 100)))`
- saved_routes_user_id_fkey: `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`

Indeksy:

- `CREATE UNIQUE INDEX saved_routes_pkey ON public.saved_routes USING btree (user_id, route_id)`
