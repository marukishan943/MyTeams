import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Clock, CreditCard, FileDown, Loader2, RefreshCw, Users, XCircle } from 'lucide-react';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import {
  billingService,
  PERIODS,
  PAYMENT_MODES,
  addMonthsEnd,
  fmtDay,
  periodLabel,
  rupees,
  todayLocal,
} from '../../services/billingService';
import type { BillingInvoice, BillingOverview, BillingPeriod } from '../../types/crm';

/* Settings > Billing (UpTeams style): current plan, user licenses, renew, invoices. */

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const card = 'bg-white rounded-xl border border-gray-200 shadow-2xs';

const dayCount = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;

const STATUS: Record<BillingInvoice['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  pending: { label: 'Waiting for approval', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  cancelled: { label: 'Cancelled', cls: 'bg-gray-100 text-gray-500 border-gray-200' },
};

/** Semicircle gauge like UpTeams "USER LICENSES 5/4+1" */
const LicenseGauge: React.FC<{ used: number; max: number }> = ({ used, max }) => {
  const pct = Math.min(1, used / Math.max(1, max));
  const r = 70;
  const len = Math.PI * r;
  return (
    <svg viewBox="0 0 180 104" className="w-44 mx-auto" role="img" aria-label={`${used} of ${max} user licenses used`}>
      <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke="#e5e7eb" strokeWidth="14" strokeLinecap="round" />
      <path
        d="M20 94 A70 70 0 0 1 160 94"
        fill="none"
        stroke={used >= max ? '#d97706' : '#1a237e'}
        strokeWidth="14"
        strokeLinecap="round"
        strokeDasharray={`${len * pct} ${len}`}
      />
      <text x="90" y="86" textAnchor="middle" fontSize="26" fontWeight="800" fill="#1a237e">
        {used}
        <tspan fontSize="15" fontWeight="600" fill="#6b7280">/{max}</tspan>
      </text>
    </svg>
  );
};

