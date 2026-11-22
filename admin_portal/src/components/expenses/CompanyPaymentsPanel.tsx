import React, { useMemo, useState } from 'react';
import { Wallet, Plus, Pencil, Trash2, ChevronDown, ChevronUp, ArrowDownLeft, ArrowUpRight, CheckCircle2, Info } from 'lucide-react';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import type { Expense, ExpensePayment } from '../../types/crm';
import { expensePaymentsService, SETUP_MESSAGE, staffBalance } from '../../services/expensePaymentsService';

/* Expenses → money paid by the company to staff (advances / settlements) and each person's balance.
 * Balance = received from company − claims (approved + pending; rejected ignored)
 *   > 0  advance still with the staff member      < 0  company has to pay the staff member
 */

const inr = (v: number) => `₹${Math.round(Math.abs(v)).toLocaleString('en-IN')}`;
const inputCls = 'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const TYPES: ExpensePayment['type'][] = ['Advance', 'Settlement', 'Other'];
const MODES: ExpensePayment['mode'][] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'];

interface Draft {
  id?: string;
  staff_name: string;
  date: string;
  amount: string;
  type: ExpensePayment['type'];
  mode: ExpensePayment['mode'];
  reference: string;
  note: string;
}

export const CompanyPaymentsPanel: React.FC<{
  expenses: Expense[];
  payments: ExpensePayment[] | null;
  canManage: boolean;
  staffList: string[];
  currentUserName: string;
  onChanged: () => void;
}> = ({ expenses, payments, canManage, staffList, currentUserName, onChanged }) => {
  const [showList, setShowList] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const names = useMemo(() => {
    const m = new Map<string, string>();
    [...expenses.map((e) => e.staff_name), ...(payments || []).map((p) => p.staff_name)].forEach((n) => {
      const t = (n || '').trim();
      if (t && !m.has(t.toLowerCase())) m.set(t.toLowerCase(), t);
    });
    return [...m.values()];
  }, [expenses, payments]);

  const balances = useMemo(
    () =>
      names
        .map((n) => staffBalance(n, expenses, payments || []))
        .filter((b) => b.received || b.expenses)
        .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)),
    [names, expenses, payments]
  );

  const totals = balances.reduce(
    (t, b) => ({ received: t.received + b.received, expenses: t.expenses + b.expenses, withStaff: t.withStaff + Math.max(0, b.balance), toPay: t.toPay + Math.max(0, -b.balance) }),
    { received: 0, expenses: 0, withStaff: 0, toPay: 0 }
  );

  const openNew = (staff = '', suggest = 0) => {
    setError('');
    setDraft({
      staff_name: staff || (names.length === 1 ? names[0] : ''),
      date: new Date().toISOString().slice(0, 10),
      amount: suggest > 0 ? String(Math.round(suggest)) : '',
      type: suggest > 0 ? 'Settlement' : 'Advance',
      mode: 'UPI',
      reference: '',
      note: '',
    });
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.staff_name.trim()) return setError('Please select the staff member.');
    if (!(Number(draft.amount) > 0)) return setError('Amount must be greater than 0.');
    if (!draft.date) return setError('Date is required.');
    setBusy(true);
    setError('');
    try {
      await expensePaymentsService.save({ ...draft, amount: Number(draft.amount), created_by: currentUserName });
      setDraft(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: ExpensePayment) => {
    if (!(await confirmDialog(`Delete the ${p.type.toLowerCase()} of ${inr(p.amount)} to ${p.staff_name} on ${p.date}?`))) return;
    try {
      await expensePaymentsService.remove(p.id);
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  if (payments === null) {
    return canManage ? (
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{SETUP_MESSAGE}</span>
      </div>
    ) : null;
  }

  const staffChoices = [...new Set([...staffList, ...names])].filter(Boolean).sort((a, b) => a.localeCompare(b));

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[#3949ab]" />
          <h3 className="text-sm font-bold text-gray-900">Company Payments &amp; Balance</h3>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-600">
          <span>Received <b className="text-gray-900">{inr(totals.received)}</b></span>
          <span>Claims <b className="text-gray-900">{inr(totals.expenses)}</b></span>
          <span className="text-emerald-700">Advance with staff <b>{inr(totals.withStaff)}</b></span>
          <span className="text-rose-700">Company to pay <b>{inr(totals.toPay)}</b></span>
          {canManage && (
            <button
              type="button"
              onClick={() => openNew()}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-md font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Payment
            </button>
          )}
        </div>
      </div>

      {/* one card per person */}
      <div className="p-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {balances.length === 0 && <div className="text-xs text-gray-400 px-1 py-2">No expenses or payments yet.</div>}
        {balances.map((b) => {
          const owes = b.balance < -0.5;
          const holds = b.balance > 0.5;
          return (
            <div key={b.name} className={`rounded-lg border p-3 text-xs ${owes ? 'border-rose-200 bg-rose-50/40' : holds ? 'border-emerald-200 bg-emerald-50/40' : 'border-gray-200'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-gray-900 truncate">{b.name}</span>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openNew(b.name, owes ? -b.balance : 0)}
                    className="text-[11px] font-semibold text-[#1a237e] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {owes ? `Pay ${inr(b.balance)}` : '+ Payment'}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-2 text-gray-600">
                <span className="flex items-center gap-1"><ArrowDownLeft className="w-3 h-3 text-emerald-600" /> Received</span>
                <span className="text-right font-semibold text-gray-800">{inr(b.received)}</span>
                <span className="flex items-center gap-1"><ArrowUpRight className="w-3 h-3 text-rose-600" /> Claims</span>
                <span className="text-right font-semibold text-gray-800">{inr(b.expenses)}</span>
                {b.pending > 0 && (
                  <>
                    <span className="pl-4 text-[10px] text-amber-700">of which pending</span>
                    <span className="text-right text-[10px] text-amber-700">{inr(b.pending)}</span>
                  </>
                )}
              </div>
              <div className={`mt-2 pt-2 border-t flex items-center justify-between font-bold ${owes ? 'border-rose-200 text-rose-700' : holds ? 'border-emerald-200 text-emerald-700' : 'border-gray-200 text-gray-500'}`}>
                <span>{owes ? 'Company to pay' : holds ? 'Advance with staff' : 'Settled'}</span>
                <span className="text-sm flex items-center gap-1">{!owes && !holds && <CheckCircle2 className="w-3.5 h-3.5" />}{inr(b.balance)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* payments list */}
      <div className="border-t border-gray-100">
        <button
          type="button"
          onClick={() => setShowList((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
        >
          <span>Payments from company ({(payments || []).length})</span>
          {showList ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {showList && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-4 py-2 text-left">Date</th>
                  <th className="px-4 py-2 text-left">Staff</th>
                  <th className="px-4 py-2 text-left">Type</th>
                  <th className="px-4 py-2 text-left">Mode</th>
                  <th className="px-4 py-2 text-left">Reference / Note</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  {canManage && <th className="w-16" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(payments || []).length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-gray-400 py-6">No payments recorded yet</td>
                  </tr>
                )}
                {(payments || []).map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50/60">
                    <td className="px-4 py-2 whitespace-nowrap">{new Date(`${p.date}T00:00:00`).toLocaleDateString('en-GB')}</td>
                    <td className="px-4 py-2 font-semibold text-gray-800">{p.staff_name}</td>
                    <td className="px-4 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${p.type === 'Advance' ? 'bg-blue-50 text-blue-700' : p.type === 'Settlement' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>
                        {p.type}
                      </span>
                    </td>
                    <td className="px-4 py-2">{p.mode}</td>
                    <td className="px-4 py-2 text-gray-600 max-w-xs truncate">{[p.reference, p.note].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="px-4 py-2 text-right font-bold text-gray-900">{inr(p.amount)}</td>
                    {canManage && (
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          title="Edit"
                          onClick={() => {
                            setError('');
                            setDraft({ id: p.id, staff_name: p.staff_name, date: p.date, amount: String(p.amount), type: p.type, mode: p.mode, reference: p.reference || '', note: p.note || '' });
                          }}
                          className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" title="Delete" onClick={() => remove(p)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal isOpen={!!draft} onClose={() => !busy && setDraft(null)} title={draft?.id ? 'Edit Company Payment' : 'Add Company Payment'} maxWidth="md">
        {draft && (
          <div className="space-y-3 text-xs">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{error}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className={labelCls}>Staff <span className="text-rose-500">*</span></label>
                <select className={`${inputCls} cursor-pointer`} value={draft.staff_name} onChange={(e) => setDraft({ ...draft, staff_name: e.target.value })}>
                  <option value="">Please Select</option>
                  {staffChoices.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Date <span className="text-rose-500">*</span></label>
                <input type="date" className={inputCls} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>Amount (₹) <span className="text-rose-500">*</span></label>
                <input type="number" min="0" step="any" className={inputCls} value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>Type</label>
                <select className={`${inputCls} cursor-pointer`} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as Draft['type'] })}>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>{t === 'Advance' ? 'Advance (before expenses)' : t === 'Settlement' ? 'Settlement (pay back claims)' : 'Other'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Mode</label>
                <select className={`${inputCls} cursor-pointer`} value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Draft['mode'] })}>
                  {MODES.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Reference (UTR / cheque no.)</label>
                <input className={inputCls} value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
              </div>
              <div className="col-span-2">
                <label className={labelCls}>Note</label>
                <textarea rows={2} className={`${inputCls} h-auto py-2`} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
              </div>
            </div>
            {draft.staff_name && (() => {
              const b = staffBalance(draft.staff_name, expenses, (payments || []).filter((p) => p.id !== draft.id));
              const after = b.balance + (Number(draft.amount) || 0);
              return (
                <div className="rounded-lg bg-gray-50 border border-gray-200 p-2.5 text-gray-600">
                  Now: <b className={b.balance < 0 ? 'text-rose-700' : 'text-emerald-700'}>{b.balance < 0 ? `company to pay ${inr(b.balance)}` : `advance ${inr(b.balance)}`}</b>
                  {' → '}after this payment: <b className={after < 0 ? 'text-rose-700' : 'text-emerald-700'}>{Math.abs(after) < 0.5 ? 'settled' : after < 0 ? `company to pay ${inr(after)}` : `advance ${inr(after)}`}</b>
                </div>
              );
            })()}
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" disabled={busy} onClick={() => setDraft(null)} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={save} className="px-5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50">
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
