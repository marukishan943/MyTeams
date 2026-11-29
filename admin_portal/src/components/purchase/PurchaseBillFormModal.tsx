import React, { useMemo, useState } from 'react';
import { Building2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import type { BillAttachment, InventoryItem, OrderItem, PurchaseBill, PurchaseItem, Vendor, Warehouse } from '../../types/crm';
import { purchaseService, purLabel, venLabel } from '../../services/purchaseService';
import { calcLine, calcTotals, fmtINR } from '../sales/salesUtils';
import { Dialog, SearchPicker, btnPrimary, btnSecondary, inputCls, labelCls, today } from './purchaseUi';

const blank = (n: number): PurchaseItem => ({
  id: `${Date.now()}-${n}`,
  product_id: '',
  product: '',
  hsn: '',
  unit: '',
  quantity: 1,
  rate: 0,
  discount: 0,
  discount_type: 1,
  tax_percent: 0,
});

export const PurchaseBillFormModal: React.FC<{
  bill: PurchaseBill | null;
  vendors: Vendor[];
  bills: PurchaseBill[];
  inventory: InventoryItem[];
  staffList: string[];
  currentUserName: string;
  defaultVendorId?: string;
  onClose: () => void;
  onSaved: (b: PurchaseBill) => void;
  onAddVendor?: () => void;
  /** flag `multi_warehouse`: asks which warehouse the stock comes into */
  warehouses?: Warehouse[];
}> = ({ bill, vendors, bills, inventory, staffList, currentUserName, defaultVendorId, onClose, onSaved, onAddVendor, warehouses }) => {
  const [vendorId, setVendorId] = useState(bill?.vendor_id || defaultVendorId || '');
  const [warehouseId, setWarehouseId] = useState(bill?.warehouse_id || warehouses?.find((w) => w.is_default)?.id || warehouses?.[0]?.id || '');
  const [vendorBillNo, setVendorBillNo] = useState(bill?.vendor_bill_no || '');
  const [billDate, setBillDate] = useState(bill?.bill_date || today());
  const [dueDate, setDueDate] = useState(bill?.due_date || '');
  const [staff, setStaff] = useState(bill?.staff_name || currentUserName || staffList[0] || '');
  const [items, setItems] = useState<PurchaseItem[]>(() => (bill?.items?.length ? bill.items.map((i) => ({ ...i })) : [blank(0)]));
  const [discountType, setDiscountType] = useState<'fixed' | 'percentage'>(bill?.discount_type || 'fixed');
  const [discountValue, setDiscountValue] = useState<number>(bill?.discount_value || 0);
  const [roundOff, setRoundOff] = useState<boolean>(bill?.round_off ?? true);
  const [note, setNote] = useState(bill?.note || '');
  const [attachments, setAttachments] = useState<BillAttachment[]>(bill?.attachments || []);
  const [removed, setRemoved] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const products = useMemo(() => [...inventory].sort((a, b) => (a.order_no ?? 99) - (b.order_no ?? 99) || a.name.localeCompare(b.name)), [inventory]);
  const nextNo = useMemo(() => Math.max(0, ...bills.map((b) => b.bill_number)) + 1, [bills]);
  const vendorOptions = useMemo(
    () =>
      vendors
        .filter((v) => v.status === 'Active' || v.id === vendorId)
        .map((v) => ({ id: v.id, title: v.company ? `${v.company} (${v.name})` : v.name, subtitle: [venLabel(v), v.phone, v.gstin].filter(Boolean).join(' • ') })),
    [vendors, vendorId]
  );

  /** last purchase rate of a product (helps typing the bill) */
  const lastRate = (productId: string) => {
    for (const b of [...bills].sort((a, c) => (a.bill_date < c.bill_date ? 1 : -1))) {
      const it = b.items.find((i) => i.product_id === productId);
      if (it && b.status !== 'cancelled') return Number(it.rate) || 0;
    }
    return 0;
  };

  const setItem = (idx: number, patch: Partial<PurchaseItem>) => setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const pickProduct = (idx: number, id: string) => {
    const p = inventory.find((x) => x.id === id);
    if (!p) return setItem(idx, { product_id: '', product: '' });
    setItem(idx, { product_id: p.id, product: p.name, hsn: p.hsn_code || '', unit: p.unit || '', tax_percent: Number(p.tax_percent || 0), rate: lastRate(p.id) });
  };

  const totals = calcTotals(items as unknown as Partial<OrderItem>[], discountType, discountValue, roundOff);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setErr('');
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`);
        const a = await purchaseService.uploadAttachment(file);
        setAttachments((prev) => [...prev, a]);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setErr('');
    if (!vendorId) return setErr('Please select a vendor.');
    const valid = items.filter((i) => i.product);
    if (!valid.length) return setErr('Add at least one product.');
    if (valid.some((i) => !(Number(i.quantity) > 0))) return setErr('Quantity must be more than 0 on every line.');
    setBusy(true);
    try {
      const saved = await purchaseService.saveBill(
        {
          vendor_id: vendorId,
          vendor_bill_no: vendorBillNo,
          bill_date: billDate,
          due_date: dueDate || null,
          items: valid.map((i) => ({ ...i, quantity: Number(i.quantity), rate: Number(i.rate), discount: Number(i.discount), tax_percent: Number(i.tax_percent) })),
          taxable_amount: totals.taxable,
          total_tax: totals.tax,
          discount_type: discountType,
          discount_value: Number(discountValue) || 0,
          total_discount: totals.totalDiscount,
          round_off: roundOff,
          round_off_amount: totals.roundOffAmount,
          total_amount: totals.total,
          attachments,
          note,
          staff_name: staff,
          created_by_name: currentUserName,
          ...(warehouses ? { warehouse_id: warehouseId || null } : {}),
        },
        bill?.id
      );
      await Promise.all(removed.map((p) => purchaseService.removeAttachment(p)));
      onSaved(saved);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={bill ? `Edit Purchase Bill ${purLabel(bill)}` : `Add Purchase Bill (PUR-${String(nextNo).padStart(3, '0')})`}
      onClose={onClose}
      width="max-w-6xl"
      footer={
        <>
          <button className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button className={btnPrimary} onClick={save} disabled={busy || uploading}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
        <div className="md:col-span-2">
          <label className={labelCls}>
            Vendor *{' '}
            {onAddVendor && (
              <button type="button" onClick={onAddVendor} className="ml-1 text-[#1a237e] font-bold hover:underline cursor-pointer">
                + New Vendor
              </button>
            )}
          </label>
          <SearchPicker options={vendorOptions} value={vendorId} onChange={setVendorId} icon={Building2} placeholder="Select vendor" />
        </div>
        <div>
          <label className={labelCls}>Vendor Bill No.</label>
          <input className={inputCls} value={vendorBillNo} onChange={(e) => setVendorBillNo(e.target.value)} placeholder="As printed on the bill" />
        </div>
        <div>
          <label className={labelCls}>Bill Date *</label>
          <input type="date" className={inputCls} value={billDate} onChange={(e) => setBillDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Due Date</label>
          <input type="date" className={inputCls} value={dueDate || ''} onChange={(e) => setDueDate(e.target.value)} />
        </div>
      </div>

      {warehouses && (
        <div className="mt-3 max-w-xs">
          <label className={labelCls}>Stock inward in warehouse *</label>
          <select className={inputCls} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouses
              .filter((w) => w.is_active || w.id === warehouseId)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
          </select>
        </div>
      )}

      {/* ── items ── */}
      <div className="mt-4 border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs min-w-[860px]">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-2 py-2 text-left w-8">#</th>
              <th className="px-2 py-2 text-left">Product</th>
              <th className="px-2 py-2 text-left w-24">Rate (₹)</th>
              <th className="px-2 py-2 text-left w-32">Discount</th>
              <th className="px-2 py-2 text-left w-24">Quantity</th>
              <th className="px-2 py-2 text-left w-20">Tax (%)</th>
              <th className="px-2 py-2 text-right w-28">Amount (₹)</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((it, idx) => {
              const l = calcLine(it as unknown as Partial<OrderItem>);
              return (
                <tr key={it.id} className="align-top">
                  <td className="px-2 py-2 text-gray-500">{idx + 1}</td>
                  <td className="px-2 py-2">
                    <select className={inputCls} value={it.product_id || ''} onChange={(e) => pickProduct(idx, e.target.value)}>
                      <option value="">Please Select</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    {it.product && <div className="mt-1 text-[11px] text-gray-500">HSN/SAC: {it.hsn || '—'} {it.unit ? `· ${it.unit}` : ''}</div>}
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" step="0.01" className={inputCls} value={it.rate} onChange={(e) => setItem(idx, { rate: e.target.value as unknown as number })} />
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex">
                      <select
                        className="text-xs border border-gray-300 rounded-l-md px-1 bg-gray-50"
                        value={it.discount_type ?? 1}
                        onChange={(e) => setItem(idx, { discount_type: Number(e.target.value) })}
                      >
                        <option value={1}>%</option>
                        <option value={0}>₹</option>
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        className={`${inputCls} rounded-l-none border-l-0`}
                        value={it.discount}
                        onChange={(e) => setItem(idx, { discount: e.target.value as unknown as number })}
                      />
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" step="any" className={inputCls} value={it.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value as unknown as number })} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" step="0.01" className={inputCls} value={it.tax_percent} onChange={(e) => setItem(idx, { tax_percent: e.target.value as unknown as number })} />
                  </td>
                  <td className="px-2 py-2 text-right">
                    <div className="font-semibold text-gray-900 pt-2">{fmtINR(l.amount)}</div>
                    <div className="text-[11px] text-gray-500">Tax {fmtINR(l.tax)}</div>
                  </td>
                  <td className="px-1 py-2">
                    <button
                      onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [blank(Date.now())]))}
                      className="p-1.5 text-gray-400 hover:text-rose-600 cursor-pointer mt-0.5"
                      title="Remove"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button onClick={() => setItems((p) => [...p, blank(p.length)])} className="mt-2 flex items-center gap-1 text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer">
        <Plus className="w-3.5 h-3.5" /> Add Item
      </button>

      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Staff</label>
              <select className={inputCls} value={staff} onChange={(e) => setStaff(e.target.value)}>
                {[...new Set([staff, ...staffList].filter(Boolean))].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Note</label>
            <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Vendor Bill (photo or PDF)</label>
            <label className={`${btnSecondary} w-fit ${uploading ? 'opacity-60' : ''}`}>
              <Paperclip className="w-3.5 h-3.5" /> {uploading ? 'Uploading…' : 'Attach file'}
              <input type="file" accept="image/*,application/pdf" multiple className="hidden" disabled={uploading} onChange={(e) => upload(e.target.files)} />
            </label>
            {attachments.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {attachments.map((a) => (
                  <li key={a.path} className="flex items-center gap-2">
                    <a href={a.url} target="_blank" rel="noreferrer" className="text-[#1a237e] hover:underline truncate">
                      {a.name}
                    </a>
                    <button
                      onClick={() => {
                        setAttachments((prev) => prev.filter((x) => x.path !== a.path));
                        setRemoved((prev) => [...prev, a.path]);
                      }}
                      className="text-gray-400 hover:text-rose-600 cursor-pointer"
                      title="Remove"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="bg-gray-50 rounded-lg border border-gray-200 p-4 text-xs space-y-2">
          <div className="flex justify-between">
            <span className="text-gray-600">Taxable Amount</span>
            <span className="font-semibold">₹{fmtINR(totals.taxable)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Tax</span>
            <span className="font-semibold">₹{fmtINR(totals.tax)}</span>
          </div>
          <div className="flex justify-between items-center gap-2">
            <span className="text-gray-600">Discount</span>
            <div className="flex w-40">
              <select className="text-xs border border-gray-300 rounded-l-md px-1 bg-white" value={discountType} onChange={(e) => setDiscountType(e.target.value as 'fixed' | 'percentage')}>
                <option value="fixed">₹</option>
                <option value="percentage">%</option>
              </select>
              <input
                type="number"
                step="0.01"
                className={`${inputCls} rounded-l-none border-l-0 py-1`}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value as unknown as number)}
              />
            </div>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Total Discount</span>
            <span className="font-semibold">₹{fmtINR(totals.totalDiscount)}</span>
          </div>
          <label className="flex justify-between items-center cursor-pointer">
            <span className="text-gray-600 flex items-center gap-2">
              <input type="checkbox" checked={roundOff} onChange={(e) => setRoundOff(e.target.checked)} className="accent-[#1a237e]" /> Round Off
            </span>
            <span className="font-semibold">₹{fmtINR(totals.roundOffAmount)}</span>
          </label>
          <div className="flex justify-between border-t border-gray-200 pt-2 text-sm">
            <span className="font-bold text-gray-800">Total</span>
            <span className="font-bold text-[#1a237e]">₹{fmtINR(totals.total)}</span>
          </div>
        </div>
      </div>
      {err && <p className="mt-3 text-xs text-rose-600 font-semibold">{err}</p>}
    </Dialog>
  );
};
