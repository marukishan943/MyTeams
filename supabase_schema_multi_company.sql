-- ==============================================================================
-- MYTEAMS: MULTI-COMPANY (SaaS)
--   * companies table: one row per customer company (name, status, max_users, valid_until)
--   * every CRM table gets company_id; existing data becomes company #1
--   * one RESTRICTIVE policy per table: a user only ever sees / writes their own company
--     (all existing role / hierarchy policies keep working on top of it)
--   * seat limit (max_users) enforced by the database
--   * guard rails: nobody deletes/deactivates themself, a company always keeps an active Admin
--   * platform owner (platform_admins) manages companies through platform_* functions
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
-- ALREADY APPLIED to the live project on 2026-11-14 (IV Square = company #1).
-- Platform owner login needs a password for the portal (Google-only accounts can't use it):
--   SELECT public._set_auth_password('marukishan67@gmail.com', '<choose a password>');
-- ==============================================================================

-- 1. Companies + platform owners ----------------------------------------------
CREATE TABLE IF NOT EXISTS public.companies (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL,
    status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    max_users   int  NOT NULL DEFAULT 5 CHECK (max_users >= 1),
    valid_until date,
    plan        text NOT NULL DEFAULT 'standard',
    notes       text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_admins (
    email      text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;   -- no policies: functions only
INSERT INTO public.platform_admins (email) VALUES ('marukishan67@gmail.com') ON CONFLICT DO NOTHING;

-- Company #1 = everything that exists today
INSERT INTO public.companies (name, max_users, notes)
SELECT coalesce((SELECT nullif(trim(company_name), '') FROM public.company_settings ORDER BY created_at LIMIT 1), 'Company 1'),
       greatest(25, (SELECT count(*) FROM public.team_users WHERE coalesce(is_active, true))::int),
       'Original company (existing data)'
WHERE NOT EXISTS (SELECT 1 FROM public.companies);

-- 2. company_id on every CRM table (existing rows -> company #1, no triggers fired) ----
DO $$
DECLARE
    t text;
    v_home uuid := (SELECT id FROM public.companies ORDER BY created_at LIMIT 1);
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'company_offices','company_settings','custom_field_sections','custom_fields','custom_forms',
        'customer_categories','customer_notes','customers','expense_payments','expenses','inventory','kpis',
        'lead_campaigns','lead_notes','lead_orders','lead_sources','lead_stages','lead_tasks','lead_visits','leads',
        'message_templates','order_payments','purchase_bills','reminders','roles','settings_lists',
        'stock_adjustments','task_logs','team_users','vendor_payments','vendors'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = t AND column_name = 'company_id') THEN
            EXECUTE format('ALTER TABLE public.%I ADD COLUMN company_id uuid NOT NULL DEFAULT %L REFERENCES public.companies(id)', t, v_home);
        END IF;
        EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (company_id)', t || '_company_idx', t);
    END LOOP;
END $$;

-- 3. Who am I / which company -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.platform_admins p
                    WHERE lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- NULL when the user is not an active member of an active, unexpired company -> sees nothing
CREATE OR REPLACE FUNCTION public.current_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT t.company_id
      FROM public.team_users t
      JOIN public.companies c ON c.id = t.company_id
     WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(t.is_active, true)
       AND c.status = 'active'
       AND (c.valid_until IS NULL OR c.valid_until >= current_date)
     LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_team_member()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.current_company_id() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_team_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.team_users t
         WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           AND coalesce(t.is_active, true)
           AND t.role = 'Admin'
           AND t.company_id = public.current_company_id()
    );
$$;

-- Reporting chain stays inside the company (same names may exist in two companies)
CREATE OR REPLACE FUNCTION public.visible_staff_names()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH RECURSIVE me AS (
        SELECT lower(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) AS nm, company_id
          FROM public.team_users
         WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           AND coalesce(is_active, true)
           AND company_id = public.current_company_id()
         LIMIT 1
    ),
    tree AS (
        SELECT nm, company_id FROM me
        UNION
        SELECT lower(trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''))), t.company_id
          FROM public.team_users t
          JOIN tree ON lower(trim(coalesce(t.reporting_head, ''))) = tree.nm AND t.company_id = tree.company_id
    )
    SELECT coalesce(array_agg(nm), ARRAY[]::text[]) FROM tree;
$$;

CREATE OR REPLACE FUNCTION public.can_purchase(p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.team_users t
          LEFT JOIN LATERAL (
              SELECT r.permissions FROM public.roles r
               WHERE r.company_id = t.company_id
                 AND (lower(trim(r.name)) = lower(trim(t.role)) OR lower(trim(r.access)) = lower(trim(t.role)))
               ORDER BY (lower(trim(r.name)) = lower(trim(t.role))) DESC
               LIMIT 1
          ) r ON true
         WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
           AND coalesce(t.is_active, true)
           AND t.company_id = public.current_company_id()
           AND COALESCE((r.permissions -> 'purchases' ->> 'enabled')::boolean, lower(t.role) IN ('admin', 'manager'))
           AND (p_action = 'enabled'
                OR COALESCE((r.permissions -> 'purchases' ->> p_action)::boolean,
                            CASE WHEN p_action = 'delete' THEN lower(t.role) = 'admin'
                                 ELSE lower(t.role) IN ('admin', 'manager') END))
    );
$$;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_company_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_company_id() TO authenticated;

-- 4. New rows automatically belong to the signed-in user's company --------------
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'company_offices','company_settings','custom_field_sections','custom_fields','custom_forms',
        'customer_categories','customer_notes','customers','expense_payments','expenses','inventory','kpis',
        'lead_campaigns','lead_notes','lead_orders','lead_sources','lead_stages','lead_tasks','lead_visits','leads',
        'message_templates','order_payments','purchase_bills','reminders','roles','settings_lists',
        'stock_adjustments','task_logs','team_users','vendor_payments','vendors'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ALTER COLUMN company_id SET DEFAULT public.current_company_id()', t);
        -- the wall between companies: ANDed with every other policy on the table
        EXECUTE format('DROP POLICY IF EXISTS "company isolation" ON public.%I', t);
        EXECUTE format(
            'CREATE POLICY "company isolation" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
            'USING (company_id = (SELECT public.current_company_id())) '
            'WITH CHECK (company_id = (SELECT public.current_company_id()))', t);
    END LOOP;
END $$;

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own company or platform" ON public.companies;
CREATE POLICY "own company or platform" ON public.companies FOR SELECT TO authenticated
    USING (id = (SELECT public.current_company_id()) OR (SELECT public.is_platform_admin()));
-- no insert/update/delete policies: only the platform_* functions change companies

-- 5. Names / keys that must be unique per company, not globally ----------------
ALTER TABLE public.customer_categories DROP CONSTRAINT IF EXISTS customer_categories_name_key;
ALTER TABLE public.lead_campaigns      DROP CONSTRAINT IF EXISTS lead_campaigns_name_key;
ALTER TABLE public.lead_sources        DROP CONSTRAINT IF EXISTS lead_sources_key_key;
ALTER TABLE public.lead_stages         DROP CONSTRAINT IF EXISTS lead_stages_key_key;
ALTER TABLE public.roles               DROP CONSTRAINT IF EXISTS roles_name_key;
ALTER TABLE public.settings_lists      DROP CONSTRAINT IF EXISTS settings_lists_list_type_name_key;
ALTER TABLE public.custom_fields       DROP CONSTRAINT IF EXISTS custom_fields_module_field_key_key;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_categories_company_name_key') THEN
        ALTER TABLE public.customer_categories ADD CONSTRAINT customer_categories_company_name_key UNIQUE (company_id, name);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_campaigns_company_name_key') THEN
        ALTER TABLE public.lead_campaigns ADD CONSTRAINT lead_campaigns_company_name_key UNIQUE (company_id, name);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_sources_company_key_key') THEN
        ALTER TABLE public.lead_sources ADD CONSTRAINT lead_sources_company_key_key UNIQUE (company_id, key);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_stages_company_key_key') THEN
        ALTER TABLE public.lead_stages ADD CONSTRAINT lead_stages_company_key_key UNIQUE (company_id, key);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roles_company_name_key') THEN
        ALTER TABLE public.roles ADD CONSTRAINT roles_company_name_key UNIQUE (company_id, name);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_lists_company_type_name_key') THEN
        ALTER TABLE public.settings_lists ADD CONSTRAINT settings_lists_company_type_name_key UNIQUE (company_id, list_type, name);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'custom_fields_company_module_key_key') THEN
        ALTER TABLE public.custom_fields ADD CONSTRAINT custom_fields_company_module_key_key UNIQUE (company_id, module, field_key);
    END IF;
