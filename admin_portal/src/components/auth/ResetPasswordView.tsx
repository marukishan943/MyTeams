import React, { useState } from 'react';
import { Lock, Eye, EyeOff, Check, X, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, AuthMessage, authInputCls, authButtonCls, authLinkCls } from './AuthShell';

/* Opened from the "Reset password" email: the user is signed in only for this step. */

export const MIN_PASSWORD = 6;

const rules = (p: string) => [
  { ok: p.length >= MIN_PASSWORD, text: `At least ${MIN_PASSWORD} characters` },
  { ok: /[A-Za-z]/.test(p) && /\d/.test(p), text: 'Letters and numbers (recommended)', optional: true },
];

export const ResetPasswordView: React.FC = () => {
  const { recoveryInvalid, completePasswordReset, cancelPasswordReset } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const checks = rules(password);
  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD) return setError(`The password must be at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const res = await completePasswordReset(password);
      if (!res.success) setError(res.error || 'Could not change the password.');
      // on success the login page opens with a "password changed" message
    } finally {
      setBusy(false);
    }
  };

  if (recoveryInvalid) {
    return (
      <AuthShell title="Link expired" subtitle="This password reset link can no longer be used.">
        <AuthMessage type="error">
          The link is invalid, has expired, or was already used. Please request a new one from the sign-in page.
        </AuthMessage>
        <button type="button" onClick={cancelPasswordReset} className={authButtonCls}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to sign in
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set a new password" subtitle="Choose a new password for your MyTeams login (web and mobile app).">
      {error && <AuthMessage type="error">{error}</AuthMessage>}
      <form onSubmit={submit} className="space-y-4">
        {/* hidden username helps password managers save the new password */}
        <input type="text" autoComplete="username" className="hidden" readOnly tabIndex={-1} aria-hidden="true" />
        <div>
          <label htmlFor="new-password" className="block text-xs font-semibold text-gray-700 mb-1">
            New password
          </label>
          <div className="relative rounded-lg shadow-2xs">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
              <Lock className="h-4 w-4" />
            </div>
            <input
              id="new-password"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${authInputCls} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
              aria-label={show ? 'Hide password' : 'Show password'}
            >
              {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <ul className="mt-2 space-y-1">
            {checks.map((c) => (
              <li key={c.text} className={`flex items-center gap-1.5 text-[11px] ${c.ok ? 'text-emerald-700' : 'text-gray-500'}`}>
                {c.ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5 text-gray-300" />}
                {c.text}
              </li>
            ))}
          </ul>
        </div>

        <div>
          <label htmlFor="confirm-password" className="block text-xs font-semibold text-gray-700 mb-1">
            Confirm new password
          </label>
          <div className="relative rounded-lg shadow-2xs">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
              <Lock className="h-4 w-4" />
            </div>
            <input
              id="confirm-password"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={`${authInputCls} ${mismatch ? 'border-rose-400 focus:ring-rose-400 focus:border-rose-400' : ''}`}
            />
          </div>
          {mismatch && <p className="text-[11px] text-rose-600 mt-1">The passwords do not match.</p>}
        </div>

        <button type="submit" disabled={busy || password.length < MIN_PASSWORD || password !== confirm} className={authButtonCls}>
          {busy ? 'Saving…' : 'Save New Password'}
        </button>
        <p className="text-[11px] text-gray-500 text-center">
          After saving, you will be signed out of all devices and can sign in with the new password.
        </p>
        <div className="text-center">
          <button type="button" onClick={cancelPasswordReset} className={`${authLinkCls} inline-flex items-center gap-1`}>
            <ArrowLeft className="w-3.5 h-3.5" /> Cancel and go to sign in
          </button>
        </div>
      </form>
    </AuthShell>
  );
};
