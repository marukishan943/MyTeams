import React from 'react';

export interface TotalItem {
  label: string;
  value: number;
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'gray';
  /** prefix with ₹ (default true) */
  currency?: boolean;
}

const TONES: Record<NonNullable<TotalItem['tone']>, string> = {
  blue: 'bg-blue-50 text-[#1a237e] border-blue-200',
  green: 'bg-emerald-50 text-[#059669] border-emerald-200',
  amber: 'bg-amber-50 text-[#d97706] border-amber-200',
  red: 'bg-rose-50 text-rose-600 border-rose-200',
  gray: 'bg-gray-50 text-gray-700 border-gray-200',
};

/** Summary figures shown at the top-left of a list (e.g. Total ₹4,86,808 · Paid ₹4,86,808 · Due ₹0). */
export const TotalsStrip: React.FC<{ items: TotalItem[] }> = ({ items }) => (
  <div className="w-full bg-white px-4 py-2 border-b border-gray-200 flex flex-wrap items-center justify-start gap-2 text-xs">
    {items.map((it) => (
      <div key={it.label} className={`px-3 py-1 rounded border font-bold whitespace-nowrap ${TONES[it.tone || 'blue']}`}>
        <span className="font-semibold">{it.label}</span>{' '}
        <span>
          {it.currency === false ? '' : '₹'}
          {Number(it.value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </span>
      </div>
    ))}
  </div>
);
