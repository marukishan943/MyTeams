import React, { useEffect, useMemo, useState } from 'react';
import { Package, X, Tag } from 'lucide-react';
import type { InventoryItem, LedgerRow } from '../../types/crm';
import { purchaseService } from '../../services/purchaseService';

interface InventoryDetailModalProps {
  item: InventoryItem | null;
  isOpen: boolean;
  onClose: () => void;
}

const TYPE_LABEL: Record<LedgerRow['doc_type'], string> = {
  invoice: 'Invoice',
  purchase: 'Purchase',
  opening: 'Opening Stock',
  sample: 'Sample',
  wastage: 'Wastage',
  correction: 'Correction',
  transfer_in: 'Transfer In',
  transfer_out: 'Transfer Out',
};

const fmtQty = (n: number) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const fmtD = (d: string) => {
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-GB');
};

/** Product details + stock ledger (Purchase, Invoice, Opening Stock, Sample, Wastage, Correction) */
export const InventoryDetailModal: React.FC<InventoryDetailModalProps> = ({ item, isOpen, onClose }) => {
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = 'unset';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !item) return;
    setLoading(true);
    setErr('');
    purchaseService
      .fetchLedger(item.id)
      .then(setRows)
      .catch((e) => {
        setRows([]);
        setErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setLoading(false));
  }, [isOpen, item]);

  /** running balance, newest first for display */
  const withBalance = useMemo(() => {
    let bal = 0;
    return rows.map((r) => ({ ...r, balance: (bal += r.qty_in - r.qty_out) })).reverse();
  }, [rows]);
  const sum = (t: LedgerRow['doc_type']) => rows.filter((r) => r.doc_type === t).reduce((s, r) => s + r.qty_in + r.qty_out, 0);
  const lastPurchase = [...rows].reverse().find((r) => r.doc_type === 'purchase' && r.rate != null);

  if (!isOpen || !item) return null;
  const tracked = item.track_stock !== false;

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl my-6 p-6 text-left border border-gray-100" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-3 border-b border-gray-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#1a237e] flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-gray-900 tracking-tight">{item.name}</h3>
              <p className="text-xs text-gray-500 flex items-center gap-1">
                <Tag className="w-3 h-3" /> {item.category || 'General'} {item.hsn_code ? `· HSN ${item.hsn_code}` : ''}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
            <div className="text-gray-500">Current Stock</div>
            <div className={`text-lg font-bold ${tracked && Number(item.quantity) < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>
              {tracked ? `${fmtQty(item.quantity)} ${item.unit || ''}` : 'Not tracked'}
            </div>
          </div>
          <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
            <div className="text-gray-500">Sale Rate</div>
            <div className="text-lg font-bold text-gray-900">₹{Number(item.rate || 0).toLocaleString('en-IN')}</div>
          </div>
          <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
            <div className="text-gray-500">Last Purchase Rate</div>
            <div className="text-lg font-bold text-gray-900">{lastPurchase ? `₹${Number(lastPurchase.rate).toLocaleString('en-IN')}` : '—'}</div>
          </div>
          <div className="bg-gray-50 p-3 rounded-xl border border-gray-200">
            <div className="text-gray-500">Minimum Stock Alert</div>
            <div className="text-lg font-bold text-gray-700">
              {fmtQty(item.min_stock)} {item.unit || ''}
            </div>
          </div>
        </div>

        {tracked && (
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="px-2.5 py-1 rounded border bg-blue-50 text-[#1a237e] border-blue-200">Opening {fmtQty(sum('opening'))}</span>
            <span className="px-2.5 py-1 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">Purchased {fmtQty(sum('purchase'))}</span>
            <span className="px-2.5 py-1 rounded border bg-amber-50 text-amber-700 border-amber-200">Sold {fmtQty(sum('invoice'))}</span>
            <span className="px-2.5 py-1 rounded border bg-violet-50 text-violet-700 border-violet-200">Sample {fmtQty(sum('sample'))}</span>
            <span className="px-2.5 py-1 rounded border bg-rose-50 text-rose-600 border-rose-200">Wastage {fmtQty(sum('wastage'))}</span>
            <span className="px-2.5 py-1 rounded border bg-gray-50 text-gray-700 border-gray-200">
              Corrections {fmtQty(rows.filter((r) => r.doc_type === 'correction').reduce((s, r) => s + r.qty_in - r.qty_out, 0))}
            </span>
          </div>
        )}

        <div className="mt-4 text-xs font-bold text-gray-800 uppercase tracking-wider mb-2">Stock Ledger</div>
        <div className="border border-gray-200 rounded-lg overflow-x-auto max-h-[50vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">Date</th>
                <th className="px-3 py-2 text-left">Type</th>
                <th className="px-3 py-2 text-left">Document</th>
                <th className="px-3 py-2 text-left">Party / Reason</th>
                <th className="px-3 py-2 text-right">In</th>
                <th className="px-3 py-2 text-right">Out</th>
                <th className="px-3 py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                    Loading…
                  </td>
                </tr>
              )}
              {!loading && err && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-rose-600">
                    {err}
                  </td>
                </tr>
              )}
              {!loading && !err && withBalance.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                    No stock movements yet
                  </td>
                </tr>
              )}
              {!loading &&
                withBalance.map((r, i) => (
                  <tr key={`${r.doc_id}-${i}`}>
                    <td className="px-3 py-2 whitespace-nowrap">{fmtD(r.date)}</td>
                    <td className="px-3 py-2">{TYPE_LABEL[r.doc_type] || r.doc_type}</td>
                    <td className="px-3 py-2 font-semibold text-[#1a237e]">{r.doc_label}</td>
                    <td className="px-3 py-2">{r.party || '—'}</td>
                    <td className="px-3 py-2 text-right text-emerald-700 font-semibold">{r.qty_in ? fmtQty(r.qty_in) : ''}</td>
                    <td className="px-3 py-2 text-right text-rose-600 font-semibold">{r.qty_out ? fmtQty(r.qty_out) : ''}</td>
                    <td className={`px-3 py-2 text-right font-bold ${r.balance < 0 ? 'text-rose-600' : 'text-gray-900'}`}>{fmtQty(r.balance)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {tracked && !loading && !err && rows.length > 0 && Math.abs(rows.reduce((s, r) => s + r.qty_in - r.qty_out, 0) - Number(item.quantity)) > 0.001 && (
          <p className="mt-2 text-[11px] text-amber-700">Stock is being recalculated. Refresh the list to see the latest figure.</p>
        )}

        <div className="mt-5 flex justify-end">
          <button onClick={onClose} className="px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-xl text-xs font-semibold shadow-xs cursor-pointer">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
