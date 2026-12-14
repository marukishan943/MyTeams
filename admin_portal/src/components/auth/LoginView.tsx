import React, { useEffect, useState } from 'react';
import { Lock, Mail, ArrowRight, ArrowLeft, Eye, EyeOff, MailCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { rememberMe } from '../../lib/supabase';
import { AuthShell, AuthMessage, authInputCls, authButtonCls, authLinkCls } from './AuthShell';

type Mode = 'signin' | 'forgot' | 'sent';
const RESEND_SECONDS = 60;

export const LoginView: React.FC = () => {
  const { login, notice, clearNotice, requestPasswordReset } = useAuth();
  const [mode, setMode] = useState<Mode>('signin');
  const [remember, setRemember] = useState<boolean>(() => rememberMe.get());
  const [email, setEmail] = useState(() => (rememberMe.get() ? rememberMe.email() : ''));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const go = (m: Mode) => {
    setErrorMessage('');
    clearNotice();
    setMode(m);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      setErrorMessage('Please enter both email and password.');
      return;
    }
    setIsLoading(true);
    setErrorMessage('');
    try {
      const res = await login(email, password, remember);
      if (!res.success) setErrorMessage(res.error || 'Invalid email or password. Please enter correct credentials.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const sendResetLink = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (cooldown > 0) return;
    setIsLoading(true);
    setErrorMessage('');
    try {
      const res = await requestPasswordReset(resetEmail);
      if (!res.success) {
        setErrorMessage(res.error || 'Could not send the reset link.');
        return;
      }
      setResetEmail(resetEmail.trim().toLowerCase());
      setCooldown(RESEND_SECONDS);
      setMode('sent');
    } finally {
      setIsLoading(false);
    }
  };

  /* ── Forgot password: ask for the email ── */
  if (mode === 'forgot') {
    return (
      <AuthShell title="Forgot your password?" subtitle="Enter your login email and we'll send you a link to set a new password.">
        {errorMessage && <AuthMessage type="error">{errorMessage}</AuthMessage>}
        <form onSubmit={sendResetLink} className="space-y-4" noValidate>
          <div>
            <label htmlFor="reset-email" className="block text-xs font-semibold text-gray-700 mb-1">
              Email Address
            </label>
            <div className="relative rounded-lg shadow-2xs">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <Mail className="h-4 w-4" />
              </div>
              <input
                id="reset-email"
                type="email"
                autoComplete="username"
                autoFocus
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="you@company.com"
                className={authInputCls}
              />
            </div>
          </div>
          <button type="submit" disabled={isLoading || cooldown > 0} className={authButtonCls}>
            {isLoading ? 'Sending…' : cooldown > 0 ? `Send again in ${cooldown}s` : 'Send Reset Link'}
          </button>
          <div className="text-center">
            <button type="button" onClick={() => go('signin')} className={`${authLinkCls} inline-flex items-center gap-1`}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
            </button>
          </div>
        </form>
      </AuthShell>
    );
  }

  /* ── Forgot password: link sent ── */
  if (mode === 'sent') {
    return (
      <AuthShell title="Check your email" subtitle="Follow the link in the email to set a new password.">
        {errorMessage && <AuthMessage type="error">{errorMessage}</AuthMessage>}
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
            <MailCheck className="w-6 h-6 text-emerald-600" />
          </div>
          <p className="text-sm text-gray-700">
            If <b className="break-all">{resetEmail}</b> belongs to a MyTeams account, a password reset link is on its way.
          </p>
          <ul className="text-xs text-gray-500 text-left list-disc pl-5 space-y-1 self-stretch">
            <li>The link works once and expires after 1 hour.</li>
            <li>Open it on this device and browser for the smoothest experience.</li>
            <li>Not in your inbox after a few minutes? Check the Spam or Promotions folder.</li>
          </ul>
          <button type="button" onClick={() => sendResetLink()} disabled={isLoading || cooldown > 0} className={`${authButtonCls} mt-2`}>
            {isLoading ? 'Sending…' : cooldown > 0 ? `Resend link in ${cooldown}s` : 'Resend Link'}
          </button>
          <div className="flex justify-between w-full pt-1">
            <button type="button" onClick={() => go('forgot')} className={authLinkCls}>
              Use a different email
            </button>
            <button type="button" onClick={() => go('signin')} className={`${authLinkCls} inline-flex items-center gap-1`}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
            </button>
          </div>
        </div>
      </AuthShell>
    );
  }

  /* ── Sign in ── */
  return (
    <AuthShell title="Admin Authentication" subtitle="Sign in to manage Leads, Customers, and Sales orders.">
      {notice && <AuthMessage type={notice.type}>{notice.text}</AuthMessage>}
      {errorMessage && <AuthMessage type="error">{errorMessage}</AuthMessage>}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="login-email" className="block text-xs font-semibold text-gray-700 mb-1">
            Email Address
          </label>
          <div className="relative rounded-lg shadow-2xs">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
              <Mail className="h-4 w-4" />
            </div>
            <input
              id="login-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className={authInputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="login-password" className="block text-xs font-semibold text-gray-700 mb-1">
            Password
          </label>
          <div className="relative rounded-lg shadow-2xs">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
              <Lock className="h-4 w-4" />
            </div>
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={`${authInputCls} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
              title={showPassword ? 'Hide password' : 'Show password'}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {/* below the password box (not above it) */}
          <div className="flex justify-end mt-1.5">
            <button
              type="button"
              onClick={() => {
                setResetEmail(email.trim());
                go('forgot');
              }}
              className={authLinkCls}
            >
              Forgot password?
            </button>
          </div>
        </div>

        <label className="flex items-start gap-2 cursor-pointer select-none" title="On a shared or public computer, leave this off">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-[#3949ab] cursor-pointer"
          />
          <span className="text-xs text-gray-700">
            <span className="font-semibold">Remember me</span>
            <span className="block text-[11px] text-gray-500">
              {remember
                ? 'Stay signed in on this device, even after closing the browser.'
                : 'You will be signed out when you close the browser.'}
            </span>
          </span>
        </label>

        <button type="submit" disabled={isLoading} className={`${authButtonCls} mt-2`}>
          {isLoading ? (
            <span>Signing in...</span>
          ) : (
            <>
              <span>Sign In</span>
              <ArrowRight className="ml-2 w-4 h-4" />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
};
