# Geo Tracking R&D (test only)

A small, separate test setup to prove geo tracking works on real phones **before** it goes into MyTeams.
It uses its **own fresh Supabase project** – nothing here touches the MyTeams database or the live site.

| Part | Where | What it does |
|------|-------|--------------|
| Database | `supabase/geo_rnd_schema.sql` | users, attendance, route points, events, km calculation, security |
| Test app | `app/` (Flutter, Android) | Punch In/Out with GPS (works anywhere, no geofence), background tracking, offline queue, tracking history (map, timeline, every coordinate with address), tracking health check |
| Admin web map | `web/index.html` (one file) | Live map, day route with stops/gaps, attendance, settings |

The test app is called **"MyTeams Geo Test"** (`com.myteams.geo_rnd`), so it installs **next to** the real MyTeams app.

---

## 0. Setup with Claude Code on the laptop (Supabase CLI) – step list for Claude
Do these in order, on the laptop, in this repo on branch `geo-tracking-rnd`. Sections 1–3 below are the same steps done by hand.

**Rules (must follow):**
- Create a **new, separate** project `myteams-geo-test`. **Never** run anything from `geo_rnd/` in the MyTeams project, and never pause, change or delete any existing project.
- Use only the **anon / publishable** key. Never use, print or save the **service_role / secret** key.
- `geo_rnd/app/geo_rnd.env.json` and the database password must **never** be committed or pasted in chat.
- Ask the user before upgrading Flutter, and before anything that would cost money.

**Steps:**
1. `git fetch origin && git checkout geo-tracking-rnd && git pull`
2. `npx supabase login` → the browser opens → the user logs in with their Supabase account.
3. `npx supabase orgs list` → pick the user's organization id (ask if there is more than one).
4. Make a strong database password and give it to the user to keep (password manager), then:
   `npx supabase projects create myteams-geo-test --org-id <ORG_ID> --region ap-south-1 --db-password <PASSWORD>`
   (ap-south-1 = Mumbai). If it fails because the free plan allows only 2 active projects: **stop and ask the user**.
5. `npx supabase projects list` → note the project **ref**; wait until the project is healthy (a few minutes).
6. **Run the schema** `geo_rnd/supabase/geo_rnd_schema.sql` on the NEW project:
   - with the CLI if it can run a file on the remote database (check `npx supabase --help`; e.g. `init` + `link --project-ref <ref>`
     + `db push` from a temporary folder **outside this repo** with the file as a migration), **or**
   - open `https://supabase.com/dashboard/project/<ref>/sql/new` and ask the user to paste the whole file and press **Run**.
   It is safe to run twice. Check: the tables `profiles, geo_settings, geo_attendance, geo_points, geo_events` exist.
7. Ask the user to open `https://supabase.com/dashboard/project/<ref>/auth/providers` → **Email** → turn **off** "Confirm email" → Save.
8. Auto punch-out at 9 pm: ask the user to turn on **pg_cron** at `https://supabase.com/dashboard/project/<ref>/database/extensions`,
   then run in the SQL editor:
   `SELECT cron.schedule('geo-maintenance', '*/15 * * * *', 'SELECT public.geo_daily_maintenance()');`
9. `npx supabase projects api-keys --project-ref <ref>` → take the **anon** (or publishable) key only. Create
   `geo_rnd/app/geo_rnd.env.json` (copy of `geo_rnd.env.example.json`) with `SUPABASE_URL = https://<ref>.supabase.co`
   and that key. Check `git status` does **not** show this file.
10. `flutter --version` must be **3.50 or newer** (else ask the user about `flutter upgrade`). Then:
    `cd geo_rnd/app && flutter pub get && flutter build apk --release --dart-define-from-file=geo_rnd.env.json`
11. Tell the user where the APK is (`geo_rnd/app/build/app/outputs/flutter-apk/app-release.apk`) and to **sign up first**
    in the app (the first account becomes admin). Don't commit anything unless the user asks.

---

## 1. Create the test Supabase project (5 min)
1. supabase.com → **New project** (free plan allows 2 active projects; MyTeams is the first). Name it e.g. `myteams-geo-test`, region Mumbai.
2. **Authentication → Sign In / Providers → Email** → turn **off** "Confirm email" (so testers can sign up instantly).
3. **SQL Editor** → paste all of `supabase/geo_rnd_schema.sql` → Run.
4. Optional (auto punch-out at 9 pm + delete old points): **Database → Extensions** → enable `pg_cron`, then run
   `SELECT cron.schedule('geo-maintenance', '*/15 * * * *', 'SELECT public.geo_daily_maintenance()');`
5. **Project Settings → API** → copy the **Project URL** and the **anon public** key.

> The **first account** that signs up becomes **admin**. Sign up yourself first.

