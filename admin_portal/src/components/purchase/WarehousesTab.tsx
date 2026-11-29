import React, { useMemo, useState } from 'react';
import { ArrowRight, Edit2, Plus, Power, Repeat, Trash2, Warehouse as WarehouseIcon } from 'lucide-react';
import type { InventoryItem, StockTransfer, StockTransferItem, Warehouse, WarehouseStockMap } from '../../types/crm';
import { trfLabel, warehouseService } from '../../services/warehouseService';
import { confirmDialog } from '../common/confirmDialog';
import { fmtDate } from '../sales/salesUtils';
import { Dialog, btnPrimary, btnSecondary, inputCls, labelCls, today } from './purchaseUi';

const qty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
const blank = (n: number): StockTransferItem => ({ id: `${Date.now()}-${n}`, product_id: '', product: '', unit: '', quantity: 1 });

/**
 * Purchase → Warehouses (flag `multi_warehouse`): the list of warehouses (+ Add), stock of every product in every
 * warehouse, Transfer Stock between two warehouses and the transfer history.
 */
export const WarehousesTab: React.FC<{
  warehouses: Warehouse[];
  stock: WarehouseStockMap;
  transfers: StockTransfer[];
  inventory: InventoryItem[];
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  currentUserName: string;
  onChanged: () => void;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
}> = ({ warehouses, stock, transfers, inventory, canAdd, canEdit, canDelete, currentUserName, onChanged, notify }) => {
  const [form, setForm] = useState<{ wh: Warehouse | null } | null>(null);
  // false = closed · null = new transfer · a transfer = edit it
  const [trf, setTrf] = useState<StockTransfer | null | false>(false);
  const active = warehouses.filter((w) => w.is_active);
  const whName = (id: string) => warehouses.find((w) => w.id === id)?.name || '—';
  const tracked = useMemo(() => inventory.filter((p) => p.track_stock !== false).sort((a, b) => a.name.localeCompare(b.name)), [inventory]);
  const totalIn = (whId: string) => tracked.reduce((s, p) => s + (stock[p.id]?.[whId] || 0), 0);

  const toggle = async (w: Warehouse) => {
    const next = !w.is_active;
    if (!(await confirmDialog(`Mark ${w.name} as ${next ? 'Active' : 'Inactive'}? ${next ? '' : 'It will not be offered for new purchases and invoices; its stock stays as it is.'}`, { title: next ? 'Mark Active' : 'Mark Inactive', confirmText: next ? 'Mark Active' : 'Mark Inactive', danger: !next }))) return;
    try {
      await warehouseService.saveWarehouse({ name: w.name, note: w.note, is_active: next }, w.id);
      notify('success', `${w.name} marked ${next ? 'Active' : 'Inactive'}.`);
      onChanged();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (w: Warehouse) => {
    if (!(await confirmDialog(`Delete warehouse ${w.name}? This cannot be undone.`, { title: 'Delete Warehouse', confirmText: 'Delete' }))) return;
    try {
      await warehouseService.deleteWarehouse(w.id);
      notify('success', `${w.name} deleted.`);
      onChanged();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  };
  const removeTransfer = async (t: StockTransfer) => {
    if (!(await confirmDialog(`Delete transfer ${trfLabel(t)}? The stock goes back to the From warehouse.`, { title: 'Delete Transfer', confirmText: 'Delete' }))) return;
    try {
      await warehouseService.deleteTransfer(t.id);
      notify('success', `${trfLabel(t)} deleted.`);
      onChanged();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  };

  const th = 'px-3.5 py-3 whitespace-nowrap text-left font-semibold text-gray-700';
  const td = 'px-3.5 py-2.5 whitespace-nowrap';

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-white">
      <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2.5 shadow-2xs">
        <div className="flex items-center gap-2 mr-1">
          <WarehouseIcon className="w-5 h-5 text-[#1a237e]" />
          <span className="text-base font-bold text-gray-900 tracking-tight">Warehouses</span>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          {canAdd && active.length > 1 && (
            <button onClick={() => setTrf(null)} className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white border border-[#1a237e] text-[#1a237e] hover:bg-blue-50 rounded text-xs font-semibold cursor-pointer">
              <Repeat className="w-3.5 h-3.5" /> Transfer Stock
            </button>
          )}
          {canAdd && (
            <button onClick={() => setForm({ wh: null })} title="Add Warehouse" className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add Warehouse
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-5 overflow-y-auto">
        {/* warehouses */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {warehouses.map((w) => (
            <div key={w.id} className={`rounded-xl border p-3.5 ${w.is_active ? 'border-gray-200 bg-white' : 'border-gray-200 bg-gray-50 opacity-80'}`}>
              <div className="flex items-start gap-2">
                <span className="w-8 h-8 rounded-lg bg-blue-50 text-[#3949ab] flex items-center justify-center shrink-0">
                  <WarehouseIcon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-gray-900 truncate">{w.name}</div>
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {w.is_default && <span className="px-1.5 py-0.5 rounded bg-[#e3f2fd] text-[#1565c0] text-[10px] font-semibold">Default</span>}
                    {!w.is_active && <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-600 text-[10px] font-semibold">Inactive</span>}
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-0.5">
                  {canEdit && (
                    <button onClick={() => setForm({ wh: w })} title="Rename / edit" className="p-1.5 rounded hover:bg-gray-100 text-gray-500 cursor-pointer">
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canEdit && !w.is_default && (
                    <button onClick={() => toggle(w)} title={w.is_active ? 'Mark Inactive' : 'Mark Active'} className="p-1.5 rounded hover:bg-gray-100 text-gray-500 cursor-pointer">
                      <Power className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canDelete && !w.is_default && (
                    <button onClick={() => remove(w)} title="Delete" className="p-1.5 rounded hover:bg-rose-50 text-rose-500 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-2.5 text-xs text-gray-500">
                Total stock <span className="ml-1 text-base font-bold text-[#1a237e]">{qty(totalIn(w.id))}</span>
              </div>
              {w.note && <div className="mt-1 text-[11px] text-gray-500">{w.note}</div>}
            </div>
          ))}
          {warehouses.length === 0 && <div className="text-xs text-gray-400 py-6">No warehouses yet. Click Add Warehouse.</div>}
        </div>

        {/* stock of every product in every warehouse */}
        <div>
          <h3 className="text-sm font-bold text-gray-900 mb-2">Stock by warehouse</h3>
          <div className="border border-gray-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className={th}>Product</th>
                  {warehouses.map((w) => (
                    <th key={w.id} className={`${th} text-right`}>
                      {w.name}
                    </th>
                  ))}
                  <th className={`${th} text-right`}>Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {tracked.map((p) => {
                  const total = warehouses.reduce((s, w) => s + (stock[p.id]?.[w.id] || 0), 0);
                  return (
                    <tr key={p.id}>
                      <td className={`${td} font-semibold text-gray-900`}>{p.name}</td>
                      {warehouses.map((w) => {
                        const v = stock[p.id]?.[w.id] || 0;
                        return (
                          <td key={w.id} className={`${td} text-right ${v < 0 ? 'text-rose-600 font-bold' : v === 0 ? 'text-gray-300' : 'text-gray-800'}`}>
                            {v === 0 ? '—' : qty(v)}
                          </td>
                        );
                      })}
                      <td className={`${td} text-right font-bold text-[#1a237e]`}>
                        {qty(total)} <span className="font-normal text-gray-400">{p.unit || ''}</span>
                      </td>
                    </tr>
                  );
                })}
                {tracked.length === 0 && (
                  <tr>
                    <td colSpan={warehouses.length + 2} className="px-4 py-8 text-center text-gray-400">
                      No products with stock
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* transfer history */}
        <div>
          <h3 className="text-sm font-bold text-gray-900 mb-2">Stock transfers</h3>
          <div className="border border-gray-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className={th}>Date</th>
                  <th className={th}>ID</th>
                  <th className={th}>From → To</th>
                  <th className={th}>Products</th>
                  <th className={th}>By</th>
                  <th className={th}>Note</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {transfers.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50">
                    <td className={td}>{fmtDate(t.date)}</td>
                    <td className={`${td} font-semibold text-[#1a237e]`}>{trfLabel(t)}</td>
                    <td className={td}>
                      {whName(t.from_warehouse_id)} <ArrowRight className="inline w-3 h-3 text-gray-400" /> {whName(t.to_warehouse_id)}
                    </td>
                    <td className={td}>
                      {t.items.map((i) => (
                        <div key={i.id}>
                          {i.product} <span className="font-semibold">{qty(Number(i.quantity))}</span> {i.unit || ''}
                        </div>
                      ))}
                    </td>
                    <td className={td}>{t.staff_name || t.created_by_name || '—'}</td>
                    <td className={`${td} whitespace-normal`}>{t.note || ''}</td>
                    <td className="px-2 whitespace-nowrap">
                      {canEdit && (
                        <button onClick={() => setTrf(t)} title="Edit transfer" className="p-1.5 rounded hover:bg-gray-100 text-gray-500 cursor-pointer">
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button onClick={() => removeTransfer(t)} title="Delete" className="p-1.5 rounded hover:bg-rose-50 text-rose-500 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {transfers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-400">
                      No transfers yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {form && (
        <WarehouseForm
          wh={form.wh}
          onClose={() => setForm(null)}
          onSaved={(name) => {
            setForm(null);
            notify('success', `Warehouse ${name} saved.`);
            onChanged();
          }}
        />
      )}
      {trf !== false && (
        <TransferForm
          transfer={trf}
          warehouses={trf ? warehouses.filter((w) => w.is_active || w.id === trf.from_warehouse_id || w.id === trf.to_warehouse_id) : active}
          inventory={tracked}
          stock={stock}
          currentUserName={currentUserName}
          onClose={() => setTrf(false)}
          onSaved={() => {
            const edited = !!trf;
            setTrf(false);
            notify('success', edited ? 'Transfer updated.' : 'Stock transferred.');
            onChanged();
          }}
        />
      )}
    </div>
  );
};

/** Add / rename a warehouse */
const WarehouseForm: React.FC<{ wh: Warehouse | null; onClose: () => void; onSaved: (name: string) => void }> = ({ wh, onClose, onSaved }) => {
  const [name, setName] = useState(wh?.name || '');
  const [note, setNote] = useState(wh?.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      const saved = await warehouseService.saveWarehouse({ name, note }, wh?.id);
      onSaved(saved.name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={wh ? 'Edit Warehouse' : 'Add Warehouse'}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <button className={btnSecondary} onClick={onClose}>Cancel</button>
          <button className={btnPrimary} onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className={labelCls}>Warehouse name *</label>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ahmedabad Warehouse" autoFocus />
        </div>
        <div>
          <label className={labelCls}>Note</label>
          <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {err && <p className="text-xs text-rose-600 font-semibold">{err}</p>}
      </div>
    </Dialog>
  );
};

/** Move stock from one warehouse to another */
const TransferForm: React.FC<{
  transfer: StockTransfer | null;
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  stock: WarehouseStockMap;
  currentUserName: string;
  onClose: () => void;
  onSaved: () => void;
}> = ({ transfer, warehouses, inventory, stock, currentUserName, onClose, onSaved }) => {
  const [from, setFrom] = useState(transfer?.from_warehouse_id || warehouses.find((w) => w.is_default)?.id || warehouses[0]?.id || '');
  const [to, setTo] = useState(transfer?.to_warehouse_id || warehouses.find((w) => w.id !== from)?.id || '');
  const [date, setDate] = useState(transfer?.date || today());
  const [items, setItems] = useState<StockTransferItem[]>(() => (transfer?.items?.length ? transfer.items.map((i) => ({ ...i })) : [blank(0)]));
  const [note, setNote] = useState(transfer?.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const setItem = (idx: number, patch: Partial<StockTransferItem>) => setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const pick = (idx: number, id: string) => {
    const p = inventory.find((x) => x.id === id);
    setItem(idx, { product_id: p?.id || '', product: p?.name || '', unit: p?.unit || '' });
  };
  // what the From warehouse has available: when editing, the old version of this transfer is given back first
  const have = (productId?: string) => {
    if (!productId) return 0;
    let h = stock[productId]?.[from] || 0;
    if (transfer) {
      transfer.items.filter((i) => i.product_id === productId).forEach((i) => {
        if (transfer.from_warehouse_id === from) h += Number(i.quantity) || 0;
        if (transfer.to_warehouse_id === from) h -= Number(i.quantity) || 0;
      });
    }
    return h;
  };

  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      await warehouseService.saveTransfer(
        { date, from_warehouse_id: from, to_warehouse_id: to, items: items.map((i) => ({ ...i, quantity: Number(i.quantity) })), note, staff_name: currentUserName, created_by_name: currentUserName },
        stock,
        transfer || undefined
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
      title={transfer ? `Edit Transfer ${trfLabel(transfer)}` : 'Transfer Stock'}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <button className={btnSecondary} onClick={onClose}>Cancel</button>
          <button className={btnPrimary} onClick={save} disabled={busy}>{busy ? 'Saving…' : transfer ? 'Save' : 'Transfer'}</button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelCls}>From warehouse *</label>
          <select className={inputCls} value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value === to) setTo(warehouses.find((w) => w.id !== e.target.value)?.id || ''); }}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls}>To warehouse *</label>
          <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
            {warehouses.filter((w) => w.id !== from).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls}>Date *</label>
          <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>

      <div className="mt-4 border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs min-w-[460px]">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="px-2 py-2 text-left w-8">#</th>
              <th className="px-2 py-2 text-left">Product</th>
              <th className="px-2 py-2 text-left w-28">Quantity</th>
              <th className="px-2 py-2 text-right w-28">In From</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((it, idx) => (
              <tr key={it.id}>
                <td className="px-2 py-2 text-gray-500">{idx + 1}</td>
                <td className="px-2 py-2">
                  <select className={inputCls} value={it.product_id || ''} onChange={(e) => pick(idx, e.target.value)}>
                    <option value="">Please Select</option>
                    {inventory.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td className="px-2 py-2">
                  <input type="number" step="any" min="0" className={inputCls} value={it.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value as unknown as number })} />
                </td>
                <td className={`px-2 py-2 text-right font-semibold ${it.product_id && Number(it.quantity) > have(it.product_id) ? 'text-rose-600' : 'text-gray-800'}`}>
                  {it.product_id ? `${qty(have(it.product_id))} ${it.unit || ''}` : '—'}
                </td>
                <td className="px-1 py-2">
                  <button onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [blank(Date.now())]))} className="p-1.5 text-gray-400 hover:text-rose-600 cursor-pointer" title="Remove">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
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
