// Tests supabase_schema_geo_tracking.sql on a throwaway Postgres (PGlite) with MyTeams' own
// company / user / role functions copied from the repo. Never touches Supabase.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const REPO = process.argv[2];
const read = (f) => fs.readFileSync(`${REPO}/${f}`, 'utf8');
const fn = (src, name) => {
  const m = src.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`, 'm'));
  if (!m) throw new Error('not found ' + name);
  return m[0];
};
const mc = read('supabase_schema_multi_company.sql');
const pf = read('supabase_schema_platform_features.sql');
const geo = read('supabase_schema_geo_tracking.sql');

process.on('unhandledRejection',(e)=>{console.log('ERROR:',e.message,e.where||'',e.internalQuery||'');process.exit(2)});
const db = new PGlite();
let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) { passes++; console.log('  ✓', msg); } else { fails++; console.log('  ✗ FAIL:', msg); } };
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
async function as(email, fnc) {
  // act like a signed-in user (authenticated role + JWT email), or anon when email is null
  if (email) {
    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claims', '${JSON.stringify({ email })}', false);`);
  } else {
    await db.exec(`SET ROLE anon; SELECT set_config('request.jwt.claims', '{}', false);`);
  }
  try { return await fnc(); } finally { await db.exec('RESET ROLE;'); }
}
async function err(p) { try { await p; return null; } catch (e) { return e.message; } }

// ---------- mini MyTeams ----------
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM auth.users WHERE email = auth.jwt() ->> 'email' $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated;
GRANT SELECT ON auth.users TO anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
CREATE TABLE public.companies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, status text NOT NULL DEFAULT 'active', valid_until date, created_at timestamptz DEFAULT now());
CREATE TABLE public.platform_admins (email text PRIMARY KEY);
CREATE TABLE public.team_users (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, company_id uuid REFERENCES public.companies(id),
  first_name text NOT NULL, last_name text NOT NULL DEFAULT '', email text NOT NULL, role text NOT NULL DEFAULT 'Staff',
  reporting_head text DEFAULT 'Admin', location_tracking boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true, permissions jsonb DEFAULT '{}',
  mobile text, designation text);
CREATE TABLE public.leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, name text NOT NULL, company text DEFAULT '', lat_long text DEFAULT '');
CREATE TABLE public.lead_visits (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, lead_id uuid, user_id uuid, staff_name text,
  purpose text, date timestamptz, start_time timestamptz, end_time timestamptz, subject text);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, name text, access text, permissions jsonb);
CREATE TABLE public.company_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, company_name text, brand_name text, created_at timestamptz DEFAULT now());
`);
await db.exec(fn(mc, 'is_platform_admin') + fn(mc, 'current_company_id') + fn(mc, 'is_team_admin') + fn(mc, 'visible_staff_names'));
await db.exec(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;`);
await db.exec(`ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS feature_flags jsonb;`);
await db.exec(fn(pf, '_platform_known_flags'));
const before = (await one(`SELECT public._platform_known_flags() AS f`)).f;

const A = (await one(`INSERT INTO companies (name) VALUES ('isunsoil') RETURNING id`)).id;
const B = (await one(`INSERT INTO companies (name) VALUES ('IV SQUARE') RETURNING id`)).id;
await q(`INSERT INTO company_settings (company_id, company_name, feature_flags) VALUES ($1, 'isunsoil', '{"geo_tracking": true}'), ($2, 'IV SQUARE', '{"multi_warehouse": true}')`, [A, B]);
await q(`INSERT INTO roles (company_id, name, access, permissions) VALUES
  ($1, 'Admin', 'Admin', '{"location_tracking": true}'), ($1, 'Manager', 'Manager', '{"location_tracking": true}'), ($1, 'Staff', 'Staff', '{"location_tracking": false}'),
  ($2, 'Admin', 'Admin', '{"location_tracking": true}'), ($2, 'Staff', 'Staff', '{"location_tracking": false}')`, [A, B]);
