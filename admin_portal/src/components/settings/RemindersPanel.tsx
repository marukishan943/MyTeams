import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { ReminderConfig } from '../../types/crm';
import { settingsService } from '../../services/settingsService';
import { btnPrimary, inputCls, labelCls } from './SettingsListManager';

import { confirmDialog } from '../common/confirmDialog';
const FIELDS: { id: ReminderConfig['field']; label: string; options: string[] }[] = [
  { id: 'visit_purpose', label: 'Visit Purpose', options: ['Meeting', 'Follow-up'] },
  { id: 'task_type', label: 'Task Type', options: ['Call', 'Email'] },
  { id: 'attendance', label: 'Attendance', options: ['Punch In', 'Punch Out'] },
];

const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m || 0);
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
};

export const RemindersPanel: React.FC = () => {
  const [items, setItems] = useState<ReminderConfig[]>([]);
  const [editing, setEditing] = useState<Partial<ReminderConfig> | null>(null);
  const [error, setError] = useState('');

  const load = () => settingsService.fetchReminders().then(setItems);
  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    if (!editing) return;
    setError('');
    try {
      await settingsService.saveReminder(editing);
      setEditing(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const options = FIELDS.find((f) => f.id === editing?.field)?.options || [];

  return (
    <div className="bg-white p-5 rounded-xl border border-gray-200 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-sm text-gray-900">Reminders</h3>
        <button className={btnPrimary} onClick={() => setEditing({ field: undefined, option: '', reminder_time: '09:00', duration: 'before' })}>
          <Plus className="w-3.5 h-3.5" /> Add Reminder
        </button>
      </div>
      <table className="w-full">
        <thead className="bg-[#f8fafc] text-gray-600">
          <tr>
            {['Field', 'Option', 'Time'].map((h) => <th key={h} className="text-left px-3 py-2.5 font-semibold">{h}</th>)}
            <th className="w-20"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {items.length === 0 && <tr><td colSpan={4} className="text-center py-6 text-gray-400">No records found</td></tr>}
          {items.map((r) => (
            <tr key={r.id}>
              <td className="px-3 py-2.5 font-semibold">{FIELDS.find((f) => f.id === r.field)?.label}</td>
              <td className="px-3 py-2.5">{r.option}</td>
              <td className="px-3 py-2.5">{fmtTime(r.reminder_time)} <span className="text-gray-400">({r.duration})</span></td>
              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                <button onClick={() => setEditing({ ...r, reminder_time: r.reminder_time.slice(0, 5) })} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                <button onClick={async () => (await confirmDialog('Delete this reminder?')) && settingsService.deleteReminder(r.id).then(load)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Modal isOpen={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit Reminder' : 'Add Reminder'} maxWidth="md">
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>}
            <div>
              <label className={labelCls}>Field</label>
              <select className={inputCls} value={editing.field || ''} onChange={(e) => setEditing({ ...editing, field: e.target.value as ReminderConfig['field'], option: '' })}>
                <option value="">Please Select</option>
                {FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Option</label>
              <select className={inputCls} value={editing.option || ''} onChange={(e) => setEditing({ ...editing, option: e.target.value })}>
                <option value="">Please Select</option>
                {options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3 items-end">
              <div>
                <label className={labelCls}>Time</label>
                <input type="time" className={inputCls} value={editing.reminder_time || ''} onChange={(e) => setEditing({ ...editing, reminder_time: e.target.value })} />
              </div>
              <div className="flex gap-4 pb-2">
                {(['before', 'after'] as const).map((d) => (
                  <label key={d} className="flex items-center gap-1.5 capitalize">
                    <input type="radio" checked={editing.duration === d} onChange={() => setEditing({ ...editing, duration: d })} /> {d}
                  </label>
                ))}
              </div>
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
