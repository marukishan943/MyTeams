-- ==============================================================================
-- MYTEAMS: GEO TRACKING (Punch In / Punch Out with GPS + route tracking + live map)
-- isunsoil first. Off for every company until the platform owner ticks the company switch
-- `geo_tracking` (Platform console -> company -> Features).
--
-- ADDITIVE ONLY. Nothing existing is changed or removed:
--   * new column  company_settings.geo_settings jsonb (NULL = defaults below)
--   * new tables  geo_attendance, geo_points, geo_events (company_id + "company isolation" like every table)
--   * new functions geo_* (the app and the portal call these; tables are read-only for everyone else)
--   * `geo_tracking` is ADDED to the list of known company switches (the existing list is kept exactly)
--   * optional pg_cron job `geo-maintenance` every 15 min (9 pm auto punch-out + delete old points)
--
-- Who is tracked: company switch `geo_tracking` ON  AND  the person's "GPS Tracking" switch
--                 (team_users.location_tracking, Settings -> Users) ON. Only between Punch In and Punch Out.
-- Who sees what:  everyone sees their own days;
--                 Admin sees the whole company;
--                 a role with the "Location Tracking" right sees self + their reporting team (visible_staff_names()).
--
-- Proven in the R&D app (geo_rnd/, branch geo-tracking-rnd): km rules = geo_rnd_schema.sql geo_clean_points.
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
--
-- Rollback (removes tracking data!):
--   SELECT cron.unschedule('geo-maintenance');               -- only if pg_cron is on
--   DROP FUNCTION IF EXISTS public.geo_upload(uuid, jsonb, jsonb, timestamptz), public.geo_punch_in(float8, float8, real, boolean, text, text),
--     public.geo_punch_out(float8, float8, real, boolean), public.geo_day_route(text, date), public.geo_live_staff(),
--     public.geo_my_status(), public.geo_staff_list(), public.geo_save_settings(jsonb), public.geo_daily_maintenance(),
--     public.geo_calc_km(uuid), public.geo_clean_points(uuid), public._geo_can_view(text), public._geo_has_right(),
--     public._geo_enabled(uuid), public.geo_settings_for(uuid), public.geo_dist_m(float8, float8, float8, float8),
--     public.geo_register(date), public.geo_review_day(text, date, boolean, text), public.geo_alerts(date, date),
--     public.geo_report(date, date), public.geo_day_visits(text, date), public._geo_open_visit(uuid, text);
--   DROP TABLE IF EXISTS public.geo_events, public.geo_points, public.geo_attendance;
--   ALTER TABLE public.company_settings DROP COLUMN IF EXISTS geo_settings;
--   (the switch name may stay in _platform_known_flags; with the tables gone it does nothing)
-- ==============================================================================

-- 1. The company switch ------------------------------------------------------------
-- Adds 'geo_tracking' to whatever list the live database has (keeps every existing switch).
DO $$
DECLARE
    v_flags text[];
BEGIN
    BEGIN
        v_flags := public._platform_known_flags();
    EXCEPTION WHEN undefined_function THEN
        v_flags := ARRAY[]::text[];
    END;
    IF NOT ('geo_tracking' = ANY (v_flags)) THEN
        v_flags := array_append(v_flags, 'geo_tracking');
        EXECUTE format(
            'CREATE OR REPLACE FUNCTION public._platform_known_flags() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT %L::text[]; $f$',
            v_flags);
        REVOKE ALL ON FUNCTION public._platform_known_flags() FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION public._platform_known_flags() TO authenticated;
    END IF;
END $$;

ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS feature_flags jsonb;
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS geo_settings jsonb;

-- 2. Settings + rights -------------------------------------------------------------
-- One company's tracking settings: defaults, overridden by company_settings.geo_settings
CREATE OR REPLACE FUNCTION public.geo_settings_for(p_company uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object(
               'track_interval_s', 120,      -- regular check: GPS on, "still here" point, upload
               'track_min_move_m', 100,      -- a point every 100 m of movement (+ every corner)
               'max_accuracy_m',   50,       -- readings worse than this never count
               'road_factor',      1.02,     -- straight lines between points x this
               'auto_punch_out',   '21:00',  -- open days are closed at this time
               'late_after',       '09:30',  -- a first punch in after this is flagged "Late in" (information only)
               'retention_days',   60,       -- raw route points kept this long
               'timezone',         'Asia/Kolkata')
        || coalesce((SELECT cs.geo_settings FROM public.company_settings cs
                      WHERE cs.company_id = p_company ORDER BY cs.created_at LIMIT 1), '{}'::jsonb);
$$;

CREATE OR REPLACE FUNCTION public._geo_enabled(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce((SELECT (cs.feature_flags ->> 'geo_tracking')::boolean FROM public.company_settings cs
                      WHERE cs.company_id = p_company ORDER BY cs.created_at LIMIT 1), false);
$$;

-- caller's role has the "Location Tracking" right (Admin always). Same role match as can_purchase().
CREATE OR REPLACE FUNCTION public._geo_has_right()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.team_users t
          LEFT JOIN LATERAL (
              SELECT r.permissions FROM public.roles r
               WHERE r.company_id = t.company_id
                 AND (lower(trim(r.name)) = lower(trim(t.role)) OR lower(trim(r.access)) = lower(trim(t.role)))
               ORDER BY (lower(trim(r.name)) = lower(trim(t.role))) DESC
               LIMIT 1
          ) r ON true
         WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           AND coalesce(t.is_active, true)
           AND t.company_id = public.current_company_id()
           AND (t.role = 'Admin'
                OR r.permissions -> 'location_tracking' = 'true'::jsonb
                OR r.permissions -> 'location_tracking' ->> 'enabled' = 'true')
    );
$$;

-- may the caller see this staff member's tracking? own always; Admin: company; right: own reporting team
CREATE OR REPLACE FUNCTION public._geo_can_view(p_staff text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.team_users t
         WHERE t.id = p_staff
           AND t.company_id = public.current_company_id()
           AND public._geo_enabled(t.company_id)
           AND (lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
                OR public.is_team_admin()
                OR (public._geo_has_right()
                    AND lower(trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''))) = ANY (public.visible_staff_names())))
    );
