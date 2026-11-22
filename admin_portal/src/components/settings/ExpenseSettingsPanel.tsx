import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { SettingsListItem } from '../../types/crm';
import { settingsService } from '../../services/settingsService';
import { roleService } from '../../services/roleService';
import { Modal } from '../common/Modal';
import { CustomFieldsManager } from './CustomFieldsManager';

import { confirmDialog } from '../common/confirmDialog';
/* Settings → Expense Settings, same as UpTeams:
 * Expense Categories: Name (Default) · Amount (₹) · Roles · ⋯ (Edit, Delete for non-default)
 * Add/Edit: Name*, Roles* (All or specific roles), Amount ₹ with Fixed / per Km
 * Custom Fields: sections per expense category
 */

type Extra = { amount?: number | null; amount_type?: 'fixed' | 'per_km'; roles?: string[] };
interface Draft {
  id?: string;
  name: string;
  is_default?: boolean;
  order_no?: number;
  amount: string;
  amount_type: 'fixed' | 'per_km';
  roles: string[];
}

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-3 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

const extraOf = (it: SettingsListItem) => (it.extra || {}) as Extra;
const rolesOf = (it: SettingsListItem) => {
  const r = extraOf(it).roles;
  return r && r.length ? r : ['All'];
};

export const ExpenseSettingsPanel: React.FC = () => {
  const [tab, setTab] = useState<'categories' | 'fields'>('categories');
  const [categories, setCategories] = useState<SettingsListItem[]>([]);
  const [roleNames, setRoleNames] = useState<string[]>(['Admin', 'Manager', 'Staff']);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [rolePick, setRolePick] = useState(false);

  const load = () => settingsService.fetchList('expense_category').then(setCategories);
  useEffect(() => {
    load();
    roleService
      .fetchRoles()
      .then((rs) => {
        const names = rs.map((r) => r.name).filter(Boolean);
        if (names.length) setRoleNames([...new Set(names)]);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const close = () => {
      setMenuId(null);
      setRolePick(false);
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const total = categories.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, pages);
  const rows = useMemo(() => categories.slice((safePage - 1) * perPage, safePage * perPage), [categories, safePage, perPage]);

  const openAdd = () => {
    setError('');
    setDraft({ name: '', amount: '', amount_type: 'fixed', roles: ['All'], order_no: categories.length + 1 });
  };
  const openEdit = (it: SettingsListItem) => {
    const ex = extraOf(it);
    setError('');
    setDraft({
      id: it.id,
      name: it.name,
      is_default: it.is_default,
      order_no: it.order_no,
      amount: ex.amount == null ? '' : String(ex.amount),
      amount_type: ex.amount_type === 'per_km' ? 'per_km' : 'fixed',
      roles: rolesOf(it),
    });
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return setError('Name is required.');
    if (!draft.roles.length) return setError('Roles is required.');
    if (draft.amount !== '' && !(Number(draft.amount) >= 0)) return setError('Amount must be a positive number.');
    setBusy(true);
    setError('');
    try {
      await settingsService.saveListItem({
        id: draft.id,
        list_type: 'expense_category',
        name: draft.name.trim(),
        is_default: draft.is_default ?? false,
        order_no: draft.order_no,
        extra: {
          amount: draft.amount === '' ? null : Number(draft.amount),
          amount_type: draft.amount_type,
          roles: draft.roles,
        },
      });
      setDraft(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (it: SettingsListItem) => {
    if (!(await confirmDialog(`Are you sure you want to delete "${it.name}"?`))) return;
    try {
      await settingsService.deleteListItem(it.id);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const setRoles = (roles: string[]) => draft && setDraft({ ...draft, roles });
  const addRole = (r: string) => {
    if (!draft) return;
    setRoles(r === 'All' ? ['All'] : [...draft.roles.filter((x) => x !== 'All' && x !== r), r]);
  };

  return (
    <div className="space-y-3">
      <h2 className="text-base font-bold text-gray-900">Expense Settings</h2>

      <div className="flex items-center justify-between gap-3 border-b border-gray-200">
        <div className="flex">
          {(
            [
              { id: 'categories', label: 'Expense Categories' },
              { id: 'fields', label: 'Custom Fields' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                tab === t.id ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'categories' && (
          <button
            type="button"
            onClick={openAdd}
            className="mb-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#283593] text-white rounded-md text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Expense Category
          </button>
        )}
      </div>

      {tab === 'categories' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs text-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-gray-600 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Name</th>
                  <th className="px-4 py-2.5 font-semibold w-40">Amount (₹)</th>
                  <th className="px-4 py-2.5 font-semibold w-56">Roles</th>
                  <th className="px-4 py-2.5 w-14" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center text-gray-400 py-8">No records found</td>
                  </tr>
                )}
                {rows.map((it) => {
                  const ex = extraOf(it);
                  return (
                    <tr key={it.id} className="hover:bg-gray-50/60">
                      <td className="px-4 py-2.5 text-gray-900">
                        {it.name}
                        {it.is_default && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#e3f2fd] text-[#1565c0] text-[10px] font-semibold">Default</span>}
                      </td>
                      <td className="px-4 py-2.5 text-gray-700">
                        {ex.amount != null && Number(ex.amount) > 0
                          ? `${Number(ex.amount).toLocaleString('en-IN')}${ex.amount_type === 'per_km' ? ' per Km' : ''}`
                          : ''}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {rolesOf(it).map((r) => (
                            <span key={r} className="border border-gray-500 text-gray-800 font-semibold px-1.5 py-0.5 rounded text-[10px]">{r}</span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuId(menuId === it.id ? null : it.id);
                          }}
                          className="px-2 py-0.5 rounded hover:bg-gray-100 font-bold text-gray-600 cursor-pointer"
                        >
                          ...
                        </button>
                        {menuId === it.id && (
                          <div className="absolute right-4 top-9 z-30 w-32 bg-white rounded-md shadow-xl border border-gray-200 py-1 text-left">
                            <button type="button" onClick={() => openEdit(it)} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 text-gray-700 cursor-pointer">
                              <Pencil className="w-3.5 h-3.5" /> Edit
                            </button>
                            {!it.is_default && (
                              <button type="button" onClick={() => remove(it)} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-50 text-rose-600 cursor-pointer">
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-3 px-4 py-3 border-t border-gray-100 text-gray-500">
            <span>
              Showing {total ? (safePage - 1) * perPage + 1 : 0} - {Math.min(safePage * perPage, total)} of {total}
            </span>
            <select
              value={perPage}
              onChange={(e) => {
                setPerPage(Number(e.target.value));
                setPage(1);
              }}
              className="border border-gray-300 rounded px-1.5 py-1 bg-white text-gray-700"
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="p-1 disabled:opacity-30 cursor-pointer">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="w-6 h-6 rounded bg-[#1a237e] text-white font-bold flex items-center justify-center">{safePage}</span>
            <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)} className="p-1 disabled:opacity-30 cursor-pointer">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {tab === 'fields' && <CustomFieldsManager module="expense" categoryOptions={categories.map((c) => c.name)} />}

      <Modal isOpen={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit Expense Category' : 'Add Expense Category'} maxWidth="md">
        {draft && (
          <div className="space-y-4 text-xs">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{error}</div>}
            <div>
              <label className={labelCls}>
                Name <span className="text-rose-500">*</span>
              </label>
              <input className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
            </div>
            <div>
              <label className={labelCls}>
                Roles <span className="text-rose-500">*</span>
              </label>
              <div
                className="relative min-h-9 border border-gray-300 rounded-md px-1.5 py-1 flex flex-wrap items-center gap-1 cursor-text bg-white"
                onClick={(e) => {
                  e.stopPropagation();
                  setRolePick(true);
                }}
              >
                {draft.roles.map((r) => (
                  <span key={r} className="inline-flex items-center gap-1 bg-[#283593] text-white rounded px-1.5 py-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRoles(draft.roles.filter((x) => x !== r));
                      }}
                    >
                      <X className="w-3 h-3" />
                    </button>
                    {r}
                  </span>
                ))}
                {rolePick && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-40 bg-white border border-gray-200 rounded-md shadow-lg py-1">
                    {['All', ...roleNames].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          addRole(r);
                          setRolePick(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 hover:bg-gray-50 cursor-pointer ${draft.roles.includes(r) ? 'font-semibold text-[#1a237e]' : 'text-gray-700'}`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div>
              <label className={labelCls}>Amount</label>
              <div className="flex items-center gap-4">
                <div className="flex flex-1">
                  <span className="px-3 flex items-center bg-gray-100 border border-r-0 border-gray-300 rounded-l-md text-gray-600">₹</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className={`${inputCls} rounded-l-none`}
                    value={draft.amount}
                    onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                  />
                </div>
                {(
                  [
                    { v: 'fixed', l: 'Fixed' },
                    { v: 'per_km', l: 'per Km' },
                  ] as const
                ).map((o) => (
                  <label key={o.v} className="flex items-center gap-1.5 cursor-pointer text-gray-700">
                    <input type="radio" checked={draft.amount_type === o.v} onChange={() => setDraft({ ...draft, amount_type: o.v })} />
                    {o.l}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button type="button" onClick={save} disabled={busy} className="px-5 py-2 bg-[#1a237e] hover:bg-[#283593] text-white rounded-md font-semibold cursor-pointer disabled:opacity-50">
                {busy ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => setDraft(null)} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md font-semibold cursor-pointer">
                Cancel
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
