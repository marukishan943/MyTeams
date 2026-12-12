-- =====================================================================================
-- Geo tracking ACCURACY tests. Runs on a LOCAL Postgres only (see run_tests.sh), never on
-- Supabase. Each scenario simulates what a phone uploads and checks the km / points result.
-- A failing check stops the run with "FAIL: ...".
-- =====================================================================================
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

-- test users
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'admin@test'),
                                          ('00000000-0000-0000-0000-0000000000b1', 'staff@test')
ON CONFLICT DO NOTHING;
UPDATE public.geo_settings SET road_factor = 1.00 WHERE id = 1;   -- exact geometry in tests

-- helpers -------------------------------------------------------------------------------
-- metres -> degrees (north / east at this latitude)
CREATE OR REPLACE FUNCTION pg_temp.dlat(m float8) RETURNS float8 LANGUAGE sql AS $$ SELECT m / 111194.93 $$;
CREATE OR REPLACE FUNCTION pg_temp.dlng(m float8, lat float8) RETURNS float8 LANGUAGE sql AS $$ SELECT m / (111194.93 * cos(radians(lat))) $$;

-- open a duty session that started p_ago ago at (lat,lng); returns the upload token
CREATE OR REPLACE FUNCTION pg_temp.start_duty(p_ago interval, p_lat float8, p_lng float8, p_acc real DEFAULT 8)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_tok uuid;
BEGIN
    DELETE FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1';
    PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
    PERFORM public.geo_punch_in(p_lat, p_lng, p_acc, false);
    UPDATE public.geo_attendance SET in_at = now() - p_ago WHERE user_id = '00000000-0000-0000-0000-0000000000b1' RETURNING upload_token INTO v_tok;
    UPDATE public.geo_points SET recorded_at = now() - p_ago WHERE user_id = '00000000-0000-0000-0000-0000000000b1';
    RETURN v_tok;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.km() RETURNS numeric LANGUAGE sql AS $$
    SELECT km_total FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1' $$;

CREATE OR REPLACE FUNCTION pg_temp.check(p_name text, p_ok boolean, p_detail text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    IF NOT coalesce(p_ok, false) THEN RAISE EXCEPTION 'FAIL: % — %', p_name, p_detail; END IF;
    RETURN 'PASS  ' || rpad(p_name, 46) || p_detail;
END $$;

-- T1: straight 5 km ride, a point every 100 m every 12 s, accuracy 8 m ------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(1, 50) i)) \g /dev/null
SELECT pg_temp.check('T1 straight 5 km ride', abs(pg_temp.km() - 5.00) <= 0.02, 'km=' || pg_temp.km() || ' expected 5.00');

-- T2: square loop 4 x 1 km (turns), points every 100 m ----------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 12 * k),
    'lat', 22.3000 + pg_temp.dlat(CASE WHEN k <= 10 THEN 100 * k WHEN k <= 20 THEN 1000 WHEN k <= 30 THEN 1000 - 100 * (k - 20) ELSE 0 END),
    'lng', 70.8000 + pg_temp.dlng(CASE WHEN k <= 10 THEN 0 WHEN k <= 20 THEN 100 * (k - 10) WHEN k <= 30 THEN 1000 ELSE 1000 - 100 * (k - 30) END, 22.3),
    'acc', 10)) FROM generate_series(1, 40) k)) \g /dev/null
SELECT pg_temp.check('T2 square loop 4 km with turns', abs(pg_temp.km() - 4.00) <= 0.02, 'km=' || pg_temp.km() || ' expected 4.00');

-- T3: sitting 6 h at a customer, "still here" point every 10 min, indoor GPS wobble ------------
--     wobble up to 45 m around the same spot with accuracy 25-45 m  => should be ~0 km
SELECT pg_temp.start_duty('7 hours', 22.3000, 70.8000, 20) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '7 hours' + make_interval(mins => 10 * i),
    'lat', 22.3000 + pg_temp.dlat(45 * sin(i * 2.1)), 'lng', 70.8000 + pg_temp.dlng(45 * cos(i * 1.7), 22.3),
    'acc', 25 + (i % 5) * 5)) FROM generate_series(1, 36) i)) \g /dev/null
