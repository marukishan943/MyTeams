import React, { useEffect, useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Expense, ExpensePayment } from '../../types/crm';
import { claimValue, staffBalance } from '../../services/expensePaymentsService';

/*
 * Tally-style ledger of a staff member's expense account.
 *   Debit  (Dr) = money the company paid to the staff member (advance / settlement)
 *   Credit (Cr) = expense claims the company owes the staff member
 *   Balance Dr  = advance still with the staff member · Balance Cr = company has to pay
 * Same rule as the balances on the Expenses screen and in the expense PDF.
 */

const ALL = '__all__';
const inputCls =
  'h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const norm = (s?: string | null) => String(s || '').trim().toLowerCase();
const money = (n: number) => (n ? Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const drcr = (n: number) => (Math.abs(n) < 0.005 ? 'Nil' : `${money(n)} ${n > 0 ? 'Dr' : 'Cr'}`);
const day = (d: string) => {
  const [y, m, dd] = String(d).slice(0, 10).split('-');
  return y && m && dd ? `${dd}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]}-${y.slice(2)}` : String(d);
};
const todayLocal = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};
/** financial year start (1 April) of a date */
const fyStart = (d: string) => {
  const [y, m] = d.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
};

interface Row {
  date: string;
  particulars: string;
  detail: string;
  vchType: string;
  vchNo: string;
  debit: number;
  credit: number;
  balance: number;
  pending?: boolean;
}

interface Ledger {
  name: string;
  opening: number;
  rows: Row[];
  debit: number;
  credit: number;
  closing: number;
}

function buildLedger(name: string, expenses: Expense[], payments: ExpensePayment[], from: string, to: string, includePending: boolean): Ledger {
  const exp = includePending ? expenses : expenses.filter((e) => e.status !== 'Pending');
  const opening = staffBalance(name, exp, payments, from).balance;
  const inPeriod = (d: string) => String(d).slice(0, 10) >= from && String(d).slice(0, 10) <= to;
  type Entry = { date: string; created: string; row: Omit<Row, 'balance'> };
  const entries: Entry[] = [];
  payments
    .filter((p) => norm(p.staff_name) === norm(name) && inPeriod(p.date))
    .forEach((p) =>
      entries.push({
        date: String(p.date).slice(0, 10),
        created: p.created_at || '',
        row: {
          date: String(p.date).slice(0, 10),
          particulars: `By ${p.mode || 'Cash'}`,
          detail: [p.type, p.reference ? `Ref ${p.reference}` : '', p.note].filter(Boolean).join(' · '),
          vchType: 'Payment',
          vchNo: '',
          debit: Number(p.amount) || 0,
          credit: 0,
        },
      })
    );
  exp
    .filter((e) => norm(e.staff_name) === norm(name) && inPeriod(e.date) && e.status !== 'Rejected')
    .forEach((e) => {
      const v = claimValue(e);
      if (!v) return;
      entries.push({
        date: String(e.date).slice(0, 10),
        created: e.created_at || '',
        row: {
          date: String(e.date).slice(0, 10),
          particulars: `To ${e.category || 'Other'} Expenses`,
          detail: [e.note, e.status === 'Pending' ? 'Pending approval' : e.approved_amount != null && Number(e.approved_amount) !== Number(e.amount) ? `Claimed ${money(Number(e.amount))}` : '']
            .filter(Boolean)
            .join(' · '),
          vchType: 'Expense Claim',
          vchNo: String(e.expense_number || ''),
          debit: 0,
          credit: v,
          pending: e.status === 'Pending',
        },
      });
    });
  entries.sort((a, b) => (a.date === b.date ? a.created.localeCompare(b.created) : a.date.localeCompare(b.date)));
  let bal = opening;
  const rows = entries.map(({ row }) => {
    bal += row.debit - row.credit;
    return { ...row, balance: bal };
  });
  const debit = rows.reduce((s, r) => s + r.debit, 0);
  const credit = rows.reduce((s, r) => s + r.credit, 0);
  return { name, opening, rows, debit, credit, closing: opening + debit - credit };
}

