import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trophy, ChevronLeft, ChevronRight, Award, Users, Package, TrendingUp, Flame, Check, User as UserIcon, FileDown, Loader2 } from 'lucide-react';
import type { Customer, Lead, PaymentRecord, SalesOrder } from '../../types/crm';
import { calcLine } from '../sales/salesUtils';
import {
  invoiceValue,
  isStaff,
  planForStaff,
  shortINR,
  stageFor,
  staffInvoices,
  targetService,
  type TargetPlan,
} from '../../services/targetService';

/* Staff dashboard: monthly target ladder (incentive stages) + top 10 clients + top 10 products */

interface Props {
  orders: SalesOrder[];
  customers: Customer[];
  leads: Lead[];
  staffList: string[];
  currentUserName: string;
  /** Admin / Manager can look at any staff member */
  canPickStaff: boolean;
  /** payments (for "collected" in the monthly report) */
  payments?: PaymentRecord[];
  /** hides the target / performance card (flag `task_manager` dashboard); Top 10 clients & products stay */
  hideTargets?: boolean;
  /** make the Top 10 rows clickable (flag `task_manager` dashboard) */
  onPickClient?: (name: string) => void;
  onPickProduct?: (name: string) => void;
  /** a third card beside Top 10 clients / products (the arranged dashboard shows Leads by Stage there) */
  extraTopCard?: React.ReactNode;
  /** leaves out the Top 10 block (the arranged dashboard shows it separately, with its own Staff + period filter) */
  hideTop?: boolean;
}

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** stage colour: indigo → violet → pink → amber as the stages go up */
const stageColor = (i: number, n: number) => {
  const t = n <= 1 ? 1 : i / (n - 1);
  const hue = 235 - t * 195; // 235 (indigo) → 40 (amber)
  return { solid: `hsl(${hue} 70% 52%)`, soft: `hsl(${hue} 80% 95%)`, text: `hsl(${hue} 65% 35%)` };
};

/** animated number (counts up when the value changes) */
function useCountUp(value: number, ms = 1100) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(a + (value - a) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    // background tabs pause animation frames: make sure the final number always shows
    const done = setTimeout(() => {
      setShown(value);
      from.current = value;
    }, ms + 250);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(done);
    };
  }, [value, ms]);
  return shown;
}

/** becomes true one frame after mount / key change, so CSS transitions start from 0 */
function useGrow(key: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(false);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)));
    const fallback = setTimeout(() => setOn(true), 120); // in case animation frames are paused
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(fallback);
    };
  }, [key]);
  return on;
}

const monthRange = (y: number, m: number) => [new Date(y, m, 1), new Date(y, m + 1, 1)] as const;

