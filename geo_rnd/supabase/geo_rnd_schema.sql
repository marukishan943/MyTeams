-- =====================================================================================
-- GEO TRACKING R&D — database for the SEPARATE, FRESH test Supabase project.
-- !! Do NOT run this in the MyTeams production project. !!
--
-- Run once in the test project's SQL editor (safe to re-run).
-- First user who signs up becomes 'admin'; everyone after is 'staff'.
--
-- Design notes (see docs/GEO_TRACKING_PLAN.md):
--   * Location is stored only between Punch In and Punch Out.
--   * The phone's tracking service uploads with a per-day random upload_token
--     (geo_upload). It does not need the login session, so it keeps working when
--     the app screen is closed and never fights the app over login refresh.
--   * No geofence / offices: Punch In and Punch Out work from anywhere and just
--     record time + location. Fake GPS is flagged (never blocked).
--   * The phone saves a point every ~100 m of movement (plus one every 10 min while still).
--   * Distance (km) is calculated on the server, cleaned of jitter, bad accuracy,
--     fake GPS and impossible jumps.
-- =====================================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- 1. People ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name  text NOT NULL DEFAULT '',
    role       text NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, role)
    VALUES (NEW.id,
            coalesce(nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1)),
            CASE WHEN EXISTS (SELECT 1 FROM public.profiles) THEN 'staff' ELSE 'admin' END)
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

DROP POLICY IF EXISTS "read self or admin" ON public.profiles;
CREATE POLICY "read self or admin" ON public.profiles FOR SELECT TO authenticated
    USING (id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "admin update" ON public.profiles;
CREATE POLICY "admin update" ON public.profiles FOR UPDATE TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------- 2. Settings (one row) ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.geo_settings (
    id                int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    track_interval_s  int  NOT NULL DEFAULT 120 CHECK (track_interval_s BETWEEN 30 AND 900),  -- regular check: GPS on, still-here point, upload
    track_min_move_m  int  NOT NULL DEFAULT 100 CHECK (track_min_move_m BETWEEN 20 AND 1000),  -- a point every 100 m of movement
    max_accuracy_m    int  NOT NULL DEFAULT 50,
    ta_rates          jsonb NOT NULL DEFAULT '{"Bike": 3.5, "Car": 9}',
    auto_punch_out    time NOT NULL DEFAULT '21:00',
    retention_days    int  NOT NULL DEFAULT 30,
    timezone          text NOT NULL DEFAULT 'Asia/Kolkata',
    updated_at        timestamptz NOT NULL DEFAULT now()
);
-- km = straight lines between points x road_factor. With a point every ~100 m the line already
-- follows the road, so only a small correction; tune it against a bike/car odometer during R&D.
ALTER TABLE public.geo_settings ADD COLUMN IF NOT EXISTS road_factor numeric(4, 2) NOT NULL DEFAULT 1.05
    CHECK (road_factor BETWEEN 1 AND 1.5);
INSERT INTO public.geo_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.geo_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read" ON public.geo_settings;
CREATE POLICY "read" ON public.geo_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "admin update" ON public.geo_settings;
CREATE POLICY "admin update" ON public.geo_settings FOR UPDATE TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------- 3. Attendance (one row per duty session) --------------------------------
CREATE TABLE IF NOT EXISTS public.geo_attendance (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    work_date      date NOT NULL,
    in_at          timestamptz NOT NULL DEFAULT now(),
    in_lat         double precision,
    in_lng         double precision,
    in_accuracy_m  real,
    in_status      text NOT NULL CHECK (in_status IN ('ok', 'mock')),   -- mock = fake GPS at punch in
    out_at        timestamptz,
    out_lat        double precision,
    out_lng        double precision,
    out_accuracy_m real,
    out_mocked     boolean NOT NULL DEFAULT false,
    out_auto      boolean NOT NULL DEFAULT false,
    vehicle        text,
    device_info    text,
    upload_token   uuid NOT NULL DEFAULT gen_random_uuid(),
    km_total       numeric(8, 2),
    km_raw         numeric(8, 2),
    points_used    int,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS geo_attendance_one_open ON public.geo_attendance (user_id) WHERE out_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS geo_attendance_token ON public.geo_attendance (upload_token);
CREATE INDEX IF NOT EXISTS geo_attendance_date ON public.geo_attendance (work_date, user_id);
ALTER TABLE public.geo_attendance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read self or admin" ON public.geo_attendance;
CREATE POLICY "read self or admin" ON public.geo_attendance FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_admin());
-- no insert/update/delete policies: only the functions below write here

-- ---------- 4. Route points and events (append-only) ---------------------------------
CREATE TABLE IF NOT EXISTS public.geo_points (
    id            bigserial PRIMARY KEY,
    attendance_id uuid NOT NULL REFERENCES public.geo_attendance(id) ON DELETE CASCADE,
    user_id       uuid NOT NULL,
    recorded_at   timestamptz NOT NULL,
    lat           double precision NOT NULL,
    lng           double precision NOT NULL,
    accuracy_m    real,
    speed_mps     real,
    battery_pct   smallint,
    is_mocked     boolean NOT NULL DEFAULT false,
    source        text NOT NULL DEFAULT 'track' CHECK (source IN ('track', 'punch')),
    received_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (attendance_id, recorded_at)
);
CREATE INDEX IF NOT EXISTS geo_points_user_time ON public.geo_points (user_id, recorded_at);
ALTER TABLE public.geo_points ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read self or admin" ON public.geo_points;
CREATE POLICY "read self or admin" ON public.geo_points FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.geo_events (
    id            bigserial PRIMARY KEY,
    attendance_id uuid NOT NULL REFERENCES public.geo_attendance(id) ON DELETE CASCADE,
    user_id       uuid NOT NULL,
    happened_at   timestamptz NOT NULL,
    kind          text NOT NULL,   -- gps_off | gps_on | mock | permission_lost | reboot | service_start | service_stop | fix_failed | auto_punch_out
    detail        jsonb NOT NULL DEFAULT '{}',
    UNIQUE (attendance_id, happened_at, kind)
);
ALTER TABLE public.geo_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read self or admin" ON public.geo_events;
CREATE POLICY "read self or admin" ON public.geo_events FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_admin());