/* ───────────── PDF ───────────── */
const PDF_CSS = `
.lg h1{font-size:18px;margin:0;color:#1a237e}
.lg .sub{color:#475569;margin-top:2px}
.lg table{width:100%;border-collapse:collapse;margin-top:12px;font-size:10.5px}
.lg th{background:#1a237e;color:#fff;padding:6px 6px;text-align:left;font-weight:700}
.lg td{padding:5px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top}
.lg .r{text-align:right;white-space:nowrap}
.lg .muted{color:#64748b;font-size:9.5px}
.lg .ob td{background:#f1f5f9;font-weight:700}
.lg .tot td{border-top:2px solid #1a237e;font-weight:800}
.lg .cl td{background:#eef2ff;font-weight:800}
.lg .pend td{color:#92400e}
.lg .note{margin-top:14px;color:#475569;font-size:10px}
`;

async function downloadLedgerPdf(ledgers: Ledger[], from: string, to: string, company: string, fileName: string) {
  const { savePagesAsPdf, esc } = await import('../dashboard/performanceReport');
  const head = (title: string) =>
    `<div class="hd"><div><h1>${esc(company || 'MyTeams')}</h1><div class="sub">${esc(title)}</div></div>
     <div style="text-align:right"><b>Ledger Account</b><div class="sub">${esc(day(from))} to ${esc(day(to))}</div></div></div>`;
  const pages: string[] = [];
  if (ledgers.length > 1) {
    pages.push(`<div class="rp lg">${head('Group Summary · Staff Expense Accounts')}
      <table><thead><tr><th>Particulars</th><th class="r">Opening</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Closing</th></tr></thead><tbody>
      ${ledgers
        .map((l) => `<tr><td>${esc(l.name)}</td><td class="r">${esc(drcr(l.opening))}</td><td class="r">${esc(money(l.debit))}</td><td class="r">${esc(money(l.credit))}</td><td class="r">${esc(drcr(l.closing))}</td></tr>`)
        .join('')}
      <tr class="tot"><td>Grand Total</td><td class="r">${esc(drcr(ledgers.reduce((s, l) => s + l.opening, 0)))}</td><td class="r">${esc(money(ledgers.reduce((s, l) => s + l.debit, 0)))}</td><td class="r">${esc(money(ledgers.reduce((s, l) => s + l.credit, 0)))}</td><td class="r">${esc(drcr(ledgers.reduce((s, l) => s + l.closing, 0)))}</td></tr>
      </tbody></table>
      <div class="note">Dr = advance still with the staff member · Cr = company has to pay the staff member.</div></div>`);
  }
  ledgers.forEach((l) => {
    pages.push(`<div class="rp lg">${head(`${l.name} · Expense Account`)}
      <table><thead><tr><th style="width:62px">Date</th><th>Particulars</th><th style="width:80px">Vch Type</th><th style="width:52px">Vch No.</th><th class="r" style="width:78px">Debit</th><th class="r" style="width:78px">Credit</th><th class="r" style="width:92px">Balance</th></tr></thead><tbody>
      <tr class="ob"><td>${esc(day(from))}</td><td>Opening Balance</td><td></td><td></td><td class="r">${l.opening > 0 ? esc(money(l.opening)) : ''}</td><td class="r">${l.opening < 0 ? esc(money(l.opening)) : ''}</td><td class="r">${esc(drcr(l.opening))}</td></tr>
      ${l.rows
        .map(
          (r) => `<tr class="${r.pending ? 'pend' : ''}"><td>${esc(day(r.date))}</td><td>${esc(r.particulars)}${r.detail ? `<div class="muted">${esc(r.detail)}</div>` : ''}</td><td>${esc(r.vchType)}</td><td>${esc(r.vchNo)}</td><td class="r">${esc(money(r.debit))}</td><td class="r">${esc(money(r.credit))}</td><td class="r">${esc(drcr(r.balance))}</td></tr>`
        )
        .join('')}
      <tr class="tot"><td></td><td>Current Total</td><td></td><td></td><td class="r">${esc(money(l.debit))}</td><td class="r">${esc(money(l.credit))}</td><td></td></tr>
      <tr class="cl"><td></td><td>Closing Balance</td><td></td><td></td><td class="r">${l.closing > 0 ? esc(money(l.closing)) : ''}</td><td class="r">${l.closing < 0 ? esc(money(l.closing)) : ''}</td><td class="r">${esc(drcr(l.closing))}</td></tr>
      </tbody></table>
      <div class="note">${l.closing > 0.005 ? `${esc(l.name)} holds an advance of ₹${esc(money(l.closing))}.` : l.closing < -0.005 ? `Company has to pay ₹${esc(money(l.closing))} to ${esc(l.name)}.` : 'Account settled.'}
      Dr = paid to staff (advance / settlement) · Cr = expense claims${l.rows.some((r) => r.pending) ? ' · brown rows are waiting for approval' : ''}.</div></div>`);
  });
  await savePagesAsPdf(pages, fileName, { extraCss: PDF_CSS, imageWaitMs: 300 });
}

