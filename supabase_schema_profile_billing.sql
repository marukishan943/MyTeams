-- ==============================================================================
-- MYTEAMS: change own email (Settings > My Profile) + bill signature/stamp
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
-- ==============================================================================

-- 1. Signature / stamp printed above "Authorized Signatory" on PFI & Invoice
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS signature_url TEXT DEFAULT '';

-- 2. team_users.email may only change through change_my_email() (or by an Admin)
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
    RETURN NEW;
END;
$$;

-- 3. Signed-in team member changes their own login email.
--    Updates Supabase Auth and team_users together so the user never loses access.
CREATE OR REPLACE FUNCTION public.change_my_email(new_email text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_old text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_new text := lower(trim(coalesce(new_email, '')));
BEGIN
    IF v_uid IS NULL OR NOT public.is_team_member() THEN
        RETURN json_build_object('success', false, 'error', 'Please sign in again.');
    END IF;
    IF v_new !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
        RETURN json_build_object('success', false, 'error', 'Please enter a valid email address.');
    END IF;
    IF v_new = v_old THEN
        RETURN json_build_object('success', false, 'error', 'This is already your email.');
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_new AND id <> v_uid)
       OR EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = v_new) THEN
        RETURN json_build_object('success', false, 'error', 'This email is already used by another user.');
    END IF;

    UPDATE auth.users
       SET email = v_new,
           email_change = '',
           email_change_token_new = '',
           raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('email', v_new),
           updated_at = now()
     WHERE id = v_uid;

    UPDATE auth.identities
       SET identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', v_new),
           updated_at = now()
     WHERE user_id = v_uid AND provider = 'email';

    PERFORM set_config('myteams.email_change', 'on', true);
    UPDATE public.team_users SET email = v_new WHERE lower(email) = v_old;
    PERFORM set_config('myteams.email_change', '', true);

    RETURN json_build_object('success', true, 'email', v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.change_my_email(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_my_email(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