$$;

-- 3. Tables ------------------------------------------------------------------------
-- one row per duty session (Punch In -> Punch Out); several per day are allowed
CREATE TABLE IF NOT EXISTS public.geo_attendance (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL DEFAULT public.current_company_id() REFERENCES public.companies(id),
    staff_id       text NOT NULL,                 -- team_users.id
    staff_name     text NOT NULL DEFAULT '',      -- name at punch in (for lists; rights use team_users)
    auth_user_id   uuid,                          -- the login that punched in
    work_date      date NOT NULL,
    in_at          timestamptz NOT NULL DEFAULT now(),
    in_lat         double precision,
    in_lng         double precision,
    in_accuracy_m  real,
    in_status      text NOT NULL CHECK (in_status IN ('ok', 'mock')),   -- mock = fake GPS at punch in
    out_at         timestamptz,
    out_lat        double precision,
    out_lng        double precision,
    out_accuracy_m real,
    out_mocked     boolean NOT NULL DEFAULT false,
    out_auto       boolean NOT NULL DEFAULT false,
    vehicle        text,
    device_info    text,
    upload_token   uuid NOT NULL DEFAULT gen_random_uuid(),   -- the phone's tracking service uploads with this
    km_total       numeric(8, 2),
    km_raw         numeric(8, 2),
    points_used    int,
    created_at     timestamptz NOT NULL DEFAULT now()
);
-- A day with fake GPS during duty is decided by the Admin / Manager: valid (counts) or not valid (note required).
-- Every other day counts as present automatically.
ALTER TABLE public.geo_attendance ADD COLUMN IF NOT EXISTS review_status text CHECK (review_status IN ('valid', 'not_valid'));
ALTER TABLE public.geo_attendance ADD COLUMN IF NOT EXISTS review_note text;
ALTER TABLE public.geo_attendance ADD COLUMN IF NOT EXISTS reviewed_by text;
ALTER TABLE public.geo_attendance ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS geo_attendance_one_open ON public.geo_attendance (staff_id) WHERE out_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS geo_attendance_token ON public.geo_attendance (upload_token);
CREATE INDEX IF NOT EXISTS geo_attendance_company_date ON public.geo_attendance (company_id, work_date);
CREATE INDEX IF NOT EXISTS geo_attendance_staff_date ON public.geo_attendance (staff_id, work_date);

CREATE TABLE IF NOT EXISTS public.geo_points (
    id            bigserial PRIMARY KEY,
    company_id    uuid NOT NULL DEFAULT public.current_company_id() REFERENCES public.companies(id),
    attendance_id uuid NOT NULL REFERENCES public.geo_attendance(id) ON DELETE CASCADE,
    staff_id      text NOT NULL,
    recorded_at   timestamptz NOT NULL,
    lat           double precision NOT NULL,
    lng           double precision NOT NULL,
    accuracy_m    real,
    speed_mps     real,
    battery_pct   smallint,
    is_mocked     boolean NOT NULL DEFAULT false,
    source        text NOT NULL DEFAULT 'track'
                  CHECK (source IN ('track', 'turn', 'still', 'punch')),   -- ~100 m move | corner | 10-min "still here" | punch
    received_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (attendance_id, recorded_at)
);
CREATE INDEX IF NOT EXISTS geo_points_company_time ON public.geo_points (company_id, recorded_at);

CREATE TABLE IF NOT EXISTS public.geo_events (
    id            bigserial PRIMARY KEY,
    company_id    uuid NOT NULL DEFAULT public.current_company_id() REFERENCES public.companies(id),
    attendance_id uuid NOT NULL REFERENCES public.geo_attendance(id) ON DELETE CASCADE,
    staff_id      text NOT NULL,
    happened_at   timestamptz NOT NULL,
    kind          text NOT NULL,   -- gps_off | gps_on | mock | permission_lost | reboot | service_start | service_stop | fix_failed | clock_wrong | auto_punch_out
    detail        jsonb NOT NULL DEFAULT '{}',
    UNIQUE (attendance_id, happened_at, kind)
);

-- read: own / Admin / Location Tracking right for own team; write: only the functions below
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['geo_attendance', 'geo_points', 'geo_events'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM anon, authenticated', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
        EXECUTE format('DROP POLICY IF EXISTS "company isolation" ON public.%I', t);
        EXECUTE format(
            'CREATE POLICY "company isolation" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
            'USING (company_id = (SELECT public.current_company_id())) '
            'WITH CHECK (company_id = (SELECT public.current_company_id()))', t);
        EXECUTE format('DROP POLICY IF EXISTS "geo read" ON public.%I', t);
        EXECUTE format('CREATE POLICY "geo read" ON public.%I FOR SELECT TO authenticated USING (public._geo_can_view(staff_id))', t);
    END LOOP;
END $$;
GRANT SELECT ON public.geo_attendance, public.geo_points, public.geo_events TO authenticated;

-- 4. Distance (same rules as the R&D, settings per company) -------------------------
-- straight-line metres (haversine). STRICT: a missing coordinate gives NULL, never half the Earth.
CREATE OR REPLACE FUNCTION public.geo_dist_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
RETURNS float8 LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT 2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(lat2 - lat1) / 2), 2)
        + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))));
$$;

-- Decides for every point of one duty session whether it counts for km and the map line.
--   used = true  : on the route; seg_m = metres from the previous used point
--   used = false : reason = fake_gps | low_accuracy | not_moved | jump | spike
-- not_moved: closer to the last used point than both readings' accuracy together (min 40 m,
-- min 15 m for a corner point); while still (10-min point, punch, or slower than 0.3 m/s) at least 150 m.
-- jump: faster than 150 km/h. spike: one reading > 250 m away with the phone straight back.
CREATE OR REPLACE FUNCTION public.geo_clean_points(p_attendance uuid)
RETURNS TABLE (point_id bigint, used boolean, reason text, seg_m float8)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s jsonb;
    v_max_acc float8; v_base float8;
    ids bigint[]; lats float8[]; lngs float8[]; accs float8[]; ts timestamptz[]; mocks boolean[];
    spds float8[]; srcs text[];
    v_still boolean;
    n int; i int; j int;
    a int;
    d float8; dt float8; thr float8; d_next float8; d_back float8;
