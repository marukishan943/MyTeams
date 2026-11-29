import React, { useEffect, useRef, useState } from 'react';
import { Bot, X, Loader2 } from 'lucide-react';
import type { CrmTask, Expense, InventoryItem, Lead, SalesOrder } from '../../types/crm';
import { leadsService } from '../../services/leadsService';
import { crmTasksService } from '../../services/crmTasksService';
import { salesService } from '../../services/salesService';
import { inventoryService } from '../../services/inventoryService';
import { expensesService } from '../../services/expensesService';
import { targetService, planForStaff, stageFor, staffInvoices, invoiceValue, isStaff, shortINR, type TargetPlan } from '../../services/targetService';
import { periodRange, timeOf, MONTHS } from '../../lib/period';

/**
 * Quick-question assistant (general feature, shown for every company).
 * No AI: each button runs one fixed Supabase query through the existing services (same row-level security
 * as the rest of the portal, so everyone only sees their own permitted data) and shows the answer in the chat.
 */

type QuestionId = 'leads_week' | 'overdue' | 'sales_target' | 'low_stock' | 'expenses_month';

interface Answer {
  title: string;
  lines: string[];
}

interface Msg {
  id: number;
  from: 'user' | 'bot';
  text?: string;
  answer?: Answer;
  loading?: boolean;
  error?: boolean;
}

interface Props {
  currentUserName: string;
  /** Admin / Manager: answers cover the team they can see; Staff: only themselves */
  canSeeTeam: boolean;
  /** which buttons to show (a hidden module never gets a button) */
  show: Record<QuestionId, boolean>;
}

const QUESTIONS: { id: QuestionId; label: string }[] = [
  { id: 'leads_week', label: 'Leads this week' },
  { id: 'overdue', label: 'Overdue follow-ups' },
  { id: 'sales_target', label: 'My sales vs target' },
  { id: 'low_stock', label: 'Low stock items' },
  { id: 'expenses_month', label: "This month's expenses" },
];

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const MAX_LIST = 8;
const listed = <T,>(items: T[], fmt: (x: T) => string) => {
  const out = items.slice(0, MAX_LIST).map((x) => `• ${fmt(x)}`);
  if (items.length > MAX_LIST) out.push(`…and ${items.length - MAX_LIST} more`);
  return out;
};

/* ───────────── fixed queries ───────────── */

async function leadsThisWeek(): Promise<Answer> {
  const [from, to] = periodRange('week', { y: 0, m: 0 }, '', '');
  const leads: Lead[] = await leadsService.fetchLeads();
  const week = leads.filter((l) => {
    const t = timeOf(l.date || l.created_at);
    return t >= from && t < to;
  });
  if (week.length === 0) return { title: 'Leads this week', lines: ['No new leads since Monday.'] };
  const byStaff = new Map<string, number>();
  week.forEach((l) => byStaff.set(l.staff_name || 'Unassigned', (byStaff.get(l.staff_name || 'Unassigned') || 0) + 1));
  const staffLines = [...byStaff.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `• ${n}: ${c}`);
  return {
    title: 'Leads this week',
    lines: [`${week.length} new lead${week.length === 1 ? '' : 's'} since Monday.`, ...(byStaff.size > 1 ? ['By staff:', ...staffLines] : [])],
  };
}

async function overdueFollowups(): Promise<Answer> {
  const now = Date.now();
  const tasks: CrmTask[] = await crmTasksService.fetchTasks();
  const overdue = tasks
    .filter((t) => t.status === 'pending' && timeOf(t.due_at) < now)
    .sort((a, b) => timeOf(a.due_at) - timeOf(b.due_at));
  if (overdue.length === 0) return { title: 'Overdue follow-ups', lines: ['Nothing overdue. 🎉'] };
  // lead names, so each line says who to follow up with
  const leadName = new Map<string, string>();
  if (overdue.some((t) => t.lead_id)) {
    const leads: Lead[] = await leadsService.fetchLeads().catch(() => [] as Lead[]);
    leads.forEach((l) => {
      const name = (l.name || '').trim();
      const co = (l.company || '').trim();
      leadName.set(l.id, co && co.toLowerCase() !== name.toLowerCase() ? `${name} (${co})` : name || co);
    });
  }
  const days = (t: CrmTask) => Math.max(1, Math.floor((now - timeOf(t.due_at)) / 86400000));
  const byStaff = new Map<string, number>();
  overdue.forEach((t) => byStaff.set(t.assigned_to || 'Unassigned', (byStaff.get(t.assigned_to || 'Unassigned') || 0) + 1));
  return {
    title: 'Overdue follow-ups',
    lines: [
      `${overdue.length} follow-up${overdue.length === 1 ? ' is' : 's are'} overdue.`,
      ...(byStaff.size > 1 ? ['By staff:', ...[...byStaff.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `• ${n}: ${c}`), 'Oldest first:'] : []),
      ...listed(overdue, (t) => {
        const who = (t.lead_id && leadName.get(t.lead_id)) || t.title;
        return `${who} · ${t.assigned_to || '—'} · ${days(t)} day${days(t) === 1 ? '' : 's'} late`;
      }),
    ],
  };
}

