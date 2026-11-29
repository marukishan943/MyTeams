import React, { useEffect, useState } from 'react';
import { Check, CalendarClock, MessageSquarePlus, Trash2, Undo2, ExternalLink, Pencil, MessageCircle } from 'lucide-react';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import type { CrmTask } from '../../types/crm';
import { followupLabel } from '../../lib/followupRules';

export interface TaskRelated {
  kind: 'Lead' | 'Customer';
  name: string;
  company?: string;
  phone?: string;
  open?: () => void;
}

interface TaskDetailModalProps {
  task: CrmTask | null;
  related: TaskRelated | null;
  canDelete: boolean;
  onClose: () => void;
  onComplete: (task: CrmTask, note: string) => Promise<void>;
  onReschedule: (task: CrmTask, dueIso: string, note: string) => Promise<void>;
  onAddNote: (task: CrmTask, note: string) => Promise<void>;
  onReopen: (task: CrmTask) => Promise<void>;
  onDelete: (task: CrmTask) => Promise<void>;
  /** admin: shows an Edit button (edit window is opened by the board) */
  onEditClick?: (task: CrmTask) => void;
  /** shows a WhatsApp button that messages the lead / customer of the task directly (opens the template window) */
  onWhatsApp?: () => void;
}

const dateInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmt = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const KIND_LABEL: Record<string, string> = { note: 'Note', complete: 'Completed', reschedule: 'Rescheduled' };
const CHIPS = [1, 3, 7, 10, 15, 30];

