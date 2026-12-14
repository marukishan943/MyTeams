import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, MapPin, Route as RouteIcon, Search, Shield, ShieldAlert, X } from 'lucide-react';
import { trackingService, type RegisterRow } from '../../services/trackingService';
import { fmtHm, fmtT, inTeam, lookupAddress, minutesSince, shortAddress, todayISO, useAddress } from './common';
import { Avatar, Chip, DateNav, TeamSelect } from './ui';

type Day = 'absent' | 'on_duty' | 'present' | 'decision' | 'not_valid';
interface Row {
  r: RegisterRow;
  day: Day;
  dutyMin: number;
  km: number;
  mocks: number;
  gpsOff: number;
  late: boolean;
  auto: boolean;
  noUpdate: number | null;
  warn: boolean;
  validBy: string | null;
  note: string | null;
}

const localHm = (t: string) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function toRow(r: RegisterRow, lateAfter: string): Row {
  const s = r.sessions;
  const first = s[0];
  const last = s[s.length - 1];
  const open = !!last && !last.out_at;
  const mocks = s.reduce((n, x) => n + (x.mocks || 0), 0);
  const gpsOff = s.reduce((n, x) => n + Number(x.gps_off_min || 0), 0);
  const late = !!first && localHm(first.in_at) > lateAfter.slice(0, 5);
  const auto = s.some((x) => x.out_auto);
  const lastSeen = last ? last.last_at ?? last.in_at : null;
  const noUpdate = open && minutesSince(lastSeen) > 15 ? minutesSince(lastSeen) : null;
  const mocked = s.filter((x) => x.mocks > 0);
  const notValid = mocked.some((x) => x.review_status === 'not_valid');
  const decided = mocked.length > 0 && mocked.every((x) => x.review_status);
  let day: Day = 'present';
  if (!s.length) day = 'absent';
  else if (mocks > 0 && notValid) day = 'not_valid';
  else if (mocks > 0 && !decided) day = 'decision';
  else if (open) day = 'on_duty';
  return {
    r,
    day,
    dutyMin: s.reduce((n, x) => n + ((x.out_at ? new Date(x.out_at).getTime() : Date.now()) - new Date(x.in_at).getTime()) / 60000, 0),
    km: s.reduce((n, x) => n + Number(x.km ?? 0), 0),
    mocks,
    gpsOff,
    late,
    auto,
    noUpdate,
    warn: gpsOff > 0 || late || auto || noUpdate != null,
    validBy: decided && !notValid ? mocked[0]?.reviewed_by ?? null : null,
    note: mocked.find((x) => x.review_note)?.review_note ?? null,
  };
}

type Filter = 'all' | 'fake' | 'warn' | 'absent';

