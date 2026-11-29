import React from 'react';
import { Plus, X } from 'lucide-react';
import type { ExtraContact } from '../../types/crm';

interface ExtraContactsEditorProps {
  kind: 'phone' | 'email';
  items: ExtraContact[];
  onChange: (items: ExtraContact[]) => void;
}

const inputCls =
  'h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';

/** "Add more contact number / email": optional extra rows under Phone / Email; the main one stays the first. */
export const ExtraContactsEditor: React.FC<ExtraContactsEditorProps> = ({ kind, items, onChange }) => {
  const isPhone = kind === 'phone';
  const set = (i: number, patch: Partial<ExtraContact>) => onChange(items.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-1.5">
      {items.map((it, i) => (
        <div key={i} className="space-y-1 rounded-lg bg-gray-50/70 border border-gray-100 p-1.5">
          <div className="flex items-center gap-1.5">
            <input
              type={isPhone ? 'tel' : 'email'}
              value={it.value}
              onChange={(e) => set(i, { value: e.target.value })}
              placeholder={isPhone ? 'Another number' : 'Another email'}
              className={`${inputCls} flex-1 min-w-0`}
            />
            <button type="button" onClick={() => onChange(items.filter((_, idx) => idx !== i))} className="p-1 text-gray-400 hover:text-rose-600 cursor-pointer shrink-0" title="Remove">
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            type="text"
            value={it.label || ''}
            onChange={(e) => set(i, { label: e.target.value })}
            placeholder="Label (optional) e.g. Office"
            list={`extra-${kind}-labels`}
            className={`${inputCls} w-full h-8 bg-white`}
          />
        </div>
      ))}
      <datalist id={`extra-${kind}-labels`}>
        {(isPhone ? ['Mobile', 'Office', 'Home', 'Owner', 'Accounts', 'Purchase'] : ['Office', 'Personal', 'Accounts', 'Purchase']).map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <button
        type="button"
        onClick={() => onChange([...items, { value: '' }])}
        className="inline-flex items-center gap-1 text-xs font-semibold text-[#3949ab] hover:underline cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" /> {isPhone ? 'Add more contact number' : 'Add more email'}
      </button>
    </div>
  );
};
