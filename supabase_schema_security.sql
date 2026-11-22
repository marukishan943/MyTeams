-- ==============================================================================
-- MYTEAMS SECURITY LOCKDOWN
-- * CRM data is readable/writable ONLY by signed-in users whose email is an
--   active row in public.team_users (anon key alone gets nothing).
-- * Only Admins can manage team_users and set login passwords.
-- * Plaintext passwords are never stored in team_users.
-- Safe to re-run.
-- ==============================================================================

-- 1. Membership helpers (SECURITY DEFINER so policies can read team_users) -----
CREATE OR REPLACE FUNCTION public.is_team_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.team_users t
        WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
          AND coalesce(t.is_active, true)
    );
$$;

CREATE OR REPLACE FUNCTION public.is_team_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.team_users t
        WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
          AND coalesce(t.is_active, true)
          AND t.role = 'Admin'
    );
$$;

REVOKE ALL ON FUNCTION public.is_team_member() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_team_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_team_member() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_team_admin() TO authenticated;

-- 2. Replace every open "Allow all" policy with team-member policies ----------
DO $$
DECLARE
    t TEXT;
    p RECORD;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'leads','lead_notes','lead_visits','lead_tasks','task_logs','lead_orders','order_payments',
        'customers','customer_notes','lead_stages','lead_sources','lead_campaigns','customer_categories',
        'custom_fields','inventory','expenses','message_templates','company_settings','company_offices','roles'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
        END LOOP;
        EXECUTE format(
            'CREATE POLICY "team members" ON public.%I FOR ALL TO authenticated USING (public.is_team_member()) WITH CHECK (public.is_team_member())',
            t);
    END LOOP;
END $$;

-- team_users: members can read; only admins add/remove; admins or the user themself can update
ALTER TABLE public.team_users ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE p RECORD;
BEGIN
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'team_users' LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.team_users', p.policyname);
    END LOOP;
END $$;
CREATE POLICY "team read" ON public.team_users FOR SELECT TO authenticated USING (public.is_team_member());
CREATE POLICY "admin insert" ON public.team_users FOR INSERT TO authenticated WITH CHECK (public.is_team_admin());
CREATE POLICY "admin delete" ON public.team_users FOR DELETE TO authenticated USING (public.is_team_admin());
CREATE POLICY "admin or self update" ON public.team_users FOR UPDATE TO authenticated
    USING (public.is_team_admin() OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
    WITH CHECK (public.is_team_admin() OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- A non-admin must not be able to promote themselves
CREATE OR REPLACE FUNCTION public.protect_team_user_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    NEW.password := '';  -- never store plaintext passwords
    IF TG_OP = 'UPDATE' AND NOT public.is_team_admin() AND auth.uid() IS NOT NULL THEN
        NEW.role := OLD.role;
        NEW.is_active := OLD.is_active;
        NEW.email := OLD.email;
        NEW.permissions := OLD.permissions;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_team_user_fields ON public.team_users;
CREATE TRIGGER trg_protect_team_user_fields BEFORE INSERT OR UPDATE ON public.team_users
    FOR EACH ROW EXECUTE FUNCTION public.protect_team_user_fields();

-- 3. Wipe plaintext passwords (logins keep working: Supabase Auth stores a bcrypt hash)
UPDATE public.team_users SET password = '' WHERE coalesce(password, '') <> '';

-- 4. Password management: admins only, and only for emails that are team members
CREATE OR REPLACE FUNCTION public.admin_set_user_password(target_email text, new_password text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_user_id uuid;
    v_encrypted_pw text;
BEGIN
    IF NOT public.is_team_admin() THEN
        RETURN json_build_object('success', false, 'error', 'Only an Admin can set passwords');
    END IF;
    IF target_email IS NULL OR trim(target_email) = '' OR new_password IS NULL OR length(trim(new_password)) < 6 THEN
        RETURN json_build_object('success', false, 'error', 'Email and a password of at least 6 characters are required');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = lower(trim(target_email))) THEN
        RETURN json_build_object('success', false, 'error', 'Add this email as a team member first');
    END IF;

    v_encrypted_pw := extensions.crypt(trim(new_password), extensions.gen_salt('bf'));
    SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = lower(trim(target_email));

    IF v_user_id IS NOT NULL THEN
        UPDATE auth.users
           SET encrypted_password = v_encrypted_pw,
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
            lower(trim(target_email)), v_encrypted_pw, now(),
            '', '', '', '',
            '{"provider":"email","providers":["email"]}'::jsonb,
            json_build_object('email', lower(trim(target_email)), 'email_verified', true)::jsonb, now(), now());
    BEGIN
        INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
        VALUES (gen_random_uuid(), v_user_id,
                json_build_object('sub', v_user_id::text, 'email', lower(trim(target_email)))::jsonb,
                'email', v_user_id::text, now(), now(), now())
        ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RETURN json_build_object('success', true, 'action', 'created', 'user_id', v_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_user_password(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_password(text, text) TO authenticated;

-- Numbering helper must not be callable anonymously
REVOKE ALL ON FUNCTION public.next_lead_number() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_lead_number() TO authenticated;

-- 5. File storage: anyone with the link can view; only team members can upload/change
DROP POLICY IF EXISTS "crm-files anon upload" ON storage.objects;
DROP POLICY IF EXISTS "crm-files team upload" ON storage.objects;
DROP POLICY IF EXISTS "crm-files team update" ON storage.objects;
DROP POLICY IF EXISTS "crm-files team delete" ON storage.objects;
CREATE POLICY "crm-files team upload" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'crm-files' AND public.is_team_member());
CREATE POLICY "crm-files team update" ON storage.objects FOR UPDATE TO authenticated
    USING (bucket_id = 'crm-files' AND public.is_team_member());
CREATE POLICY "crm-files team delete" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'crm-files' AND public.is_team_member());

-- 6. Second Admin (UpTeams admin email). Its login password is set by the owner in
--    Supabase > Authentication, or by an Admin from Settings > Users.
INSERT INTO public.team_users (id, user_code, first_name, last_name, mobile, email, role, reporting_head, designation, is_active)
SELECT 'u-007', 'U007', 'IV SQUARE', 'ADMIN', '', 'ivsquarestructure@gmail.com', 'Admin', 'ADMIN ADMIN', 'Admin', true
WHERE NOT EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = 'ivsquarestructure@gmail.com');

NOTIFY pgrst, 'reload schema';