-- ---------- 5. Helpers ----------------------------------------------------------------
-- straight-line distance in metres (haversine)
CREATE OR REPLACE FUNCTION public.geo_dist_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8)
RETURNS float8 LANGUAGE sql IMMUTABLE AS $$
    SELECT 2 * 6371000 * asin(least(1, sqrt(
        power(sin(radians(lat2 - lat1) / 2), 2)
        + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))));
$$;

-- cleaned km for one duty session; stores km_total (x road_factor), km_raw, points_used
CREATE OR REPLACE FUNCTION public.geo_calc_km(p_attendance uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s geo_settings;
    p record;
    a_lat float8; a_lng float8; a_t timestamptz;   -- anchor = last accepted point
    r_lat float8; r_lng float8;                     -- previous raw point
    d float8; dt float8;
    total float8 := 0; raw float8 := 0; used int := 0;
BEGIN
    SELECT * INTO s FROM geo_settings WHERE id = 1;
    FOR p IN
        SELECT lat, lng, recorded_at FROM geo_points
         WHERE attendance_id = p_attendance AND NOT is_mocked
           AND (accuracy_m IS NULL OR accuracy_m <= s.max_accuracy_m)
         ORDER BY recorded_at
    LOOP
        IF r_lat IS NOT NULL THEN raw := raw + geo_dist_m(r_lat, r_lng, p.lat, p.lng); END IF;
        r_lat := p.lat; r_lng := p.lng;
        IF a_lat IS NULL THEN
            a_lat := p.lat; a_lng := p.lng; a_t := p.recorded_at; used := 1;
            CONTINUE;
        END IF;
        d  := geo_dist_m(a_lat, a_lng, p.lat, p.lng);
        dt := extract(epoch FROM p.recorded_at - a_t);
        CONTINUE WHEN d < least(s.track_min_move_m, 50) * 0.8;  -- standing still / GPS jitter
        CONTINUE WHEN dt > 0 AND d / dt > 41.7;          -- > 150 km/h = impossible jump
        total := total + d;
        a_lat := p.lat; a_lng := p.lng; a_t := p.recorded_at; used := used + 1;
    END LOOP;
    UPDATE geo_attendance
       SET km_total = round((total * s.road_factor / 1000)::numeric, 2),
           km_raw = round((raw / 1000)::numeric, 2),
           points_used = used
     WHERE id = p_attendance;
    RETURN round((total * s.road_factor / 1000)::numeric, 2);
END $$;

-- ---------- 6. Punch In / Punch Out (called by the app, logged-in user) ---------------
-- No geofence: works from anywhere, records time + location. Fake GPS is only flagged.
DROP FUNCTION IF EXISTS public.geo_punch_in(float8, float8, real, boolean, text, text, text);
CREATE OR REPLACE FUNCTION public.geo_punch_in(
    p_lat float8, p_lng float8, p_accuracy real, p_is_mocked boolean,
    p_vehicle text DEFAULT NULL, p_device text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid uuid := auth.uid();
    s geo_settings;
    v_att geo_attendance;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in.'; END IF;
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
        RAISE EXCEPTION 'Location is needed to punch in.';
    END IF;
    IF EXISTS (SELECT 1 FROM geo_attendance WHERE user_id = v_uid AND out_at IS NULL) THEN
        RAISE EXCEPTION 'You are already punched in.';
    END IF;
    SELECT * INTO s FROM geo_settings WHERE id = 1;

    INSERT INTO geo_attendance (user_id, work_date, in_lat, in_lng, in_accuracy_m, in_status, vehicle, device_info)
    VALUES (v_uid, (now() AT TIME ZONE s.timezone)::date, p_lat, p_lng, p_accuracy,
            CASE WHEN coalesce(p_is_mocked, false) THEN 'mock' ELSE 'ok' END,
            nullif(trim(p_vehicle), ''), p_device)
    RETURNING * INTO v_att;

    INSERT INTO geo_points (attendance_id, user_id, recorded_at, lat, lng, accuracy_m, is_mocked, source)
    VALUES (v_att.id, v_uid, v_att.in_at, p_lat, p_lng, p_accuracy, coalesce(p_is_mocked, false), 'punch');

    RETURN json_build_object('ok', true, 'attendance_id', v_att.id, 'upload_token', v_att.upload_token,
        'status', v_att.in_status, 'in_at', v_att.in_at,
        'interval_s', s.track_interval_s, 'min_move_m', s.track_min_move_m, 'max_accuracy_m', s.max_accuracy_m);
END $$;

CREATE OR REPLACE FUNCTION public.geo_punch_out(
    p_lat float8, p_lng float8, p_accuracy real, p_is_mocked boolean)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_att geo_attendance;
    v_km numeric;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in.'; END IF;
    UPDATE geo_attendance
       SET out_at = now(), out_lat = p_lat, out_lng = p_lng, out_accuracy_m = p_accuracy,
           out_mocked = coalesce(p_is_mocked, false)
     WHERE user_id = v_uid AND out_at IS NULL
    RETURNING * INTO v_att;
    IF NOT FOUND THEN RAISE EXCEPTION 'You are not punched in.'; END IF;
    IF p_lat IS NOT NULL THEN
        INSERT INTO geo_points (attendance_id, user_id, recorded_at, lat, lng, accuracy_m, is_mocked, source)
        VALUES (v_att.id, v_uid, v_att.out_at, p_lat, p_lng, p_accuracy, coalesce(p_is_mocked, false), 'punch')
        ON CONFLICT DO NOTHING;
    END IF;
    v_km := geo_calc_km(v_att.id);
    RETURN json_build_object('ok', true, 'attendance_id', v_att.id, 'out_at', v_att.out_at, 'km', v_km);
END $$;

-- ---------- 7. Upload from the tracking service (no login needed, token only) ---------
-- p_points: [{"t":"2026-12-08T10:00:00Z","lat":..,"lng":..,"acc":..,"spd":..,"bat":..,"mock":false}, ...]
-- p_events: [{"t":"...","kind":"gps_off","detail":{...}}, ...]
CREATE OR REPLACE FUNCTION public.geo_upload(p_token uuid, p_points jsonb DEFAULT '[]', p_events jsonb DEFAULT '[]')
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_att geo_attendance;
    n_points int := 0;
    n_events int := 0;
BEGIN
    SELECT * INTO v_att FROM geo_attendance WHERE upload_token = p_token;
    IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', 'unknown_token'); END IF;
    IF v_att.in_at < now() - interval '7 days' THEN
        RETURN json_build_object('ok', false, 'error', 'too_old');
    END IF;
    IF jsonb_array_length(coalesce(p_points, '[]')) > 1000 OR jsonb_array_length(coalesce(p_events, '[]')) > 200 THEN
        RETURN json_build_object('ok', false, 'error', 'batch_too_large');
    END IF;

    INSERT INTO geo_points (attendance_id, user_id, recorded_at, lat, lng, accuracy_m, speed_mps, battery_pct, is_mocked, source)
    SELECT v_att.id, v_att.user_id, x.t, x.lat, x.lng, x.acc, x.spd, x.bat, coalesce(x.mock, false), 'track'
      FROM jsonb_to_recordset(coalesce(p_points, '[]'))
           AS x(t timestamptz, lat float8, lng float8, acc real, spd real, bat smallint, mock boolean)
     WHERE x.t IS NOT NULL AND x.lat BETWEEN -90 AND 90 AND x.lng BETWEEN -180 AND 180
       AND x.t >= v_att.in_at - interval '2 minutes'
       AND x.t <= coalesce(v_att.out_at, now() + interval '5 minutes')
    ON CONFLICT (attendance_id, recorded_at) DO NOTHING;
    GET DIAGNOSTICS n_points = ROW_COUNT;

    INSERT INTO geo_events (attendance_id, user_id, happened_at, kind, detail)
    SELECT v_att.id, v_att.user_id, x.t, left(x.kind, 40), coalesce(x.detail, '{}')
      FROM jsonb_to_recordset(coalesce(p_events, '[]')) AS x(t timestamptz, kind text, detail jsonb)
     WHERE x.t IS NOT NULL AND x.kind IS NOT NULL
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n_events = ROW_COUNT;

    IF n_points > 0 THEN PERFORM geo_calc_km(v_att.id); END IF;

    RETURN json_build_object('ok', true, 'points', n_points, 'events', n_events,
                             'open', v_att.out_at IS NULL,
                             'km', (SELECT km_total FROM geo_attendance WHERE id = v_att.id));
END $$;

-- ---------- 8. Reading (app + web map) ------------------------------------------------
-- everyone on duty now, with their last point (admin: all; staff: self)
CREATE OR REPLACE FUNCTION public.geo_live_staff()
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.full_name), '[]') FROM (
        SELECT a.id AS attendance_id, a.user_id, pr.full_name, a.in_at, a.in_status,
               a.vehicle, a.km_total,
               lp.recorded_at AS last_at, lp.lat, lp.lng, lp.accuracy_m, lp.speed_mps, lp.battery_pct, lp.is_mocked,
               (SELECT count(*) FROM geo_events e WHERE e.attendance_id = a.id
                   AND e.kind IN ('gps_off', 'mock', 'permission_lost', 'fix_failed')) AS alert_count
          FROM geo_attendance a
          JOIN profiles pr ON pr.id = a.user_id
          LEFT JOIN LATERAL (SELECT * FROM geo_points p WHERE p.attendance_id = a.id
                              ORDER BY p.recorded_at DESC LIMIT 1) lp ON true
         WHERE a.out_at IS NULL AND (public.is_admin() OR a.user_id = auth.uid())
    ) x;
