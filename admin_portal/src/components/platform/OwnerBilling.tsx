import React, { useCallback, useEffect, useState } from 'react';
import { Check, CreditCard, Loader2, Settings2, X } from 'lucide-react';
import { Modal } from '../common/Modal';
import { billingService, PERIODS, PAYMENT_MODES, fmtDay, periodLabel, rupees, todayLocal } from '../../services/billingService';
import type { BillingInvoice, BillingPeriod, PlatformBillingSettings, PlatformCompany } from '../../types/crm';

/* Platform owner: renewal payments to approve, payment history, billing settings, record a payment. */

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const areaCls =
  'w-full border border-gray-300 rounded-md px-2.5 py-2 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const btnPrimary =
  'inline-flex items-center gap-1.5 px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50';
const btnGhost = 'px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-50';

const STATUS_CLS: Record<BillingInvoice['status'], string> = {
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-gray-100 text-gray-500 border-gray-200',
};

/* ── Billing settings (price, payment details, seller details on invoices) ── */
export const BillingSettingsModal: React.FC<{ open: boolean; onClose: () => void; onSaved: (msg: string) => void }> = ({ open, onClose, onSaved }) => {
  const [s, setS] = useState<PlatformBillingSettings | null>(null);
  const [modules, setModules] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    billingService
      .ownerSettings()
      .then((x) => {
        setS(x);
        setModules((x.included_modules || []).join('\n'));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [open]);

  const field = (k: keyof PlatformBillingSettings, label: string, hint?: string) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input className={inputCls} value={String(s?.[k] ?? '')} onChange={(e) => s && setS({ ...s, [k]: e.target.value })} />
      {hint && <p className="text-[10px] text-gray-500 mt-1">{hint}</p>}
    </div>
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setBusy(true);
    setErr('');
    try {
      await billingService.ownerSaveSettings({
        ...s,
        price_per_user_month: Number(s.price_per_user_month),
        gst_percent: Number(s.gst_percent),
        included_modules: modules.split('\n').map((m) => m.trim()).filter(Boolean),
      });
      onSaved('Billing settings saved.');
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={open} onClose={() => !busy && onClose()} title="Billing settings" maxWidth="2xl">
      {!s ? (
        <div className="py-10 text-center text-xs">
          {err ? <span className="text-rose-600">{err}</span> : <Loader2 className="w-5 h-5 animate-spin mx-auto" />}
        </div>
      ) : (
        <form onSubmit={save} className="space-y-4 text-xs">
          {err && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{err}</div>}
          <div className="grid sm:grid-cols-3 gap-3">
            {field('plan_name', 'Plan name')}
            <div>
              <label className={labelCls}>Price per user / month (₹)</label>
              <input type="number" min={0} step="1" className={inputCls} value={s.price_per_user_month} onChange={(e) => setS({ ...s, price_per_user_month: Number(e.target.value) })} />
              <p className="text-[10px] text-gray-500 mt-1">Applies to new renewals. Paid invoices keep their price.</p>
            </div>
            <div>
              <label className={labelCls}>GST %</label>
              <input type="number" min={0} max={28} step="0.01" className={inputCls} value={s.gst_percent} onChange={(e) => setS({ ...s, gst_percent: Number(e.target.value) })} />
              <p className="text-[10px] text-gray-500 mt-1">0 = no GST (shown nowhere).</p>
            </div>
          </div>
          <div className="pt-3 border-t border-gray-100">
            <div className="font-bold text-gray-800 mb-2">Where companies pay you</div>
            <div className="grid sm:grid-cols-2 gap-3">
              {field('upi_id', 'UPI ID', 'A QR code with the exact amount is shown to the company.')}
              {field('upi_payee_name', 'UPI payee name')}
              <div className="sm:col-span-2">
                <label className={labelCls}>Bank details</label>
                <textarea rows={3} className={areaCls} value={s.bank_details} onChange={(e) => setS({ ...s, bank_details: e.target.value })} placeholder={'Bank: …\nA/c No: …\nIFSC: …'} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Note shown on the payment screen</label>
                <input className={inputCls} value={s.payment_note} onChange={(e) => setS({ ...s, payment_note: e.target.value })} placeholder="e.g. WhatsApp the payment screenshot to 98xxxxxx" />
              </div>
            </div>
          </div>
          <div className="pt-3 border-t border-gray-100">
            <div className="font-bold text-gray-800 mb-2">Your details on subscription invoices</div>
            <div className="grid sm:grid-cols-2 gap-3">
              {field('seller_name', 'Business name')}
              {field('seller_gstin', 'GSTIN (optional)')}
              {field('seller_phone', 'Phone')}
              {field('seller_email', 'Email')}
              <div className="sm:col-span-2">{field('seller_address', 'Address')}</div>
            </div>
          </div>
          <div className="pt-3 border-t border-gray-100">
            <label className={labelCls}>Included modules (one per line)</label>
            <textarea rows={4} className={areaCls} value={modules} onChange={(e) => setModules(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button type="button" className={btnGhost} disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={btnPrimary} disabled={busy}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

/* ── Record a payment received directly (cash / cheque / bank) ── */
export const RecordPaymentModal: React.FC<{
  company: PlatformCompany | null;
  standardPrice: number;
  onClose: () => void;
  onDone: (msg: string) => void;
}> = ({ company, standardPrice, onClose, onDone }) => {
  const [period, setPeriod] = useState<BillingPeriod>('quarterly');
  const [users, setUsers] = useState(1);
  const [mode, setMode] = useState('Cash');
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!company) return;
    setUsers(Math.max(company.max_users, company.used_users, 1));
    setPeriod('quarterly');
    setMode('Cash');
    setRef('');
    setDate(todayLocal());
    setNote('');
    setErr('');
  }, [company]);

  if (!company) return null;
  const price = company.price_per_user_month ?? standardPrice;
  const months = PERIODS.find((p) => p.id === period)?.months || 3;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await billingService.ownerRecord({ company: company.id, period, users, mode, ref, date, note });
      onDone(`Payment recorded for ${company.name}. Plan extended.`);
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!company} onClose={() => !busy && onClose()} title={`Record payment · ${company.name}`} maxWidth="md">
      <form onSubmit={save} className="space-y-3 text-xs">
        {err && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{err}</div>}
        <div className="grid grid-cols-3 rounded-lg border border-gray-200 overflow-hidden">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" onClick={() => setPeriod(p.id)} className={`py-2 font-semibold cursor-pointer ${period === p.id ? 'bg-[#1a237e] text-white' : 'bg-white text-gray-600'}`}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Users</label>
            <input type="number" min={1} className={inputCls} value={users} onChange={(e) => setUsers(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
          </div>
          <div>
            <label className={labelCls}>Paid by</label>
            <select className={`${inputCls} cursor-pointer`} value={mode} onChange={(e) => setMode(e.target.value)}>
              {PAYMENT_MODES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Reference (optional)</label>
            <input className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Date</label>
            <input type="date" max={todayLocal()} className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls}>Note (optional)</label>
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 flex justify-between">
          <span>
            {users} × {months} months × {rupees(price)}
          </span>
          <b className="text-sm">{rupees(users * months * price)}</b>
        </div>
        <p className="text-[11px] text-gray-500">Saved as a paid invoice: the company's users and valid-till date update at once. Any waiting request from them is replaced.</p>
        <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
          <button type="button" className={btnGhost} disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Record & Extend Plan
          </button>
        </div>
      </form>
    </Modal>
  );
};

/* ── Payments queue + history ── */
export const OwnerPayments: React.FC<{ reloadKey: number; onChanged: (msg: string) => void }> = ({ reloadKey, onChanged }) => {
  const [rows, setRows] = useState<BillingInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [rejecting, setRejecting] = useState<BillingInvoice | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      setRows(await billingService.ownerList());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const approve = async (r: BillingInvoice) => {
    setBusyId(r.id);
    setErr('');
    try {
      await billingService.ownerDecide(r.id, true);
      onChanged(`${r.invoice_no} approved: ${r.company_name} now has ${r.users} users till ${fmtDay(r.period_end)}.`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId('');
    }
  };

  const reject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejecting) return;
    setBusyId(rejecting.id);
    setErr('');
    try {
      await billingService.ownerDecide(rejecting.id, false, reason);
      onChanged(`${rejecting.invoice_no} rejected.`);
      setRejecting(null);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusyId('');
    }
  };

  const pending = rows.filter((r) => r.status === 'pending');
  const shown = showAll ? rows : pending;

  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-center gap-2">
        <CreditCard className="w-4 h-4 text-[#1a237e]" />
        <span className="font-bold text-sm text-gray-900">Subscription payments</span>
        {pending.length > 0 && <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-bold">{pending.length} to approve</span>}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="accent-[#1a237e]" /> Show history
        </label>
      </div>
      {err && <div className="m-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{err}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs text-gray-700">
          <thead className="bg-gray-50 text-gray-500 font-semibold uppercase text-[11px] border-b border-gray-200">
            <tr>
              <th className="px-4 py-2.5">Invoice</th>
              <th className="px-4 py-2.5">Company</th>
              <th className="px-4 py-2.5">Plan</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
              <th className="px-4 py-2.5">Payment</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading && rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto text-gray-400" />
                </td>
              </tr>
            )}
            {!loading && shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-gray-400">
                  {showAll ? 'No payments yet.' : 'Nothing to approve.'}
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.id} className="align-top hover:bg-gray-50/60">
                <td className="px-4 py-2.5">
                  <div className="font-bold text-gray-900">{r.invoice_no}</div>
                  <div className="text-[10px] text-gray-500">{fmtDay(r.created_at)}</div>
                </td>
                <td className="px-4 py-2.5">
                  <div className="font-semibold text-gray-800">{r.company_name}</div>
                  {r.requested_by && <div className="text-[10px] text-gray-500">{r.requested_by}</div>}
                </td>
                <td className="px-4 py-2.5">
                  {periodLabel(r.period)} · {r.users} users
                  <div className="text-[10px] text-gray-500">
                    {fmtDay(r.period_start)} – {fmtDay(r.period_end)}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-right font-bold">{rupees(r.total)}</td>
                <td className="px-4 py-2.5">
                  {r.payment_mode} · {fmtDay(r.payment_date)}
                  {r.payment_ref && <div className="text-[10px] text-gray-600 break-all">Ref {r.payment_ref}</div>}
                  {r.note && <div className="text-[10px] text-gray-500">{r.note}</div>}
                </td>
                <td className="px-4 py-2.5">
                  <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold ${STATUS_CLS[r.status]}`}>{r.status}</span>
                  {r.reject_reason && <div className="text-[10px] text-rose-600">{r.reject_reason}</div>}
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {r.status === 'pending' && (
                    <div className="inline-flex gap-1">
                      <button
                        type="button"
                        disabled={!!busyId}
                        onClick={() => approve(r)}
                        title="Payment received: extend the plan"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {busyId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve
                      </button>
                      <button
                        type="button"
                        disabled={!!busyId}
                        onClick={() => {
                          setReason('');
                          setRejecting(r);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-2 text-[11px] text-gray-500 border-t border-gray-100">
        Approve only after the money is in your account (check the UTR in your bank / UPI app). Approving extends the plan and sets the user limit.
      </p>

      <Modal isOpen={!!rejecting} onClose={() => !busyId && setRejecting(null)} title={`Reject ${rejecting?.invoice_no || ''}`} maxWidth="md">
        <form onSubmit={reject} className="space-y-3 text-xs">
          <p>The company sees this reason on its Billing page and can send a new renewal.</p>
          <div>
            <label className={labelCls}>Reason *</label>
            <input className={inputCls} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. No payment received with this UTR" />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button type="button" className={btnGhost} onClick={() => setRejecting(null)}>
              Cancel
            </button>
            <button type="submit" disabled={!!busyId || !reason.trim()} className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50">
              Reject
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const BillingSettingsButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" onClick={onClick} className={`${btnGhost} inline-flex items-center gap-1.5`}>
    <Settings2 className="w-3.5 h-3.5" /> Billing settings
  </button>
);