export const AttendancePanel: React.FC<{
  slot: HTMLDivElement | null;
  teams: string[];
  team: string;
  onTeam: (t: string) => void;
  onRoute: (staffId: string, date: string) => void;
  lateAfter: string;
}> = ({ slot, teams, team, onTeam, onRoute, lateAfter }) => {
  const [date, setDate] = useState(todayISO());
  const [data, setData] = useState<RegisterRow[] | null>(null);
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [notValidFor, setNotValidFor] = useState<Row | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setMsg('Loading…');
    try {
      setData(await trackingService.register(date));
      setMsg('');
    } catch (e) {
      setMsg((e as Error).message);
    }
  }, [date]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const rows = useMemo(
    () => (data ?? []).filter((r) => inTeam(team, r.full_name, r.reporting_head)).map((r) => toRow(r, lateAfter)),
    [data, team, lateAfter],
  );
  const n = {
    all: rows.length,
    fake: rows.filter((x) => x.mocks > 0).length,
    warn: rows.filter((x) => x.warn).length,
    absent: rows.filter((x) => x.day === 'absent').length,
  };
  const shown = rows.filter(
    (x) =>
      (filter === 'all' || (filter === 'fake' ? x.mocks > 0 : filter === 'warn' ? x.warn : x.day === 'absent')) &&
      (!q.trim() || x.r.full_name.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const decisions = rows.filter((x) => x.day === 'decision');
  const present = shown.filter((x) => x.day !== 'absent');
  const totalKm = present.reduce((s, x) => s + x.km, 0);
  const totalMin = present.reduce((s, x) => s + x.dutyMin, 0);

  const decide = async (x: Row, valid: boolean, note?: string) => {
    setBusy(x.r.staff_id);
    try {
      await trackingService.reviewDay(x.r.staff_id, date, valid, note);
      setNotValidFor(null);
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const exportExcel = async () => {
    const XLSX = await import('xlsx');
    const place = async (lat: number | null, lng: number | null) =>
      lat == null || lng == null ? '' : (await lookupAddress(lat, lng)) ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const aoa: (string | number)[][] = [['Staff', 'Punch in', 'In place', 'Punch out', 'Out place', 'On duty', 'Km', 'Flags', 'Day', 'Note']];
    for (const x of shown) {
      const s = x.r.sessions;
      const first = s[0];
      const last = s[s.length - 1];
      aoa.push([
        x.r.full_name,
        first ? fmtT(first.in_at) : '',
        first ? await place(first.in_lat, first.in_lng) : '',
        last ? (last.out_at ? fmtT(last.out_at) : 'Still on duty') : '',
        last?.out_at ? (last.out_auto && last.out_lat == null ? 'Auto punch-out' : await place(last.out_lat, last.out_lng)) : '',
        first ? fmtHm(x.dutyMin) : '',
        first ? Number(x.km.toFixed(1)) : '',
        flagTexts(x).join(', '),
        DAY_TEXT[x.day],
        x.note ?? '',
      ]);
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [20, 10, 40, 12, 40, 10, 8, 34, 14, 30].map((w) => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, 'Attendance');
    XLSX.writeFile(wb, `attendance-${date}.xlsx`);
  };

  const chip = (id: Filter, label: React.ReactNode, tone = '') => (
    <button
      key={id}
      onClick={() => setFilter(id)}
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[13px] font-semibold cursor-pointer ${
        filter === id ? 'bg-[#3949ab] text-white' : tone || 'bg-transparent text-gray-700 hover:bg-gray-100'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      {slot &&
        createPortal(
          <button
            onClick={exportExcel}
            disabled={!rows.length}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border-2 border-[#3949ab] bg-white text-sm font-semibold text-[#3949ab] cursor-pointer hover:bg-indigo-50 disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> Export Excel
          </button>,
          slot,
        )}

      <div className="flex flex-wrap items-center gap-2">
        <DateNav value={date} onChange={setDate} />
        <TeamSelect teams={teams} value={team} onChange={onTeam} />
        <div className="flex flex-wrap items-center gap-1 ml-1">
          {chip('all', `All ${n.all}`)}
          {chip('fake', <><Shield className="w-3.5 h-3.5" /> Fake GPS {n.fake}</>, 'bg-rose-50 text-rose-600 hover:bg-rose-100')}
          {chip('warn', `With warnings ${n.warn}`)}
          {chip('absent', `Absent ${n.absent}`)}
        </div>
        <label className="flex items-center gap-2 h-10 px-3 ml-auto rounded-xl border border-gray-200 bg-white w-full sm:w-72">
          <Search className="w-4 h-4 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff…" className="flex-1 text-sm outline-none bg-transparent" />
        </label>
      </div>

      {decisions.length > 0 && (
        <div className="flex items-center gap-4 p-4 rounded-2xl border border-rose-200 bg-rose-50">
          <span className="w-11 h-11 rounded-xl bg-rose-600 text-white inline-flex items-center justify-center shrink-0">
            <Shield className="w-6 h-6" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="font-bold text-gray-900">
              {decisions.length} day{decisions.length > 1 ? 's need' : ' needs'} your decision
            </div>
            <div className="text-sm text-gray-700">
              {decisions[0].r.full_name} used a fake GPS (mock location) app {decisions[0].mocks} time{decisions[0].mocks > 1 ? 's' : ''} during duty.
              Those locations were not recorded. Open the route, then mark the day valid or not valid.
              {decisions.length > 1 ? ` (+${decisions.length - 1} more)` : ''}
            </div>
          </div>
          <button onClick={() => setFilter('fake')} className="h-10 px-5 rounded-xl border-2 border-rose-500 bg-white text-rose-600 font-semibold text-sm cursor-pointer hover:bg-rose-50">
            Review
          </button>
        </div>
      )}

      {msg && <div className="text-sm text-gray-600">{msg}</div>}

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[12px] text-gray-500 uppercase tracking-wide">
            <tr className="border-b border-gray-100">
              <th className="px-4 py-3 text-left font-semibold">Staff</th>
              <th className="px-2.5 py-3 text-left font-semibold">Punch in</th>
              <th className="px-2.5 py-3 text-left font-semibold">Punch out</th>
              <th className="px-2.5 py-3 text-left font-semibold">On duty</th>
              <th className="px-2.5 py-3 text-right font-semibold">Km</th>
              <th className="px-2.5 py-3 text-left font-semibold">Flags</th>
              <th className="px-2.5 py-3 text-left font-semibold">Day</th>
              <th className="px-4 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data !== null && shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                  {rows.length ? 'Nobody matches.' : 'Nobody is tracked yet. Turn on "GPS Tracking" for people in Settings → Users.'}
                </td>
              </tr>
            )}
            {shown.map((x) => {
              const s = x.r.sessions;
              const first = s[0];
              const last = s[s.length - 1];
              const decision = x.day === 'decision';
              return (
                <tr key={x.r.staff_id} className={`border-b border-gray-100 ${decision ? 'bg-rose-50/60' : ''}`}>
                  <td className="pl-4 pr-2 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={x.r.full_name} size="sm" />
                      <span className="font-semibold text-gray-900 whitespace-nowrap">{x.r.full_name}</span>
                    </div>
                  </td>
                  <td className="px-2.5 py-3">
                    {first ? (
                      <>
                        <div className="font-semibold text-gray-900">{fmtT(first.in_at)}</div>
                        <Place lat={first.in_lat} lng={first.in_lng} />
                      </>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-3">
                    {!last ? (
                      <span className="text-gray-400">—</span>
                    ) : !last.out_at ? (
                      <>
                        <div className="font-semibold text-gray-900">—</div>
                        <div className="text-xs text-gray-500">Still on duty</div>
                      </>
                    ) : (
                      <>
                        <div className="font-semibold text-gray-900">{fmtT(last.out_at)}</div>
                        {last.out_auto && last.out_lat == null ? (
                          <div className="text-xs text-gray-500 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" /> Auto punch-out
                          </div>
                        ) : (
                          <Place lat={last.out_lat} lng={last.out_lng} />
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-2.5 py-3 text-gray-800 whitespace-nowrap">{first ? fmtHm(x.dutyMin) : ''}</td>
                  <td className="px-2.5 py-3 text-right text-gray-800">{first ? x.km.toFixed(1) : ''}</td>
                  <td className="px-2.5 py-3">
                    <div className="flex flex-wrap gap-1 max-w-[170px]">
                      {x.mocks > 0 && (
                        <Chip tone="red">
                          <ShieldAlert className="w-3.5 h-3.5" /> Fake GPS {x.mocks}× during duty
                        </Chip>
                      )}
                      {x.gpsOff > 0 && <Chip tone="amber">GPS off {Math.round(x.gpsOff)} min</Chip>}
                      {x.late && <Chip tone="amber">Late in</Chip>}
                      {x.auto && <Chip tone="amber">Auto punch-out</Chip>}
                      {x.noUpdate != null && <Chip tone="grey">No update {Math.round(x.noUpdate)} min</Chip>}
                      {!x.mocks && !x.warn && first && <span className="text-gray-300">—</span>}
                    </div>
                  </td>
                  <td className="px-2.5 py-3">
                    <DayChip x={x} />
                  </td>
                  <td className="pl-2 pr-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      {first && (
                        <button
                          onClick={() => onRoute(x.r.staff_id, date)}
                          title="Open the route"
                          className="w-9 h-9 rounded-lg border border-gray-200 inline-flex items-center justify-center text-[#3949ab] cursor-pointer hover:bg-indigo-50"
                        >
                          <RouteIcon className="w-4 h-4" />
                        </button>
                      )}
                      {decision && (
                        <>
                          <button
                            disabled={busy === x.r.staff_id}
                            onClick={() => decide(x, true)}
                            className="inline-flex items-center gap-1 h-8 px-2 whitespace-nowrap rounded-lg border border-emerald-300 bg-white text-emerald-700 text-[13px] font-semibold cursor-pointer hover:bg-emerald-50 disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" /> Valid
                          </button>
                          <button
                            disabled={busy === x.r.staff_id}
                            onClick={() => setNotValidFor(x)}
                            className="inline-flex items-center gap-1 h-8 px-2 whitespace-nowrap rounded-lg border border-rose-300 bg-white text-rose-600 text-[13px] font-semibold cursor-pointer hover:bg-rose-50 disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" /> Not valid
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-col md:flex-row justify-between gap-2 px-4 py-3 text-sm text-gray-600">
          <span>
            {present.length} of {rows.length} staff · totals: <b className="text-gray-900">{totalKm.toFixed(1)} km</b> ·{' '}
            <b className="text-gray-900">{fmtHm(totalMin)}</b> on duty
          </span>
          <span className="text-gray-500">Only fake-GPS days need a decision · Valid = counts as present · Not valid = not counted (note required)</span>
        </div>
      </div>

      {notValidFor && <NotValidDialog row={notValidFor} busy={busy === notValidFor.r.staff_id} onCancel={() => setNotValidFor(null)} onSave={(note) => decide(notValidFor, false, note)} />}
    </div>
  );
};

const DAY_TEXT: Record<Day, string> = {
  absent: 'Absent',
  on_duty: 'On duty',
  present: 'Present',
  decision: 'Your decision',
  not_valid: 'Not valid',
};

const flagTexts = (x: Row) =>
  [
    x.mocks > 0 ? `Fake GPS ${x.mocks}× during duty` : '',
    x.gpsOff > 0 ? `GPS off ${Math.round(x.gpsOff)} min` : '',
    x.late ? 'Late in' : '',
    x.auto ? 'Auto punch-out' : '',
    x.noUpdate != null ? `No update ${Math.round(x.noUpdate)} min` : '',
  ].filter(Boolean);

const DayChip: React.FC<{ x: Row }> = ({ x }) => {
  switch (x.day) {
    case 'absent':
      return <Chip tone="grey">Absent</Chip>;
    case 'on_duty':
      return <Chip tone="blue">On duty</Chip>;
    case 'decision':
      return <Chip tone="red">Your decision</Chip>;
    case 'not_valid':
      return (
        <span title={x.note ?? ''}>
          <Chip tone="red">Not valid</Chip>
        </span>
      );
    default:
      return (
        <span title={x.validBy ? `Fake GPS day marked valid by ${x.validBy}` : ''}>
          <Chip tone="green">Present{x.validBy ? ' · valid' : ''}</Chip>
        </span>
      );
  }
};

const Place: React.FC<{ lat: number | null; lng: number | null }> = ({ lat, lng }) => {
  const a = useAddress(lat, lng);
  if (lat == null || lng == null) return null;
  return (
    <div className="text-xs text-gray-500 flex items-center gap-1 max-w-[165px]">
      <MapPin className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">{shortAddress(a) ?? `${lat.toFixed(4)}, ${lng.toFixed(4)}`}</span>
    </div>
  );
};

const NotValidDialog: React.FC<{ row: Row; busy: boolean; onCancel: () => void; onSave: (note: string) => void }> = ({ row, busy, onCancel, onSave }) => {
  const [note, setNote] = useState('');
  return (
    <div className="fixed inset-0 z-[2000] bg-black/40 flex items-center justify-center p-4" onClick={onCancel}>
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-gray-900">Mark the day not valid</h3>
        <p className="text-sm text-gray-600">
          {row.r.full_name} used a fake GPS app {row.mocks} time{row.mocks > 1 ? 's' : ''} during duty. A day marked not valid is not counted. Please
          write why.
        </p>
        <textarea
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          placeholder="Note (required)"
          className="w-full px-3 py-2 text-sm border border-gray-200 rounded-xl outline-none focus:border-[#3949ab]"
        />
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="h-10 px-4 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 cursor-pointer">
            Cancel
          </button>
          <button
            disabled={!note.trim() || busy}
            onClick={() => onSave(note.trim())}
            className="h-10 px-4 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Not valid'}
          </button>
        </div>
      </div>
    </div>
  );
};