BEGIN
    s := public.geo_settings_for((SELECT company_id FROM geo_attendance WHERE id = p_attendance));
    v_max_acc := (s ->> 'max_accuracy_m')::float8;
    v_base := least((s ->> 'track_min_move_m')::float8, 50) * 0.8;
    SELECT array_agg(p.id ORDER BY p.recorded_at, p.id), array_agg(p.lat ORDER BY p.recorded_at, p.id),
           array_agg(p.lng ORDER BY p.recorded_at, p.id), array_agg(p.accuracy_m ORDER BY p.recorded_at, p.id),
           array_agg(p.recorded_at ORDER BY p.recorded_at, p.id), array_agg(p.is_mocked ORDER BY p.recorded_at, p.id),
           array_agg(p.speed_mps ORDER BY p.recorded_at, p.id), array_agg(p.source ORDER BY p.recorded_at, p.id)
      INTO ids, lats, lngs, accs, ts, mocks, spds, srcs
      FROM geo_points p WHERE p.attendance_id = p_attendance;
    n := coalesce(array_length(ids, 1), 0);

    FOR i IN 1 .. n LOOP
        point_id := ids[i]; seg_m := 0; used := false; reason := NULL;
        IF mocks[i] THEN
            reason := 'fake_gps';
        ELSIF accs[i] IS NOT NULL AND accs[i] > v_max_acc THEN
            reason := 'low_accuracy';
        ELSIF a IS NULL THEN
            used := true; a := i;
        ELSE
            d   := geo_dist_m(lats[a], lngs[a], lats[i], lngs[i]);
            dt  := extract(epoch FROM ts[i] - ts[a]);
            thr := greatest(CASE WHEN srcs[i] = 'turn' THEN 15 ELSE v_base END,
                            coalesce(accs[a], 0) + coalesce(accs[i], 0));
            v_still := srcs[i] IN ('still', 'punch')
                       OR (dt > 0 AND d / dt < 0.3 AND coalesce(spds[i], 0) < 0.5);
            IF v_still THEN
                thr := greatest(thr, 150, 2 * (coalesce(accs[a], 0) + coalesce(accs[i], 0)));
            END IF;
            IF d < thr THEN
                reason := 'not_moved';
            ELSIF dt <= 0 OR d / dt > 41.7 THEN
                reason := 'jump';
            ELSE
                j := i + 1;
                WHILE j <= n AND (mocks[j] OR (accs[j] IS NOT NULL AND accs[j] > v_max_acc)) LOOP j := j + 1; END LOOP;
                IF d > 250 AND j <= n THEN
                    d_next := geo_dist_m(lats[i], lngs[i], lats[j], lngs[j]);
                    d_back := geo_dist_m(lats[a], lngs[a], lats[j], lngs[j]);
                    IF d_next > 250 AND d_back < 0.3 * least(d, d_next) THEN
                        reason := 'spike';
                    END IF;
                END IF;
                IF reason IS NULL THEN
                    used := true; seg_m := d; a := i;
                END IF;
            END IF;
        END IF;
        RETURN NEXT;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.geo_calc_km(p_attendance uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_factor float8;
    v_total float8; v_used int; v_raw float8;
BEGIN
    v_factor := (public.geo_settings_for((SELECT company_id FROM geo_attendance WHERE id = p_attendance)) ->> 'road_factor')::float8;
    SELECT coalesce(sum(c.seg_m), 0), count(*) FILTER (WHERE c.used)
      INTO v_total, v_used FROM geo_clean_points(p_attendance) c;
    SELECT coalesce(sum(x.d), 0) INTO v_raw FROM (
        SELECT geo_dist_m(lag(lat) OVER w, lag(lng) OVER w, lat, lng) AS d
          FROM geo_points WHERE attendance_id = p_attendance AND NOT is_mocked
        WINDOW w AS (ORDER BY recorded_at, id)) x;
    UPDATE geo_attendance
       SET km_total = round((v_total * v_factor / 1000)::numeric, 2),
           km_raw = round((v_raw / 1000)::numeric, 2),
           points_used = v_used
     WHERE id = p_attendance;
    RETURN round((v_total * v_factor / 1000)::numeric, 2);
END $$;

-- 5. For the app: my status, Punch In / Punch Out ------------------------------------
-- Everything the app needs to decide what to show, in one call.
CREATE OR REPLACE FUNCTION public.geo_my_status()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me public.team_users;
    v_on boolean;
    v_open public.geo_attendance;
BEGIN
    SELECT * INTO v_me FROM public.team_users
     WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(is_active, true) AND company_id = public.current_company_id()
     LIMIT 1;
    IF NOT FOUND THEN RETURN json_build_object('enabled', false); END IF;
    v_on := public._geo_enabled(v_me.company_id);
    IF NOT v_on THEN RETURN json_build_object('enabled', false); END IF;
    SELECT * INTO v_open FROM public.geo_attendance WHERE staff_id = v_me.id AND out_at IS NULL;
    RETURN json_build_object(
        'enabled', true,
        'me', json_build_object('id', v_me.id, 'name', trim(coalesce(v_me.first_name, '') || ' ' || coalesce(v_me.last_name, '')),
                                'role', v_me.role),
        'can_track', coalesce(v_me.location_tracking, true),
        'is_admin', public.is_team_admin(),
        'can_view_team', public.is_team_admin() OR public._geo_has_right(),
        'settings', public.geo_settings_for(v_me.company_id),
        'open', CASE WHEN v_open.id IS NULL THEN NULL ELSE to_jsonb(v_open) END   -- includes my upload_token
    );
END $$;

-- No geofence: works from anywhere, records time + location. Refused while a fake GPS (mock location) app is on.
-- p_vehicle is ignored (no vehicle choice, no allowance); it stays only so older apps keep working.
CREATE OR REPLACE FUNCTION public.geo_punch_in(
    p_lat float8, p_lng float8, p_accuracy real, p_is_mocked boolean,
    p_vehicle text DEFAULT NULL, p_device text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me public.team_users;
    s jsonb;
    v_att public.geo_attendance;
BEGIN
    SELECT * INTO v_me FROM public.team_users
     WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(is_active, true) AND company_id = public.current_company_id()
     LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not signed in to a company.'; END IF;
    IF NOT public._geo_enabled(v_me.company_id) THEN
        RAISE EXCEPTION 'Location tracking is not switched on for your company.';
    END IF;
    IF NOT coalesce(v_me.location_tracking, true) THEN
        RAISE EXCEPTION 'Location tracking is turned off for your account. Please ask your admin.';
    END IF;
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
        RAISE EXCEPTION 'Location is needed to punch in.';
    END IF;
    IF coalesce(p_is_mocked, false) THEN
        RAISE EXCEPTION 'A fake GPS (mock location) app is on. Turn it off in Developer options, then punch in.';
    END IF;
    IF EXISTS (SELECT 1 FROM geo_attendance WHERE staff_id = v_me.id AND out_at IS NULL) THEN
        RAISE EXCEPTION 'You are already punched in.';
    END IF;
    s := public.geo_settings_for(v_me.company_id);

    INSERT INTO geo_attendance (company_id, staff_id, staff_name, auth_user_id, work_date,
                                in_lat, in_lng, in_accuracy_m, in_status, vehicle, device_info)
    VALUES (v_me.company_id, v_me.id, trim(coalesce(v_me.first_name, '') || ' ' || coalesce(v_me.last_name, '')), auth.uid(),
            (now() AT TIME ZONE (s ->> 'timezone'))::date,
            p_lat, p_lng, p_accuracy, 'ok',
            NULL, left(p_device, 200))
    RETURNING * INTO v_att;

    INSERT INTO geo_points (company_id, attendance_id, staff_id, recorded_at, lat, lng, accuracy_m, is_mocked, source)
    VALUES (v_att.company_id, v_att.id, v_att.staff_id, v_att.in_at, p_lat, p_lng, p_accuracy, coalesce(p_is_mocked, false), 'punch');

    RETURN json_build_object('ok', true, 'attendance_id', v_att.id, 'upload_token', v_att.upload_token,
        'status', v_att.in_status, 'in_at', v_att.in_at,
        'interval_s', (s ->> 'track_interval_s')::int, 'min_move_m', (s ->> 'track_min_move_m')::int,
        'max_accuracy_m', (s ->> 'max_accuracy_m')::int);
END $$;

CREATE OR REPLACE FUNCTION public.geo_punch_out(
    p_lat float8, p_lng float8, p_accuracy real, p_is_mocked boolean)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me public.team_users;
    v_att public.geo_attendance;
    v_km numeric;
BEGIN
    SELECT * INTO v_me FROM public.team_users
     WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(is_active, true) AND company_id = public.current_company_id()
     LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not signed in to a company.'; END IF;
    -- punching OUT always works, even if the switch was turned off meanwhile; a fake location is not recorded
    UPDATE geo_attendance
       SET out_at = now(),
           out_lat = CASE WHEN coalesce(p_is_mocked, false) THEN NULL ELSE p_lat END,
           out_lng = CASE WHEN coalesce(p_is_mocked, false) THEN NULL ELSE p_lng END,
           out_accuracy_m = CASE WHEN coalesce(p_is_mocked, false) THEN NULL ELSE p_accuracy END,
           out_mocked = coalesce(p_is_mocked, false)
     WHERE staff_id = v_me.id AND out_at IS NULL
    RETURNING * INTO v_att;
    IF NOT FOUND THEN RAISE EXCEPTION 'You are not punched in.'; END IF;
    IF coalesce(p_is_mocked, false) THEN
        INSERT INTO geo_events (company_id, attendance_id, staff_id, happened_at, kind, detail)
        VALUES (v_att.company_id, v_att.id, v_att.staff_id, v_att.out_at, 'mock', '{"at": "punch_out"}')
        ON CONFLICT DO NOTHING;
    END IF;
    IF p_lat IS NOT NULL AND NOT coalesce(p_is_mocked, false) THEN
        INSERT INTO geo_points (company_id, attendance_id, staff_id, recorded_at, lat, lng, accuracy_m, is_mocked, source)
        VALUES (v_att.company_id, v_att.id, v_att.staff_id, v_att.out_at, p_lat, p_lng, p_accuracy, coalesce(p_is_mocked, false), 'punch')
        ON CONFLICT DO NOTHING;
    END IF;
    v_km := geo_calc_km(v_att.id);
    RETURN json_build_object('ok', true, 'attendance_id', v_att.id, 'out_at', v_att.out_at, 'km', v_km);
END $$;

-- 6. Upload from the phone's tracking service (no login needed, per-day token only) ----
-- p_points: [{"t":"2026-12-08T10:00:00Z","lat":..,"lng":..,"acc":..,"spd":..,"bat":..,"mock":false,"src":"move|turn|still"}]
-- p_events: [{"t":"...","kind":"gps_off","detail":{...}}]
-- p_device_now: the phone's clock; more than 2 min off -> all times shifted (clock_wrong event).
CREATE OR REPLACE FUNCTION public.geo_upload(p_token uuid, p_points jsonb DEFAULT '[]', p_events jsonb DEFAULT '[]',
                                             p_device_now timestamptz DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_att public.geo_attendance;
    v_shift interval := interval '0';
    v_offset_s int := 0;
    n_points int := 0;
    n_events int := 0;
    n_mock int := 0;
    v_mock_t timestamptz;
BEGIN
    SELECT * INTO v_att FROM geo_attendance WHERE upload_token = p_token;
    IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'unknown_token'); END IF;
    IF v_att.in_at < now() - interval '7 days' THEN
        RETURN json_build_object('ok', false, 'error', 'too_old');
    END IF;
    IF NOT public._geo_enabled(v_att.company_id) THEN
        RETURN json_build_object('ok', false, 'error', 'disabled');
    END IF;
    IF jsonb_array_length(coalesce(p_points, '[]')) > 1000 OR jsonb_array_length(coalesce(p_events, '[]')) > 200 THEN
        RETURN json_build_object('ok', false, 'error', 'batch_too_large');
    END IF;

    IF p_device_now IS NOT NULL THEN
        v_offset_s := round(extract(epoch FROM now() - p_device_now));
        IF abs(v_offset_s) > 120 THEN
            v_shift := make_interval(secs => v_offset_s);
            INSERT INTO geo_events (company_id, attendance_id, staff_id, happened_at, kind, detail)
            VALUES (v_att.company_id, v_att.id, v_att.staff_id, date_trunc('hour', now()), 'clock_wrong',
                    json_build_object('phone_minus_server_s', -v_offset_s)::jsonb)
            ON CONFLICT DO NOTHING;
        END IF;
    END IF;

    INSERT INTO geo_points (company_id, attendance_id, staff_id, recorded_at, lat, lng, accuracy_m, speed_mps, battery_pct, is_mocked, source)
    SELECT v_att.company_id, v_att.id, v_att.staff_id, x.t + v_shift, x.lat, x.lng, x.acc, x.spd, x.bat, coalesce(x.mock, false),
           CASE WHEN x.src IN ('still', 'turn') THEN x.src ELSE 'track' END
      FROM jsonb_to_recordset(coalesce(p_points, '[]'))
           AS x(t timestamptz, lat float8, lng float8, acc real, spd real, bat smallint, mock boolean, src text)
     WHERE x.t IS NOT NULL AND x.lat BETWEEN -90 AND 90 AND x.lng BETWEEN -180 AND 180
       AND NOT (x.lat = 0 AND x.lng = 0)
       AND NOT coalesce(x.mock, false)          -- fake locations are never recorded (only alerted)
       AND x.t + v_shift >= v_att.in_at - interval '2 minutes'
       AND x.t + v_shift <= coalesce(v_att.out_at, now() + interval '2 minutes')
    ON CONFLICT (attendance_id, recorded_at) DO NOTHING;
    GET DIAGNOSTICS n_points = ROW_COUNT;

    -- fake points in the batch: not stored; one "mock" alert unless the phone already sent one
    SELECT count(*), min(x.t) INTO n_mock, v_mock_t
      FROM jsonb_to_recordset(coalesce(p_points, '[]')) AS x(t timestamptz, mock boolean)
     WHERE coalesce(x.mock, false) AND x.t IS NOT NULL;
    IF n_mock > 0 AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(coalesce(p_events, '[]')) AS e(kind text) WHERE e.kind = 'mock') THEN
        INSERT INTO geo_events (company_id, attendance_id, staff_id, happened_at, kind, detail)
        VALUES (v_att.company_id, v_att.id, v_att.staff_id, v_mock_t + v_shift, 'mock', json_build_object('points', n_mock)::jsonb)
        ON CONFLICT DO NOTHING;
    END IF;

    INSERT INTO geo_events (company_id, attendance_id, staff_id, happened_at, kind, detail)
    SELECT v_att.company_id, v_att.id, v_att.staff_id, x.t + v_shift, left(x.kind, 40), coalesce(x.detail, '{}')
      FROM jsonb_to_recordset(coalesce(p_events, '[]')) AS x(t timestamptz, kind text, detail jsonb)
     WHERE x.t IS NOT NULL AND x.kind IS NOT NULL
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n_events = ROW_COUNT;

    IF n_points > 0 THEN PERFORM geo_calc_km(v_att.id); END IF;

    RETURN json_build_object('ok', true, 'points', n_points, 'events', n_events,
                             'open', v_att.out_at IS NULL, 'clock_offset_s', v_offset_s,
                             'km', (SELECT km_total FROM geo_attendance WHERE id = v_att.id));
END $$;

-- 7. Reading (app + portal) -----------------------------------------------------------
-- an open CRM visit (lead_visits started, not ended) of this person: {"name": lead/company, "since": start}
-- (dynamic SQL: lead_visits / leads are read only if they exist)
CREATE OR REPLACE FUNCTION public._geo_open_visit(p_company uuid, p_name text)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r json;
BEGIN
    IF to_regclass('public.lead_visits') IS NULL OR to_regclass('public.leads') IS NULL THEN RETURN NULL; END IF;
    EXECUTE $q$
        SELECT json_build_object('name', coalesce(nullif(trim(l.company), ''), l.name), 'since', lv.start_time)
          FROM public.lead_visits lv LEFT JOIN public.leads l ON l.id = lv.lead_id
         WHERE lv.company_id = $1 AND lower(trim(lv.staff_name)) = lower(trim($2))
           AND lv.start_time IS NOT NULL AND lv.end_time IS NULL AND lv.start_time > now() - interval '12 hours'
         ORDER BY lv.start_time DESC LIMIT 1 $q$
      INTO r USING p_company, p_name;
    RETURN r;
END $$;

-- staff whose tracking the caller may see (for the staff picker): self, Admin: all, right: own team
CREATE OR REPLACE FUNCTION public.geo_staff_list()
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(json_agg(json_build_object(
               'id', t.id, 'full_name', trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')),
               'role', t.role, 'tracking', coalesce(t.location_tracking, true), 'active', coalesce(t.is_active, true),
               'mobile', to_jsonb(t) ->> 'mobile', 'reporting_head', to_jsonb(t) ->> 'reporting_head',
               'designation', to_jsonb(t) ->> 'designation')
             ORDER BY lower(trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')))), '[]')
      FROM public.team_users t
     WHERE t.company_id = public.current_company_id()
       AND public._geo_can_view(t.id);
$$;

-- everyone the caller may see who is on duty now, with their last point
CREATE OR REPLACE FUNCTION public.geo_live_staff()
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(json_agg(row_to_json(x) ORDER BY lower(x.full_name)), '[]') FROM (
        SELECT a.id AS attendance_id, a.staff_id, a.staff_name AS full_name, a.in_at, a.in_status,
               a.in_lat, a.in_lng, a.km_total,
               lp.recorded_at AS last_at, lp.lat, lp.lng, lp.accuracy_m, lp.speed_mps, lp.battery_pct, lp.is_mocked,
               (SELECT max(p.recorded_at) FROM geo_points p WHERE p.attendance_id = a.id AND p.source IN ('track', 'turn')) AS last_move_at,
               (SELECT count(*) FROM geo_events e WHERE e.attendance_id = a.id
                   AND e.kind IN ('gps_off', 'mock', 'permission_lost', 'fix_failed')) AS alert_count,
               (SELECT count(*) FROM geo_events e WHERE e.attendance_id = a.id AND e.kind = 'mock') AS mock_count,
               -- the latest state-changing event: gps_off / permission_lost not followed by gps_on = a problem now
               (SELECT e.kind FROM geo_events e WHERE e.attendance_id = a.id
                   AND e.kind IN ('gps_off', 'gps_on', 'permission_lost', 'service_start')
                 ORDER BY e.happened_at DESC LIMIT 1) AS last_state,
               to_jsonb(t) ->> 'mobile' AS mobile, to_jsonb(t) ->> 'reporting_head' AS reporting_head,
               to_jsonb(t) ->> 'designation' AS designation,
               public._geo_open_visit(a.company_id, a.staff_name) AS visit
          FROM geo_attendance a
          JOIN public.team_users t ON t.id = a.staff_id
          LEFT JOIN LATERAL (SELECT * FROM geo_points p WHERE p.attendance_id = a.id
                              ORDER BY p.recorded_at DESC LIMIT 1) lp ON true
         WHERE a.out_at IS NULL
           AND a.company_id = public.current_company_id()
           AND public._geo_can_view(a.staff_id)
    ) x;
$$;

-- one person's day: every duty session with its points (used/why for the map) and events
CREATE OR REPLACE FUNCTION public.geo_day_route(p_user text, p_date date)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public._geo_can_view(p_user) THEN RAISE EXCEPTION 'Not allowed.'; END IF;
    RETURN (SELECT coalesce(json_agg(json_build_object(
                'attendance', to_jsonb(a) - 'upload_token',
                'points', (SELECT coalesce(json_agg(json_build_object(
                                't', p.recorded_at, 'lat', p.lat, 'lng', p.lng, 'acc', p.accuracy_m,
                                'spd', p.speed_mps, 'bat', p.battery_pct, 'mock', p.is_mocked, 'src', p.source,
                                'used', c.used, 'why', c.reason,
                                'late_s', round(extract(epoch FROM p.received_at - p.recorded_at)))
                            ORDER BY p.recorded_at, p.id), '[]')
                             FROM geo_points p JOIN geo_clean_points(a.id) c ON c.point_id = p.id
                            WHERE p.attendance_id = a.id),
                'events', (SELECT coalesce(json_agg(json_build_object('t', e.happened_at, 'kind', e.kind, 'detail', e.detail)
                            ORDER BY e.happened_at), '[]')
                             FROM geo_events e WHERE e.attendance_id = a.id)
            ) ORDER BY a.in_at), '[]')
              FROM geo_attendance a
             WHERE a.staff_id = p_user AND a.work_date = p_date
               AND a.company_id = public.current_company_id());
END $$;

-- Admin: change this company's tracking settings (only known keys, sane ranges)
CREATE OR REPLACE FUNCTION public.geo_save_settings(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_company uuid := public.current_company_id();
    v_new jsonb := '{}'::jsonb;
    k text;
BEGIN
    IF v_company IS NULL OR NOT public.is_team_admin() THEN RAISE EXCEPTION 'Only an Admin can change tracking settings.'; END IF;
    IF NOT public._geo_enabled(v_company) THEN RAISE EXCEPTION 'Location tracking is not switched on for your company.'; END IF;
    FOR k IN SELECT jsonb_object_keys(coalesce(p, '{}'::jsonb)) LOOP
        IF k NOT IN ('track_interval_s', 'track_min_move_m', 'max_accuracy_m', 'road_factor', 'auto_punch_out', 'late_after', 'retention_days') THEN
            RAISE EXCEPTION 'Unknown setting: %', k;
        END IF;
    END LOOP;
    IF p ? 'track_interval_s' AND (p ->> 'track_interval_s')::int NOT BETWEEN 30 AND 900 THEN RAISE EXCEPTION 'Interval must be 30–900 seconds.'; END IF;
    IF p ? 'track_min_move_m' AND (p ->> 'track_min_move_m')::int NOT BETWEEN 20 AND 1000 THEN RAISE EXCEPTION 'Distance must be 20–1000 m.'; END IF;
    IF p ? 'max_accuracy_m' AND (p ->> 'max_accuracy_m')::int NOT BETWEEN 10 AND 200 THEN RAISE EXCEPTION 'Accuracy must be 10–200 m.'; END IF;
    IF p ? 'road_factor' AND (p ->> 'road_factor')::numeric NOT BETWEEN 1 AND 1.5 THEN RAISE EXCEPTION 'Road factor must be 1.00–1.50.'; END IF;
    IF p ? 'retention_days' AND (p ->> 'retention_days')::int NOT BETWEEN 7 AND 365 THEN RAISE EXCEPTION 'Keep days must be 7–365.'; END IF;
    IF p ? 'auto_punch_out' THEN PERFORM (p ->> 'auto_punch_out')::time; END IF;
    IF p ? 'late_after' THEN PERFORM (p ->> 'late_after')::time; END IF;
    v_new := coalesce((SELECT geo_settings FROM company_settings WHERE company_id = v_company ORDER BY created_at LIMIT 1), '{}'::jsonb) || p;
    UPDATE company_settings SET geo_settings = v_new WHERE company_id = v_company;
    RETURN public.geo_settings_for(v_company);
END $$;

-- Attendance register for one date: every person the caller may see who is tracked (or punched that day),
-- with that day's duty sessions and their warnings. Absent / present / on duty / needs decision is worked out
-- by the screen from this. Every day counts as present automatically; only fake-GPS days need a decision.
CREATE OR REPLACE FUNCTION public.geo_register(p_date date)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH ses AS (
        SELECT a.*,
               (SELECT count(*) FROM geo_events e WHERE e.attendance_id = a.id AND e.kind = 'mock')
                 + (a.in_status = 'mock')::int AS mocks,
               coalesce((SELECT round(sum(extract(epoch FROM coalesce(
                            (SELECT min(e2.happened_at) FROM geo_events e2
                              WHERE e2.attendance_id = a.id AND e2.kind = 'gps_on' AND e2.happened_at > e.happened_at),
                            a.out_at, now()) - e.happened_at)) / 60)
                           FROM geo_events e WHERE e.attendance_id = a.id AND e.kind = 'gps_off'), 0) AS gps_off_min,
               (SELECT max(p.recorded_at) FROM geo_points p WHERE p.attendance_id = a.id) AS last_at
          FROM geo_attendance a
         WHERE a.work_date = p_date AND a.company_id = public.current_company_id()
    )
    SELECT coalesce(json_agg(x.r ORDER BY x.k), '[]') FROM (
        SELECT lower(trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''))) AS k,
               json_build_object(
                   'staff_id', t.id,
                   'full_name', trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')),
                   'mobile', to_jsonb(t) ->> 'mobile', 'reporting_head', to_jsonb(t) ->> 'reporting_head',
                   'designation', to_jsonb(t) ->> 'designation',
                   'sessions', (SELECT coalesce(json_agg(json_build_object(
                                    'id', s.id, 'in_at', s.in_at, 'in_lat', s.in_lat, 'in_lng', s.in_lng, 'in_status', s.in_status,
                                    'out_at', s.out_at, 'out_lat', s.out_lat, 'out_lng', s.out_lng, 'out_auto', s.out_auto,
                                    'km', s.km_total, 'mocks', s.mocks, 'gps_off_min', s.gps_off_min, 'last_at', s.last_at,
                                    'review_status', s.review_status, 'review_note', s.review_note,
                                    'reviewed_by', s.reviewed_by) ORDER BY s.in_at), '[]')
                                  FROM ses s WHERE s.staff_id = t.id)) AS r
          FROM public.team_users t
         WHERE t.company_id = public.current_company_id()
           AND public._geo_can_view(t.id)
           AND ((coalesce(t.location_tracking, true) AND coalesce(t.is_active, true))
                OR EXISTS (SELECT 1 FROM ses s WHERE s.staff_id = t.id))
    ) x;
$$;

-- Admin / Manager decides a day with fake GPS: valid (counts) or not valid (note required).
CREATE OR REPLACE FUNCTION public.geo_review_day(p_user text, p_date date, p_valid boolean, p_note text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me public.team_users;
    n int;
BEGIN
    SELECT * INTO v_me FROM public.team_users
     WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(is_active, true) AND company_id = public.current_company_id()
     LIMIT 1;
    IF NOT FOUND OR NOT (public.is_team_admin() OR public._geo_has_right()) OR NOT public._geo_can_view(p_user) THEN
        RAISE EXCEPTION 'Only an Admin or Manager can decide this day.';
    END IF;
    IF p_user = v_me.id AND NOT public.is_team_admin() THEN
        RAISE EXCEPTION 'You cannot decide your own day.';
    END IF;
    IF p_valid IS NULL THEN RAISE EXCEPTION 'Choose valid or not valid.'; END IF;
    IF NOT p_valid AND coalesce(trim(p_note), '') = '' THEN
        RAISE EXCEPTION 'Please write a note: why is this day not valid?';
    END IF;
    UPDATE geo_attendance a
       SET review_status = CASE WHEN p_valid THEN 'valid' ELSE 'not_valid' END,
           review_note = nullif(trim(p_note), ''),
           reviewed_by = trim(coalesce(v_me.first_name, '') || ' ' || coalesce(v_me.last_name, '')),
           reviewed_at = now()
     WHERE a.staff_id = p_user AND a.work_date = p_date AND a.company_id = public.current_company_id()
       AND (a.in_status = 'mock' OR EXISTS (SELECT 1 FROM geo_events e WHERE e.attendance_id = a.id AND e.kind = 'mock'));
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'This day has no fake GPS, so it needs no decision.'; END IF;
    RETURN json_build_object('ok', true, 'sessions', n);
END $$;

-- Alerts between two dates for the people the caller may see (GPS off, fake GPS, permission removed, ...).
CREATE OR REPLACE FUNCTION public.geo_alerts(p_from date, p_to date)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.t DESC), '[]') FROM (
        SELECT e.id, e.happened_at AS t, e.kind, e.detail, a.staff_id, a.staff_name AS full_name, a.work_date,
               a.id AS attendance_id, a.review_status,
               CASE WHEN e.kind = 'gps_off' THEN
                   (SELECT min(e2.happened_at) FROM geo_events e2
                     WHERE e2.attendance_id = a.id AND e2.kind = 'gps_on' AND e2.happened_at > e.happened_at) END AS resolved_at
          FROM geo_events e JOIN geo_attendance a ON a.id = e.attendance_id
         WHERE a.company_id = public.current_company_id()
           AND a.work_date BETWEEN p_from AND p_to
           AND e.kind IN ('gps_off', 'mock', 'permission_lost', 'fix_failed', 'auto_punch_out', 'clock_wrong', 'reboot')
           AND public._geo_can_view(a.staff_id)
         ORDER BY e.happened_at DESC
         LIMIT 500
    ) x;
$$;

-- Report between two dates: one row per person (days, km, hours, automatic punch-outs, fake-GPS days).
CREATE OR REPLACE FUNCTION public.geo_report(p_from date, p_to date)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(json_agg(row_to_json(x) ORDER BY lower(x.full_name)), '[]') FROM (
        SELECT a.staff_id, max(a.staff_name) AS full_name,
               count(DISTINCT a.work_date) AS days,
               round(sum(coalesce(a.km_total, 0)), 2) AS km,
               round(sum(extract(epoch FROM coalesce(a.out_at, now()) - a.in_at)) / 60) AS duty_min,
               count(*) FILTER (WHERE a.out_auto) AS auto_outs,
               count(DISTINCT a.work_date) FILTER (WHERE a.in_status = 'mock'
                   OR EXISTS (SELECT 1 FROM geo_events e WHERE e.attendance_id = a.id AND e.kind = 'mock')) AS fake_days,
               count(DISTINCT a.work_date) FILTER (WHERE a.review_status = 'not_valid') AS not_valid_days
          FROM geo_attendance a
         WHERE a.company_id = public.current_company_id()
           AND a.work_date BETWEEN p_from AND p_to
           AND public._geo_can_view(a.staff_id)
         GROUP BY a.staff_id
    ) x;
$$;

-- CRM visits (lead_visits) of one person on one day, with the lead's saved location ("lat,lng"), so the
-- Day route can show whether the visit happened at the lead's place.
CREATE OR REPLACE FUNCTION public.geo_day_visits(p_user text, p_date date)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_name text;
    v_tz text;
    r json;
BEGIN
    IF NOT public._geo_can_view(p_user) THEN RAISE EXCEPTION 'Not allowed.'; END IF;
    IF to_regclass('public.lead_visits') IS NULL OR to_regclass('public.leads') IS NULL THEN RETURN '[]'::json; END IF;
    SELECT trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) INTO v_name FROM public.team_users WHERE id = p_user;
    v_tz := public.geo_settings_for(public.current_company_id()) ->> 'timezone';
    EXECUTE $q$
        SELECT coalesce(json_agg(json_build_object(
                   'id', lv.id, 'start', coalesce(lv.start_time, lv.date), 'end', lv.end_time,
                   'purpose', lv.purpose, 'subject', lv.subject,
                   'lead_name', coalesce(nullif(trim(l.company), ''), l.name), 'lead_latlng', l.lat_long)
                 ORDER BY coalesce(lv.start_time, lv.date)), '[]')
          FROM public.lead_visits lv LEFT JOIN public.leads l ON l.id = lv.lead_id
         WHERE lv.company_id = $1 AND lower(trim(lv.staff_name)) = lower($2)
           AND (coalesce(lv.start_time, lv.date) AT TIME ZONE $3)::date = $4 $q$
      INTO r USING public.current_company_id(), v_name, v_tz, p_date;
    RETURN r;
END $$;

-- 8. Every 15 minutes: auto punch-out at each company's time + delete old points -----
CREATE OR REPLACE FUNCTION public.geo_daily_maintenance()
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    a record;
    lp record;
    s jsonb;
    v_cut timestamptz;
    n_closed int := 0;
    n_deleted int := 0;
    n int;
    c record;
BEGIN
    FOR a IN SELECT * FROM geo_attendance WHERE out_at IS NULL LOOP
        s := public.geo_settings_for(a.company_id);
        v_cut := (a.work_date + (s ->> 'auto_punch_out')::time) AT TIME ZONE (s ->> 'timezone');
        -- punched in after that time (late duty): closed at the same time the next day, never before the punch in
        IF v_cut <= a.in_at THEN v_cut := v_cut + interval '1 day'; END IF;
        CONTINUE WHEN now() < v_cut;
        SELECT lat, lng, accuracy_m INTO lp FROM geo_points
         WHERE attendance_id = a.id AND recorded_at <= v_cut ORDER BY recorded_at DESC LIMIT 1;
        UPDATE geo_attendance SET out_at = v_cut, out_auto = true,
               out_lat = lp.lat, out_lng = lp.lng, out_accuracy_m = lp.accuracy_m
         WHERE id = a.id;
        INSERT INTO geo_events (company_id, attendance_id, staff_id, happened_at, kind)
        VALUES (a.company_id, a.id, a.staff_id, v_cut, 'auto_punch_out') ON CONFLICT DO NOTHING;
        PERFORM geo_calc_km(a.id);
        n_closed := n_closed + 1;
    END LOOP;
    -- raw points older than each company's keep days (km, punch times and events stay)
    FOR c IN SELECT DISTINCT company_id FROM geo_points LOOP
        DELETE FROM geo_points
         WHERE company_id = c.company_id
           AND recorded_at < now() - make_interval(days => (public.geo_settings_for(c.company_id) ->> 'retention_days')::int);
        GET DIAGNOSTICS n = ROW_COUNT;
        n_deleted := n_deleted + n;
    END LOOP;
    -- keep the job's own run history small
    IF to_regclass('cron.job_run_details') IS NOT NULL THEN
        EXECUTE 'DELETE FROM cron.job_run_details WHERE end_time < now() - interval ''7 days''';
    END IF;
    RETURN json_build_object('closed', n_closed, 'points_deleted', n_deleted);
END $$;

-- 9. Who may call what -----------------------------------------------------------------
REVOKE ALL ON FUNCTION public.geo_settings_for(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._geo_enabled(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._geo_has_right() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._geo_can_view(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_clean_points(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_calc_km(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_daily_maintenance() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_my_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_punch_in(float8, float8, real, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_punch_out(float8, float8, real, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_staff_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_live_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_day_route(text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_save_settings(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_upload(uuid, jsonb, jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._geo_enabled(uuid) TO authenticated;          -- used inside the read policies
GRANT EXECUTE ON FUNCTION public._geo_has_right() TO authenticated;
GRANT EXECUTE ON FUNCTION public._geo_can_view(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_my_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_punch_in(float8, float8, real, boolean, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_punch_out(float8, float8, real, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_staff_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_live_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_day_route(text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_save_settings(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_upload(uuid, jsonb, jsonb, timestamptz) TO anon, authenticated;
REVOKE ALL ON FUNCTION public._geo_open_visit(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_register(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_review_day(text, date, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_alerts(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_report(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_day_visits(text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.geo_register(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_review_day(text, date, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_alerts(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_report(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_day_visits(text, date) TO authenticated;

-- 10. Optional: run maintenance every 15 minutes (needs the pg_cron extension) ---------
-- Supabase: Database -> Extensions -> enable "pg_cron" first; if it is not on, this step is skipped.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        EXECUTE $c$SELECT cron.schedule('geo-maintenance', '*/15 * * * *', 'SELECT public.geo_daily_maintenance()')$c$;
    ELSE
        RAISE NOTICE 'pg_cron is not enabled: the 9 pm auto punch-out and old-point clean-up will not run yet.';
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
