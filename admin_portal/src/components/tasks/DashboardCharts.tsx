import React, { useMemo } from 'react';
import type { CrmTask, Lead } from '../../types/crm';

interface DashboardChartsProps {
  leads: Lead[];
  tasks: CrmTask[];
  stages: { key: string; name: string; color: string; order_no: number }[];
  /** admin / manager: also show tasks per staff */
  showStaffTasks: boolean;
  /** a bar / name was clicked: open the matching Leads list, or filter the tasks of that staff */
  onStageClick?: (stageKey: string) => void;
  onCountryClick?: (country: string) => void;
  onStaffClick?: (staff: string) => void;
}

const Bars: React.FC<{
  title: string;
  subtitle?: string;
  rows: { label: string; value: number; color: string; key?: string }[];
  empty: string;
  onRowClick?: (row: { label: string; key?: string }) => void;
}> = ({ title, subtitle, rows, empty, onRowClick }) => {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-4">
      <h3 className="text-sm font-bold text-gray-900">{title}</h3>
      {subtitle && <p className="text-[11px] text-gray-500 mb-2">{subtitle}</p>}
      <div className="mt-2 space-y-2">
        {rows.map((r) => (
          <div
            key={r.label}
            onClick={onRowClick ? () => onRowClick(r) : undefined}
            className={`flex items-center gap-2 text-xs rounded ${onRowClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
            title={onRowClick ? `Show ${r.label} leads` : undefined}
          >
            <span className="w-28 truncate text-gray-700" title={r.label}>{r.label}</span>
            <div className="flex-1 h-4 bg-gray-100 rounded overflow-hidden">
              <div className="h-full rounded" style={{ width: `${(r.value / max) * 100}%`, backgroundColor: r.color }} />
            </div>
            <span className="w-8 text-right font-semibold text-gray-800">{r.value}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-gray-400 py-4 text-center">{empty}</p>}
      </div>
    </div>
  );
};

export const DashboardCharts: React.FC<DashboardChartsProps> = ({ leads, tasks, stages, showStaffTasks, onStageClick, onCountryClick, onStaffClick }) => {
  const byStage = useMemo(
    () =>
      [...stages]
        .sort((a, b) => a.order_no - b.order_no)
        .map((s) => ({ label: s.name, key: s.key, value: leads.filter((l) => l.stage === s.key).length, color: s.color || '#3949ab' })),
    [leads, stages]
  );

  const byCountry = useMemo(() => {
    const m = new Map<string, number>();
    leads.forEach((l) => {
      const c = (l.country || '').trim() || 'Not set';
      m.set(c, (m.get(c) || 0) + 1);
    });
    return [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([label, value]) => ({ label, value, color: '#8d6e63' }));
  }, [leads]);

  const taskStats = useMemo(() => {
    const start = Date.now(); // overdue = the due time has passed
    const m = new Map<string, { overdue: number; pending: number; done: number }>();
    tasks.forEach((t) => {
      const s = m.get(t.assigned_to) || { overdue: 0, pending: 0, done: 0 };
      if (t.status === 'done') s.done += 1;
      else if (new Date(t.due_at).getTime() < start) s.overdue += 1;
      else s.pending += 1;
      m.set(t.assigned_to, s);
    });
    return [...m.entries()].sort((a, b) => b[1].overdue + b[1].pending - (a[1].overdue + a[1].pending));
  }, [tasks]);

  return (
    <div className={`grid grid-cols-1 gap-4 ${showStaffTasks ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
      <Bars
        title="Leads by stage"
        subtitle={onStageClick ? 'Click a stage to open those leads' : undefined}
        rows={byStage}
        empty="No leads yet"
        onRowClick={onStageClick ? (r) => r.key && onStageClick(r.key) : undefined}
      />
      <Bars
        title="Leads by country"
        subtitle={onCountryClick ? 'Top 10 countries · click to open those leads' : 'Top 10 countries'}
        rows={byCountry}
        empty="No leads yet"
        onRowClick={onCountryClick ? (r) => r.label !== 'Not set' && onCountryClick(r.label) : undefined}
      />
      {showStaffTasks && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-4">
          <h3 className="text-sm font-bold text-gray-900">Tasks by staff</h3>
          <p className="text-[11px] text-gray-500 mb-2">
            <span className="inline-block w-2 h-2 rounded-full bg-rose-500 mr-1" />Overdue
            <span className="inline-block w-2 h-2 rounded-full bg-amber-400 mx-1 ml-3" />Pending
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 mx-1 ml-3" />Done (30 days)
          </p>
          <div className="mt-2 space-y-2">
            {taskStats.slice(0, 7).map(([name, s]) => {
              const total = Math.max(1, s.overdue + s.pending + s.done);
              return (
                <div
                  key={name}
                  onClick={onStaffClick ? () => onStaffClick(name) : undefined}
                  className={`flex items-center gap-2 text-xs rounded ${onStaffClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                  title={onStaffClick ? `Show ${name}'s tasks` : undefined}
                >
                  <span className="w-28 truncate text-gray-700" title={name}>{name}</span>
                  <div className="flex-1 h-4 bg-gray-100 rounded overflow-hidden flex">
                    <div style={{ width: `${(s.overdue / total) * 100}%` }} className="bg-rose-500" />
                    <div style={{ width: `${(s.pending / total) * 100}%` }} className="bg-amber-400" />
                    <div style={{ width: `${(s.done / total) * 100}%` }} className="bg-emerald-500" />
                  </div>
                  <span className="w-8 text-right font-semibold text-gray-800">{s.overdue + s.pending + s.done}</span>
                </div>
              );
            })}
            {taskStats.length === 0 && <p className="text-xs text-gray-400 py-4 text-center">No tasks yet</p>}
          </div>
        </div>
      )}
    </div>
  );
};