SELECT pg_temp.check('T3 sitting 6 h, indoor GPS wobble', pg_temp.km() <= 0.05, 'km=' || pg_temp.km() || ' expected ~0');

-- T3b: like the real phone: "still here" points (src=still), worse wobble up to 80 m, accuracy 40-50 m
SELECT pg_temp.start_duty('7 hours', 22.3000, 70.8000, 20) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '7 hours' + make_interval(mins => 10 * i),
    'lat', 22.3000 + pg_temp.dlat(80 * sin(i * 2.1)), 'lng', 70.8000 + pg_temp.dlng(80 * cos(i * 1.7), 22.3),
    'acc', 40 + (i % 3) * 5, 'src', 'still')) FROM generate_series(1, 36) i)) \g /dev/null
SELECT pg_temp.check('T3b sitting 6 h, wobble 80 m (still points)', pg_temp.km() <= 0.05, 'km=' || pg_temp.km() || ' expected ~0');

-- T4: sitting, one "still here" reading jumps 2 km away and back ------------------------------
SELECT pg_temp.start_duty('3 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '3 hours' + make_interval(mins => 10 * i),
    'lat', 22.3000 + CASE WHEN i = 6 THEN pg_temp.dlat(2000) ELSE pg_temp.dlat(5 * (i % 2)) END, 'lng', 70.8000,
    'acc', 15)) FROM generate_series(1, 12) i)) \g /dev/null
SELECT pg_temp.check('T4 sitting + one 2 km GPS spike', pg_temp.km() <= 0.05, 'km=' || pg_temp.km() || ' expected ~0');

-- T5: 3 km ride with a 1.5 km spike in the middle ---------------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000 + CASE WHEN i = 15 THEN pg_temp.dlng(1500, 22.3) ELSE 0 END,
    'acc', 10)) FROM generate_series(1, 30) i)) \g /dev/null
SELECT pg_temp.check('T5 3 km ride with 1.5 km spike', abs(pg_temp.km() - 3.00) <= 0.05, 'km=' || pg_temp.km() || ' expected 3.00');

-- T6: 2 km ride + weak readings (accuracy 120 m) far off the road --------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(j) FROM (
    SELECT jsonb_build_object('t', now() - interval '2 hours' + make_interval(secs => 12 * i),
           'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 10) j FROM generate_series(1, 20) i
    UNION ALL
    SELECT jsonb_build_object('t', now() - interval '2 hours' + make_interval(secs => 12 * i + 6),
           'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000 + pg_temp.dlng(400, 22.3), 'acc', 120) FROM generate_series(1, 20, 3) i) x)) \g /dev/null
SELECT pg_temp.check('T6 weak readings ignored', abs(pg_temp.km() - 2.00) <= 0.02, 'km=' || pg_temp.km() || ' expected 2.00');

-- T7: fake GPS points ignored for km -----------------------------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i) + CASE WHEN i % 4 = 0 THEN 0.05 ELSE 0 END, 'lng', 70.8000,
    'acc', 5, 'mock', i % 4 = 0)) FROM generate_series(1, 20) i)) \g /dev/null
SELECT pg_temp.check('T7 fake GPS ignored', abs(pg_temp.km() - 1.90) <= 0.02, 'km=' || pg_temp.km() || ' expected 1.90 (real points end at 1.9 km)');

-- T8: phone clock 15 minutes FAST: points must still be accepted at the right time ------------
SELECT pg_temp.start_duty('1 hour', 22.3000, 70.8000) AS tok \gset
SELECT (public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '1 hour' + interval '15 minutes' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(1, 20) i),
    '[]', now() + interval '15 minutes')->>'points')::int AS n \gset
SELECT pg_temp.check('T8 phone clock 15 min fast', :n = 20 AND abs(pg_temp.km() - 2.00) <= 0.02
       AND (SELECT max(recorded_at) FROM public.geo_points WHERE user_id = '00000000-0000-0000-0000-0000000000b1') < now(),
       'points accepted=' || :n || ' km=' || pg_temp.km());