const users = [
  [A, 'Anil', 'Admin', 'admin@a', 'Admin', 'Admin', true],
  [A, 'Meena', 'Manager', 'mgr@a', 'Manager', 'Anil Admin', true],
  [A, 'Sonu', 'Staff', 's1@a', 'Staff', 'Meena Manager', true],     // reports to the manager
  [A, 'Ravi', 'Staff', 's2@a', 'Staff', 'Anil Admin', true],        // NOT in the manager's team
  [A, 'Notrack', 'Staff', 's3@a', 'Staff', 'Meena Manager', false], // GPS Tracking switched off for this user
  [B, 'Bina', 'Staff', 'b1@b', 'Staff', 'Admin', true],
  [B, 'Bob', 'Admin', 'admin@b', 'Admin', 'Admin', true],
];
const id = {};
for (const [c, f, l, e, r, h, t] of users) {
  id[e] = (await one(`INSERT INTO team_users (company_id, first_name, last_name, email, role, reporting_head, location_tracking) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [c, f, l, e, r, h, t])).id;
  await q(`INSERT INTO auth.users (email) VALUES ($1)`, [e]);
}

// ---------- run the script twice ----------
console.log('\n1. Script runs, twice (safe to re-run)');
await db.exec(geo);
await db.exec(geo);
ok(true, 'ran twice without error');
const after = (await one(`SELECT public._platform_known_flags() AS f`)).f;
ok(before.every((x) => after.includes(x)), 'every existing switch is still in the list');
ok(after.filter((x) => x === 'geo_tracking').length === 1 && after.length === before.length + 1, 'geo_tracking added exactly once');
ok((await one(`SELECT feature_flags FROM company_settings WHERE company_id = $1`, [B])).feature_flags.multi_warehouse === true, 'other company switches untouched');

console.log('\n2. Switch OFF (IV SQUARE): nothing works, nothing visible');
ok((await as('b1@b', () => one(`SELECT geo_my_status() AS s`))).s.enabled === false, 'IV SQUARE user: tracking not enabled');
ok(/not switched on/.test(await err(as('b1@b', () => q(`SELECT geo_punch_in(22.3, 70.8, 8, false, 'Bike', 'test')`)))), 'IV SQUARE user cannot punch in');
ok((await as('admin@b', () => one(`SELECT geo_staff_list() AS s`))).s.length === 0, 'IV SQUARE admin sees no tracking staff');

console.log('\n3. Switch ON (isunsoil): punch in, per-user switch');
const st = (await as('s1@a', () => one(`SELECT geo_my_status() AS s`))).s;
ok(st.enabled && st.can_track && !st.can_view_team && st.settings.retention_days === 60 && st.settings.road_factor === 1.02, 'status: enabled, can track, 60 days, road factor 1.02');
ok(/turned off for your account/.test(await err(as('s3@a', () => q(`SELECT geo_punch_in(22.3, 70.8, 8, false, NULL, NULL)`)))), 'user with GPS Tracking off cannot punch in');
const pin = (await as('s1@a', () => one(`SELECT geo_punch_in(22.3000, 70.8000, 8, false, 'Bike', 'Test phone') AS r`))).r;
ok(pin.ok && pin.upload_token && pin.min_move_m === 100, 'Sonu punched in, got upload token');
ok(/already punched in/.test(await err(as('s1@a', () => q(`SELECT geo_punch_in(22.3, 70.8, 8, false, NULL, NULL)`)))), 'cannot punch in twice');
await as('s2@a', () => q(`SELECT geo_punch_in(22.31, 70.81, 8, false, 'Car', NULL)`));
ok((await one(`SELECT company_id FROM geo_attendance WHERE staff_id = $1`, [id['s1@a']])).company_id === A, 'row stored under isunsoil');

console.log('\n4. Upload from the phone (no login, token only) + km');
// 1 km due north in 10 steps of 100 m, 30 s apart, from 2 min after punch in
const t0 = Date.now() - 20 * 60 * 1000;
await db.exec(`UPDATE geo_attendance SET in_at = to_timestamp(${(t0 - 120000) / 1000}) WHERE staff_id = '${id['s1@a']}'`);
await db.exec(`UPDATE geo_points SET recorded_at = to_timestamp(${(t0 - 120000) / 1000}) WHERE staff_id = '${id['s1@a']}'`);
const pts = [...Array(10)].map((_, i) => ({ t: new Date(t0 + (i + 1) * 30000).toISOString(), lat: 22.3 + ((i + 1) * 100) / 111195, lng: 70.8, acc: 6, spd: 3.3, bat: 90, mock: false, src: 'move' }));
const up = (await as(null, () => one(`SELECT geo_upload($1, $2::jsonb, '[{"t":"${new Date(t0).toISOString()}","kind":"gps_off"}]'::jsonb, now()) AS r`, [pin.upload_token, JSON.stringify(pts)]))).r;
ok(up.ok && up.points === 10 && up.events === 1, 'anon upload with token: 10 points + 1 event stored');
ok(Math.abs(Number(up.km) - 1.02) < 0.02, `km = ${up.km} (1 km x road factor 1.02)`);
const up2 = (await as(null, () => one(`SELECT geo_upload($1, $2::jsonb, '[]', now()) AS r`, [pin.upload_token, JSON.stringify(pts)]))).r;
ok(up2.ok && up2.points === 0, 'same points sent again are stored once');
ok((await as(null, () => one(`SELECT geo_upload(gen_random_uuid(), '[]', '[]', now()) AS r`))).r.error === 'unknown_token', 'unknown token refused');
const sitting = [...Array(18)].map((_, i) => ({ t: new Date(t0 + 330000 + i * 20000).toISOString(), lat: 22.3 + 1000 / 111195 + (i % 2 ? 0.00008 : -0.00008), lng: 70.8 + (i % 3 ? 0.00006 : 0), acc: 25, spd: 0, mock: false, src: 'still' }));
const up3 = (await as(null, () => one(`SELECT geo_upload($1, $2::jsonb, '[]', now()) AS r`, [pin.upload_token, JSON.stringify(sitting)]))).r;
ok(Math.abs(Number(up3.km) - Number(up.km)) < 0.01, `sitting with GPS wobble adds no km (still ${up3.km})`);

console.log('\n4b. Fake GPS (design rules)');
ok(/fake GPS/.test(await err(as('mgr@a', () => q(`SELECT geo_punch_in(22.3, 70.8, 8, true, NULL, NULL)`)))), 'punch in refused while a fake GPS app is on');
ok((await one(`SELECT count(*)::int AS n FROM geo_attendance WHERE staff_id = $1`, [id['mgr@a']])).n === 0, 'no attendance row created for the refused punch in');
const fake = [1, 2].map((i) => ({ t: new Date(t0 + 300000 + i * 1000).toISOString(), lat: 22.5, lng: 70.5, acc: 3, mock: true, src: 'move' }));
const up4 = (await as(null, () => one(`SELECT geo_upload($1, $2::jsonb, '[]', now()) AS r`, [pin.upload_token, JSON.stringify(fake)]))).r;
ok(up4.ok && up4.points === 0, 'fake GPS points are not recorded');
ok((await one(`SELECT count(*)::int AS n FROM geo_events WHERE kind = 'mock'`)).n === 1, 'one fake GPS alert recorded instead');
ok((await one(`SELECT count(*)::int AS n FROM geo_points WHERE lat = 22.5`)).n === 0, 'no fake location in the database');
ok(!('ta_rates' in st.settings) && st.settings.late_after === '09:30', 'no allowance setting; late after 09:30');
await q(`INSERT INTO leads (company_id, name, company, lat_long) VALUES ($1, 'Lead One', 'Shree Ganesh Traders', '22.3090, 70.8001')`, [A]);
await q(`INSERT INTO lead_visits (company_id, lead_id, staff_name, purpose, date, start_time) SELECT $1, id, 'Sonu Staff', 'Visit', now(), now() - interval '20 minutes' FROM leads`, [A]);

console.log('\n5. Who sees what');
const ids = (rows) => rows.map((r) => r.staff_id).sort();
ok((await as('s1@a', () => q(`SELECT staff_id FROM geo_attendance`))).every((r) => r.staff_id === id['s1@a']), 'staff sees only own attendance');
const mgr = await as('mgr@a', () => q(`SELECT staff_id FROM geo_attendance`));
ok(mgr.some((r) => r.staff_id === id['s1@a']) && !mgr.some((r) => r.staff_id === id['s2@a']), 'manager (right ticked) sees own team, not others');
const adm = ids(await as('admin@a', () => q(`SELECT staff_id FROM geo_attendance`)));
ok(adm.includes(id['s1@a']) && adm.includes(id['s2@a']), 'admin sees the whole company');
ok((await as('admin@b', () => q(`SELECT * FROM geo_attendance`))).length === 0, 'IV SQUARE admin sees no isunsoil rows');
ok((await as('admin@b', () => q(`SELECT * FROM geo_points`))).length === 0, 'IV SQUARE admin sees no isunsoil points');
ok(/Not allowed/.test(await err(as('s1@a', () => q(`SELECT geo_day_route($1, current_date)`, [id['s2@a']])))), 'staff cannot open another person route');
const route = (await as('mgr@a', () => one(`SELECT geo_day_route($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) AS r`, [id['s1@a']]))).r;
ok(route.length === 1 && route[0].points.length >= 11 && !('upload_token' in route[0].attendance), 'manager opens team route (no upload token in it)');
const live = (await as('admin@a', () => one(`SELECT geo_live_staff() AS r`))).r;
ok(live.length === 2 && live.every((x) => x.lat), 'admin live map: 2 on duty with last position');
const sonuLive = live.find((x) => x.staff_id === id['s1@a']);
ok(sonuLive.visit && sonuLive.visit.name === 'Shree Ganesh Traders' && sonuLive.mock_count === 1 && sonuLive.last_move_at, 'live map: open visit, fake GPS count, last move time');
const visits = (await as('admin@a', () => one(`SELECT geo_day_visits($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) AS r`, [id['s1@a']]))).r;
ok(visits.length === 1 && visits[0].lead_latlng === '22.3090, 70.8001', 'day visits with the lead location');
ok(/Not allowed/.test(await err(as('s2@a', () => q(`SELECT geo_day_visits($1, current_date)`, [id['s1@a']])))), 'staff cannot see another person visits');
ok((await as('s1@a', () => one(`SELECT geo_live_staff() AS r`))).r.length === 1, 'staff live map: only self');
const list = (await as('mgr@a', () => one(`SELECT geo_staff_list() AS r`))).r.map((x) => x.full_name).sort();
ok(JSON.stringify(list) === JSON.stringify(['Meena Manager', 'Notrack Staff', 'Sonu Staff']), `manager staff list = own team (${list.join(', ')})`);

console.log('\n6. Writes only through the functions');
ok(/permission denied/.test(await err(as('s1@a', () => q(`INSERT INTO geo_points (company_id, attendance_id, staff_id, recorded_at, lat, lng) SELECT company_id, id, staff_id, now(), 1, 1 FROM geo_attendance LIMIT 1`)))), 'direct insert refused');
ok(/permission denied/.test(await err(as('s1@a', () => q(`UPDATE geo_attendance SET km_total = 999`)))), 'direct update refused');
ok(/permission denied/.test(await err(as('s1@a', () => q(`DELETE FROM geo_points`)))), 'direct delete refused');
ok(/permission denied/.test(await err(as('s1@a', () => q(`SELECT geo_calc_km(id) FROM geo_attendance`)))), 'internal km function not callable');

console.log('\n7. Settings');
ok(/Only an Admin/.test(await err(as('s1@a', () => q(`SELECT geo_save_settings('{"retention_days": 90}')`)))), 'staff cannot change settings');
ok((await as('admin@a', () => one(`SELECT geo_save_settings('{"retention_days": 90}') AS r`))).r.retention_days === 90, 'admin sets 90 days');
ok(/Unknown setting/.test(await err(as('admin@a', () => q(`SELECT geo_save_settings('{"hack": 1}')`)))), 'unknown setting refused');
ok(/Only an Admin|not switched on/.test(await err(as('admin@b', () => q(`SELECT geo_save_settings('{"retention_days": 90}')`)))), 'IV SQUARE (switch off) cannot change settings');
await as('admin@a', () => q(`SELECT geo_save_settings('{"retention_days": 60}')`));

console.log('\n8. Punch out, auto punch-out, clean-up');
const pout = (await as('s1@a', () => one(`SELECT geo_punch_out(22.3092, 70.8, 6, false) AS r`))).r;
ok(pout.ok && Number(pout.km) > 1, `Sonu punched out, km ${pout.km}`);
ok((await as(null, () => one(`SELECT geo_upload($1, $2::jsonb, '[]', now()) AS r`, [pin.upload_token, JSON.stringify([{ t: new Date(t0 + 900000).toISOString(), lat: 22.31, lng: 70.8, acc: 5, src: 'move' }])]))).r.ok, 'late points after punch out still accepted (no internet earlier)');
await db.exec(`UPDATE geo_attendance SET work_date = work_date - 1, in_at = in_at - interval '1 day' WHERE staff_id = '${id['s2@a']}' AND out_at IS NULL`);
await db.exec(`INSERT INTO geo_points (company_id, attendance_id, staff_id, recorded_at, lat, lng) SELECT company_id, id, staff_id, now() - interval '61 days', 22.4, 70.9 FROM geo_attendance WHERE staff_id = '${id['s1@a']}'`);
const m = (await one(`SELECT geo_daily_maintenance() AS r`)).r;
ok(m.closed === 1, 'yesterday open day auto punched out');
ok(m.points_deleted === 1, 'point older than 60 days deleted, recent kept');
const auto = await one(`SELECT out_auto, out_at IS NOT NULL AS closed FROM geo_attendance WHERE staff_id = $1`, [id['s2@a']]);
ok(auto.out_auto && auto.closed, 'marked as automatic punch out');
// a duty started after 21:00 (late duty) is not closed before its own punch in
await as('admin@a', () => q(`SELECT geo_punch_in(22.3, 70.8, 8, false, NULL, NULL)`));
await db.exec(`UPDATE geo_attendance SET in_at = ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1 + time '21:30') AT TIME ZONE 'Asia/Kolkata',
  work_date = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE staff_id = '${id['admin@a']}' AND out_at IS NULL`);
await one(`SELECT geo_daily_maintenance() AS r`);
const late = await one(`SELECT out_at, in_at, (now() AT TIME ZONE 'Asia/Kolkata')::time >= time '21:00' AS after9 FROM geo_attendance WHERE staff_id = $1`, [id['admin@a']]);
ok(late.out_at === null ? !late.after9 : new Date(late.out_at) > new Date(late.in_at), 'late duty (punch in 21:30) is never closed before its punch in');
await db.exec(`DELETE FROM geo_attendance WHERE staff_id = '${id['admin@a']}'`);

console.log('\n8b. Attendance register, day decision, alerts, report');
const today = (await one(`SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
const reg = (await as('admin@a', () => one(`SELECT geo_register($1::date) AS r`, [today]))).r;
const sonuReg = reg.find((x) => x.staff_id === id['s1@a']);
ok(sonuReg && sonuReg.sessions.length === 1 && sonuReg.sessions[0].mocks === 1 && sonuReg.sessions[0].gps_off_min > 0, 'register: Sonu with 1 fake GPS alert and GPS-off minutes');
ok(!reg.some((x) => x.staff_id === id['s3@a']), 'register: person with tracking off and no punch is not listed');
ok(reg.some((x) => x.staff_id === id['s2@a'] && x.sessions.length === 0), 'register: tracked person without punch today is listed (absent)');
ok((await as('mgr@a', () => one(`SELECT geo_register($1::date) AS r`, [today]))).r.every((x) => x.staff_id !== id['s2@a']), 'register: manager sees only own team');
ok(/Only an Admin or Manager/.test(await err(as('s2@a', () => q(`SELECT geo_review_day($1, $2::date, true)`, [id['s1@a'], today])))), 'staff cannot decide a day');
ok(/write a note/.test(await err(as('mgr@a', () => q(`SELECT geo_review_day($1, $2::date, false, '')`, [id['s1@a'], today])))), 'not valid needs a note');
ok((await as('mgr@a', () => one(`SELECT geo_review_day($1, $2::date, false, 'used fake GPS') AS r`, [id['s1@a'], today]))).r.ok, 'manager marks the fake-GPS day not valid');
ok((await one(`SELECT review_status, review_note, reviewed_by FROM geo_attendance WHERE staff_id = $1`, [id['s1@a']])).reviewed_by === 'Meena Manager', 'decision stored with who decided');
await db.exec(`UPDATE geo_attendance SET work_date = (now() AT TIME ZONE 'Asia/Kolkata')::date WHERE staff_id = '${id['s2@a']}'`);
ok(/needs no decision/.test(await err(as('admin@a', () => q(`SELECT geo_review_day($1, $2::date, true)`, [id['s2@a'], today])))), 'a day without fake GPS needs no decision');
const al = (await as('mgr@a', () => one(`SELECT geo_alerts($1::date, $1::date) AS r`, [today]))).r;
ok(al.some((x) => x.kind === 'mock') && al.some((x) => x.kind === 'gps_off') && al.every((x) => x.staff_id === id['s1@a']), 'alerts: manager sees own team fake GPS + GPS off');
const rep = (await as('admin@a', () => one(`SELECT geo_report($1::date, $1::date) AS r`, [today]))).r;
const sonuRep = rep.find((x) => x.staff_id === id['s1@a']);
ok(sonuRep && sonuRep.days === 1 && Number(sonuRep.km) > 1 && sonuRep.fake_days === 1 && sonuRep.not_valid_days === 1, 'report: days, km, fake GPS day, not valid day');
const pmock = (await as('s2@a', () => one(`SELECT geo_punch_in(22.3, 70.8, 8, false, NULL, NULL) AS r`))).r;
ok(pmock.ok, 'Ravi punches in again');
const pout2 = (await as('s2@a', () => one(`SELECT geo_punch_out(22.9, 70.9, 5, true) AS r`))).r;
const r2 = await one(`SELECT out_lat, out_mocked FROM geo_attendance WHERE id = $1`, [pout2.attendance_id]);
ok(pout2.ok && r2.out_lat === null && r2.out_mocked, 'punch out with fake GPS works, the fake place is not recorded');

console.log('\n9. Switch turned OFF later');
await db.exec(`UPDATE company_settings SET feature_flags = '{"geo_tracking": false}' WHERE company_id = '${A}'`);
ok((await as('admin@a', () => q(`SELECT * FROM geo_attendance`))).length === 0, 'data hidden while the switch is off (kept, not deleted)');
ok((await as(null, () => one(`SELECT geo_upload($1, '[]', '[]', now()) AS r`, [pin.upload_token]))).r.error === 'disabled', 'phone uploads refused while off');
ok((await one(`SELECT count(*)::int AS n FROM geo_attendance`)).n === 3, 'rows still in the database');

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