const inputCls = 'w-full h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';
const areaCls = 'w-full text-xs border border-gray-300 rounded-lg px-2.5 py-2 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none resize-y';

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({ task, related, canDelete, onClose, onComplete, onReschedule, onAddNote, onReopen, onDelete, onEditClick, onWhatsApp }) => {
  const [mode, setMode] = useState<'complete' | 'reschedule' | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setMode(null);
    setNote('');
    setError('');
    if (task) {
      const d = new Date(task.due_at);
      const base = d.getTime() > Date.now() ? d : new Date();
      base.setDate(base.getDate() + (d.getTime() > Date.now() ? 0 : 1));
      setDate(dateInput(base));
      setTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    }
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!task) return null;
  const overdue = task.status === 'pending' && new Date(task.due_at).getTime() < Date.now();

  const run = async (fn: () => Promise<void>, closeAfter = false) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setNote('');
      setMode(null);
      if (closeAfter) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const addDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    setDate(dateInput(d));
  };

  const submitReschedule = () => {
    const due = new Date(`${date}T${time || '10:00'}:00`);
    if (!date || isNaN(due.getTime())) return setError('Choose a valid date and time.');
    run(() => onReschedule(task, due.toISOString(), note));
  };

  return (
    <Modal isOpen onClose={onClose} title="Task details" maxWidth="xl">
      <div className="space-y-4 text-xs">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">{error}</div>}

        <div className="rounded-lg border border-gray-200 p-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-gray-900 whitespace-pre-wrap break-words">{task.title}</div>
              {followupLabel(task) && (
                <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 text-[11px] font-semibold">{followupLabel(task)} · automatic</span>
              )}
            </div>
            <span className={`shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${task.status === 'done' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : overdue ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
              {task.status === 'done' ? 'Done' : overdue ? 'Overdue' : 'Pending'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-gray-600">
            <div><span className="text-gray-400">Due:</span> <b className={overdue ? 'text-rose-600' : 'text-gray-800'}>{fmt(task.due_at)}</b></div>
            <div><span className="text-gray-400">Type:</span> <b className="text-gray-800 capitalize">{task.type}</b></div>
            <div><span className="text-gray-400">Assigned to:</span> <b className="text-gray-800">{task.assigned_to}</b></div>
            <div><span className="text-gray-400">Priority:</span> <b className="text-gray-800 capitalize">{task.priority}</b></div>
            {task.assigned_by && task.assigned_by !== task.assigned_to && (
              <div><span className="text-gray-400">Given by:</span> <b className="text-gray-800">{task.assigned_by}</b></div>
            )}
            {task.status === 'done' && task.completed_at && (
              <div><span className="text-gray-400">Done:</span> <b className="text-gray-800">{fmt(task.completed_at)}{task.completed_by ? ` · ${task.completed_by}` : ''}</b></div>
            )}
          </div>
          {related && (
            <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-gray-400">{related.kind}</div>
                <div className="font-semibold text-gray-800 truncate">{related.name}{related.company ? ` · ${related.company}` : ''}</div>
                {related.phone && <div className="text-gray-500">{related.phone}</div>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                {onWhatsApp && related.phone && (
                  <button type="button" onClick={onWhatsApp} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer">
                    <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                  </button>
                )}
                {related.open && (
                  <button type="button" onClick={related.open} className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 font-semibold cursor-pointer">
                    <ExternalLink className="w-3.5 h-3.5" /> Open {related.kind.toLowerCase()}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* actions */}
        {task.status === 'pending' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setMode(mode === 'complete' ? null : 'complete')} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold cursor-pointer ${mode === 'complete' ? 'bg-emerald-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}>
                <Check className="w-3.5 h-3.5" /> Complete task
              </button>
              <button type="button" onClick={() => setMode(mode === 'reschedule' ? null : 'reschedule')} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold border cursor-pointer ${mode === 'reschedule' ? 'bg-gray-900 text-white border-transparent' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}>
                <CalendarClock className="w-3.5 h-3.5" /> Reschedule
              </button>
              {onEditClick && (
                <button type="button" onClick={() => onEditClick(task)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer">
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
              )}
              {canDelete && (
                <button type="button" disabled={busy} onClick={async () => { if (await confirmDialog('Delete this task?')) run(() => onDelete(task), true); }} className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              )}
            </div>

            {mode === 'reschedule' && (
              <div className="rounded-lg border border-gray-200 p-3 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {CHIPS.map((n) => (
                    <button key={n} type="button" onClick={() => addDays(n)} className="px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-white text-gray-700 border-gray-300 hover:bg-gray-50 cursor-pointer">
                      +{n} day{n > 1 ? 's' : ''}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input type="date" value={date} min={dateInput(new Date())} onChange={(e) => setDate(e.target.value)} className={inputCls} />
                  <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
                </div>
              </div>
            )}

            {mode && (
              <div className="space-y-2">
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={areaCls} placeholder={mode === 'complete' ? 'Note (optional): what happened?' : 'Note (optional): why is it moved?'} />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (mode === 'complete' ? run(() => onComplete(task, note), true) : submitReschedule())}
                    className="h-9 px-5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? 'Saving…' : mode === 'complete' ? 'Mark as complete' : 'Save new date'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => run(() => onReopen(task))} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer">
              <Undo2 className="w-3.5 h-3.5" /> Reopen task
            </button>
            {onEditClick && (
              <button type="button" onClick={() => onEditClick(task)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer">
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}
            {/* a finished task can be deleted only where Admin editing is on (auto_followups) */}
            {canDelete && onEditClick && (
              <button type="button" disabled={busy} onClick={async () => { if (await confirmDialog('Delete this task?')) run(() => onDelete(task), true); }} className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            )}
          </div>
        )}

        {/* notes */}
        <div>
          <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wide mb-2">Notes</h4>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {(task.notes || []).length === 0 && <p className="text-gray-400">No notes yet.</p>}
            {[...(task.notes || [])].reverse().map((n, i) => (
              <div key={i} className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2">
                <div className="flex items-center justify-between text-[11px] text-gray-400">
                  <span>{KIND_LABEL[n.kind] || 'Note'} · {n.by}</span>
                  <span>{fmt(n.at)}</span>
                </div>
                <div className="text-gray-800 whitespace-pre-wrap break-words mt-0.5">{n.text}</div>
              </div>
            ))}
          </div>
          {!mode && (
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) run(() => onAddNote(task, note)); }}
                className={inputCls}
                placeholder="Add a note…"
              />
              <button type="button" disabled={busy || !note.trim()} onClick={() => run(() => onAddNote(task, note))} className="inline-flex items-center gap-1.5 h-9 px-3 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer shrink-0">
                <MessageSquarePlus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
