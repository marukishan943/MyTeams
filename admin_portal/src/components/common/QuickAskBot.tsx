import React, { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Layers,
  Loader2,
  Package,
  Receipt,
  RefreshCw,
  RotateCcw,
  Target,
  Trophy,
  Truck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { CrmTask, Expense, InventoryItem, Lead, SalesOrder } from '../../types/crm';
import { supabase } from '../../lib/supabase';
import { leadsService } from '../../services/leadsService';
import { crmTasksService } from '../../services/crmTasksService';
import { salesService } from '../../services/salesService';
import { inventoryService } from '../../services/inventoryService';
import { expensesService } from '../../services/expensesService';
import { targetService, planForStaff, stageFor, isStaff, shortINR, type TargetPlan } from '../../services/targetService';
import { periodRange, timeOf, MONTHS } from '../../lib/period';
import { docLabel } from '../sales/salesUtils';

/**
 * Quick-question assistant (general feature, shown for every company).
 * No AI: each button calls one small database function (supabase_schema_quick_questions.sql) that returns only the
 * answer. The functions run with the user's own row-level security, so everyone sees only their permitted data.
 * If one of the first five functions is not installed yet, the answer is worked out the old way, so it never breaks.
 * Answers are clickable: a click opens the matching screen (Leads, Tasks, an invoice, a customer, …) and closes the chat.
 */

export type QuestionId =
  | 'leads_week'
  | 'leads_by_stage'
  | 'tasks_today'
  | 'overdue'
  | 'sales_target'
  | 'top_customers'
  | 'pending_payments'
  | 'dispatch_pending'
  | 'low_stock'
  | 'expenses_month';

/** where a click in an answer can take the user (missing = that row is plain text) */
export interface BotNav {
  /** Leads list showing the leads created in [from, to) (optionally of one staff member) */
  leadsCreated?: (from: number, to: number, staff?: string) => void;
  leadsInStage?: (stage: string) => void;
  openLead?: (id: string) => void;
  openTasks?: () => void;
  openSales?: () => void;
  openOrder?: (id: string) => void;
  openCustomer?: (id: string) => void;
  openInventory?: () => void;
  openExpenses?: () => void;
  /** stage key → its name from Settings */
  stageLabel?: (key: string) => string;
}

type Tone = 'good' | 'warn' | 'bad';

interface Row {
  label: string;
  /** small grey line under the label */
  sub?: string;
  /** right-hand value */
  value?: string;
  /** 0..1 progress bar under the row */
  bar?: number;
  tone?: Tone;
  muted?: boolean;
  go?: () => void;
}

interface Section {
  heading?: string;
  rows: Row[];
}

interface Answer {
  /** big headline number */
  stat?: { value: string; label: string; tone?: Tone };
  /** nothing to show (e.g. "Nothing overdue"): a friendly line with a tick */
  empty?: string;
  sections: Section[];
  note?: string;
  /** a button under the answer, e.g. "Open Tasks" */
  action?: { label: string; go: () => void };
}

interface Msg {
  id: number;
  from: 'user' | 'bot';
  q: QuestionId;
  answer?: Answer;
  at?: number;
  loading?: boolean;
  error?: string;
}

interface Props {
  currentUserName: string;
  /** Admin / Manager: answers cover the team they can see; Staff: only themselves */
  canSeeTeam: boolean;
  /** which buttons to show (hidden module or no right in Settings → Roles = no button) */
  show: Record<QuestionId, boolean>;
  nav?: BotNav;
}

interface Question {
  id: QuestionId;
  label: string;
  icon: LucideIcon;
  group: 'Leads' | 'Follow-ups' | 'Sales' | 'Stock & expenses';
}

const QUESTIONS: Question[] = [
  { id: 'leads_week', label: 'Leads this week', icon: Users, group: 'Leads' },
  { id: 'leads_by_stage', label: 'Leads by stage', icon: Layers, group: 'Leads' },
  { id: 'tasks_today', label: "Today's follow-ups", icon: CalendarClock, group: 'Follow-ups' },
  { id: 'overdue', label: 'Overdue follow-ups', icon: AlarmClock, group: 'Follow-ups' },
  { id: 'sales_target', label: 'My sales vs target', icon: Target, group: 'Sales' },
  { id: 'top_customers', label: 'Top customers this month', icon: Trophy, group: 'Sales' },
  { id: 'pending_payments', label: 'Pending payments', icon: Wallet, group: 'Sales' },
  { id: 'dispatch_pending', label: 'Dispatch pending', icon: Truck, group: 'Sales' },
  { id: 'low_stock', label: 'Low stock items', icon: Package, group: 'Stock & expenses' },
  { id: 'expenses_month', label: "This month's expenses", icon: Receipt, group: 'Stock & expenses' },
];
const GROUPS: Question['group'][] = ['Leads', 'Follow-ups', 'Sales', 'Stock & expenses'];
const qById = (id: QuestionId) => QUESTIONS.find((q) => q.id === id) as Question;

const inr = (v: number) => `₹${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
const num = (v: number) => (Number(v) || 0).toLocaleString('en-IN');
const MAX_LIST = 8;
const plural = (n: number, word: string) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
/** the first MAX_LIST rows, plus a "+N more" row that opens the full screen */
const capped = (rows: Row[], total: number, more?: () => void): Row[] =>
  total > Math.min(rows.length, MAX_LIST) ? [...rows.slice(0, MAX_LIST), { label: `+${num(total - Math.min(rows.length, MAX_LIST))} more`, muted: true, go: more }] : rows;
/** local calendar date "2026-11-29" (the database compares DATE columns with it) */
const ymd = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shortDate = (s: string) => {
  const t = timeOf(s);
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
};
const clock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const thisMonth = () => {
  const n = new Date();
  return { from: new Date(n.getFullYear(), n.getMonth(), 1).getTime(), to: new Date(n.getFullYear(), n.getMonth() + 1, 1).getTime(), label: `${MONTHS[n.getMonth()]} ${n.getFullYear()}` };
};

/** call a database function; if it is not installed yet, use the fallback (or say so) */
async function rpcOr<T>(fn: string, args: Record<string, unknown>, fallback?: () => Promise<T>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (!error) return data as T;
  if (/could not find the function|does not exist|schema cache/i.test(error.message || '')) {
    if (fallback) return fallback();
    throw new Error('This question is not set up in the database yet (run supabase_schema_quick_questions.sql).');
  }
  throw new Error(error.message);
}

/* ───────────── answer shapes (same from the database function or the fallback) ───────────── */

interface CountBy { name: string; count: number }
interface LeadsData { total: number; by_staff: CountBy[] }
interface TaskItem { title: string; lead_id?: string | null; lead_name: string | null; lead_company: string | null; staff: string; due_at: string }
interface TasksData { total: number; by_staff: CountBy[]; items: TaskItem[] }
interface SalesRow { staff: string; with_tax: number; taxable: number }
interface StockRow { name: string; unit: string | null; quantity: number; min_stock: number }
interface ExpensesData {
  count: number;
  claimed: number;
  approved_count: number;
  approved_amount: number;
  pending_count: number;
  pending_amount: number;
  rejected_count: number;
  by_category: { name: string; amount: number }[];
}
interface InvoiceItem { id: string; id_prefix: string | null; order_number: string; date: string; staff: string | null; party: string; due?: number }
interface InvoiceList { count: number; total?: number; items: InvoiceItem[] }
interface TopCustomer { customer_id: string | null; lead_id: string | null; party: string; amount: number; invoices: number }
interface StageCount { stage: string; count: number }

const countBy = (names: string[]): CountBy[] => {
  const m = new Map<string, number>();
  names.forEach((n) => m.set(n, (m.get(n) || 0) + 1));
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
};
const staffOr = (s?: string | null) => (s || '').trim() || 'Unassigned';
const leadWho = (x: TaskItem) => {
  const name = (x.lead_name || '').trim();
  const co = (x.lead_company || '').trim();
  return (co && co.toLowerCase() !== name.toLowerCase() ? `${name} (${co})` : name || co) || x.title;
};
const invLabel = (x: InvoiceItem) => docLabel({ type: 'invoice', order_number: x.order_number, id_prefix: x.id_prefix || undefined });
const shareRows = (list: CountBy[], go?: (name: string) => (() => void) | undefined): Row[] => {
  const max = Math.max(1, ...list.map((s) => s.count));
  return list.map((s) => ({ label: s.name, value: num(s.count), bar: s.count / max, go: go?.(s.name) }));
};

/* ───────────── fixed questions ───────────── */

async function leadsThisWeek(nav: BotNav): Promise<Answer> {
  const [from, to] = periodRange('week', { y: 0, m: 0 }, '', '');
  const d = await rpcOr<LeadsData>('qa_leads_between', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() }, async () => {
    const leads: Lead[] = await leadsService.fetchLeads();
    const week = leads.filter((l) => {
      const t = timeOf(l.date || l.created_at);
      return t >= from && t < to;
    });
    return { total: week.length, by_staff: countBy(week.map((l) => staffOr(l.staff_name))) };
  });
  if (!d.total) return { empty: 'No new leads since Monday.', sections: [] };
  const open = nav.leadsCreated;
  return {
    stat: { value: num(d.total), label: `new lead${d.total === 1 ? '' : 's'} since Monday` },
    sections: d.by_staff.length > 1 ? [{ heading: 'By staff', rows: shareRows(d.by_staff, (n) => (open ? () => open(from, to, n) : undefined)) }] : [],
    action: open ? { label: 'Open these leads', go: () => open(from, to) } : undefined,
  };
}

async function leadsByStage(nav: BotNav): Promise<Answer> {
  const rows = await rpcOr<StageCount[]>('qa_leads_by_stage', {});
  const total = rows.reduce((s, r) => s + Number(r.count || 0), 0);
  if (!total) return { empty: 'No leads yet.', sections: [] };
  const name = (k: string) => (k ? nav.stageLabel?.(k) || k : 'No stage');
  const max = Math.max(1, ...rows.map((r) => Number(r.count)));
  return {
    stat: { value: num(total), label: 'leads in total' },
    sections: [
      {
        rows: rows.map((r) => ({
          label: name(r.stage),
          value: num(r.count),
          sub: `${Math.round((Number(r.count) / total) * 100)}% of all leads`,
          bar: Number(r.count) / max,
          go: nav.leadsInStage && r.stage ? () => nav.leadsInStage?.(r.stage) : undefined,
        })),
      },
    ],
  };
}

function taskAnswer(d: TasksData, nav: BotNav, label: string, late: boolean): Answer {
  const now = Date.now();
  const time = (x: TaskItem) => clock(timeOf(x.due_at));
  // whole calendar days between the due date and today (due earlier today = 0)
  const daysLate = (x: TaskItem) => {
    const due = new Date(timeOf(x.due_at));
    const today = new Date(now);
    return Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()) / 86400000);
  };
  const when = (x: TaskItem) => {
    if (!late) return time(x);
    const n = daysLate(x);
    return n <= 0 ? `due today ${time(x)}` : `${plural(n, 'day')} late`;
  };
  const sections: Section[] = [];
  if (d.by_staff.length > 1) sections.push({ heading: 'By staff', rows: shareRows(d.by_staff) });
  sections.push({
    heading: late ? 'Oldest first' : 'In order',
    rows: capped(
      d.items.map((x) => ({
        label: leadWho(x),
        sub: `${x.staff} · ${when(x)}`,
        tone: late && daysLate(x) > 0 ? 'bad' : undefined,
        go: x.lead_id && nav.openLead ? () => nav.openLead?.(x.lead_id as string) : undefined,
      })),
      d.total,
      nav.openTasks,
    ),
  });
  return {
    stat: { value: num(d.total), label, tone: late ? 'bad' : 'warn' },
    sections,
    action: nav.openTasks ? { label: 'Open Tasks', go: nav.openTasks } : undefined,
  };
}

async function tasksToday(nav: BotNav): Promise<Answer> {
  const [from, to] = periodRange('today', { y: 0, m: 0 }, '', '');
  const d = await rpcOr<TasksData>('qa_tasks_due', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(), p_limit: MAX_LIST });
  if (!d.total) return { empty: 'Nothing due today.', sections: [], action: nav.openTasks ? { label: 'Open Tasks', go: nav.openTasks } : undefined };
  return taskAnswer(d, nav, `follow-up${d.total === 1 ? '' : 's'} due today`, false);
}

async function overdueFollowups(nav: BotNav): Promise<Answer> {
  const now = Date.now();
  const d = await rpcOr<TasksData>('qa_overdue_tasks', { p_limit: MAX_LIST }, async () => {
    const tasks: CrmTask[] = await crmTasksService.fetchTasks();
    const overdue = tasks.filter((t) => t.status === 'pending' && timeOf(t.due_at) < now).sort((a, b) => timeOf(a.due_at) - timeOf(b.due_at));
    const leads = new Map<string, Lead>();
    if (overdue.some((t) => t.lead_id)) (await leadsService.fetchLeads().catch(() => [] as Lead[])).forEach((l) => leads.set(l.id, l));
    return {
      total: overdue.length,
      by_staff: countBy(overdue.map((t) => staffOr(t.assigned_to))),
      items: overdue.slice(0, MAX_LIST).map((t) => {
        const l = t.lead_id ? leads.get(t.lead_id) : undefined;
        return { title: t.title, lead_id: t.lead_id, lead_name: l?.name ?? null, lead_company: l?.company ?? null, staff: staffOr(t.assigned_to), due_at: t.due_at };
      }),
    };
  });
  if (!d.total) return { empty: 'Nothing overdue. 🎉', sections: [] };
  return taskAnswer(d, nav, `follow-up${d.total === 1 ? ' is' : 's are'} overdue`, true);
}

async function salesVsTarget(me: string, canSeeTeam: boolean, nav: BotNav): Promise<Answer> {
  const m = thisMonth();
  const [rows, plans] = await Promise.all([
    rpcOr<SalesRow[]>('qa_invoice_sales', { p_from: ymd(m.from), p_to: ymd(m.to) }, async () => {
      const orders: SalesOrder[] = await salesService.fetchOrders();
      const acc = new Map<string, SalesRow>();
      orders.forEach((o) => {
        const t = timeOf(String(o.date || o.created_at).slice(0, 10));
        const staff = (o.staff_name || '').trim();
        if (o.type !== 'invoice' || o.status === 'cancelled' || !staff || t < m.from || t >= m.to) return;
        const k = staff.toLowerCase();
        const r = acc.get(k) || { staff, with_tax: 0, taxable: 0 };
        r.with_tax += Number(o.total_amount || 0);
        r.taxable += Math.max(0, Number(o.taxable_amount || 0) - Number(o.total_discount || 0));
        acc.set(k, r);
      });
      return [...acc.values()];
    }),
    targetService.fetchPlans().catch(() => [] as TargetPlan[]),
  ]);

  const salesOf = (name: string, p?: TargetPlan) => {
    const r = rows.find((x) => isStaff(x.staff, name));
    return r ? Number(p?.basis === 'taxable' ? r.taxable : r.with_tax) || 0 : 0;
  };
  const describe = (name: string, label = name): Row & { sales: number; plan?: TargetPlan } => {
    const p = planForStaff(plans, name);
    const sales = salesOf(name, p);
    if (!p || p.slabs.length === 0) return { label, value: inr(sales), sub: 'No target assigned', sales, plan: p };
    const prog = stageFor(p.slabs, sales);
    const reached = prog.stage ? prog.stage.name : 'Below the first stage';
    const next = prog.next ? ` · ${shortINR(prog.toNext)} more for "${prog.next.name}"` : ' · top stage reached';
    return { label, value: inr(sales), sub: `${reached}${next}`, bar: prog.next ? prog.stepFraction : 1, tone: prog.next ? undefined : 'good', sales, plan: p };
  };

  const sections: Section[] = [];
  let mine: ReturnType<typeof describe> | undefined;
  if (me) {
    mine = describe(me, 'You');
    // an Admin / Manager with no target and no sales of their own: the "You" row is just noise
    if (canSeeTeam && !mine.plan && mine.sales === 0) mine = undefined;
    if (mine) sections.push({ rows: [mine] });
  }
  let teamTotal = 0;
  if (canSeeTeam) {
    const names = rows.map((r) => r.staff);
    plans.forEach((p) => p.staff.forEach((s) => { if (!names.some((x) => isStaff(x, s))) names.push(s); }));
    const team = names
      .filter((x) => !isStaff(x, me))
      .map((x) => describe(x))
      .filter((r) => r.sales > 0 || r.plan)
      .sort((a, b) => b.sales - a.sales);
    teamTotal = team.reduce((s, r) => s + r.sales, 0) + (mine?.sales || 0);
    if (team.length) sections.push({ heading: 'Team', rows: capped(team, team.length, nav.openSales) });
  }
  const action = nav.openSales ? { label: 'Open Sales', go: nav.openSales } : undefined;
  if (!sections.length) return { empty: `No invoices yet in ${m.label}.`, sections: [], action };
  return {
    stat: canSeeTeam ? { value: inr(teamTotal), label: `team sales · ${m.label}` } : { value: inr(mine?.sales || 0), label: `your sales · ${m.label}` },
    sections,
    note: 'Invoices only; cancelled ones not counted.',
    action,
  };
}

async function topCustomers(nav: BotNav): Promise<Answer> {
  const m = thisMonth();
  const rows = await rpcOr<TopCustomer[]>('qa_top_customers', { p_from: ymd(m.from), p_to: ymd(m.to), p_limit: 5 });
  if (!rows.length) return { empty: `No invoices yet in ${m.label}.`, sections: [] };
  const max = Math.max(1, ...rows.map((r) => Number(r.amount)));
  const go = (r: TopCustomer) =>
    r.customer_id && nav.openCustomer ? () => nav.openCustomer?.(r.customer_id as string) : r.lead_id && nav.openLead ? () => nav.openLead?.(r.lead_id as string) : undefined;
  return {
    stat: { value: rows[0].party, label: `top customer · ${m.label}`, tone: 'good' },
    sections: [
      {
        heading: 'By invoice value',
        rows: rows.map((r, i) => ({ label: `${i + 1}. ${r.party}`, value: inr(r.amount), sub: plural(Number(r.invoices), 'invoice'), bar: Number(r.amount) / max, go: go(r) })),
      },
    ],
    note: 'Cancelled invoices not counted.',
  };
}

async function pendingPayments(nav: BotNav): Promise<Answer> {
  const d = await rpcOr<InvoiceList>('qa_pending_payments', { p_limit: MAX_LIST });
  if (!d.count) return { empty: 'Every invoice is fully paid. 🎉', sections: [] };
  return {
    stat: { value: inr(d.total || 0), label: `due on ${plural(d.count, 'invoice')}`, tone: 'warn' },
    sections: [
      {
        heading: 'Oldest first',
        rows: capped(
          d.items.map((x) => ({ label: x.party, sub: `${invLabel(x)} · ${shortDate(x.date)}${x.staff ? ` · ${x.staff}` : ''}`, value: inr(x.due || 0), go: nav.openOrder ? () => nav.openOrder?.(x.id) : undefined })),
          d.count,
          nav.openSales,
        ),
      },
    ],
    action: nav.openSales ? { label: 'Open Sales', go: nav.openSales } : undefined,
  };
}

async function dispatchPending(nav: BotNav): Promise<Answer> {
  const d = await rpcOr<InvoiceList>('qa_dispatch_pending', { p_limit: MAX_LIST });
  if (!d.count) return { empty: 'Nothing waiting for dispatch.', sections: [] };
  return {
    stat: { value: num(d.count), label: `invoice${d.count === 1 ? '' : 's'} waiting for dispatch`, tone: 'warn' },
    sections: [
      {
        heading: 'Oldest first',
        rows: capped(
          d.items.map((x) => ({ label: x.party, sub: `${invLabel(x)} · ${shortDate(x.date)}${x.staff ? ` · ${x.staff}` : ''}`, go: nav.openOrder ? () => nav.openOrder?.(x.id) : undefined })),
          d.count,
          nav.openSales,
        ),
      },
    ],
  };
}

async function lowStock(nav: BotNav): Promise<Answer> {
  // same rule as the dashboard Low stock alert: a product with a "Low Stock Level" at or below that level
  const low = await rpcOr<StockRow[]>('qa_low_stock', {}, async () => {
    const items: InventoryItem[] = await inventoryService.fetchInventory();
    return items
      .filter((p) => p.track_stock !== false && Number(p.min_stock) > 0 && Number(p.quantity || 0) <= Number(p.min_stock))
      .sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0))
      .map((p) => ({ name: p.name, unit: p.unit, quantity: Number(p.quantity || 0), min_stock: Number(p.min_stock) }));
  });
  const action = nav.openInventory ? { label: 'Open Inventory', go: nav.openInventory } : undefined;
  if (low.length === 0) return { empty: 'All products are above their low stock level.', sections: [], action };
  const qty = (p: StockRow) => Number(p.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  const out = low.filter((p) => Number(p.quantity || 0) <= 0).length;
  return {
    stat: { value: num(low.length), label: `product${low.length === 1 ? '' : 's'} running low${out ? ` · ${out} out of stock` : ''}`, tone: out ? 'bad' : 'warn' },
    sections: [
      {
        rows: capped(
          low.map((p) => {
            const isOut = Number(p.quantity || 0) <= 0;
            return {
              label: p.name,
              value: isOut ? 'Out of stock' : `${qty(p)} ${p.unit || ''}`.trim(),
              sub: `Low stock level ${p.min_stock}`,
              bar: Math.min(1, Number(p.quantity || 0) / Math.max(1, Number(p.min_stock))),
              tone: isOut ? 'bad' : 'warn',
            } as Row;
          }),
          low.length,
          nav.openInventory,
        ),
      },
    ],
    action,
  };
}

async function expensesThisMonth(nav: BotNav): Promise<Answer> {
  const [from, to] = periodRange('thismonth', { y: 0, m: 0 }, '', '');
  const d = await rpcOr<ExpensesData>('qa_expenses_between', { p_from: ymd(from), p_to: ymd(to) }, async () => {
    const list: Expense[] = (await expensesService.fetchExpenses()).filter((e) => {
      const t = timeOf(e.date || e.created_at);
      return t >= from && t < to;
    });
    const sum = (xs: Expense[], f: (e: Expense) => number) => xs.reduce((s, e) => s + (Number(f(e)) || 0), 0);
    const kept = list.filter((e) => e.status !== 'Rejected');
    const byCat = new Map<string, number>();
    kept.forEach((e) => byCat.set(e.category || 'Other', (byCat.get(e.category || 'Other') || 0) + (Number(e.amount) || 0)));
    const of = (s: Expense['status']) => list.filter((e) => e.status === s);
    return {
      count: list.length,
      claimed: sum(kept, (e) => e.amount),
      approved_count: of('Approved').length,
      approved_amount: sum(of('Approved'), (e) => e.approved_amount ?? e.amount),
      pending_count: of('Pending').length,
      pending_amount: sum(of('Pending'), (e) => e.amount),
      rejected_count: of('Rejected').length,
      by_category: [...byCat.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    };
  });
  const n = new Date();
  const month = `${MONTHS[n.getMonth()]} ${n.getFullYear()}`;
  const action = nav.openExpenses ? { label: 'Open Expenses', go: nav.openExpenses } : undefined;
  if (!d.count) return { empty: `No expenses in ${month}.`, sections: [], action };
  const maxCat = Math.max(1, ...d.by_category.map((c) => Number(c.amount)));
  return {
    stat: { value: inr(d.claimed), label: `claimed · ${month} · ${plural(d.count, 'claim')}` },
    sections: [
      {
        heading: 'By status',
        rows: [
          { label: 'Approved', sub: plural(d.approved_count, 'claim'), value: inr(d.approved_amount), tone: 'good' },
          { label: 'Pending', sub: plural(d.pending_count, 'claim'), value: inr(d.pending_amount), tone: d.pending_count ? 'warn' : undefined },
          { label: 'Rejected', sub: plural(d.rejected_count, 'claim'), muted: true },
        ],
      },
      ...(d.by_category.length ? [{ heading: 'By category', rows: d.by_category.map((c) => ({ label: c.name, value: inr(c.amount), bar: Number(c.amount) / maxCat })) }] : []),
    ],
    note: 'Rejected claims not counted in the total.',
    action,
  };
}

/* ───────────── look ───────────── */

const TONE_TEXT: Record<Tone, string> = { good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-rose-700' };
const TONE_BAR: Record<Tone, string> = { good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-rose-500' };

const AnswerRow: React.FC<{ row: Row; follow: (go: () => void) => () => void }> = ({ row, follow }) => {
  const body = (
    <>
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <div className={`truncate ${row.muted ? 'text-gray-500' : 'text-gray-800 font-medium'}`} title={row.label}>{row.label}</div>
          {row.sub && <div className="text-[11px] text-gray-500 truncate" title={row.sub}>{row.sub}</div>}
        </div>
        {row.value && <div className={`shrink-0 font-semibold tabular-nums ${row.tone ? TONE_TEXT[row.tone] : 'text-gray-900'}`}>{row.value}</div>}
        {row.go && <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-0.5 text-gray-400 group-hover:text-[#1a237e]" />}
      </div>
      {row.bar !== undefined && (
        <div className="h-1.5 rounded-full bg-gray-100 mt-1 overflow-hidden">
          <div className={`h-full rounded-full ${row.tone ? TONE_BAR[row.tone] : 'bg-[#3949ab]'}`} style={{ width: `${Math.max(3, Math.round(row.bar * 100))}%` }} />
        </div>
      )}
    </>
  );
  return row.go ? (
    <button type="button" onClick={follow(row.go)} className="group block w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#1a237e]/5 cursor-pointer">
      {body}
    </button>
  ) : (
    <div className="px-2 py-1.5">{body}</div>
  );
};

/* ───────────── chat window ───────────── */

export const QuickAskBot: React.FC<Props> = ({ currentUserName, canSeeTeam, show, nav = {} }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const questions = QUESTIONS.filter((q) => show[q.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, open]);

  if (questions.length === 0) return null;

  // a click in an answer opens that screen; the chat closes (its messages stay for next time)
  const follow = (go: () => void) => () => {
    setOpen(false);
    go();
  };

  const ask = async (q: Question) => {
    if (busy) return;
    setBusy(true);
    const botId = nextId.current + 1;
    nextId.current += 2;
    setMsgs((m) => [...m, { id: botId - 1, from: 'user', q: q.id }, { id: botId, from: 'bot', q: q.id, loading: true }]);
    try {
      let answer: Answer;
      switch (q.id) {
        case 'leads_week': answer = await leadsThisWeek(nav); break;
        case 'leads_by_stage': answer = await leadsByStage(nav); break;
        case 'tasks_today': answer = await tasksToday(nav); break;
        case 'overdue': answer = await overdueFollowups(nav); break;
        case 'sales_target': answer = await salesVsTarget(currentUserName, canSeeTeam, nav); break;
        case 'top_customers': answer = await topCustomers(nav); break;
        case 'pending_payments': answer = await pendingPayments(nav); break;
        case 'dispatch_pending': answer = await dispatchPending(nav); break;
        case 'low_stock': answer = await lowStock(nav); break;
        default: answer = await expensesThisMonth(nav);
      }
      setMsgs((m) => m.map((x) => (x.id === botId ? { id: botId, from: 'bot', q: q.id, answer, at: Date.now() } : x)));
    } catch (err) {
      console.error('Quick question failed:', err);
      const error = err instanceof Error && /not set up/.test(err.message) ? err.message : 'Could not load this right now. Please try again.';
      setMsgs((m) => m.map((x) => (x.id === botId ? { id: botId, from: 'bot', q: q.id, error, at: Date.now() } : x)));
    } finally {
      setBusy(false);
    }
  };

  const first = (currentUserName || '').trim().split(/\s+/)[0];

  return (
    <>
      {open && (
        <div
          role="dialog"
          aria-label="Quick Questions"
          className="fixed z-[60] inset-0 sm:inset-auto sm:bottom-20 sm:right-5 sm:w-[400px] sm:h-[min(38rem,calc(100vh-7rem))] bg-white sm:rounded-2xl shadow-2xl sm:border border-gray-200 flex flex-col overflow-hidden"
        >
          {/* header */}
          <div className="bg-[#1a237e] text-white px-4 py-3 flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold leading-tight">Quick Questions</div>
              <div className="text-[11px] opacity-80 leading-tight">Live numbers · tap an answer to open it</div>
            </div>
            {msgs.length > 0 && (
              <button onClick={() => setMsgs([])} disabled={busy} aria-label="Clear chat" title="Clear chat" className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer disabled:opacity-50">
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button onClick={() => setOpen(false)} aria-label="Close" title="Close" className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* body */}
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 bg-gray-50">
            {msgs.length === 0 ? (
              <div className="space-y-3">
                <div className="px-1">
                  <div className="text-sm font-bold text-gray-900">Hi{first ? ` ${first}` : ''} 👋</div>
                  <div className="text-xs text-gray-500">What would you like to check?</div>
                </div>
                {GROUPS.map((g) => {
                  const qs = questions.filter((q) => q.group === g);
                  if (!qs.length) return null;
                  return (
                    <div key={g}>
                      <div className="text-[10px] font-bold uppercase tracking-wide text-gray-400 px-1 mb-1.5">{g}</div>
                      <div className="grid grid-cols-2 gap-2">
                        {qs.map((q) => (
                          <button
                            key={q.id}
                            onClick={() => ask(q)}
                            disabled={busy}
                            className="flex items-center gap-2 p-2.5 rounded-xl bg-white border border-gray-200 text-left text-xs font-semibold text-gray-800 hover:border-[#3949ab] hover:shadow-sm disabled:opacity-50 cursor-pointer transition"
                          >
                            <span className="w-7 h-7 rounded-lg bg-[#1a237e]/10 text-[#1a237e] flex items-center justify-center shrink-0">
                              <q.icon className="w-4 h-4" />
                            </span>
                            <span className="leading-tight">{q.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              msgs.map((m) => {
                const q = qById(m.q);
                if (m.from === 'user') {
                  return (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[85%] bg-[#3949ab] text-white text-xs px-3 py-2 rounded-2xl rounded-br-sm">{q.label}</div>
                    </div>
                  );
                }
                return (
                  <div key={m.id} className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm shadow-xs overflow-hidden text-xs">
                    {/* card header */}
                    <div className="flex items-center gap-2 px-3 pt-2.5">
                      <span className="w-6 h-6 rounded-lg bg-[#1a237e]/10 text-[#1a237e] flex items-center justify-center shrink-0">
                        <q.icon className="w-3.5 h-3.5" />
                      </span>
                      <span className="flex-1 font-bold text-gray-900 truncate">{q.label}</span>
                      {m.at && <span className="text-[10px] text-gray-400">{clock(m.at)}</span>}
                      {!m.loading && (
                        <button onClick={() => ask(q)} disabled={busy} aria-label={`Refresh ${q.label}`} title="Ask again" className="p-1 rounded text-gray-400 hover:text-[#1a237e] hover:bg-gray-100 cursor-pointer disabled:opacity-40">
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className="px-3 pb-3 pt-2">
                      {m.loading && (
                        <div className="space-y-2 animate-pulse">
                          <div className="h-6 w-24 rounded bg-gray-100" />
                          <div className="h-3 w-40 rounded bg-gray-100" />
                          <div className="h-3 w-full rounded bg-gray-100" />
                          <div className="h-3 w-5/6 rounded bg-gray-100" />
                          <div className="flex items-center gap-1.5 text-gray-400 pt-1"><Loader2 className="w-3 h-3 animate-spin" /> Checking…</div>
                        </div>
                      )}
                      {m.error && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{m.error}</div>}
                      {m.answer && (
                        <>
                          {m.answer.empty && (
                            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50 text-emerald-800 font-medium">
                              <CheckCircle2 className="w-4 h-4 shrink-0" /> {m.answer.empty}
                            </div>
                          )}
                          {m.answer.stat && (
                            <div className="mb-1 px-0.5">
                              <div className={`text-2xl font-extrabold leading-tight tabular-nums break-words ${m.answer.stat.tone ? TONE_TEXT[m.answer.stat.tone] : 'text-gray-900'}`}>
                                {m.answer.stat.value}
                              </div>
                              <div className="text-[11px] text-gray-500">{m.answer.stat.label}</div>
                            </div>
                          )}
                          {m.answer.sections.map((s, si) => (
                            <div key={si} className="mt-2">
                              {s.heading && <div className="text-[10px] font-bold uppercase tracking-wide text-gray-400 px-2 mb-0.5">{s.heading}</div>}
                              <div className="divide-y divide-gray-50">
                                {s.rows.map((r, ri) => (
                                  <AnswerRow key={ri} row={r} follow={follow} />
                                ))}
                              </div>
                            </div>
                          ))}
                          {m.answer.note && <div className="mt-2 px-2 text-[10px] text-gray-400">{m.answer.note}</div>}
                          {m.answer.action && (
                            <button
                              type="button"
                              onClick={follow(m.answer.action.go)}
                              className="mt-2.5 w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-[#3949ab] text-[#1a237e] text-[11px] font-bold hover:bg-[#1a237e]/5 cursor-pointer"
                            >
                              {m.answer.action.label} <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          {/* question chips (after the first question) */}
          {msgs.length > 0 && (
            <div className="border-t border-gray-200 bg-white px-2.5 py-2 flex gap-1.5 overflow-x-auto">
              {questions.map((q) => (
                <button
                  key={q.id}
                  onClick={() => ask(q)}
                  disabled={busy}
                  className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-gray-200 bg-white text-gray-700 text-[11px] font-semibold hover:border-[#3949ab] hover:text-[#1a237e] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                >
                  <q.icon className="w-3.5 h-3.5 text-[#3949ab]" />
                  {q.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? 'Close quick questions' : 'Open quick questions'}
        title="Quick Questions"
        className={`fixed bottom-4 right-4 sm:right-5 z-[61] w-12 h-12 rounded-full bg-[#1a237e] text-white shadow-lg hover:bg-[#283593] items-center justify-center cursor-pointer ${open ? 'hidden sm:flex' : 'flex'}`}
      >
        {open ? <X className="w-5 h-5" /> : <Bot className="w-6 h-6" />}
      </button>
    </>
  );
};
