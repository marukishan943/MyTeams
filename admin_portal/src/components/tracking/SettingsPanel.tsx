import { useEffect, useState } from 'react';
import { trackingService, type TrackingSettings } from '../../services/trackingService';

/** Admin: how tracking works for this company (no allowance, no vehicle). */
const FIELDS: { key: keyof TrackingSettings; label: string; hint: string; type: 'int' | 'num' | 'time' }[] = [
  { key: 'track_min_move_m', label: 'Save a location every', hint: 'metres moved (20–1000), plus every corner. Applies from the next Punch In.', type: 'int' },
  { key: 'track_interval_s', label: 'Check and send every', hint: 'seconds (30–900). A "still here" point is saved every 10 minutes when not moving.', type: 'int' },
  { key: 'max_accuracy_m', label: 'Ignore locations less accurate than', hint: 'metres (10–200). Weak readings never count for km.', type: 'int' },
  { key: 'road_factor', label: 'Road correction for km', hint: '1.00–1.50 (straight lines between points × this). For information only.', type: 'num' },
  { key: 'late_after', label: 'Flag "Late in" after', hint: 'first Punch In after this time shows "Late in" in Attendance (information only).', type: 'time' },
  { key: 'auto_punch_out', label: 'Automatic punch out at', hint: 'a duty still open at this time is closed automatically.', type: 'time' },
  { key: 'retention_days', label: 'Keep route points for', hint: 'days (7–365). Km, punch times and alerts are kept.', type: 'int' },
];

export const SettingsPanel: React.FC<{ settings: TrackingSettings | null; onSaved: (s: TrackingSettings) => void }> = ({ settings, onSaved }) => {
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings) setForm(Object.fromEntries(FIELDS.map((f) => [f.key, String(settings[f.key] ?? '')])));
  }, [settings]);

  const save = async () => {
    const patch: Record<string, number | string> = {};
    for (const f of FIELDS) {
      const v = (form[f.key] ?? '').trim();
      if (!v || v === String(settings?.[f.key] ?? '')) continue;
      patch[f.key] = f.type === 'int' ? parseInt(v, 10) : f.type === 'num' ? parseFloat(v) : v.slice(0, 5);
    }
    if (!Object.keys(patch).length) {
      setMsg('Nothing changed.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      onSaved(await trackingService.saveSettings(patch as Partial<TrackingSettings>));
      setMsg('Saved.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return <p className="text-sm text-gray-500">Loading…</p>;
  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 max-w-3xl space-y-4">
      <div>
        <h2 className="text-base font-bold text-gray-900">Geo settings</h2>
        <p className="text-sm text-gray-500">
          Location is recorded only between Punch In and Punch Out. No geofence: people can punch in from anywhere. Punch In is refused while a fake GPS app is
          on. Who is tracked: Settings → Users → GPS Tracking. Who sees the team: Settings → Roles → Location Tracking.
        </p>
      </div>
      {FIELDS.map((f) => (
        <label key={f.key} className="grid grid-cols-1 sm:grid-cols-[240px_150px_1fr] items-center gap-2 text-sm">
          <span className="font-semibold text-gray-700">{f.label}</span>
          <input
            type={f.type === 'time' ? 'time' : 'text'}
            inputMode={f.type === 'time' ? undefined : 'decimal'}
            value={form[f.key] ?? ''}
            onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            className="h-10 px-3 text-sm border border-gray-200 rounded-xl"
          />
          <span className="text-xs text-gray-500">{f.hint}</span>
        </label>
      ))}
      <div className="flex items-center gap-3 pt-1">
        <button onClick={save} disabled={busy} className="h-10 px-5 rounded-xl bg-[#3949ab] text-white text-sm font-semibold cursor-pointer disabled:opacity-60">
          {busy ? 'Saving…' : 'Save'}
        </button>
        {msg && <span className="text-sm text-gray-600">{msg}</span>}
      </div>
    </div>
  );
};
