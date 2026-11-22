import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://tfmxyzrjvezfxurkkyhf.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmbXh5enJqdmV6Znh1cmtreWhmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM4NjExMTUsImV4cCI6MjA5OTQzNzExNX0.gaiWZwvoNvacRUH1em_lK9XLijoy9ImHNeM87P03YjU';

/* ── "Remember me" ───────────────────────────────────────────────────────────
 * On  → the login session is kept in localStorage: still signed in after closing the browser.
 * Off → the session is kept in sessionStorage: signed out when the browser (tab) is closed.
 * Keys deliberately do not start with "myteams_" (that cache is cleared when the company changes).
 */
const REMEMBER_KEY = 'mt-remember-me';
const REMEMBER_EMAIL_KEY = 'mt-remember-email';

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export const rememberMe = {
  /** last choice on this browser (on by default, like before this option existed) */
  get: (): boolean => safe(() => localStorage.getItem(REMEMBER_KEY) !== '0', true),
  set: (on: boolean) => safe(() => localStorage.setItem(REMEMBER_KEY, on ? '1' : '0'), undefined),
  /** email to pre-fill on the login page (only kept while Remember me is on) */
  email: (): string => safe(() => localStorage.getItem(REMEMBER_EMAIL_KEY) || '', ''),
  setEmail: (email: string | null) =>
    safe(() => (email ? localStorage.setItem(REMEMBER_EMAIL_KEY, email) : localStorage.removeItem(REMEMBER_EMAIL_KEY)), undefined),
};

/* ── Forgot password ─────────────────────────────────────────────────────────
 * The reset email links back to  <site>/?mode=reset . Supabase adds the one-time recovery token
 * (or an error such as "link expired") to the URL. Read it here, before the client consumes it.
 */
export const RESET_PATH = '/?mode=reset';

function readAuthRedirect() {
  try {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const get = (k: string) => hash.get(k) || url.searchParams.get(k);
    const errorCode = get('error_code') || get('error');
    const isReset = url.searchParams.get('mode') === 'reset' || get('type') === 'recovery';
    return {
      isReset,
      error: errorCode
        ? errorCode === 'otp_expired' || /expired|invalid/i.test(get('error_description') || '')
          ? 'This password reset link is invalid or has expired. Please request a new one.'
          : (get('error_description') || 'The link could not be used.').replace(/\+/g, ' ')
        : '',
    };
  } catch {
    return { isReset: false, error: '' };
  }
}
export const authRedirect = readAuthRedirect();

/** Removes ?mode=reset and any token / error left in the address bar. */
export function cleanAuthUrl() {
  try {
    window.history.replaceState(null, '', window.location.pathname);
  } catch {
    /* ignore */
  }
}

/** Session storage that follows the Remember me choice. Reads both so an existing login keeps working. */
const authStorage = {
  getItem: (key: string) => safe(() => localStorage.getItem(key) ?? sessionStorage.getItem(key), null),
  setItem: (key: string, value: string) =>
    safe(() => {
      if (rememberMe.get()) {
        localStorage.setItem(key, value);
        sessionStorage.removeItem(key);
      } else {
        sessionStorage.setItem(key, value);
        localStorage.removeItem(key);
      }
    }, undefined),
  removeItem: (key: string) =>
    safe(() => {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }, undefined),
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storage: authStorage, persistSession: true, autoRefreshToken: true },
});
