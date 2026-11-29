-- GENERAL, additive: Platform console -> "Features" screen (switch per-company feature flags without SQL).
-- NOT yet run. Run once in the Supabase SQL editor; safe to re-run.
--
-- What it adds (nothing existing is changed or removed):
--   * platform_feature_log         change history (who switched what, when). RLS on, no policies -> functions only.
--   * platform_get_company_features(company)            read one company's switches + last 20 changes
--   * platform_set_company_feature(company, flag, on, expected)   change ONE switch
--
-- Safeguards inside the database (the screen cannot bypass them):
--   * every call checks is_platform_admin(); a company admin gets "Only the platform owner can do this."
--   * only the known switch names below are accepted (a typo cannot create a junk flag)
--   * only that one key is changed; the company's other switches are left exactly as they are
--   * `expected` = the value the screen showed; if someone changed it meanwhile the call is refused (reload first)
--   * auto_followups needs task_manager on, and task_manager cannot be turned off while auto_followups is on
--   * multi_warehouse ON for a company without warehouses creates its default "Warehouse 1" (stock without a warehouse
--     counts there, same as IV SQUARE); turning it OFF never deletes warehouses or stock
--   * every change is written to platform_feature_log
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.platform_set_company_feature(uuid, text, boolean, boolean);
--   DROP FUNCTION IF EXISTS public.platform_get_company_features(uuid);
--   DROP TABLE IF EXISTS public.platform_feature_log;

ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS feature_flags jsonb;

