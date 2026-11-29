-- COMPANY-SPECIFIC feature (flag `templates_module`, iSun Soil), additive and backward-compatible.
-- NOT yet run. Lets non-admin staff create message templates from the new "Templates" sidebar module and
-- edit / delete ONLY the templates they created. Existing policies (team read, admin write) are untouched,
-- the company isolation (RESTRICTIVE) policy still applies, so no company can touch another company's templates.
-- Existing templates keep created_by = NULL (= company templates, only Admin can change them).
--
-- Rollback:
--   DROP POLICY IF EXISTS "own template insert" ON public.message_templates;
--   DROP POLICY IF EXISTS "own template update" ON public.message_templates;
--   DROP POLICY IF EXISTS "own template delete" ON public.message_templates;
--   DROP FUNCTION IF EXISTS public.my_staff_name();
--   ALTER TABLE public.message_templates DROP COLUMN IF EXISTS created_by;   -- only if you also want the data gone

ALTER TABLE public.message_templates ADD COLUMN IF NOT EXISTS created_by text;

-- "first_name last_name" (lower-case) of the signed-in user, inside his own company
CREATE OR REPLACE FUNCTION public.my_staff_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT lower(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')))
      FROM public.team_users
     WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND company_id = public.current_company_id()
       AND coalesce(is_active, true)
     LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_staff_name() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_staff_name() TO authenticated;

DROP POLICY IF EXISTS "own template insert" ON public.message_templates;
DROP POLICY IF EXISTS "own template update" ON public.message_templates;
DROP POLICY IF EXISTS "own template delete" ON public.message_templates;

CREATE POLICY "own template insert" ON public.message_templates FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_team_member()) AND created_by IS NOT NULL
                AND lower(trim(created_by)) = (SELECT public.my_staff_name()));
CREATE POLICY "own template update" ON public.message_templates FOR UPDATE TO authenticated
    USING ((SELECT public.is_team_member()) AND created_by IS NOT NULL AND lower(trim(created_by)) = (SELECT public.my_staff_name()))
    WITH CHECK ((SELECT public.is_team_member()) AND created_by IS NOT NULL AND lower(trim(created_by)) = (SELECT public.my_staff_name()));
CREATE POLICY "own template delete" ON public.message_templates FOR DELETE TO authenticated
    USING ((SELECT public.is_team_member()) AND created_by IS NOT NULL AND lower(trim(created_by)) = (SELECT public.my_staff_name()));
