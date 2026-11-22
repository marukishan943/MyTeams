import React, { useEffect, useMemo, useState } from 'react';
import { FileDown, Loader2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Expense, ExpensePayment } from '../../types/crm';

/* Expenses → Download Report: month + person (or all) + options → PDF statement with graphs and bills */

const inputCls = 'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const ALL = '__all__';

export const ExpenseReportModal: React.FC<{ isOpen: boolean; onClose: () => void; expenses: Expense[]; payments?: ExpensePayment[] }> = ({
  isOpen,
  onClose,
  expenses,
  payments = [],
}) => {
  const people = useMemo(() => {
    const m = new Map<string, string>();
    [...expenses, ...payments].forEach((e) => {
      const n = (e.staff_name || '').trim();
      if (n && !m.has(n.toLowerCase())) m.set(n.toLowerCase(), n);
    });
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [expenses]);

  // default month = latest month that has expenses
  const defaultMonth = useMemo(() => {
    const latest = expenses.reduce((mx, e) => (String(e.date) > mx ? String(e.date) : mx), '');
    return (latest || new Date().toISOString()).slice(0, 7);
  }, [expenses]);

  const [month, setMonth] = useState(defaultMonth);
  const [person, setPerson] = useState(ALL);
  const [status, setStatus] = useState<'all' | 'approved'>('all');
  const [includeBills, setIncludeBills] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setMonth(defaultMonth);
    setPerson(people.length === 1 ? people[0] : ALL);
    setError('');
  }, [isOpen, defaultMonth, people]);

  const [y, m] = month.split('-').map(Number);
  const names = person === ALL ? people : [person];
  const inMonth = expenses.filter((e) => String(e.date).startsWith(month) && names.some((n) => n.toLowerCase() === (e.staff_name || '').trim().toLowerCase()));
  const count = inMonth.filter((e) => status === 'all' || e.status === 'Approved').length;
  const billCount = inMonth.filter((e) => (status === 'all' || e.status === 'Approved') && ((e.attachments || []).length || e.receipt_url)).length;

  const download = async () => {
    setError('');
    setBusy('Preparing…');
    try {
      const { downloadExpenseReport } = await import('./expenseReport');
      const mon = new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short' }).toUpperCase();
      await downloadExpenseReport(
        {
          expenses,
          staffNames: names,
          y,
          m: m - 1,
          status,
          includeBills,
          payments,
          onProgress: (d, t) => setBusy(`Page ${Math.min(d + 1, t)} of ${t}…`),
        },
        person === ALL ? `EXPENSE ${mon} ${String(y).slice(2)} TEAM` : `EXPENSE ${mon} ${String(y).slice(2)} ${person.toUpperCase()}`
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={() => !busy && onClose()} title="Download Expense Report" maxWidth="md">
      <div className="space-y-3 text-xs">
        {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value || defaultMonth)} />
          </div>
          <div>
            <label className={labelCls}>Person</label>
            <select className={`${inputCls} cursor-pointer`} value={person} onChange={(e) => setPerson(e.target.value)}>
              {people.length > 1 && <option value={ALL}>All staff (team report)</option>}
              {people.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className={labelCls}>Claims</label>
          <div className="flex gap-4">
            {(
              [
                ['all', 'All claims'],
                ['approved', 'Approved only'],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={status === v} onChange={() => setStatus(v)} /> {l}
              </label>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={includeBills} onChange={(e) => setIncludeBills(e.target.checked)} className="accent-[#1a237e]" />
          Include bill photos (8 per page, labelled with the expense ID)
        </label>
        <div className="rounded-lg bg-gray-50 border border-gray-200 p-2.5 text-gray-600">
          <b className="text-gray-800">{count}</b> claim{count === 1 ? '' : 's'} · <b className="text-gray-800">{billCount}</b> with bills
          {person === ALL && people.length > 1 && <> · team summary + one statement per person</>}
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
          <button type="button" disabled={!!busy} onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            disabled={!!busy || (count === 0 && !payments.some((p) => p.date.startsWith(month)))}
            onClick={download}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
            {busy || 'Download PDF'}
          </button>
        </div>
      </div>
    </Modal>
  );
};