-- T9: offline, batches arrive out of order and twice -------------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT in_at AS base FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1' \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object('t', (:'base'::timestamptz) + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(11, 20) i)) \g /dev/null
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object('t', (:'base'::timestamptz) + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(1, 10) i)) \g /dev/null
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object('t', (:'base'::timestamptz) + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(1, 20) i)) \g /dev/null
SELECT pg_temp.check('T9 out of order + duplicate upload', abs(pg_temp.km() - 2.00) <= 0.02
       AND (SELECT count(*) FROM public.geo_points WHERE user_id = '00000000-0000-0000-0000-0000000000b1') = 21,
       'km=' || pg_temp.km() || ' points=' || (SELECT count(*) FROM public.geo_points WHERE user_id = '00000000-0000-0000-0000-0000000000b1'));

-- T10: 3 km walk at 1.4 m/s, accuracy 12-20 m -------------------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 72 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 12 + (i % 3) * 4)) FROM generate_series(1, 30) i)) \g /dev/null
SELECT pg_temp.check('T10 3 km walk', abs(pg_temp.km() - 3.00) <= 0.02, 'km=' || pg_temp.km() || ' expected 3.00');

-- T11: highway 120 km/h, a point every 100 m (3 s) – must not be treated as jumps -------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 3 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 6)) FROM generate_series(1, 100) i)) \g /dev/null
SELECT pg_temp.check('T11 highway 120 km/h', abs(pg_temp.km() - 10.00) <= 0.02, 'km=' || pg_temp.km() || ' expected 10.00');

-- T12: ride 2 km, sit 40 min (wobble 20 m), ride 2 km more ------------------------------------
SELECT pg_temp.start_duty('3 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(j) FROM (
    SELECT jsonb_build_object('t', now() - interval '3 hours' + make_interval(secs => 12 * i),
           'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8) j FROM generate_series(1, 20) i
    UNION ALL
    SELECT jsonb_build_object('t', now() - interval '3 hours' + interval '4 minutes' + make_interval(mins => 10 * i),
           'lat', 22.3000 + pg_temp.dlat(2000 + 20 * sin(i)), 'lng', 70.8000 + pg_temp.dlng(20 * cos(i), 22.3), 'acc', 18) FROM generate_series(1, 4) i
    UNION ALL
    SELECT jsonb_build_object('t', now() - interval '3 hours' + interval '50 minutes' + make_interval(secs => 12 * i),
           'lat', 22.3000 + pg_temp.dlat(2000), 'lng', 70.8000 + pg_temp.dlng(100 * i, 22.3), 'acc', 8) FROM generate_series(1, 20) i) x)) \g /dev/null
SELECT pg_temp.check('T12 ride / sit 40 min / ride', abs(pg_temp.km() - 4.00) <= 0.05, 'km=' || pg_temp.km() || ' expected 4.00');

-- T13: punch out, then a late upload: points before punch-out added, after punch-out refused ---
SELECT pg_temp.start_duty('1 hour', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object('t', now() - interval '1 hour' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(1, 10) i)) \g /dev/null
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false) \g /dev/null
SELECT public.geo_punch_out(22.3000 + pg_temp.dlat(2000), 70.8000, 8, false) \g /dev/null
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object('t', now() - interval '1 hour' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000, 'acc', 8)) FROM generate_series(11, 20) i)
    || jsonb_build_array(jsonb_build_object('t', now() + interval '1 minute', 'lat', 23.0, 'lng', 71.0, 'acc', 8))) \g /dev/null
SELECT pg_temp.check('T13 late upload after punch out', abs(pg_temp.km() - 2.00) <= 0.02
       AND NOT EXISTS (SELECT 1 FROM public.geo_points WHERE user_id = '00000000-0000-0000-0000-0000000000b1' AND lat = 23.0),
       'km=' || pg_temp.km() || ' expected 2.00, point after punch-out refused');

