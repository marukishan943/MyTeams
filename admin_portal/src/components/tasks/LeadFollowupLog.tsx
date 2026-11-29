import React, { useEffect, useState } from 'react';
import type { CrmTask } from '../../types/crm';
import { crmTasksService } from '../../services/crmTasksService';
import { followupLabel } from '../../lib/followupRules';

/** Every follow-up / task of one lead, oldest first, with who did it and what was noted (the lead's follow-up log). */
export const LeadFollowupLog: React.FC<{ leadId: string; /** changes whenever the tasks changed, to reload */ refreshKey?: string; stageName: (key: string) => string }> = ({ leadId, refreshKey, stageName }) => {
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    crmTasksService
      .fetchForLead(leadId)
      .then((rows) => !cancelled && (setTasks(rows), setError('')))
      .catch(() => !cancelled && setError('Could not load the follow-ups.'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [leadId, refreshKey]);

  const fmt = (iso?: string | null) =>
    iso ? `${new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} · ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '';
  const now = Date.now();
  const done = tasks.filter((t) => t.status === 'done').length;
  const waiting = tasks.filter((t) => t.status === 'pending').length;

  const chip = (t: CrmTask) => {
    if (t.status === 'done') return <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">Done</span>;
    if (t.status === 'cancelled') return <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-gray-50 text-gray-500 border-gray-200">Cancelled</span>;
    return new Date(t.due_at).getTime() < now
      ? <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-rose-50 text-rose-700 border-rose-200">Overdue</span>
      : <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-amber-50 text-amber-700 border-amber-200">Pending</span>;
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-4 text-gray-600">
        <span><b className="text-gray-900">{done}</b> follow-up{done === 1 ? '' : 's'} done</span>
        <span><b className="text-gray-900">{waiting}</b> waiting</span>
        <span className="text-gray-400">{tasks.length} in total</span>
      </div>
      {error && <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg">{error}</div>}
      {loading && tasks.length === 0 && <p className="text-gray-400">Loading…</p>}
      {!loading && tasks.length === 0 && !error && <p className="text-gray-400">No follow-ups on this lead yet.</p>}
      <div className="space-y-2">
        {tasks.map((t) => (
          <div key={t.id} className={`rounded-lg border px-3 py-2.5 ${t.status === 'cancelled' ? 'border-gray-100 bg-gray-50/60 text-gray-500' : 'border-gray-200 bg-white'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-gray-900">{followupLabel(t) || 'Task'}</span>
                {t.auto_stage && <span className="text-gray-400">· {stageName(t.auto_stage)}</span>}
                <span className="text-gray-400 capitalize">· {t.type}</span>
              </div>
              {chip(t)}
            </div>
            <div className="mt-1 text-gray-700 whitespace-pre-wrap break-words">{t.title}</div>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-gray-500">
              <span>Due: {fmt(t.due_at)}</span>
              <span>For: {t.assigned_to}</span>
              {t.status === 'done' && t.completed_at && <span>Done: {fmt(t.completed_at)}{t.completed_by ? ` by ${t.completed_by}` : ''}</span>}
            </div>
            {(t.notes || []).length > 0 && (
              <div className="mt-1.5 space-y-1">
                {(t.notes || []).map((n, i) => (
                  <div key={i} className="rounded bg-gray-50 px-2 py-1 text-gray-700">
                    <span className="text-[11px] text-gray-400">{n.by} · {fmt(n.at)} · </span>{n.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
