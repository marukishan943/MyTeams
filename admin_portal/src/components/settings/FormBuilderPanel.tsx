import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2, ArrowLeft, Save } from 'lucide-react';
import type { CustomForm } from '../../types/crm';
import { settingsService } from '../../services/settingsService';
import { btnPrimary, inputCls, labelCls } from './SettingsListManager';
import { CustomFieldsManager } from './CustomFieldsManager';

import { confirmDialog } from '../common/confirmDialog';
const ROLES = ['Admin', 'Manager', 'Staff'] as const;
type Perm = CustomForm['role_permissions'][string];
const defaultPerms = (): CustomForm['role_permissions'] => ({
  Admin: { enabled: true, add: true, edit: true, delete: true },
  Manager: { enabled: false, add: false, edit: false, delete: false },
  Staff: { enabled: false, add: false, edit: false, delete: false },
});

export const FormBuilderPanel: React.FC = () => {
  const [forms, setForms] = useState<CustomForm[]>([]);
  const [editing, setEditing] = useState<Partial<CustomForm> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => settingsService.fetchForms().then(setForms);
  useEffect(() => {
    load();
  }, []);

  const setPerm = (role: string, key: keyof Perm, v: boolean) => {
    if (!editing) return;
    const perms = { ...(editing.role_permissions || defaultPerms()) };
    const cur = { ...(perms[role] || { enabled: false, add: false, edit: false, delete: false }), [key]: v };
    if (key === 'enabled' && !v) Object.assign(cur, { add: false, edit: false, delete: false });
    if (key !== 'enabled' && v) cur.enabled = true;
    perms[role] = cur;
    setEditing({ ...editing, role_permissions: perms });
  };

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      const saved = await settingsService.saveForm({ ...editing, role_permissions: editing.role_permissions || defaultPerms() });
      setEditing(saved);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: CustomForm) => {
    if (!(await confirmDialog(`Delete form "${f.name}" with all its sections and fields?`))) return;
    await settingsService.deleteForm(f.id);
    load();
  };

  if (editing) {
    const perms = editing.role_permissions || defaultPerms();
    return (
      <div className="space-y-4">
        <button onClick={() => { setEditing(null); load(); }} className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to forms
        </button>
        <h2 className="text-base font-bold text-gray-900">{editing.id ? `Edit Form #${editing.display_id}` : 'Add Form'}</h2>
        {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}
        <div className="bg-white border border-gray-200 rounded-lg p-5 space-y-4">
          <div className="max-w-md">
            <label className={labelCls}>Name <span className="text-rose-500">*</span></label>
            <input className={inputCls} value={editing.name || ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Permissions</label>
            <table className="text-xs border border-gray-200 rounded-lg overflow-hidden">
              <tbody className="divide-y divide-gray-100">
                {ROLES.map((r) => (
                  <tr key={r}>
                    <td className="px-3 py-2">
                      <label className="flex items-center gap-2 font-semibold">
                        <input type="checkbox" checked={!!perms[r]?.enabled} onChange={(e) => setPerm(r, 'enabled', e.target.checked)} /> {r}
                      </label>
                    </td>
                    {(['add', 'edit', 'delete'] as const).map((k) => (
                      <td key={k} className="px-3 py-2">
                        <label className="flex items-center gap-1.5 capitalize">
                          <input type="checkbox" checked={!!perms[r]?.[k]} onChange={(e) => setPerm(r, k, e.target.checked)} /> {k}
                        </label>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <button className={btnPrimary} disabled={busy} onClick={save}><Save className="w-3.5 h-3.5" /> {busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
        {editing.id ? (
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-800">Form Fields</h3>
            <CustomFieldsManager module={`form:${editing.id}`} />
          </div>
        ) : (
          <p className="text-xs text-gray-500">Save the form to start adding sections and fields.</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-gray-900">Form Builder</h2>
        <button className={btnPrimary} onClick={() => setEditing({ name: '', role_permissions: defaultPerms(), is_active: true })}>
          <Plus className="w-3.5 h-3.5" /> Add Form
        </button>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-[#f8fafc] text-gray-600">
            <tr>
              <th className="text-left px-3 py-2.5 font-semibold w-20">ID</th>
              <th className="text-left px-3 py-2.5 font-semibold">Name</th>
              <th className="text-left px-3 py-2.5 font-semibold">Roles</th>
              <th className="w-20"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {forms.length === 0 && <tr><td colSpan={4} className="text-center py-6 text-gray-400">No records found</td></tr>}
            {forms.map((f) => (
              <tr key={f.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setEditing(f)}>
                <td className="px-3 py-2.5 font-mono text-[#1a237e] font-bold">{f.display_id}</td>
                <td className="px-3 py-2.5 font-semibold">{f.name}</td>
                <td className="px-3 py-2.5">{ROLES.filter((r) => f.role_permissions?.[r]?.enabled).join(', ')}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => setEditing(f)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                  <button onClick={() => remove(f)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
