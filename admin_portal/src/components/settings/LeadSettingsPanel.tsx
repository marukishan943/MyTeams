import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2, Save, X } from 'lucide-react';
import type { CrmConfig, LeadSourceConfig, LeadStageConfig } from '../../types/crm';
import { crmConfigService } from '../../services/crmConfigService';
import { CustomFieldsManager } from './CustomFieldsManager';

import { confirmDialog } from '../common/confirmDialog';
interface LeadSettingsPanelProps {
  onConfigChanged?: () => void;
}

type SubTab = 'stages' | 'sources' | 'campaigns' | 'fields';

const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer';
const input = 'border border-gray-300 rounded px-2 py-1.5 text-xs w-full';

export const LeadSettingsPanel: React.FC<LeadSettingsPanelProps> = ({ onConfigChanged }) => {
  const [sub, setSub] = useState<SubTab>('stages');
  const [config, setConfig] = useState<CrmConfig | null>(null);
  const [error, setError] = useState('');
  const [editStage, setEditStage] = useState<Partial<LeadStageConfig> | null>(null);
  const [editSource, setEditSource] = useState<Partial<LeadSourceConfig> | null>(null);
  const [editCampaign, setEditCampaign] = useState<{ id?: string; name: string } | null>(null);

  const reload = async () => {
    setConfig(await crmConfigService.fetchConfig());
    onConfigChanged?.();
  };

  useEffect(() => {
    crmConfigService.fetchConfig().then(setConfig);
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!config) return <div className="text-xs text-gray-400 p-6">Loading lead settings…</div>;

  const tab = (id: SubTab, label: string) => (
    <button
      key={id}
      onClick={() => setSub(id)}
      className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
        sub === id ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
      }`}
    >
      {label}
    </button>
  );

  const stagesByStatus = (status: 'open' | 'closed') =>
    config.stages.filter((s) => s.status === status).sort((a, b) => a.order_no - b.order_no);

  return (
    <div className="space-y-4">
      <h2 className="text-base font-bold text-gray-900">Lead Settings</h2>
      <div className="flex border-b border-gray-200">
        {tab('stages', 'Lead Stages')}
        {tab('sources', 'Lead Sources')}
        {tab('campaigns', 'Lead Campaigns')}
        {tab('fields', 'Custom Fields')}
      </div>
      {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}

      {/* ── STAGES ── */}
      {sub === 'stages' && (
        <div className="space-y-4">
          <button onClick={() => setEditStage({ name: '', color: '#007bff', status: 'open', order_no: config.stages.filter((s) => s.status === 'open').length + 1 })} className={`${btn} bg-[#1a237e] text-white`}>
            <Plus className="w-3.5 h-3.5" /> Add Lead Stage
          </button>
          {editStage && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end bg-gray-50 p-3 rounded border border-gray-200">
              <div className="sm:col-span-2">
                <label className="text-[11px] font-semibold text-gray-600">Name</label>
                <input className={input} value={editStage.name || ''} onChange={(e) => setEditStage({ ...editStage, name: e.target.value })} />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-gray-600">Color</label>
                <input type="color" className="w-full h-[30px] border border-gray-300 rounded" value={editStage.color || '#007bff'} onChange={(e) => setEditStage({ ...editStage, color: e.target.value })} />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-gray-600">Status</label>
                <select className={input} value={editStage.status} onChange={(e) => setEditStage({ ...editStage, status: e.target.value as 'open' | 'closed' })}>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-gray-600">Order</label>
                <input type="number" className={input} value={editStage.order_no ?? 0} onChange={(e) => setEditStage({ ...editStage, order_no: Number(e.target.value) })} />
              </div>
              <div className="flex gap-1.5">
                <button disabled={!editStage.name?.trim()} onClick={() => run(async () => { await crmConfigService.saveStage(editStage); setEditStage(null); })} className={`${btn} bg-emerald-600 text-white disabled:opacity-50`}>
                  <Save className="w-3.5 h-3.5" /> Save
                </button>
                <button onClick={() => setEditStage(null)} className={`${btn} border border-gray-300 bg-white`}><X className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          )}
          {(['open', 'closed'] as const).map((status) => (
            <div key={status} className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-[#f8fafc] text-xs font-bold text-gray-700 capitalize">{status}</div>
              <table className="w-full text-xs">
                <tbody className="divide-y divide-gray-100">
                  {stagesByStatus(status).map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2 w-10 text-gray-400">{s.order_no}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-semibold" style={{ color: s.color, border: `1px solid ${s.color}` }}>
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                          {s.name}
                        </span>
                        {s.is_default && <span className="ml-2 text-[10px] text-gray-400">default</span>}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button onClick={() => setEditStage(s)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                        {!s.is_default && (
                          <button onClick={async () => (await confirmDialog(`Delete stage "${s.name}"?`)) && run(() => crmConfigService.deleteStage(s.id, s.key))} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* ── SOURCES ── */}
      {sub === 'sources' && (
        <div className="space-y-3">
          <button onClick={() => setEditSource({ name: '', order_no: config.sources.length + 1 })} className={`${btn} bg-[#1a237e] text-white`}>
            <Plus className="w-3.5 h-3.5" /> Add Lead Source
          </button>
          {editSource && (
            <div className="flex gap-2 items-end bg-gray-50 p-3 rounded border border-gray-200">
              <div className="flex-1">
                <label className="text-[11px] font-semibold text-gray-600">Name</label>
                <input className={input} value={editSource.name || ''} onChange={(e) => setEditSource({ ...editSource, name: e.target.value })} />
              </div>
              <div className="w-24">
                <label className="text-[11px] font-semibold text-gray-600">Order</label>
                <input type="number" className={input} value={editSource.order_no ?? 0} onChange={(e) => setEditSource({ ...editSource, order_no: Number(e.target.value) })} />
              </div>
              <button disabled={!editSource.name?.trim()} onClick={() => run(async () => { await crmConfigService.saveSource(editSource); setEditSource(null); })} className={`${btn} bg-emerald-600 text-white disabled:opacity-50`}>
                <Save className="w-3.5 h-3.5" /> Save
              </button>
              <button onClick={() => setEditSource(null)} className={`${btn} border border-gray-300 bg-white`}><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
          <table className="w-full text-xs border border-gray-200 rounded-lg overflow-hidden">
            <thead className="bg-[#f8fafc] text-gray-600"><tr><th className="text-left px-3 py-2">Name</th><th></th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {config.sources.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2">{s.name}{s.is_default && <span className="ml-2 text-[10px] text-gray-400">default</span>}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button onClick={() => setEditSource(s)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                    {!s.is_default && (
                      <button onClick={async () => (await confirmDialog(`Delete source "${s.name}"?`)) && run(() => crmConfigService.deleteSource(s.id, s.key))} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── CAMPAIGNS ── */}
      {sub === 'campaigns' && (
        <div className="space-y-3">
          <button onClick={() => setEditCampaign({ name: '' })} className={`${btn} bg-[#1a237e] text-white`}>
            <Plus className="w-3.5 h-3.5" /> Add Lead Campaign
          </button>
          {editCampaign && (
            <div className="flex gap-2 items-end bg-gray-50 p-3 rounded border border-gray-200">
              <div className="flex-1">
                <label className="text-[11px] font-semibold text-gray-600">Name</label>
                <input className={input} value={editCampaign.name} onChange={(e) => setEditCampaign({ ...editCampaign, name: e.target.value })} />
              </div>
              <button disabled={!editCampaign.name.trim()} onClick={() => run(async () => { await crmConfigService.saveCampaign(editCampaign.name.trim(), editCampaign.id); setEditCampaign(null); })} className={`${btn} bg-emerald-600 text-white disabled:opacity-50`}>
                <Save className="w-3.5 h-3.5" /> Save
              </button>
              <button onClick={() => setEditCampaign(null)} className={`${btn} border border-gray-300 bg-white`}><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
          <table className="w-full text-xs border border-gray-200 rounded-lg overflow-hidden">
            <thead className="bg-[#f8fafc] text-gray-600"><tr><th className="text-left px-3 py-2">Name</th><th></th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {config.campaigns.length === 0 && <tr><td colSpan={2} className="px-3 py-4 text-center text-gray-400">No records found</td></tr>}
              {config.campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2">{c.name}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button onClick={() => setEditCampaign(c)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                    <button onClick={async () => (await confirmDialog(`Delete campaign "${c.name}"?`)) && run(() => crmConfigService.deleteCampaign(c.id))} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── CUSTOM FIELDS (sections + fields, same as UpTeams) ── */}
      {sub === 'fields' && <CustomFieldsManager module="lead" onChanged={onConfigChanged} />}
    </div>
  );
};