async function downloadInvoicePdf(inv: BillingInvoice, ov: BillingOverview) {
  const [{ savePagesAsPdf, esc }, { billAmountInWords }] = await Promise.all([
    import('../dashboard/performanceReport'),
    import('../sales/orderDocument'),
  ]);
  let buyer: Record<string, string> = {};
  try {
    buyer = JSON.parse(localStorage.getItem('myteams_company_config') || '{}');
  } catch {
    /* ignore */
  }
  const s = ov.seller;
  const seller = s.name || 'MyTeams';
  const lines = [s.address, [s.phone, s.email].filter(Boolean).join(' · '), s.gstin ? `GSTIN: ${s.gstin}` : ''].filter(Boolean);
  const paid = inv.status === 'paid';
  const html = `<div class="rp">
  <div class="hd"><div><div style="font-size:20px;font-weight:800;color:#1a237e">${esc(seller)}</div>
    ${lines.map((l) => `<div style="color:#475569">${esc(l)}</div>`).join('')}</div>
    <div style="text-align:right"><div style="font-size:18px;font-weight:800;letter-spacing:1px">${paid ? 'TAX INVOICE / RECEIPT' : 'PROFORMA'}</div>
    <div>No: <b>${esc(inv.invoice_no)}</b></div><div>Date: <b>${esc(fmtDay(inv.decided_at || inv.created_at))}</b></div></div></div>
  <div style="display:flex;gap:16px;margin-bottom:14px">
    <div style="flex:1;border:1px solid #cbd5e1;border-radius:6px;padding:10px"><div style="font-size:10px;color:#64748b;font-weight:700">BILL TO</div>
      <div style="font-size:14px;font-weight:700">${esc(buyer.company_name || ov.company.name)}</div>
      ${buyer.billing_address ? `<div style="color:#475569">${esc(buyer.billing_address)}</div>` : ''}
      ${buyer.gstin ? `<div>GSTIN: ${esc(buyer.gstin)}</div>` : ''}${buyer.email ? `<div>${esc(buyer.email)}</div>` : ''}</div>
    <div style="flex:1;border:1px solid #cbd5e1;border-radius:6px;padding:10px"><div style="font-size:10px;color:#64748b;font-weight:700">SUBSCRIPTION</div>
      <div><b>${esc(ov.pricing.plan_name)}</b> · ${esc(periodLabel(inv.period))}</div>
      <div>${esc(fmtDay(inv.period_start))} to ${esc(fmtDay(inv.period_end))}</div><div>${inv.users} user licence${inv.users === 1 ? '' : 's'}</div></div>
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:11px">
    <thead><tr style="background:#1a237e;color:#fff"><th style="padding:7px;text-align:left">Description</th><th style="padding:7px">Users</th><th style="padding:7px">Months</th><th style="padding:7px;text-align:right">Rate / user / month</th><th style="padding:7px;text-align:right">Amount</th></tr></thead>
    <tbody><tr><td style="padding:8px;border-bottom:1px solid #e2e8f0">MyTeams subscription — ${esc(ov.pricing.plan_name)} (${esc(periodLabel(inv.period))})<br><span style="color:#64748b">${esc(fmtDay(inv.period_start))} – ${esc(fmtDay(inv.period_end))}</span></td>
      <td style="padding:8px;text-align:center;border-bottom:1px solid #e2e8f0">${inv.users}</td><td style="padding:8px;text-align:center;border-bottom:1px solid #e2e8f0">${inv.months}</td>
      <td style="padding:8px;text-align:right;border-bottom:1px solid #e2e8f0">${esc(rupees(inv.price_per_user_month))}</td><td style="padding:8px;text-align:right;border-bottom:1px solid #e2e8f0">${esc(rupees(inv.taxable))}</td></tr></tbody>
  </table>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-top:12px;gap:16px">
    <div style="flex:1"><div style="font-size:10px;color:#64748b;font-weight:700">AMOUNT IN WORDS</div><div style="font-weight:600">${esc(billAmountInWords(inv.total))}</div>
      ${paid ? `<div style="margin-top:10px;font-size:10px;color:#64748b;font-weight:700">PAYMENT</div><div>${esc(inv.payment_mode)}${inv.payment_ref ? ` · Ref ${esc(inv.payment_ref)}` : ''}${inv.payment_date ? ` · ${esc(fmtDay(inv.payment_date))}` : ''}</div>` : ''}</div>
    <table style="width:240px;font-size:12px"><tr><td style="padding:4px">Taxable</td><td style="padding:4px;text-align:right">${esc(rupees(inv.taxable))}</td></tr>
      ${inv.gst_percent > 0 ? `<tr><td style="padding:4px">GST (${inv.gst_percent}%)</td><td style="padding:4px;text-align:right">${esc(rupees(inv.gst_amount))}</td></tr>` : ''}
      <tr style="border-top:2px solid #1a237e"><td style="padding:6px 4px;font-weight:800">Total</td><td style="padding:6px 4px;text-align:right;font-weight:800;font-size:14px">${esc(rupees(inv.total))}</td></tr></table>
  </div>
  ${paid ? '<div style="margin-top:24px;display:inline-block;border:3px solid #059669;color:#059669;font-weight:800;font-size:22px;padding:4px 18px;border-radius:6px;transform:rotate(-6deg)">PAID</div>' : ''}
  <div style="margin-top:30px;color:#94a3b8;font-size:10px;text-align:center">This is a computer generated invoice.</div>
</div>`;
  await savePagesAsPdf([html], `${inv.invoice_no} ${ov.company.name}`.replace(/[\\/:*?"<>|]+/g, ' ').trim(), { imageWaitMs: 500 });
}

export const BillingPanel: React.FC = () => {
  const [ov, setOv] = useState<BillingOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<'plan' | 'invoices'>('plan');
  const [period, setPeriod] = useState<BillingPeriod>('quarterly');
  const [users, setUsers] = useState(1);
  const [payOpen, setPayOpen] = useState(false);
  const [qr, setQr] = useState('');
  const [pay, setPay] = useState({ mode: 'UPI', ref: '', date: todayLocal(), note: '' });
  const [busy, setBusy] = useState(false);
  const [payError, setPayError] = useState('');
  const [downloading, setDownloading] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await billingService.overview();
      setOv(data);
      setUsers((u) => Math.max(u, data.company.max_users || 1, data.company.used_users || 1));
      const last = data.invoices.find((i) => i.status === 'paid');
      if (last) setPeriod(last.period);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const months = PERIODS.find((p) => p.id === period)?.months || 3;
  const price = ov?.pricing.price_per_user_month || 0;
  const gstPct = ov?.pricing.gst_percent || 0;
  const taxable = Math.round(price * users * months * 100) / 100;
  const gst = Math.round(taxable * gstPct) / 100;
  const total = taxable + gst;
  const start = ov?.company.next_period_start || todayLocal();
  const end = addMonthsEnd(start, months);
  const pending = ov?.invoices.find((i) => i.status === 'pending');
  const lastRejected = ov?.invoices.find((i) => i.status !== 'cancelled' && i.status !== 'pending');
  const lastPaid = ov?.invoices.find((i) => i.status === 'paid');
  const minUsers = Math.max(1, ov?.company.used_users || 1);

  const progress = useMemo(() => {
    if (!ov?.company.valid_until) return null;
    const s = ov.company.period_start || lastPaid?.period_start;
    if (!s) return null;
    const totalDays = dayCount(s, ov.company.valid_until);
    const done = dayCount(s, todayLocal());
    return Math.max(0, Math.min(100, Math.round((done / Math.max(1, totalDays)) * 100)));
  }, [ov, lastPaid]);

  useEffect(() => {
    if (!payOpen || !ov?.payment.upi_id) return;
    let alive = true;
    import('../sales/orderDocument').then(({ upiQrDataUrl }) =>
      upiQrDataUrl(ov.payment.upi_id, total).then((d) => alive && setQr(d))
    );
    return () => {
      alive = false;
    };
  }, [payOpen, ov?.payment.upi_id, total]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError('');
    setBusy(true);
    try {
      const res = await billingService.requestRenewal({ period, users, mode: pay.mode, ref: pay.ref, date: pay.date, note: pay.note });
      setPayOpen(false);
      setPay({ mode: 'UPI', ref: '', date: todayLocal(), note: '' });
      setNotice(`Renewal ${res.invoice_no} sent. Your plan is extended as soon as the payment is confirmed.`);
      await load();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelPending = async () => {
    if (!pending) return;
    if (!(await confirmDialog(`Cancel renewal request ${pending.invoice_no}?`, { confirmText: 'Cancel request', cancelText: 'Keep' }))) return;
    try {
      await billingService.cancelRequest(pending.id);
      setNotice(`Request ${pending.invoice_no} cancelled.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const download = async (inv: BillingInvoice) => {
    if (!ov) return;
    setDownloading(inv.id);
    try {
      await downloadInvoicePdf(inv, ov);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading('');
    }
  };

  if (loading && !ov) {
    return (
      <div className={`${card} p-10 flex justify-center`}>
        <Loader2 className="w-6 h-6 animate-spin text-[#1a237e]" />
      </div>
    );
  }
  if (!ov) {
    return (
      <div className={`${card} p-6 text-xs space-y-3`}>
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{error || 'Billing could not be loaded.'}</div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 rounded-lg font-semibold cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Try again
        </button>
      </div>
    );
  }

  const c = ov.company;
  const days = c.days_left;
  const expired = days !== null && days < 0;
  const badge =
    days === null
      ? { text: 'No expiry', cls: 'bg-gray-100 text-gray-600' }
      : expired
      ? { text: `Expired ${fmtDay(c.valid_until)}`, cls: 'bg-rose-600 text-white' }
      : { text: `${days} Day${days === 1 ? '' : 's'} Left`, cls: days <= 7 ? 'bg-rose-600 text-white' : days <= 15 ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white' };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex items-center gap-6 border-b-2 border-gray-200">
        {(
          [
            ['plan', 'Plan'],
            ['invoices', `Invoices${ov.invoices.length ? ` (${ov.invoices.length})` : ''}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`-mb-0.5 pb-2 text-sm font-semibold cursor-pointer border-b-2 ${
              tab === id ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {label}
          </button>
        ))}
        <button type="button" onClick={load} title="Refresh" className="ml-auto mb-2 p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {notice && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">{notice}</div>}
      {error && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}

      {pending && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-wrap items-center gap-3">
          <Clock className="w-5 h-5 shrink-0" />
          <div className="flex-1 min-w-[200px]">
            <b>Renewal {pending.invoice_no} is waiting for approval</b> · {periodLabel(pending.period)}, {pending.users} users, {rupees(pending.total)}
            <div className="text-[11px] text-amber-800">
              Paid by {pending.payment_mode}
              {pending.payment_ref ? ` · Ref ${pending.payment_ref}` : ''} on {fmtDay(pending.payment_date)}. Your plan updates as soon as it is confirmed.
            </div>
          </div>
          <button type="button" onClick={cancelPending} className="px-3 py-1.5 rounded-lg border border-amber-300 font-semibold hover:bg-amber-100 cursor-pointer">
            Cancel request
          </button>
        </div>
      )}
      {!pending && lastRejected?.status === 'rejected' && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
          <XCircle className="w-5 h-5 shrink-0" />
          <div>
            <b>Renewal {lastRejected.invoice_no} was not approved.</b> {lastRejected.reject_reason}
            <div className="text-[11px]">Please check the payment and send a new renewal.</div>
          </div>
        </div>
      )}

      {tab === 'plan' && (
        <div className={`${card} overflow-hidden`}>
          <div className="px-5 py-3 bg-gray-50 border-b border-gray-200 text-base font-bold text-gray-700">{ov.pricing.plan_name}</div>
          <div className="p-4 grid lg:grid-cols-2 gap-4">
            <div className="space-y-4">
              <div className={`${card} p-4`}>
                <div className="text-lg font-bold text-gray-900">{lastPaid ? `${periodLabel(lastPaid.period)} Plan` : 'Current Plan'}</div>
                <div className="flex flex-wrap items-center gap-2 mt-1 text-gray-600">
                  <CalendarDays className="w-4 h-4" />
                  {!c.valid_until
                    ? 'No end date set'
                    : `${c.period_start || lastPaid?.period_start ? `${fmtDay(c.period_start || lastPaid?.period_start)} - ` : 'Valid till '}${fmtDay(c.valid_until)}`}
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${badge.cls}`}>{badge.text}</span>
                </div>
                <div className="text-center mt-4">
                  <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Total price per user</div>
                  <div className="mt-1">
                    <span className="text-2xl font-extrabold text-[#1a237e]">{rupees(price)}</span>
                    <span className="text-gray-500"> /month</span>
                  </div>
                  {ov.pricing.standard_price !== price && (
                    <div className="text-gray-400 line-through">{rupees(ov.pricing.standard_price)}</div>
                  )}
                </div>
                {progress !== null && (
                  <div className="h-2 rounded-full bg-gray-100 mt-4 overflow-hidden" title={`${progress}% of the current period used`}>
                    <div className={`h-full rounded-full ${expired || (days ?? 99) <= 7 ? 'bg-rose-500' : 'bg-[#1a237e]'}`} style={{ width: `${progress}%` }} />
                  </div>
                )}
              </div>

              <div className={`${card} p-4 text-center`}>
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">User licenses</div>
                <LicenseGauge used={c.used_users} max={c.max_users} />
                <div className="text-gray-500">
                  {c.used_users} active of {c.max_users} licensed
                </div>
              </div>

              <div className={`${card} p-4`}>
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Included modules</div>
                <div className="flex flex-wrap gap-1.5">
                  {ov.pricing.included_modules.map((m) => (
                    <span key={m} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-indigo-50 text-[#1a237e] border border-indigo-100 font-medium">
                      <CheckCircle2 className="w-3 h-3" /> {m}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Renew */}
            <div className={`${card} p-4 space-y-4 self-start`}>
              <div className="text-base font-bold text-gray-900">Renew</div>
              <div className="grid grid-cols-3 rounded-lg border border-gray-200 overflow-hidden">
                {PERIODS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriod(p.id)}
                    className={`py-2 font-semibold cursor-pointer ${period === p.id ? 'bg-[#1a237e] text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div>
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Billing duration</div>
                <div className="font-semibold text-gray-800 mt-0.5">
                  {dayCount(start, end)} Days ({fmtDay(start)} - {fmtDay(end)})
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Number of users</label>
                <div className="mt-1 flex items-center border border-gray-300 rounded-md overflow-hidden">
                  <span className="px-3 text-gray-400 border-r border-gray-200 h-9 flex items-center">
                    <Users className="w-4 h-4" />
                  </span>
                  <input
                    type="number"
                    min={minUsers}
                    value={users}
                    onChange={(e) => setUsers(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                    onBlur={() => setUsers((u) => Math.max(minUsers, u))}
                    className="flex-1 h-9 px-2.5 text-sm font-semibold focus:outline-none"
                  />
                </div>
                <p className="text-[10px] text-gray-500 mt-1">At least {minUsers} (your active users). Deactivate users first to buy fewer.</p>
              </div>
              <div className="grid grid-cols-2 text-center border-y border-gray-100 py-3">
                <div className="border-r border-gray-100">
                  <div className="text-lg font-extrabold text-[#1a237e]">{rupees(price)}</div>
                  <div className="text-gray-500">per user /month</div>
                </div>
                <div>
                  <div className="text-lg font-extrabold text-[#1a237e]">{rupees(price * months)}</div>
                  <div className="text-gray-500">per user /{period === 'quarterly' ? 'quarter' : period === 'half_yearly' ? '6 months' : 'year'}</div>
                </div>
              </div>
              <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-1.5">
                <div className="font-bold text-gray-800">Billing summary</div>
                <div className="flex justify-between text-gray-600">
                  <span>
                    {users} user{users === 1 ? '' : 's'} × {months} months × {rupees(price)}
                  </span>
                  <span className="font-semibold text-gray-800">{rupees(taxable)}</span>
                </div>
                {gstPct > 0 && (
                  <div className="flex justify-between text-gray-600">
                    <span>GST ({gstPct}%)</span>
                    <span className="font-semibold text-gray-800">{rupees(gst)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-gray-200 text-sm">
                  <b>Total</b>
                  <b className="text-lg">{rupees(total)}</b>
                </div>
              </div>
              <button
                type="button"
                disabled={!!pending || users < minUsers || price <= 0}
                onClick={() => {
                  setPayError('');
                  setQr('');
                  setPayOpen(true);
                }}
                title={pending ? 'A renewal is already waiting for approval' : undefined}
                className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-lg bg-[#1a237e] hover:bg-[#151c65] text-white text-sm font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CreditCard className="w-5 h-5" /> Renew now
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'invoices' && (
        <div className={`${card} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-gray-50 text-gray-500 font-semibold uppercase text-[11px] border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3 text-right">Users</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {ov.invoices.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-gray-400">
                      No invoices yet. Your invoices appear here after you renew.
                    </td>
                  </tr>
                )}
                {ov.invoices.map((i) => (
                  <tr key={i.id} className="hover:bg-gray-50/60 align-top">
                    <td className="px-4 py-3">
                      <div className="font-bold text-gray-900">{i.invoice_no}</div>
                      <div className="text-[10px] text-gray-500">{fmtDay(i.created_at)}</div>
                    </td>
                    <td className="px-4 py-3">{periodLabel(i.period)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {fmtDay(i.period_start)} – {fmtDay(i.period_end)}
                    </td>
                    <td className="px-4 py-3 text-right">{i.users}</td>
                    <td className="px-4 py-3 text-right font-semibold">{rupees(i.total)}</td>
                    <td className="px-4 py-3">
                      {i.payment_mode}
                      {i.payment_ref && <div className="text-[10px] text-gray-500 break-all">Ref {i.payment_ref}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold ${STATUS[i.status].cls}`}>{STATUS[i.status].label}</span>
                      {i.status === 'rejected' && i.reject_reason && <div className="text-[10px] text-rose-600 mt-0.5">{i.reject_reason}</div>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {i.status === 'paid' && (
                        <button
                          type="button"
                          onClick={() => download(i)}
                          disabled={downloading === i.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-300 font-semibold hover:bg-gray-50 cursor-pointer disabled:opacity-50"
                        >
                          {downloading === i.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />} PDF
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal isOpen={payOpen} onClose={() => !busy && setPayOpen(false)} title={`Pay ${rupees(total)} to renew`} maxWidth="lg">
        <form onSubmit={submit} className="space-y-4 text-xs">
          {payError && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{payError}</div>}
          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
            <b>{periodLabel(period)}</b> · {users} user{users === 1 ? '' : 's'} · {fmtDay(start)} – {fmtDay(end)} ·{' '}
            <b className="text-sm">{rupees(total)}</b>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="font-bold text-gray-800">1. Pay {rupees(total)}</div>
              {ov.payment.upi_id ? (
                <div className="text-center rounded-lg border border-gray-200 p-3">
                  {qr ? <img src={qr} alt="UPI QR code" className="w-40 h-40 mx-auto" /> : <Loader2 className="w-6 h-6 animate-spin mx-auto my-16" />}
                  <div className="mt-1 font-semibold break-all">{ov.payment.upi_id}</div>
                  {ov.payment.upi_payee_name && <div className="text-gray-500">{ov.payment.upi_payee_name}</div>}
                  <div className="text-[10px] text-gray-500 mt-1">Scan with any UPI app (GPay, PhonePe, Paytm). The amount is filled in.</div>
                </div>
              ) : null}
              {ov.payment.bank_details && (
                <div className="rounded-lg border border-gray-200 p-3 whitespace-pre-line">
                  <div className="font-semibold text-gray-700 mb-1">Bank transfer</div>
                  {ov.payment.bank_details}
                </div>
              )}
              {!ov.payment.upi_id && !ov.payment.bank_details && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800">
                  Payment details are not set up yet. Please contact us for UPI / bank details, then enter the reference here.
                </div>
              )}
              {ov.payment.payment_note && <div className="text-gray-500 whitespace-pre-line">{ov.payment.payment_note}</div>}
            </div>

            <div className="space-y-3">
              <div className="font-bold text-gray-800">2. Enter payment details</div>
              <div>
                <label className={labelCls}>Paid by</label>
                <select className={`${inputCls} cursor-pointer`} value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>
                  {PAYMENT_MODES.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>{pay.mode === 'UPI' ? 'UPI transaction ID / UTR *' : pay.mode === 'Cheque' ? 'Cheque number *' : 'Reference / UTR *'}</label>
                <input
                  className={inputCls}
                  required
                  minLength={4}
                  value={pay.ref}
                  onChange={(e) => setPay({ ...pay, ref: e.target.value })}
                  placeholder={pay.mode === 'UPI' ? '12-digit UTR from your UPI app' : ''}
                />
              </div>
              <div>
                <label className={labelCls}>Payment date *</label>
                <input type="date" className={inputCls} required max={todayLocal()} value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>Note (optional)</label>
                <input className={inputCls} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} />
              </div>
              <p className="text-[11px] text-gray-500">
                After we confirm the payment, your plan is extended to <b>{fmtDay(end)}</b> with <b>{users}</b> user licences. You can download the invoice under Invoices.
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button type="button" disabled={busy} onClick={() => setPayOpen(false)} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50">
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} I have paid · Send for approval
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
