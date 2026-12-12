// Builds the design pack: numbered screen images in flow order + one PDF that walks through the flow.
//   1. cd geo_rnd/app && flutter test test/screens_preview_test.dart test/dashboard_design_test.dart --update-goldens
//   2. node geo_rnd/design/render.js <dir>          (web screens)
//   3. node geo_rnd/design/build_pack.js <dir>       → <dir>/MyTeams_Geo_Tracking_Design/ (+ .zip next to it)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const work = path.resolve(process.argv[2] || '.');
const app = path.join(__dirname, '..', 'app', 'test', 'preview');
const out = path.join(work, 'MyTeams_Geo_Tracking_Design');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// [file name in the pack, source, title, who, how you get here, notes, kind]
const steps = [
  ['01_app_dashboard.png', path.join(app, 'dashboard_design.png'), 'Dashboard: Punch card + Geo Tracking tile', 'Staff · mobile app',
    'Opening MyTeams', [
      'Punch card under the welcome banner. Before punch in: green Punch In. On duty: time, km, last location, red Punch Out.',
      'A setting that breaks tracking (battery saver, fake GPS app…) shows an amber strip with a Fix button.',
      'Punch In is refused while a fake GPS (mock location) app is selected – in the app and on the server.',
      'Geo Tracking tile in HRM (green dot while on duty) opens Live Tracking directly.',
    ], 'wide'],
  ['02_app_live_tracking_on_duty.png', path.join(app, 'live_tracking_stale.png'), 'Live Tracking – on duty', 'Staff (own day) · Admin / Manager (any staff)',
    'Dashboard → Geo Tracking tile', [
      'Full-screen map of today: route line, green flag = punch in, numbered stops, red dashes = GPS was off.',
      'Person pin: green = live, orange = no update for a while (shown here), red = problem.',
      'Card: name (admin taps ▾ to pick staff), status, day switcher, km · on duty · stops · battery.',
      'Route list and Check settings buttons.',
    ], 'phone'],
  ['03_app_live_tracking_after_punch_out.png', path.join(app, 'live_tracking.png'), 'Live Tracking – after Punch Out', 'Staff · Admin / Manager',
    'Same screen once the duty is finished', [
      'Red square = punch-out place. Status says "Punched out 11:00 AM".',
      'A duty still open from an earlier day (forgot to punch out) is shown as on duty, not "Day finished".',
    ], 'phone'],
  ['04_app_route_list.png', path.join(app, 'route_list.png'), 'Route List – every saved location', 'Staff · Admin / Manager',
    'Live Tracking → Route list', [
      'Every saved point in order: Punch in, a point every ~100 m, corner points, "still here" points, Punch out.',
      'Each with full address, coordinates and time. Map icon (top right) opens the map view.',
      'Punch in / out are labelled per duty, so a 2nd duty of the day shows "Punch in" correctly.',
    ], 'phone'],
  ['05_app_day_map_timeline.png', path.join(app, 'route_timeline_open.png'), 'Day on the map – Timeline', 'Staff · Admin / Manager',
    'Route List → map icon', [
      'The day as a story: punch in → travelled x km → stop (how long, address) → … → punch out.',
      'GPS off and other problems appear in the timeline at the time they happened.',
      'Travel pieces add up exactly to the day\'s km.',
    ], 'phone'],
  ['06_app_day_map_points.png', path.join(app, 'route_points.png'), 'Day on the map – Points', 'Staff · Admin / Manager',
    'Map view → Points tab', [
      'Every saved coordinate with time, type, address, accuracy, speed and battery.',
      'Shows whether each point counted in the km ("Counted only" filter). Tap = show on map.',
    ], 'phone'],
  ['07_app_tracking_history.png', path.join(app, 'history.png'), 'Past days', 'Staff (own) · Admin / Manager (any staff)',
    'Live Tracking → day switcher / date', [
      'Last 30 days: times, hours, km, and flags (On duty, Auto punch-out, Fake GPS).',
      'Tap a day to open its route.',
    ], 'phone'],
  ['08_web_live_map.png', path.join(work, 'field_tracking_live_map.png'), 'Admin web – Field Tracking › Live map', 'Admin / Manager · web portal',
    'Sidebar → Field Tracking', [
      'Top: on duty, moving, still, no update, need attention, km today. Refreshes every minute.',
      'Staff list with filters; one pin per person in their status colour.',
      'Click a pin: last update, speed, km, on-duty time, battery, address → Open day route / Call.',
    ], 'web'],
  ['09_web_day_route.png', path.join(work, 'field_tracking_day_route.png'), 'Admin web – Day route', 'Admin / Manager · web portal',
    'Live map → Open day route, or the Day route tab', [
      'Pick staff + date. Summary: km, on duty, stops, visits, GPS off.',
      'Map with route, stops, visit markers (✓ at lead location / ⚠ away), GPS-off dashes, replay bar.',
      'Timeline on the right. Export PDF.',
    ], 'web'],
  ['10_web_attendance.png', path.join(work, 'field_tracking_attendance.png'), 'Admin web – Attendance', 'Admin / Manager · web portal',
    'Field Tracking → Attendance tab', [
      'Daily register: punch in / out time and place, hours, km, warnings. Every day counts as Present automatically.',
      'Only a day where fake GPS was caught during duty needs the admin: Valid (counts) or Not valid (note required).',
      'Route button on every row. Export Excel. No allowance and no vehicle.',
    ], 'web'],
];

