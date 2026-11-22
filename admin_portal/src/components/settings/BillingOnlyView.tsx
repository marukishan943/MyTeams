import React from 'react';
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BillingPanel } from './BillingPanel';
import { fmtDay } from '../../services/billingService';

/* Company expired / suspended: its Admin sees only Billing until the renewal is approved. */
export const BillingOnlyView: React.FC = () => {
  const { user, logout, refreshAccount } = useAuth();
  const expired = user?.blocked_reason === 'expired';
  return (
    <div className="min-h-screen bg-[#f4f6f9]">
      <header className="h-14 bg-[#1e2837] text-white flex items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#3949ab] flex items-center justify-center font-bold shrink-0">MT</div>
          <div className="min-w-0">
            <div className="font-bold text-sm tracking-wide">MY TEAMS</div>
            <div className="text-[10px] text-gray-400 truncate">{user?.company}</div>
          </div>
        </div>
        <button type="button" onClick={logout} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs hover:bg-white/10 cursor-pointer">
          <LogOut className="w-4 h-4" /> Sign Out
        </button>
      </header>
      <main className="max-w-6xl mx-auto p-4 sm:p-6 space-y-4">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex flex-wrap items-center gap-3 text-xs">
          <AlertTriangle className="w-6 h-6 shrink-0" />
          <div className="flex-1 min-w-[220px]">
            <div className="text-sm font-bold">
              {expired ? `Your MyTeams subscription expired on ${fmtDay(user?.valid_until)}.` : 'Your company account is suspended.'}
            </div>
            <div>
              {expired
                ? 'Your data is safe. Renew below; your team can use MyTeams again as soon as the payment is confirmed.'
                : 'Your data is safe. Renew below or contact us to activate your account again.'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => refreshAccount()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 font-semibold hover:bg-rose-100 cursor-pointer"
            title="Check whether the renewal has been approved"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Check status
          </button>
        </div>
        <BillingPanel />
      </main>
    </div>
  );
};
