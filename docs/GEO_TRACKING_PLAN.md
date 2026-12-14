# MyTeams — Geo Tracking Plan

Status: **built into MyTeams (branch `geo-tracking`), not live yet.** Proven first in the R&D app (`geo_rnd/`, branch `geo-tracking-rnd`).
What is built now: Punch In/Out with GPS, route tracking, km, Live Tracking, Route List with addresses, history, tracking health,
9 pm auto punch-out, clean-up after `retention_days` (60). Not yet: visit check-in (§3.3), automatic travel-allowance expense, selfie.
One company switch for all of it: **`geo_tracking`** (the separate `geo_attendance` / `geo_visits` / `geo_travel_allowance` switches below come later).
Go-live steps: §12.
Scope: **isunsoil first**, behind per-company switches that are OFF by default. IV SQUARE (live) sees no change until a switch is turned on for it.
Cost target: **free** — no Google Maps key, no paid APIs. Maps use OpenStreetMap (Leaflet on the web, `flutter_map` in the app).

---

## 1. What we are building (summary)

| # | Feature | Who uses it | Switch (`company_settings.feature_flags`) |
|---|---------|-------------|------------------------------------------|
| 1 | **Geo attendance** – Punch In / Punch Out with GPS from anywhere (**no geofence**), optional selfie | Staff (app), Admin/Manager (web) | `geo_attendance` |
| 2 | **Visit check-in** – lead/customer visit saves GPS and checks distance from the lead's location | Staff (app), Admin/Manager (web) | `geo_visits` |
| 3 | **Route tracking** – location every few minutes, **only between Punch In and Punch Out** | Staff (app), Admin/Manager (web) | `geo_tracking` (needs `geo_attendance`) |
| 4 | **Live map + day timeline** – who is where now, route of any day, stops, km | Admin/Manager (web) | part of `geo_tracking` |
| 5 | **Travel allowance** – daily km × rate, auto-created as a *Pending* Travel expense | Staff, Admin (approves) | `geo_travel_allowance` (needs `geo_tracking`) |
| 6 | **Fake-GPS / tamper alerts** – mock location, GPS off, permission removed, tracking gaps | Admin/Manager | always on with `geo_tracking` |

What UpTeams has that we match: geo attendance, live tracking, route history, distance, visit check-in with location, visits map.
Where we go further: fake-GPS detection, tracking-gap alerts, automatic travel allowance into Expenses, staff can see their own timeline.

---

## 2. How it works — the daily flow

```
Staff opens app ──► Dashboard "Punch In" card
   │
   ├─ first time: explanation screen ("we track location only while you are on duty") → permission
   ├─ get GPS fix (high accuracy, wait up to 20 s for accuracy ≤ 50 m)
   ├─ mock-location check (Android reports fake GPS apps)
   ├─ NO geofence: works from anywhere, time + location are recorded
   ├─ optional selfie (company setting)
   └─ Punch In saved → tracking service starts (notification "MyTeams – on duty")

During the day
   ├─ a location point every 100 m of movement (+ one every 10 min while still)
   ├─ points stored on the phone first, uploaded in batches (works without internet)
   ├─ Visit check-in on a lead → GPS saved, distance from lead location shown
   └─ events recorded: GPS turned off, fake GPS, permission removed, phone restarted

Staff taps "Punch Out" (or auto punch-out at company's day-end time)
   ├─ last fix saved, tracking stops, notification goes away
   ├─ server calculates the day's km (cleaned)
   └─ if travel allowance is on → Pending "Travel" expense = km × rate
```

Privacy rule built into the design: **no location is collected before Punch In or after Punch Out.**

---

## 3. Database (Supabase) — additive only

All new tables get `company_id uuid NOT NULL DEFAULT public.current_company_id()` + RLS, same as the multi-company tables. Existing tables only get **nullable** columns. One script: `supabase_schema_geo_tracking.sql` (run manually in the SQL editor, safe to re-run, rollback block at the top — same style as the other scripts).

