import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, IndianRupee, KeyRound, Loader2, LogOut, Pencil, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import { CompanyFeaturesModal } from './CompanyFeaturesModal';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import { platformService, type NewCompanyInput } from '../../services/platformService';
import { billingService, rupees } from '../../services/billingService';
import { BillingSettingsButton, BillingSettingsModal, OwnerPayments, RecordPaymentModal } from './OwnerBilling';
import { useAuth } from '../../context/AuthContext';
import type { PlatformCompany } from '../../types/crm';

/* Platform owner (Master Admin): sell to a company = add it here with a user limit and validity. */

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const btnPrimary =
  'inline-flex items-center gap-1.5 px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50';
const btnGhost = 'px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-50';

const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d: string | null) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'No expiry';
const daysLeft = (d: string | null) => (d ? Math.ceil((new Date(d + 'T23:59:59').getTime() - Date.now()) / 86400000) : null);

const EMPTY_NEW: NewCompanyInput = {
  name: '',
  max_users: 5,
  valid_until: null,
  admin_first: '',
  admin_last: '',
  admin_email: '',
  admin_mobile: '',
  admin_password: '',
};

const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <div>
    <label className={labelCls}>{label}</label>
    {children}
    {hint && <p className="text-[10px] text-gray-500 mt-1">{hint}</p>}
  </div>
);

