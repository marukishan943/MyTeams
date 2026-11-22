import React from 'react';
import { PackageCheck, Truck } from 'lucide-react';
import type { DispatchInfo } from '../../types/crm';

export type DispatchChoiceValue = 'department' | 'self';

/** The dispatch record a new invoice starts with, from the sales person's choice. */
export const newDispatch = (choice: DispatchChoiceValue, by: string): DispatchInfo => {
  const at = new Date().toISOString();
  return choice === 'self'
    ? { status: 'done', mode: 'self', sent_by: by, done_by: by, done_at: at, date: at.slice(0, 10) }
    : { status: 'pending', mode: 'department', sent_by: by, sent_at: at };
};

/** "Send to Dispatch" / "Self Dispatch Done" — shown when an invoice is created or a Proforma Invoice is converted */
export const DispatchChoice: React.FC<{
  value: DispatchChoiceValue;
  onChange: (v: DispatchChoiceValue) => void;
  className?: string;
}> = ({ value, onChange, className = '' }) => {
  const opt = (id: DispatchChoiceValue, title: string, hint: string, Icon: typeof Truck) => (
    <button
      type="button"
      onClick={() => onChange(id)}
      className={`flex-1 text-left rounded-xl border px-3 py-2.5 transition-colors cursor-pointer ${
        value === id ? 'border-[#1a237e] bg-blue-50/60 ring-1 ring-[#1a237e]' : 'border-gray-200 bg-white hover:bg-gray-50'
      }`}
    >
      <span className={`flex items-center gap-1.5 text-xs font-bold ${value === id ? 'text-[#1a237e]' : 'text-gray-700'}`}>
        <Icon className="w-4 h-4" /> {title}
      </span>
      <span className="block text-[11px] text-gray-500 mt-0.5">{hint}</span>
    </button>
  );
  return (
    <div className={className}>
      <div className="text-xs font-semibold text-gray-700 mb-1.5">Dispatch</div>
      <div className="flex flex-col sm:flex-row gap-2">
        {opt('department', 'Send to Dispatch', 'Dispatch department adds the courier / tracking details', Truck)}
        {opt('self', 'Self Dispatch Done', 'You have already dispatched it yourself', PackageCheck)}
      </div>
    </div>
  );
};
