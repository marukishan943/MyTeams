import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Maximize2, Package, Search, X } from 'lucide-react';
import type { InventoryItem, Warehouse, WarehouseStockMap } from '../../types/crm';

/** flag `multi_warehouse`: the warehouses and the stock of every product in each of them */
export interface StockWarehouses {
  list: Warehouse[];
  stock: WarehouseStockMap;
}

type State = 'in' | 'low' | 'out';
const pill = {
  in: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  low: 'bg-amber-50 text-amber-700 border-amber-200',
  out: 'bg-rose-50 text-rose-700 border-rose-200',
} as const;
const label = { in: 'In', low: 'Low', out: 'Out' } as const;
const qty = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** quantity of a product: the company total, or what is in one warehouse */
const qtyOf = (p: InventoryItem, wh: string, w?: StockWarehouses) => (wh !== 'all' && w ? w.stock[p.id]?.[wh] || 0 : Number(p.quantity || 0));
const stateOf = (p: InventoryItem, wh: string, w?: StockWarehouses): State => {
  const q = qtyOf(p, wh, w);
  // the Low Stock Level is a company-wide figure: it is only applied to the total
  return q <= 0 ? 'out' : wh === 'all' && q <= Number(p.min_stock || 0) ? 'low' : 'in';
};

/**
 * Current stock of every tracked product (same numbers as the Inventory screen): opening + purchased − sold − sample − wastage.
 * Same size as the Dispatch box (w-72 h-48) so the two sit side by side; the product list scrolls inside.
 * Clicking the box opens a big window (search + In / Low / Out filter); closing it brings back the same small box.
 * With several warehouses (flag `multi_warehouse`) a warehouse filter (All / one warehouse) sits in the header and the big window
 * shows every warehouse as a column.
 */