### 3.1 Settings
- `company_settings.geo_settings jsonb` (nullable; NULL = defaults below)

  | key | default | meaning |
  |-----|---------|---------|
  | `selfie_on_punch` | `false` | require a selfie at Punch In |
  | `track_interval_s` | `120` | seconds between points |
  | `track_min_move_m` | `100` | ignore movement smaller than this |
  | `visit_radius_m` | `300` | visit counts as "at lead location" within this |
  | `auto_punch_out` | `"21:00"` | close open days automatically |
  | `ta_rates` | `{"Bike": 3.5, "Car": 9}` | ₹ per km by vehicle |
  | `retention_days` | `30` | raw route points kept this long (see §10, Supabase free plan) |
  | `selfie_keep_days` | `60` | punch selfies deleted after this |


### 3.2 New tables
**`geo_attendance`** — one row per staff per day
`id, company_id, user_id, staff_name, work_date,`
`in_at, in_lat, in_lng, in_accuracy_m, in_status ('ok'|'mock'), in_photo_url,`
`out_at, out_lat, out_lng, out_accuracy_m, out_mocked boolean, out_auto boolean,`
`vehicle, km_total numeric, km_status ('pending'|'calculated'), expense_id,`
`review_status ('none'|'approved'|'rejected'), reviewed_by, review_note, created_at, updated_at`
Unique: `(company_id, user_id, work_date)`.

**`geo_points`** — the route (append-only)
`id bigserial, company_id, user_id, attendance_id, recorded_at, lat, lng, accuracy_m, speed_mps, battery_pct, is_mocked, source ('track'|'punch'|'visit')`
Index `(user_id, recorded_at)`. Volume ≈ 300 points/staff/day ≈ 60 KB/staff/day; old points deleted after `retention_days`. Before deleting, each day's route is saved as one simplified line (`geo_attendance.route_simplified`, ~2–5 KB) so old timelines still open; daily km stays on `geo_attendance`.

**`geo_events`** — alerts
`id, company_id, user_id, attendance_id, happened_at, kind ('gps_off'|'mock'|'permission_lost'|'gap'|'reboot'|'auto_punch_out'), detail jsonb`

### 3.3 Existing tables (nullable columns only)
- `lead_visits`: `in_lat, in_lng, in_accuracy_m, in_distance_m, out_lat, out_lng, loc_status ('at_location'|'away'|'no_target'|'mock')`
- same columns on the customer-visit table if/when customer visits get their own table
- `expenses`: `attendance_id uuid` (links an auto travel-allowance claim to its day)

### 3.4 Security (RLS) — same hierarchy rule as Expenses
- **Read:** Admin sees all of the company; Manager sees self + team (`visible_staff_names()`); Staff sees own.
- **Insert:** only own rows (`user_id = auth.uid()`), company forced to `current_company_id()`.
- **Update:** staff can update only their own open day (punch-out); review fields only via a function that checks admin/manager.
- **Delete:** nobody from the app (points expire by retention job only).
- Database functions (SECURITY DEFINER, checked like the platform functions):
  - `geo_punch_in(...)`, `geo_punch_out(...)` – record time + location, flag fake GPS (no geofence)
  - `geo_calc_day_km(attendance_id)` – cleaned distance (see §5)
  - `geo_live_staff()` – last point per on-duty staff the caller may see
  - `geo_day_route(user_id, date)` – points + stops + visits for the timeline
  - `geo_auto_punch_out()` + `geo_purge_old_points()` – run daily by `pg_cron`

### 3.5 Switches
Add `geo_attendance`, `geo_visits`, `geo_tracking`, `geo_travel_allowance` to `_platform_known_flags()` (SQL) and `admin_portal/src/lib/featureCatalog.ts`, with the dependency rules (`geo_tracking` needs `geo_attendance`, TA needs tracking) enforced in `platform_set_company_feature` like `auto_followups`/`task_manager`.
Role rights: new module key `geo_tracking` in Settings → Roles ("View live map & routes", "Review attendance").