async function downloadLedgerXlsx(ledgers: Ledger[], from: string, to: string, fileName: string) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  if (ledgers.length > 1) {
    const sum = [
      ['Group Summary', `${day(from)} to ${day(to)}`],
      [],
      ['Staff', 'Opening', 'Debit', 'Credit', 'Closing'],
      ...ledgers.map((l) => [l.name, drcr(l.opening), l.debit, l.credit, drcr(l.closing)]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), 'Summary');
  }
  ledgers.forEach((l) => {
    const aoa: (string | number)[][] = [
      [`${l.name} · Expense Account`, `${day(from)} to ${day(to)}`],
      [],
      ['Date', 'Particulars', 'Details', 'Vch Type', 'Vch No.', 'Debit', 'Credit', 'Balance'],
      [day(from), 'Opening Balance', '', '', '', l.opening > 0 ? l.opening : '', l.opening < 0 ? -l.opening : '', drcr(l.opening)],
      ...l.rows.map((r) => [day(r.date), r.particulars, r.detail, r.vchType, r.vchNo, r.debit || '', r.credit || '', drcr(r.balance)]),
      ['', 'Current Total', '', '', '', l.debit, l.credit, ''],
      ['', 'Closing Balance', '', '', '', l.closing > 0 ? l.closing : '', l.closing < 0 ? -l.closing : '', drcr(l.closing)],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 11 }, { wch: 24 }, { wch: 36 }, { wch: 14 }, { wch: 9 }, { wch: 12 }, { wch: 12 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, l.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Ledger');
  });
  XLSX.writeFile(wb, `${fileName}.xlsx`);
}

