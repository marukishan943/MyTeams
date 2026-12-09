// MyTeams automatic backup — the same full backup as Settings → Data Backup on the web, run by Windows
// Task Scheduler (every 15 days). Each backup gets its own folder named with the date, e.g.
// D:\MyTeams-Backups\MyTeams Backup 2026-12-21\ (a second one the same day adds the time), holding:
//   data/json/<table>.json      exact copy of every row (used to restore)
//   data/MyTeams_All_Data.xlsx  every table as a sheet, to open in Excel
//   files/<bucket>/...          every uploaded file (bills, receipts, photos, attachments)
//   manifest.json / README.txt  row counts, file counts, any problems
//
// It signs in with an Admin account from backup-config.json in the backup folder (never in the code / GitHub).
// Run by hand:  node scripts/auto-backup.mjs  [backup folder]   (default D:\MyTeams-Backups)

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { strToU8 } from 'fflate';

const SUPABASE_URL = 'https://tfmxyzrjvezfxurkkyhf.supabase.co';
// public "anon" key (the same one the web and the app ship with); the data stays protected by the Admin sign-in
const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbXh5enJqdmV6Znh1cmtreWhmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM4NjExMTUsImV4cCI6MjA5OTQzNzExNX0.gaiWZwvoNvacRUH1em_lK9XLijoy9ImHNeM87P03YjU';

const DIR = path.resolve(process.argv[2] || 'D:\\MyTeams-Backups');
const CONFIG = path.join(DIR, 'backup-config.json');
const LOG = path.join(DIR, 'backup-log.txt');
const FAILED_MARK = path.join(DIR, 'LAST BACKUP FAILED - see backup-log.txt');
const PAGE = 1000;
// a second copy goes to Google Drive (Google Drive for desktop uploads it to the cloud by itself);
// change or switch off with "driveFolder" in backup-config.json ("" = no Drive copy)
const DEFAULT_DRIVE = 'G:\\My Drive\\MyTeams-Backups';

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

function log(line) {
  const text = `[${new Date().toLocaleString('en-IN')}] ${line}`;
  console.log(text);
  try {
    fs.appendFileSync(LOG, text + '\r\n');
  } catch {
    /* folder missing: shown on the console only */
  }
}

