-- ==============================================================================
-- MYTEAMS: restore the deleted Admin (marukishan67@gmail.com)
-- Deleting a user in Settings > Users removes only the team_users row; the login
-- (Supabase Auth user + password) is still there. This puts the row back as Admin.
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
-- Name taken from the Google sign-in on that login (Kishan Maru).
-- ==============================================================================

-- 1. Put the team member back (or re-activate it and make it Admin if it exists)
INSERT INTO public.team_users (id, user_code, first_name, last_name, mobile, email, role, reporting_head, designation, is_active)
SELECT gen_random_uuid(), 'U001', 'Kishan', 'Maru', '', 'marukishan67@gmail.com', 'Admin', '', 'Admin', true
WHERE NOT EXISTS (SELECT 1 FROM public.team_users WHERE lower(email) = 'marukishan67@gmail.com');

UPDATE public.team_users
   SET role = 'Admin', is_active = true
 WHERE lower(email) = 'marukishan67@gmail.com';

-- 2. Make sure the login is confirmed and usable (password is NOT changed)
UPDATE auth.users
   SET email_confirmed_at = coalesce(email_confirmed_at, now()),
       confirmation_token = coalesce(confirmation_token, ''),
       recovery_token = coalesce(recovery_token, ''),
       email_change_token_new = coalesce(email_change_token_new, ''),
       email_change = coalesce(email_change, ''),
       banned_until = NULL
 WHERE lower(email) = 'marukishan67@gmail.com';

-- 3. Result: one row each = fixed. If "login_exists" is false, see the note in chat.
SELECT t.first_name, t.last_name, t.email, t.role, t.is_active,
       EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = 'marukishan67@gmail.com') AS login_exists
  FROM public.team_users t
 WHERE lower(t.email) = 'marukishan67@gmail.com';
