import React, { useEffect, useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import type { PurchaseBill, Vendor, VendorPayment } from '../../types/crm';
import { purchaseService, purLabel } from '../../services/purchaseService';
import { settingsService } from '../../services/settingsService';
import { fmtINR, round2 } from '../sales/salesUtils';
import { Dialog, SearchPicker, btnPrimary, btnSecondary, inputCls, labelCls, today } from './purchaseUi';

export const VendorPaymentModal: React.FC<{
  payment: VendorPayment | null;
  /** pre-selected bill for "Record Payment" from a bill */
  billId?: string;
  bills: PurchaseBill[];
  payments: VendorPayment[];
  vendors: Vendor[];
  currentUserName: string;
  onClose: () => void;
  onSaved: () => void;
}> = ({ payment, billId, bills, payments, vendors, currentUserName, onClose, onSaved }) => {
  const [bill, setBill] = useState(payment?.bill_id || billId || '');
  const [amount, setAmount] = useState<string>(payment ? String(payment.amount) : '');
  const [mode, setMode] = useState(payment?.mode || '');
  const [modes, setModes] = useState<string[]>(['Cash', 'UPI', 'Bank Transfer', 'Cheque']);
  const [date, setDate] = useState(payment?.date || today());
  const [reference, setReference] = useState(payment?.reference || '');
  const [note, setNote] = useState(payment?.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    settingsService.fetchList('payment_mode').then((l) => {
      if (!l.length) return;
      setModes(l.map((m) => m.name));
      if (!payment?.mode) setMode((cur) => cur || (l.find((m) => m.is_default) || l[0]).name);
    });
  }, [payment?.mode]);
  useEffect(() => {
    if (!mode && modes.length) setMode(modes[0]);
  }, [mode, modes]);

  const vendorName = (id: string) => {
    const v = vendors.find((x) => x.id === id);
    return v ? v.company || v.name : '';
  };
  const selected = bills.find((b) => b.id === bill);
  const otherPaid = round2(payments.filter((p) => p.bill_id === bill && p.id !== payment?.id).reduce((s, p) => s + p.amount, 0));
  const due = selected ? round2(selected.total_amount - otherPaid) : 0;

  const options = useMemo(
    () =>
      bills
        .filter((b) => b.id === bill || (b.status !== 'cancelled' && b.payment_status !== 'paid'))
        .map((b) => ({
          id: b.id,
          title: `${purLabel(b)} · ${vendorName(b.vendor_id)}`,
          subtitle: `Total ₹${fmtINR(b.total_amount)} · Due ₹${fmtINR(b.total_amount - b.paid_amount)}${b.vendor_bill_no ? ` · Bill ${b.vendor_bill_no}` : ''}`,
          search: b.vendor_bill_no,
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bills, vendors, bill]
  );

  // a new payment starts with the full due amount
  useEffect(() => {
    if (!payment && selected && amount === '') setAmount(String(Math.max(0, due)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill]);

  const save = async () => {
    setErr('');
    const amt = Number(amount);
    if (!selected) return setErr('Please select a purchase bill.');
    if (!(amt > 0)) return setErr('Amount must be greater than 0.');
    if (amt > due + 0.009) return setErr(`Amount is more than the due amount (₹${fmtINR(due)}).`);
    setBusy(true);
    try {
      await purchaseService.savePayment(
        { bill_id: selected.id, vendor_id: selected.vendor_id, amount: amt, mode, date, reference, note, staff_name: payment?.staff_name || currentUserName },
        payment?.id
      );
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={payment ? 'Edit Vendor Payment' : 'Record Vendor Payment'}
      onClose={onClose}
      width="max-w-lg"
      footer={
        <>
          <button className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button className={btnPrimary} onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className={labelCls}>Purchase Bill *</label>
          <SearchPicker options={options} value={bill} onChange={(id) => { setBill(id); setAmount(''); }} icon={FileText} placeholder="Select bill" />
        </div>
        {selected && (
          <div className="grid grid-cols-3 gap-2 text-xs bg-gray-50 border border-gray-200 rounded-md p-2.5">
            <div>
              <div className="text-gray-500">Bill Total</div>
              <div className="font-bold">₹{fmtINR(selected.total_amount)}</div>
            </div>
            <div>
              <div className="text-gray-500">Other Payments</div>
              <div className="font-bold">₹{fmtINR(otherPaid)}</div>
            </div>
            <div>
              <div className="text-gray-500">Due</div>
              <div className="font-bold text-amber-700">₹{fmtINR(due)}</div>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Amount (₹) *</label>
            <input type="number" step="0.01" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Mode</label>
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value)}>
              {[...new Set([mode, ...modes].filter(Boolean))].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Date *</label>
            <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>UTR / Cheque No.</label>
            <input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={labelCls}>Note</label>
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      {err && <p className="mt-3 text-xs text-rose-600 font-semibold">{err}</p>}
    </Dialog>
  );
};