## 2. Build the test APK (on the PC)
Needs **Flutter 3.50 or newer** (Dart 3.14) – check with `flutter --version`, update with `flutter upgrade`.
The main MyTeams app keeps working after the upgrade.
```bash
git fetch origin && git checkout geo-tracking-rnd
cd geo_rnd/app
copy geo_rnd.env.example.json geo_rnd.env.json     # then put the TEST project URL + anon key in it
flutter pub get
flutter build apk --release --dart-define-from-file=geo_rnd.env.json
```
APK: `geo_rnd/app/build/app/outputs/flutter-apk/app-release.apk` → send to test phones.
`geo_rnd.env.json` is git-ignored – never commit it.

## 3. Admin web map
Open `geo_rnd/web/index.html` in Chrome (double-click), or drag the `web` folder onto app.netlify.com/drop for a link.
Enter the TEST project URL + anon key once, sign in with the admin account.

## 4. How it works
- **Punch In / Punch Out work from anywhere – no geofence, no offices.** The app waits for a good, **fresh** GPS fix
  (≤ 30 m, max 20 s; an old cached location from before is not used) and records time + location.
  Fake GPS is flagged for the admin (never blocked).
- **Tracking**: a foreground service ("MyTeams – on duty" notification) saves a point **every 100 m of movement**
  and **at every corner** (reading every 2 s while moving; setting `track_min_move_m`). While standing still it saves one
  "still here" point every 10 min. A regular check (every 2 min) watches GPS on/off and permission and uploads.
  Points go into a phone database first and upload every 5 min / 20 points → **works offline**.
- The service uploads with a **per-day token**, not the login, so it keeps working with the app closed.
- **Events** recorded: GPS off/on, fake GPS, permission removed, no fix, phone restart, service start/stop.
- **Punch Out**: first sends the points waiting on the phone (waits up to 20 s for that), then saves the last
  location; the server calculates km. Points that could not be sent (no internet) are sent later and the km is updated.
- **Only "While using the app" location permission** is needed – no "Allow all the time".

### Phone settings checked (Check settings)
Like field-tracking apps such as UpTeams, the app checks the phone settings that quietly break tracking, each with a
**Fix** button that opens the right settings page: GPS on · location permission · precise location · notifications ·
battery optimisation off for the app · **battery saver off** · **"Pause app activity if unused" off** ·
**automatic date & time** · **developer options off** (needed by fake-GPS apps) · internet · tracking running.
The tracking service also records `battery_saver_on/off` events, so a gap on the map has a reason.
(Phone-state permission is not used: not needed for tracking, and Google Play treats it as sensitive.)

