import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, Download, LocateFixed, Route as RouteIcon, ShieldAlert, Smartphone, TriangleAlert, WifiOff } from 'lucide-react';
import { trackingService, type ReportRow, type TrackedStaff, type TrackingAlert } from '../../services/trackingService';
import { addDays, fmtDate, fmtHm, fmtMin, fmtT, inTeam, todayISO } from './common';
import { Avatar, Chip, TeamSelect } from './ui';

const RangePicker: React.FC<{ from: string; to: string; onChange: (from: string, to: string) => void }> = ({ from, to, onChange }) => {
  const presets: [string, string, string][] = [
    ['Today', todayISO(), todayISO()],
    ['Last 7 days', addDays(todayISO(), -6), todayISO()],
    ['This month', `${todayISO().slice(0, 8)}01`, todayISO()],
    ['Last 30 days', addDays(todayISO(), -29), todayISO()],
  ];
  const input = 'h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm shadow-sm';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} className={input} aria-label="From" />
      <span className="text-gray-400">–</span>
      <input type="date" value={to} min={from} max={todayISO()} onChange={(e) => e.target.value && onChange(from, e.target.value)} className={input} aria-label="To" />
      {presets.map(([label, f, t]) => (
        <button
          key={label}
          onClick={() => onChange(f, t)}
          className={`px-3 py-1 rounded-full text-[13px] font-semibold cursor-pointer ${
            from === f && to === t ? 'bg-[#3949ab] text-white' : 'text-gray-700 hover:bg-gray-100'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------- alerts
const ALERT: Record<string, { icon: typeof WifiOff; text: string; tone: 'red' | 'amber' | 'grey' }> = {
  gps_off: { icon: WifiOff, text: 'GPS turned off', tone: 'amber' },
  mock: { icon: ShieldAlert, text: 'Fake GPS app used – location not recorded', tone: 'red' },
  permission_lost: { icon: LocateFixed, text: 'Location permission removed', tone: 'red' },
  fix_failed: { icon: TriangleAlert, text: 'Phone could not find the location', tone: 'grey' },
  auto_punch_out: { icon: Clock, text: 'Forgot to punch out – closed automatically', tone: 'amber' },
  clock_wrong: { icon: Clock, text: 'Phone time was wrong (times corrected)', tone: 'grey' },
  reboot: { icon: Smartphone, text: 'Phone restarted during duty', tone: 'grey' },
};

export const AlertsPanel: React.FC<{
  slot: HTMLDivElement | null;
  staff: TrackedStaff[];
  teams: string[];
  team: string;
  onTeam: (t: string) => void;
  onRoute: (staffId: string, date: string) => void;
}> = ({ slot, staff, teams, team, onTeam, onRoute }) => {
  const [from, setFrom] = useState(addDays(todayISO(), -6));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<TrackingAlert[] | null>(null);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('');

  useEffect(() => {
    let alive = true;
    setRows(null);
    trackingService
      .alerts(from, to)
      .then((r) => alive && setRows(r))
      .catch((e: Error) => alive && setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [from, to]);

  const head = useMemo(() => new Map(staff.map((s) => [s.id, s.reporting_head])), [staff]);
  const inScope = (rows ?? []).filter((a) => inTeam(team, a.full_name, head.get(a.staff_id)));
  const shown = inScope.filter((a) => !kind || a.kind === kind);
  const kinds = [...new Set(inScope.map((a) => a.kind))];

  return (
    <div className="space-y-4">
      {slot && createPortal(<TeamSelect teams={teams} value={team} onChange={onTeam} />, slot)}
      <div className="flex flex-wrap items-center gap-3">
        <RangePicker
          from={from}
          to={to}
          onChange={(f, t) => {
            setFrom(f);
            setTo(t);
          }}
        />
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm shadow-sm ml-auto">
          <option value="">All alerts ({inScope.length})</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {ALERT[k]?.text ?? k} ({inScope.filter((a) => a.kind === k).length})
            </option>
          ))}
        </select>
      </div>
      {msg && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">{msg}</div>}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[12px] text-gray-500 uppercase tracking-wide">
            <tr className="border-b border-gray-100">
              <th className="px-4 py-3 text-left font-semibold">When</th>
              <th className="px-3 py-3 text-left font-semibold">Staff</th>
              <th className="px-3 py-3 text-left font-semibold">Alert</th>
              <th className="px-3 py-3 text-left font-semibold">Status</th>
              <th className="px-4 py-3 text-right font-semibold">Route</th>
            </tr>
          </thead>
          <tbody>
            {rows === null && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  Loading…
                </td>
              </tr>
            )}
            {rows !== null && shown.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  No alerts in this period.
                </td>
              </tr>
            )}
            {shown.map((a) => {
              const def = ALERT[a.kind] ?? { icon: TriangleAlert, text: a.kind.replace(/_/g, ' '), tone: 'grey' as const };
              const Icon = def.icon;
              return (
                <tr key={a.id} className="border-b border-gray-100">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="font-semibold text-gray-900">{fmtT(a.t)}</div>
                    <div className="text-xs text-gray-500">{fmtDate(a.work_date)}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <Avatar name={a.full_name} size="sm" />
                      <span className="font-semibold text-gray-900 whitespace-nowrap">{a.full_name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <Chip tone={def.tone}>
                      <Icon className="w-3.5 h-3.5" /> {def.text}
                    </Chip>
                  </td>
                  <td className="px-3 py-3 text-gray-600">
                    {a.kind === 'gps_off'
                      ? a.resolved_at
                        ? `Back on after ${fmtMin((new Date(a.resolved_at).getTime() - new Date(a.t).getTime()) / 60000)}`
                        : 'Not back on'
                      : a.kind === 'mock'
                        ? a.review_status === 'valid'
                          ? 'Day marked valid'
                          : a.review_status === 'not_valid'
                            ? 'Day marked not valid'
                            : 'Needs your decision (Attendance)'
                        : ''}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => onRoute(a.staff_id, a.work_date)}
                      title="Open the route"
                      className="w-9 h-9 rounded-lg border border-gray-200 inline-flex items-center justify-center text-[#3949ab] cursor-pointer hover:bg-indigo-50"
                    >
                      <RouteIcon className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- reports
export const ReportsPanel: React.FC<{
  slot: HTMLDivElement | null;
  staff: TrackedStaff[];
  teams: string[];
  team: string;
  onTeam: (t: string) => void;
}> = ({ slot, staff, teams, team, onTeam }) => {
  const [from, setFrom] = useState(`${todayISO().slice(0, 8)}01`);
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let alive = true;
    setRows(null);
    trackingService
      .report(from, to)
      .then((r) => alive && setRows(r))
      .catch((e: Error) => alive && setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [from, to]);

  const head = useMemo(() => new Map(staff.map((s) => [s.id, s.reporting_head])), [staff]);
  const shown = (rows ?? []).filter((r) => inTeam(team, r.full_name, head.get(r.staff_id)));
  const tot = shown.reduce(
    (t, r) => ({ days: t.days + r.days, km: t.km + Number(r.km), min: t.min + Number(r.duty_min) }),
    { days: 0, km: 0, min: 0 },
  );

  const exportExcel = async () => {
    const XLSX = await import('xlsx');
    const aoa: (string | number)[][] = [
      ['Staff', 'Days on duty', 'Km', 'Hours on duty', 'Km per day', 'Automatic punch-outs', 'Fake GPS days', 'Not valid days'],
      ...shown.map((r) => [
        r.full_name,
        r.days,
        Number(Number(r.km).toFixed(1)),
        fmtHm(Number(r.duty_min)),
        r.days ? Number((Number(r.km) / r.days).toFixed(1)) : 0,
        r.auto_outs,
        r.fake_days,
        r.not_valid_days,
      ]),
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [22, 12, 10, 14, 12, 20, 14, 14].map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, 'Tracking report');
    XLSX.writeFile(wb, `tracking-report-${from}-to-${to}.xlsx`);
  };

  return (
    <div className="space-y-4">
      {slot &&
        createPortal(
          <>
            <TeamSelect teams={teams} value={team} onChange={onTeam} />
            <button
              onClick={exportExcel}
              disabled={!shown.length}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border-2 border-[#3949ab] bg-white text-sm font-semibold text-[#3949ab] cursor-pointer hover:bg-indigo-50 disabled:opacity-50"
            >
              <Download className="w-4 h-4" /> Export Excel
            </button>
          </>,
          slot,
        )}
      <RangePicker
        from={from}
        to={to}
        onChange={(f, t) => {
          setFrom(f);
          setTo(t);
        }}
      />
      {msg && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">{msg}</div>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          [String(tot.days), 'days on duty'],
          [`${tot.km.toFixed(1)} km`, 'travelled'],
          [fmtHm(tot.min), 'on duty'],
        ].map(([v, k]) => (
          <div key={k} className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3">
            <div className="text-xl font-bold text-gray-900">{v}</div>
            <div className="text-xs text-gray-500">{k}</div>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[12px] text-gray-500 uppercase tracking-wide">
            <tr className="border-b border-gray-100">
              <th className="px-4 py-3 text-left font-semibold">Staff</th>
              <th className="px-3 py-3 text-right font-semibold">Days</th>
              <th className="px-3 py-3 text-right font-semibold">Km</th>
              <th className="px-3 py-3 text-right font-semibold">On duty</th>
              <th className="px-3 py-3 text-right font-semibold">Km / day</th>
              <th className="px-3 py-3 text-right font-semibold">Auto punch-outs</th>
              <th className="px-3 py-3 text-right font-semibold">Fake GPS days</th>
              <th className="px-4 py-3 text-right font-semibold">Not valid</th>
            </tr>
          </thead>
          <tbody>
            {rows === null && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                  Loading…
                </td>
              </tr>
            )}
            {rows !== null && shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                  No duty in this period.
                </td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.staff_id} className="border-b border-gray-100">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Avatar name={r.full_name} size="sm" />
                    <span className="font-semibold text-gray-900">{r.full_name}</span>
                  </div>
                </td>
                <td className="px-3 py-3 text-right">{r.days}</td>
                <td className="px-3 py-3 text-right font-semibold">{Number(r.km).toFixed(1)}</td>
                <td className="px-3 py-3 text-right">{fmtHm(Number(r.duty_min))}</td>
                <td className="px-3 py-3 text-right">{r.days ? (Number(r.km) / r.days).toFixed(1) : '–'}</td>
                <td className="px-3 py-3 text-right">{r.auto_outs || '—'}</td>
                <td className={`px-3 py-3 text-right ${r.fake_days ? 'text-rose-600 font-semibold' : ''}`}>{r.fake_days || '—'}</td>
                <td className={`px-4 py-3 text-right ${r.not_valid_days ? 'text-rose-600 font-semibold' : ''}`}>{r.not_valid_days || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
