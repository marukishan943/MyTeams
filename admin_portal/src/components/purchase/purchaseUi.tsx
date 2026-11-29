import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal, Search } from 'lucide-react';
import type { StockAdjustmentType } from '../../types/crm';

export const inputCls =
  'w-full text-xs border border-gray-300 rounded-md px-2.5 py-2 bg-white focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none';
export const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
export const btnPrimary =
  'flex items-center justify-center gap-1.5 px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-md text-xs font-semibold shadow-2xs cursor-pointer disabled:opacity-60';
export const btnSecondary =
  'flex items-center justify-center gap-1.5 px-4 py-2 border border-gray-300 text-gray-700 hover:bg-gray-50 rounded-md text-xs font-semibold cursor-pointer';

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const ADJ_META: Record<StockAdjustmentType, { label: string; pill: string; hint: string }> = {
  opening: { label: 'Opening Stock', pill: 'bg-blue-50 text-[#1a237e] border-blue-200', hint: 'Adds stock. Enter once per product to start with the real quantity.' },
  sample: { label: 'Sample', pill: 'bg-violet-50 text-violet-700 border-violet-200', hint: 'Removes stock. Product given free as a sample.' },
  wastage: { label: 'Wastage / Damage', pill: 'bg-rose-50 text-rose-600 border-rose-200', hint: 'Removes stock. Product damaged, expired or wasted.' },
  correction: { label: 'Stock Correction', pill: 'bg-amber-50 text-amber-700 border-amber-200', hint: 'Use + to add or − to remove, to match a physical count.' },
};

export const PAY_META: Record<'unpaid' | 'partial' | 'paid' | 'cancelled', { label: string; pill: string }> = {
  unpaid: { label: 'Unpaid', pill: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]' },
  partial: { label: 'Partially Paid', pill: 'bg-[#dbeafe] text-[#2563eb] border-[#bfdbfe]' },
  paid: { label: 'Fully Paid', pill: 'bg-[#d1fae5] text-[#059669] border-[#a7f3d0]' },
  cancelled: { label: 'Cancelled', pill: 'bg-[#fee2e2] text-[#ef4444] border-[#fecaca]' },
};

export function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open, close]);
  return ref;
}

export interface MenuAction {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  danger?: boolean;
}

/** "..." menu like the Sales lists */
export const RowMenu: React.FC<{ actions: MenuAction[] }> = ({ actions }) => {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  if (!actions.length) return null;
  return (
    <div className="relative inline-block" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="p-1.5 rounded hover:bg-gray-100 text-[#1a237e] cursor-pointer"
        title="More actions"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-44 bg-white rounded-md shadow-xl border border-gray-200 py-1.5 text-left">
          {actions.map((a) => (
            <button
              key={a.label}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                a.onClick();
              }}
              className={`w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-gray-50 cursor-pointer text-xs ${a.danger ? 'text-rose-600' : 'text-gray-700'}`}
            >
              <a.icon className={`w-4 h-4 ${a.danger ? 'text-rose-500' : 'text-[#1a237e]'}`} /> {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export interface PickOption {
  id: string;
  title: string;
  subtitle?: string;
  search?: string;
  /** small label shown beside the title (e.g. "Customer" / "Lead" when one list holds both) */
  badge?: string;
}

/** Searchable dropdown (vendors, customers, leads) */
export const SearchPicker: React.FC<{
  options: PickOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  icon?: React.ComponentType<{ className?: string }>;
}> = ({ options, value, onChange, placeholder = 'Please Select', icon: Icon }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useOutsideClose(open, () => setOpen(false));
  const selected = options.find((o) => o.id === value);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const src = s ? options.filter((o) => [o.title, o.subtitle, o.search, o.badge].filter(Boolean).some((v) => String(v).toLowerCase().includes(s))) : options;
    return src.slice(0, 60);
  }, [q, options]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} className={`${inputCls} flex items-center gap-2 text-left cursor-pointer`}>
        {Icon && <Icon className="w-3.5 h-3.5 text-gray-400 shrink-0" />}
        <span className={`flex-1 truncate ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
          {selected ? selected.title : placeholder}
          {selected?.badge && <span className="ml-2 px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 text-[10px] font-semibold align-middle">{selected.badge}</span>}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-gray-200 rounded-md shadow-xl">
          <div className="p-2 border-b border-gray-100 relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-4 top-4" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className={`${inputCls} pl-7`} />
          </div>
          <div className="max-h-60 overflow-y-auto text-xs">
            {results.length === 0 && <div className="px-3 py-3 text-gray-400">No results found</div>}
            {results.map((o) => (
              <button
                type="button"
                key={o.id}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                  setQ('');
                }}
                className={`w-full text-left px-3 py-2 hover:bg-blue-50 cursor-pointer ${o.id === value ? 'bg-blue-50' : ''}`}
              >
                <div className="font-semibold text-gray-800">
                  {o.title}
                  {o.badge && <span className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold align-middle ${o.badge === 'Lead' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{o.badge}</span>}
                </div>
                {o.subtitle && <div className="text-[11px] text-gray-500">{o.subtitle}</div>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/** Centered dialog shell (same look as the Sales dialogs) */
export const Dialog: React.FC<{
  title: string;
  onClose: () => void;
  width?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ title, onClose, width = 'max-w-2xl', children, footer }) => {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = 'unset';
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center p-4 overflow-y-auto">
      <div className={`bg-white rounded-xl shadow-2xl w-full ${width} my-6 border border-gray-100`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100 bg-gray-50/50 rounded-t-xl">
          <h3 className="text-base font-semibold text-gray-800">{title}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 cursor-pointer text-lg leading-none">
            ×
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-gray-100 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
};