export const ExpenseLedger: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  expenses: Expense[];
  payments: ExpensePayment[];
  currentUserName?: string;
}> = ({ isOpen, onClose, expenses, payments, currentUserName = '' }) => {
  // people this user can see (the database already limits expenses / payments to own, team or all)
  const people = useMemo(() => {
    const m = new Map<string, string>();
    [...expenses, ...payments].forEach((x) => {
      const n = String(x.staff_name || '').trim();
      if (n && !m.has(n.toLowerCase())) m.set(n.toLowerCase(), n);
    });
    if (currentUserName.trim() && !m.has(currentUserName.trim().toLowerCase())) m.set(currentUserName.trim().toLowerCase(), currentUserName.trim());
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [expenses, payments, currentUserName]);

  const [person, setPerson] = useState('');
  const [from, setFrom] = useState(fyStart(todayLocal()));
  const [to, setTo] = useState(todayLocal());
  const [includePending, setIncludePending] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setPerson((p) => (p && (p === ALL || people.includes(p)) ? p : people.length > 1 ? ALL : people[0] || ''));
  }, [isOpen, people]);

  const names = person === ALL ? people : person ? [person] : [];
  const ledgers = useMemo(
    () => names.map((n) => buildLedger(n, expenses, payments, from, to, includePending)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [names.join('|'), expenses, payments, from, to, includePending]
  );
  const one = ledgers.length === 1 ? ledgers[0] : null;
  const company = (() => {
    try {
      const c = JSON.parse(localStorage.getItem('myteams_company_config') || '{}');
      return c.company_name || c.brand_name || '';
    } catch {
      return '';
    }
  })();
  const fileName = `LEDGER ${person === ALL ? 'ALL STAFF' : person.toUpperCase()} ${from} to ${to}`;

  const run = async (kind: 'pdf' | 'xlsx') => {
    setError('');
    setBusy(kind);
    try {
      if (kind === 'pdf') await downloadLedgerPdf(ledgers, from, to, company, fileName);
      else await downloadLedgerXlsx(ledgers, from, to, fileName);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const bad = from > to;

  return (
    <Modal isOpen={isOpen} onClose={() => !busy && onClose()} title="Expense Ledger" maxWidth="5xl">
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block font-semibold text-gray-700 mb-1">Ledger</label>
            <select className={`${inputCls} cursor-pointer min-w-[200px]`} value={person} onChange={(e) => setPerson(e.target.value)}>
              {people.length > 1 && <option value={ALL}>All staff (Group Summary)</option>}
              {people.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-gray-700 mb-1">From</label>
            <input type="date" className={inputCls} value={from} max={to} onChange={(e) => setFrom(e.target.value || fyStart(todayLocal()))} />
          </div>
          <div>
            <label className="block font-semibold text-gray-700 mb-1">To</label>
            <input type="date" className={inputCls} value={to} min={from} onChange={(e) => setTo(e.target.value || todayLocal())} />
          </div>
          <label className="flex items-center gap-1.5 h-9 cursor-pointer">
            <input type="checkbox" checked={includePending} onChange={(e) => setIncludePending(e.target.checked)} className="accent-[#1a237e]" />
            Include pending claims
          </label>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={!!busy || bad || !ledgers.length}
              onClick={() => run('xlsx')}
              className="inline-flex items-center gap-1.5 h-9 px-3 border border-emerald-600 text-emerald-700 rounded-lg font-semibold hover:bg-emerald-50 cursor-pointer disabled:opacity-50"
            >
              {busy === 'xlsx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />} Excel
            </button>
            <button
              type="button"
              disabled={!!busy || bad || !ledgers.length}
              onClick={() => run('pdf')}
              className="inline-flex items-center gap-1.5 h-9 px-3 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />} PDF
            </button>
          </div>
        </div>
        {error && <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}
        {bad && <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-800">"From" must be on or before "To".</div>}
        {!people.length && <div className="p-6 text-center text-gray-400">No expenses or company payments yet.</div>}

        {/* Group summary */}
        {!one && ledgers.length > 0 && (
          <div className="border border-gray-200 rounded-lg overflow-x-auto">
            <table className="w-full">
              <thead className="bg-[#1a237e] text-white">
                <tr>
                  <th className="px-3 py-2 text-left">Particulars</th>
                  <th className="px-3 py-2 text-right">Opening</th>
                  <th className="px-3 py-2 text-right">Debit</th>
                  <th className="px-3 py-2 text-right">Credit</th>
                  <th className="px-3 py-2 text-right">Closing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {ledgers.map((l) => (
                  <tr key={l.name} className="hover:bg-indigo-50/50 cursor-pointer" onClick={() => setPerson(l.name)} title="Open this ledger">
                    <td className="px-3 py-2 font-semibold text-[#1a237e] underline-offset-2 hover:underline">{l.name}</td>
                    <td className="px-3 py-2 text-right">{drcr(l.opening)}</td>
                    <td className="px-3 py-2 text-right">{money(l.debit)}</td>
                    <td className="px-3 py-2 text-right">{money(l.credit)}</td>
                    <td className={`px-3 py-2 text-right font-bold ${l.closing > 0.005 ? 'text-amber-700' : l.closing < -0.005 ? 'text-rose-700' : 'text-emerald-700'}`}>{drcr(l.closing)}</td>
                  </tr>
                ))}
                <tr className="font-extrabold border-t-2 border-[#1a237e]">
                  <td className="px-3 py-2">Grand Total</td>
                  <td className="px-3 py-2 text-right">{drcr(ledgers.reduce((s, l) => s + l.opening, 0))}</td>
                  <td className="px-3 py-2 text-right">{money(ledgers.reduce((s, l) => s + l.debit, 0))}</td>
                  <td className="px-3 py-2 text-right">{money(ledgers.reduce((s, l) => s + l.credit, 0))}</td>
                  <td className="px-3 py-2 text-right">{drcr(ledgers.reduce((s, l) => s + l.closing, 0))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* One ledger account */}
        {one && (
          <div className="border border-gray-200 rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex flex-wrap justify-between gap-2">
              <b className="text-sm text-gray-900">{one.name} · Expense Account</b>
              <span className="text-gray-500">
                {day(from)} to {day(to)}
              </span>
            </div>
            <div className="overflow-x-auto max-h-[55vh]">
              <table className="w-full">
                <thead className="bg-[#1a237e] text-white sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-left whitespace-nowrap">Date</th>
                    <th className="px-3 py-2 text-left">Particulars</th>
                    <th className="px-3 py-2 text-left whitespace-nowrap">Vch Type</th>
                    <th className="px-3 py-2 text-left whitespace-nowrap">Vch No.</th>
                    <th className="px-3 py-2 text-right">Debit</th>
                    <th className="px-3 py-2 text-right">Credit</th>
                    <th className="px-3 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  <tr className="bg-slate-100 font-bold">
                    <td className="px-3 py-2 whitespace-nowrap">{day(from)}</td>
                    <td className="px-3 py-2">Opening Balance</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right">{one.opening > 0 ? money(one.opening) : ''}</td>
                    <td className="px-3 py-2 text-right">{one.opening < 0 ? money(one.opening) : ''}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{drcr(one.opening)}</td>
                  </tr>
                  {one.rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                        No entries in this period.
                      </td>
                    </tr>
                  )}
                  {one.rows.map((r, i) => (
                    <tr key={i} className={r.pending ? 'text-amber-800 bg-amber-50/40' : 'hover:bg-gray-50'}>
                      <td className="px-3 py-1.5 whitespace-nowrap">{day(r.date)}</td>
                      <td className="px-3 py-1.5">
                        {r.particulars}
                        {r.detail && <div className="text-[10px] text-gray-500">{r.detail}</div>}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{r.vchType}</td>
                      <td className="px-3 py-1.5">{r.vchNo}</td>
                      <td className="px-3 py-1.5 text-right">{money(r.debit)}</td>
                      <td className="px-3 py-1.5 text-right">{money(r.credit)}</td>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">{drcr(r.balance)}</td>
                    </tr>
                  ))}
                  <tr className="font-bold border-t-2 border-[#1a237e]">
                    <td />
                    <td className="px-3 py-2">Current Total</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right">{money(one.debit)}</td>
                    <td className="px-3 py-2 text-right">{money(one.credit)}</td>
                    <td />
                  </tr>
                  <tr className="font-extrabold bg-indigo-50">
                    <td />
                    <td className="px-3 py-2">Closing Balance</td>
                    <td />
                    <td />
                    <td className="px-3 py-2 text-right">{one.closing > 0 ? money(one.closing) : ''}</td>
                    <td className="px-3 py-2 text-right">{one.closing < 0 ? money(one.closing) : ''}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{drcr(one.closing)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="px-3 py-2 border-t border-gray-200 bg-gray-50 text-gray-600">
              {one.closing > 0.005
                ? `${one.name} holds an advance of ₹${money(one.closing)}.`
                : one.closing < -0.005
                ? `Company has to pay ₹${money(one.closing)} to ${one.name}.`
                : 'Account settled.'}{' '}
              <span className="text-gray-400">Dr = paid to staff (advance / settlement) · Cr = expense claims (approved amount; pending at claimed amount).</span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
