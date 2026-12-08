# Geo Tracking R&D (test only)

A small, separate test setup to prove geo tracking works on real phones **before** it goes into MyTeams.
It uses its **own fresh Supabase project** – nothing here touches the MyTeams database or the live site.

| Part | Where | What it does |
|------|-------|--------------|
| Database | `supabase/geo_rnd_schema.sql` | users, offices, attendance, route points, events, km calculation, security |
| Test app | `app/` (Flutter, Android) | Punch In/Out with GPS + office check, background tracking, offline queue, "My day" map |
| Admin web map | `web/index.html` (one file) | Live map, day route with stops/gaps, attendance, offices on map, settings |

The test app is called **"MyTeams Geo Test"** (`com.myteams.geo_rnd`), so it installs **next to** the real MyTeams app.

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
**Offices tab → click on the map** where the office is → name + radius.

## 4. How it works
- **Punch In**: waits for a good GPS fix (≤ 30 m, max 20 s) → server checks distance to nearest office.
  Inside → OK. Outside → asks a reason and flags it (or blocks, if Settings = block). Fake GPS → flagged/blocked.
- **Tracking**: a foreground service ("MyTeams – on duty" notification) checks location every 2 min (setting),
  saves a point only after ≥ 50 m movement, plus a heartbeat every 10 min while still.
  Points go into a phone database first and upload every 5 min / 20 points → **works offline**.
- The service uploads with a **per-day token**, not the login, so it keeps working with the app closed.
- **Events** recorded: GPS off/on, fake GPS, permission removed, no fix, phone restart, service start/stop.
- **Punch Out**: sends waiting points, saves last location, server calculates km.
- **Km**: ignores points worse than 50 m accuracy, fake GPS, movements < 50 m (standing jitter) and impossible jumps (> 150 km/h); straight lines × 1.1 for roads.
- **Only "While using the app" location permission** is needed – no "Allow all the time".

Tested here (local Postgres): security rules (staff can't see others, anon can only upload with a token), punch in/out rules, block/flag modes, auto punch-out, offline re-send without double counting, and km on a simulated 7.7 km drive with jitter, a bad-accuracy point, a jump and a fake-GPS point → **8.44 km vs 8.45 km expected**.
Not tested yet: real phones (this is what the R&D is for).

## 5. Test checklist (fill one row per phone)
| Test | How | Record |
|------|-----|--------|
| Normal day | Punch in at office, work, punch out | km vs bike/car odometer, gaps, upload delay |
| Battery | Full charge, duty 8 h, 2-min interval | battery % used (target < 10 %) |
| Screen off | Phone in pocket 2 h | any gaps > 15 min? |
| App swiped away | Remove app from recent apps | does the notification stay? points continue? |
| No internet | Mobile data off 1 h while moving | points arrive after data on? km right? |
| Phone restart | Restart while on duty | event `reboot`? tracking resumes? (see note) |
| GPS off | Turn location off 10 min | `gps_off` / `gps_on` events, red dashed gap |
| Fake GPS | Install a mock-location app, punch in | punch flagged/blocked, `mock` event |
| Permission removed | Settings → app → Location → Don't allow | `permission_lost` event |
| Outside punch | Punch in away from office | reason asked, flagged on web |
| Forgot punch out | Leave on duty overnight | auto punch-out 9 pm (needs pg_cron) |

Brands to test: **Xiaomi/Redmi, Vivo/Oppo/Realme, Samsung** – these kill background apps differently.
Use "Keep tracking running" in the app to turn off battery saving, and on Xiaomi/Vivo/Oppo also enable **Autostart**.

**Known Android limit:** after a phone restart, Android 14+ does not let a location service start by itself without
"Allow all the time" permission. In that case tracking resumes **when the app is next opened** (the app checks you are
on duty and restarts it); the restart shows as a gap. This is one of the things to measure.

## 6. After the R&D
Record the results, choose settings (interval, block/flag, selfie or not), then build it into MyTeams as described in
`docs/GEO_TRACKING_PLAN.md` (company switch, isunsoil first). This folder is test-only and is never deployed.
