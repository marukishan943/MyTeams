import { supabase } from '../lib/supabase';
import type { BillingInvoice, BillingOverview, BillingPeriod, PlatformBillingSettings } from '../types/crm';

/* Subscription billing (Settings > Billing for companies, Companies console for the owner).
   Every call is checked in the database: company Admin for billing_*, platform owner for platform_*. */

function check(error: { message: string } | null, data?: unknown) {
  if (error) {
    if (/billing_|platform_billing|schema cache/i.test(error.message) && /function|find/i.test(error.message)) {
      throw new Error('Billing is not set up in the database yet (supabase_schema_billing.sql).');
    }
    throw new Error(error.message);
  }
  const d = data as { success?: boolean; error?: string } | null;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
}

export const PERIODS: { id: BillingPeriod; label: string; months: number }[] = [
  { id: 'quarterly', label: 'Quarterly', months: 3 },
  { id: 'half_yearly', label: 'Half Yearly', months: 6 },
  { id: 'yearly', label: 'Yearly', months: 12 },
];
export const periodLabel = (p: string) => PERIODS.find((x) => x.id === p)?.label || p;
export const PAYMENT_MODES = ['UPI', 'Bank Transfer', 'Cheque', 'Cash'];

/** same rule as the database: next period starts after the current one, or today if expired */
export function addMonthsEnd(start: string, months: number): string {
  // matches Postgres: start + N months (day clamped to month end) - 1 day; plain dates, no time zones
  const [y, m, d] = start.slice(0, 10).split('-').map(Number);
  const tm = m - 1 + months;
  const ty = y + Math.floor(tm / 12);
  const tmo = ((tm % 12) + 12) % 12;
  const dim = new Date(Date.UTC(ty, tmo + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(ty, tmo, Math.min(d, dim)) - 86400000);
  return end.toISOString().slice(0, 10);
}

/** today as YYYY-MM-DD in the user's own time zone */
export const todayLocal = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

export const fmtDay = (d: string | null | undefined) =>
  d ? new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const rupees = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const billingService = {
  async overview(): Promise<BillingOverview> {
    const { data, error } = await supabase.rpc('billing_overview');
    check(error);
    return data as BillingOverview;
  },

  async requestRenewal(p: { period: BillingPeriod; users: number; mode: string; ref: string; date: string; note: string }) {
    const { data, error } = await supabase.rpc('billing_request_renewal', {
      p_period: p.period,
      p_users: p.users,
      p_payment_mode: p.mode,
      p_payment_ref: p.ref,
      p_payment_date: p.date,
      p_note: p.note,
    });
    check(error, data);
    return data as { invoice_no: string };
  },

  async cancelRequest(id: string) {
    const { data, error } = await supabase.rpc('billing_cancel_request', { p_id: id });
    check(error, data);
  },

  /* ── platform owner ── */
  async ownerList(): Promise<BillingInvoice[]> {
    const { data, error } = await supabase.rpc('platform_billing_list');
    check(error);
    return (data || []) as BillingInvoice[];
  },

  async ownerDecide(id: string, approve: boolean, reason = '') {
    const { data, error } = await supabase.rpc('platform_billing_decide', { p_id: id, p_approve: approve, p_reason: reason });
    check(error, data);
  },

  async ownerRecord(p: { company: string; period: BillingPeriod; users: number; mode: string; ref: string; date: string; note: string }) {
    const { data, error } = await supabase.rpc('platform_billing_record', {
      p_company: p.company,
      p_period: p.period,
      p_users: p.users,
      p_payment_mode: p.mode,
      p_payment_ref: p.ref,
      p_payment_date: p.date,
      p_note: p.note,
    });
    check(error, data);
  },

  async ownerSettings(): Promise<PlatformBillingSettings> {
    const { data, error } = await supabase.rpc('platform_billing_settings_get');
    check(error);
    return data as PlatformBillingSettings;
  },

  async ownerSaveSettings(s: Partial<PlatformBillingSettings>) {
    const { data, error } = await supabase.rpc('platform_billing_settings_save', { p: s });
    check(error, data);
  },

  async ownerSetCompanyPrice(companyId: string, price: number | null) {
    const { data, error } = await supabase.rpc('platform_set_company_price', { p_company: companyId, p_price: price });
    check(error, data);
  },
};