$$;

-- one person's day: every duty session with its points and events
CREATE OR REPLACE FUNCTION public.geo_day_route(p_user uuid, p_date date)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT (public.is_admin() OR p_user = auth.uid()) THEN RAISE EXCEPTION 'Not allowed.'; END IF;
    RETURN (SELECT coalesce(json_agg(json_build_object(
                'attendance', to_jsonb(a) - 'upload_token',
                'points', (SELECT coalesce(json_agg(json_build_object(
                                't', p.recorded_at, 'lat', p.lat, 'lng', p.lng, 'acc', p.accuracy_m,
                                'spd', p.speed_mps, 'bat', p.battery_pct, 'mock', p.is_mocked, 'src', p.source,
                                'late_s', round(extract(epoch FROM p.received_at - p.recorded_at)))
                            ORDER BY p.recorded_at), '[]')
                             FROM geo_points p WHERE p.attendance_id = a.id),
                'events', (SELECT coalesce(json_agg(json_build_object('t', e.happened_at, 'kind', e.kind, 'detail', e.detail)
                            ORDER BY e.happened_at), '[]')
                             FROM geo_events e WHERE e.attendance_id = a.id)
            ) ORDER BY a.in_at), '[]')
              FROM geo_attendance a WHERE a.user_id = p_user AND a.work_date = p_date);
