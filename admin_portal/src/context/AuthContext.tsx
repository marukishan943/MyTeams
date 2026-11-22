import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, rememberMe, authRedirect, cleanAuthUrl, RESET_PATH } from '../lib/supabase';
import type { UserProfile } from '../types/crm';

type Result = { success: boolean; error?: string };

interface AuthContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, pass: string, remember?: boolean) => Promise<Result>;
  logout: () => Promise<void>;
  /** re-reads company / seat usage (after adding or deactivating users) */
  refreshAccount: () => Promise<void>;
  /** opened from a reset email: show "Set new password" instead of the app */
  recoveryMode: boolean;
  /** recovery link opened but no valid session (expired / already used) */
  recoveryInvalid: boolean;
  /** one-time message for the login page (e.g. "Password updated") */
  notice: { type: 'success' | 'error'; text: string } | null;
  clearNotice: () => void;
  requestPasswordReset: (email: string) => Promise<Result>;
  completePasswordReset: (newPassword: string) => Promise<Result>;
  cancelPasswordReset: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  login: async () => ({ success: false }),
  logout: async () => {},
  refreshAccount: async () => {},
  recoveryMode: false,
  recoveryInvalid: false,
  notice: null,
  clearNotice: () => {},
  requestPasswordReset: async () => ({ success: false }),
  completePasswordReset: async () => ({ success: false }),
  cancelPasswordReset: async () => {},
});

/** Supabase messages → plain words for the forgot / reset password screens */
function friendlyAuthError(message: string): string {
  const m = message || '';
  const wait = m.match(/after (\d+) seconds?/i);
  if (wait) return `Please wait ${wait[1]} seconds before requesting another reset link.`;
  if (/rate limit|too many/i.test(m)) return 'Too many reset requests. Please try again in a few minutes.';
  if (/same.*password|different from the old/i.test(m)) return 'The new password must be different from your current password.';
  if (/at least \d+ characters|password.*short/i.test(m)) return m;
  if (/weak|pwned|leaked/i.test(m)) return 'This password is too easy to guess. Please choose a stronger one.';
  if (/session|jwt|expired|missing/i.test(m)) return 'This password reset link has expired. Please request a new one.';
  if (/fetch|network/i.test(m)) return 'Could not reach the server. Check your internet connection and try again.';
  return m || 'Something went wrong. Please try again.';
}

interface MyAccount {
  email: string;
  is_platform_admin: boolean;
  blocked_reason: 'not_member' | 'inactive' | 'suspended' | 'expired' | null;
  /** expired / suspended company, caller is its active Admin: may open Billing to renew */
  billing_access?: boolean;
  company: { id: string; name: string; status: string; valid_until: string | null; max_users: number; used_users: number } | null;
}

const BLOCKED_MESSAGES: Record<string, string> = {
  not_member: 'This account is not an active team member. Ask your administrator to add you in Settings > Users.',
  inactive: 'Your account has been deactivated. Contact your company admin.',
  suspended: "Your company's account is not active. Contact your company admin.",
  expired: "Your company's subscription has expired. Contact your company admin to renew.",
};

/** UI preferences that are safe to keep when a different company signs in on this browser */
const KEEP_KEYS = new Set(['myteams_sales_cols', 'myteams_users_visible_columns']);

/**
 * Cached CRM data from another company - or another user of the same company (a staff member must
 * never see an admin's cached expenses on a shared PC) - must never show up for this login.
 */
function clearOtherCompanyCache(companyId: string, email = '') {
  try {
    const owner = `${companyId}|${email.toLowerCase()}`;
    if (localStorage.getItem('myteams_cache_owner') === owner) return;
    Object.keys(localStorage)
      .filter((k) => k.startsWith('myteams_') && !KEEP_KEYS.has(k))
      .forEach((k) => localStorage.removeItem(k));
    localStorage.setItem('myteams_company_id', companyId);
    localStorage.setItem('myteams_cache_owner', owner);
  } catch (_) {
    /* storage blocked: nothing cached either */
  }
}

/**
 * Access requires a Supabase Auth session AND (an active row in team_users of an active company,
 * or a platform_admins entry). The database enforces the same rule through RLS.
 */
