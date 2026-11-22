import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Edit2, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { paymentsService } from '../../services/paymentsService';
import { settingsService } from '../../services/settingsService';

type Loaded = Awaited<ReturnType<typeof paymentsService.getPaymentWithInvoice>>;

const inputCls =
  'w-full text-xs border border-gray-300 rounded-md px-2.5 py-2 bg-white focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const fmt = (n: number) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/**
 * UpTeams "Edit" payment dialog (Mode / Amount / Date) plus the invoice's Payment Status.
 * Choosing "Fully Paid" fills the remaining amount; changing the amount updates the status.
 */
export const EditPaymentModal: React.FC<{
  paymentId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}> = ({ paymentId, onClose, onSaved }) => {
  const [data, setData] = useState<Loaded | null>(null);
  const [modes, setModes] = useState<string[]>(['Online', 'Cash']);
  const [mode, setMode] = useState('Online');
  const [amount, setAmount] = useState<number | ''>('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!paymentId) return;
    setData(null);
    setError('');
    paymentsService
      .getPaymentWithInvoice(paymentId)
      .then((d) => {
        setData(d);
        setMode(d.payment.mode);
        setAmount(d.payment.amount);
        setDate((d.payment.date || '').slice(0, 10));
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    settingsService.fetchList('payment_mode').then((l) => l.length && setModes(l.map((m) => m.name)));
  }, [paymentId]);

  const total = data?.invoice?.total || 0;
  const otherPaid = data?.otherPaid || 0;
  const remaining = Math.max(0, Math.round((total - otherPaid) * 100) / 100);
  const newPaid = otherPaid + (Number(amount) || 0);
  const status: 'partial' | 'paid' = newPaid >= total - 0.004 ? 'paid' : 'partial';
  const due = Math.max(0, total - newPaid);

  const save = async () => {
    if (!paymentId) return;
    if (!(Number(amount) > 0)) return setError('Amount must be greater than 0.');
    if (!date) return setError('Date is required.');
    setBusy(true);
    setError('');
    try {
      await paymentsService.updatePayment(paymentId, { amount: Number(amount), mode, date });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!paymentId} onClose={onClose} title={`Edit Payment${data?.invoice ? ` · ${data.invoice.label}` : ''}`} maxWidth="md">
      <div className="space-y-4 text-xs">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">{error}</div>}
        {!data && !error && <div className="text-gray-400 py-6 text-center">Loading…</div>}
        {data && (
          <>
            <div className="grid grid-cols-3 gap-2 bg-gray-50 border border-gray-200 rounded-lg p-3">
              <div>
                <div className="text-gray-500">Invoice Total</div>
                <div className="font-bold text-gray-900">₹{fmt(total)}</div>
              </div>
              <div>
                <div className="text-gray-500">Other Payments</div>
                <div className="font-bold text-gray-900">₹{fmt(otherPaid)}</div>
              </div>
              <div>
                <div className="text-gray-500">Due after save</div>
                <div className={`font-bold ${due > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>₹{fmt(due)}</div>
              </div>
            </div>

            <div>
              <label className={labelCls}>Payment Status</label>
              <select
                value={status}
                onChange={(e) => {
                  if (e.target.value === 'paid') setAmount(remaining);
                  else if (Number(amount) >= remaining) setAmount(remaining > 1 ? Math.floor(remaining / 2) : '');
                }}
                className={inputCls}
              >
                <option value="partial">Partially Paid</option>
                <option value="paid">Fully Paid</option>
              </select>
              <p className="text-[11px] text-gray-500 mt-1">
                Fully Paid sets the amount to the remaining ₹{fmt(remaining)}. To make the invoice Unpaid, delete the payment.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>
                  Mode <span className="text-rose-500">*</span>
                </label>
                <select value={mode} onChange={(e) => setMode(e.target.value)} className={inputCls}>
                  {[...new Set([mode, ...modes])].filter(Boolean).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>
                  Amount (₹) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value === '' ? '' : parseFloat(e.target.value))}
                  className={`${inputCls} font-bold`}
                />
              </div>
            </div>
            <div>
              <label className={labelCls}>
                Date <span className="text-rose-500">*</span>
              </label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            {newPaid > total + 0.004 && (
              <div className="p-2 bg-amber-50 border border-amber-200 text-amber-700 rounded">
                Total paid (₹{fmt(newPaid)}) will be more than the invoice total (₹{fmt(total)}).
              </div>
            )}
          </>
        )}

        <div className="pt-3 border-t border-gray-100 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy || !data}
            className="px-5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

/** "..." menu on a payment row: Edit / Delete (UpTeams). */
export const PaymentRowMenu: React.FC<{ onEdit: () => void; onDelete?: () => void }> = ({ onEdit, onDelete }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    if (open) document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const item = 'w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-gray-50 cursor-pointer text-xs';
  return (
    <div className="relative inline-block" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="More actions"
        className="p-1.5 rounded hover:bg-gray-100 text-[#1a237e] cursor-pointer"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-32 bg-white rounded-md shadow-xl border border-gray-200 py-1.5 text-left">
          <button
            className={`${item} text-gray-700`}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onEdit();
            }}
          >
            <Edit2 className="w-4 h-4 text-[#1a237e]" /> Edit
          </button>
          {onDelete && (
            <button
              className={`${item} text-rose-600`}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onDelete();
              }}
            >
              <Trash2 className="w-4 h-4 text-rose-500" /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
};
