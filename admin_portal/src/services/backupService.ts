import { zipSync, strToU8 } from 'fflate';
import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';
import { buildExcelFiles, EXCEL_TABLES, type TableData } from './backupExcel';

/**
 * One-click full backup (Admin only): every table in the database from the first record until now,
 * plus every uploaded file, packed into one ZIP:
 *
 *   MyTeams_Backup_<date>/README.txt
 *   MyTeams_Backup_<date>/manifest.json            counts, errors, who / when
 *   MyTeams_Backup_<date>/data/json/<table>.json   exact rows (for restoring)
 *   MyTeams_Backup_<date>/data/MyTeams_All_Data.xlsx   one sheet per table (for reading)
 *   MyTeams_Backup_<date>/excel/<Leads, Customers, Invoices …>.xlsx   readable Excel file per area (names, not ids)
 *   MyTeams_Backup_<date>/files/<bucket>/<path>    bills, product images, expense receipts, visit photos …
 */

export interface BackupProgress {
  step: string;
  done: number;
  total: number;
}

interface Catalog {
  tables: { name: string; rows: number }[];
  files: { bucket: string; name: string; size: number }[];
  generated_at: string;
}

export interface BackupResult {
  fileName: string;
  sizeBytes: number;
  tables: number;
  rows: number;
  files: number;
  errors: string[];
  /** readable Excel files in the ZIP (Leads.xlsx, Invoices.xlsx …) */
  excelFiles?: number;
}

const PAGE = 1000;
const LAST_KEY = 'myteams_last_backup';

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** reads every row of a table, 1000 at a time (stable order by id when the table has one) */
async function readTable(table: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let ordered = true;
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select('*').range(from, from + PAGE - 1);
    if (ordered) q = q.order('id', { ascending: true });
    let { data, error } = await q;
    if (error && ordered && from === 0) {
      // table without an "id" column
      ordered = false;
      ({ data, error } = await supabase.from(table).select('*').range(from, from + PAGE - 1));
    }
    if (error) throw new Error(error.message);
    rows.push(...((data as Record<string, unknown>[]) || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Excel cells hold up to 32,767 characters; objects become JSON text */
function toSheetRows(rows: Record<string, unknown>[]) {
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    Object.entries(r).forEach(([k, v]) => {
      let val: unknown = v;
      if (v !== null && typeof v === 'object') val = JSON.stringify(v);
      if (typeof val === 'string' && val.length > 32000) val = `${val.slice(0, 32000)}… (full value in data/json)`;
      o[k] = val;
    });
    return o;
  });
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    })
  );
}

