import React from 'react';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { InventoryItem } from '../../types/crm';

/**
 * Warning on the dashboard when a product's stock is at or below the "Low Stock Level" set for it
 * (Settings → Sales Settings → Products). Products without a level (0) never trigger it. Gone as soon as stock is added.
 */
export const LowStockAlert: React.FC<{ items: InventoryItem[]; onOpen?: () => void }> = ({ items, onOpen }) => {
  const low = items
    .filter((p) => p.track_stock !== false && Number(p.min_stock) > 0 && Number(p.quantity || 0) <= Number(p.min_stock))
    .map((p) => ({ p, out: Number(p.quantity || 0) <= 0 }))
    .sort((a, b) => Number(b.out) - Number(a.out) || Number(a.p.quantity) - Number(b.p.quantity));
  if (low.length === 0) return null;
  const outCount = low.filter((x) => x.out).length;
  const qty = (p: InventoryItem) => Number(p.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });

  return (
    <div role="alert" className={`rounded-xl border px-4 py-3 flex flex-wrap items-start gap-3 ${outCount > 0 ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
      <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${outCount > 0 ? 'text-rose-600' : 'text-amber-600'}`} />
      <div className="flex-1 min-w-0">
        <div className={`text-sm font-bold ${outCount > 0 ? 'text-rose-800' : 'text-amber-800'}`}>
          Low stock: {low.length} product{low.length === 1 ? '' : 's'} {outCount > 0 ? `(${outCount} out of stock)` : 'running low'}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {low.map(({ p, out }) => (
            <span
              key={p.id}
              title={`Low stock level: ${p.min_stock} ${p.unit || ''}`}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${out ? 'bg-white text-rose-700 border-rose-300' : 'bg-white text-amber-800 border-amber-300'}`}
            >
              {p.name}
              <span className="font-normal">{out ? 'out of stock' : `${qty(p)} ${p.unit || ''} left`}</span>
            </span>
          ))}
        </div>
      </div>
      {onOpen && (
        <button onClick={onOpen} className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer shrink-0 mt-0.5">
          View Inventory <ArrowRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