async function salesVsTarget(me: string, canSeeTeam: boolean): Promise<Answer> {
  const n = new Date();
  const start = new Date(n.getFullYear(), n.getMonth(), 1);
  const end = new Date(n.getFullYear(), n.getMonth() + 1, 1);
  const month = `${MONTHS[n.getMonth()]} ${n.getFullYear()}`;
  const [orders, plans]: [SalesOrder[], TargetPlan[]] = await Promise.all([
    salesService.fetchOrders(),
    targetService.fetchPlans().catch(() => [] as TargetPlan[]),
  ]);
  const salesFor = (name: string, p?: TargetPlan) =>
    staffInvoices(orders, name, start, end).reduce((s, o) => s + invoiceValue(o, p?.basis || 'with_tax'), 0);
  const describe = (name: string, p?: TargetPlan) => {
    const sales = salesFor(name, p);
    if (!p || p.slabs.length === 0) return { sales, text: `${inr(sales)} sold, no target assigned` };
    const prog = stageFor(p.slabs, sales);
    const reached = prog.stage ? `stage "${prog.stage.name}"` : 'below the first stage';
    const next = prog.next ? `, ${shortINR(prog.toNext)} more for "${prog.next.name}"` : ', top stage reached';
    return { sales, text: `${inr(sales)} sold, ${reached}${next}` };
  };

  const lines = [`Invoices in ${month} (cancelled ones not counted).`];
  if (me) lines.push(`You: ${describe(me, planForStaff(plans, me)).text}`);

  if (canSeeTeam) {
    const names = [...new Set(orders.filter((o) => o.type === 'invoice' && o.status !== 'cancelled' && o.staff_name).map((o) => o.staff_name as string))];
    plans.forEach((p) => p.staff.forEach((s) => { if (!names.some((x) => isStaff(x, s))) names.push(s); }));
    const team = names
      .filter((x) => !isStaff(x, me))
      .map((x) => ({ name: x, ...describe(x, planForStaff(plans, x)) }))
      .filter((r) => r.sales > 0 || planForStaff(plans, r.name))
      .sort((a, b) => b.sales - a.sales);
    if (team.length) lines.push('Team:', ...listed(team, (r) => `${r.name}: ${r.text}`));
  }
  return { title: 'Sales vs target', lines };
}

async function lowStock(): Promise<Answer> {
  // same rule as the dashboard Low stock alert: a product with a "Low Stock Level" at or below that level
  const items: InventoryItem[] = await inventoryService.fetchInventory();
  const low = items
    .filter((p) => p.track_stock !== false && Number(p.min_stock) > 0 && Number(p.quantity || 0) <= Number(p.min_stock))
    .sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0));
  if (low.length === 0) return { title: 'Low stock items', lines: ['All products are above their low stock level.'] };
  const qty = (p: InventoryItem) => Number(p.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  const out = low.filter((p) => Number(p.quantity || 0) <= 0).length;
  return {
    title: 'Low stock items',
    lines: [
      `${low.length} product${low.length === 1 ? '' : 's'} running low${out ? ` (${out} out of stock)` : ''}.`,
      ...listed(low, (p) => (Number(p.quantity || 0) <= 0 ? `${p.name}: out of stock` : `${p.name}: ${qty(p)} ${p.unit || ''} left (level ${p.min_stock})`)),
    ],
  };
}

