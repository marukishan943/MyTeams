/**
 * Staff sales targets (incentive stages).
 * A plan = monthly sales slabs (From ₹, Stage name, Incentive ₹) + the staff it is assigned to.
 * Stored in settings_lists (list_type 'target_plan'); a staff member belongs to at most one plan.
 */
import type { SalesOrder, SettingsListItem } from '../types/crm';
import { settingsService } from './settingsService';

export interface TargetSlab {
  /** monthly sales from which this stage starts (₹) */
  from: number;
  name: string;
  incentive: number;
}

export interface TargetPlan {
  id?: string;
  name: string;
  /** 'with_tax' = invoice total incl. GST, 'taxable' = taxable value excl. GST */
  basis: 'with_tax' | 'taxable';
  slabs: TargetSlab[];
  staff: string[];
  order_no?: number;
}

/** The incentive table the business uses (Settings → Targets → "Load sample") */
export const SAMPLE_SLABS: TargetSlab[] = [
  { from: 100000, name: 'Rising Star', incentive: 0 },
  { from: 150001, name: 'Silver Achiever', incentive: 1100 },
  { from: 200001, name: 'Gold Achiever', incentive: 2100 },
  { from: 250001, name: 'Platinum Achiever', incentive: 3100 },
  { from: 300001, name: 'Diamond Achiever', incentive: 4100 },
  { from: 350001, name: 'Star Performer', incentive: 5100 },
  { from: 400001, name: 'Super Achiever', incentive: 6100 },
  { from: 450001, name: 'Elite Performer', incentive: 7100 },
  { from: 500001, name: 'Record Breaker', incentive: 8100 },
  { from: 600001, name: 'Sales Champion', incentive: 9100 },
  { from: 700001, name: 'Mega Achiever', incentive: 10100 },
  { from: 800001, name: 'Target Crusher', incentive: 11100 },
  { from: 900001, name: 'Sales Legend', incentive: 12100 },
  { from: 1000001, name: 'Ultimate Champion', incentive: 13100 },
];

const norm = (s?: string | null) => String(s || '').trim().toLowerCase();

const fromItem = (it: SettingsListItem): TargetPlan => {
  const ex = (it.extra || {}) as Partial<TargetPlan>;
  return {
    id: it.id,
    name: it.name,
    basis: ex.basis === 'taxable' ? 'taxable' : 'with_tax',
    slabs: (Array.isArray(ex.slabs) ? ex.slabs : [])
      .map((s) => ({ from: Number(s.from) || 0, name: String(s.name || ''), incentive: Number(s.incentive) || 0 }))
      .sort((a, b) => a.from - b.from),
    staff: Array.isArray(ex.staff) ? ex.staff.map(String) : [],
    order_no: it.order_no,
  };
};

export const targetService = {
  async fetchPlans(): Promise<TargetPlan[]> {
    return (await settingsService.fetchList('target_plan')).map(fromItem);
  },

  /** Saves a plan; staff assigned here are removed from any other plan (one plan per person). */
  async savePlan(plan: TargetPlan, allPlans: TargetPlan[]): Promise<void> {
    const mine = new Set(plan.staff.map(norm));
    for (const other of allPlans) {
      if (!other.id || other.id === plan.id) continue;
      const keep = other.staff.filter((s) => !mine.has(norm(s)));
      if (keep.length !== other.staff.length) await this.write({ ...other, staff: keep });
    }
    await this.write(plan);
  },

  async write(plan: TargetPlan): Promise<void> {
    await settingsService.saveListItem({
      id: plan.id,
      list_type: 'target_plan',
      name: plan.name,
      order_no: plan.order_no ?? 0,
      extra: { basis: plan.basis, slabs: plan.slabs, staff: plan.staff },
    });
  },

  async deletePlan(id: string): Promise<void> {
    await settingsService.deleteListItem(id);
  },
};

/* ───────────── calculations (shared by Dashboard and Reports) ───────────── */

export const planForStaff = (plans: TargetPlan[], staff: string) => plans.find((p) => p.staff.some((s) => norm(s) === norm(staff)));

export const isStaff = (a?: string | null, b?: string | null) => !!a && norm(a) === norm(b);

/** Non-cancelled invoices of this staff member in [start, end) */
export function staffInvoices(orders: SalesOrder[], staff: string, start?: Date, end?: Date) {
  return orders.filter((o) => {
    if (o.type !== 'invoice' || o.status === 'cancelled' || !isStaff(o.staff_name, staff)) return false;
    if (!start || !end) return true;
    const d = new Date(`${String(o.date || o.created_at).slice(0, 10)}T00:00:00`);
    return d >= start && d < end;
  });
}

export const invoiceValue = (o: SalesOrder, basis: TargetPlan['basis']) =>
  basis === 'taxable'
    ? Math.max(0, Number(o.taxable_amount || 0) - Number(o.total_discount || 0))
    : Number(o.total_amount || 0);

export interface StageProgress {
  /** index of the stage reached (-1 = below the first stage) */
  index: number;
  stage?: TargetSlab;
  next?: TargetSlab;
  /** ₹ still needed for the next stage */
  toNext: number;
  /** 0..1 progress inside the current step (towards the next stage) */
  stepFraction: number;
  incentive: number;
}

export function stageFor(slabs: TargetSlab[], sales: number): StageProgress {
  let index = -1;
  slabs.forEach((s, i) => {
    if (sales >= s.from) index = i;
  });
  const stage = index >= 0 ? slabs[index] : undefined;
  const next = slabs[index + 1];
  const base = stage ? stage.from : 0;
  const stepFraction = next ? Math.min(1, Math.max(0, (sales - base) / Math.max(1, next.from - base))) : 1;
  return {
    index,
    stage,
    next,
    toNext: next ? Math.max(0, next.from - sales) : 0,
    stepFraction,
    incentive: stage?.incentive || 0,
  };
}

/** "₹1.5L", "₹10L", "₹85K" */
export const shortINR = (v: number) => {
  const n = Math.round(Number(v) || 0);
  if (n >= 10000000) return `₹${+(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000) return `₹${+(n / 100000).toFixed(2)}L`;
  if (n >= 1000) return `₹${+(n / 1000).toFixed(1)}K`;
  return `₹${n}`;
};
