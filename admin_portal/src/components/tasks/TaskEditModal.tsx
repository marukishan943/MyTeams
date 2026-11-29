import React, { useEffect, useState } from 'react';
import { Modal } from '../common/Modal';
import type { CrmTask } from '../../types/crm';

export type TaskEditPatch = Pick<CrmTask, 'title' | 'type' | 'priority' | 'assigned_to' | 'due_at'>;

interface TaskEditModalProps {
  task: CrmTask | null;
  staffList: string[];
  onClose: () => void;
  onSave: (task: CrmTask, patch: TaskEditPatch) => Promise<void>;
}

const dateInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const inputCls = 'w-full h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

/** Admin: change what a task is, who it is for and when it is due (any task, also automatic follow-ups) */
export const TaskEditModal: React.FC<TaskEditModalProps> = ({ task, staffList, onClose, onSave }) => {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<CrmTask['type']>('call');
  const [priority, setPriority] = useState<CrmTask['priority']>('medium');
  const [assignee, setAssignee] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!task) return;
    const d = new Date(task.due_at);
    setTitle(task.title);
    setType(task.type);
    setPriority(task.priority);
    setAssignee(task.assigned_to);
    setDate(dateInput(d));
    setTime(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    setError('');
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!task) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setError('Write what has to be done.');
    const due = new Date(`${date}T${time || '10:00'}:00`);
    if (!date || isNaN(due.getTime())) return setError('Choose a valid date and time.');
    setSaving(true);
    setError('');
    try {
      await onSave(task, { title: title.trim(), type, priority, assigned_to: assignee, due_at: due.toISOString() });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  // the current assignee stays selectable even if he / she is not in the list any more
  const people = [...new Set([task.assigned_to, ...staffList].filter(Boolean))];

  return (
    <Modal isOpen onClose={onClose} title="Edit task" maxWidth="lg">
      <form onSubmit={submit} className="space-y-4">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}
        <div>
          <label className={labelCls}>Task / note</label>
          <textarea
            rows={2}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full text-xs border border-gray-300 rounded-lg px-2.5 py-2 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none resize-y"
          />
        </div>
        <div>
          <label className={labelCls}>Assigned to</label>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className={`${inputCls} cursor-pointer`}>
            {people.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Due date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Time</label>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value as CrmTask['type'])} className={`${inputCls} cursor-pointer`}>
              <option value="call">Call</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="meeting">Meeting</option>
              <option value="visit">Visit</option>
              <option value="other">Other</option>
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
        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="h-9 px-4 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
          <button type="submit" disabled={saving} className="h-9 px-5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold disabled:opacity-50 cursor-pointer">
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