async function loadProfile(session: Session): Promise<{ profile: UserProfile | null; error?: string }> {
  const email = (session.user.email || '').toLowerCase();
  if (!email) return { profile: null, error: BLOCKED_MESSAGES.not_member };

  const { data: acc, error: accErr } = await supabase.rpc('my_account');
  if (accErr || !acc) return { profile: null, error: accErr?.message || BLOCKED_MESSAGES.not_member };
  const account = acc as MyAccount;

  if (account.blocked_reason) {
    // platform owner without a company of their own -> Companies console only
    if (account.is_platform_admin && account.blocked_reason === 'not_member') {
      return {
        profile: {
          id: session.user.id,
          email,
          name: (session.user.user_metadata?.full_name as string) || email,
          role: 'admin',
          role_name: 'Platform Owner',
          company: 'MyTeams Platform',
          is_platform_admin: true,
          platform_only: true,
        },
      };
    }
    // company expired or suspended: its Admin may still sign in, to Billing only, to renew
    if (account.billing_access && account.company && (account.blocked_reason === 'expired' || account.blocked_reason === 'suspended')) {
      clearOtherCompanyCache(account.company.id, email);
      return {
        profile: {
          id: session.user.id,
          email,
          name: (session.user.user_metadata?.full_name as string) || email,
          role: 'admin',
          role_name: 'Admin',
          company: account.company.name,
          company_id: account.company.id,
          is_platform_admin: account.is_platform_admin,
          seats: { used: account.company.used_users, max: account.company.max_users },
          valid_until: account.company.valid_until,
          billing_only: true,
          blocked_reason: account.blocked_reason,
        },
      };
    }
    return { profile: null, error: BLOCKED_MESSAGES[account.blocked_reason] || BLOCKED_MESSAGES.not_member };
  }

  const { data, error } = await supabase
    .from('team_users')
    .select('id,first_name,last_name,email,role,is_active')
    .ilike('email', email)
    .maybeSingle();
  if (error || !data || data.is_active === false || !account.company) {
    return { profile: null, error: BLOCKED_MESSAGES.not_member };
  }
  clearOtherCompanyCache(account.company.id, email);
  // not trimmed on purpose: must match how the database judges the role (t.role = 'Admin')
  const roleName = String(data.role || 'Staff');
  const role = roleName.toLowerCase();
  return {
    profile: {
      id: session.user.id,
      email,
      name: `${data.first_name || ''} ${data.last_name || ''}`.trim() || email,
      role: role === 'admin' ? 'admin' : role === 'manager' ? 'manager' : 'staff',
      role_name: roleName,
      company: account.company.name,
      company_id: account.company.id,
      is_platform_admin: account.is_platform_admin,
      seats: { used: account.company.used_users, max: account.company.max_users },
      valid_until: account.company.valid_until,
    },
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Forgot password: the reset email brings the user back with ?mode=reset (+ token or error)
  const [recoveryMode, setRecoveryMode] = useState<boolean>(authRedirect.isReset && !authRedirect.error);
  const [recoveryInvalid, setRecoveryInvalid] = useState(false);
  const recoveryRef = useRef(recoveryMode);
  const [notice, setNotice] = useState<AuthContextType['notice']>(() =>
    authRedirect.error ? { type: 'error', text: authRedirect.error } : null
  );
  useEffect(() => {
    if (authRedirect.error) cleanAuthUrl();
  }, []);

  const applySession = useCallback(async (session: Session | null) => {
    if (recoveryRef.current) {
      // a reset link signs the user in only to set a new password: don't open the app
      if (!session) setRecoveryInvalid(true);
      setUser(null);
      return;
    }
    if (!session) {
      setUser(null);
      return;
    }
    const { profile } = await loadProfile(session);
    if (!profile) {
      await supabase.auth.signOut();
      setUser(null);
      return;
    }
    setUser(profile);
  }, []);

  useEffect(() => {
    // Old builds cached a fake admin session here — never trust it.
    localStorage.removeItem('myteams_admin_user');

    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      await applySession(data.session);
      if (active) setIsLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') setUser(null);
      if (event === 'TOKEN_REFRESHED' && !session) setUser(null);
      if (event === 'PASSWORD_RECOVERY') {
        recoveryRef.current = true;
        setRecoveryMode(true);
        setRecoveryInvalid(false);
        setUser(null);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [applySession]);

  const login = async (email: string, pass: string, remember = true) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !pass) {
      return { success: false, error: 'Please enter both email and password.' };
    }
    // must be set before signing in: decides where the new session is stored
    rememberMe.set(remember);
    rememberMe.setEmail(remember ? cleanEmail : null);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password: pass });
      if (error || !data?.session) {
        return { success: false, error: 'Invalid email or password. Please enter correct credentials.' };
      }
      const { profile, error: blocked } = await loadProfile(data.session);
      if (!profile) {
        await supabase.auth.signOut();
        return { success: false, error: blocked || BLOCKED_MESSAGES.not_member };
      }
      setNotice(null);
      setUser(profile);
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Login failed' };
    }
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  const refreshAccount = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const { profile } = await loadProfile(data.session);
    if (profile) setUser(profile);
  }, []);

  /** Step 1: email a one-time reset link. Same answer whether or not the email exists. */
  const requestPasswordReset = async (email: string): Promise<Result> => {
    const clean = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) return { success: false, error: 'Please enter a valid email address.' };
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(clean, {
        redirectTo: `${window.location.origin}${RESET_PATH}`,
      });
      if (error) return { success: false, error: friendlyAuthError(error.message) };
      return { success: true };
    } catch (e) {
      return { success: false, error: friendlyAuthError(e instanceof Error ? e.message : String(e)) };
    }
  };

  const leaveRecovery = () => {
    recoveryRef.current = false;
    setRecoveryMode(false);
    setRecoveryInvalid(false);
    cleanAuthUrl();
  };

  /** Step 2 (from the email link): save the new password, then sign out everywhere. */
  const completePasswordReset = async (newPassword: string): Promise<Result> => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setRecoveryInvalid(true);
        return { success: false, error: 'This password reset link has expired. Please request a new one.' };
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) return { success: false, error: friendlyAuthError(error.message) };
      // old sessions on other devices end too; the user signs in fresh with the new password
      await supabase.auth.signOut({ scope: 'global' }).catch(() => supabase.auth.signOut({ scope: 'local' }));
      leaveRecovery();
      setUser(null);
      setNotice({ type: 'success', text: 'Your password has been changed. Please sign in with your new password.' });
      return { success: true };
    } catch (e) {
      return { success: false, error: friendlyAuthError(e instanceof Error ? e.message : String(e)) };
    }
  };

  const cancelPasswordReset = async () => {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    leaveRecovery();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        logout,
        refreshAccount,
        recoveryMode,
        recoveryInvalid,
        notice,
        clearNotice: () => setNotice(null),
        requestPasswordReset,
        completePasswordReset,
        cancelPasswordReset,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);
