import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MONTHS, currentFy, fyLabel, periodRange, type PeriodId } from '../../lib/period';

export const PERIOD_OPTIONS: { id: PeriodId; label: string }[] = [
  { id: 'thismonth', label: 'This Month' },
  { id: 'lastmonth', label: 'Last Month' },
  { id: 'month', label: 'Pick Month' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'fy', label: `This Year (${fyLabel(currentFy())})` },
  { id: 'lastfy', label: `Last Year (${fyLabel(currentFy() - 1)})` },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom Range' },
];

/** Staff + period chosen on a dashboard block (each block keeps its own choice). */
export function usePeriodStaffFilter(initial: PeriodId = 'thismonth') {
  const now = new Date();
  const [period, setPeriod] = useState<PeriodId>(initial);
  const [staff, setStaff] = useState('all');
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [from, to] = useMemo(() => periodRange(period, ym, customFrom, customTo), [period, ym, customFrom, customTo]);
  const periodText =
    period === 'all' ? 'all time'
    : period === 'fy' ? fyLabel(currentFy())
    : period === 'lastfy' ? fyLabel(currentFy() - 1)
    : period === 'month' ? `${MONTHS[ym.m]} ${ym.y}`
    : period === 'thismonth' ? `${MONTHS[now.getMonth()]} ${now.getFullYear()}`
    : period === 'lastmonth' ? `${MONTHS[new Date(from).getMonth()]} ${new Date(from).getFullYear()}`
    : period === 'today' ? 'today'
    : period === 'week' ? 'this week'
    : 'selected dates';
  return {
    period, setPeriod, staff, setStaff, ym, setYm, customFrom, setCustomFrom, customTo, setCustomTo,
    from, to, periodText, whoText: staff === 'all' ? 'all staff' : staff,
    /** true when `name` is the chosen staff (or every staff is chosen) */
    matchesStaff: (name?: string | null) => staff === 'all' || (name || '').trim().toLowerCase() === staff.trim().toLowerCase(),
    inRange: (t: number) => !Number.isNaN(t) && t >= from && t < to,
  };
}
export type PeriodStaffFilter = ReturnType<typeof usePeriodStaffFilter>;

/** The Staff dropdown (Admin / Manager) + Period dropdown (+ month arrows / custom dates). */
export const PeriodStaffBar: React.FC<{ f: PeriodStaffFilter; staffList: string[]; canPickStaff: boolean }> = ({ f, staffList, canPickStaff }) => {
  const now = new Date();
  const isCurrentMonth = f.ym.y === now.getFullYear() && f.ym.m === now.getMonth();
  const shiftMonth = (d: number) =>
    f.setYm(({ y, m }) => {
      const t = new Date(y, m + d, 1);
      return { y: t.getFullYear(), m: t.getMonth() };
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canPickStaff && (
        <select value={f.staff} onChange={(e) => f.setStaff(e.target.value)} className="h-8 px-2 border border-gray-300 rounded-md text-xs bg-white cursor-pointer max-w-[200px]" title="Staff">
          <option value="all">All Staff</option>
          {staffList.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      )}
      <select value={f.period} onChange={(e) => f.setPeriod(e.target.value as PeriodId)} className="h-8 px-2 border border-gray-300 rounded-md text-xs bg-white cursor-pointer font-semibold text-gray-700" title="Period">
        {PERIOD_OPTIONS.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </select>
      {f.period === 'month' && (
        <div className="flex items-center border border-gray-300 rounded-md overflow-hidden text-xs">
          <button type="button" onClick={() => shiftMonth(-1)} className="px-2 h-8 hover:bg-gray-50 cursor-pointer" title="Previous month"><ChevronLeft className="w-4 h-4" /></button>
          <span className="px-2 font-semibold text-gray-800 w-[78px] text-center">{MONTHS[f.ym.m]} {f.ym.y}</span>
          <button type="button" onClick={() => shiftMonth(1)} disabled={isCurrentMonth} className="px-2 h-8 hover:bg-gray-50 cursor-pointer disabled:opacity-30 disabled:cursor-default" title="Next month"><ChevronRight className="w-4 h-4" /></button>
        </div>
      )}
      {f.period === 'custom' && (
        <div className="flex items-center gap-1.5 text-xs">
          <input type="date" value={f.customFrom} max={f.customTo || undefined} onChange={(e) => f.setCustomFrom(e.target.value)} className="h-8 border border-gray-300 rounded-md px-2 bg-white" />
          <span className="text-gray-400">to</span>
          <input type="date" value={f.customTo} min={f.customFrom || undefined} onChange={(e) => f.setCustomTo(e.target.value)} className="h-8 border border-gray-300 rounded-md px-2 bg-white" />
        </div>
      )}
    </div>
  );
};