### Fake GPS (mock location app) – not allowed
- **Check settings** shows the app chosen in Developer options → "Select mock location app" (e.g. "Fake GPS
  selected: Fake GPS Go") with a Fix button to Developer options.
- **Punch In is refused** while a fake GPS app is selected or the location is fake – in the app and on the server
  (`geo_punch_in`), so a changed app can't get round it.
- **During duty** a fake location is **never saved** as a route point; the admin gets a "Fake GPS detected" alert
  (at most every 10 min) and the on-duty notification shows "⚠ FAKE GPS – not recorded".
- Punch Out still works (so nobody is stuck on duty) but a fake punch-out place is flagged.
- Finding the chosen app needs the `QUERY_ALL_PACKAGES` permission: fine for an APK shared inside the company; on
  Google Play it must be declared as anti-fraud use. Rooted / hacked phones can hide fake GPS – nothing can fully
  stop that, which is why the admin's flags stay.

### Screens in the app
- **Home**: Punch In/Out, a **tracking health** strip (green = ready; amber = something to fix → tap for the
  list: GPS on, location permission, precise location, notifications, battery saving off, internet, phone time,
  tracking running – each with a **Fix** button).
- **Today's route** / **Tracking history** → last 30 days (admin: pick any staff), tap a day →
  **route screen**: map with the route, start/end, numbered stops, dashed red where GPS was off; a slide-up panel with
  - **Timeline**: punch in → travelled x km → stop (time, how long, address) → … → punch out, with GPS-off etc.
  - **Points**: every saved coordinate – time, type (moving / turn / still / punch), address, lat/lng, accuracy, speed,
    battery, and whether it counted in the km. Tap = show on map, long-press = copy coordinates.
- **Live tracking**: a duty still open from an earlier day (forgot to punch out, auto punch-out did not run) is
  shown as on duty – the screen opens on that day, and today says "On duty since …, not punched out".
- **Route list**: every punch point is labelled from its own session, so a 2nd/3rd duty of the day shows
  "Punch in" correctly.
- Addresses come from the phone's own geocoder (free, no API key; needs internet). Only cards on screen are looked
  up (scrolled-away ones leave the queue), and a point within 15 m of an address already found reuses it.
- Preview images of the screens: `cd app && flutter test test/screens_preview_test.dart --update-goldens` → `app/test/preview/`.

### How the km is kept accurate
The km is calculated **on the server** from the saved points (`geo_clean_points` decides which points count,
`geo_calc_km` adds them up). A point is **not counted** when:

| Reason (`why`) | Meaning |
|---|---|
| `fake_gps` | the phone said the location was faked |
| `low_accuracy` | worse than `max_accuracy_m` (default 50 m) |
| `not_moved` | closer to the last counted point than the two GPS errors together – sitting still / GPS wobble. While the person is still (10-min "still here" points, or slower than about 1 km/h with no speed) a move must be **≥ 150 m** to count, so an hour indoors doesn't add phantom km |
| `jump` | would need more than 150 km/h |
| `spike` | jumped far (> 250 m) and came straight back – one bad GPS reading |

Counted pieces are straight lines × road correction (`road_factor`, default 1.02 – tune it against the odometer).

**Turns:** while moving, the phone takes a reading every 2 s and keeps one point per 100 m **plus a "turn" point at
each real corner** (`lib/track_filter.dart`). Without these the line cuts across corners: in a city with a turn every
150 m that lost ~20 % of the km; with them it is ~2 %. A corner must add ≥ 5 m to the distance, be off the straight
line by more than its GPS error, be accurate (≤ 20 m) and only counts while moving (≥ 3.6 km/h) – so sitting
indoors never creates corners. Simulated rides: `cd geo_rnd/app && flutter test` (straight, city grid, narrow lanes,
curve, U-turn, sitting, weak readings).

> Already created the test database with 1.05? Set **Road factor = 1.02** in the web page's Settings tab.
The maps (web "Day route" and the app's route screen) draw the line **only through counted points**, so the line you see is
exactly the route the km was calculated on. Skipped points are shown as small orange dots with the reason.

Other accuracy guards:
- **Wrong phone clock**: the phone sends its own time with every upload; if it is off by more than 2 min the server
  corrects all point times and logs a `clock_wrong` event (otherwise every point would be refused).
- **Weak readings don't move the 100 m start point** – only accurate points do, so the next 100 m is measured from a real position.
- **Old cached readings** (Android can hand these out) are skipped by the tracking service.
- Duplicate and out-of-order uploads (bad network) are stored once and sorted by time.

### Automatic tests
`supabase/tests/` runs the database on a **local** Postgres (never on Supabase) and checks the km on 16 simulated days:
straight ride, square loop, 6 h sitting with indoor wobble, GPS spikes while sitting and riding, weak readings, fake GPS,
phone clock 15 min fast, duplicate + out-of-order upload, walk, highway, ride/sit/ride, late upload after punch-out,
map line = km, raw km sane.
```bash
PGHOST=/var/run/postgresql ./geo_rnd/supabase/tests/run_tests.sh     # → ALL ACCURACY TESTS PASSED
```
Not tested yet: real phones (this is what the R&D is for).

## 5. Test checklist (fill one row per phone)
| Test | How | Record |
|------|-----|--------|
| Normal day | Punch in, work, punch out | km vs bike/car odometer, gaps, upload delay |
| Sitting indoors | Punch in, stay in office 3 h, punch out | km should be 0.0 (or very close) |
| Known route | Ride a route whose km you know (Google Maps) | difference % → adjust `road_factor` |
| Battery | Full charge, duty 8 h, point every 100 m | battery % used (target < 10 %) |
| Screen off | Phone in pocket 2 h | any gaps > 15 min? |
| App swiped away | Remove app from recent apps | does the notification stay? points continue? |
| No internet | Mobile data off 1 h while moving | points arrive after data on? km right? |
| Phone restart | Restart while on duty | event `reboot`? tracking resumes? (see note) |
| GPS off | Turn location off 10 min | `gps_off` / `gps_on` events, red dashed gap |
| Fake GPS | Install a mock-location app, punch in | punch flagged "fake GPS" on web, `mock` event |
| Permission removed | Settings → app → Location → Don't allow | `permission_lost` event |
| Forgot punch out | Leave on duty overnight | auto punch-out 9 pm (needs pg_cron) |

Brands to test: **Xiaomi/Redmi, Vivo/Oppo/Realme, Samsung** – these kill background apps differently.
Use "Keep tracking running" in the app to turn off battery saving, and on Xiaomi/Vivo/Oppo also enable **Autostart**.

**Known Android limit:** after a phone restart, Android 14+ does not let a location service start by itself without
"Allow all the time" permission. In that case tracking resumes **when the app is next opened** (the app checks you are
on duty and restarts it); the restart shows as a gap. This is one of the things to measure.

## 6. After the R&D
Record the results, choose settings (interval, selfie or not), then build it into MyTeams as described in
`docs/GEO_TRACKING_PLAN.md` (company switch, isunsoil first). This folder is test-only and is never deployed.
