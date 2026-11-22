-- ==============================================================================
-- MYTEAMS: Company payments to staff for expenses (advances / settlements)
-- Balance per staff = payments received from company − expense claims (not rejected)
--   > 0  advance still with the staff member
--   < 0  company still has to pay the staff member
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.expense_payments (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_name  VARCHAR(255) NOT NULL,
    date        DATE NOT NULL DEFAULT CURRENT_DATE,
    amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    type        VARCHAR(30)  NOT NULL DEFAULT 'Advance',   -- Advance | Settlement | Other
    mode        VARCHAR(30)  NOT NULL DEFAULT 'Cash',      -- Cash | UPI | Bank Transfer | Cheque
    reference   VARCHAR(255) NOT NULL DEFAULT '',
    note        TEXT         NOT NULL DEFAULT '',
    created_by  VARCHAR(255) NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_expense_payments_staff ON public.expense_payments (lower(trim(staff_name)));
CREATE INDEX IF NOT EXISTS idx_expense_payments_date ON public.expense_payments (date);

ALTER TABLE public.expense_payments ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p RECORD;
BEGIN
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'expense_payments' LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.expense_payments', p.policyname);
    END LOOP;
END $$;

-- Read: Admin sees all; Manager sees own + team; Staff sees own (same rule as expenses)
CREATE POLICY "hierarchy read" ON public.expense_payments FOR SELECT TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])));

-- Write: Admin only (company accounts)
CREATE POLICY "admin insert" ON public.expense_payments FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_team_admin()));
CREATE POLICY "admin update" ON public.expense_payments FOR UPDATE TO authenticated
    USING ((SELECT public.is_team_admin())) WITH CHECK ((SELECT public.is_team_admin()));
CREATE POLICY "admin delete" ON public.expense_payments FOR DELETE TO authenticated
    USING ((SELECT public.is_team_admin()));

NOTIFY pgrst, 'reload schema';