/* ───────────── Target ladder ───────────── */
export function TargetLadder({ plan, sales, monthKey, isCurrentMonth, daysLeft }: { plan: TargetPlan; sales: number; monthKey: string; isCurrentMonth: boolean; daysLeft: number }) {
  const slabs = plan.slabs;
  const prog = stageFor(slabs, sales);
  const grow = useGrow(`${plan.id}-${monthKey}-${sales}`);
  const shownSales = useCountUp(sales);
  const shownIncentive = useCountUp(prog.incentive);
  const n = slabs.length;
  const cur = prog.index >= 0 ? stageColor(prog.index, n) : { solid: '#94a3b8', soft: '#f1f5f9', text: '#475569' };
  const nextIdx = prog.index + 1;
  const perDay = isCurrentMonth && prog.next && daysLeft > 0 ? prog.toNext / daysLeft : 0;

  return (
    <div className="space-y-4">
      {/* summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-gray-200 p-3">
          <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">Sales this month</div>
          <div className="text-2xl font-extrabold text-gray-900 mt-1 tabular-nums">{inr(shownSales)}</div>
          <div className="text-[10px] text-gray-400">{plan.basis === 'taxable' ? 'Taxable value, excl. GST' : 'Invoice total, incl. GST'}</div>
        </div>
        <div className="rounded-xl border p-3" style={{ borderColor: cur.solid, background: cur.soft }}>
          <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: cur.text }}>Current stage</div>
          <div className="flex items-center gap-1.5 mt-1">
            <Award className="w-5 h-5 shrink-0" style={{ color: cur.solid }} />
            <span className="text-base font-extrabold truncate" style={{ color: cur.text }}>{prog.stage ? prog.stage.name : 'Not started'}</span>
          </div>
          <div className="text-[10px] mt-0.5" style={{ color: cur.text }}>
            {prog.index >= 0 ? `Stage ${prog.index + 1} of ${n}` : `Starts at ${inr(slabs[0]?.from || 0)}`}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <div className="text-[11px] text-emerald-700 font-semibold uppercase tracking-wide">Incentive earned</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{inr(shownIncentive)}</div>
          <div className="text-[10px] text-emerald-600">{prog.next ? `Next stage pays ${inr(prog.next.incentive)}` : 'Highest incentive reached'}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
          <div className="text-[11px] text-amber-700 font-semibold uppercase tracking-wide">Next goal</div>
          {prog.next ? (
            <>
              <div className="text-sm font-extrabold text-amber-800 mt-1 truncate">{inr(prog.toNext)} more</div>
              <div className="text-[10px] text-amber-700 truncate">to become {prog.next.name}</div>
              {perDay > 0 && (
                <div className="text-[10px] text-amber-700 mt-0.5 flex items-center gap-1">
                  <Flame className="w-3 h-3" /> {inr(perDay)}/day for {daysLeft} day{daysLeft === 1 ? '' : 's'}
                </div>
              )}
            </>
          ) : (
            <div className="text-sm font-extrabold text-amber-800 mt-1 flex items-center gap-1">
              <Trophy className="w-4 h-4" /> Top stage reached!
            </div>
          )}
        </div>
      </div>

      {/* progress to next stage */}
      {prog.next && (
        <div>
          <div className="flex justify-between text-[11px] text-gray-500 mb-1">
            <span>{prog.stage ? prog.stage.name : 'Start'}</span>
            <span className="font-semibold text-gray-700">{Math.round(prog.stepFraction * 100)}% to {prog.next.name}</span>
          </div>
          <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-[1200ms] ease-out"
              style={{
                width: grow ? `${prog.stepFraction * 100}%` : '0%',
                background: `linear-gradient(90deg, ${cur.solid}, ${stageColor(nextIdx, n).solid})`,
              }}
            />
          </div>
        </div>
      )}

      {/* ladder */}
      <div className="overflow-x-auto pb-1">
        <div className="flex items-end gap-1.5 h-[230px] pt-9" style={{ minWidth: `${Math.max(n, 6) * 62}px` }}>
          {slabs.map((s, i) => {
            const c = stageColor(i, n);
            const heightPct = 26 + 74 * (n <= 1 ? 1 : i / (n - 1));
            const fill = i <= prog.index ? 1 : i === nextIdx ? prog.stepFraction : 0;
            const reached = i <= prog.index;
            const isCurrent = i === prog.index;
            return (
              <div key={s.name + i} className="flex-1 min-w-[56px] h-full flex flex-col justify-end items-center relative">
                {isCurrent && (
                  <div className="absolute -top-1 left-1/2 -translate-x-1/2 motion-safe:animate-bounce z-10">
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold text-white shadow whitespace-nowrap" style={{ background: c.solid }}>
                      You
                    </span>
                  </div>
                )}
                {isCurrent && (
                  // glowing outline around the current stage (the bar itself stays solid)
                  <div
                    className="absolute bottom-[48px] left-0 right-0 rounded-t-lg motion-safe:animate-pulse pointer-events-none"
                    style={{ height: `${heightPct}%`, boxShadow: `0 0 0 3px ${c.solid}, 0 0 18px 2px ${c.solid}` }}
                  />
                )}
                <div
                  className="relative w-full rounded-t-lg overflow-hidden border"
                  style={{
                    height: `${heightPct}%`,
                    background: '#f1f5f9',
                    borderColor: reached ? c.solid : '#e2e8f0',
                  }}
                  title={`${s.name}: from ${inr(s.from)} · incentive ${inr(s.incentive)}`}
                >
                  <div
                    className="absolute bottom-0 left-0 right-0 transition-[height] ease-out"
                    style={{
                      height: grow ? `${fill * 100}%` : '0%',
                      transitionDuration: '900ms',
                      transitionDelay: `${i * 70}ms`,
                      background: `linear-gradient(180deg, ${c.solid}, ${stageColor(Math.max(0, i - 1), n).solid})`,
                    }}
                  />
                  <div className="absolute inset-x-0 top-1 flex justify-center">
                    {reached ? (
                      <span className="w-5 h-5 rounded-full bg-white/90 flex items-center justify-center shadow-sm">
                        <Check className="w-3 h-3" style={{ color: c.solid }} />
                      </span>
                    ) : (
                      <span className="text-[9px] font-bold text-gray-400">{i + 1}</span>
                    )}
                  </div>
                  {s.incentive > 0 && (
                    <div className={`absolute inset-x-0 bottom-1 text-center text-[9px] font-bold ${fill > 0.25 ? 'text-white' : 'text-gray-500'}`}>
                      +{shortINR(s.incentive)}
                    </div>
                  )}
                </div>
                <div className="h-[44px] w-full text-center mt-1">
                  <div className={`text-[9.5px] leading-tight font-semibold line-clamp-2 ${reached ? '' : 'text-gray-500'}`} style={reached ? { color: c.text } : undefined}>
                    {s.name}
                  </div>
                  <div className="text-[9px] text-gray-400">{shortINR(s.from)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ───────────── Top 10 bars ───────────── */
export function TopList({
  title,
  icon,
  rows,
  empty,
  animKey,
  color,
  onPick,
}: {
  title: string;
  icon: React.ReactNode;
  rows: { name: string; sub: string; amount: number }[];
  empty: string;
  animKey: string;
  color: string;
  /** makes a row clickable (flag `task_manager` dashboard) */
  onPick?: (name: string) => void;
}) {
  const grow = useGrow(animKey);
  const max = Math.max(1, ...rows.map((r) => r.amount));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          {icon} {title}
        </h3>
        <span className="text-[11px] text-gray-500">Top 10 total: <b className="text-gray-800">{inr(total)}</b></span>
      </div>
      {rows.length === 0 ? (
        <div className="text-xs text-gray-400 text-center py-8">{empty}</div>
      ) : (
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.name + i} className="text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-5 h-5 shrink-0 rounded-full text-[10px] font-bold flex items-center justify-center ${
                    i === 0 ? 'bg-amber-400 text-white' : i === 1 ? 'bg-slate-400 text-white' : i === 2 ? 'bg-orange-400 text-white' : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {i + 1}
                </span>
                {onPick ? (
                  <button type="button" onClick={() => onPick(r.name)} className="font-semibold text-gray-800 truncate flex-1 text-left hover:text-[#1a237e] hover:underline cursor-pointer" title={r.name}>{r.name}</button>
                ) : (
                  <span className="font-semibold text-gray-800 truncate flex-1" title={r.name}>{r.name}</span>
                )}
                <span className="font-bold text-gray-900 tabular-nums">{inr(r.amount)}</span>
              </div>
              <div className="flex items-center gap-2 mt-1 pl-7">
                <div className="h-1.5 flex-1 rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] ease-out"
                    style={{ width: grow ? `${(r.amount / max) * 100}%` : '0%', transitionDuration: '900ms', transitionDelay: `${i * 60}ms`, background: color }}
                  />
                </div>
                <span className="text-[10px] text-gray-500 w-24 text-right truncate">{r.sub}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ───────────── period helpers ───────────── */

type Period = 'month' | 'fy' | 'lastfy' | 'all';
const ALL = '__all__';

const fyStart = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyLabel = (y: number) => `FY ${y}-${String(y + 1).slice(2)}`;
const monthKeyOf = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
const invDate = (o: SalesOrder) => new Date(`${String(o.date || o.created_at).slice(0, 10)}T00:00:00`);

/* ───────────── one staff: month-by-month (year) or year-by-year (all time) ───────────── */
function PeriodChart({
  bars,
  plan,
  animKey,
}: {
  bars: { label: string; sub?: string; sales: number; future?: boolean }[];
  plan?: TargetPlan;
  animKey: string;
}) {
  const grow = useGrow(animKey);
  const max = Math.max(1, ...bars.map((b) => b.sales));
  const n = plan?.slabs.length || 0;
  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex items-end gap-2 h-[210px] pt-6" style={{ minWidth: `${Math.max(bars.length, 4) * 58}px` }}>
        {bars.map((b, i) => {
          const prog = plan ? stageFor(plan.slabs, b.sales) : undefined;
          const col = prog && prog.index >= 0 ? stageColor(prog.index, n) : { solid: '#94a3b8', soft: '#f1f5f9', text: '#475569' };
          const h = b.sales > 0 ? Math.max(4, (b.sales / max) * 100) : 0;
          return (
            <div key={b.label + i} className="flex-1 min-w-[50px] h-full flex flex-col justify-end items-center" title={`${b.label}: ${inr(b.sales)}${prog?.stage ? ` · ${prog.stage.name} · incentive ${inr(prog.incentive)}` : ''}`}>
              <div className="text-[9.5px] font-bold text-gray-700 mb-0.5 whitespace-nowrap">{b.sales > 0 ? shortINR(b.sales) : ''}</div>
              <div className={`w-full rounded-t-md relative overflow-hidden ${b.future ? 'bg-gray-50 border border-dashed border-gray-200' : 'bg-gray-100'}`} style={{ height: 'calc(100% - 64px)' }}>
                <div
                  className="absolute bottom-0 left-0 right-0 rounded-t-md transition-[height] ease-out"
                  style={{
                    height: grow ? `${h}%` : '0%',
                    transitionDuration: '900ms',
                    transitionDelay: `${i * 60}ms`,
                    background: `linear-gradient(180deg, ${col.solid}, ${col.solid}cc)`,
                  }}
                />
              </div>
              <div className="h-[44px] w-full text-center mt-1">
                <div className="text-[10px] font-semibold text-gray-700">{b.label}</div>
                {prog?.stage ? (
                  <div className="text-[9px] leading-tight line-clamp-2 font-semibold" style={{ color: col.text }}>{prog.stage.name}</div>
                ) : (
                  <div className="text-[9px] text-gray-400">{b.sub || ''}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────── All staff: one row per person ───────────── */
function TeamTable({
  rows,
  period,
  animKey,
  onPick,
}: {
  rows: { name: string; sales: number; plan?: TargetPlan; incentive: number; stageName: string; stageIdx: number; toNext: number; nextName: string; stepFraction: number }[];
  period: Period;
  animKey: string;
  onPick: (name: string) => void;
}) {
  const grow = useGrow(animKey);
  const max = Math.max(1, ...rows.map((r) => r.sales));
  const total = rows.reduce((s, r) => s + r.sales, 0);
  const totalInc = rows.reduce((s, r) => s + r.incentive, 0);
  const shownTotal = useCountUp(total);
  const shownInc = useCountUp(totalInc);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-gray-200 p-3">
          <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">Team sales</div>
          <div className="text-2xl font-extrabold text-gray-900 mt-1 tabular-nums">{inr(shownTotal)}</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
          <div className="text-[11px] text-emerald-700 font-semibold uppercase tracking-wide">Incentives earned</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{inr(shownInc)}</div>
        </div>
        <div className="rounded-xl border border-gray-200 p-3">
          <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">Top seller</div>
          <div className="text-sm font-extrabold text-gray-900 mt-1 truncate">{rows[0]?.sales ? rows[0].name : '—'}</div>
          <div className="text-[10px] text-gray-500">{rows[0]?.sales ? inr(rows[0].sales) : ''}</div>
        </div>
        <div className="rounded-xl border border-gray-200 p-3">
          <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">{period === 'month' ? 'Reached a stage' : 'Staff with sales'}</div>
          <div className="text-2xl font-extrabold text-gray-900 mt-1">
            {period === 'month' ? rows.filter((r) => r.stageIdx >= 0).length : rows.filter((r) => r.sales > 0).length}
            <span className="text-sm font-semibold text-gray-400"> / {rows.length}</span>
          </div>
        </div>
      </div>
      <div className="overflow-x-auto border border-gray-200 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-[#f8fafc] text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left w-8">#</th>
              <th className="px-3 py-2 text-left">Staff</th>
              <th className="px-3 py-2 text-right">Sales</th>
              <th className="px-3 py-2 text-left">{period === 'month' ? 'Stage' : 'Best stage'}</th>
              <th className="px-3 py-2 text-right">Incentive</th>
              <th className="px-3 py-2 text-left w-[32%]">{period === 'month' ? 'Progress to next stage' : 'Share of top seller'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r, i) => {
              const n = r.plan?.slabs.length || 0;
              const col = r.stageIdx >= 0 ? stageColor(r.stageIdx, n) : { solid: '#94a3b8', soft: '#f1f5f9', text: '#64748b' };
              const frac = period === 'month' ? (r.plan ? r.stepFraction : 0) : r.sales / max;
              return (
                <tr key={r.name} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => onPick(r.name)} title="Open this staff member">
                  <td className="px-3 py-2 text-gray-500">{i + 1}</td>
                  <td className="px-3 py-2 font-semibold text-gray-800 whitespace-nowrap">{r.name}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums">{inr(r.sales)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {!r.plan ? (
                      <span className="text-gray-400">No target</span>
                    ) : r.stageIdx >= 0 ? (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold" style={{ background: col.soft, color: col.text, border: `1px solid ${col.solid}` }}>
                        {r.stageName}
                      </span>
                    ) : (
                      <span className="text-gray-400">Not started</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums">{r.plan ? inr(r.incentive) : '—'}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-gray-100 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-[width] ease-out"
                          style={{ width: grow ? `${frac * 100}%` : '0%', transitionDuration: '900ms', transitionDelay: `${i * 50}ms`, background: period === 'month' ? col.solid : 'linear-gradient(90deg,#3949ab,#7c4dff)' }}
                        />
                      </div>
                      <span className="text-[10px] text-gray-500 w-28 truncate text-right">
                        {period === 'month' ? (r.plan ? (r.nextName ? `${shortINR(r.toNext)} to ${r.nextName}` : 'Top stage') : '') : `${Math.round(frac * 100)}%`}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ───────────── main ───────────── */
export const StaffPerformance: React.FC<Props> = ({ orders, customers, leads, staffList, currentUserName, canPickStaff, payments = [], hideTargets = false, onPickClient, onPickProduct, extraTopCard, hideTop = false }) => {
  const [reportBusy, setReportBusy] = useState('');
  const [plans, setPlans] = useState<TargetPlan[]>([]);
  const [loaded, setLoaded] = useState(false);
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [period, setPeriod] = useState<Period>('month');

  useEffect(() => {
    targetService
      .fetchPlans()
      .then(setPlans)
      .catch(() => setPlans([]))
      .finally(() => setLoaded(true));
  }, []);

  const choices = useMemo(() => {
    const list = canPickStaff ? staffList : [currentUserName];
    return [...new Set(list.filter(Boolean))];
  }, [canPickStaff, staffList, currentUserName]);

  const [staff, setStaff] = useState('');
  useEffect(() => {
    if (staff === ALL && canPickStaff) return;
    if (staff && choices.some((c) => isStaff(c, staff))) return;
    // Admin / Manager start on "All Staff"; staff start on themselves
    if (canPickStaff && choices.length > 1) return setStaff(ALL);
    setStaff(choices.find((c) => isStaff(c, currentUserName)) || choices[0] || currentUserName);
  }, [choices, currentUserName, staff, canPickStaff]);

  const isAll = staff === ALL;
  const plan = !isAll && staff ? planForStaff(plans, staff) : undefined;
  const isCurrentMonth = ym.y === now.getFullYear() && ym.m === now.getMonth();
  const daysLeft = isCurrentMonth ? Math.max(1, new Date(ym.y, ym.m + 1, 0).getDate() - now.getDate() + 1) : 0;
  const thisFy = fyStart(now);

  /* range for the selected period */
  const [rStart, rEnd, rLabel] = useMemo((): [Date | undefined, Date | undefined, string] => {
    if (period === 'month') { const [a, b] = monthRange(ym.y, ym.m); return [a, b, `${FULL_MONTHS[ym.m]} ${ym.y}`]; }
    if (period === 'fy') return [new Date(thisFy, 3, 1), new Date(thisFy + 1, 3, 1), `This Year (${fyLabel(thisFy)})`];
    if (period === 'lastfy') return [new Date(thisFy - 1, 3, 1), new Date(thisFy, 3, 1), `Last Year (${fyLabel(thisFy - 1)})`];
    return [undefined, undefined, 'All Time'];
  }, [period, ym.y, ym.m, thisFy]);

  /* invoices of the selected staff (or everyone) */
  const allInvoices = useMemo(() => orders.filter((o) => o.type === 'invoice' && o.status !== 'cancelled'), [orders]);
  const mine = useMemo(() => (isAll ? allInvoices : staff ? staffInvoices(orders, staff) : []), [isAll, allInvoices, orders, staff]);
  const inRange = (o: SalesOrder) => !rStart || !rEnd || (invDate(o) >= rStart && invDate(o) < rEnd);
  const periodInv = useMemo(() => mine.filter(inRange), // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, rStart, rEnd]);

  /* sales per staff per month, valued with that person's plan basis */
  const monthly = useMemo(() => {
    const m = new Map<string, number>();
    allInvoices.forEach((o) => {
      const p = planForStaff(plans, o.staff_name || '');
      const d = invDate(o);
      const k = `${(o.staff_name || '').trim().toLowerCase()}|${monthKeyOf(d.getFullYear(), d.getMonth())}`;
      m.set(k, (m.get(k) || 0) + invoiceValue(o, p?.basis || 'with_tax'));
    });
    return m;
  }, [allInvoices, plans]);
  const salesOf = (name: string, y: number, mo: number) => monthly.get(`${name.trim().toLowerCase()}|${monthKeyOf(y, mo)}`) || 0;

  /* months covered by the period (for incentives: each month is judged on its own) */
  const periodMonths = useMemo(() => {
    const out: { y: number; m: number; future: boolean }[] = [];
    if (period === 'month') return [{ y: ym.y, m: ym.m, future: false }];
    let startD: Date;
    let endD: Date;
    if (period === 'all') {
      const first = allInvoices.reduce((min, o) => Math.min(min, invDate(o).getTime()), Date.now());
      startD = new Date(new Date(first).getFullYear(), new Date(first).getMonth(), 1);
      endD = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    } else {
      startD = rStart as Date;
      endD = rEnd as Date;
    }
    for (let d = new Date(startD); d < endD; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      out.push({ y: d.getFullYear(), m: d.getMonth(), future: d > now });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, ym.y, ym.m, rStart, rEnd, allInvoices]);

  const incentiveOver = (name: string, p?: TargetPlan) =>
    p ? periodMonths.reduce((s, mm) => s + stageFor(p.slabs, salesOf(name, mm.y, mm.m)).incentive, 0) : 0;
  const bestStage = (name: string, p?: TargetPlan) => {
    if (!p) return -1;
    return periodMonths.reduce((best, mm) => Math.max(best, stageFor(p.slabs, salesOf(name, mm.y, mm.m)).index), -1);
  };

  /* team table rows */
  const teamRows = useMemo(() => {
    if (!isAll) return [];
    return choices
      .map((name) => {
        const p = planForStaff(plans, name);
        const sales = periodMonths.reduce((s, mm) => s + salesOf(name, mm.y, mm.m), 0);
        if (period === 'month') {
          const prog = p ? stageFor(p.slabs, sales) : undefined;
          return {
            name, sales, plan: p, incentive: prog?.incentive || 0, stageIdx: prog?.index ?? -1, stageName: prog?.stage?.name || '',
            toNext: prog?.toNext || 0, nextName: prog?.next?.name || '', stepFraction: prog?.stepFraction || 0,
          };
        }
        const bi = bestStage(name, p);
        return { name, sales, plan: p, incentive: incentiveOver(name, p), stageIdx: bi, stageName: p && bi >= 0 ? p.slabs[bi].name : '', toNext: 0, nextName: '', stepFraction: 0 };
      })
      .sort((a, b) => b.sales - a.sales);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAll, choices, plans, periodMonths, monthly, period]);

  /* single staff, year / all time chart */
  const chartBars = useMemo(() => {
    if (isAll || period === 'month' || !staff) return [];
    if (period === 'all') {
      const byFy = new Map<number, number>();
      periodMonths.forEach((mm) => {
        const fy = mm.m >= 3 ? mm.y : mm.y - 1;
        byFy.set(fy, (byFy.get(fy) || 0) + salesOf(staff, mm.y, mm.m));
      });
      return [...byFy.entries()].sort((a, b) => a[0] - b[0]).map(([fy, sales]) => ({ label: fyLabel(fy).replace('FY ', ''), sub: 'FY', sales }));
    }
    return periodMonths.map((mm) => ({ label: `${MONTHS[mm.m]} ${String(mm.y).slice(2)}`, sales: salesOf(staff, mm.y, mm.m), future: mm.future }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAll, period, staff, periodMonths, monthly]);

  const singlePeriodSales = useMemo(() => periodMonths.reduce((s, mm) => s + (staff && !isAll ? salesOf(staff, mm.y, mm.m) : 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [periodMonths, staff, isAll, monthly]);

  /* top 10 clients / products */
  const { clients, products } = useMemo(() => {
    const custName = new Map(customers.map((c) => [c.id, c.company || c.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.company || l.name]));
    const cm = new Map<string, { name: string; amount: number; count: number }>();
    const pm = new Map<string, { name: string; amount: number; qty: number; unit: string }>();
    periodInv.forEach((o) => {
      const name = (o.customer_id && custName.get(o.customer_id)) || (o.lead_id && leadName.get(o.lead_id)) || o.reference_name || 'Unknown';
      const key = o.customer_id || o.lead_id || name;
      const c = cm.get(key) || { name, amount: 0, count: 0 };
      c.amount += Number(o.total_amount || 0);
      c.count += 1;
      cm.set(key, c);
      (o.items || []).forEach((it) => {
        const pname = (it.product || '').trim() || 'Item';
        const p = pm.get(pname.toLowerCase()) || { name: pname, amount: 0, qty: 0, unit: it.unit || '' };
        p.amount += calcLine(it).amount;
        p.qty += Number(it.quantity || 0);
        if (!p.unit && it.unit) p.unit = it.unit;
        pm.set(pname.toLowerCase(), p);
      });
    });
    return {
      clients: [...cm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10)
        .map((c) => ({ name: c.name, sub: `${c.count} invoice${c.count === 1 ? '' : 's'}`, amount: c.amount })),
      products: [...pm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10)
        .map((p) => ({ name: p.name, sub: `Qty ${Math.round(p.qty * 100) / 100}${p.unit ? ` ${p.unit}` : ''}`, amount: p.amount })),
    };
  }, [periodInv, customers, leads]);

  const shiftMonth = (d: number) =>
    setYm(({ y, m }) => {
      const t = new Date(y, m + d, 1);
      return { y: t.getFullYear(), m: t.getMonth() };
    });

  const animKey = `${staff}-${period}-${ym.y}-${ym.m}`;

  /* one-click monthly report (PDF with graphs): team report for "All Staff", else that person */
  const downloadReport = async () => {
    if (reportBusy || !staff) return;
    setReportBusy('Preparing…');
    try {
      const { downloadPerformanceReport } = await import('./performanceReport');
      const names = isAll ? choices : [staff];
      const mon = `${MONTHS[ym.m]}_${ym.y}`;
      await downloadPerformanceReport(
        {
          staffNames: names,
          team: isAll,
          y: ym.y,
          m: ym.m,
          plans,
          orders,
          payments,
          leads,
          customers,
          onProgress: (d, t) => setReportBusy(t > 1 ? `Page ${Math.min(d + 1, t)}/${t}…` : 'Creating…'),
        },
        isAll ? `Team_Performance_${mon}` : `Performance_${staff}_${mon}`
      );
    } catch (err) {
      alert(`Could not create the report: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReportBusy('');
    }
  };
  const who = isAll ? 'all staff' : staff || 'this staff';
  const title = isAll
    ? period === 'month' ? 'Team Targets' : 'Team Performance'
    : isStaff(staff, currentUserName)
      ? period === 'month' ? 'My Monthly Target' : 'My Performance'
      : `${period === 'month' ? 'Monthly Target' : 'Performance'} — ${staff}`;

  return (
    <div className="space-y-4">
      {!hideTargets && (
      <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-500" /> {title}
            </h3>
            <p className="text-[11px] text-gray-500">
              {rLabel}
              {plan ? ` · ${plan.name}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canPickStaff && choices.length > 1 && (
              <div className="relative">
                <UserIcon className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
                <select
                  value={staff}
                  onChange={(e) => setStaff(e.target.value)}
                  className="h-8 pl-8 pr-2 border border-gray-300 rounded-md text-xs bg-white cursor-pointer max-w-[220px]"
                >
                  <option value={ALL}>All Staff</option>
                  {choices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                      {planForStaff(plans, c) ? '' : ' (no target)'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={downloadReport}
              disabled={!!reportBusy || !loaded}
              title={`Download the ${FULL_MONTHS[ym.m]} ${ym.y} ${isAll ? 'team' : ''} performance report (PDF)`}
              className="h-8 inline-flex items-center gap-1.5 px-3 rounded-md bg-[#1a237e] hover:bg-[#151c65] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {reportBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              {reportBusy || `${isAll ? 'Team Report' : 'Report'} · ${MONTHS[ym.m]} ${ym.y}`}
            </button>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
              className="h-8 px-2 border border-gray-300 rounded-md text-xs bg-white cursor-pointer font-semibold text-gray-700"
              title="Period"
            >
              <option value="month">Month</option>
              <option value="fy">This Year ({fyLabel(thisFy)})</option>
              <option value="lastfy">Last Year ({fyLabel(thisFy - 1)})</option>
              <option value="all">All Time</option>
            </select>
            {period === 'month' && (
              <div className="flex items-center border border-gray-300 rounded-md overflow-hidden text-xs">
                <button type="button" onClick={() => shiftMonth(-1)} className="px-2 h-8 hover:bg-gray-50 cursor-pointer" title="Previous month">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 font-semibold text-gray-800 w-[78px] text-center">
                  {MONTHS[ym.m]} {ym.y}
                </span>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  disabled={isCurrentMonth}
                  className="px-2 h-8 hover:bg-gray-50 cursor-pointer disabled:opacity-30 disabled:cursor-default"
                  title="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {!loaded ? (
          <div className="h-40 rounded-lg bg-gray-50 animate-pulse" />
        ) : isAll ? (
          <TeamTable rows={teamRows} period={period} animKey={`t-${animKey}`} onPick={(n) => setStaff(n)} />
        ) : period === 'month' ? (
          plan && plan.slabs.length ? (
            <TargetLadder plan={plan} sales={salesOf(staff, ym.y, ym.m)} monthKey={`${staff}-${ym.y}-${ym.m}`} isCurrentMonth={isCurrentMonth} daysLeft={daysLeft} />
          ) : (
            <div className="flex items-center gap-3 rounded-lg bg-gray-50 border border-dashed border-gray-300 p-4 text-xs text-gray-600">
              <TrendingUp className="w-5 h-5 text-gray-400 shrink-0" />
              <div>
                <div className="font-semibold text-gray-800">No target assigned{staff ? ` to ${staff}` : ''}.</div>
                <div>
                  Sales in {FULL_MONTHS[ym.m]}: <b>{inr(salesOf(staff, ym.y, ym.m))}</b>.{' '}
                  {canPickStaff ? 'An Admin can assign one in Settings → Performance Settings → Targets.' : 'Ask your Admin to assign a target.'}
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-gray-200 p-3">
                <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">Total sales</div>
                <div className="text-2xl font-extrabold text-gray-900 mt-1 tabular-nums">{inr(singlePeriodSales)}</div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <div className="text-[11px] text-emerald-700 font-semibold uppercase tracking-wide">Incentives earned</div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{plan ? inr(incentiveOver(staff, plan)) : '—'}</div>
                <div className="text-[10px] text-emerald-600">{plan ? 'Each month counted on its own' : 'No target assigned'}</div>
              </div>
              <div className="rounded-xl border border-gray-200 p-3">
                <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">{period === 'all' ? 'Best year' : 'Best month'}</div>
                {(() => {
                  const best = [...chartBars].sort((a, b) => b.sales - a.sales)[0];
                  return best && best.sales > 0 ? (
                    <>
                      <div className="text-sm font-extrabold text-gray-900 mt-1">{best.label}</div>
                      <div className="text-[10px] text-gray-500">{inr(best.sales)}</div>
                    </>
                  ) : (
                    <div className="text-sm text-gray-400 mt-1">—</div>
                  );
                })()}
              </div>
              <div className="rounded-xl border border-gray-200 p-3">
                <div className="text-[11px] text-gray-500 font-semibold uppercase tracking-wide">Best stage</div>
                <div className="text-sm font-extrabold text-gray-900 mt-1 truncate">
                  {plan && bestStage(staff, plan) >= 0 ? plan.slabs[bestStage(staff, plan)].name : '—'}
                </div>
                <div className="text-[10px] text-gray-500">
                  {plan ? `${periodMonths.filter((mm) => stageFor(plan.slabs, salesOf(staff, mm.y, mm.m)).index >= 0).length} month(s) with a stage` : ''}
                </div>
              </div>
            </div>
            <PeriodChart bars={chartBars} plan={period === 'all' ? undefined : plan} animKey={`pc-${animKey}`} />
          </div>
        )}
      </div>
      )}

      {/* Top 10 */}
      {!hideTop && (<>
      <div className="text-xs text-gray-500">
        Top clients &amp; products · <b className="text-gray-700">{isAll ? 'All Staff' : staff}</b> · <b className="text-gray-700">{rLabel}</b>
      </div>
      <div className={`grid grid-cols-1 gap-4 ${extraTopCard ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <TopList
          title="Top 10 Clients"
          icon={<Users className="w-4 h-4 text-[#3949ab]" />}
          rows={clients}
          empty={`No invoices for ${who} in ${rLabel}.`}
          animKey={`c-${animKey}`}
          color="linear-gradient(90deg,#3949ab,#7c4dff)"
          onPick={onPickClient}
        />
        <TopList
          title="Top 10 Products"
          icon={<Package className="w-4 h-4 text-emerald-600" />}
          rows={products}
          empty={`No products sold by ${who} in ${rLabel}.`}
          animKey={`p-${animKey}`}
          color="linear-gradient(90deg,#059669,#34d399)"
          onPick={onPickProduct}
        />
        {extraTopCard}
      </div>
      </>)}
    </div>
  );
};