/** a Windows pop-up, so a failed backup is never silent */
function popup(title, message) {
  const ps = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show(${JSON.stringify(message)}, ${JSON.stringify(title)}, 'OK', 'Warning') | Out-Null`;
  try {
    spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* no desktop (e.g. run from a terminal): the log still has it */
  }
}

/** every row of a table, 1000 at a time (stable order by id when the table has one) */
async function readTable(supabase, table) {
  const rows = [];
  let ordered = true;
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select('*').range(from, from + PAGE - 1);
    if (ordered) q = q.order('id', { ascending: true });
    let { data, error } = await q;
    if (error && ordered && from === 0) {
      ordered = false; // table without an "id" column
      ({ data, error } = await supabase.from(table).select('*').range(from, from + PAGE - 1));
    }
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Excel cells hold up to 32,767 characters; objects become JSON text */
const toSheetRows = (rows) =>
  rows.map((r) => {
    const o = {};
    for (const [k, v] of Object.entries(r)) {
      let val = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
      if (typeof val === 'string' && val.length > 32000) val = `${val.slice(0, 32000)}… (full value in data/json)`;
      o[k] = val;
    }
    return o;
  });

async function mapLimit(items, limit, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  if (!fs.existsSync(CONFIG)) throw new Error(`Sign-in file missing: ${CONFIG}`);
  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  if (!cfg.email || !cfg.password) throw new Error(`Fill in "email" and "password" in ${CONFIG}`);

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: true },
  });
  const { data: auth, error: authErr } = await supabase.auth.signInWithPassword({ email: cfg.email, password: cfg.password });
  if (authErr || !auth?.user) throw new Error(`Sign-in failed: ${authErr?.message || 'no user'} (check backup-config.json)`);

  const started = new Date();
  const root = 'backup';
  const day = stamp(started).slice(0, 10);
  let folderName = `MyTeams Backup ${day}`;
  if (fs.existsSync(path.join(DIR, folderName))) folderName = `MyTeams Backup ${day} ${stamp(started).slice(11)}`;
  const errors = [];
  const entries = {};

  const { data: cat, error: catErr } = await supabase.rpc('backup_catalog');
  if (catErr) throw new Error(`Backup list: ${catErr.message} (the account must be an Admin)`);
  log(`Signed in as ${cfg.email}. ${cat.tables.length} tables, ${cat.files.length} files to save…`);

  // 1. every table: exact JSON copy + a sheet in the workbook
  const wb = XLSX.utils.book_new();
  const used = new Set();
  const counts = {};
  for (const t of cat.tables) {
    try {
      const rows = await readTable(supabase, t.name);
      counts[t.name] = rows.length;
      entries[`${root}/data/json/${t.name}.json`] = strToU8(JSON.stringify(rows, null, 1));
      let sheet = t.name.slice(0, 31);
      for (let n = 2; used.has(sheet); n++) sheet = `${t.name.slice(0, 28)}_${n}`;
      used.add(sheet);
      const ws = rows.length ? XLSX.utils.json_to_sheet(toSheetRows(rows)) : XLSX.utils.aoa_to_sheet([['(no rows)']]);
      XLSX.utils.book_append_sheet(wb, ws, sheet);
    } catch (e) {
      const msg = e.message || String(e);
      // the MyTeams platform owner's own tables (platform_*) are closed to company Admins: not company data, not a problem
      if (t.name.startsWith('platform_') && /permission denied/i.test(msg)) {
        counts[t.name] = 'skipped (platform owner only)';
        continue;
      }
      counts[t.name] = -1;
      errors.push(`Table ${t.name}: ${msg}`);
    }
  }
  try {
    const xlsx = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    entries[`${root}/data/MyTeams_All_Data.xlsx`] = [new Uint8Array(xlsx), { level: 0 }];
  } catch (e) {
    errors.push(`Excel workbook: ${e.message || e}`);
  }

  // 2. every uploaded file (already-compressed formats stored without re-compressing)
  let filesOk = 0;
  await mapLimit(cat.files, 6, async (f) => {
    try {
      const { data, error } = await supabase.storage.from(f.bucket).download(f.name);
      if (error || !data) throw new Error(error?.message || 'download failed');
      const buf = new Uint8Array(await data.arrayBuffer());
      const safe = f.name.replace(/[<>:"|?*\\]/g, '_');
      entries[`${root}/files/${f.bucket}/${safe}`] = /\.(jpe?g|png|webp|gif|pdf|zip|mp4|heic)$/i.test(f.name) ? [buf, { level: 0 }] : buf;
      filesOk++;
    } catch (e) {
      errors.push(`File ${f.bucket}/${f.name}: ${e.message || e}`);
    }
  });

  // 3. manifest + readme
  const rowsTotal = Object.values(counts).filter((n) => typeof n === 'number' && n > 0).reduce((s, n) => s + n, 0);
  entries[`${root}/manifest.json`] = strToU8(
    JSON.stringify(
      {
        app: 'MyTeams CRM',
        kind: 'automatic backup (every 15 days)',
        created_at: started.toISOString(),
        finished_at: new Date().toISOString(),
        created_by: cfg.email,
        tables: counts,
        total_rows: rowsTotal,
        files: { expected: cat.files.length, saved: filesOk },
        errors,
      },
      null,
      2,
    ),
  );
  entries[`${root}/README.txt`] = strToU8(
    [
      'MyTeams CRM - Full Backup (automatic)',
      `Created: ${started.toLocaleString('en-IN')} by ${cfg.email}`,
      '',
      `Tables: ${cat.tables.length}   Rows: ${rowsTotal.toLocaleString('en-IN')}   Files: ${filesOk} of ${cat.files.length}`,
      errors.length ? `Problems: ${errors.length} (listed in manifest.json)` : 'Problems: none',
      '',
      'What is inside',
      '  data/MyTeams_All_Data.xlsx  - every table as a sheet (raw data), easy to open in Excel',
      '  data/json/<table>.json      - exact copy of every row, used to restore data',
      '  files/<bucket>/...          - all uploaded files (bills, product images, receipts, photos)',
      '  manifest.json               - row count of each table and any problems',
    ].join('\r\n'),
  );

  // write everything into the dated folder; it gets its real name only when complete,
  // so a half-written backup never looks finished
  const folder = path.join(DIR, folderName);
  const tmp = `${folder} (in progress)`;
  fs.rmSync(tmp, { recursive: true, force: true });
  let bytes = 0;
  for (const [key, value] of Object.entries(entries)) {
    const buf = Array.isArray(value) ? value[0] : value;
    const out = path.join(tmp, ...key.slice(root.length + 1).split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
    bytes += buf.length;
  }
  fs.renameSync(tmp, folder);

  // second copy on Google Drive
  const driveDir = cfg.driveFolder === undefined ? DEFAULT_DRIVE : String(cfg.driveFolder || '');
  let driveNote = '';
  if (driveDir) {
    try {
      if (!fs.existsSync(path.parse(driveDir).root)) throw new Error(`${path.parse(driveDir).root} not found — is Google Drive running and signed in?`);
      fs.mkdirSync(driveDir, { recursive: true });
      const dest = path.join(driveDir, folderName);
      const destTmp = `${dest} (in progress)`;
      fs.rmSync(destTmp, { recursive: true, force: true });
      fs.cpSync(folder, destTmp, { recursive: true });
      fs.renameSync(destTmp, dest);
      driveNote = ` Copied to Google Drive: ${dest}.`;
    } catch (e) {
      errors.push(`Google Drive copy: ${e.message || e}`);
      driveNote = ' Google Drive copy FAILED (the backup on this computer is fine).';
    }
  }

  await supabase.auth.signOut().catch(() => {});
  log(
    `Backup saved: ${folderName} (${mb(bytes)}) — ${cat.tables.length} tables, ${rowsTotal} rows, ` +
      `${filesOk} of ${cat.files.length} files${errors.length ? `, ${errors.length} problem(s): ${errors.slice(0, 5).join(' | ')}` : ''}.${driveNote}`,
  );
  if (errors.length) {
    popup('MyTeams backup — some parts missing', `The backup was saved, but ${errors.length} part(s) could not be read.\n\nSee ${LOG}`);
  }
  try {
    fs.rmSync(FAILED_MARK, { force: true });
  } catch {
    /* ignore */
  }
}

main().catch((e) => {
  const msg = e?.message || String(e);
  log(`BACKUP FAILED: ${msg}`);
  try {
    fs.writeFileSync(FAILED_MARK, `${new Date().toLocaleString('en-IN')}\r\n${msg}\r\n`);
  } catch {
    /* ignore */
  }
  popup('MyTeams backup FAILED', `The automatic MyTeams backup did not complete:\n\n${msg}\n\nDetails: ${LOG}`);
  process.exitCode = 1;
});
