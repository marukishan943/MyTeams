-- ==============================================================================
-- MYTEAMS ROLE / HIERARCHY DATA VISIBILITY  (run after supabase_schema_security.sql)
--   Admin   -> sees everything
--   Manager -> own records + everyone below them in the reporting chain
--   Staff   -> own records only
-- "Own" = the record's staff_name equals the user's "first_name last_name" in team_users.
-- Reporting chain = team_users.reporting_head (holds the manager's full name).
-- Settings tables: whole team can read, only Admins can change.
-- ==============================================================================

-- 0. Match the UpTeams reporting structure (Isha & Sachin report to Jiteshbhai)
UPDATE public.team_users SET reporting_head = 'JITESHBHAI VASANIYA'
 WHERE upteams_id IN ('1166993', '2376144');

-- 1. Names (lower-case) whose records the signed-in user may see -----------------
CREATE OR REPLACE FUNCTION public.visible_staff_names()
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
    WITH RECURSIVE me AS (
        SELECT lower(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) AS nm
          FROM public.team_users
         WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           AND coalesce(is_active, true)
         LIMIT 1
    ),
    tree AS (
        SELECT nm FROM me
        UNION
        SELECT lower(trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')))
          FROM public.team_users t
          JOIN tree ON lower(trim(coalesce(t.reporting_head, ''))) = tree.nm
    )
    SELECT coalesce(array_agg(nm), ARRAY[]::text[]) FROM tree;
$$;
REVOKE ALL ON FUNCTION public.visible_staff_names() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visible_staff_names() TO authenticated;

-- 2. Re-create policies ---------------------------------------------------------
DO $$
DECLARE t TEXT; p RECORD;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'leads','lead_notes','lead_visits','lead_tasks','task_logs','lead_orders','order_payments',
        'customers','customer_notes','expenses',
        'lead_stages','lead_sources','lead_campaigns','customer_categories','custom_fields',
        'message_templates','company_settings','company_offices','roles','inventory'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
        END LOOP;
    END LOOP;
END $$;

-- Records owned by a staff member (wrapped in SELECT so the functions run once per query)
CREATE POLICY "hierarchy" ON public.leads FOR ALL TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])))
    WITH CHECK ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])));

CREATE POLICY "hierarchy" ON public.customers FOR ALL TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR customer_number = 'SYS_CONFIG'
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])))
    WITH CHECK ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR (customer_number <> 'SYS_CONFIG'
               AND lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[]))));

CREATE POLICY "hierarchy" ON public.expenses FOR ALL TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])))
    WITH CHECK ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])));

-- Sales documents: own/team documents, or documents on a lead the user can see
CREATE POLICY "hierarchy" ON public.lead_orders FOR ALL TO authenticated
    USING ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])
           OR (lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_orders.lead_id))))
    WITH CHECK ((SELECT public.is_team_member()) AND ((SELECT public.is_team_admin())
           OR lower(trim(coalesce(staff_name, ''))) = ANY ((SELECT public.visible_staff_names())::text[])
           OR (lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_orders.lead_id))));

-- Child records follow their parent (the parent's own policy is applied inside EXISTS)
CREATE POLICY "follows lead" ON public.lead_notes FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_notes.lead_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_notes.lead_id));
CREATE POLICY "follows lead" ON public.lead_visits FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_visits.lead_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_visits.lead_id));
CREATE POLICY "follows lead" ON public.lead_tasks FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_tasks.lead_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.leads l WHERE l.id = lead_tasks.lead_id));
CREATE POLICY "follows task" ON public.task_logs FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.lead_tasks k WHERE k.id = task_logs.task_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.lead_tasks k WHERE k.id = task_logs.task_id));
CREATE POLICY "follows customer" ON public.customer_notes FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_notes.customer_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_notes.customer_id));
CREATE POLICY "follows order" ON public.order_payments FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.lead_orders o WHERE o.id = order_payments.order_id))
    WITH CHECK (EXISTS (SELECT 1 FROM public.lead_orders o WHERE o.id = order_payments.order_id));

-- Settings / catalogue tables: team reads, Admin writes (inventory: whole team may adjust stock)
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['lead_stages','lead_sources','lead_campaigns','customer_categories','custom_fields',
                             'message_templates','company_settings','company_offices','roles']
    LOOP
        EXECUTE format('CREATE POLICY "team read" ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_team_member()))', t);
        EXECUTE format('CREATE POLICY "admin write" ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_team_admin()))', t);
        EXECUTE format('CREATE POLICY "admin update" ON public.%I FOR UPDATE TO authenticated USING ((SELECT public.is_team_admin())) WITH CHECK ((SELECT public.is_team_admin()))', t);
        EXECUTE format('CREATE POLICY "admin delete" ON public.%I FOR DELETE TO authenticated USING ((SELECT public.is_team_admin()))', t);
    END LOOP;
END $$;
CREATE POLICY "team members" ON public.inventory FOR ALL TO authenticated
    USING ((SELECT public.is_team_member())) WITH CHECK ((SELECT public.is_team_member()));

CREATE INDEX IF NOT EXISTS idx_leads_staff_lower ON public.leads (lower(trim(coalesce(staff_name, ''))));
CREATE INDEX IF NOT EXISTS idx_customers_staff_lower ON public.customers (lower(trim(coalesce(staff_name, ''))));
CREATE INDEX IF NOT EXISTS idx_orders_staff_lower ON public.lead_orders (lower(trim(coalesce(staff_name, ''))));

NOTIFY pgrst, 'reload schema';