END $$;

-- ---------- 9. Daily maintenance (auto punch-out + delete old points) ----------------
CREATE OR REPLACE FUNCTION public.geo_daily_maintenance()
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s geo_settings;
    a record;
    lp record;
    v_cut timestamptz;
    n_closed int := 0;
    n_deleted int := 0;
BEGIN
    SELECT * INTO s FROM geo_settings WHERE id = 1;
    FOR a IN SELECT * FROM geo_attendance WHERE out_at IS NULL LOOP
        v_cut := (a.work_date + s.auto_punch_out) AT TIME ZONE s.timezone;
        CONTINUE WHEN now() < v_cut;
        SELECT lat, lng, accuracy_m INTO lp FROM geo_points
         WHERE attendance_id = a.id AND recorded_at <= v_cut ORDER BY recorded_at DESC LIMIT 1;
        UPDATE geo_attendance SET out_at = v_cut, out_auto = true,
               out_lat = lp.lat, out_lng = lp.lng, out_accuracy_m = lp.accuracy_m
         WHERE id = a.id;
        INSERT INTO geo_events (attendance_id, user_id, happened_at, kind)
        VALUES (a.id, a.user_id, v_cut, 'auto_punch_out') ON CONFLICT DO NOTHING;
        PERFORM geo_calc_km(a.id);
        n_closed := n_closed + 1;
    END LOOP;
    DELETE FROM geo_points WHERE recorded_at < now() - make_interval(days => s.retention_days);
    GET DIAGNOSTICS n_deleted = ROW_COUNT;
    RETURN json_build_object('closed', n_closed, 'points_deleted', n_deleted);
END $$;

-- Optional: run it every 15 minutes with pg_cron (enable "pg_cron" under Database -> Extensions first):
--   SELECT cron.schedule('geo-maintenance', '*/15 * * * *', 'SELECT public.geo_daily_maintenance()');

-- ---------- 10. Who may call what -----------------------------------------------------
REVOKE ALL ON FUNCTION public.geo_calc_km(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_daily_maintenance() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geo_punch_in(float8, float8, real, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_punch_out(float8, float8, real, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_live_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.geo_day_route(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.geo_punch_in(float8, float8, real, boolean, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_punch_out(float8, float8, real, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_live_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_day_route(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.geo_upload(uuid, jsonb, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