export const backupService = {
  lastBackup(): { at: string; by: string; file: string } | null {
    try {
      return JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    } catch {
      return null;
    }
  },

  async catalog(): Promise<Catalog> {
    const { data, error } = await supabase.rpc('backup_catalog');
    if (error) {
      if (/function .*backup_catalog|Could not find the function/i.test(error.message))
        throw new Error('Backup is not set up yet. Run supabase_schema_backup.sql in Supabase → SQL Editor.');
      throw new Error(error.message);
    }
    return data as Catalog;
  },

  async createBackup(userName: string, onProgress: (p: BackupProgress) => void): Promise<BackupResult> {
    const started = new Date();
    const root = `MyTeams_Backup_${stamp(started)}`;
    const errors: string[] = [];
    const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};

    onProgress({ step: 'Preparing list of tables and files…', done: 0, total: 1 });
    const cat = await this.catalog();
    const total = cat.tables.length + cat.files.length + 2;
    let done = 0;

    // 1. every table
    const wb = XLSX.utils.book_new();
    const usedSheetNames = new Set<string>();
    const counts: Record<string, number> = {};
    const tableData: TableData = {}; // the tables the readable Excel files are built from
    for (const t of cat.tables) {
      onProgress({ step: `Reading table "${t.name}"…`, done, total });
      try {
        const rows = await readTable(t.name);
        counts[t.name] = rows.length;
        if ((EXCEL_TABLES as readonly string[]).includes(t.name)) tableData[t.name] = rows;
        entries[`${root}/data/json/${t.name}.json`] = strToU8(JSON.stringify(rows, null, 1));
        let sheet = t.name.slice(0, 31);
        for (let n = 2; usedSheetNames.has(sheet); n++) sheet = `${t.name.slice(0, 28)}_${n}`;
        usedSheetNames.add(sheet);
        const ws = rows.length ? XLSX.utils.json_to_sheet(toSheetRows(rows)) : XLSX.utils.aoa_to_sheet([['(no rows)']]);
        XLSX.utils.book_append_sheet(wb, ws, sheet);
      } catch (e) {
        counts[t.name] = -1;
        errors.push(`Table ${t.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      done++;
    }

    onProgress({ step: 'Creating Excel workbook…', done, total });
    try {
      const xlsx = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      entries[`${root}/data/MyTeams_All_Data.xlsx`] = [new Uint8Array(xlsx), { level: 0 }];
    } catch (e) {
      errors.push(`Excel workbook: ${e instanceof Error ? e.message : String(e)}`);
    }
    done++;

    // readable Excel files (Leads, Customers, Proforma Invoices, Invoices, Payments, Products & Stock, Purchase, Expenses …)
    let excelCount = 0;
    try {
      buildExcelFiles(tableData).forEach((f) => {
        entries[`${root}/excel/${f.name}`] = [f.data, { level: 0 }];
        excelCount++;
      });
    } catch (e) {
      errors.push(`Excel files: ${e instanceof Error ? e.message : String(e)}`);
    }

    // 2. every uploaded file (already compressed formats are stored without re-compressing)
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
        errors.push(`File ${f.bucket}/${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      done++;
      onProgress({ step: `Downloading files (${filesOk} of ${cat.files.length})…`, done, total });
    });

    // 3. manifest + readme
    const rowsTotal = Object.values(counts).filter((n) => n > 0).reduce((s, n) => s + n, 0);
    const manifest = {
      app: 'MyTeams CRM',
      created_at: started.toISOString(),
      finished_at: new Date().toISOString(),
      created_by: userName,
      tables: counts,
      total_rows: rowsTotal,
      files: { expected: cat.files.length, saved: filesOk },
      errors,
    };
    entries[`${root}/manifest.json`] = strToU8(JSON.stringify(manifest, null, 2));
    entries[`${root}/README.txt`] = strToU8(
      [
        'MyTeams CRM - Full Backup',
        `Created: ${started.toLocaleString('en-IN')} by ${userName}`,
        '',
        `Tables: ${cat.tables.length}   Rows: ${rowsTotal.toLocaleString('en-IN')}   Files: ${filesOk} of ${cat.files.length}`,
        errors.length ? `Problems: ${errors.length} (listed in manifest.json)` : 'Problems: none',
        '',
        'What is inside',
        `  excel/*.xlsx                - ${excelCount} readable Excel files: Leads, Customers, Proforma Invoices, Invoices, Payments, Products & Stock, Purchase, Expenses, Tasks, Users`,
        '  data/MyTeams_All_Data.xlsx  - every table as a sheet (raw data), easy to open in Excel',
        '  data/json/<table>.json      - exact copy of every row, used to restore data',
        '  files/<bucket>/...          - all uploaded files (bills, product images, receipts, photos)',
        '  manifest.json               - row count of each table and any problems',
        '',
        'Keep this ZIP in a safe place (Google Drive / pen drive / email to yourself).',
      ].join('\r\n')
    );

    onProgress({ step: 'Creating ZIP file…', done: total - 1, total });
    const zipped = zipSync(entries, { level: 6 });
    const fileName = `${root}.zip`;
    downloadZip(zipped, fileName);
    rememberBackup(userName, fileName);
    onProgress({ step: 'Done', done: total, total });
    return { fileName, sizeBytes: zipped.length, tables: cat.tables.length, rows: rowsTotal, files: filesOk, errors, excelFiles: excelCount };
  },

  /**
   * Only the readable Excel files (Leads, Customers, Proforma Invoices, Invoices, Payments, Products & Stock, Purchase,
   * Expenses, Tasks, Users) in a small ZIP: quick, no uploaded files, no raw JSON.
   */
  async createExcelExport(userName: string, onProgress: (p: BackupProgress) => void): Promise<BackupResult> {
    const started = new Date();
    const root = `MyTeams_Excel_${stamp(started)}`;
    const errors: string[] = [];
    const tableData: TableData = {};
    const total = EXCEL_TABLES.length + 2;
    let done = 0;
    let rowsTotal = 0;

    for (const name of EXCEL_TABLES) {
      onProgress({ step: `Reading "${name}"…`, done, total });
      try {
        tableData[name] = await readTable(name);
        rowsTotal += tableData[name].length;
      } catch (e) {
        // a table this company does not have (e.g. tasks) is simply left out
        if (!/does not exist|schema cache|Could not find the table/i.test(e instanceof Error ? e.message : String(e))) {
          errors.push(`Table ${name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      done++;
    }

    onProgress({ step: 'Creating Excel files…', done, total });
    const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
    let count = 0;
    try {
      buildExcelFiles(tableData).forEach((f) => {
        entries[`${root}/${f.name}`] = [f.data, { level: 0 }];
        count++;
      });
    } catch (e) {
      errors.push(`Excel files: ${e instanceof Error ? e.message : String(e)}`);
    }
    entries[`${root}/README.txt`] = strToU8(
      [
        'MyTeams CRM - Excel export',
        `Created: ${started.toLocaleString('en-IN')} by ${userName}`,
        '',
        `${count} Excel files, ${rowsTotal.toLocaleString('en-IN')} rows read.`,
        errors.length ? `Problems: ${errors.join(' | ')}` : 'Problems: none',
        '',
        'This is a copy to read in Excel. For a full backup (with uploaded files and restore data) use "Download Full Backup".',
      ].join('\r\n')
    );
    done++;

    onProgress({ step: 'Creating ZIP file…', done, total });
    const zipped = zipSync(entries, { level: 6 });
    const fileName = `${root}.zip`;
    downloadZip(zipped, fileName);
    rememberBackup(userName, fileName);
    onProgress({ step: 'Done', done: total, total });
    return { fileName, sizeBytes: zipped.length, tables: Object.keys(tableData).length, rows: rowsTotal, files: 0, errors, excelFiles: count };
  },
};

function downloadZip(zipped: Uint8Array, fileName: string) {
  const blob = new Blob([zipped as BlobPart], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function rememberBackup(userName: string, fileName: string) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ at: new Date().toISOString(), by: userName, file: fileName }));
  } catch {
    /* ignore */
  }
}