CREATE TABLE IF NOT EXISTS public.platform_feature_log (
    id          BIGSERIAL PRIMARY KEY,
    company_id  UUID NOT NULL,
    flag        TEXT NOT NULL,
    old_value   BOOLEAN NOT NULL,
    new_value   BOOLEAN NOT NULL,
    note        TEXT,
    changed_by  TEXT,
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_feature_log_company ON public.platform_feature_log (company_id, changed_at DESC);
ALTER TABLE public.platform_feature_log ENABLE ROW LEVEL SECURITY;   -- no policies: functions only
REVOKE ALL ON public.platform_feature_log FROM anon, authenticated;

-- the switches the screen may change (keep in step with admin_portal/src/lib/featureCatalog.ts)
CREATE OR REPLACE FUNCTION public._platform_known_flags()
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY[
        'task_manager', 'auto_followups', 'keep_classic_sections',
        'dashboard_customize', 'dashboard_roles', 'templates_module',
        'phone_country_code', 'extra_contacts', 'lead_attachment',
        'admin_only_download', 'dispatch_notify', 'multi_warehouse'
    ];
$$;

CREATE OR REPLACE FUNCTION public.platform_get_company_features(p_company uuid)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_flags jsonb;
    v_has_settings boolean;
    v_warehouses int := NULL;
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company) THEN RAISE EXCEPTION 'Company not found.'; END IF;

    SELECT EXISTS (SELECT 1 FROM public.company_settings WHERE company_id = p_company) INTO v_has_settings;
    SELECT coalesce(feature_flags, '{}'::jsonb) INTO v_flags
      FROM public.company_settings WHERE company_id = p_company ORDER BY created_at LIMIT 1;
    IF to_regclass('public.warehouses') IS NOT NULL THEN
        EXECUTE 'SELECT count(*) FROM public.warehouses WHERE company_id = $1' INTO v_warehouses USING p_company;
    END IF;

    RETURN json_build_object(
        'flags', coalesce(v_flags, '{}'::jsonb),
        'has_settings', v_has_settings,
        'warehouses', v_warehouses,
        'log', coalesce((
            SELECT json_agg(json_build_object('flag', l.flag, 'old_value', l.old_value, 'new_value', l.new_value,
                                              'note', l.note, 'changed_by', l.changed_by, 'changed_at', l.changed_at)
                            ORDER BY l.changed_at DESC)
              FROM (SELECT * FROM public.platform_feature_log WHERE company_id = p_company
                     ORDER BY changed_at DESC LIMIT 20) l
        ), '[]'::json)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_set_company_feature(p_company uuid, p_flag text, p_on boolean, p_expected boolean)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_name  text;
    v_flags jsonb;
    v_old   boolean;
    v_note  text := NULL;
    v_count int;
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF p_on IS NULL OR p_expected IS NULL THEN RAISE EXCEPTION 'On / off value missing.'; END IF;
    IF NOT (p_flag = ANY (public._platform_known_flags())) THEN RAISE EXCEPTION 'Unknown feature: %', p_flag; END IF;
    SELECT name INTO v_name FROM public.companies WHERE id = p_company;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Company not found.'; END IF;

    -- a company without a settings row gets one (its admin fills in the rest under Settings -> Company Profile)
    IF NOT EXISTS (SELECT 1 FROM public.company_settings WHERE company_id = p_company) THEN
        INSERT INTO public.company_settings (company_id, company_name, brand_name) VALUES (p_company, v_name, v_name);
    END IF;

    -- lock the company's settings so two changes at the same moment cannot overwrite each other
    PERFORM 1 FROM public.company_settings WHERE company_id = p_company FOR UPDATE;
    SELECT coalesce(feature_flags, '{}'::jsonb) INTO v_flags
      FROM public.company_settings WHERE company_id = p_company ORDER BY created_at LIMIT 1;
    v_old := coalesce((v_flags ->> p_flag)::boolean, false);

    IF v_old IS DISTINCT FROM p_expected THEN
        RAISE EXCEPTION 'This switch was changed meanwhile (it is now %). Reload and try again.', CASE WHEN v_old THEN 'ON' ELSE 'OFF' END;
    END IF;
    IF v_old = p_on THEN
        RETURN json_build_object('success', true, 'changed', false);
    END IF;

    -- dependencies
    IF p_flag = 'auto_followups' AND p_on AND coalesce((v_flags ->> 'task_manager')::boolean, false) = false THEN
        RAISE EXCEPTION 'Turn on "Tasks & Follow-ups" first: automatic follow-ups need it.';
    END IF;
    IF p_flag = 'task_manager' AND NOT p_on AND coalesce((v_flags ->> 'auto_followups')::boolean, false) THEN
        RAISE EXCEPTION 'Turn off "Automatic follow-ups" first: it needs Tasks & Follow-ups.';
    END IF;

    -- several warehouses: the company needs its default warehouse, where all stock without a warehouse is counted
    IF p_flag = 'multi_warehouse' AND p_on THEN
        IF to_regclass('public.warehouses') IS NULL THEN
            RAISE EXCEPTION 'Warehouses are not set up in the database yet (run supabase_schema_warehouses.sql first).';
        END IF;
        EXECUTE 'SELECT count(*) FROM public.warehouses WHERE company_id = $1' INTO v_count USING p_company;
        IF v_count = 0 THEN
            EXECUTE 'INSERT INTO public.warehouses (company_id, name, is_default) VALUES ($1, ''Warehouse 1'', true)' USING p_company;
            v_note := 'Created default "Warehouse 1"';
        END IF;
    END IF;

    UPDATE public.company_settings
       SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || jsonb_build_object(p_flag, p_on)
     WHERE company_id = p_company;

    INSERT INTO public.platform_feature_log (company_id, flag, old_value, new_value, note, changed_by)
    VALUES (p_company, p_flag, v_old, p_on, v_note, (SELECT email FROM auth.users WHERE id = auth.uid()));

    RETURN json_build_object('success', true, 'changed', true, 'note', v_note);
END;
$$;

REVOKE ALL ON FUNCTION public._platform_known_flags() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_get_company_features(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_company_feature(uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._platform_known_flags() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_get_company_features(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_company_feature(uuid, text, boolean, boolean) TO authenticated;