async function expensesThisMonth(): Promise<Answer> {
  const [from, to] = periodRange('thismonth', { y: 0, m: 0 }, '', '');
  const all: Expense[] = await expensesService.fetchExpenses();
  const list = all.filter((e) => {
    const t = timeOf(e.date || e.created_at);
    return t >= from && t < to;
  });
  const n = new Date();
  const title = `Expenses, ${MONTHS[n.getMonth()]} ${n.getFullYear()}`;
  if (list.length === 0) return { title, lines: ['No expenses this month.'] };
  const sum = (xs: Expense[], f: (e: Expense) => number) => xs.reduce((s, e) => s + (Number(f(e)) || 0), 0);
  const pending = list.filter((e) => e.status === 'Pending');
  const approved = list.filter((e) => e.status === 'Approved');
  const rejected = list.filter((e) => e.status === 'Rejected');
  const byCat = new Map<string, number>();
  list.filter((e) => e.status !== 'Rejected').forEach((e) => byCat.set(e.category, (byCat.get(e.category) || 0) + (Number(e.amount) || 0)));
  return {
    title,
    lines: [
      `${list.length} claim${list.length === 1 ? '' : 's'}, ${inr(sum(list.filter((e) => e.status !== 'Rejected'), (e) => e.amount))} claimed (rejected not counted).`,
      `• Approved: ${approved.length} (${inr(sum(approved, (e) => e.approved_amount ?? e.amount))})`,
      `• Pending: ${pending.length} (${inr(sum(pending, (e) => e.amount))})`,
      `• Rejected: ${rejected.length}`,
      ...(byCat.size ? ['By category:', ...[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, v]) => `• ${c}: ${inr(v)}`)] : []),
    ],
  };
}

/* ───────────── chat window ───────────── */

export const QuickAskBot: React.FC<Props> = ({ currentUserName, canSeeTeam, show }) => {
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

  const ask = async (q: (typeof QUESTIONS)[number]) => {
    if (busy) return;
    setBusy(true);
    const botId = nextId.current + 1;
    nextId.current += 2;
    setMsgs((m) => [...m, { id: botId - 1, from: 'user', text: q.label }, { id: botId, from: 'bot', loading: true }]);
    try {
      let answer: Answer;
      switch (q.id) {
        case 'leads_week': answer = await leadsThisWeek(); break;
        case 'overdue': answer = await overdueFollowups(); break;
        case 'sales_target': answer = await salesVsTarget(currentUserName, canSeeTeam); break;
        case 'low_stock': answer = await lowStock(); break;
        default: answer = await expensesThisMonth();
      }
      setMsgs((m) => m.map((x) => (x.id === botId ? { id: botId, from: 'bot', answer } : x)));
    } catch (err) {
      console.error('Quick question failed:', err);
      setMsgs((m) => m.map((x) => (x.id === botId ? { id: botId, from: 'bot', error: true, text: 'Could not load this right now. Please try again.' } : x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {open && (
        <div className="fixed bottom-20 right-4 sm:right-5 z-[60] w-[calc(100vw-2rem)] sm:w-96 h-[min(32rem,calc(100vh-7rem))] bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden">
          <div className="bg-[#1a237e] text-white px-4 py-3 flex items-center gap-2">
            <Bot className="w-5 h-5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold">Quick Questions</div>
              <div className="text-[11px] opacity-80">Tap a question to get the latest numbers</div>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded hover:bg-white/15 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-gray-50">
            {msgs.length === 0 && (
              <div className="text-xs text-gray-500 text-center py-6">Hi{currentUserName ? ` ${currentUserName.split(' ')[0]}` : ''}! Choose a question below.</div>
            )}
            {msgs.map((m) =>
              m.from === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] bg-[#3949ab] text-white text-xs px-3 py-2 rounded-2xl rounded-br-sm">{m.text}</div>
                </div>
              ) : (
                <div key={m.id} className="flex justify-start">
                  <div className={`max-w-[90%] text-xs px-3 py-2 rounded-2xl rounded-bl-sm border ${m.error ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-white border-gray-200 text-gray-700'}`}>
                    {m.loading ? (
                      <span className="inline-flex items-center gap-1.5 text-gray-500"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking…</span>
                    ) : m.answer ? (
                      <>
                        <div className="font-bold text-gray-900 mb-1">{m.answer.title}</div>
                        {m.answer.lines.map((l, i) => (
                          <div key={i} className={l.startsWith('•') ? 'pl-1' : ''}>{l}</div>
                        ))}
                      </>
                    ) : (
                      m.text
                    )}
                  </div>
                </div>
              ),
            )}
            <div ref={endRef} />
          </div>

          <div className="border-t border-gray-200 p-2.5 flex flex-wrap gap-1.5 bg-white">
            {questions.map((q) => (
              <button
                key={q.id}
                onClick={() => ask(q)}
                disabled={busy}
                className="px-2.5 py-1.5 rounded-full border border-[#3949ab] text-[#3949ab] text-[11px] font-semibold hover:bg-[#1a237e]/10 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? 'Close quick questions' : 'Open quick questions'}
        title="Quick Questions"
        className="fixed bottom-4 right-4 sm:right-5 z-[60] w-12 h-12 rounded-full bg-[#1a237e] text-white shadow-lg hover:bg-[#283593] flex items-center justify-center cursor-pointer"
      >
        {open ? <X className="w-5 h-5" /> : <Bot className="w-6 h-6" />}
      </button>
    </>
  );
};
