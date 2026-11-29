import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, History, Loader2, Lock, RefreshCw } from 'lucide-react';
import { Modal } from '../common/Modal';
import { confirmDialog } from '../common/confirmDialog';
import { platformService, type CompanyFeatures } from '../../services/platformService';
import { ALL_FEATURES, FEATURE_GROUPS, featureByKey, type FeatureInfo } from '../../lib/featureCatalog';
import type { PlatformCompany } from '../../types/crm';

/**
 * Platform owner: switch one company's features on / off.
 * Safeguards: a confirmation naming the company for every change, one change at a time, dependencies blocked here AND
 * in the database, the database refuses a change if the switch changed meanwhile, and every change is logged.
 */

const fmtWhen = (s: string) =>
  new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const errText = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  if (/platform_(get|set)_company_feature/.test(msg) && /(does not exist|could not find|schema cache)/i.test(msg)) {
    return 'The Features screen is not set up in the database yet. Run supabase_schema_platform_features.sql in the Supabase SQL editor once.';
  }
  return msg;
};

export const CompanyFeaturesModal: React.FC<{ company: PlatformCompany | null; onClose: () => void; onChanged?: (msg: string) => void }> = ({
  company,
  onClose,
  onChanged,
}) => {
  const [data, setData] = useState<CompanyFeatures | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!company) return;
    setLoading(true);
    setError('');
    try {
      setData(await platformService.getFeatures(company.id));
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [company]);

  useEffect(() => {
    setData(null);
    setNotice('');
    if (company) load();
  }, [company, load]);

  if (!company) return null;
  const flags = data?.flags || {};
  const isOn = (k: string) => flags[k] === true;

  /** why a switch cannot be flipped right now ('' = it can) */
  const blockedReason = (f: FeatureInfo): string => {
    if (!isOn(f.key) && f.needs && !isOn(f.needs)) return `Turn on "${featureByKey(f.needs)?.name || f.needs}" first.`;
    if (isOn(f.key)) {
      const dependant = ALL_FEATURES.find((x) => x.needs === f.key && isOn(x.key));
      if (dependant) return `Turn off "${dependant.name}" first.`;
    }
    return '';
  };

  const toggle = async (f: FeatureInfo) => {
    if (busyKey || !data) return;
    const current = isOn(f.key);
    const next = !current;
    const lines = [
      `${next ? 'Turn ON' : 'Turn OFF'} "${f.name}" for ${company.name}?`,
      '',
      f.what,
    ];
    if (next && f.afterOn) lines.push('', f.afterOn);
    if (f.impact === 'changes') lines.push('', 'This changes their screens or daily work. Check with the company first.');
    lines.push('', `${company.name} users see the change after they refresh.`);
    const ok = await confirmDialog(lines.join('\n'), {
      title: `${company.name}: ${f.name}`,
      confirmText: next ? 'Turn on' : 'Turn off',
      cancelText: 'Cancel',
      danger: f.impact === 'changes' || !next,
    });
    if (!ok) return;

    setBusyKey(f.key);
    setError('');
    setNotice('');
    try {
      const res = await platformService.setFeature(company.id, f.key, next, current);
      const msg = `${f.name} turned ${next ? 'ON' : 'OFF'} for ${company.name}.${res.note ? ` ${res.note}.` : ''}`;
      setNotice(msg);
      onChanged?.(msg);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusyKey('');
      await load(); // always show what the database really has now
    }
  };

  const unknown = Object.keys(flags).filter((k) => !featureByKey(k));
  const onCount = ALL_FEATURES.filter((f) => isOn(f.key)).length;

  return (
    <Modal isOpen={!!company} onClose={() => !busyKey && onClose()} title={`Features · ${company.name}`} maxWidth="2xl">
      <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto pr-1">
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">
            You are changing <b>{company.name}</b> only. Every change asks for confirmation and is saved in the history below.
          </div>
          <button type="button" onClick={load} title="Reload" className="p-1 rounded hover:bg-amber-100 cursor-pointer">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {notice && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">{notice}</div>}
        {error && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}

        {loading && !data && (
          <div className="py-10 text-center text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin mx-auto" />
          </div>
        )}

        {data && (
          <>
            <div className="text-gray-500">
              {onCount} of {ALL_FEATURES.length} features on.
              {data.warehouses !== null && ` Warehouses: ${data.warehouses}.`}
            </div>

            {FEATURE_GROUPS.map((g) => (
              <div key={g.title}>
                <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500 mb-1.5">{g.title}</div>
                <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {g.features.map((f) => {
                    const on = isOn(f.key);
                    const blocked = blockedReason(f);
                    const busy = busyKey === f.key;
                    return (
                      <div key={f.key} className="flex items-start gap-3 px-3 py-2.5">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-gray-900">{f.name}</span>
                            <span
                              className={`px-1.5 py-px rounded text-[10px] font-semibold ${
                                f.impact === 'adds' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {f.impact === 'adds' ? 'Adds an option' : 'Changes daily work'}
                            </span>
                          </div>
                          <div className="text-gray-500 mt-0.5">{f.what}</div>
                          {blocked && (
                            <div className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-1">
                              <Lock className="w-3 h-3" /> {blocked}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={on}
                          aria-label={`${f.name} for ${company.name}`}
                          disabled={!!busyKey || !!blocked}
                          onClick={() => toggle(f)}
                          title={blocked || (on ? 'On: click to turn off' : 'Off: click to turn on')}
                          className={`relative shrink-0 w-10 h-5.5 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                            on ? 'bg-emerald-500' : 'bg-gray-300'
                          }`}
                        >
                          {busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-white absolute inset-0 m-auto" />
                          ) : (
                            <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-all ${on ? 'left-5' : 'left-0.5'}`} />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {unknown.length > 0 && (
              <div className="text-[11px] text-gray-500">
                Other switches saved for this company (not changeable here): {unknown.map((k) => `${k} = ${flags[k] ? 'on' : 'off'}`).join(', ')}
              </div>
            )}

            <div>
              <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500 mb-1.5 flex items-center gap-1">
                <History className="w-3.5 h-3.5" /> History
              </div>
              {data.log.length === 0 ? (
                <div className="text-gray-400">No changes made from this screen yet.</div>
              ) : (
                <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {data.log.map((l, i) => (
                    <div key={i} className="px-3 py-1.5 flex flex-wrap gap-x-2">
                      <span className="font-semibold text-gray-800">{featureByKey(l.flag)?.name || l.flag}</span>
                      <span className={l.new_value ? 'text-emerald-700' : 'text-rose-700'}>turned {l.new_value ? 'ON' : 'OFF'}</span>
                      {l.note && <span className="text-gray-500">({l.note})</span>}
                      <span className="text-gray-400 ml-auto">
                        {l.changed_by || 'unknown'} · {fmtWhen(l.changed_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
