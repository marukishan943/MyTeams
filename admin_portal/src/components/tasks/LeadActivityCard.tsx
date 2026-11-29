import React, { useEffect, useMemo, useState } from 'react';
import { Activity, PhoneCall, Briefcase, ArrowRightLeft, CheckCircle2, UserPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import type { CrmTask, Lead } from '../../types/crm';
import { leadActivityService, type LeadActivityNote } from '../../services/leadActivityService';

type Period = 'today' | 'week' | 'lastweek' | 'thismonth' | 'lastmonth' | 'month' | 'fy' | 'lastfy' | 'all' | 'custom';
type Metric = 'worked' | 'contacted' | 'stage' | 'tasks' | 'new';

interface LeadActivityCardProps {
  leads: Lead[];
  tasks: CrmTask[];
  /** admin / manager: also a table per staff; staff see only their own work */
  canAssign: boolean;
  currentUserName: string;
  /** people the staff filter offers (admin / manager) */
  staffList?: string[];
  /** a number was clicked: open the Leads list showing exactly those leads */
  onOpenLeads?: (preset: { ids: string[]; label: string }) => void;
}

const DAY = 86400000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const dateInput = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const short = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** financial year starts in April: FY 2026-27 = 1 Apr 2026 … 31 Mar 2027 */
const currentFy = () => {
  const n = new Date();
  return n.getMonth() >= 3 ? n.getFullYear() : n.getFullYear() - 1;
};
const fyLabel = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;

/** [from, to) of the chosen period; the week starts on Monday */
function rangeOf(period: Period, ym: { y: number; m: number }, customFrom: string, customTo: string): [number, number] {
  const today = startOfDay(new Date());
  if (period === 'today') return [today, today + DAY];
  if (period === 'week' || period === 'lastweek') {
    const dow = (new Date().getDay() + 6) % 7; // Monday = 0
    const monday = today - dow * DAY - (period === 'lastweek' ? 7 * DAY : 0);
    return [monday, monday + 7 * DAY];
  }
  if (period === 'thismonth' || period === 'lastmonth') {
    const n = new Date();
    const off = period === 'lastmonth' ? -1 : 0;
    return [new Date(n.getFullYear(), n.getMonth() + off, 1).getTime(), new Date(n.getFullYear(), n.getMonth() + off + 1, 1).getTime()];
  }
  if (period === 'month') return [new Date(ym.y, ym.m, 1).getTime(), new Date(ym.y, ym.m + 1, 1).getTime()];
  if (period === 'fy' || period === 'lastfy') {
    const fy = currentFy() - (period === 'lastfy' ? 1 : 0);
    return [new Date(fy, 3, 1).getTime(), new Date(fy + 1, 3, 1).getTime()];
  }
  if (period === 'all') return [new Date(2000, 0, 1).getTime(), today + DAY];
  const f = customFrom ? startOfDay(new Date(customFrom)) : today;
  const t = customTo ? startOfDay(new Date(customTo)) + DAY : f + DAY;
  return [f, Math.max(t, f + DAY)];
}

const METRICS: { id: Metric; label: string; hint: string; icon: React.ReactNode; tone: string }[] = [
  { id: 'worked', label: 'Leads worked on', hint: 'Any note, stage change or completed task', icon: <Briefcase className="w-4 h-4" />, tone: 'bg-indigo-50 text-indigo-700' },
  { id: 'contacted', label: 'Leads contacted', hint: 'A note was written or a task was completed', icon: <PhoneCall className="w-4 h-4" />, tone: 'bg-emerald-50 text-emerald-700' },
  { id: 'stage', label: 'Stage moved', hint: 'Leads whose stage changed', icon: <ArrowRightLeft className="w-4 h-4" />, tone: 'bg-amber-50 text-amber-700' },
  { id: 'tasks', label: 'Tasks completed', hint: 'Follow-ups finished on leads', icon: <CheckCircle2 className="w-4 h-4" />, tone: 'bg-sky-50 text-sky-700' },
  { id: 'new', label: 'New leads', hint: 'Leads added in this period', icon: <UserPlus className="w-4 h-4" />, tone: 'bg-rose-50 text-rose-700' },
];

const isStageChange = (n: LeadActivityNote) => n.is_system && /^stage changed/i.test(n.content.trim());

type Sets = Record<Metric, Set<string>>;
const emptySets = (): Sets => ({ worked: new Set(), contacted: new Set(), stage: new Set(), tasks: new Set(), new: new Set() });

export const LeadActivityCard: React.FC<LeadActivityCardProps> = ({ leads, tasks, canAssign, currentUserName, staffList = [], onOpenLeads }) => {
  const [period, setPeriod] = useState<Period>('week');
  const [staff, setStaff] = useState('all');
  const [customFrom, setCustomFrom] = useState(dateInput(Date.now() - 6 * DAY));
  const [customTo, setCustomTo] = useState(dateInput(Date.now()));
  const [notes, setNotes] = useState<LeadActivityNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [ym, setYm] = useState(() => ({ y: new Date().getFullYear(), m: new Date().getMonth() }));
  const isCurrentMonth = ym.y === new Date().getFullYear() && ym.m === new Date().getMonth();
  const shiftMonth = (d: number) => setYm(({ y, m }) => {
    const t = new Date(y, m + d, 1);
    return { y: t.getFullYear(), m: t.getMonth() };
  });

  const [from, to] = useMemo(() => rangeOf(period, ym, customFrom, customTo), [period, ym, customFrom, customTo]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    leadActivityService
      .fetchNotes(new Date(from).toISOString(), new Date(to).toISOString())
      .then((rows) => !cancelled && setNotes(rows))
      .catch(() => !cancelled && setError('Could not load lead activity.'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  // staff see only their own work; admin / manager see everybody, or the one staff chosen in the filter
  const me = canAssign ? (staff === 'all' ? '' : staff.trim().toLowerCase()) : currentUserName.trim().toLowerCase();
  const mine = (name?: string | null) => !me || (name || '').trim().toLowerCase() === me;

  // distinct leads per measure, overall and per staff
  const { total, byStaff } = useMemo(() => {
    const total = emptySets();
    const per = new Map<string, Sets>();
    const bucket = (staff: string) => {
      const key = staff.trim() || 'Unassigned';
      if (!per.has(key)) per.set(key, emptySets());
      return per.get(key)!;
    };
    const add = (metric: Metric, leadId: string, staff: string) => {
      total[metric].add(leadId);
      bucket(staff)[metric].add(leadId);
    };
    for (const n of notes) {
      if (!n.lead_id || !mine(n.staff_name)) continue;
      if (isStageChange(n)) {
        add('stage', n.lead_id, n.staff_name);
        add('worked', n.lead_id, n.staff_name);
      } else if (!n.is_system) {
        add('contacted', n.lead_id, n.staff_name);
        add('worked', n.lead_id, n.staff_name);
      }
    }
    for (const t of tasks) {
      if (t.status !== 'done' || !t.lead_id || !t.completed_at) continue;
      const at = new Date(t.completed_at).getTime();
      const who = t.completed_by || t.assigned_to;
      if (at < from || at >= to || !mine(who)) continue;
      add('tasks', t.lead_id, who);
      add('contacted', t.lead_id, who);
      add('worked', t.lead_id, who);
    }
    for (const l of leads) {
      const at = new Date(l.created_at).getTime();
      if (at < from || at >= to || !mine(l.created_by_name || l.staff_name)) continue;
      add('new', l.id, l.created_by_name || l.staff_name || '');
    }
    return { total, byStaff: [...per.entries()].sort((a, b) => b[1].worked.size - a[1].worked.size) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, tasks, leads, from, to, me]);

  const periodLabel =
    period === 'today' ? 'today'
    : period === 'week' ? 'this week'
    : period === 'lastweek' ? 'last week'
    : period === 'thismonth' ? 'this month'
    : period === 'lastmonth' ? 'last month'
    : period === 'month' ? `${MONTHS[ym.m]} ${ym.y}`
    : period === 'fy' ? fyLabel(currentFy())
    : period === 'lastfy' ? fyLabel(currentFy() - 1)
    : period === 'all' ? 'all time'
    : `${short(from)} – ${short(to - DAY)}`;
  const rangeText =
    period === 'all' ? 'All time'
    : period === 'fy' ? `${fyLabel(currentFy())} (Apr – Mar)`
    : period === 'lastfy' ? `${fyLabel(currentFy() - 1)} (Apr – Mar)`
    : period === 'month' ? `${MONTHS[ym.m]} ${ym.y}`
    : period === 'thismonth' || period === 'lastmonth' ? `${MONTHS[new Date(from).getMonth()]} ${new Date(from).getFullYear()}`
    : to - from <= DAY ? short(from)
    : `${short(from)} – ${short(to - DAY)}`;

  const open = (metric: Metric, ids: Set<string>, who?: string) => {
    if (!onOpenLeads || ids.size === 0) return;
    const m = METRICS.find((x) => x.id === metric)!;
    const by = who || (canAssign && staff !== 'all' ? staff : '');
    onOpenLeads({ ids: [...ids], label: `${m.label}${by ? ` by ${by}` : ''} · ${periodLabel}` });
  };

  const periods: { id: Period; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'week', label: 'This Week' },
    { id: 'lastweek', label: 'Last Week' },
    { id: 'thismonth', label: 'This Month' },
    { id: 'lastmonth', label: 'Last Month' },
    { id: 'month', label: 'Pick Month' },
    { id: 'fy', label: `This Year (${fyLabel(currentFy())})` },
    { id: 'lastfy', label: `Last Year (${fyLabel(currentFy() - 1)})` },
    { id: 'all', label: 'All Time' },
    { id: 'custom', label: 'Custom Range' },
  ];

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-2xs">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#e8eaf6] text-[#3949ab] flex items-center justify-center">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-gray-900">Lead activity</h3>
            <p className="text-[11px] text-gray-500">
              {canAssign ? (staff === 'all' ? 'Work done on leads by your team' : `Work done on leads by ${staff}`) : 'Work you did on leads'} · {rangeText}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canAssign && (
            <select value={staff} onChange={(e) => setStaff(e.target.value)} className="h-8 text-xs border border-gray-300 rounded-lg px-2 bg-white cursor-pointer" title="Staff">
              <option value="all">All staff</option>
              {staffList.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            className="h-8 px-2 border border-gray-300 rounded-md text-xs bg-white cursor-pointer font-semibold text-gray-700"
            title="Period"
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
          {period === 'month' && (
            <div className="flex items-center border border-gray-300 rounded-md overflow-hidden text-xs">
              <button type="button" onClick={() => shiftMonth(-1)} className="px-2 h-8 hover:bg-gray-50 cursor-pointer" title="Previous month">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-semibold text-gray-800 w-[78px] text-center">{MONTHS[ym.m]} {ym.y}</span>
              <button type="button" onClick={() => shiftMonth(1)} disabled={isCurrentMonth} className="px-2 h-8 hover:bg-gray-50 cursor-pointer disabled:opacity-30 disabled:cursor-default" title="Next month">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
          {period === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 border border-gray-300 rounded-lg px-2 bg-white" />
              <span className="text-gray-400">to</span>
              <input type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="h-8 border border-gray-300 rounded-lg px-2 bg-white" />
            </div>
          )}
        </div>
      </div>

      {error && <div className="mx-5 mt-3 p-2.5 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg">{error}</div>}

      <div className="p-5 grid grid-cols-2 lg:grid-cols-5 gap-3">
        {METRICS.map((m) => {
          const ids = total[m.id];
          return (
            <button
              key={m.id}
              type="button"
              disabled={!onOpenLeads || ids.size === 0}
              onClick={() => open(m.id, ids)}
              title={`${m.hint}${ids.size ? ' · click to see the leads' : ''}`}
              className="text-left rounded-xl border border-gray-200 p-3 hover:border-[#3949ab]/40 transition-colors enabled:cursor-pointer disabled:cursor-default"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">{m.label}</span>
                <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${m.tone}`}>{m.icon}</span>
              </div>
              <div className="mt-2 text-2xl font-bold text-gray-900 tabular-nums">{loading && notes.length === 0 ? '…' : ids.size}</div>
              <div className="text-[10px] text-gray-400 mt-0.5 truncate">{m.hint}</div>
            </button>
          );
        })}
      </div>

      {canAssign && byStaff.length > 0 && (
        <div className="px-5 pb-5 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Staff</th>
                {METRICS.map((m) => (
                  <th key={m.id} className="px-3 py-2 font-semibold text-right whitespace-nowrap">{m.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {byStaff.map(([staff, s]) => (
                <tr key={staff}>
                  <td className="px-3 py-2 font-semibold text-gray-800 whitespace-nowrap">{staff}</td>
                  {METRICS.map((m) => (
                    <td key={m.id} className="px-3 py-2 text-right tabular-nums">
                      {s[m.id].size > 0 && onOpenLeads ? (
                        <button type="button" onClick={() => open(m.id, s[m.id], staff)} className="font-semibold text-[#1a237e] hover:underline cursor-pointer">{s[m.id].size}</button>
                      ) : (
                        <span className="text-gray-400">{s[m.id].size}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!canAssign && !loading && total.worked.size === 0 && (
        <p className="px-5 pb-5 text-xs text-gray-400">No lead activity {periodLabel}. Write a note on a lead or complete a follow-up and it shows here.</p>
      )}
    </div>
  );
};