---

## 4. Mobile app (Flutter)

### 4.1 Packages (all free)
| Package | Why |
|---------|-----|
| `geolocator` | GPS fix, accuracy, `isMocked` (fake GPS), location stream |
| `flutter_foreground_task` | Android foreground service with "on duty" notification — keeps tracking alive with the screen off |
| `permission_handler` | location / notification / battery-optimisation prompts |
| `sqflite` | offline queue of points |
| `battery_plus` | battery % on each point |
| `flutter_map` + `latlong2` | "My day" map on OpenStreetMap |

`image_picker` (selfie) is already in the project.

### 4.2 Android setup
`AndroidManifest.xml` additions: `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`, and the service declared with `android:foregroundServiceType="location"`.

**We deliberately do NOT ask for "Allow all the time" (background location).** The tracking runs as a foreground service started when the staff taps Punch In, which Android allows with only "While using the app" permission. This keeps the permission prompt simple and avoids Google Play's extra background-location review.

Phone-brand battery killers (Xiaomi/Redmi, Vivo, Oppo, Realme, Samsung): a one-time "Keep MyTeams running" help screen per brand (disable battery optimisation / enable autostart). Missing data from a killed app shows up as a **gap** alert, so managers can see it.

### 4.3 Screens / changes
1. **Dashboard punch card** (`dashboard_screen.dart`, only when `geo_attendance` is on): status, Punch In/Out button, time on duty, today's km.
2. **Punch flow** (`lib/features/geo/punch_screen.dart`): explanation → permission → GPS fix with accuracy meter → selfie if required → vehicle choice if TA is on.
3. **Tracking service** (`lib/features/geo/tracking_service.dart`): starts on Punch In, restarts after phone reboot if still punched in, writes to `sqflite`, uploads every 5 min / 20 points, logs `gps_off`, `mock`, `permission_lost` events, stops on Punch Out.
4. **Visit check-in** (`add_visit_screen.dart`): takes a fix on start and end, shows "At lead location ✓ (45 m)" or "Away (2.3 km)". If the lead has no `lat_long`, offers **"Save this as the lead's location"**.
5. **My Day** (`lib/features/geo/my_day_screen.dart`): staff's own map/timeline, km, visits — transparency for staff.
6. Drawer item "Attendance" + route `/attendance`, shown only when switch + role allow.

---

## 5. Distance calculation (free, server side)

`geo_calc_day_km` runs on Punch Out (and nightly for auto punch-outs):
1. Drop points with accuracy worse than 50 m.
2. Drop mocked points.
3. Drop "jumps" — impossible speed between two points (> 150 km/h).
4. Ignore jitter — a move must be bigger than the two points' GPS errors together; while standing still
   ("still here" points, or slower than ~1 km/h) it must be ≥ 150 m, so hours indoors add no phantom km.
5. Drop "spikes" — one reading that jumps > 250 m away and straight back.
6. Sum straight-line (haversine) distances × **road factor** (setting, default 1.02). The phone saves a point every 100 m **and at every real corner** (reading every 2 s while moving), so the line follows the road; without corner points a city ride came out ~20 % short.
   The map line is drawn only through the points that were counted, so map = km.
   Phone clock wrong by > 2 min → the server corrects the point times (logged as `clock_wrong`).
   (Proven in the R&D: `geo_rnd/supabase/geo_rnd_schema.sql` → `geo_clean_points`, 16 automatic tests in `geo_rnd/supabase/tests/`.)
7. Save `km_total`; if TA is on, create/refresh a *Pending* expense: category `Travel`, amount = km × `ta_rates[vehicle]`, description "Auto: 42.6 km by Bike on 12 Dec", `attendance_id` set. Admin approves/edits in the existing Expenses screen.

Later option (paid, only if needed): snap to roads with Google Roads API for exact road km.

---

## 6. Admin portal (web)

