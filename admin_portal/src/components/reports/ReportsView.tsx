import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { Lead, Customer, SalesOrder, Expense } from '../../types/crm';

/**
 * Reports — same six reports as UpTeams, built from the live data:
 *  Performance (per staff), DSR (per day), Leads, Invoices, Sales (product-wise), Expenses.
 */

interface ReportsViewProps {
  leads: Lead[];
  customers: Customer[];
  orders: SalesOrder[];
  expenses: Expense[];
  staffList: string[];
}

type ReportTab = 'pms' | 'dsr' | 'leads' | 'invoices' | 'sales' | 'expenses';
type Period = 'd' | 'w' | 'm' | 'q' | 'y';

const TABS: { id: ReportTab; label: string }[] = [
  { id: 'pms', label: 'Performance' },
  { id: 'dsr', label: 'DSR' },
  { id: 'leads', label: 'Leads' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'sales', label: 'Sales' },
  { id: 'expenses', label: 'Expenses' },
];

const PERIODS: { id: Period; label: string }[] = [
  { id: 'w', label: 'Weekly' },
  { id: 'm', label: 'Monthly' },
  { id: 'q', label: 'Quarterly' },
  { id: 'y', label: 'Yearly' },
];

const STAGE_LABELS: Record<string, string> = {
  newLead: 'New',
  contacted: 'Contacted',
  proposalSent: 'Proposal Sent',
  sampleSent: 'Sample Sent',
  disqualified: 'Disqualified',
  converted: 'Converted',
};

const fmtINR = (n: number) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmtNum = (n: number) => Number(n || 0).toLocaleString('en-IN');
const DAY = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dmy = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** 'YYYY-MM-DD' or ISO → local date (date-only strings must not shift by timezone) */
function toDate(s?: string | null): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m && s.length <= 10) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : startOfDay(d);
}

interface Range {
  start: Date;
  end: Date; // inclusive
  label: string;
}

function rangeFor(period: Period, anchor: Date): Range {
  const a = startOfDay(anchor);
  if (period === 'd') return { start: a, end: a, label: `${pad(a.getDate())} ${MON[a.getMonth()]} ${a.getFullYear()}` };
  if (period === 'w') {
    const dow = (a.getDay() + 6) % 7; // Monday = 0
    const start = new Date(a);
    start.setDate(a.getDate() - dow);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start, end, label: `${dmy(start)} to ${dmy(end)}` };
  }
  if (period === 'm') {
    const start = new Date(a.getFullYear(), a.getMonth(), 1);
    const end = new Date(a.getFullYear(), a.getMonth() + 1, 0);
    return { start, end, label: `${['January','February','March','April','May','June','July','August','September','October','November','December'][a.getMonth()]} ${a.getFullYear()}` };
  }
  if (period === 'q') {
    const q = Math.floor(a.getMonth() / 3);
    const start = new Date(a.getFullYear(), q * 3, 1);
    const end = new Date(a.getFullYear(), q * 3 + 3, 0);
    return { start, end, label: `${MON[start.getMonth()]} - ${MON[end.getMonth()]} ${a.getFullYear()}` };
  }
  const start = new Date(a.getFullYear(), 0, 1);
  const end = new Date(a.getFullYear(), 11, 31);
  return { start, end, label: `${a.getFullYear()}` };
}

function shift(period: Period, anchor: Date, dir: -1 | 1): Date {
  const d = new Date(anchor);
  if (period === 'd') d.setDate(d.getDate() + dir);
  else if (period === 'w') d.setDate(d.getDate() + 7 * dir);
  else if (period === 'm') d.setMonth(d.getMonth() + dir, 1);
  else if (period === 'q') d.setMonth(d.getMonth() + 3 * dir, 1);
  else d.setFullYear(d.getFullYear() + dir, 0, 1);
  return d;
}

const inRange = (d: Date | null, r: Range) => !!d && d >= r.start && d <= r.end;