for (const [name, src] of steps) {
  if (!fs.existsSync(src)) throw new Error('missing image: ' + src + ' (see the steps at the top of this file)');
  fs.copyFileSync(src, path.join(out, name));
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const box = (t, c = '#3949ab') => `<span class="box" style="border-color:${c};color:${c}">${t}</span>`;
const arrow = '<span class="arr">→</span>';
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: R; src: url('file:///opt/flutter-sdk/flutter/bin/cache/artifacts/material_fonts/Roboto-Regular.ttf'); font-weight: 400; }
@font-face { font-family: R; src: url('file:///opt/flutter-sdk/flutter/bin/cache/artifacts/material_fonts/Roboto-Bold.ttf'); font-weight: 700; }
@page { size: A4 landscape; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: R, Arial, sans-serif; color: #1f2333; }
.page { width: 297mm; height: 210mm; padding: 11mm 13mm; page-break-after: always; position: relative; overflow: hidden; }
.page:last-child { page-break-after: auto; }
.foot { position: absolute; bottom: 6mm; left: 13mm; right: 13mm; font-size: 8.5pt; color: #8a8f9c; display: flex; justify-content: space-between; }
h1 { font-size: 26pt; margin: 0 0 2mm; color: #3949ab; } h2 { font-size: 16pt; margin: 0; }
.sub { color: #6b7080; font-size: 10.5pt; }
.step { display: inline-block; background: #3949ab; color: #fff; font-weight: 700; border-radius: 6px; padding: 1mm 3mm; font-size: 11pt; margin-right: 3mm; }
.meta { font-size: 9.5pt; color: #6b7080; margin: 1.5mm 0 4mm; }
.meta b { color: #1f2333; }
.row { display: flex; gap: 8mm; align-items: flex-start; }
.notes { font-size: 10.5pt; line-height: 1.5; padding-left: 5mm; margin: 0; }
.notes li { margin-bottom: 2mm; }
img.phone { height: 150mm; border-radius: 4mm; box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
img.wide { width: 210mm; border-radius: 3mm; box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
img.web { width: 271mm; max-height: 136mm; object-fit: contain; object-position: left top; border-radius: 2mm; box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
.flow { display: flex; align-items: center; flex-wrap: wrap; gap: 2mm; margin: 2mm 0 5mm; }
.box { border: 1.5px solid; border-radius: 3mm; padding: 2mm 3.5mm; font-size: 10.5pt; font-weight: 700; background: #fff; }
.arr { color: #9aa0b4; font-size: 14pt; }
.lane { background: #f4f6f9; border-radius: 4mm; padding: 4mm 5mm; margin-bottom: 5mm; }
.lane h3 { margin: 0 0 1mm; font-size: 12pt; }
.rules { columns: 2; font-size: 10.5pt; line-height: 1.5; margin: 0; padding-left: 5mm; }
.toc { font-size: 10pt; columns: 2; margin: 0; padding-left: 5mm; line-height: 1.6; }
</style></head><body>
<div class="page">
  <h1>MyTeams · Geo Tracking</h1>
  <div class="sub">Screen designs in the order they are used · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · design only, not built into MyTeams yet</div>
  <div class="lane" style="margin-top:7mm"><h3>Staff – mobile app</h3><div class="flow">
    ${box('1 Dashboard')}${arrow}${box('Punch In', '#1b873f')}${arrow}${box('2 Geo Tracking → Live Tracking')}${arrow}${box('4 Route list')}${arrow}${box('5–6 Day on the map')}${arrow}${box('Punch Out', '#d32f2f')}${arrow}${box('3 Live Tracking (finished)')}
  </div><div class="flow">${box('Live Tracking')}${arrow}${box('7 Past days')}${arrow}${box('any day → its route')}</div></div>
  <div class="lane"><h3>Admin / Manager – web portal (sidebar → Field Tracking)</h3><div class="flow">
    ${box('8 Live map')}${arrow}${box('9 Day route')}${arrow}${box('10 Attendance')}${arrow}${box('Fake-GPS day → Valid / Not valid', '#e11d48')}
  </div></div>
  <h3 style="margin:0 0 2mm;font-size:12pt">Rules decided</h3>
  <ul class="rules">
    <li>Location only between Punch In and Punch Out. No geofence – punch in from anywhere.</li>
    <li>A point every ~100 m while moving, plus corner points; one "still here" point every 10 min.</li>
    <li>Km is calculated on the server from cleaned points – for information only.</li>
    <li><b>No allowance of any kind. No vehicle choice.</b></li>
    <li><b>Fake GPS app selected → Punch In refused</b> (app + server). Fake locations during duty are not recorded; the admin is alerted.</li>
    <li>Every day counts as Present automatically; the admin only decides days with fake GPS.</li>
    <li>Only for companies with the module switched on (isunsoil first). IV SQUARE sees no change.</li>
    <li>Admin sees everyone, Manager sees their team, Staff see only themselves.</li>
  </ul>
  <div class="foot"><span>MyTeams Geo Tracking – design pack</span><span>Maps in the pictures are stand-ins; the real screens show the OpenStreetMap street map.</span></div>
</div>
${steps.map(([name, , title, who, how, notes, kind], i) => `
<div class="page">
  <h2><span class="step">${i + 1}</span>${esc(title)}</h2>
  <div class="meta"><b>Who:</b> ${esc(who)} &nbsp;·&nbsp; <b>How you get here:</b> ${esc(how)}</div>
  ${kind === 'web'
    ? `<img class="web" src="${name}"><ul class="notes" style="margin-top:4mm;columns:2">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
    : `<div class="row"><img class="${kind}" src="${name}"><ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`}
  <div class="foot"><span>MyTeams Geo Tracking – design pack</span><span>${i + 1} / ${steps.length} · ${name}</span></div>
</div>`).join('')}
</body></html>`;
fs.writeFileSync(path.join(out, 'flow.html'), html);

fs.writeFileSync(path.join(out, 'README.txt'),
  'MyTeams Geo Tracking – design pack\n\nOpen MyTeams_Geo_Tracking_Design_Flow.pdf for the whole flow with notes.\n' +
  'The images are the same screens, numbered in the order they are used:\n\n' +
  steps.map(([name, , title, who]) => `${name}  –  ${title}  (${who})`).join('\n') + '\n');

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto('file://' + path.join(out, 'flow.html'));
  await p.waitForLoadState('networkidle');
  await p.pdf({ path: path.join(out, 'MyTeams_Geo_Tracking_Design_Flow.pdf'), format: 'A4', landscape: true, printBackground: true });
  await b.close();
  fs.rmSync(path.join(out, 'flow.html'));
  const zip = out + '.zip';
  fs.rmSync(zip, { force: true });
  execFileSync('python3', ['-I', '-c', `
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(os.listdir(src)):
        z.write(os.path.join(src, f), os.path.join(os.path.basename(src), f))
`, out, zip]);
  console.log(zip);
})();