New sidebar module **"Field Tracking"** (shown when switch on + role right). Maps with **Leaflet + OpenStreetMap** (no API key).

| Tab | What it shows |
|-----|---------------|
| **Live map** | every on-duty staff as a pin: green = moving, blue = still, grey = no update > 15 min, red = alert. Click → last update, battery, today's km, open timeline. Refresh every 60 s. |
| **Timeline** | pick staff + date → route line, numbered stops (stayed > 10 min), punch in/out pins, visit pins (✓ at location / ⚠ away), gaps shown dashed, slider to replay the day, total km. |
| **Attendance** | daily register: in/out time, in/out place (map link), fake-GPS flag, km. Filter "Needs review". Approve / Reject with note. Excel export. |
| **Alerts** | fake GPS, GPS off, permission removed, tracking gaps. |
| **Reports** | monthly per staff: days present, late punches, km, travel allowance, visits at location %. Excel/PDF export. |

Also:
- **Settings → Geo settings panel:** the `geo_settings` values in §3.1 with plain labels.
- **Lead / Customer detail:** visits list shows the location badge and a map link.
- **Quick Questions bot:** "Who is on duty now?", "Today's km by staff", "Visits away from lead location this week".

---

## 7. Build phases

| Phase | Delivers | Main work | Rough effort |
|-------|----------|-----------|--------------|
| **1. Geo attendance** | Punch In/Out with GPS (no geofence) + selfie, Attendance tab on web | SQL (settings, `geo_attendance`, punch functions), punch card + flow in app, web Attendance | 4–5 days |
| **2. Visit check-in** | GPS on lead visits, distance badge, "save as lead location" | `lead_visits` columns, visit screen, lead detail badge | 2 days |
| **3. Route tracking** | Foreground service, offline queue, events, live map, timeline | `geo_points`, `geo_events`, tracking service, battery help screen, web Live map + Timeline | 6–8 days |
| **4. Distance + travel allowance** | Daily km, auto Pending Travel expense, monthly report | km function, `expenses.attendance_id`, Reports tab | 3 days |
| **5. Polish** | Alerts tab, auto punch-out + purge jobs, Quick Questions, staff "My Day" | `pg_cron` jobs, web Alerts, app My Day | 2–3 days |

Each phase is usable on its own and can go live for isunsoil before the next starts.

---

