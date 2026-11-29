import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Database, DownloadCloud, FileArchive, FileSpreadsheet, Loader2, ShieldCheck } from 'lucide-react';
import { backupService, type BackupProgress, type BackupResult } from '../../services/backupService';
import { useAuth } from '../../context/AuthContext';

const fmtSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Settings → Data Backup (Admin only): one click downloads everything as a ZIP. */
export const DataBackupPanel: React.FC = () => {
  const { user } = useAuth();
  const userName = user?.name || user?.email || 'Admin';
  const [info, setInfo] = useState<{ tables: number; files: number; filesSize: number } | null>(null);
  const [infoErr, setInfoErr] = useState('');
  const [last, setLast] = useState(() => backupService.lastBackup());
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [result, setResult] = useState<BackupResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    backupService
      .catalog()
      .then((c) => setInfo({ tables: c.tables.length, files: c.files.length, filesSize: c.files.reduce((s, f) => s + Number(f.size || 0), 0) }))
      .catch((e) => setInfoErr(e instanceof Error ? e.message : String(e)));
  }, []);

  // ask before closing the tab while a backup is running
  useEffect(() => {
    if (!running) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [running]);

  const start = async (mode: 'full' | 'excel' = 'full') => {
    setRunning(true);
    setError('');
    setResult(null);
    try {
      const r = mode === 'excel' ? await backupService.createExcelExport(userName, setProgress) : await backupService.createBackup(userName, setProgress);
      setResult(r);
      setLast(backupService.lastBackup());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const days = last ? Math.floor((Date.now() - new Date(last.at).getTime()) / 86400000) : null;
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="space-y-4">
      <h2 className="text-base font-bold text-gray-900">Data Backup</h2>

      <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-2xs space-y-5 text-xs">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#1a237e] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-gray-900">Download a full backup</div>
            <p className="text-gray-600 mt-1 leading-relaxed">
              One ZIP file with all your data from the very first record until now: leads, notes, customers, proforma invoices, invoices, payments,
              products and stock, purchase bills, vendors, expenses, visits, tasks, users, roles and all settings. It also has every uploaded file:
              bills, product images, expense receipts and photos.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
            <div className="text-gray-500">Tables</div>
            <div className="text-lg font-bold text-gray-900">{info ? info.tables : '…'}</div>
          </div>
          <div className="p-3 rounded-lg border border-gray-200 bg-gray-50">
            <div className="text-gray-500">Uploaded files</div>
            <div className="text-lg font-bold text-gray-900">{info ? `${info.files} (${fmtSize(info.filesSize)})` : '…'}</div>
          </div>
          <div className={`p-3 rounded-lg border ${days == null || days > 7 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="text-gray-500">Last backup on this computer</div>
            <div className={`text-sm font-bold ${days == null || days > 7 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {last ? `${new Date(last.at).toLocaleString('en-IN')}${days ? ` (${days} day${days > 1 ? 's' : ''} ago)` : ' (today)'}` : 'Never'}
            </div>
          </div>
        </div>
        {infoErr && <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-semibold">{infoErr}</div>}

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => start('full')}
            disabled={running || !!infoErr}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-sm font-bold shadow-xs cursor-pointer disabled:opacity-60"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <DownloadCloud className="w-4 h-4" />}
            {running ? 'Creating backup…' : 'Download Full Backup (ZIP)'}
          </button>
          <button
            onClick={() => start('excel')}
            disabled={running}
            title="Leads, Customers, Proforma Invoices, Invoices, Payments, Products & Stock, Purchase, Expenses, Tasks and Users as separate Excel files: quick, without the uploaded files"
            className="flex items-center gap-2 px-5 py-2.5 bg-white border border-[#1a237e] text-[#1a237e] hover:bg-blue-50 rounded-lg text-sm font-bold shadow-xs cursor-pointer disabled:opacity-60"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Download Excel Files (ZIP)
          </button>
          <span className="text-gray-500 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Only Admins can see this page. Keep the page open until the download starts.
          </span>
        </div>

        {running && progress && (
          <div className="space-y-1.5">
            <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
              <div className="h-full bg-[#1a237e] transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-gray-600">
              {progress.step} <span className="text-gray-400">({pct}%)</span>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> Backup failed: {error}
          </div>
        )}

        {result && (
          <div className={`p-3 rounded-lg border ${result.errors.length ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'} space-y-1`}>
            <div className={`font-bold flex items-center gap-2 ${result.errors.length ? 'text-amber-800' : 'text-emerald-800'}`}>
              {result.errors.length ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
              {result.fileName} downloaded ({fmtSize(result.sizeBytes)})
            </div>
            <div className="text-gray-700">
              {result.tables} tables · {result.rows.toLocaleString('en-IN')} rows · {result.files} files
              {result.excelFiles ? ` · ${result.excelFiles} Excel files` : ''}
            </div>
            {result.errors.length > 0 && (
              <ul className="list-disc pl-5 text-amber-800">
                {result.errors.slice(0, 8).map((e) => (
                  <li key={e}>{e}</li>
                ))}
                {result.errors.length > 8 && <li>…and {result.errors.length - 8} more (see manifest.json in the ZIP)</li>}
              </ul>
            )}
          </div>
        )}

        <div className="border-t border-gray-100 pt-4 text-gray-600 space-y-1">
          <div className="font-bold text-gray-800 flex items-center gap-1.5">
            <FileArchive className="w-4 h-4 text-[#1a237e]" /> Inside the ZIP
          </div>
          <div>
            <b>excel/</b>: a separate, readable Excel file for each area (names instead of codes): <b>Leads</b>, <b>Customers</b>,{' '}
            <b>Proforma Invoices</b>, <b>Invoices</b> (with items), <b>Payments</b>, <b>Products &amp; Stock</b>, <b>Purchase</b>, <b>Expenses</b>,{' '}
            <b>Tasks</b> and <b>Users</b>.
          </div>
          <div>
            <b>data/MyTeams_All_Data.xlsx</b>: every table as a sheet (raw data), to open in Excel.
          </div>
          <div>
            <b>data/json/</b>: an exact copy of every row, used to restore data.
          </div>
          <div>
            <b>files/</b>: all uploaded files. <b>manifest.json</b>: row count of each table.
          </div>
          <div>
            <b>Download Excel Files (ZIP)</b>: only the Excel files above in a small ZIP, quick and without the uploaded files.
          </div>
          <div className="text-amber-700 font-semibold pt-1">Tip: download a backup every week and keep it on Google Drive or a pen drive.</div>
        </div>
      </div>
    </div>
  );
};
