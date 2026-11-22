import React from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';

/** Shared frame for Sign in / Forgot password / Set new password. */
export const AuthShell: React.FC<{ title: string; subtitle: string; children: React.ReactNode }> = ({ title, subtitle, children }) => (
  <div className="min-h-screen bg-linear-to-br from-[#1e2837] via-[#243348] to-[#18202c] flex flex-col justify-center py-12 sm:px-6 lg:px-8">
    <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
      <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[#3949ab] text-white shadow-xl mb-4 font-black text-2xl tracking-tight">
        MT
      </div>
      <h2 className="text-3xl font-extrabold text-white tracking-tight">MY TEAMS</h2>
      <p className="mt-1 text-sm text-gray-400">Field Operations & CRM Admin Portal</p>
    </div>

    <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
      <div className="bg-white py-8 px-6 shadow-2xl rounded-2xl sm:px-10 border border-gray-100">
        <div className="mb-6 border-b border-gray-100 pb-4">
          <h3 className="text-lg font-bold text-gray-900">{title}</h3>
          <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>
        </div>
        {children}
      </div>
      <p className="mt-6 text-center text-xs text-gray-400">MyTeams • All Rights Reserved</p>
    </div>
  </div>
);

export const AuthMessage: React.FC<{ type: 'error' | 'success'; children: React.ReactNode }> = ({ type, children }) => (
  <div
    role={type === 'error' ? 'alert' : 'status'}
    className={`mb-5 p-3.5 rounded-lg border text-xs flex items-start gap-2 ${
      type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
    }`}
  >
    {type === 'error' ? (
      <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-px" />
    ) : (
      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-px" />
    )}
    <span className="font-semibold">{children}</span>
  </div>
);

export const authInputCls =
  'block w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] transition-colors';
export const authButtonCls =
  'w-full flex justify-center items-center py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-semibold text-white bg-[#3949ab] hover:bg-[#303f9f] focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-[#3949ab] transition-colors disabled:opacity-50 cursor-pointer';
export const authLinkCls = 'text-xs font-semibold text-[#3949ab] hover:text-[#283593] hover:underline cursor-pointer';
