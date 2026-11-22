import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CompanyConfig, CustomerCategoryConfig } from '../../types/crm';
import { supabase } from '../../lib/supabase';
import { settingsService, BOOTSTRAP_COLORS } from '../../services/settingsService';
import { SettingsListManager, Badge, ColorSelect, btnPrimary, inputCls, labelCls } from './SettingsListManager';
import { CustomFieldsManager } from './CustomFieldsManager';
import { SettingsTabs, Toggle } from './SettingsTabs';

import { confirmDialog } from '../common/confirmDialog';
type Tab = 'settings' | 'categories' | 'territories' | 'industries' | 'fields';
type CustomerSettings = NonNullable<CompanyConfig['customer_settings']>;

const hexToName = (hex: string) => Object.entries(BOOTSTRAP_COLORS).find(([, h]) => h.toLowerCase() === (hex || '').toLowerCase())?.[0] || hex;

export const CustomerSettingsPanel: React.FC<{ onConfigChanged?: () => void }> = ({ onConfigChanged }) => {
  const [tab, setTab] = useState<Tab>('settings');
  const [cs, setCs] = useState<CustomerSettings>({ optional_phone: false, contacts_duplicate: false, multiple_contacts: false, gst_compulsory: false });
  const [saved, setSaved] = useState('');
  const [cats, setCats] = useState<CustomerCategoryConfig[]>([]);
  const [editCat, setEditCat] = useState<Partial<CustomerCategoryConfig> | null>(null);

  const loadCats = async () => {
    const { data } = await supabase.from('customer_categories').select('*').order('order_no');
    setCats((data as CustomerCategoryConfig[]) || []);
  };

  useEffect(() => {
    settingsService.fetchCompany().then((c) => c?.customer_settings && setCs(c.customer_settings));
    loadCats();
  }, []);

  const updateSetting = async (key: keyof CustomerSettings, v: boolean) => {
    const next = { ...cs, [key]: v };
    setCs(next);
    try {
      await settingsService.saveCompany({ customer_settings: next });
      setSaved('Saved');
      setTimeout(() => setSaved(''), 1500);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const saveCat = async () => {
    if (!editCat?.name?.trim()) return;
    const row = { name: editCat.name.trim(), color: editCat.color || '#007bff', order_no: editCat.order_no ?? cats.length + 1 };
    const res = editCat.id
      ? await supabase.from('customer_categories').update(row).eq('id', editCat.id)
      : await supabase.from('customer_categories').insert([row]);
    if (res.error) return alert(res.error.message);
    setEditCat(null);
    await loadCats();
    onConfigChanged?.();
  };

  const deleteCat = async (c: CustomerCategoryConfig) => {
    const { count } = await supabase.from('customers').select('id', { count: 'exact', head: true }).eq('category', c.name);
    if ((count || 0) > 0) return alert(`"${c.name}" is used by ${count} customers.`);
    if (!(await confirmDialog(`Delete category "${c.name}"?`))) return;
    await supabase.from('customer_categories').delete().eq('id', c.id);
    await loadCats();
    onConfigChanged?.();
  };

  return (
    <div className="space-y-4">
      <h2 className="text-base font-bold text-gray-900">Customer Settings</h2>
      <SettingsTabs
        tabs={[
          { id: 'settings', label: 'Settings' },
          { id: 'categories', label: 'Categories' },
          { id: 'territories', label: 'Territories' },
          { id: 'industries', label: 'Industries' },
          { id: 'fields', label: 'Custom Fields' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'settings' && (
        <div className="bg-white border border-gray-200 rounded-lg px-5 py-2 max-w-2xl">
          <Toggle label="Optional Phone" hint="Allow saving a customer without a phone number." checked={cs.optional_phone} onChange={(v) => updateSetting('optional_phone', v)} />
          <Toggle label="Contacts Duplicate" hint="Allow more than one customer with the same phone number." checked={cs.contacts_duplicate} onChange={(v) => updateSetting('contacts_duplicate', v)} />
          <Toggle label="Multiple Contacts" hint="Allow multiple contact persons under one customer." checked={cs.multiple_contacts} onChange={(v) => updateSetting('multiple_contacts', v)} />
          <Toggle label="GST Compulsory" hint="Require a GST number when adding a customer." checked={cs.gst_compulsory} onChange={(v) => updateSetting('gst_compulsory', v)} />
          {saved && <div className="text-[11px] text-emerald-600 pb-2">{saved}</div>}
        </div>
      )}

      {tab === 'categories' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button className={btnPrimary} onClick={() => setEditCat({ name: '', color: '#007bff' })}>
              <Plus className="w-3.5 h-3.5" /> Add Category
            </button>
          </div>
          <div className="bg-white border border-gray-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-[#f8fafc] text-gray-600">
                <tr><th className="text-left px-3 py-2.5 font-semibold">Name</th><th className="w-20"></th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cats.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2.5"><Badge name={c.name} color={c.color} isDefault={c.is_default} /></td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button onClick={() => setEditCat(c)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                      {!c.is_default && (
                        <button onClick={() => deleteCat(c)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Modal isOpen={!!editCat} onClose={() => setEditCat(null)} title={editCat?.id ? 'Edit Category' : 'Add Category'} maxWidth="md">
            {editCat && (
              <div className="space-y-3">
                <div>
                  <label className={labelCls}>Name</label>
                  <input className={inputCls} value={editCat.name || ''} onChange={(e) => setEditCat({ ...editCat, name: e.target.value })} />
                </div>
                <div>
                  <label className={labelCls}>Color</label>
                  <ColorSelect value={hexToName(editCat.color || '')} onChange={(v) => setEditCat({ ...editCat, color: BOOTSTRAP_COLORS[v] || v })} />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                  <button onClick={() => setEditCat(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
                  <button className={btnPrimary} onClick={saveCat}>Save</button>
                </div>
              </div>
            )}
          </Modal>
        </div>
      )}

      {tab === 'territories' && <SettingsListManager listType="territory" addLabel="Add Territory" />}
      {tab === 'industries' && <SettingsListManager listType="industry" addLabel="Add Industry" />}
      {tab === 'fields' && <CustomFieldsManager module="contact" onChanged={onConfigChanged} />}
    </div>
  );
};
