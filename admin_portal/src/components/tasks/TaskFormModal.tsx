import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { Customer, CrmTask, Lead } from '../../types/crm';
import type { NewCrmTask } from '../../services/crmTasksService';

export interface TaskRelation {
  type: 'lead' | 'customer';
  id: string;
}

interface TaskFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (task: NewCrmTask) => Promise<void>;
  leads: Lead[];
  customers: Customer[];
  /** staff the task can be given to (admin / manager); others can only schedule for themselves */
  staffList: string[];
  currentUserName: string;
  canAssign: boolean;
  /** pre-selected lead / customer (opened from a lead / customer screen) */
  initialRelation?: TaskRelation | null;
}

const inputCls =
  'w-full h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

const TYPES: { id: CrmTask['type']; label: string }[] = [
  { id: 'call', label: 'Call' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'meeting', label: 'Meeting' },
  { id: 'visit', label: 'Visit' },
  { id: 'other', label: 'Other' },
];
const CHIPS = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
  { label: '10 days', days: 10 },
  { label: '15 days', days: 15 },
  { label: '30 days', days: 30 },
];

const dateInput = (d: Date) => {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const addDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return dateInput(d);
};

export const TaskFormModal: React.FC<TaskFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  leads,
  customers,
  staffList,
  currentUserName,
  canAssign,
  initialRelation,
}) => {
  const [relation, setRelation] = useState<TaskRelation | null>(null);
  const [relType, setRelType] = useState<'lead' | 'customer'>('lead');
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState(currentUserName);
  const [date, setDate] = useState(addDays(0));
  const [time, setTime] = useState('10:00');
  const [type, setType] = useState<CrmTask['type']>('call');
  const [priority, setPriority] = useState<CrmTask['priority']>('medium');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setRelation(initialRelation || null);
    setRelType(initialRelation?.type || 'lead');
    setSearch('');
    // a lead / customer task goes to the person who owns it by default
    const owner = initialRelation
      ? initialRelation.type === 'lead'
        ? leads.find((l) => l.id === initialRelation.id)?.staff_name
        : customers.find((c) => c.id === initialRelation.id)?.staff_name
      : '';
    setAssignee(canAssign && owner && staffList.includes(owner) ? owner : currentUserName);
    setDate(addDays(0));
    setTime('10:00');
    setType('call');
    setPriority('medium');
    setTitle('');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialRelation]);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return [];
    const hit = (...vals: (string | undefined)[]) => vals.filter(Boolean).join(' ').toLowerCase().includes(term);
    if (relType === 'lead') {
      return leads
        .filter((l) => hit(l.name, l.company, l.phone, l.lead_number))
        .slice(0, 8)
        .map((l) => ({ id: l.id, label: `#${l.lead_number} ${l.name}${l.company ? ` · ${l.company}` : ''}`, sub: l.phone }));
    }
    return customers
      .filter((c) => hit(c.name, c.company, c.phone, c.customer_number))
      .slice(0, 8)
      .map((c) => ({ id: c.id, label: `#${c.customer_number} ${c.name}${c.company ? ` · ${c.company}` : ''}`, sub: c.phone }));
  }, [search, relType, leads, customers]);

  const relationLabel = (() => {
    if (!relation) return '';
    if (relation.type === 'lead') {
      const l = leads.find((x) => x.id === relation.id);
      return l ? `Lead #${l.lead_number} ${l.name}` : 'Lead';
    }
    const c = customers.find((x) => x.id === relation.id);
    return c ? `Customer #${c.customer_number} ${c.name}` : 'Customer';
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const who = canAssign ? assignee : currentUserName;
    if (!who) return setError('Choose who the task is for.');
    if (!date) return setError('Choose a date.');
    if (!title.trim()) return setError('Write what has to be done (e.g. "Call about price").');
    const due = new Date(`${date}T${time || '10:00'}:00`);
    if (isNaN(due.getTime())) return setError('Invalid date / time.');
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        title: title.trim(),
        type,
        priority,
        assigned_to: who,
        assigned_by: currentUserName,
        due_at: due.toISOString(),
        lead_id: relation?.type === 'lead' ? relation.id : null,
        customer_id: relation?.type === 'customer' ? relation.id : null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the task.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={canAssign ? 'Assign Task' : 'Schedule Follow-up'} maxWidth="xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}

        <div>
          <label className={labelCls}>For (lead / customer)</label>
          {relation ? (
            <div className="flex items-center justify-between gap-2 h-9 px-2.5 border border-gray-300 rounded-lg bg-gray-50 text-xs">
              <span className="font-semibold text-gray-800 truncate">{relationLabel}</span>
              {!initialRelation && (
                <button type="button" onClick={() => setRelation(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer" title="Remove">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex gap-2">
                <select value={relType} onChange={(e) => { setRelType(e.target.value as 'lead' | 'customer'); setSearch(''); }} className={`${inputCls} w-28 cursor-pointer`}>
                  <option value="lead">Lead</option>
                  <option value="customer">Customer</option>
                </select>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={inputCls}
                  placeholder={`Search ${relType} by name, company, phone or number (optional)`}
                />
              </div>
              {matches.length > 0 && (
                <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-44 overflow-y-auto">
                  {matches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => { setRelation({ type: relType, id: m.id }); setSearch(''); }}
                      className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-gray-50 cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-gray-800">{m.label}</span>
                      <span className="text-gray-400 shrink-0">{m.sub}</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-gray-400">Leave empty for a general task.</p>
            </div>
          )}
        </div>

        {canAssign && (
          <div>
            <label className={labelCls}>Assign to</label>
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className={`${inputCls} cursor-pointer`}>
              {[...new Set([currentUserName, ...staffList].filter(Boolean))].map((s) => (
                <option key={s} value={s}>{s === currentUserName ? `${s} (me)` : s}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className={labelCls}>When</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {CHIPS.map((c) => (
              <button
                key={c.days}
                type="button"
                onClick={() => setDate(addDays(c.days))}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                  date === addDays(c.days) ? 'bg-[#1a237e] text-white border-transparent' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input type="date" value={date} min={dateInput(new Date())} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value as CrmTask['type'])} className={`${inputCls} cursor-pointer`}>
              {TYPES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Priority</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as CrmTask['priority'])} className={`${inputCls} cursor-pointer`}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
        </div>

        <div>
          <label className={labelCls}>Task / note <span className="text-rose-500">*</span></label>
          <textarea
            rows={2}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full text-xs border border-gray-300 rounded-lg px-2.5 py-2 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none resize-y"
            placeholder="e.g. Customer said call after 10 days for price"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="h-9 px-4 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="h-9 px-5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer">
            {saving ? 'Saving...' : 'Save Task'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
