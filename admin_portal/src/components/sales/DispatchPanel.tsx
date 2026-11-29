import React, { useState } from 'react';
import { CheckCircle2, Clock, Copy, Truck } from 'lucide-react';
import type { SalesOrder } from '../../types/crm';
import { salesService } from '../../services/salesService';
import { fmtDate } from './salesUtils';

const input = 'w-full text-xs px-3 py-2 border border-gray-300 rounded-md focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none bg-white';
const label = 'block text-[11px] font-semibold text-gray-600 mb-1';
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Dispatch status of an invoice: waiting → the dispatch department adds courier + tracking → Dispatch Done (visible to everyone) */
export const DispatchPanel: React.FC<{
  order: SalesOrder;
  /** Dispatch department / Admin: may fill in the details */
  canAct: boolean;
  onSaved: (updated: SalesOrder) => void;
  /** flag `dispatch_notify`: an "Invoice No." box (told to the customer in the courier message) */
  invoiceNoField?: boolean;
}> = ({ order, canAct, onSaved, invoiceNoField = false }) => {
  const d = order.dispatch;
  // typed by the dispatch department (not filled in automatically)
  const [invoiceNo, setInvoiceNo] = useState('');
  const [tracking, setTracking] = useState('');
  const [courier, setCourier] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  if (!d || order.type !== 'invoice' || order.status === 'cancelled') return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tracking.trim()) return setErr('Enter the tracking number.');
    if (!courier.trim()) return setErr('Enter the courier / transport name.');
    if (invoiceNoField && !invoiceNo.trim()) return setErr('Enter the invoice number.');
    setBusy(true);
    setErr('');
    try {
      const updated = await salesService.completeDispatch(order.id, { tracking_no: tracking, courier, note, date, ...(invoiceNoField ? { invoice_no: invoiceNo.trim() } : {}) });
      onSaved(updated);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not save the dispatch details.');
    } finally {
      setBusy(false);
    }
  };

  if (d.status === 'done') {
    const self = d.mode === 'self';
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 font-bold text-emerald-700 text-sm">
          <CheckCircle2 className="w-4 h-4" /> Dispatch Done
          <span className="text-[11px] font-semibold text-emerald-600">
            {self ? `· Self dispatch by ${d.done_by || d.sent_by || 'sales person'}` : `· ${fmtDate(d.date || d.done_at)} · by ${d.done_by || 'Dispatch'}`}
          </span>
        </div>
        {!self && (
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1.5 text-gray-700">
            {d.invoice_no && (
              <div>
                <div className="text-[11px] text-gray-500">Invoice No.</div>
                <div className="font-semibold text-gray-900">{d.invoice_no}</div>
              </div>
            )}
            <div>
              <div className="text-[11px] text-gray-500">Courier / Transport</div>
              <div className="font-semibold text-gray-900">{d.courier || '—'}</div>
            </div>
            <div>
              <div className="text-[11px] text-gray-500">Tracking No.</div>
              <div className="font-semibold text-gray-900 flex items-center gap-1.5">
                {d.tracking_no || '—'}
                {d.tracking_no && (
                  <button
                    type="button"
                    title="Copy tracking number"
                    onClick={() => navigator.clipboard?.writeText(d.tracking_no || '').then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
                    className="text-gray-400 hover:text-[#1a237e] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                )}
                {copied && <span className="text-[11px] text-emerald-600">Copied</span>}
              </div>
            </div>
            {d.note && (
              <div>
                <div className="text-[11px] text-gray-500">Note</div>
                <div className="text-gray-800">{d.note}</div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // pending
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-2 font-bold text-amber-700 text-sm">
        <Clock className="w-4 h-4" /> Waiting for Dispatch
        <span className="text-[11px] font-semibold text-amber-600">
          · sent{d.sent_by ? ` by ${d.sent_by}` : ''}
          {d.sent_at ? ` on ${fmtDate(d.sent_at)}` : ''}
        </span>
      </div>
      {!canAct ? (
        <p className="mt-1 text-gray-600">The dispatch department will add the courier / transport and tracking details here.</p>
      ) : (
        <form onSubmit={submit} className={`mt-3 grid grid-cols-1 ${invoiceNoField ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3 items-end`}>
          {invoiceNoField && (
            <div>
              <label className={label}>
                Invoice No. <span className="text-rose-500">*</span>
              </label>
              <input className={input} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="Invoice no. for the customer" />
            </div>
          )}
          <div>
            <label className={label}>
              Tracking No. <span className="text-rose-500">*</span>
            </label>
            <input className={input} value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="AWB / LR / docket no." />
          </div>
          <div>
            <label className={label}>
              Courier / Transport <span className="text-rose-500">*</span>
            </label>
            <input className={input} value={courier} onChange={(e) => setCourier(e.target.value)} placeholder="e.g. DTDC, Vishvas Transport" />
          </div>
          <div>
            <label className={label}>Dispatch Date</label>
            <input type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={label}>Note</label>
            <input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Vehicle no., boxes… (optional)" />
          </div>
          <div className={`${invoiceNoField ? 'sm:col-span-5' : 'sm:col-span-4'} flex flex-wrap items-center gap-3`}>
            <button
              type="submit"
              disabled={busy}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer disabled:opacity-60"
            >
              <Truck className="w-4 h-4" /> {busy ? 'Saving…' : 'Dispatch Done'}
            </button>
            {err && <span className="text-rose-600 font-semibold">{err}</span>}
          </div>
        </form>
      )}
    </div>
  );
};
