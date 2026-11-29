import React, { useMemo, useState } from 'react';
import { Plus, Trash2, User } from 'lucide-react';
import type { Customer, InventoryItem, Lead, StockAdjustment, StockAdjustmentItem, StockAdjustmentType, Warehouse, WarehouseStockMap } from '../../types/crm';
import { purchaseService, adjLabel } from '../../services/purchaseService';
import { confirmDialog } from '../common/confirmDialog';
import { ADJ_META, Dialog, SearchPicker, btnPrimary, btnSecondary, inputCls, labelCls, today } from './purchaseUi';

const blank = (n: number): StockAdjustmentItem => ({ id: `${Date.now()}-${n}`, product_id: '', product: '', unit: '', quantity: 1, reason: '' });

/** signed stock effect of one line */
const effect = (type: StockAdjustmentType, qty: number) => (type === 'opening' || type === 'correction' ? qty : -Math.abs(qty));

export const StockAdjustmentModal: React.FC<{
  entry: StockAdjustment | null;
  defaultType?: StockAdjustmentType;
  inventory: InventoryItem[];
  customers: Customer[];
  leads: Lead[];
  staffList: string[];
  currentUserName: string;
  onClose: () => void;
  onSaved: () => void;
  /** flag `multi_warehouse`: asks which warehouse the stock is added to / taken from */
  warehouses?: Warehouse[];
  /** flag `multi_warehouse`: stock of each product in each warehouse, so the figures shown follow the chosen warehouse */
  warehouseStock?: WarehouseStockMap;
}> = ({ entry, defaultType = 'sample', inventory, customers, leads, staffList, currentUserName, onClose, onSaved, warehouses, warehouseStock }) => {
  const [warehouseId, setWarehouseId] = useState(entry?.warehouse_id || warehouses?.find((w) => w.is_default)?.id || warehouses?.[0]?.id || '');
  const [type, setType] = useState<StockAdjustmentType>(entry?.type || defaultType);
  const [date, setDate] = useState(entry?.date || today());
  const [items, setItems] = useState<StockAdjustmentItem[]>(() => (entry?.items?.length ? entry.items.map((i) => ({ ...i })) : [blank(0)]));
  // one list holds customers and leads: the value is "customer:<id>" or "lead:<id>"
  const [contactKind, setContactKind] = useState<'pick' | 'other'>(
    entry?.contact_kind === 'customer' || entry?.contact_kind === 'lead' ? 'pick' : entry?.given_to ? 'other' : 'pick'
  );
  const [contactRef, setContactRef] = useState(
    (entry?.contact_kind === 'customer' || entry?.contact_kind === 'lead') && entry.contact_id ? `${entry.contact_kind}:${entry.contact_id}` : ''
  );
  const [givenTo, setGivenTo] = useState(entry?.given_to || '');
  const [note, setNote] = useState(entry?.note || '');
  const [staff, setStaff] = useState(entry?.staff_name || currentUserName || staffList[0] || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const tracked = useMemo(() => inventory.filter((p) => p.track_stock !== false).sort((a, b) => a.name.localeCompare(b.name)), [inventory]);
  // customers and leads together in one searchable list, each marked "Customer" or "Lead"
  const contactOptions = useMemo(() => {
    const one = (kind: 'customer' | 'lead', c: Customer | Lead) => ({
      id: `${kind}:${c.id}`,
      title: c.company && c.company !== c.name ? `${c.name} (${c.company})` : c.name,
      subtitle: [c.phone, c.city].filter(Boolean).join(' • '),
      search: `${(c as Lead).lead_number || ''} ${(c as Customer).customer_number || ''}`,
      badge: kind === 'lead' ? 'Lead' : 'Customer',
    });
    return [...customers.map((c) => one('customer', c)), ...leads.map((l) => one('lead', l))];
  }, [customers, leads]);

  const setItem = (idx: number, patch: Partial<StockAdjustmentItem>) => setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const pickProduct = (idx: number, id: string) => {
    const p = inventory.find((x) => x.id === id);
    setItem(idx, { product_id: p?.id || '', product: p?.name || '', unit: p?.unit || '' });
  };

  /** stock after saving this entry (the old version of this entry is taken back first) */
  const defaultWh = warehouses?.find((w) => w.is_default)?.id || '';
  /** stock now: the company total, or (with warehouses) what is in the chosen warehouse */
  const stockNow = (productId: string) => {
    const p = inventory.find((x) => x.id === productId);
    if (!p) return 0;
    return warehouses && warehouseStock ? warehouseStock[productId]?.[warehouseId] || 0 : Number(p.quantity || 0);
  };
  const stockAfter = (productId: string) => {
    const p = inventory.find((x) => x.id === productId);
    if (!p) return 0;
    let q = stockNow(productId);
    // the old version of this entry only counts if it was in the chosen warehouse
    const sameWh = !warehouses || (entry?.warehouse_id || defaultWh) === warehouseId;
    if (entry && sameWh) entry.items.filter((i) => i.product_id === productId).forEach((i) => (q -= effect(entry.type, Number(i.quantity))));
    items.filter((i) => i.product_id === productId).forEach((i) => (q += effect(type, Number(i.quantity) || 0)));
    return q;
  };

  const save = async () => {
    setErr('');
    const valid = items.filter((i) => i.product);
    if (!valid.length) return setErr('Add at least one product.');
    if (valid.some((i) => !Number(i.quantity))) return setErr('Enter a quantity on every line.');
    if (type !== 'correction' && valid.some((i) => Number(i.quantity) < 0)) return setErr('Quantity must be more than 0.');
    if (type === 'sample' && contactKind !== 'other' && !contactRef) return setErr('Select who the sample was given to.');
    if (type === 'sample' && contactKind === 'other' && !givenTo.trim()) return setErr('Enter who the sample was given to.');

    const below = [...new Set(valid.map((i) => i.product_id || ''))].filter((id) => id && stockAfter(id) < 0);
    if (below.length) {
      const names = below.map((id) => `${inventory.find((p) => p.id === id)?.name}: ${stockAfter(id).toLocaleString('en-IN')}`).join(', ');
      if (!(await confirmDialog(`Stock will go below zero (${names}). Save anyway?`, { title: 'Stock below zero', confirmText: 'Save anyway', danger: false }))) return;
    }

    let contactName = '';
    const [refKind, refId] = contactRef.split(':') as ['customer' | 'lead' | '', string];
    if (type === 'sample') {
      if (contactKind === 'other') contactName = givenTo.trim();
      else {
        const c = (refKind === 'lead' ? leads : customers).find((x) => x.id === refId);
        contactName = c ? c.company || c.name : '';
      }
    }
    setBusy(true);
    try {
      await purchaseService.saveAdjustment(
        {
          type,
          date,
          items: valid.map((i) => ({ ...i, quantity: Number(i.quantity) })),
          contact_kind: type === 'sample' && contactKind !== 'other' && refKind ? refKind : null,
          contact_id: type === 'sample' && contactKind !== 'other' && refKind ? refId : null,
          given_to: type === 'sample' ? contactName : null,
          note,
          staff_name: staff,
          created_by_name: currentUserName,
          ...(warehouses ? { warehouse_id: warehouseId || null } : {}),
        },
        entry?.id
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
      title={entry ? `Edit Stock Entry ${adjLabel(entry)}` : 'Add Stock Entry'}
      onClose={onClose}
      width="max-w-3xl"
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
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(Object.keys(ADJ_META) as StockAdjustmentType[]).map((t) => (
          <button
            key={t}
            onClick={() => setType(t)}
            className={`px-3 py-2 rounded-md border text-xs font-bold cursor-pointer ${type === t ? 'bg-[#1a237e] text-white border-[#1a237e]' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}
          >
            {ADJ_META[t].label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-gray-500">{ADJ_META[type].hint}</p>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelCls}>Date *</label>
          <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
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

      {warehouses && (
        <div className="mt-3 max-w-xs">
          <label className={labelCls}>{type === 'opening' ? 'Stock added in warehouse *' : type === 'correction' ? 'Warehouse *' : 'Stock taken from warehouse *'}</label>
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

      {type === 'sample' && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls}>Sample given to</label>
            <select
              className={inputCls}
              value={contactKind}
              onChange={(e) => {
                setContactKind(e.target.value as typeof contactKind);
                setContactRef('');
              }}
            >
              <option value="pick">Customer or Lead</option>
              <option value="other">Other (type name)</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>{contactKind === 'other' ? 'Name *' : 'Customer / Lead *'}</label>
            {contactKind === 'other' ? (
              <input className={inputCls} value={givenTo} onChange={(e) => setGivenTo(e.target.value)} placeholder="Person or company name" />
            ) : (
              <SearchPicker options={contactOptions} value={contactRef} onChange={setContactRef} icon={User} placeholder="Search customer or lead…" />
            )}
          </div>
        </div>
      )}

      <div className="mt-4 border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs min-w-[620px]">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-2 py-2 text-left w-8">#</th>
              <th className="px-2 py-2 text-left">Product</th>
              <th className="px-2 py-2 text-left w-28">{type === 'correction' ? 'Quantity (+/−)' : 'Quantity'}</th>
              <th className="px-2 py-2 text-left">Reason</th>
              <th className="px-2 py-2 text-right w-28">Stock after</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((it, idx) => {
              const after = it.product_id ? stockAfter(it.product_id) : null;
              return (
                <tr key={it.id}>
                  <td className="px-2 py-2 text-gray-500">{idx + 1}</td>
                  <td className="px-2 py-2">
                    <select className={inputCls} value={it.product_id || ''} onChange={(e) => pickProduct(idx, e.target.value)}>
                      <option value="">Please Select</option>
                      {tracked.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (stock {stockNow(p.id).toLocaleString('en-IN')})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" step="any" className={inputCls} value={it.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value as unknown as number })} />
                  </td>
                  <td className="px-2 py-2">
                    <input className={inputCls} value={it.reason || ''} onChange={(e) => setItem(idx, { reason: e.target.value })} placeholder={type === 'wastage' ? 'e.g. leakage, expired' : ''} />
                  </td>
                  <td className={`px-2 py-2 text-right font-semibold ${after != null && after < 0 ? 'text-rose-600' : 'text-gray-800'}`}>
                    {after == null ? '—' : `${after.toLocaleString('en-IN')} ${it.unit || ''}`}
                  </td>
                  <td className="px-1 py-2">
                    <button
                      onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [blank(Date.now())]))}
                      className="p-1.5 text-gray-400 hover:text-rose-600 cursor-pointer"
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

      <div className="mt-3">
        <label className={labelCls}>Note</label>
        <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {err && <p className="mt-3 text-xs text-rose-600 font-semibold">{err}</p>}
    </Dialog>
  );
};
