import { supabase } from '../lib/supabase';
import { crmTasksService } from './crmTasksService';
import type { CrmTask, Lead } from '../types/crm';
import type { FollowupRules, StageFollowupRule } from '../lib/followupRules';

/** the automatic follow-up cycle (flag `auto_followups`); every step is also written to the lead's history */

const SYSTEM_NAME = 'Auto follow-up';

const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** `days` from `from`, at 10:00 in the morning */
function dueIn(days: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 10, 0, 0);
  return d.toISOString();
}

/** shown in the lead's Notes tab; system notes are not counted as "contacted" in Lead activity */
export async function logLeadEvent(leadId: string, content: string, who: string): Promise<void> {
  const { error } = await supabase.from('lead_notes').insert([
    { lead_id: leadId, content, is_system: true, staff_name: who, created_at: new Date().toISOString() },
  ]);
  if (error) console.warn('Could not write the follow-up log:', error.message);
}

const typeWord: Record<CrmTask['type'], string> = { call: 'Call', whatsapp: 'Message', meeting: 'Meeting', visit: 'Visit', other: 'Follow-up' };

/** schedules step `step` of the stage's cycle for the lead's sales executive */
async function scheduleStep(opts: {
  lead: Lead;
  stage: string;
  stageName: string;
  rule: StageFollowupRule;
  step: number;
  cycle: number;
  from?: Date;
  actor: string;
}): Promise<CrmTask | null> {
  const { lead, stage, stageName, rule, step, cycle, actor } = opts;
  const total = rule.steps.length;
  const inCycle = step <= total;
  const def = inCycle ? rule.steps[step - 1] : null;
  const days = def ? def.days : rule.repeatDays || 0;
  if (!days) return null;
  const type = def ? def.type : rule.repeatType || 'call';
  const assignee = (lead.staff_name || '').trim() || actor;
  const due = dueIn(days, opts.from);
  const label = inCycle ? `Follow-up ${step} of ${total}` : `Repeat follow-up ${step - total}`;
  const task = await crmTasksService.createTask({
    title: `${label} · ${stageName} · ${typeWord[type]} the customer`,
    type,
    priority: 'medium',
    assigned_to: assignee,
    assigned_by: SYSTEM_NAME,
    due_at: due,
    lead_id: lead.id,
    auto_stage: stage,
    auto_step: step,
    auto_total: total,
    auto_cycle: cycle,
  });
  await logLeadEvent(lead.id, `${label} scheduled (${stageName}${cycle > 1 ? `, cycle ${cycle}` : ''}): ${typeWord[type]} on ${fmtDay(due)} · ${assignee}`, actor);
  return task;
}

export const followupEngine = {
  /**
   * The lead moved into a new stage (or got its first stage): the old waiting automatic follow-ups are cancelled and,
   * if the stage has a cycle, follow-up 1 is scheduled.
   */
  async onStageChange(args: { lead: Lead; previousStage?: string; rules: FollowupRules; stageName: (key: string) => string; actor: string }): Promise<CrmTask | null> {
    const { lead, previousStage, rules, stageName, actor } = args;
    const cancelled = await crmTasksService.cancelPendingAuto(lead.id);
    if (cancelled > 0) {
      await logLeadEvent(lead.id, `${cancelled} waiting follow-up${cancelled > 1 ? 's' : ''} cancelled (stage ${previousStage ? `${stageName(previousStage)} → ` : 'now '}${stageName(lead.stage)})`, actor);
    }
    const rule = rules[lead.stage];
    if (!rule || !rule.steps.length) return null;
    return scheduleStep({ lead, stage: lead.stage, stageName: stageName(lead.stage), rule, step: 1, cycle: 1, actor });
  },

  /** a new cycle for the same stage (the sales executive chose "repeat cycle") */
  async repeatCycle(args: { lead: Lead; cycle: number; rules: FollowupRules; stageName: (key: string) => string; actor: string }): Promise<CrmTask | null> {
    const { lead, cycle, rules, stageName, actor } = args;
    const rule = rules[lead.stage];
    if (!rule || !rule.steps.length) return null;
    await logLeadEvent(lead.id, `Follow-up cycle ${cycle} started (${stageName(lead.stage)}) by ${actor}`, actor);
    return scheduleStep({ lead, stage: lead.stage, stageName: stageName(lead.stage), rule, step: 1, cycle, actor });
  },

  /**
   * An automatic follow-up was completed. Returns the next follow-up that was scheduled, or `ask` when the cycle is over
   * and the sales executive has to choose (repeat / disqualify).
   */
  async afterComplete(args: { task: CrmTask; lead: Lead; rules: FollowupRules; stageName: (key: string) => string; actor: string }): Promise<{ next?: CrmTask; ask?: boolean }> {
    const { task, lead, rules, stageName, actor } = args;
    if (!task.auto_stage || !task.auto_step) return {};
    // the lead has moved on since this follow-up was made: nothing to continue
    if (lead.stage !== task.auto_stage) return {};
    const rule = rules[task.auto_stage];
    if (!rule) return {};
    const total = rule.steps.length;
    const step = task.auto_step;
    const cycle = task.auto_cycle || 1;
    if (step < total || (step >= total && rule.end === 'repeat' && rule.repeatDays)) {
      const next = await scheduleStep({ lead, stage: task.auto_stage, stageName: stageName(task.auto_stage), rule, step: step + 1, cycle, actor });
      return { next: next || undefined };
    }
    if (rule.end === 'ask') {
      await logLeadEvent(lead.id, `Follow-up cycle finished (${stageName(task.auto_stage)}): waiting for ${actor} to repeat the cycle or disqualify the lead`, actor);
      return { ask: true };
    }
    return {};
  },

  /** the cycle is closed without a new one (the executive chose neither repeat nor disqualify) */
  async stopCycle(lead: Lead, stageName: string, actor: string): Promise<void> {
    await logLeadEvent(lead.id, `Follow-up cycle ended (${stageName}): no more automatic follow-ups`, actor);
  },

  /** a completed follow-up (any task on a lead) is written to the lead's history */
  async logCompleted(task: CrmTask, actor: string, note?: string): Promise<void> {
    if (!task.lead_id) return;
    const label = task.auto_stage && task.auto_step
      ? task.auto_step <= (task.auto_total || 0)
        ? `Follow-up ${task.auto_step} of ${task.auto_total}`
        : `Repeat follow-up ${task.auto_step - (task.auto_total || 0)}`
      : 'Task';
    await logLeadEvent(task.lead_id, `${label} completed by ${actor}${note?.trim() ? `: ${note.trim()}` : ''} — ${task.title}`, actor);
  },
};