-- T14: the map route uses exactly the points the km uses ---------------------------------------
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => 12 * i),
    'lat', 22.3000 + pg_temp.dlat(100 * i), 'lng', 70.8000 + CASE WHEN i = 8 THEN pg_temp.dlng(1500, 22.3) ELSE 0 END,
    'acc', CASE WHEN i = 4 THEN 150 ELSE 10 END)) FROM generate_series(1, 15) i)) \g /dev/null
SELECT pg_temp.check('T14 map route = km route',
    (SELECT round(sum(public.geo_dist_m(lat0, lng0, lat1, lng1))::numeric / 1000, 2) FROM (
        SELECT (p->>'lat')::float8 lat1, (p->>'lng')::float8 lng1,
               lag((p->>'lat')::float8) OVER (ORDER BY (p->>'t')::timestamptz) lat0,
               lag((p->>'lng')::float8) OVER (ORDER BY (p->>'t')::timestamptz) lng0
          FROM json_array_elements(public.geo_day_route('00000000-0000-0000-0000-0000000000b1',
                   (SELECT work_date FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1'))->0->'points') p
         WHERE (p->>'used')::boolean) x) = pg_temp.km(),
    'km=' || pg_temp.km() || ', line drawn only through counted points');

-- T15: raw km must be a real number (regression: distance with a missing point gave 20,015 km)
SELECT pg_temp.check('T15 raw km sane', (SELECT km_raw < 10 FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1'),
       'km_raw=' || (SELECT km_raw FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1'));

-- T16: city ride, zig-zag streets (150 m blocks, 1.2 km). The phone saves a point each 100 m AND a
--      "turn" point at each corner => the server must keep the corners and give the true length.
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(secs => x / 8.0),
    'lat', 22.3000 + pg_temp.dlat(150 * ((floor(x / 150)::int + 1) / 2) + CASE WHEN floor(x / 150)::int % 2 = 0 THEN x - 150 * floor(x / 150) ELSE 0 END),
    'lng', 70.8000 + pg_temp.dlng(150 * (floor(x / 150)::int / 2) + CASE WHEN floor(x / 150)::int % 2 = 1 THEN x - 150 * floor(x / 150) ELSE 0 END, 22.3),
    'acc', 6, 'spd', 8, 'src', CASE WHEN x % 150 = 0 AND x % 100 <> 0 THEN 'turn' ELSE 'move' END) ORDER BY x)
  FROM (SELECT 100 * i AS x FROM generate_series(1, 12) i UNION SELECT 150 * k FROM generate_series(1, 8) k) u)) \g /dev/null
SELECT pg_temp.check('T16 city zig-zag with turn points', abs(pg_temp.km() - 1.20) <= 0.02, 'km=' || pg_temp.km() || ' expected 1.20 (corners kept)');

-- T17: a "turn" reading while SITTING (no speed, wobble 18 m) must not add km
SELECT pg_temp.start_duty('2 hours', 22.3000, 70.8000) AS tok \gset
SELECT public.geo_upload(:'tok', (SELECT jsonb_agg(jsonb_build_object(
    't', now() - interval '2 hours' + make_interval(mins => 10 * i),
    'lat', 22.3000 + pg_temp.dlat(18 * (i % 2)), 'lng', 70.8000, 'acc', 10, 'spd', 0, 'src', 'turn')) FROM generate_series(1, 6) i)) \g /dev/null
SELECT pg_temp.check('T17 turn points while sitting', pg_temp.km() <= 0.01, 'km=' || pg_temp.km() || ' expected 0');

-- T18: punch in with a fake (mock) location is refused
DELETE FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1';
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false) \g /dev/null
DO $$ BEGIN
    PERFORM public.geo_punch_in(22.3, 70.8, 5, true);
    RAISE EXCEPTION 'FAIL: T18 punch in with fake GPS was accepted';
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
END $$;
SELECT pg_temp.check('T18 punch in with fake GPS refused',
    NOT EXISTS (SELECT 1 FROM public.geo_attendance WHERE user_id = '00000000-0000-0000-0000-0000000000b1'), 'no duty opened');

SELECT 'ALL ACCURACY TESTS PASSED';
