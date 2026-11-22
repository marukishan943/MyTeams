import { supabase } from '../lib/supabase';
import type { Expense } from '../types/crm';

export const expensesService = {
  async fetchExpenses(): Promise<Expense[]> {
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .order('created_at', { ascending: false });

      // The database already returns only what this user may see (own / team / everyone for Admin).
      // Never fall back to sample data or a list cached by another login on this browser.
      if (error) {
        console.warn('Could not load expenses:', error.message);
        return [];
      }
      return data || [];
    } catch {
      return [];
    }
  },

  async createExpense(expense: Partial<Expense>): Promise<Expense> {
    const newExp: Expense = {
      id: `exp-${Date.now()}`,
      expense_number: Math.floor(100 + Math.random() * 900).toString(),
      staff_name: expense.staff_name || 'Staff',
      category: expense.category || 'Travel',
      units: expense.units || 0,
      amount: expense.amount || 0,
      approved_amount: expense.approved_amount || expense.amount || 0,
      date: expense.date || new Date().toISOString().split('T')[0],
      status: 'Pending',
      note: expense.note || '',
      receipt_url: expense.receipt_url || '',
      created_at: new Date().toISOString(),
    };

    try {
      await supabase.from('expenses').insert([newExp]);
    } catch (e) {
      console.warn('Could not persist to Supabase, saving locally', e);
    }

    const current = await this.fetchExpenses();
    const updated = [newExp, ...current];
    localStorage.setItem('myteams_expenses', JSON.stringify(updated));
    return newExp;
  },

  async updateExpenseStatus(
    id: string,
    status: 'Approved' | 'Rejected',
    approvedAmount: number,
    comments?: string
  ): Promise<void> {
    try {
      await supabase
        .from('expenses')
        .update({
          status,
          approved_amount: approvedAmount,
          decision_comments: comments,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
    } catch (e) {
      console.warn(e);
    }

    const current = await this.fetchExpenses();
    const updated = current.map((exp) =>
      exp.id === id
        ? {
            ...exp,
            status,
            approved_amount: approvedAmount,
            decision_comments: comments,
          }
        : exp
    );
    localStorage.setItem('myteams_expenses', JSON.stringify(updated));
  },

  async deleteExpense(id: string): Promise<void> {
    try {
      await supabase.from('expenses').delete().eq('id', id);
    } catch (e) {
      console.warn(e);
    }
    const current = await this.fetchExpenses();
    const updated = current.filter((exp) => exp.id !== id);
    localStorage.setItem('myteams_expenses', JSON.stringify(updated));
  },
};
