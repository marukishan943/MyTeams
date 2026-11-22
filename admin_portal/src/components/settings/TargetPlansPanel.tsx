import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, Trophy, Search, X, Wand2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import { supabase } from '../../lib/supabase';
import { SAMPLE_SLABS, shortINR, targetService, type TargetPlan, type TargetSlab } from '../../services/targetService';

/* Settings → Performance Settings → Targets
 * Admin builds monthly sales stages (From ₹ · Stage · Incentive ₹) and assigns them to staff.
 */

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e]';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

interface Draft extends Omit<TargetPlan, 'slabs'> {
  slabs: { from: string; name: string; incentive: string }[];
}

const toDraft = (p?: TargetPlan): Draft => ({
  id: p?.id,
  name: p?.name || '',
  basis: p?.basis || 'with_tax',
  staff: p?.staff || [],
  order_no: p?.order_no,
  slabs: (p?.slabs.length ? p.slabs : []).map((s) => ({ from: String(s.from), name: s.name, incentive: String(s.incentive) })),
});

export const TargetPlansPanel: React.FC = () => {
  const [plans, setPlans] = useState<TargetPlan[]>([]);
  const [staffNames, setStaffNames] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');

  const load = () => targetService.fetchPlans().then(setPlans).catch(() => setPlans([]));
  useEffect(() => {
    load();
    supabase
      .from('team_users')
      .select('first_name,last_name,is_active')
      .then(({ data }) =>
        setStaffNames(
          [...new Set(((data as { first_name?: string; last_name?: string; is_active?: boolean }[]) || [])
            .filter((u) => u.is_active !== false)
            .map((u) => `${u.first_name || ''} ${u.last_name || ''}`.trim())
            .filter(Boolean))].sort((a, b) => a.localeCompare(b))
        )
      );
  }, []);

  /** staff name (lower) → plan name, to show who is already on another plan */
  const assignedTo = useMemo(() => {
    const m = new Map<string, string>();
    plans.forEach((p) => p.staff.forEach((s) => m.set(s.toLowerCase(), p.name)));
    return m;
  }, [plans]);

  const parsedSlabs = (d: Draft): TargetSlab[] =>
    d.slabs.map((s) => ({ from: Number(s.from) || 0, name: s.name.trim(), incentive: Number(s.incentive) || 0 }));

  const save = async () => {
    if (!draft) return;
    const slabs = parsedSlabs(draft);
    if (!draft.name.trim()) return setError('Target name is required.');
    if (!slabs.length) return setError('Add at least one stage.');
    if (slabs.some((s) => !s.name)) return setError('Every stage needs a name.');
    if (slabs.some((s) => !(s.from > 0))) return setError('Every stage needs a "From" amount greater than 0.');
    for (let i = 1; i < slabs.length; i++) {
      if (slabs[i].from <= slabs[i - 1].from) return setError(`"${slabs[i].name}" must start above ${inr(slabs[i - 1].from)}.`);
    }
    setBusy(true);
    setError('');
    try {
      await targetService.savePlan({ id: draft.id, name: draft.name.trim(), basis: draft.basis, slabs, staff: draft.staff, order_no: draft.order_no ?? plans.length + 1 }, plans);
      setDraft(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: TargetPlan) => {
    if (!p.id || !(await confirmDialog(`Delete target "${p.name}"? ${p.staff.length} staff will no longer have a target.`))) return;
    try {
      await targetService.deletePlan(p.id);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const setSlab = (i: number, patch: Partial<Draft['slabs'][number]>) =>
    draft && setDraft({ ...draft, slabs: draft.slabs.map((s, x) => (x === i ? { ...s, ...patch } : s)) });

  const toggleStaff = (name: string) =>
    draft &&
    setDraft({
      ...draft,
      staff: draft.staff.some((s) => s.toLowerCase() === name.toLowerCase())
        ? draft.staff.filter((s) => s.toLowerCase() !== name.toLowerCase())
        : [...draft.staff, name],
    });

  const staffChoices = useMemo(() => {
    const all = [...new Set([...staffNames, ...(draft?.staff || [])])];
    const s = q.trim().toLowerCase();
    return s ? all.filter((n) => n.toLowerCase().includes(s)) : all;
  }, [staffNames, draft?.staff, q]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-gray-900">Targets</h2>
          <p className="text-[11px] text-gray-500">Monthly sales stages with incentives. Each staff member sees their own progress on the Dashboard.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError('');
            setDraft(toDraft());
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add Target
        </button>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#f8fafc] text-gray-600">
            <tr>
              <th className="text-left px-3 py-2.5 font-semibold">Name</th>
              <th className="text-left px-3 py-2.5 font-semibold">Stages</th>
              <th className="text-left px-3 py-2.5 font-semibold">Monthly Sales Range</th>
              <th className="text-left px-3 py-2.5 font-semibold">Max Incentive</th>
              <th className="text-left px-3 py-2.5 font-semibold">Assigned Staff</th>
              <th className="w-20" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {plans.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center py-8 text-gray-400">
                  No targets yet. Click <b>Add Target</b> and use <b>Load sample stages</b> to start.
                </td>
              </tr>
            )}
            {plans.map((p) => (
              <tr key={p.id} className="hover:bg-gray-50/60 align-top">
                <td className="px-3 py-2.5 font-semibold text-gray-900">
                  <span className="inline-flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5 text-amber-500" /> {p.name}
                  </span>
                  <div className="text-[10px] font-normal text-gray-400 mt-0.5">{p.basis === 'taxable' ? 'Taxable value (excl. GST)' : 'Invoice total (incl. GST)'}</div>
                </td>
                <td className="px-3 py-2.5">{p.slabs.length}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {p.slabs.length ? `${shortINR(p.slabs[0].from)} – ${shortINR(p.slabs[p.slabs.length - 1].from)}+` : '—'}
                </td>
                <td className="px-3 py-2.5">{p.slabs.length ? inr(Math.max(...p.slabs.map((s) => s.incentive))) : '—'}</td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1 max-w-md">
                    {p.staff.length === 0 && <span className="text-gray-400">Not assigned</span>}
                    {p.staff.map((s) => (
                      <span key={s} className="px-1.5 py-0.5 rounded bg-[#e8eaf6] text-[#283593] text-[10px] font-semibold">{s}</span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <button onClick={() => { setError(''); setDraft(toDraft(p)); }} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer" title="Edit">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => remove(p)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer" title="Delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit Target' : 'Add Target'} maxWidth="4xl">
        {draft && (
          <div className="space-y-4 text-xs">
            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded">{error}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>
                  Target Name <span className="text-rose-500">*</span>
                </label>
                <input className={inputCls} value={draft.name} placeholder="e.g. Monthly Sales Incentive" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>Count monthly sales as</label>
                <select className={`${inputCls} cursor-pointer`} value={draft.basis} onChange={(e) => setDraft({ ...draft, basis: e.target.value as TargetPlan['basis'] })}>
                  <option value="with_tax">Invoice total (incl. GST)</option>
                  <option value="taxable">Taxable value (excl. GST)</option>
                </select>
              </div>
            </div>

            {/* Stages */}
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 bg-gray-50 border-b border-gray-200">
                <span className="font-bold text-gray-800">Achievement Stages</span>
                <div className="flex gap-2">
                  {draft.slabs.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, slabs: SAMPLE_SLABS.map((s) => ({ from: String(s.from), name: s.name, incentive: String(s.incentive) })) })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#1a237e] text-[#1a237e] rounded font-semibold hover:bg-blue-50 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5" /> Load sample stages
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const last = draft.slabs[draft.slabs.length - 1];
                      const from = last ? String((Number(last.from) || 0) + 100000) : '100000';
                      const incentive = last ? String((Number(last.incentive) || 0) + 1000) : '0';
                      setDraft({ ...draft, slabs: [...draft.slabs, { from, name: '', incentive }] });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1a237e] text-white rounded font-semibold hover:bg-[#151c65] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Stage
                  </button>
                </div>
              </div>
              <div className="max-h-[340px] overflow-y-auto">
                <table className="w-full">
                  <thead className="text-gray-600 sticky top-0 bg-white shadow-[0_1px_0_#e5e7eb]">
                    <tr>
                      <th className="px-3 py-2 text-left w-8">#</th>
                      <th className="px-3 py-2 text-left">Monthly Sales From (₹)</th>
                      <th className="px-3 py-2 text-left">To (₹)</th>
                      <th className="px-3 py-2 text-left">Achievement Stage</th>
                      <th className="px-3 py-2 text-left">Incentive (₹)</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {draft.slabs.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center text-gray-400 py-6">No stages yet</td>
                      </tr>
                    )}
                    {draft.slabs.map((s, i) => {
                      const next = draft.slabs[i + 1];
                      return (
                        <tr key={i}>
                          <td className="px-3 py-1.5 text-gray-500">{i + 1}</td>
                          <td className="px-3 py-1.5">
                            <input type="number" min="0" className={inputCls} value={s.from} onChange={(e) => setSlab(i, { from: e.target.value })} />
                          </td>
                          <td className="px-3 py-1.5 text-gray-500 whitespace-nowrap">
                            {next && Number(next.from) > 0 ? inr(Number(next.from) - 1) : 'and above'}
                          </td>
                          <td className="px-3 py-1.5">
                            <input className={inputCls} value={s.name} placeholder="e.g. Gold Achiever" onChange={(e) => setSlab(i, { name: e.target.value })} />
                          </td>
                          <td className="px-3 py-1.5">
                            <input type="number" min="0" className={inputCls} value={s.incentive} onChange={(e) => setSlab(i, { incentive: e.target.value })} />
                          </td>
                          <td className="px-2 py-1.5">
                            <button
                              type="button"
                              onClick={() => setDraft({ ...draft, slabs: draft.slabs.filter((_, x) => x !== i) })}
                              className="p-1 text-gray-400 hover:text-rose-600 cursor-pointer"
                              title="Remove stage"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-3 py-2 text-[11px] text-gray-500 bg-gray-50 border-t border-gray-200">
                A stage is reached when the month's sales are at or above its "From" amount. Below the first stage there is no incentive.
              </div>
            </div>

            {/* Staff */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-gray-700">
                  Assign to Staff <span className="text-gray-400 font-normal">({draft.staff.length} selected)</span>
                </label>
                <div className="relative w-56">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
                  <input className={`${inputCls} pl-8`} placeholder="Search staff" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto border border-gray-200 rounded-lg p-2">
                {staffChoices.map((n) => {
                  const on = draft.staff.some((s) => s.toLowerCase() === n.toLowerCase());
                  const other = assignedTo.get(n.toLowerCase());
                  const elsewhere = other && other !== plans.find((p) => p.id === draft.id)?.name;
                  return (
                    <label key={n} className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer ${on ? 'bg-[#e8eaf6]' : 'hover:bg-gray-50'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggleStaff(n)} className="accent-[#1a237e]" />
                      <span className="truncate">{n}</span>
                      {elsewhere && !on && <span className="ml-auto text-[10px] text-amber-600 truncate" title={`Now on "${other}"`}>on {other}</span>}
                      {elsewhere && on && <span className="ml-auto text-[10px] text-amber-600">moves here</span>}
                    </label>
                  );
                })}
                {staffChoices.length === 0 && <div className="text-gray-400 px-2 py-1">No staff found</div>}
              </div>
              <p className="text-[11px] text-gray-500 mt-1">A staff member can have one target at a time; choosing them here removes them from their other target.</p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button type="button" onClick={() => setDraft(null)} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={save} disabled={busy} className="px-5 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50">
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
