import React from 'react';
import { Ban, Check, CreditCard, Edit2, Paperclip, Plus, Trash2 } from 'lucide-react';
import type { OrderItem, PurchaseBill, Vendor, VendorPayment } from '../../types/crm';
import { purLabel, venLabel } from '../../services/purchaseService';
import { calcLine, fmtDate, fmtINR, round2 } from '../sales/salesUtils';
import { Dialog, PAY_META, RowMenu, btnPrimary, btnSecondary } from './purchaseUi';

export const billStatusKey = (b: PurchaseBill): keyof typeof PAY_META => (b.status === 'cancelled' ? 'cancelled' : b.payment_status);

const Pill: React.FC<{ k: keyof typeof PAY_META }> = ({ k }) => (
  <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold ${PAY_META[k].pill}`}>{PAY_META[k].label}</span>
);
export { Pill as BillStatusPill };

/* ───────────── Purchase bill ───────────── */
export const BillDetailModal: React.FC<{
  bill: PurchaseBill;
  vendor?: Vendor;
  payments: VendorPayment[];
  onClose: () => void;
  /** actions left out are not allowed for the user's role */
  onEdit?: () => void;
  onRecordPayment?: () => void;
  onEditPayment?: (p: VendorPayment) => void;
  onDeletePayment?: (p: VendorPayment) => void;
  onCancel?: () => void;
  onReopen?: () => void;
  onDelete?: () => void;
}> = ({ bill, vendor, payments, onClose, onEdit, onRecordPayment, onEditPayment, onDeletePayment, onCancel, onReopen, onDelete }) => {
  const cancelled = bill.status === 'cancelled';
  const mine = payments.filter((p) => p.bill_id === bill.id);
  const due = round2(bill.total_amount - bill.paid_amount);
  return (
    <Dialog
      title={`${purLabel(bill)} · ${vendor ? vendor.company || vendor.name : ''}`}
      onClose={onClose}
      width="max-w-5xl"
      footer={
        <>
          {onDelete && cancelled && (
            <button className={`${btnSecondary} text-rose-600`} onClick={onDelete}>
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          )}
          {onReopen && cancelled && (
            <button className={btnSecondary} onClick={onReopen}>
              <Check className="w-3.5 h-3.5" /> Re-Open
            </button>
          )}
          {onCancel && !cancelled && bill.paid_amount <= 0 && (
            <button className={`${btnSecondary} text-rose-600`} onClick={onCancel}>
              <Ban className="w-3.5 h-3.5" /> Cancel Bill
            </button>
          )}
          {onEdit && !cancelled && (
            <button className={btnSecondary} onClick={onEdit}>
              <Edit2 className="w-3.5 h-3.5" /> Edit
            </button>
          )}
          {onRecordPayment && !cancelled && due > 0 && (
            <button className={btnPrimary} onClick={onRecordPayment}>
              <CreditCard className="w-3.5 h-3.5" /> Record Payment
            </button>
          )}
        </>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div>
          <div className="text-gray-500">Vendor</div>
          <div className="font-bold text-gray-900">{vendor ? vendor.company || vendor.name : '—'}</div>
          {vendor && <div className="text-gray-500">{[vendor.phone, vendor.gstin].filter(Boolean).join(' · ')}</div>}
        </div>
        <div>
          <div className="text-gray-500">Vendor Bill No.</div>
          <div className="font-semibold">{bill.vendor_bill_no || '—'}</div>
        </div>
        <div>
          <div className="text-gray-500">Bill Date / Due Date</div>
          <div className="font-semibold">
            {fmtDate(bill.bill_date)} {bill.due_date ? `/ ${fmtDate(bill.due_date)}` : ''}
          </div>
        </div>
        <div>
          <div className="text-gray-500">Status</div>
          <Pill k={billStatusKey(bill)} />
        </div>
      </div>

      <div className="mt-4 border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left">#</th>
              <th className="px-3 py-2 text-left">Product</th>
              <th className="px-3 py-2 text-left">HSN/SAC</th>
              <th className="px-3 py-2 text-right">Rate (₹)</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Discount</th>
              <th className="px-3 py-2 text-right">Taxable</th>
              <th className="px-3 py-2 text-right">Tax</th>
              <th className="px-3 py-2 text-right">Amount (₹)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {bill.items.map((it, i) => {
              const l = calcLine(it as unknown as Partial<OrderItem>);
              return (
                <tr key={it.id || i}>
                  <td className="px-3 py-2">{i + 1}</td>
                  <td className="px-3 py-2 font-semibold">{it.product}</td>
                  <td className="px-3 py-2">{it.hsn || '—'}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(it.rate)}</td>
                  <td className="px-3 py-2 text-right">
                    {Number(it.quantity).toLocaleString('en-IN')} {it.unit || ''}
                  </td>
                  <td className="px-3 py-2 text-right">{Number(it.discount) ? (it.discount_type === 0 ? `₹${fmtINR(it.discount)}/unit` : `${it.discount}%`) : '—'}</td>
                  <td className="px-3 py-2 text-right">{fmtINR(l.taxable)}</td>
                  <td className="px-3 py-2 text-right">
                    {fmtINR(l.tax)} <span className="text-gray-400">({it.tax_percent}%)</span>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{fmtINR(l.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
        <div className="space-y-3">
          {bill.note && (
            <div>
              <div className="text-gray-500 font-semibold">Note</div>
              <div className="whitespace-pre-wrap">{bill.note}</div>
            </div>
          )}
          <div>
            <div className="text-gray-500 font-semibold mb-1">Vendor Bill Files</div>
            {bill.attachments.length === 0 ? (
              <div className="text-gray-400">No file attached</div>
            ) : (
              bill.attachments.map((a) => (
                <a key={a.path} href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[#1a237e] hover:underline">
                  <Paperclip className="w-3.5 h-3.5" /> {a.name}
                </a>
              ))
            )}
          </div>
          <div className="text-gray-400">
            Staff: {bill.staff_name || '—'} · Created by {bill.created_by_name || '—'}
          </div>
        </div>
        <div className="bg-gray-50 rounded-lg border border-gray-200 p-4 space-y-1.5">
          {[
            ['Taxable Amount', bill.taxable_amount],
            ['Tax', bill.total_tax],
            ['Discount', -bill.total_discount],
            ['Round Off', bill.round_off_amount],
          ].map(([l, v]) => (
            <div key={l as string} className="flex justify-between">
              <span className="text-gray-600">{l}</span>
              <span className="font-semibold">₹{fmtINR(v as number)}</span>
            </div>
          ))}
          <div className="flex justify-between border-t border-gray-200 pt-1.5 text-sm">
            <span className="font-bold">Total</span>
            <span className="font-bold text-[#1a237e]">₹{fmtINR(bill.total_amount)}</span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Paid</span>
            <span className="font-semibold">₹{fmtINR(bill.paid_amount)}</span>
          </div>
          <div className="flex justify-between text-amber-700">
            <span>Due</span>
            <span className="font-semibold">₹{fmtINR(cancelled ? 0 : due)}</span>
          </div>
        </div>
      </div>

      <div className="mt-5">
        <div className="text-xs font-bold text-gray-800 uppercase tracking-wider mb-2">Payments</div>
        {mine.length === 0 ? (
          <div className="text-xs text-gray-400">No payments yet</div>
        ) : (
          <table className="w-full text-xs border border-gray-200 rounded-lg">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Mode</th>
                <th className="px-3 py-2 text-left">UTR / Cheque</th>
                <th className="px-3 py-2 text-right">Amount (₹)</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {mine.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2">{fmtDate(p.date)}</td>
                  <td className="px-3 py-2">{p.mode || '—'}</td>
                  <td className="px-3 py-2">{p.reference || '—'}</td>
                  <td className="px-3 py-2 text-right font-semibold">{fmtINR(p.amount)}</td>
                  <td className="px-2 py-1 text-right">
                    <RowMenu
                      actions={[
                        ...(onEditPayment ? [{ label: 'Edit', icon: Edit2, onClick: () => onEditPayment(p) }] : []),
                        ...(onDeletePayment ? [{ label: 'Delete', icon: Trash2, onClick: () => onDeletePayment(p), danger: true }] : []),
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Dialog>
  );
};

/* ───────────── Vendor ───────────── */
export const VendorDetailModal: React.FC<{
  vendor: Vendor;
  bills: PurchaseBill[];
  payments: VendorPayment[];
  onClose: () => void;
  onEdit?: () => void;
  onAddBill?: () => void;
  onOpenBill: (b: PurchaseBill) => void;
}> = ({ vendor, bills, payments, onClose, onEdit, onAddBill, onOpenBill }) => {
  const mine = bills.filter((b) => b.vendor_id === vendor.id);
  const active = mine.filter((b) => b.status !== 'cancelled');
  const billed = round2(active.reduce((s, b) => s + b.total_amount, 0));
  const paid = round2(active.reduce((s, b) => s + b.paid_amount, 0));
  const opening = Number(vendor.opening_balance || 0);
  const myPayments = payments.filter((p) => mine.some((b) => b.id === p.bill_id));
  return (
    <Dialog
      title={`${venLabel(vendor)} · ${vendor.company || vendor.name}`}
      onClose={onClose}
      width="max-w-4xl"
      footer={
        <>
          {onEdit && (
            <button className={btnSecondary} onClick={onEdit}>
              <Edit2 className="w-3.5 h-3.5" /> Edit
            </button>
          )}
          {onAddBill && vendor.status === 'Active' && (
            <button className={btnPrimary} onClick={onAddBill}>
              <Plus className="w-3.5 h-3.5" /> Add Purchase Bill
            </button>
          )}
        </>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
        {[
          ['Contact', vendor.name],
          ['Company', vendor.company],
          ['Phone', vendor.phone],
          ['Email', vendor.email],
          ['GSTIN', vendor.gstin],
          ['PAN', vendor.pan],
          ['Address', [vendor.address, vendor.city, vendor.state, vendor.pincode].filter(Boolean).join(', ')],
          ['Status', vendor.status],
          ['Note', vendor.note],
        ].map(([l, v]) => (
          <div key={l}>
            <div className="text-gray-500">{l}</div>
            <div className="font-semibold text-gray-900 break-words">{v || '—'}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {opening !== 0 && <span className="px-3 py-1 rounded border font-bold bg-gray-50 border-gray-200">Opening ₹{fmtINR(opening)}</span>}
        <span className="px-3 py-1 rounded border font-bold bg-blue-50 text-[#1a237e] border-blue-200">Billed ₹{fmtINR(billed)}</span>
        <span className="px-3 py-1 rounded border font-bold bg-emerald-50 text-[#059669] border-emerald-200">Paid ₹{fmtINR(paid)}</span>
        <span className="px-3 py-1 rounded border font-bold bg-amber-50 text-[#d97706] border-amber-200">Due ₹{fmtINR(round2(opening + billed - paid))}</span>
      </div>

      <div className="mt-4 text-xs font-bold text-gray-800 uppercase tracking-wider mb-2">Purchase Bills ({mine.length})</div>
      <div className="border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left">Date</th>
              <th className="px-3 py-2 text-left">ID</th>
              <th className="px-3 py-2 text-left">Vendor Bill No.</th>
              <th className="px-3 py-2 text-right">Amount (₹)</th>
              <th className="px-3 py-2 text-right">Paid (₹)</th>
              <th className="px-3 py-2 text-left">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {mine.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-gray-400">
                  No purchase bills yet
                </td>
              </tr>
            )}
            {mine.map((b) => (
              <tr key={b.id} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => onOpenBill(b)}>
                <td className="px-3 py-2">{fmtDate(b.bill_date)}</td>
                <td className="px-3 py-2 font-semibold text-[#1a237e]">{purLabel(b)}</td>
                <td className="px-3 py-2">{b.vendor_bill_no || '—'}</td>
                <td className="px-3 py-2 text-right">{fmtINR(b.total_amount)}</td>
                <td className="px-3 py-2 text-right">{fmtINR(b.paid_amount)}</td>
                <td className="px-3 py-2">
                  <Pill k={billStatusKey(b)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {myPayments.length > 0 && (
        <div className="mt-3 text-xs text-gray-500">
          {myPayments.length} payment{myPayments.length > 1 ? 's' : ''}, last on {fmtDate(myPayments[0].date)}
        </div>
      )}
    </Dialog>
  );
};
