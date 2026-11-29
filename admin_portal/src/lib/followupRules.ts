import type { CrmTask } from '../types/crm';

/**
 * Automatic follow-up cycle per lead stage (flag `auto_followups`).
 * Step 1 is scheduled when the lead moves into the stage, every next step when the previous one is completed.
 * `end` = what happens after the last step:
 *   ask    -> the sales executive chooses: repeat the cycle or move the lead to Disqualified
 *   repeat -> keep adding a follow-up every `repeatDays`
 *   stop   -> nothing more
 * A company can override these in company_settings.followup_rules (same shape); stage keys are the lead stage keys.
 */
export interface FollowupStep {
  /** days after the stage change (step 1) or after the previous follow-up was completed */
  days: number;
  type: CrmTask['type'];
}

export interface StageFollowupRule {
  steps: FollowupStep[];
  end: 'ask' | 'repeat' | 'stop';
  repeatDays?: number;
  repeatType?: CrmTask['type'];
}

export type FollowupRules = Record<string, StageFollowupRule>;

export const DEFAULT_FOLLOWUP_RULES: FollowupRules = {
  contacted: {
    steps: [
      { days: 2, type: 'whatsapp' },
      { days: 7, type: 'call' },
      { days: 15, type: 'call' },
    ],
    end: 'ask',
  },
  proposalSent: {
    steps: [
      { days: 2, type: 'call' },
      { days: 7, type: 'call' },
      { days: 15, type: 'call' },
    ],
    end: 'repeat',
    repeatDays: 10,
    repeatType: 'call',
  },
  sampleSent: {
    steps: [
      { days: 2, type: 'call' },
      { days: 5, type: 'call' },
      { days: 5, type: 'call' },
    ],
    end: 'repeat',
    repeatDays: 10,
    repeatType: 'call',
  },
  converted: {
    steps: [{ days: 25, type: 'call' }],
    end: 'repeat',
    repeatDays: 35,
    repeatType: 'call',
  },
};

/** company rules if the company saved valid ones, else the defaults above */
export function resolveFollowupRules(custom: unknown): FollowupRules {
  if (custom && typeof custom === 'object' && !Array.isArray(custom) && Object.keys(custom as object).length > 0) {
    return custom as FollowupRules;
  }
  return DEFAULT_FOLLOWUP_RULES;
}

const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** "1st follow-up of 3", "Repeat follow-up 2" … shown on tasks; empty for manual tasks */
export function followupLabel(task: Pick<CrmTask, 'auto_stage' | 'auto_step' | 'auto_total' | 'auto_cycle'>): string {
  if (!task.auto_stage || !task.auto_step) return '';
  const total = task.auto_total || 0;
  const cycle = task.auto_cycle && task.auto_cycle > 1 ? ` · cycle ${task.auto_cycle}` : '';
  if (total && task.auto_step <= total) return `${ordinal(task.auto_step)} follow-up of ${total}${cycle}`;
  return `Repeat follow-up ${total ? task.auto_step - total : task.auto_step}${cycle}`;
}
