/** Period choices used by dashboard filters: [from, to) in local time. The week starts on Monday, the financial year in April. */
export type PeriodId = 'today' | 'week' | 'thismonth' | 'lastmonth' | 'month' | 'fy' | 'lastfy' | 'all' | 'custom';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86400000;
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export const currentFy = () => {
  const n = new Date();
  return n.getMonth() >= 3 ? n.getFullYear() : n.getFullYear() - 1;
};
export const fyLabel = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;

export function periodRange(period: PeriodId, ym: { y: number; m: number }, customFrom: string, customTo: string): [number, number] {
  const today = startOfDay(new Date());
  const n = new Date();
  switch (period) {
    case 'today':
      return [today, today + DAY];
    case 'week': {
      const monday = today - ((n.getDay() + 6) % 7) * DAY;
      return [monday, monday + 7 * DAY];
    }
    case 'thismonth':
      return [new Date(n.getFullYear(), n.getMonth(), 1).getTime(), new Date(n.getFullYear(), n.getMonth() + 1, 1).getTime()];
    case 'lastmonth':
      return [new Date(n.getFullYear(), n.getMonth() - 1, 1).getTime(), new Date(n.getFullYear(), n.getMonth(), 1).getTime()];
    case 'month':
      return [new Date(ym.y, ym.m, 1).getTime(), new Date(ym.y, ym.m + 1, 1).getTime()];
    case 'fy':
    case 'lastfy': {
      const fy = currentFy() - (period === 'lastfy' ? 1 : 0);
      return [new Date(fy, 3, 1).getTime(), new Date(fy + 1, 3, 1).getTime()];
    }
    case 'all':
      return [new Date(2000, 0, 1).getTime(), Number.MAX_SAFE_INTEGER];
    default: {
      const f = customFrom ? startOfDay(new Date(`${customFrom}T00:00:00`)) : today;
      const t = customTo ? startOfDay(new Date(`${customTo}T00:00:00`)) + DAY : f + DAY;
      return [f, Math.max(t, f + DAY)];
    }
  }
}

/** timestamp of a stored date ("2026-11-24") or timestamp, in local time */
export const timeOf = (s?: string | null): number => {
  if (!s) return NaN;
  return new Date(s.length === 10 ? `${s}T00:00:00` : s).getTime();
};
