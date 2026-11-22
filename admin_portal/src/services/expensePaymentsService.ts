import { supabase } from '../lib/supabase';
import type { Expense, ExpensePayment } from '../types/crm';

/**
 * Company → staff payments for expenses (advances / settlements), table `expense_payments`
 * (supabase_schema_expense_payments.sql).
 */

const MISSING = /expense_payments|does not exist|schema cache|relation/i;

export const SETUP_MESSAGE =
  'Company payments are not set up in the database yet. Run supabase_schema_expense_payments.sql in Supabase → SQL Editor.';

export const expensePaymentsService = {
  /** returns null when the table has not been created yet */
  async fetchAll(): Promise<ExpensePayment[] | null> {
    const { data, error } = await supabase.from('expense_payments').select('*').order('date', { ascending: false });
    if (error) {
      if (MISSING.test(error.message)) return null;
      throw new Error(error.message);
    }
    return ((data as ExpensePayment[]) || []).map((p) => ({ ...p, amount: Number(p.amount) || 0 }));
  },

  async save(p: Partial<ExpensePayment> & { staff_name: string; amount: number; date: string }): Promise<void> {
    const row = {
      staff_name: p.staff_name.trim(),
      date: p.date,
      amount: Number(p.amount),
      type: p.type || 'Advance',
      mode: p.mode || 'Cash',
      reference: (p.reference || '').trim(),
      note: (p.note || '').trim(),
      ...(p.id ? {} : { created_by: p.created_by || '' }),
      updated_at: new Date().toISOString(),
    };
    const res = p.id ? await supabase.from('expense_payments').update(row).eq('id', p.id) : await supabase.from('expense_payments').insert([row]);
    if (res.error) throw new Error(MISSING.test(res.error.message) ? SETUP_MESSAGE : res.error.message);
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('expense_payments').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },
};

/* ───────────── balance (shared by the Expenses screen and the PDF report) ───────────── */

const norm = (s?: string | null) => String(s || '').trim().toLowerCase();

/** amount of a claim that counts against the advance: approved → approved amount, pending → claimed, rejected → 0 */
export const claimValue = (e: Expense) =>
  e.status === 'Rejected' ? 0 : e.status === 'Approved' ? Number(e.approved_amount ?? e.amount ?? 0) || Number(e.amount || 0) : Number(e.amount || 0);

export interface StaffBalance {
  name: string;
  received: number;
  expenses: number;
  pending: number;
  /** received − expenses: > 0 advance with staff, < 0 company owes staff */
  balance: number;
}

/** balance up to (and excluding) `before` when given, else all time */
export function staffBalance(name: string, expenses: Expense[], payments: ExpensePayment[], before?: string, from?: string): StaffBalance {
  const inRange = (d: string) => (!before || String(d).slice(0, 10) < before) && (!from || String(d).slice(0, 10) >= from);
  const exp = expenses.filter((e) => norm(e.staff_name) === norm(name) && inRange(e.date));
  const pay = payments.filter((p) => norm(p.staff_name) === norm(name) && inRange(p.date));
  const received = pay.reduce((s, p) => s + Number(p.amount || 0), 0);
  const expensesTotal = exp.reduce((s, e) => s + claimValue(e), 0);
  return {
    name,
    received,
    expenses: expensesTotal,
    pending: exp.filter((e) => e.status === 'Pending').reduce((s, e) => s + Number(e.amount || 0), 0),
    balance: received - expensesTotal,
  };
}