/** chart buckets: days for a week/month, months for a quarter/year */
function buckets(period: Period, r: Range): { key: string; label: string }[] {
  if (period === 'w' || period === 'm' || period === 'd') {
    const out: { key: string; label: string }[] = [];
    for (let d = new Date(r.start); d <= r.end; d.setDate(d.getDate() + 1)) {
      out.push({ key: ymd(d), label: period === 'w' ? `${pad(d.getDate())} (${DAY[d.getDay()]})` : `${pad(d.getDate())}` });
    }
    return out;
  }
  const out: { key: string; label: string }[] = [];
  for (let d = new Date(r.start); d <= r.end; d.setMonth(d.getMonth() + 1, 1)) {
    out.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: `${MON[d.getMonth()]} ${d.getFullYear()}` });
  }
  return out;
}
const bucketKey = (period: Period, d: Date) => (period === 'q' || period === 'y' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : ymd(d));

/* ───────────── small SVG bar chart (no library) ───────────── */
const BarChart: React.FC<{ data: { label: string; value: number }[]; money?: boolean }> = ({ data, money }) => {
  const max = Math.max(1, ...data.map((d) => d.value));
  const W = Math.max(640, data.length * 56);
  const H = 260;
  const padL = 56;
  const padB = 34;
  const padT = 22;
  const innerH = H - padB - padT;
  const bw = (W - padL - 10) / data.length;
  const ticks = 5;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: W > 640 ? W : undefined }} className="text-[11px]">
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const v = (max / ticks) * i;
          const y = padT + innerH - (v / max) * innerH;
          return (
            <g key={i}>
              <line x1={padL} x2={W - 6} y1={y} y2={y} stroke="#eef0f6" />
              <text x={padL - 6} y={y + 4} textAnchor="end" fill="#6b7280">
                {money ? fmtINR(Math.round(v)) : Math.round(v)}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.value / max) * innerH;
          const x = padL + i * bw + bw * 0.18;
          const y = padT + innerH - h;
          return (
            <g key={d.label + i}>
              <rect x={x} y={y} width={bw * 0.64} height={h} rx="2" fill="#1a237e" />
              <text x={x + bw * 0.32} y={y - 5} textAnchor="middle" fill="#374151" fontWeight={600}>
                {money ? fmtINR(Math.round(d.value * 100) / 100) : d.value}
              </text>
              <text x={x + bw * 0.32} y={H - padB + 16} textAnchor="middle" fill="#6b7280">
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

const selectCls =
  'px-2.5 py-1.5 border border-gray-300 rounded-md bg-white text-gray-700 text-xs focus:ring-2 focus:ring-[#3949ab] focus:outline-hidden cursor-pointer';
const card = 'bg-white rounded-xl border border-gray-200 shadow-2xs';

export const ReportsView: React.FC<ReportsViewProps> = ({ leads, customers, orders, expenses, staffList }) => {
  const [tab, setTab] = useState<ReportTab>('pms');
  const [period, setPeriod] = useState<Period>('w');
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [staff, setStaff] = useState('All');
  const [leadStage, setLeadStage] = useState('All');
  const [invStatus, setInvStatus] = useState('All');
  const [expStatus, setExpStatus] = useState('All');
  const [payStatus, setPayStatus] = useState('All');
  const [groupBy, setGroupBy] = useState<'product' | 'staff' | 'customer'>('product');

  const effPeriod: Period = tab === 'dsr' ? 'd' : tab === 'sales' || tab === 'pms' ? (period === 'w' ? 'm' : period) : period;
  const range = useMemo(() => rangeFor(effPeriod, anchor), [effPeriod, anchor]);
  const byStaff = <T extends { staff_name?: string }>(rows: T[]) => (staff === 'All' ? rows : rows.filter((r) => (r.staff_name || '') === staff));

  /* ── rows in the period ── */
  const leadRows = useMemo(
    () => byStaff(leads).filter((l) => inRange(toDate(l.date || l.created_at), range) && (leadStage === 'All' || l.stage === leadStage)),
    [leads, range, staff, leadStage]
  );
  const customerRows = useMemo(() => byStaff(customers).filter((c) => inRange(toDate(c.created_at), range)), [customers, range, staff]);
  const invoiceRows = useMemo(
    () =>
      byStaff(orders).filter((o) => {
        if (o.type !== 'invoice' || !inRange(toDate(o.date || o.created_at), range)) return false;
        if (invStatus === 'All') return true;
        if (invStatus === 'cancelled') return o.status === 'cancelled';
        return o.status !== 'cancelled' && (o.payment_status || 'unpaid') === invStatus;
      }),
    [orders, range, staff, invStatus]
  );
  const expenseRows = useMemo(
    () => byStaff(expenses).filter((e) => inRange(toDate(e.date), range) && (expStatus === 'All' || e.status === expStatus)),
    [expenses, range, staff, expStatus]
  );

  const chart = (rows: { d: Date | null; v: number }[]) => {
    const b = buckets(effPeriod, range);
    const sums = new Map<string, number>(b.map((x) => [x.key, 0]));
    rows.forEach((r) => {
      if (!r.d) return;
      const k = bucketKey(effPeriod, r.d);
      if (sums.has(k)) sums.set(k, (sums.get(k) || 0) + r.v);
    });
    return b.map((x) => ({ label: x.label, value: Math.round((sums.get(x.key) || 0) * 100) / 100 }));
  };

  /* ── Sales report (product-wise, like UpTeams) ── */
  const salesRows = useMemo(() => {
    const custName = new Map(customers.map((c) => [c.id, c.company || c.name]));
    const leadName = new Map(leads.map((l) => [l.id, l.company || l.name]));
    const inv = byStaff(orders).filter(
      (o) =>
        o.type === 'invoice' &&
        o.status !== 'cancelled' &&
        inRange(toDate(o.date || o.created_at), range) &&
        (payStatus === 'All' || (o.payment_status || 'unpaid') === payStatus)
    );
    const m = new Map<string, { name: string; qty: number; amount: number }>();
    inv.forEach((o) => {
      (o.items || []).forEach((it) => {
        const qty = Number(it.quantity || 0);
        const rate = Number(it.rate || 0);
        const disc = Number(it.discount || 0);
        const gross = qty * rate;
        const discount = it.discount_type === 0 ? qty * disc : (gross * disc) / 100;
        const taxable = gross - discount;
        const amount = Math.round(taxable * (1 + Number(it.tax_percent || 0) / 100) * 100) / 100; // with tax, as UpTeams
        const key =
          groupBy === 'product'
            ? it.product || '—'
            : groupBy === 'staff'
              ? o.staff_name || '—'
              : (o.customer_id && custName.get(o.customer_id)) || (o.lead_id && leadName.get(o.lead_id)) || '—';
        const cur = m.get(key) || { name: key, qty: 0, amount: 0 };
        cur.qty += qty;
        cur.amount += amount;
        m.set(key, cur);
      });
    });
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  }, [orders, customers, leads, range, staff, payStatus, groupBy]);

  const downloadSales = () => {
    const rows = salesRows.map((r) => ({
      [groupBy === 'product' ? 'Product' : groupBy === 'staff' ? 'Staff' : 'Customer']: r.name,
      Quantity: r.qty,
      'Average Price (₹)': r.qty ? Math.round((r.amount / r.qty) * 100) / 100 : 0,
      'Amount (₹)': Math.round(r.amount * 100) / 100,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sales Report');
    XLSX.writeFile(wb, `sales_report_${range.label.replace(/[^\w]+/g, '_')}.xlsx`);
  };

  /* ── DSR: per staff for one day ── */
  const dsr = useMemo(() => {
    const tally = (rows: { staff_name?: string }[], val?: (r: { total_amount?: number }) => number) => {
      const m = new Map<string, number>();
      rows.forEach((r) => m.set(r.staff_name || '—', (m.get(r.staff_name || '—') || 0) + (val ? val(r as { total_amount?: number }) : 1)));
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const sales = byStaff(orders).filter((o) => o.type === 'invoice' && o.status !== 'cancelled' && inRange(toDate(o.date || o.created_at), range));
    return {
      leads: tally(byStaff(leads).filter((l) => inRange(toDate(l.date || l.created_at), range))),
      customers: tally(customerRows),
      sales: tally(sales, (o) => Number(o.total_amount || 0)),
    };
  }, [leads, orders, customerRows, range, staff]);

  /* ── Performance: per staff for the period ── */
  const perf = useMemo(() => {
    const names = new Set<string>(staffList);
    const rows = names.size ? [...names] : [];
    const pLeads = byStaff(leads).filter((l) => inRange(toDate(l.date || l.created_at), range));
    const pInv = byStaff(orders).filter((o) => o.type === 'invoice' && o.status !== 'cancelled' && inRange(toDate(o.date || o.created_at), range));
    const pExp = byStaff(expenses).filter((e) => inRange(toDate(e.date), range));
    [...pLeads, ...customerRows, ...pInv, ...pExp].forEach((r) => r.staff_name && names.add(r.staff_name));
    return [...names]
      .filter((n) => staff === 'All' || n === staff)
      .map((n) => ({
        name: n,
        leads: pLeads.filter((l) => l.staff_name === n).length,
        converted: pLeads.filter((l) => l.staff_name === n && l.stage === 'converted').length,
        customers: customerRows.filter((c) => c.staff_name === n).length,
        invoices: pInv.filter((o) => o.staff_name === n).length,
        sales: pInv.filter((o) => o.staff_name === n).reduce((s, o) => s + Number(o.total_amount || 0), 0),
        collected: pInv.filter((o) => o.staff_name === n).reduce((s, o) => s + Number(o.payment_amount || 0), 0),
        expenses: pExp.filter((e) => e.staff_name === n).reduce((s, e) => s + Number(e.amount || 0), 0),
      }))
      .filter((r) => rows.includes(r.name) || r.leads || r.customers || r.invoices || r.expenses)
      .sort((a, b) => b.sales - a.sales || b.leads - a.leads);
  }, [staffList, leads, orders, expenses, customerRows, range, staff]);

  const stageOptions = useMemo(() => {
    const keys = [...new Set(leads.map((l) => l.stage).filter(Boolean))];
    const order = Object.keys(STAGE_LABELS);
    keys.sort((a, b) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b)));
    return keys.map((k) => ({ key: k, label: STAGE_LABELS[k] || k }));
  }, [leads]);

  const leadTotal = leadRows.length;
  const invoiceTotal = invoiceRows.reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const expenseTotal = expenseRows.reduce((s, e) => s + Number(e.amount || 0), 0);
  const salesQty = salesRows.reduce((s, r) => s + r.qty, 0);
  const salesAmt = salesRows.reduce((s, r) => s + r.amount, 0);
  const showPeriods = tab !== 'dsr';
  const periodChoices = tab === 'sales' || tab === 'pms' ? PERIODS.filter((p) => p.id !== 'w') : PERIODS;
  const prevLabel = effPeriod === 'd' ? 'Day' : effPeriod === 'w' ? 'Week' : effPeriod === 'm' ? 'Month' : effPeriod === 'q' ? 'Quarter' : 'Year';

  const th = 'px-4 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wider';
  const td = 'px-4 py-2.5 text-xs text-gray-800';

  return (
    <div className="space-y-4">
      {/* ── report tabs + filters ── */}
      <div className={`${card} p-2 flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex items-center gap-1 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                tab === t.id ? 'bg-[#3949ab] text-white shadow-xs' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <select value={staff} onChange={(e) => setStaff(e.target.value)} className={selectCls}>
            <option value="All">All Staff</option>
            {staffList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {tab === 'leads' && (
            <select value={leadStage} onChange={(e) => setLeadStage(e.target.value)} className={selectCls}>
              <option value="All">All Stages</option>
              {stageOptions.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
          {tab === 'invoices' && (
            <select value={invStatus} onChange={(e) => setInvStatus(e.target.value)} className={selectCls}>
              <option value="All">All</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partially Paid</option>
              <option value="paid">Fully Paid</option>
              <option value="cancelled">Cancelled</option>
            </select>
          )}
          {tab === 'sales' && (
            <>
              <select value={payStatus} onChange={(e) => setPayStatus(e.target.value)} className={selectCls}>
                <option value="All">All</option>
                <option value="paid">Paid</option>
                <option value="partial">Partially Paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
              <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} className={selectCls}>
                <option value="product">Product</option>
                <option value="staff">Staff</option>
                <option value="customer">Customer</option>
              </select>
            </>
          )}
          {tab === 'expenses' && (
            <select value={expStatus} onChange={(e) => setExpStatus(e.target.value)} className={selectCls}>
              <option value="All">All</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
          )}
          {showPeriods && (
            <div className="flex items-center gap-1">
              {periodChoices.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setPeriod(p.id)}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    effPeriod === p.id ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── period navigation ── */}
      <div className={`${card} px-4 py-2.5 flex items-center justify-between`}>
        <button onClick={() => setAnchor((a) => shift(effPeriod, a, -1))} className="flex items-center gap-1 text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer">
          <ChevronLeft className="w-4 h-4" /> Previous {prevLabel}
        </button>
        <div className="text-xs font-bold text-gray-800">{range.label}</div>
        <button onClick={() => setAnchor((a) => shift(effPeriod, a, 1))} className="flex items-center gap-1 text-xs font-semibold text-[#1a237e] hover:underline cursor-pointer">
          Next {prevLabel} <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* ── PERFORMANCE ── */}
      {tab === 'pms' && (
        <div className={`${card} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-gray-50">
                <tr>
                  <th className={th}>Staff</th>
                  <th className={`${th} text-right`}>Leads</th>
                  <th className={`${th} text-right`}>Converted</th>
                  <th className={`${th} text-right`}>Customers</th>
                  <th className={`${th} text-right`}>Invoices</th>
                  <th className={`${th} text-right`}>Sales (₹)</th>
                  <th className={`${th} text-right`}>Collected (₹)</th>
                  <th className={`${th} text-right`}>Expenses (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {perf.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-gray-400">
                      No record found
                    </td>
                  </tr>
                )}
                {perf.map((r) => (
                  <tr key={r.name} className="hover:bg-gray-50/70">
                    <td className={`${td} font-semibold`}>{r.name}</td>
                    <td className={`${td} text-right`}>{fmtNum(r.leads)}</td>
                    <td className={`${td} text-right`}>{fmtNum(r.converted)}</td>
                    <td className={`${td} text-right`}>{fmtNum(r.customers)}</td>
                    <td className={`${td} text-right`}>{fmtNum(r.invoices)}</td>
                    <td className={`${td} text-right font-semibold`}>{fmtINR(r.sales)}</td>
                    <td className={`${td} text-right text-emerald-700`}>{fmtINR(r.collected)}</td>
                    <td className={`${td} text-right text-rose-700`}>{fmtINR(r.expenses)}</td>
                  </tr>
                ))}
              </tbody>
              {perf.length > 0 && (
                <tfoot className="bg-gray-50 font-bold">
                  <tr>
                    <td className={td}>Total</td>
                    <td className={`${td} text-right`}>{fmtNum(perf.reduce((s, r) => s + r.leads, 0))}</td>
                    <td className={`${td} text-right`}>{fmtNum(perf.reduce((s, r) => s + r.converted, 0))}</td>
                    <td className={`${td} text-right`}>{fmtNum(perf.reduce((s, r) => s + r.customers, 0))}</td>
                    <td className={`${td} text-right`}>{fmtNum(perf.reduce((s, r) => s + r.invoices, 0))}</td>
                    <td className={`${td} text-right`}>{fmtINR(perf.reduce((s, r) => s + r.sales, 0))}</td>
                    <td className={`${td} text-right`}>{fmtINR(perf.reduce((s, r) => s + r.collected, 0))}</td>
                    <td className={`${td} text-right`}>{fmtINR(perf.reduce((s, r) => s + r.expenses, 0))}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* ── DSR ── */}
      {tab === 'dsr' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(
            [
              { title: 'Leads', rows: dsr.leads, total: dsr.leads.reduce((s, r) => s + r[1], 0), money: false },
              { title: 'Customers', rows: dsr.customers, total: dsr.customers.reduce((s, r) => s + r[1], 0), money: false },
              { title: 'Sales', rows: dsr.sales, total: dsr.sales.reduce((s, r) => s + r[1], 0), money: true },
            ] as { title: string; rows: [string, number][]; total: number; money: boolean }[]
          ).map((b) => (
            <div key={b.title} className={`${card} p-4`}>
              <div className="flex items-center justify-between border-b border-gray-100 pb-2 mb-2">
                <span className="text-xs font-bold text-gray-800 uppercase tracking-wider">{b.title}</span>
                <span className="text-sm font-bold text-[#1a237e]">{b.money ? `₹${fmtINR(b.total)}` : fmtNum(b.total)}</span>
              </div>
              {b.rows.length === 0 ? (
                <div className="text-xs text-gray-400 py-3 text-center">No record found</div>
              ) : (
                b.rows.map(([name, v]) => (
                  <div key={name} className="flex items-center justify-between py-1.5 text-xs">
                    <span className="text-gray-700">{name}</span>
                    <span className="font-semibold text-gray-900">{b.money ? `₹${fmtINR(v)}` : fmtNum(v)}</span>
                  </div>
                ))
              )}
            </div>
          ))}
        </div>
      )}

      {/* ── LEADS ── */}
      {tab === 'leads' && (
        <div className={`${card} p-4 space-y-3`}>
          <BarChart data={chart(leadRows.map((l) => ({ d: toDate(l.date || l.created_at), v: 1 })))} />
          <div className="text-xs font-semibold text-gray-700">
            Total Leads: <span className="font-bold text-gray-900">{fmtNum(leadTotal)}</span>
          </div>
        </div>
      )}

      {/* ── INVOICES ── */}
      {tab === 'invoices' && (
        <div className={`${card} p-4 space-y-3`}>
          <BarChart data={chart(invoiceRows.map((o) => ({ d: toDate(o.date || o.created_at), v: Number(o.total_amount || 0) })))} money />
          <div className="text-xs font-semibold text-gray-700">
            Total Invoices: <span className="font-bold text-gray-900">₹{fmtINR(invoiceTotal)}</span>
            <span className="ml-3 text-gray-500">({fmtNum(invoiceRows.length)} invoices)</span>
          </div>
        </div>
      )}

      {/* ── SALES (product-wise) ── */}
      {tab === 'sales' && (
        <div className={`${card} overflow-hidden`}>
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-100">
            <span className="text-xs font-bold text-gray-800 uppercase tracking-wider">Sales by {groupBy}</span>
            <button onClick={downloadSales} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] text-white rounded text-xs font-semibold cursor-pointer hover:bg-[#151c65]">
              <Download className="w-3.5 h-3.5" /> Download All
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-gray-50">
                <tr>
                  <th className={th}>{groupBy === 'product' ? 'Product' : groupBy === 'staff' ? 'Staff' : 'Customer'}</th>
                  <th className={`${th} text-right`}>Quantity</th>
                  <th className={`${th} text-right`}>Average Price (₹)</th>
                  <th className={`${th} text-right`}>Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {salesRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-gray-400">
                      No record found
                    </td>
                  </tr>
                )}
                {salesRows.map((r) => (
                  <tr key={r.name} className="hover:bg-gray-50/70">
                    <td className={`${td} font-semibold`}>{r.name}</td>
                    <td className={`${td} text-right`}>{fmtNum(r.qty)}</td>
                    <td className={`${td} text-right`}>{r.qty ? fmtINR(Math.round((r.amount / r.qty) * 100) / 100) : '0'}</td>
                    <td className={`${td} text-right font-semibold`}>{fmtINR(Math.round(r.amount * 100) / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-gray-100 text-xs font-semibold text-gray-700 flex gap-6">
            <span>
              Quantity: <span className="font-bold text-gray-900">{fmtNum(salesQty)}</span>
            </span>
            <span>
              Amount: <span className="font-bold text-gray-900">₹{fmtINR(Math.round(salesAmt * 100) / 100)}</span>
            </span>
          </div>
        </div>
      )}

      {/* ── EXPENSES ── */}
      {tab === 'expenses' && (
        <div className={`${card} p-4 space-y-3`}>
          <BarChart data={chart(expenseRows.map((e) => ({ d: toDate(e.date), v: Number(e.amount || 0) })))} money />
          <div className="text-xs font-semibold text-gray-700">
            Total Expenses: <span className="font-bold text-gray-900">₹{fmtINR(expenseTotal)}</span>
            <span className="ml-3 text-gray-500">({fmtNum(expenseRows.length)} expenses)</span>
          </div>
        </div>
      )}
    </div>
  );
};
