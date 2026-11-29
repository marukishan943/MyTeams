-- GENERAL, additive, backward-compatible: web "Tasks" (follow-ups assigned to staff for a lead / customer), flag "task_manager".
-- NOT yet run. Creates ONE new table; no existing table, column or row is touched, and nothing uses it until the
-- feature flag "task_manager" is switched on for a company (default OFF for everyone, including Company 1).
-- Tenant-scoped like every other table: company_id defaults to the signed-in user's company, the RESTRICTIVE
-- "company isolation" policy is the wall between companies, and the "hierarchy" policy keeps the usual role rules:
--   Admin -> all tasks of the company; Manager -> own + the reporting chain below; Staff -> own tasks only.
-- The mobile app's lead_tasks table is NOT used or changed.
--
-- Rollback (only if no code depends on it any more):
--   DROP TABLE IF EXISTS public.crm_tasks;

CREATE TABLE IF NOT EXISTS public.crm_tasks (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL DEFAULT public.current_company_id() REFERENCES public.companies(id),
    lead_id       uuid REFERENCES public.leads(id) ON DELETE CASCADE,
    customer_id   uuid REFERENCES public.customers(id) ON DELETE CASCADE,
    title         text NOT NULL DEFAULT '',
    type          text NOT NULL DEFAULT 'call',            -- call | whatsapp | meeting | visit | other
    priority      text NOT NULL DEFAULT 'medium',          -- low | medium | high
    assigned_to   text NOT NULL,                           -- staff full name (same value leads.staff_name uses)
    assigned_by   text NOT NULL DEFAULT '',
    due_at        timestamptz NOT NULL,
    status        text NOT NULL DEFAULT 'pending',         -- pending | done
    completed_at  timestamptz,
    completed_by  text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT crm_tasks_status_check CHECK (status IN ('pending', 'done'))
);

CREATE INDEX IF NOT EXISTS idx_crm_tasks_company_status_due ON public.crm_tasks (company_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_assignee ON public.crm_tasks (lower(trim(assigned_to)));
CREATE INDEX IF NOT EXISTS idx_crm_tasks_lead ON public.crm_tasks (lead_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_customer ON public.crm_tasks (customer_id);

ALTER TABLE public.crm_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "company isolation" ON public.crm_tasks;
CREATE POLICY "company isolation" ON public.crm_tasks AS RESTRICTIVE FOR ALL TO authenticated
    USING (company_id = (SELECT public.current_company_id()))
    WITH CHECK (company_id = (SELECT public.current_company_id()));

DROP POLICY IF EXISTS "hierarchy" ON public.crm_tasks;
CREATE POLICY "hierarchy" ON public.crm_tasks FOR ALL TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(assigned_to, ''))) = ANY ((SELECT public.visible_staff_names())::text[])))
    WITH CHECK ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(assigned_to, ''))) = ANY ((SELECT public.visible_staff_names())::text[])));

-- Notes on a task (added later; additive, default empty list). Each note: {text, by, at, kind: note|complete|reschedule}
ALTER TABLE public.crm_tasks ADD COLUMN IF NOT EXISTS notes jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Automatic follow-ups (flag "auto_followups"): which stage / step / cycle a task was made for, and status 'cancelled'
-- (an automatic follow-up replaced because the lead moved to another stage; kept as history).
-- Additive; existing rows keep NULL / their status, so nothing changes for tasks that already exist.
ALTER TABLE public.crm_tasks ADD COLUMN IF NOT EXISTS auto_stage text;
ALTER TABLE public.crm_tasks ADD COLUMN IF NOT EXISTS auto_step  int;
ALTER TABLE public.crm_tasks ADD COLUMN IF NOT EXISTS auto_total int;
ALTER TABLE public.crm_tasks ADD COLUMN IF NOT EXISTS auto_cycle int;
ALTER TABLE public.crm_tasks DROP CONSTRAINT IF EXISTS crm_tasks_status_check;
ALTER TABLE public.crm_tasks ADD CONSTRAINT crm_tasks_status_check CHECK (status IN ('pending', 'done', 'cancelled'));
CREATE INDEX IF NOT EXISTS idx_crm_tasks_auto_lead ON public.crm_tasks (lead_id) WHERE auto_stage IS NOT NULL;
-- Rollback of this block: DELETE FROM crm_tasks WHERE auto_stage IS NOT NULL; then drop the 4 columns and
-- re-add the old check (status IN ('pending','done')).

-- Optional per-company rules (same shape as DEFAULT_FOLLOWUP_RULES in the app); NULL = the app's defaults:
-- ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS followup_rules jsonb;

-- Turn it on for ONE company (replace <company-uuid>):
--   UPDATE public.company_settings
--      SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || '{"task_manager": true}'::jsonb
--    WHERE company_id = '<company-uuid>';
