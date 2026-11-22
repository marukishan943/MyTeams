import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { SettingsListItem, SettingsListType } from '../../types/crm';
import { BOOTSTRAP_COLORS, colorHex, settingsService } from '../../services/settingsService';

import { confirmDialog } from '../common/confirmDialog';
interface Props {
  listType: SettingsListType;
  addLabel: string;
  withShortCode?: boolean;
  withColor?: boolean;
  /** Optional extra fields rendered in the add/edit dialog */
  renderExtra?: (extra: Record<string, unknown>, setExtra: (e: Record<string, unknown>) => void) => React.ReactNode;
  /** Optional extra table columns */
  extraColumns?: { label: string; render: (item: SettingsListItem) => React.ReactNode }[];
  defaultExtra?: Record<string, unknown>;
  onChanged?: () => void;
}

export const btnPrimary =
  'inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold cursor-pointer disabled:opacity-50';
export const inputCls = 'w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs focus:ring-2 focus:ring-[#3949ab] outline-none';
export const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

export const ColorSelect: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => (
  <div className="flex items-center gap-2">
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Please Select</option>
      {Object.keys(BOOTSTRAP_COLORS).map((c) => (
        <option key={c} value={c}>
          {c.charAt(0).toUpperCase() + c.slice(1)}
        </option>
      ))}
    </select>
    <span className="w-6 h-6 rounded shrink-0 border border-gray-200" style={{ backgroundColor: colorHex(value) }} />
  </div>
);

export const Badge: React.FC<{ name: string; color?: string; isDefault?: boolean }> = ({ name, color, isDefault }) => (
  <span className="inline-flex items-center gap-2">
    <span
      className="px-2 py-0.5 rounded-full text-[11px] font-semibold border"
      style={color ? { color: colorHex(color), borderColor: colorHex(color), backgroundColor: `${colorHex(color)}14` } : undefined}
    >
      {name}
    </span>
    {isDefault && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">Default</span>}
  </span>
);

export const SettingsListManager: React.FC<Props> = ({
  listType,
  addLabel,
  withShortCode,
  withColor,
  renderExtra,
  extraColumns = [],
  defaultExtra = {},
  onChanged,
}) => {
  const [items, setItems] = useState<SettingsListItem[]>([]);
  const [editing, setEditing] = useState<Partial<SettingsListItem> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => settingsService.fetchList(listType).then(setItems);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listType]);

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      await settingsService.saveListItem({ ...editing, list_type: listType });
      setEditing(null);
      await load();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: SettingsListItem) => {
    if (!(await confirmDialog(`Are you sure want to delete "${item.name}"?`))) return;
    try {
      await settingsService.deleteListItem(item.id);
      await load();
      onChanged?.();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button className={btnPrimary} onClick={() => setEditing({ name: '', short_code: '', color: '', extra: { ...defaultExtra }, order_no: items.length + 1 })}>
          <Plus className="w-3.5 h-3.5" /> {addLabel}
        </button>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#f8fafc] text-gray-600">
            <tr>
              {withShortCode && <th className="text-left px-3 py-2.5 font-semibold">Short Code</th>}
              <th className="text-left px-3 py-2.5 font-semibold">Name</th>
              {extraColumns.map((c) => (
                <th key={c.label} className="text-left px-3 py-2.5 font-semibold">{c.label}</th>
              ))}
              <th className="w-20"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.length === 0 && (
              <tr>
                <td colSpan={3 + extraColumns.length} className="text-center py-6 text-gray-400">No records found</td>
              </tr>
            )}
            {items.map((it) => (
              <tr key={it.id} className="hover:bg-gray-50/60">
                {withShortCode && <td className="px-3 py-2.5 font-mono">{it.short_code}</td>}
                <td className="px-3 py-2.5">
                  <Badge name={it.name} color={withColor ? it.color : undefined} isDefault={it.is_default} />
                </td>
                {extraColumns.map((c) => (
                  <td key={c.label} className="px-3 py-2.5">{c.render(it)}</td>
                ))}
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <button onClick={() => setEditing(it)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer" title="Edit">
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  {!it.is_default && (
                    <button onClick={() => remove(it)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer" title="Delete">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit' : addLabel} maxWidth="md">
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}
            {withShortCode && (
              <div>
                <label className={labelCls}>Short Code</label>
                <input className={inputCls} value={editing.short_code || ''} onChange={(e) => setEditing({ ...editing, short_code: e.target.value })} />
              </div>
            )}
            <div>
              <label className={labelCls}>{withShortCode ? 'Unit Name' : 'Name'} <span className="text-rose-500">*</span></label>
              <input className={inputCls} value={editing.name || ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
            </div>
            {withColor && (
              <div>
                <label className={labelCls}>Color</label>
                <ColorSelect value={editing.color || ''} onChange={(v) => setEditing({ ...editing, color: v })} />
              </div>
            )}
            {renderExtra?.(editing.extra || {}, (extra) => setEditing({ ...editing, extra }))}
            <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
              <button onClick={() => setEditing(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
              <button onClick={save} disabled={busy} className={btnPrimary}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
