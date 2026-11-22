import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CrmConfig, CustomForm, KpiConfig } from '../../types/crm';
import { settingsService } from '../../services/settingsService';
import { btnPrimary, inputCls, labelCls } from './SettingsListManager';

import { confirmDialog } from '../common/confirmDialog';
import { SettingsTabs } from './SettingsTabs';
import { TargetPlansPanel } from './TargetPlansPanel';
const MODULES: { id: KpiConfig['module']; label: string }[] = [
  { id: 'leads', label: 'Leads' },
  { id: 'customers', label: 'Customers' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'forms', label: 'Forms' },
];

export const PerformanceSettingsPanel: React.FC<{ config: CrmConfig }> = ({ config }) => {
  const [tab, setTab] = useState<'kpis' | 'targets'>('kpis');
  const [kpis, setKpis] = useState<KpiConfig[]>([]);
  const [forms, setForms] = useState<CustomForm[]>([]);
  const [editing, setEditing] = useState<Partial<KpiConfig> | null>(null);
  const [error, setError] = useState('');

  const load = () => settingsService.fetchKpis().then(setKpis);
  useEffect(() => {
    load();
    settingsService.fetchForms().then(setForms);
  }, []);

  // Field + option choices per module (same as UpTeams "Add KPI")
  const fieldsFor = useMemo(
    () => (m?: string): { id: string; label: string; options: string[] }[] => {
      switch (m) {
        case 'leads':
          return [
            { id: 'source', label: 'Source', options: config.sources.map((s) => s.name) },
            { id: 'stage_converted', label: 'Stage Converted', options: config.stages.map((s) => s.name) },
          ];
        case 'customers':
          return [
            { id: 'category', label: 'Category', options: config.customerCategories.map((c) => c.name) },
            { id: 'created', label: 'Created', options: [] },
          ];
        case 'invoices':
          return [{ id: 'paid', label: 'Paid', options: [] }];
        case 'forms':
          return forms.map((f) => ({ id: `form:${f.id}`, label: f.name, options: [] }));
        default:
          return [];
      }
    },
    [config, forms]
  );

  const labelOf = (k: KpiConfig) => fieldsFor(k.module).find((f) => f.id === k.field)?.label || k.field;

  const save = async () => {
    if (!editing) return;
    setError('');
    try {
      await settingsService.saveKpi(editing);
      setEditing(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const fields = fieldsFor(editing?.module);
  const options = fields.find((f) => f.id === editing?.field)?.options || [];

  const tabs = (
    <SettingsTabs
      tabs={[
        { id: 'kpis', label: 'KPIs' },
        { id: 'targets', label: 'Targets' },
      ]}
      active={tab}
      onChange={setTab}
    />
  );

  if (tab === 'targets')
    return (
      <div className="space-y-4">
        {tabs}
        <TargetPlansPanel />
      </div>
    );

  return (
    <div className="space-y-4">
      {tabs}
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-gray-900">KPIs</h2>
        <button className={btnPrimary} onClick={() => setEditing({ name: '', module: undefined, field: '', option: '' })}>
          <Plus className="w-3.5 h-3.5" /> Add KPI
        </button>
      </div>
      <div className="bg-white border border-gray-200 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-[#f8fafc] text-gray-600">
            <tr>
              {['Name', 'Module', 'Field', 'Option'].map((h) => <th key={h} className="text-left px-3 py-2.5 font-semibold">{h}</th>)}
              <th className="w-20"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {kpis.length === 0 && <tr><td colSpan={5} className="text-center py-6 text-gray-400">No records found</td></tr>}
            {kpis.map((k) => (
              <tr key={k.id}>
                <td className="px-3 py-2.5 font-semibold">{k.name}</td>
                <td className="px-3 py-2.5">{MODULES.find((m) => m.id === k.module)?.label}</td>
                <td className="px-3 py-2.5">{labelOf(k)}</td>
                <td className="px-3 py-2.5">{k.option}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <button onClick={() => setEditing(k)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                  <button onClick={async () => (await confirmDialog(`Delete KPI "${k.name}"?`)) && settingsService.deleteKpi(k.id).then(load)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit KPI' : 'Add KPI'} maxWidth="md">
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}
            <div>
              <label className={labelCls}>Name <span className="text-rose-500">*</span></label>
              <input className={inputCls} value={editing.name || ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div>
              <label className={labelCls}>Module <span className="text-rose-500">*</span></label>
              <select className={inputCls} value={editing.module || ''} onChange={(e) => setEditing({ ...editing, module: e.target.value as KpiConfig['module'], field: '', option: '' })}>
                <option value="">Please Select</option>
                {MODULES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Field <span className="text-rose-500">*</span></label>
              <select className={inputCls} value={editing.field || ''} onChange={(e) => setEditing({ ...editing, field: e.target.value, option: '' })}>
                <option value="">Please Select</option>
                {fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Option</label>
              <select className={inputCls} value={editing.option || ''} onChange={(e) => setEditing({ ...editing, option: e.target.value })} disabled={!options.length}>
                <option value="">Please Select</option>
                {options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
              <button onClick={() => setEditing(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
              <button className={btnPrimary} onClick={save}>Save</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