END $$;

-- one login = one company
CREATE UNIQUE INDEX IF NOT EXISTS team_users_email_unique ON public.team_users (lower(email));

-- 6. Numbering per company (PFI-001 / INV-001 / lead 1 start fresh for every company) ----
--    SECURITY DEFINER so a Staff user (who sees only own rows) still gets the true next number.
CREATE OR REPLACE FUNCTION public.set_lead_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.lead_number IS NULL OR NEW.lead_number = '' THEN
        SELECT (coalesce(max(nullif(regexp_replace(lead_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
          INTO NEW.lead_number
          FROM public.leads WHERE company_id = NEW.company_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.next_lead_number()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT (coalesce(max(nullif(regexp_replace(lead_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
      FROM public.leads WHERE company_id = public.current_company_id();
$$;
REVOKE ALL ON FUNCTION public.next_lead_number() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_lead_number() TO authenticated;

CREATE OR REPLACE FUNCTION public.set_order_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.id_prefix IS NULL OR NEW.id_prefix = '' THEN
        NEW.id_prefix := CASE NEW.type WHEN 'invoice' THEN 'INV-' WHEN 'proforma_invoice' THEN 'PFI-' ELSE 'ORD-' END;
    END IF;
    IF NEW.order_number IS NULL OR NEW.order_number = '' THEN
        SELECT (coalesce(max(nullif(regexp_replace(order_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
          INTO NEW.order_number
          FROM public.lead_orders WHERE type = NEW.type AND company_id = NEW.company_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_customer_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.customer_number IS NULL OR NEW.customer_number = '' THEN
        SELECT (coalesce(max(nullif(regexp_replace(customer_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
          INTO NEW.customer_number
          FROM public.customers WHERE customer_number <> 'SYS_CONFIG' AND company_id = NEW.company_id;
    END IF;
    RETURN NEW;
END;
$$;

-- Columns that used a global sequence -> next number inside the company
CREATE OR REPLACE FUNCTION public.set_company_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    col text := TG_ARGV[0];
    v   bigint;
BEGIN
    IF to_jsonb(NEW) ->> col IS NULL THEN
        EXECUTE format('SELECT coalesce(max(%I), 0) + 1 FROM public.%I WHERE company_id = $1', col, TG_TABLE_NAME)
           INTO v USING NEW.company_id;
        NEW := jsonb_populate_record(NEW, jsonb_build_object(col, v));
    END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('vendors', 'vendor_number'), ('purchase_bills', 'bill_number'), ('vendor_payments', 'payment_number'),
        ('stock_adjustments', 'adj_number'), ('custom_forms', 'display_id')) AS x(tbl, col)
    LOOP
        EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP DEFAULT', r.tbl, r.col);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_company_number ON public.%I', r.tbl);
        EXECUTE format('CREATE TRIGGER trg_company_number BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_company_number(%L)', r.tbl, r.col);
    END LOOP;
END $$;

-- 7. Stock: match products only inside the same company --------------------------
CREATE OR REPLACE FUNCTION public.match_inventory_product(p_item jsonb, p_company uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT p.id FROM public.inventory p
     WHERE p.company_id = p_company
       AND (p.id = p_item ->> 'product_id'
            OR (p.upteams_id IS NOT NULL AND p.upteams_id = p_item ->> 'product_id')
            OR upper(trim(p.name)) = upper(trim(p_item ->> 'product')))
     ORDER BY (p.id = p_item ->> 'product_id') DESC NULLS LAST,
              (p.upteams_id = p_item ->> 'product_id') DESC NULLS LAST
     LIMIT 1
$$;

CREATE OR REPLACE VIEW public.inventory_movements AS
SELECT public.match_inventory_product(it.value, o.company_id) AS product_id,
       o.date,
       'invoice'::text AS doc_type,
       o.id::text AS doc_id,
       COALESCE(o.id_prefix, 'INV-'::character varying)::text || o.order_number AS doc_label,
       COALESCE(NULLIF(c.company::text, ''), c.name::text, NULLIF(l.company::text, ''), l.name::text, o.reference_name, '') AS party,
       0::numeric AS qty_in,
       COALESCE(NULLIF(it.value ->> 'quantity', '')::numeric, 0::numeric) AS qty_out,
       NULLIF(it.value ->> 'rate', '')::numeric AS rate,
       o.created_at,
       o.company_id
  FROM public.lead_orders o
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) it(value)
  LEFT JOIN public.customers c ON c.id::text = o.customer_id::text
  LEFT JOIN public.leads l ON l.id::text = o.lead_id::text
 WHERE o.type = 'invoice' AND COALESCE(o.status, '') <> 'cancelled'
UNION ALL
SELECT public.match_inventory_product(it.value, b.company_id),
       b.bill_date,
       'purchase'::text,
       b.id::text,
       'PUR-' || lpad(b.bill_number::text, 3, '0'),
       COALESCE(NULLIF(v.company, ''), v.name, ''),
       COALESCE(NULLIF(it.value ->> 'quantity', '')::numeric, 0::numeric),
       0,
       NULLIF(it.value ->> 'rate', '')::numeric,
       b.created_at,
       b.company_id
  FROM public.purchase_bills b
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.items) = 'array' THEN b.items ELSE '[]'::jsonb END) it(value)
  LEFT JOIN public.vendors v ON v.id = b.vendor_id
 WHERE b.status <> 'cancelled'
UNION ALL
SELECT public.match_inventory_product(it.value, a.company_id),
       a.date,
       a.type,
       a.id::text,
       'ADJ-' || lpad(a.adj_number::text, 3, '0'),
       COALESCE(a.given_to, NULLIF(it.value ->> 'reason', ''), ''),
       CASE WHEN a.type = 'opening' THEN qq.q WHEN a.type = 'correction' AND qq.q > 0 THEN qq.q ELSE 0::numeric END,
       CASE WHEN a.type IN ('sample', 'wastage') THEN abs(qq.q) WHEN a.type = 'correction' AND qq.q < 0 THEN -qq.q ELSE 0::numeric END,
       NULL::numeric,
       a.created_at,
       a.company_id
  FROM public.stock_adjustments a
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items) = 'array' THEN a.items ELSE '[]'::jsonb END) it(value)
  CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(it.value ->> 'quantity', '')::numeric, 0::numeric) AS q) qq;

CREATE OR REPLACE VIEW public.inventory_ledger AS
SELECT product_id, date, doc_type, doc_id, doc_label, party, qty_in, qty_out, rate, created_at
  FROM public.inventory_movements
 WHERE company_id = public.current_company_id();

-- 8. Seat limit: active users can never exceed companies.max_users ----------------
CREATE OR REPLACE FUNCTION public.enforce_seat_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_max int; v_used int;
BEGIN
    IF coalesce(NEW.is_active, true)
       AND (TG_OP = 'INSERT' OR NOT coalesce(OLD.is_active, true) OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
        -- lock the company row so two admins adding users at the same moment cannot both pass
        SELECT max_users INTO v_max FROM public.companies WHERE id = NEW.company_id FOR UPDATE;
        SELECT count(*) INTO v_used FROM public.team_users
         WHERE company_id = NEW.company_id AND coalesce(is_active, true) AND id <> NEW.id;
        IF v_used >= v_max THEN
            RAISE EXCEPTION 'User limit reached: % of % users are active. Deactivate a user or ask for a higher limit.', v_used, v_max;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_seat_limit ON public.team_users;
CREATE TRIGGER trg_seat_limit BEFORE INSERT OR UPDATE OF is_active, company_id ON public.team_users
    FOR EACH ROW EXECUTE FUNCTION public.enforce_seat_limit();

-- 9. Guard rails: no self delete/deactivate, a company always keeps an active Admin --------
CREATE OR REPLACE FUNCTION public.guard_team_admins()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_me     text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_others int;
BEGIN
    IF auth.uid() IS NULL THEN            -- SQL Editor / maintenance
        RETURN coalesce(NEW, OLD);
    END IF;
    IF TG_OP = 'DELETE' THEN
        IF lower(OLD.email) = v_me THEN
            RAISE EXCEPTION 'You cannot delete your own account.';
        END IF;
    ELSIF lower(OLD.email) = v_me AND coalesce(OLD.is_active, true) AND NOT coalesce(NEW.is_active, true) THEN
        RAISE EXCEPTION 'You cannot deactivate your own account.';
    END IF;
    IF OLD.role = 'Admin' AND coalesce(OLD.is_active, true)
       AND (TG_OP = 'DELETE' OR NEW.role IS DISTINCT FROM 'Admin' OR NOT coalesce(NEW.is_active, true)) THEN
        SELECT count(*) INTO v_others FROM public.team_users
         WHERE company_id = OLD.company_id AND role = 'Admin' AND coalesce(is_active, true) AND id <> OLD.id;
        IF v_others = 0 THEN
            RAISE EXCEPTION 'This is the only active Admin of the company. Make another user Admin first.';
        END IF;
    END IF;
    RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_team_admins ON public.team_users;
CREATE TRIGGER trg_guard_team_admins BEFORE UPDATE OR DELETE ON public.team_users
    FOR EACH ROW EXECUTE FUNCTION public.guard_team_admins();

-- A company admin must not take over the platform owner's login
CREATE OR REPLACE FUNCTION public.protect_team_user_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    NEW.password := '';  -- never store plaintext passwords
    IF TG_OP = 'UPDATE' AND NOT public.is_team_admin() AND auth.uid() IS NOT NULL THEN
        NEW.role := OLD.role;
        NEW.is_active := OLD.is_active;
        NEW.permissions := OLD.permissions;
        IF coalesce(current_setting('myteams.email_change', true), '') <> 'on' THEN
            NEW.email := OLD.email;
        END IF;
    END IF;
    IF auth.uid() IS NOT NULL AND NOT public.is_platform_admin()
       AND (TG_OP = 'INSERT' OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email))
       AND EXISTS (SELECT 1 FROM public.platform_admins p WHERE lower(p.email) = lower(NEW.email)) THEN
        RAISE EXCEPTION 'This email is reserved. Use a different email.';
    END IF;
    RETURN NEW;
END;
$$;

-- 10. Logins (passwords) ------------------------------------------------------------
-- internal: create or update a Supabase Auth login. Not callable from the app.
CREATE OR REPLACE FUNCTION public._set_auth_password(p_email text, p_password text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions AS $$
DECLARE
    v_email text := lower(trim(p_email));
    v_user_id uuid;
    v_pw text;
BEGIN
    IF v_email = '' OR p_password IS NULL OR length(trim(p_password)) < 6 THEN
        RETURN json_build_object('success', false, 'error', 'Email and a password of at least 6 characters are required');
    END IF;
    v_pw := extensions.crypt(trim(p_password), extensions.gen_salt('bf'));
    SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = v_email;
    IF v_user_id IS NOT NULL THEN
        UPDATE auth.users
           SET encrypted_password = v_pw,
               email_confirmed_at = COALESCE(email_confirmed_at, now()),
               confirmation_token = COALESCE(confirmation_token, ''),
               recovery_token = COALESCE(recovery_token, ''),
               email_change_token_new = COALESCE(email_change_token_new, ''),
               email_change = COALESCE(email_change, ''),
               updated_at = now()
         WHERE id = v_user_id;
        RETURN json_build_object('success', true, 'action', 'updated', 'user_id', v_user_id);
    END IF;
    v_user_id := gen_random_uuid();
    -- Token columns must be '' (not NULL) or Supabase Auth fails to sign the user in
    INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES ('00000000-0000-0000-0000-000000000000'::uuid, v_user_id, 'authenticated', 'authenticated',
            v_email, v_pw, now(), '', '', '', '',
            '{"provider":"email","providers":["email"]}'::jsonb,
            json_build_object('email', v_email, 'email_verified', true)::jsonb, now(), now());
    BEGIN
        INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
        VALUES (gen_random_uuid(), v_user_id,
                json_build_object('sub', v_user_id::text, 'email', v_email)::jsonb,
                'email', v_user_id::text, now(), now(), now())
        ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RETURN json_build_object('success', true, 'action', 'created', 'user_id', v_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public._set_auth_password(text, text) FROM PUBLIC, anon, authenticated;

-- Company Admin: set a password only for users of THEIR company
CREATE OR REPLACE FUNCTION public.admin_set_user_password(target_email text, new_password text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_team_admin() THEN
        RETURN json_build_object('success', false, 'error', 'Only an Admin can set passwords');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.team_users
                    WHERE lower(email) = lower(trim(target_email)) AND company_id = public.current_company_id()) THEN
        RETURN json_build_object('success', false, 'error', 'Add this email as a team member first');
    END IF;
    IF EXISTS (SELECT 1 FROM public.platform_admins WHERE lower(email) = lower(trim(target_email)))
       AND NOT public.is_platform_admin() THEN
        RETURN json_build_object('success', false, 'error', 'This login can only be changed by its owner');
    END IF;
    RETURN public._set_auth_password(target_email, new_password);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_user_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_password(text, text) TO authenticated;

-- 11. "Who am I" for the login screen ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_account()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_tid     text;
    v_active  boolean;
    v_cid     uuid;
    v_name    text;
    v_status  text;
    v_until   date;
    v_max     int;
    v_used    int;
    v_reason  text;
BEGIN
    SELECT t.id, coalesce(t.is_active, true), t.company_id
      INTO v_tid, v_active, v_cid
      FROM public.team_users t WHERE lower(t.email) = v_email LIMIT 1;
    IF v_cid IS NOT NULL THEN
        SELECT c.name, c.status, c.valid_until, c.max_users INTO v_name, v_status, v_until, v_max
          FROM public.companies c WHERE c.id = v_cid;
        SELECT count(*) INTO v_used FROM public.team_users WHERE company_id = v_cid AND coalesce(is_active, true);
    END IF;
    v_reason := CASE
        WHEN v_tid IS NULL THEN 'not_member'
        WHEN NOT v_active THEN 'inactive'
        WHEN v_status <> 'active' THEN 'suspended'
        WHEN v_until IS NOT NULL AND v_until < current_date THEN 'expired'
        ELSE NULL END;
    RETURN json_build_object(
        'email', v_email,
        'is_platform_admin', public.is_platform_admin(),
        'blocked_reason', v_reason,
        'company', CASE WHEN v_cid IS NULL THEN NULL ELSE json_build_object(
            'id', v_cid, 'name', v_name, 'status', v_status, 'valid_until', v_until,
            'max_users', v_max, 'used_users', v_used) END
    );
END;
$$;
REVOKE ALL ON FUNCTION public.my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_account() TO authenticated;

-- 12. Platform owner (Master Admin) functions -----------------------------------------
CREATE OR REPLACE FUNCTION public.platform_list_companies()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    RETURN (
        SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.created_at), '[]'::json)
          FROM (
            SELECT c.id, c.name, c.status, c.max_users, c.valid_until, c.plan, c.notes, c.created_at,
                   (SELECT count(*) FROM public.team_users t WHERE t.company_id = c.id AND coalesce(t.is_active, true)) AS used_users,
                   (SELECT count(*) FROM public.team_users t WHERE t.company_id = c.id) AS total_users,
                   (SELECT coalesce(json_agg(json_build_object(
                               'name', trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')),
                               'email', t.email, 'active', coalesce(t.is_active, true))), '[]'::json)
                      FROM public.team_users t WHERE t.company_id = c.id AND t.role = 'Admin') AS admins
              FROM public.companies c
          ) x
    );
END;
$$;

-- internal: copy one settings table from one company to another (all columns except ids)
CREATE OR REPLACE FUNCTION public._copy_company_rows(p_table text, p_from uuid, p_to uuid, p_where text DEFAULT 'true')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cols text;
BEGIN
    SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = p_table
       AND column_name NOT IN ('id', 'company_id', 'upteams_id', 'created_at', 'updated_at')
       AND is_generated = 'NEVER';
    EXECUTE format('INSERT INTO public.%I (%s, company_id) SELECT %s, $2 FROM public.%I WHERE company_id = $1 AND (%s)',
                   p_table, cols, cols, p_table, p_where) USING p_from, p_to;
END;
$$;
REVOKE ALL ON FUNCTION public._copy_company_rows(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.platform_create_company(
    p_name text, p_max_users int, p_valid_until date,
    p_admin_first text, p_admin_last text, p_admin_email text, p_admin_mobile text, p_admin_password text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_email text := lower(trim(coalesce(p_admin_email, '')));
    v_home  uuid := (SELECT id FROM public.companies ORDER BY created_at LIMIT 1);
    v_new   uuid;
    v_login json;
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF trim(coalesce(p_name, '')) = '' THEN RAISE EXCEPTION 'Company name is required.'; END IF;
    IF coalesce(p_max_users, 0) < 1 THEN RAISE EXCEPTION 'Max users must be at least 1.'; END IF;
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid admin email.'; END IF;
    IF trim(coalesce(p_admin_first, '')) = '' THEN RAISE EXCEPTION 'Admin first name is required.'; END IF;
    IF EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = v_email) THEN
        RAISE EXCEPTION 'This email is already a user in another company.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email)
       AND length(trim(coalesce(p_admin_password, ''))) < 6 THEN
        RAISE EXCEPTION 'Set a password of at least 6 characters for the company admin.';
    END IF;

    INSERT INTO public.companies (name, max_users, valid_until)
    VALUES (trim(p_name), p_max_users, p_valid_until)
    RETURNING id INTO v_new;

    -- company profile (the company fills in the rest under Settings > Company Profile)
    INSERT INTO public.company_settings (company_id, company_name, brand_name, email,
                                         timezone, currency, enabled_modules, dashboard_cards, customer_settings,
                                         quotation_prefix, proforma_prefix, invoice_prefix, order_prefix)
    SELECT v_new, trim(p_name), trim(p_name), v_email,
           s.timezone, s.currency, s.enabled_modules, s.dashboard_cards, s.customer_settings,
           s.quotation_prefix, s.proforma_prefix, s.invoice_prefix, s.order_prefix
      FROM public.company_settings s WHERE s.company_id = v_home
     ORDER BY s.created_at LIMIT 1;
    IF NOT FOUND THEN
        INSERT INTO public.company_settings (company_id, company_name, brand_name, email)
        VALUES (v_new, trim(p_name), trim(p_name), v_email);
    END IF;

    -- starter set-up copied from company #1: roles + permissions, lead stages/sources, basic lists
    IF v_home IS NOT NULL THEN
        PERFORM public._copy_company_rows('roles', v_home, v_new);
        PERFORM public._copy_company_rows('lead_stages', v_home, v_new);
        PERFORM public._copy_company_rows('lead_sources', v_home, v_new);
        PERFORM public._copy_company_rows('settings_lists', v_home, v_new,
                'list_type IN (''order_status'', ''payment_mode'', ''unit'', ''expense_category'', ''product_category'')');
    END IF;

    INSERT INTO public.team_users (id, company_id, user_code, first_name, last_name, mobile, email, role,
                                   reporting_head, designation, is_active)
    VALUES (gen_random_uuid()::text, v_new, '001', trim(p_admin_first), trim(coalesce(p_admin_last, '')),
            trim(coalesce(p_admin_mobile, '')), v_email, 'Admin', '', 'Admin', true);

    IF length(trim(coalesce(p_admin_password, ''))) >= 6 THEN
        v_login := public._set_auth_password(v_email, p_admin_password);
    ELSE
        v_login := json_build_object('success', true, 'action', 'existing login kept');
    END IF;

    RETURN json_build_object('success', true, 'company_id', v_new, 'login', v_login);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_update_company(
    p_id uuid, p_name text, p_max_users int, p_valid_until date, p_status text, p_notes text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF coalesce(p_max_users, 0) < 1 THEN RAISE EXCEPTION 'Max users must be at least 1.'; END IF;
    IF p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'Status must be active or suspended.'; END IF;
    UPDATE public.companies
       SET name = coalesce(nullif(trim(p_name), ''), name),
           max_users = p_max_users,
           valid_until = p_valid_until,
           status = p_status,
           notes = coalesce(p_notes, notes),
           updated_at = now()
     WHERE id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Company not found.'; END IF;
    RETURN json_build_object('success', true);
END;
$$;

-- Platform owner: reset any company user's password (e.g. a Company Admin who forgot it)
CREATE OR REPLACE FUNCTION public.platform_set_user_password(p_email text, p_password text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = lower(trim(p_email))) THEN
        RETURN json_build_object('success', false, 'error', 'No company user has this email');
    END IF;
    RETURN public._set_auth_password(p_email, p_password);
END;
$$;

-- Platform owner: add another Admin to a company (e.g. the original admin left)
CREATE OR REPLACE FUNCTION public.platform_add_company_admin(
    p_company uuid, p_first text, p_last text, p_email text, p_mobile text, p_password text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_email text := lower(trim(coalesce(p_email, '')));
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company) THEN RAISE EXCEPTION 'Company not found.'; END IF;
    IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email.'; END IF;
    IF EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = v_email) THEN
        RAISE EXCEPTION 'This email is already a user.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email)
       AND length(trim(coalesce(p_password, ''))) < 6 THEN
        RAISE EXCEPTION 'Set a password of at least 6 characters.';
    END IF;
    INSERT INTO public.team_users (id, company_id, user_code, first_name, last_name, mobile, email, role,
                                   reporting_head, designation, is_active)
    VALUES (gen_random_uuid()::text, p_company, '', trim(coalesce(p_first, '')), trim(coalesce(p_last, '')),
            trim(coalesce(p_mobile, '')), v_email, 'Admin', '', 'Admin', true);
    IF length(trim(coalesce(p_password, ''))) >= 6 THEN
        PERFORM public._set_auth_password(v_email, p_password);
    END IF;
    RETURN json_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_list_companies() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_create_company(text, int, date, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_update_company(uuid, text, int, date, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_user_password(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_add_company_admin(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_list_companies() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_create_company(text, int, date, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_update_company(uuid, text, int, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_user_password(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_add_company_admin(uuid, text, text, text, text, text) TO authenticated;

-- 13. Files: a company can only change / delete its own uploads; backup lists own files ----
CREATE OR REPLACE FUNCTION public.storage_owner_company(p_owner uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
    SELECT coalesce(
        (SELECT t.company_id FROM auth.users u
           JOIN public.team_users t ON lower(t.email) = lower(u.email)
          WHERE u.id = p_owner LIMIT 1),
        (SELECT id FROM public.companies ORDER BY created_at LIMIT 1));   -- migrated / unknown -> company #1
$$;
REVOKE ALL ON FUNCTION public.storage_owner_company(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_owner_company(uuid) TO authenticated;

DROP POLICY IF EXISTS "crm-files team update" ON storage.objects;
DROP POLICY IF EXISTS "crm-files team delete" ON storage.objects;
CREATE POLICY "crm-files team update" ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'crm-files' AND public.is_team_member()
           AND public.storage_owner_company(owner) = public.current_company_id());
CREATE POLICY "crm-files team delete" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'crm-files' AND public.is_team_member()
           AND public.storage_owner_company(owner) = public.current_company_id());

CREATE OR REPLACE FUNCTION public.backup_catalog()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, storage AS $$
BEGIN
    IF NOT public.is_team_admin() THEN
        RAISE EXCEPTION 'Only an Admin can download a full backup.';
    END IF;
    RETURN jsonb_build_object(
        'tables', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('name', c.relname, 'rows', c.reltuples::bigint) ORDER BY c.relname), '[]'::jsonb)
              FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
               AND c.relname NOT IN ('companies', 'platform_admins')
        ),
        'files', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'bucket', o.bucket_id, 'name', o.name,
                       'size', COALESCE((o.metadata ->> 'size')::bigint, 0),
                       'updated_at', o.updated_at) ORDER BY o.bucket_id, o.name), '[]'::jsonb)
              FROM storage.objects o
             WHERE o.name IS NOT NULL AND right(o.name, 1) <> '/'
               AND o.name NOT LIKE '%.emptyFolderPlaceholder'
               AND public.storage_owner_company(o.owner) = public.current_company_id()
        ),
        'generated_at', now()
    );
END
$$;

NOTIFY pgrst, 'reload schema';