export const CurrentStockCard: React.FC<{ items: InventoryItem[]; onOpen?: () => void; warehouses?: StockWarehouses }> = ({ items, onOpen, warehouses }) => {
  const [big, setBig] = useState(false);
  const hasWh = !!warehouses && warehouses.list.length > 0;
  const activeWh = 'all';
  const tracked = items.filter((p) => p.track_stock !== false);
  const out = tracked.filter((p) => stateOf(p, activeWh, warehouses) === 'out').length;
  const low = tracked.filter((p) => stateOf(p, activeWh, warehouses) === 'low').length;
  return (
    <>
      <div className="bg-white rounded-xl border border-gray-200 shadow-2xs flex flex-col w-full xl:w-72 h-48 shrink-0 overflow-hidden">
        <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-gray-100">
          <button type="button" onClick={() => setBig(true)} title="Open the Current Stock window" className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-80">
            <div className="w-6 h-6 rounded-md bg-blue-50 text-[#3949ab] flex items-center justify-center shrink-0">
              <Package className="w-3.5 h-3.5" />
            </div>
            <h3 className="text-xs font-bold text-gray-900 truncate">Current Stock</h3>
            {low > 0 && <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${pill.low}`}>{low} Low</span>}
            {out > 0 && <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${pill.out}`}>{out} Out</span>}
            <Maximize2 className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          </button>
        </div>
        <div className="flex-1 overflow-auto cursor-pointer" onClick={() => setBig(true)} title="Open the Current Stock window">
          {hasWh ? (
            // several warehouses: Product · Warehouse 1 · Warehouse 2 … · Total Stock
            <table className="w-full text-[11px]">
              <thead className="bg-gray-50 text-gray-500 sticky top-0">
                <tr>
                  <th className="px-3 py-1.5 text-left font-semibold">Product</th>
                  {warehouses!.list.map((w) => (
                    <th key={w.id} className="px-2 py-1.5 text-right font-semibold whitespace-nowrap max-w-[70px] truncate" title={w.name}>
                      {w.name}
                    </th>
                  ))}
                  <th className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">Total Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {tracked.map((p) => {
                  const total = Number(p.quantity || 0);
                  return (
                    <tr key={p.id}>
                      <td className="px-3 py-1.5 font-semibold text-gray-900 truncate max-w-[90px]" title={p.name}>{p.name}</td>
                      {warehouses!.list.map((w) => {
                        const v = warehouses!.stock[p.id]?.[w.id] || 0;
                        return (
                          <td key={w.id} className={`px-2 py-1.5 text-right whitespace-nowrap ${v < 0 ? 'text-rose-600 font-bold' : v === 0 ? 'text-gray-300' : 'text-gray-800'}`}>
                            {v === 0 ? '—' : qty(v)}
                          </td>
                        );
                      })}
                      <td className={`px-2 py-1.5 text-right font-bold whitespace-nowrap ${total < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>{qty(total)}</td>
                    </tr>
                  );
                })}
                {tracked.length === 0 && (
                  <tr>
                    <td colSpan={warehouses!.list.length + 2} className="px-3 py-6 text-center text-gray-400">No products with stock yet</td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
          <table className="w-full text-[11px]">
            <thead className="bg-gray-50 text-gray-500 sticky top-0">
              <tr>
                <th className="px-3 py-1.5 text-left font-semibold">Product</th>
                <th className="px-2 py-1.5 text-right font-semibold">Stock</th>
                <th className="px-2 py-1.5 text-left font-semibold"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {tracked.map((p) => {
                const s = stateOf(p, activeWh, warehouses);
                const q = qtyOf(p, activeWh, warehouses);
                return (
                  <tr key={p.id}>
                    <td className="px-3 py-1.5 font-semibold text-gray-900 truncate max-w-[120px]" title={p.name}>{p.name}</td>
                    <td className={`px-2 py-1.5 text-right font-bold whitespace-nowrap ${q < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>
                      {qty(q)} <span className="font-normal text-gray-400">{p.unit || ''}</span>
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${pill[s]}`}>{label[s]}</span>
                    </td>
                  </tr>
                );
              })}
              {tracked.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-6 text-center text-gray-400">No products with stock yet</td>
                </tr>
              )}
            </tbody>
          </table>
          )}
        </div>
      </div>
      {big && (
        <StockDialog
          items={tracked}
          warehouses={warehouses}
          onClose={() => setBig(false)}
          onOpenInventory={
            onOpen
              ? () => {
                  setBig(false);
                  onOpen();
                }
              : undefined
          }
        />
      )}
    </>
  );
};

/** The big Current Stock window: every tracked product with search and an In / Low / Out filter (and a column per warehouse) */
const StockDialog: React.FC<{ items: InventoryItem[]; warehouses?: StockWarehouses; onClose: () => void; onOpenInventory?: () => void }> = ({ items, warehouses, onClose, onOpenInventory }) => {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | State>('all');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const count = (s: State) => items.filter((p) => stateOf(p, 'all') === s).length;
  const term = q.trim().toLowerCase();
  const rows = items
    .filter((p) => (filter === 'all' || stateOf(p, 'all') === filter) && (!term || [p.name, p.sku, p.category].filter(Boolean).some((v) => String(v).toLowerCase().includes(term))))
    .sort((a, b) => a.name.localeCompare(b.name));
  const chip = (id: 'all' | State, text: string, n: number, tone: string) => (
    <button
      type="button"
      onClick={() => setFilter(id)}
      className={`px-3.5 py-1.5 text-xs font-bold rounded-full border cursor-pointer ${filter === id ? `${tone} text-white border-transparent` : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
    >
      {text} <span className="opacity-80">{n}</span>
    </button>
  );
  const th = 'px-3 py-2 text-left font-semibold whitespace-nowrap';
  const td = 'px-3 py-2.5 whitespace-nowrap';
  const whs = warehouses?.list || [];

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${whs.length > 2 ? 'max-w-5xl' : 'max-w-3xl'} my-6 border border-gray-200`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-200">
          <span className="w-9 h-9 rounded-lg bg-blue-50 text-[#3949ab] flex items-center justify-center">
            <Package className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-gray-900">Current Stock</h3>
            <p className="text-xs text-gray-500">Opening + purchased − sold − sample − wastage, same as Inventory{whs.length ? ', split by warehouse' : ''}</p>
          </div>
          {onOpenInventory && (
            <button onClick={onOpenInventory} className="ml-auto text-xs text-[#3949ab] hover:underline flex items-center gap-1 cursor-pointer">
              Open Inventory <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button onClick={onClose} title="Close" className={`${onOpenInventory ? '' : 'ml-auto '}p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer`}>
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-5 py-3 flex flex-wrap items-center gap-2 border-b border-gray-100">
          {chip('all', 'All', items.length, 'bg-gray-900')}
          {chip('in', 'In stock', count('in'), 'bg-emerald-600')}
          {chip('low', 'Low', count('low'), 'bg-amber-500')}
          {chip('out', 'Out', count('out'), 'bg-rose-600')}
          <div className="relative ml-auto w-full sm:w-64">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search product…"
              className="w-full text-xs pl-3 pr-8 py-1.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#1a237e] outline-none bg-white"
            />
            <Search className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5" />
          </div>
        </div>
        <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600 sticky top-0">
              <tr>
                <th className={th}>Product</th>
                {whs.map((w) => (
                  <th key={w.id} className={`${th} text-right`}>
                    {w.name}
                  </th>
                ))}
                <th className={`${th} text-right`}>{whs.length ? 'Total' : 'Stock'}</th>
                <th className={`${th} text-right`}>Low stock level</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((p) => {
                const s = stateOf(p, 'all');
                const total = Number(p.quantity || 0);
                return (
                  <tr key={p.id}>
                    <td className={`${td} font-semibold text-gray-900`}>{p.name}</td>
                    {whs.map((w) => {
                      const v = warehouses?.stock[p.id]?.[w.id] || 0;
                      return (
                        <td key={w.id} className={`${td} text-right ${v < 0 ? 'text-rose-600 font-bold' : v === 0 ? 'text-gray-300' : 'text-gray-800'}`}>
                          {v === 0 ? '—' : qty(v)}
                        </td>
                      );
                    })}
                    <td className={`${td} text-right font-bold ${total < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>
                      {qty(total)} <span className="font-normal text-gray-400">{p.unit || ''}</span>
                    </td>
                    <td className={`${td} text-right text-gray-600`}>{Number(p.min_stock || 0) > 0 ? qty(Number(p.min_stock)) : '—'}</td>
                    <td className={td}>
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${pill[s]}`}>{label[s]}</span>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4 + whs.length} className="px-5 py-12 text-center text-gray-400">
                    {items.length === 0 ? 'No products with stock yet' : 'No products match'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>,
    document.body
  );
};
