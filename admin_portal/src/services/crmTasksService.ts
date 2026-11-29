import { supabase } from '../lib/supabase';
import type { CrmTask, TaskNote } from '../types/crm';

const BASE_COLUMNS =
  'id,lead_id,customer_id,title,type,priority,assigned_to,assigned_by,due_at,status,completed_at,completed_by,created_at';
const AUTO_COLUMNS = 'auto_stage,auto_step,auto_total,auto_cycle';

export type NewCrmTask = Pick<CrmTask, 'title' | 'type' | 'priority' | 'assigned_to' | 'assigned_by' | 'due_at'> & {
  lead_id?: string | null;
  customer_id?: string | null;
  auto_stage?: string | null;
  auto_step?: number | null;
  auto_total?: number | null;
  auto_cycle?: number | null;
};

const noteOf = (text: string, by: string, kind: TaskNote['kind']): TaskNote => ({ text: text.trim(), by, at: new Date().toISOString(), kind });
const normalise = (rows: unknown): CrmTask[] =>
  ((rows || []) as CrmTask[]).map((t) => ({ ...t, notes: Array.isArray(t.notes) ? t.notes : [] }));

/** Tasks the signed-in user may see (row-level security: Admin all, Manager own + team, Staff own). */
export const crmTasksService = {
  async fetchTasks(): Promise<CrmTask[]> {
    // pending ones are always needed; done ones only for the "Done" tab (recent)
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const run = (columns: string) =>
      supabase
        .from('crm_tasks')
        .select(columns)
        .or(`status.eq.pending,completed_at.gte.${since}`)
        .order('due_at', { ascending: true })
        .limit(2000);
    // columns added by later migrations: keep working without them until those have run
    for (const columns of [`${BASE_COLUMNS},notes,${AUTO_COLUMNS}`, `${BASE_COLUMNS},notes`, BASE_COLUMNS]) {
      const { data, error } = await run(columns);
      if (!error) return normalise(data);
      if (columns === BASE_COLUMNS) throw new Error(error.message);
    }
    return [];
  },

  /** every task of one lead (also cancelled ones): the follow-up log shown on the lead */
  async fetchForLead(leadId: string): Promise<CrmTask[]> {
    for (const columns of [`${BASE_COLUMNS},notes,${AUTO_COLUMNS}`, `${BASE_COLUMNS},notes`, BASE_COLUMNS]) {
      const { data, error } = await supabase.from('crm_tasks').select(columns).eq('lead_id', leadId).order('created_at', { ascending: true });
      if (!error) return normalise(data);
      if (columns === BASE_COLUMNS) throw new Error(error.message);
    }
    return [];
  },

  async createTask(task: NewCrmTask): Promise<CrmTask> {
    const hasAuto = task.auto_stage != null;
    const columns = hasAuto ? `${BASE_COLUMNS},${AUTO_COLUMNS}` : BASE_COLUMNS;
    const { data, error } = await supabase.from('crm_tasks').insert([task]).select(columns).single();
    if (error) throw new Error(error.message);
    return { ...(data as unknown as CrmTask), notes: [] };
  },

  /** automatic follow-ups of a lead that are still waiting are replaced (kept as "cancelled" history) */
  async cancelPendingAuto(leadId: string): Promise<number> {
    const { data, error } = await supabase
      .from('crm_tasks')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('lead_id', leadId)
      .eq('status', 'pending')
      .not('auto_stage', 'is', null)
      .select('id');
    if (error) throw new Error(error.message);
    return (data || []).length;
  },

  /** the lead got a new sales executive: its waiting automatic follow-ups follow the lead */
  async reassignPendingAuto(leadId: string, staff: string): Promise<void> {
    const { error } = await supabase
      .from('crm_tasks')
      .update({ assigned_to: staff, updated_at: new Date().toISOString() })
      .eq('lead_id', leadId)
      .eq('status', 'pending')
      .not('auto_stage', 'is', null);
    if (error) throw new Error(error.message);
  },

  /** appends a note (read the notes the screen already has, add one, save the list) */
  async addNote(task: CrmTask, text: string, by: string, kind: TaskNote['kind'] = 'note'): Promise<TaskNote[]> {
    const notes = [...(task.notes || []), noteOf(text, by, kind)];
    const { error } = await supabase.from('crm_tasks').update({ notes, updated_at: new Date().toISOString() }).eq('id', task.id);
    if (error) throw new Error(error.message.includes('notes') ? 'Notes are not set up yet (database update pending).' : error.message);
    return notes;
  },

  async completeTask(task: CrmTask, by: string, note?: string): Promise<TaskNote[] | undefined> {
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { status: 'done', completed_at: now, completed_by: by, updated_at: now };
    let notes: TaskNote[] | undefined;
    if (note?.trim()) {
      notes = [...(task.notes || []), noteOf(note, by, 'complete')];
      patch.notes = notes;
    }
    const { error } = await supabase.from('crm_tasks').update(patch).eq('id', task.id);
    if (error) throw new Error(error.message.includes('notes') ? 'Notes are not set up yet (database update pending).' : error.message);
    return notes;
  },

  async reopenTask(id: string): Promise<void> {
    const { error } = await supabase
      .from('crm_tasks')
      .update({ status: 'pending', completed_at: null, completed_by: null, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  async rescheduleTask(task: CrmTask, dueAt: string, by: string, note?: string): Promise<TaskNote[] | undefined> {
    const patch: Record<string, unknown> = { due_at: dueAt, updated_at: new Date().toISOString() };
    let notes: TaskNote[] | undefined;
    if (note?.trim()) {
      notes = [...(task.notes || []), noteOf(note, by, 'reschedule')];
      patch.notes = notes;
    }
    const { error } = await supabase.from('crm_tasks').update(patch).eq('id', task.id);
    if (error) throw new Error(error.message.includes('notes') ? 'Notes are not set up yet (database update pending).' : error.message);
    return notes;
  },

  /** Admin edit: what the task is, who it is for, when it is due */
  async updateTask(
    id: string,
    patch: Partial<Pick<CrmTask, 'title' | 'type' | 'priority' | 'assigned_to' | 'due_at'>>
  ): Promise<void> {
    const { error } = await supabase
      .from('crm_tasks')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** pending automatic follow-ups whose lead is no longer in the stage they were made for (e.g. moved from another device) */
  async cancelStaleAuto(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await supabase
      .from('crm_tasks')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('status', 'pending')
      .not('auto_stage', 'is', null);
    if (error) throw new Error(error.message);
  },

  async deleteTask(id: string): Promise<void> {
    const { error } = await supabase.from('crm_tasks').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },
};