const SeatBar: React.FC<{ used: number; max: number }> = ({ used, max }) => {
  const pct = Math.min(100, Math.round((used / Math.max(1, max)) * 100));
  const color = used > max ? 'bg-rose-500' : pct >= 100 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="min-w-[110px]">
      <div className="flex justify-between text-[11px] font-semibold text-gray-700">
        <span>
          {used} of {max}
        </span>
        <span className="text-gray-400">{pct}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-gray-100 mt-1 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

export const PlatformConsole: React.FC<{ standalone?: boolean }> = ({ standalone = false }) => {
  const { user, logout } = useAuth();
  const [companies, setCompanies] = useState<PlatformCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [draft, setDraft] = useState<NewCompanyInput>(EMPTY_NEW);
  const [editing, setEditing] = useState<PlatformCompany | null>(null);
  const [pwFor, setPwFor] = useState<PlatformCompany | null>(null);
  const [pwEmail, setPwEmail] = useState('');
  const [pwValue, setPwValue] = useState('');
  const [adminFor, setAdminFor] = useState<PlatformCompany | null>(null);
  const [featuresFor, setFeaturesFor] = useState<PlatformCompany | null>(null);
  const [adminDraft, setAdminDraft] = useState({ first: '', last: '', email: '', mobile: '', password: '' });
  const [modalError, setModalError] = useState('');
  // subscription billing
  const [billingSettingsOpen, setBillingSettingsOpen] = useState(false);
  const [recordFor, setRecordFor] = useState<PlatformCompany | null>(null);
  const [paymentsKey, setPaymentsKey] = useState(0);
  const [standardPrice, setStandardPrice] = useState(0);
  const [editPrice, setEditPrice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setCompanies(await platformService.list());
      billingService
        .ownerSettings()
        .then((s) => setStandardPrice(Number(s.price_per_user_month) || 0))
        .catch(() => undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 4000);
  };

  const run = async (fn: () => Promise<void>, ok: string, close: () => void) => {
    setBusy(true);
    setModalError('');
    try {
      await fn();
      close();
      flash(ok);
      await load();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const totals = useMemo(
    () => ({
      companies: companies.length,
      active: companies.filter((c) => c.status === 'active' && (daysLeft(c.valid_until) ?? 1) > 0).length,
      users: companies.reduce((s, c) => s + c.used_users, 0),
      seats: companies.reduce((s, c) => s + c.max_users, 0),
    }),
    [companies]
  );

  const toggleStatus = async (c: PlatformCompany) => {
    const suspend = c.status === 'active';
    const ok = await confirmDialog(
      suspend
        ? `Suspend ${c.name}? All its users are signed out of the data immediately and cannot log in. Nothing is deleted.`
        : `Activate ${c.name} again? Its users can log in as before.`,
      { confirmText: suspend ? 'Suspend' : 'Activate', danger: suspend }
    );
    if (!ok) return;
    setError('');
    try {
      await platformService.update({ ...c, status: suspend ? 'suspended' : 'active' });
      flash(`${c.name} ${suspend ? 'suspended' : 'activated'}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const body = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#1a237e]" /> Companies
          </h1>
          <p className="text-xs text-gray-500">Every company you sell MyTeams to: user limit, validity and status.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <BillingSettingsButton onClick={() => setBillingSettingsOpen(true)} />
          <button
            type="button"
            onClick={() => {
              load();
              setPaymentsKey((k) => k + 1);
            }}
            className={btnGhost}
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            className={btnPrimary}
            onClick={() => {
              setDraft(EMPTY_NEW);
              setModalError('');
              setNewOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" /> Add Company
          </button>
        </div>
      </div>

      {notice && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>}
      {error && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ['Companies', totals.companies],
          ['Active', totals.active],
          ['Active users', totals.users],
          ['Seats sold', totals.seats],
        ].map(([l, v]) => (
          <div key={l} className="bg-white rounded-xl border border-gray-200 p-3">
            <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">{l}</div>
            <div className="text-xl font-bold text-gray-900 mt-0.5">{v}</div>
          </div>
        ))}
      </div>

      <OwnerPayments
        reloadKey={paymentsKey}
        onChanged={(msg) => {
          flash(msg);
          load();
        }}
      />

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-gray-700">
            <thead className="bg-gray-50 text-gray-500 font-semibold uppercase text-[11px] border-b border-gray-200">
              <tr>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3">Admins</th>
                <th className="px-4 py-3">Users</th>
                <th className="px-4 py-3">Valid till</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && companies.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto" />
                  </td>
                </tr>
              )}
              {!loading && companies.length === 0 && !error && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-gray-400">No companies yet.</td>
                </tr>
              )}
              {companies.map((c) => {
                const left = daysLeft(c.valid_until);
                const expired = left !== null && left <= 0;
                return (
                  <tr key={c.id} className="hover:bg-gray-50/60 align-top">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-gray-900 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-gray-400 shrink-0" /> {c.name}
                      </div>
                      {c.notes && <div className="text-[10px] text-gray-500 mt-0.5">{c.notes}</div>}
                      <div className="text-[10px] text-gray-500 mt-0.5">
                        {rupees(c.price_per_user_month ?? standardPrice)}/user/month
                        {c.price_per_user_month != null && <span className="ml-1 text-indigo-600 font-semibold">special price</span>}
                      </div>
                      {!!c.pending_payments && (
                        <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">Payment to approve</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {c.admins.length === 0 && <span className="text-rose-600 font-semibold">No admin</span>}
                      {c.admins.map((a) => (
                        <div key={a.email} className={a.active ? '' : 'opacity-50'}>
                          <span className="font-medium text-gray-800">{a.name || a.email}</span>
                          <span className="block text-[10px] text-gray-500">{a.email}</span>
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      <SeatBar used={c.used_users} max={c.max_users} />
                      {c.total_users > c.used_users && (
                        <div className="text-[10px] text-gray-400 mt-0.5">{c.total_users - c.used_users} inactive</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className={expired ? 'text-rose-600 font-semibold' : 'text-gray-800'}>{fmtDate(c.valid_until)}</div>
                      {left !== null && (
                        <div className={`text-[10px] ${expired ? 'text-rose-500' : left <= 15 ? 'text-amber-600' : 'text-gray-400'}`}>
                          {expired ? 'Expired: users cannot log in' : `${left} day${left === 1 ? '' : 's'} left`}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => toggleStatus(c)}
                        title={c.status === 'active' ? 'Click to suspend' : 'Click to activate'}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer border ${
                          c.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {c.status === 'active' ? 'Active' : 'Suspended'}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          title="Record a payment (cash / cheque / bank) and extend the plan"
                          onClick={() => setRecordFor(c)}
                          className="p-1.5 text-gray-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer"
                        >
                          <IndianRupee className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          title="Features: switch this company's features on / off"
                          onClick={() => setFeaturesFor(c)}
                          className="p-1.5 text-gray-500 hover:text-[#1a237e] hover:bg-[#1a237e]/10 rounded-lg cursor-pointer"
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          title="Edit limit, validity, name, price"
                          onClick={() => {
                            setModalError('');
                            setEditPrice(c.price_per_user_month != null ? String(c.price_per_user_month) : '');
                            setEditing({ ...c });
                          }}
                          className="p-1.5 text-gray-500 hover:text-[#1a237e] hover:bg-[#1a237e]/10 rounded-lg cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          title="Add another admin"
                          onClick={() => {
                            setModalError('');
                            setAdminDraft({ first: '', last: '', email: '', mobile: '', password: '' });
                            setAdminFor(c);
                          }}
                          className="p-1.5 text-gray-500 hover:text-[#1a237e] hover:bg-[#1a237e]/10 rounded-lg cursor-pointer"
                        >
                          <UserPlus className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          title="Reset an admin's password"
                          disabled={c.admins.length === 0}
                          onClick={() => {
                            setModalError('');
                            setPwEmail(c.admins[0]?.email || '');
                            setPwValue('');
                            setPwFor(c);
                          }}
                          className="p-1.5 text-gray-500 hover:text-[#1a237e] hover:bg-[#1a237e]/10 rounded-lg cursor-pointer disabled:opacity-30"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
        <Users className="w-3.5 h-3.5" /> Users counts only active users. A company at its limit can still deactivate someone to free a seat.
        You do not see any company's leads, invoices or other data from here.
      </p>

      <CompanyFeaturesModal company={featuresFor} onClose={() => setFeaturesFor(null)} onChanged={flash} />

      <BillingSettingsModal
        open={billingSettingsOpen}
        onClose={() => setBillingSettingsOpen(false)}
        onSaved={(msg) => {
          flash(msg);
          load();
        }}
      />
      <RecordPaymentModal
        company={recordFor}
        standardPrice={standardPrice}
        onClose={() => setRecordFor(null)}
        onDone={(msg) => {
          flash(msg);
          load();
          setPaymentsKey((k) => k + 1);
        }}
      />

      {/* Add company */}
      <Modal isOpen={newOpen} onClose={() => !busy && setNewOpen(false)} title="Add Company" maxWidth="lg">
        <form
          className="space-y-4 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => platformService.create(draft), `${draft.name} created. Its admin can log in now.`, () => setNewOpen(false));
          }}
        >
          {modalError && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{modalError}</div>}
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-3">
              <Field label="Company name *">
                <input className={inputCls} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </Field>
            </div>
            <Field label="Max users *" hint="Active users allowed">
              <input
                type="number"
                min={1}
                required
                className={inputCls}
                value={draft.max_users}
                onChange={(e) => setDraft({ ...draft, max_users: Number(e.target.value) })}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Valid till" hint="Leave empty for no expiry. After this date users cannot log in.">
                <input
                  type="date"
                  min={today()}
                  className={inputCls}
                  value={draft.valid_until || ''}
                  onChange={(e) => setDraft({ ...draft, valid_until: e.target.value || null })}
                />
              </Field>
            </div>
          </div>
          <div className="pt-3 border-t border-gray-100">
            <div className="text-xs font-bold text-gray-800 mb-2">Company Admin (their first login)</div>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="First name *">
                <input className={inputCls} required value={draft.admin_first} onChange={(e) => setDraft({ ...draft, admin_first: e.target.value })} />
              </Field>
              <Field label="Last name">
                <input className={inputCls} value={draft.admin_last} onChange={(e) => setDraft({ ...draft, admin_last: e.target.value })} />
              </Field>
              <Field label="Email (login) *">
                <input
                  type="email"
                  required
                  className={inputCls}
                  value={draft.admin_email}
                  onChange={(e) => setDraft({ ...draft, admin_email: e.target.value })}
                />
              </Field>
              <Field label="Mobile">
                <input className={inputCls} value={draft.admin_mobile} onChange={(e) => setDraft({ ...draft, admin_mobile: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Password *" hint="At least 6 characters. Share it with the company admin; they can change it in My Profile.">
                  <input
                    type="text"
                    autoComplete="new-password"
                    minLength={6}
                    className={inputCls}
                    value={draft.admin_password}
                    onChange={(e) => setDraft({ ...draft, admin_password: e.target.value })}
                  />
                </Field>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-gray-500">
            The new company starts empty, with the standard roles, lead stages, sources and basic lists ready to use.
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
            <button type="button" className={btnGhost} disabled={busy} onClick={() => setNewOpen(false)}>
              Cancel
            </button>
            <button type="submit" className={btnPrimary} disabled={busy}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Create Company
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit company */}
      <Modal isOpen={!!editing} onClose={() => !busy && setEditing(null)} title={`Edit ${editing?.name || ''}`} maxWidth="md">
        {editing && (
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                async () => {
                  await platformService.update(editing);
                  const p = editPrice.trim() === '' ? null : Number(editPrice);
                  if (p !== (editing.price_per_user_month ?? null)) await billingService.ownerSetCompanyPrice(editing.id, p);
                },
                `${editing.name} saved.`,
                () => setEditing(null)
              );
            }}
          >
            {modalError && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{modalError}</div>}
            <Field label="Company name">
              <input className={inputCls} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Max users" hint={`${editing.used_users} active now`}>
                <input
                  type="number"
                  min={1}
                  className={inputCls}
                  value={editing.max_users}
                  onChange={(e) => setEditing({ ...editing, max_users: Number(e.target.value) })}
                />
              </Field>
              <Field label="Status">
                <select
                  className={`${inputCls} cursor-pointer`}
                  value={editing.status}
                  onChange={(e) => setEditing({ ...editing, status: e.target.value as PlatformCompany['status'] })}
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </Field>
            </div>
            {editing.max_users < editing.used_users && (
              <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                Lower than the {editing.used_users} active users. Nobody is deactivated; the company just cannot add or re-activate users until it is under the limit.
              </div>
            )}
            <Field label="Valid till" hint="Empty = no expiry">
              <input
                type="date"
                className={inputCls}
                value={editing.valid_until || ''}
                onChange={(e) => setEditing({ ...editing, valid_until: e.target.value || null })}
              />
            </Field>
            <Field label="Special price (₹ per user / month)" hint={`Leave empty for the standard price (${rupees(standardPrice)}). Used for this company's next renewals.`}>
              <input type="number" min={0} className={inputCls} value={editPrice} onChange={(e) => setEditPrice(e.target.value)} placeholder={String(standardPrice)} />
            </Field>
            <Field label="Notes (only you see these)">
              <input className={inputCls} value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" className={btnGhost} disabled={busy} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="submit" className={btnPrimary} disabled={busy}>
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reset admin password */}
      <Modal isOpen={!!pwFor} onClose={() => !busy && setPwFor(null)} title={`Reset password · ${pwFor?.name || ''}`} maxWidth="md">
        {pwFor && (
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => platformService.setUserPassword(pwEmail, pwValue), `Password changed for ${pwEmail}.`, () => setPwFor(null));
            }}
          >
            {modalError && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{modalError}</div>}
            <Field label="Admin">
              <select className={`${inputCls} cursor-pointer`} value={pwEmail} onChange={(e) => setPwEmail(e.target.value)}>
                {pwFor.admins.map((a) => (
                  <option key={a.email} value={a.email}>
                    {a.name ? `${a.name} (${a.email})` : a.email}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="New password" hint="At least 6 characters">
              <input type="text" autoComplete="new-password" minLength={6} required className={inputCls} value={pwValue} onChange={(e) => setPwValue(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" className={btnGhost} disabled={busy} onClick={() => setPwFor(null)}>
                Cancel
              </button>
              <button type="submit" className={btnPrimary} disabled={busy}>
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Change Password
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add another admin */}
      <Modal isOpen={!!adminFor} onClose={() => !busy && setAdminFor(null)} title={`Add admin · ${adminFor?.name || ''}`} maxWidth="md">
        {adminFor && (
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => platformService.addAdmin(adminFor.id, adminDraft), `${adminDraft.email} added as Admin.`, () => setAdminFor(null));
            }}
          >
            {modalError && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{modalError}</div>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name *">
                <input className={inputCls} required value={adminDraft.first} onChange={(e) => setAdminDraft({ ...adminDraft, first: e.target.value })} />
              </Field>
              <Field label="Last name">
                <input className={inputCls} value={adminDraft.last} onChange={(e) => setAdminDraft({ ...adminDraft, last: e.target.value })} />
              </Field>
              <Field label="Email (login) *">
                <input type="email" required className={inputCls} value={adminDraft.email} onChange={(e) => setAdminDraft({ ...adminDraft, email: e.target.value })} />
              </Field>
              <Field label="Mobile">
                <input className={inputCls} value={adminDraft.mobile} onChange={(e) => setAdminDraft({ ...adminDraft, mobile: e.target.value })} />
              </Field>
            </div>
            <Field label="Password *" hint="At least 6 characters (not needed if this email already has a login)">
              <input type="text" autoComplete="new-password" className={inputCls} value={adminDraft.password} onChange={(e) => setAdminDraft({ ...adminDraft, password: e.target.value })} />
            </Field>
            <p className="text-[11px] text-gray-500">Uses one of the company's seats ({adminFor.used_users} of {adminFor.max_users} used).</p>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" className={btnGhost} disabled={busy} onClick={() => setAdminFor(null)}>
                Cancel
              </button>
              <button type="submit" className={btnPrimary} disabled={busy}>
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Add Admin
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );

  if (!standalone) return body;

  return (
    <div className="min-h-screen bg-[#f4f6f9]">
      <header className="h-14 bg-[#1e2837] text-white flex items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#3949ab] flex items-center justify-center font-bold">MT</div>
          <div>
            <div className="font-bold text-sm tracking-wide">MY TEAMS</div>
            <div className="text-[10px] text-gray-400 uppercase tracking-widest">Platform Owner</div>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="hidden sm:inline text-gray-300">{user?.name}</span>
          <button type="button" onClick={logout} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-white/10 cursor-pointer">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </header>
      <main className="max-w-6xl mx-auto p-4 sm:p-6">{body}</main>
    </div>
  );
};