## 8. Testing plan
- Real phones, at least one **Xiaomi/Redmi** and one **Samsung** (battery killers differ), Android 10 → 15.
- Cases: no internet all day then reconnect, screen off 2 hours, phone restart while on duty, GPS switched off, fake-GPS app on, permission removed mid-day, punch-out forgotten (auto punch-out).
- Battery check: full duty day with a point every 100 m – measure; target **< 15 %** (GPS stays on while moving).
- Compare calculated km with a known drive (target within ±10 %).
- RLS check: staff cannot read another staff's points; manager sees only team; company A never sees company B.
- APK must be built on the PC (cloud session can't build Android).

---

## 9. Privacy & legal (India — DPDP Act 2023)
- Clear notice before first permission: what is collected, when (on duty only), why, who sees it.
- Tracking only between Punch In and Punch Out; persistent notification while on.
- Staff can see their own data (My Day).
- Raw points deleted after `retention_days`.
- Suggest the company adds a line to its HR policy / appointment letter about on-duty location tracking.

---

## 10. Supabase free plan impact

Free plan limits that matter (check current numbers in Supabase → Usage): **500 MB database, 1 GB file storage, 5 GB egress/month**. API requests are not capped; uploads (ingress) are free.

| Item | Size | 20 staff | 50 staff |
|------|------|----------|----------|
| Route points (≈200 B × 300/day × 26 days) | ~1.6 MB/staff/month | 32 MB/month | 80 MB/month |
| …kept 30 days (default) | — | **~35 MB total** | **~85 MB total** |
| …kept 90 days | — | ~100 MB | ~250 MB ⚠ |
| Simplified old routes + attendance rows | ~100 KB/staff/month | 2 MB/month | 5 MB/month |
| Selfies (compressed to ~40 KB, kept 60 days) | ~2 MB/staff/month | ~45 MB of 1 GB storage | ~110 MB of 1 GB |
| Live map refresh every 60 s (polling, no Realtime) | ~10 KB/refresh | ~5 MB/day per admin watching | same |

**Decided for R&D: 4–5 users, a point every 100 m.** Measured size: ~300 bytes per point. A user riding 100 km a day
saves ~1,000 points ≈ 0.3 MB/day ≈ 8 MB/month → **5 users ≈ 40 MB/month** at most (8 % of 500 MB). Fine on the free plan.

Rules that keep it inside the free plan:
- 30-day retention of raw points (job deletes older ones daily; simplified route kept).
- Selfies resized to 480 px, ~40 KB, deleted after 60 days (or selfie off).
- Points only while punched in + 100 m minimum move (a parked phone sends almost nothing).
- Live map uses polling of one small function, not Supabase Realtime.
- Upload in batches every 5 minutes, not every point.

Watch out: free projects have **no automatic backups**, and the 500 MB is shared with all existing CRM data for both companies — check current DB size before Phase 3. If it ever gets close, the first lever is `retention_days` (e.g. 15), then interval 5 min.

---

## 11. Decisions needed from you
1. ~~Geofence~~ – decided: **no geofence**, punch in/out from anywhere.
2. Selfie at Punch In: yes / no?
3. Tracking interval: 2 min (default), 5 min (lighter), or 1 min (more exact)?
4. Travel allowance rates per vehicle (Bike / Car / other)?
5. Who sees the live map: Admin only, or Managers for their team too?
6. Auto punch-out time (default 9 pm)?
7. Do any staff use iPhones? (Plan is Android-first; iPhone needs extra setup.)
8. Start with isunsoil only (default), or both companies?

---

## 12. Go live in MyTeams (checklist)

Everything is **off** until step 4, for every company. IV SQUARE sees no change.

1. ✅ **Database (live project, SQL Editor):** run `supabase_schema_geo_tracking.sql` (additive only, safe to re-run).
   Done 2026-12-14. Note: live `team_users.id` is **text**, so staff ids in the geo tables are text.
   Tested first on a throwaway Postgres: `cd sql_tests && npm install && npm run test:geo` (43 checks).
2. ✅ **Auto punch-out + clean-up** (done 2026-12-14, job `geo-maintenance`): Supabase → Database → Extensions → enable `pg_cron`, then run the script again
   (it schedules `geo-maintenance` every 15 min; without pg_cron the script just skips this step).
3. **Web portal:** deploy as usual. Field Tracking loads its map only when opened.
4. **Switch on for isunsoil only:** Platform console → isunsoil → Features → **GPS tracking**.
5. **Who:** Settings → Users → "GPS Tracking" per person (who is tracked) · Settings → Roles → "Location Tracking"
   (who sees the team's map; Admin always). Settings for the company: Field Tracking → Settings (Admin).
6. **Mobile app:** build with Flutter **3.50+** (`flutter build apk --release`), install on the staff phones,
   first Punch In asks for location ("While using the app") and notifications.

How it is wired:
| Part | Where |
|------|-------|
| Database | `supabase_schema_geo_tracking.sql` – `geo_attendance`, `geo_points`, `geo_events`, `geo_*` functions, `company_settings.geo_settings` |
| Who sees what | own days always; Admin: whole company; "Location Tracking" right: self + reporting team (`visible_staff_names()`) |
| Web | `admin_portal/src/components/tracking/TrackingView.tsx` (Live map, Day route, Attendance, Settings), `services/trackingService.ts` |
| App | `lib/features/geo/` (route `/tracking`, dashboard tile "Field Tracking" only when the switch is on) |
| Tests | `sql_tests/geo_tracking.test.mjs`, `test/geo/` (Flutter) |

