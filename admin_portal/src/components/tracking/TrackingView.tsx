import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ClipboardList, MapPin, RefreshCw, Route as RouteIcon, Settings2 } from 'lucide-react';
import {
  trackingService,
  type Attendance,
  type DaySession,
  type LiveStaff,
  type TrackedStaff,
  type TrackingSettings,
} from '../../services/trackingService';

/**
 * Field Tracking (company flag `geo_tracking`): live map of who is on duty, any person's day route
 * (the line goes only through the points the km was counted on), the attendance register, and – for
 * Admin – the tracking settings. Maps: OpenStreetMap via Leaflet (free, no key).
 */
type Tab = 'live' | 'route' | 'attendance' | 'settings';

const INDIGO = '#3949ab';
const GREEN = '#2e7d32';
const BLUE = '#1565c0';
const GREY = '#9e9e9e';
const RED = '#c62828';
const ORANGE = '#ef6c00';
const PURPLE = '#6a1b9a';
const STALE_MIN = 15;

const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const fmtT = (t?: string | null) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–');
const minutesSince = (t?: string | null) => (t ? (Date.now() - new Date(t).getTime()) / 60000 : Infinity);
const fmtMin = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')} min`);
const ago = (t?: string | null) => {
  const m = minutesSince(t);
  if (!Number.isFinite(m)) return '–';
  return m < 1 ? 'just now' : `${fmtMin(m)} ago`;
};
const metres = (a: [number, number], b: [number, number]) => {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const mapsLink = (lat?: number | null, lng?: number | null) =>
  lat != null && lng != null ? `https://www.google.com/maps?q=${lat},${lng}` : null;
const dutyMinutes = (a: Attendance) => ((a.out_at ? new Date(a.out_at).getTime() : Date.now()) - new Date(a.in_at).getTime()) / 60000;

function liveState(s: LiveStaff): { color: string; label: string } {
  if (s.is_mocked) return { color: RED, label: 'Fake GPS' };
  if (minutesSince(s.last_at) > STALE_MIN) return { color: GREY, label: s.last_at ? 'No update' : 'No location yet' };
  if (s.alert_count > 0) return { color: RED, label: 'Alert' };
  return (s.speed_mps ?? 0) > 1 ? { color: GREEN, label: 'Moving' } : { color: BLUE, label: 'Still' };
}

/** A Leaflet map for one panel (OpenStreetMap tiles); its layer group is redrawn on new data. */
function useMap() {
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: true }).setView([22.3039, 70.8022], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
    };
  }, []);
  return { box, map, layer };
}

const MapBox: React.FC<{ box: React.MutableRefObject<HTMLDivElement | null> }> = ({ box }) => (
  <div className="rounded-xl overflow-hidden border border-gray-200 shadow-sm" style={{ height: 460 }}>
    <div ref={box} className="w-full h-full" />
  </div>
);

export const TrackingView: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [tab, setTab] = useState<Tab>('live');
  const [staff, setStaff] = useState<TrackedStaff[]>([]);
  const [settings, setSettings] = useState<TrackingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  // route tab selection (also set from Live / Attendance "Route" buttons)
  const [routeStaff, setRouteStaff] = useState('');
  const [routeDate, setRouteDate] = useState(todayISO());

  useEffect(() => {
    trackingService
      .status()
      .then((s) => {
        if (!s.enabled) setError('GPS tracking is not switched on for this company.');
        setSettings(s.settings ?? null);
      })
      .catch((e: Error) => setError(e.message));
    trackingService
      .staff()
      .then((list) => {
        setStaff(list);
        setRouteStaff((cur) => cur || list[0]?.id || '');
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const openRoute = useCallback((staffId: string, date: string) => {
    setRouteStaff(staffId);
    setRouteDate(date);
    setTab('route');
  }, []);

  const tabs: { id: Tab; label: string; icon: typeof MapPin }[] = [
    { id: 'live', label: 'Live map', icon: MapPin },
    { id: 'route', label: 'Day route', icon: RouteIcon },
    { id: 'attendance', label: 'Attendance', icon: ClipboardList },
    ...(isAdmin ? [{ id: 'settings' as Tab, label: 'Settings', icon: Settings2 }] : []),
  ];

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Field Tracking</h1>
          <p className="text-xs text-gray-500">
            Location is recorded only between Punch In and Punch Out in the MyTeams mobile app.
          </p>
        </div>
        <div className="flex flex-wrap gap-1 bg-gray-100 p-1 rounded-lg">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                tab === id ? 'bg-white text-[#1a237e] shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-rose-50 text-rose-700 text-sm">{error}</div>}

      {tab === 'live' && <LivePanel onRoute={(id) => openRoute(id, todayISO())} />}
      {tab === 'route' && (
        <RoutePanel
          staff={staff}
          staffId={routeStaff}
          date={routeDate}
          onStaff={setRouteStaff}
          onDate={setRouteDate}
        />
      )}

      {tab === 'attendance' && <AttendancePanel onRoute={openRoute} />}
      {tab === 'settings' && isAdmin && <SettingsPanel settings={settings} onSaved={setSettings} />}
    </div>
  );
};

// ---------------------------------------------------------------- live
const LivePanel: React.FC<{ onRoute: (staffId: string) => void }> = ({ onRoute }) => {
  const { box, map, layer } = useMap();
  const [rows, setRows] = useState<LiveStaff[] | null>(null);
  const [msg, setMsg] = useState('');
  const fitted = useRef(false);

  const load = useCallback(async () => {
    try {
      const data = await trackingService.live();
      setRows(data);
      setMsg(`${data.length} on duty · refreshed ${fmtT(new Date().toISOString())} · refreshes every minute`);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 60000);
    return () => window.clearInterval(t);
  }, [load]);

  // pins: colour = moving / still / no update / alert; circle = GPS accuracy
  useEffect(() => {
    const lg = layer.current;
    if (!lg || !rows) return;
    lg.clearLayers();
    const pts: [number, number][] = [];
    for (const s of rows) {
      if (s.lat == null || s.lng == null) continue;
      const { color, label } = liveState(s);
      pts.push([s.lat, s.lng]);
      if (s.accuracy_m) L.circle([s.lat, s.lng], { radius: s.accuracy_m, color, weight: 1, fillOpacity: 0.08 }).addTo(lg);
      L.circleMarker([s.lat, s.lng], { radius: 9, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 })
        .bindTooltip(esc(s.full_name), { permanent: true, direction: 'top', offset: [0, -10] })
        .bindPopup(
          `<b>${esc(s.full_name)}</b><br>${label} · ${ago(s.last_at)}<br>±${Math.round(s.accuracy_m ?? 0)} m · battery ${
            s.battery_pct ?? '–'
          }%<br>Km today: ${s.km_total ?? 0}`,
        )
        .addTo(lg);
    }
    // fit once; later refreshes keep the admin's own zoom
    if (pts.length && !fitted.current && map.current) {
      map.current.fitBounds(pts, { padding: [50, 50], maxZoom: 15 });
      fitted.current = true;
    }
  }, [rows, layer, map]);

  return (
    <div className="space-y-3">
      <MapBox box={box} />
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <div className="px-4 py-2.5 text-xs text-gray-500 flex items-center justify-between gap-3">
          <span>{msg}</span>
          <button onClick={load} className="inline-flex items-center gap-1 text-[#3949ab] font-semibold cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
        {rows && rows.length === 0 && <p className="px-4 pb-4 text-sm text-gray-500">Nobody is on duty right now.</p>}
        {rows && rows.length > 0 && (
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Staff</th>
                <th className="px-3 py-2 text-left">Punch in</th>
                <th className="px-3 py-2 text-left">Now</th>
                <th className="px-3 py-2 text-left">Last update</th>
                <th className="px-3 py-2 text-right">Battery</th>
                <th className="px-3 py-2 text-right">Km</th>
                <th className="px-3 py-2 text-right">Alerts</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const st = liveState(s);
                return (
                  <tr key={s.attendance_id} className="border-t border-gray-100">
                    <td className="px-4 py-2 font-semibold text-gray-900">{s.full_name}</td>
                    <td className="px-3 py-2">
                      {fmtT(s.in_at)}
                      {s.in_status === 'mock' && <span className="ml-1 text-rose-600 font-semibold">fake GPS</span>}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: st.color }}>
                        <span className="w-2 h-2 rounded-full" style={{ background: st.color }} /> {st.label}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-600">{ago(s.last_at)}</td>
                    <td className="px-3 py-2 text-right">{s.battery_pct ?? '–'}%</td>
                    <td className="px-3 py-2 text-right font-semibold">{s.km_total ?? 0}</td>
                    <td className="px-3 py-2 text-right">{s.alert_count}</td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => onRoute(s.staff_id)} className="text-[#3949ab] font-semibold cursor-pointer hover:underline">
                        Route
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- day route
const WHY: Record<string, string> = {
  low_accuracy: 'weak signal',
  jump: 'impossible jump (too fast)',
  spike: 'GPS spike (jumped away and back)',
};

interface Stop {
  from: string;
  to: string;
  mins: number;
  lat: number;
  lng: number;
}

/** stops: stayed within 150 m for 10+ minutes, on trustworthy positions only (a spike must not split a stop) */
function findStops(s: DaySession): Stop[] {
  const trusted = s.points.filter((p) => !p.mock && (p.used || p.why === 'not_moved'));
  const out: Stop[] = [];
  let i = 0;
  while (i < trusted.length) {
    let j = i;
    while (j + 1 < trusted.length && metres([trusted[i].lat, trusted[i].lng], [trusted[j + 1].lat, trusted[j + 1].lng]) < 150) j++;
    const mins = (new Date(trusted[j].t).getTime() - new Date(trusted[i].t).getTime()) / 60000;
    if (mins >= 10) out.push({ from: trusted[i].t, to: trusted[j].t, mins, lat: trusted[i].lat, lng: trusted[i].lng });
    i = j + 1;
  }
  return out;
}

/** gaps: more than 15 min without any real point (a "still here" point comes every 10 min) */
function findGaps(s: DaySession): [number, number][] {
  const real = s.points.filter((p) => !p.mock);
  const out: [number, number][] = [];
  for (let i = 1; i < real.length; i++) {
    const t0 = new Date(real[i - 1].t).getTime();
    const t1 = new Date(real[i].t).getTime();
    if ((t1 - t0) / 60000 > STALE_MIN) out.push([t0, t1]);
  }
  return out;
}

const RoutePanel: React.FC<{
  staff: TrackedStaff[];
  staffId: string;
  date: string;
  onStaff: (id: string) => void;
  onDate: (d: string) => void;
}> = ({ staff, staffId, date, onStaff, onDate }) => {
  const { box, map, layer } = useMap();
  const [data, setData] = useState<DaySession[] | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!staffId || !date) return;
    let alive = true;
    setMsg('Loading…');
    trackingService
      .dayRoute(staffId, date)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setMsg('');
      })
      .catch((e: Error) => alive && setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [staffId, date]);

  const stops = useMemo(() => (data ?? []).flatMap(findStops), [data]);
  const events = useMemo(() => (data ?? []).flatMap((s) => s.events), [data]);
  const summary = useMemo(() => {
    if (!data) return null;
    return {
      km: data.reduce((n, s) => n + Number(s.attendance.km_total ?? 0), 0),
      duty: data.reduce((n, s) => n + dutyMinutes(s.attendance), 0),
      sessions: data.length,
      points: data.reduce((n, s) => n + s.points.length, 0),
      counted: data.reduce((n, s) => n + s.points.filter((p) => p.used).length, 0),
      gaps: data.reduce((n, s) => n + findGaps(s).length, 0),
      fake: data.reduce((n, s) => n + s.points.filter((p) => p.mock).length, 0),
    };
  }, [data]);

  useEffect(() => {
    const lg = layer.current;
    if (!lg) return;
    lg.clearLayers();
    if (!data) return;
    const all: [number, number][] = [];
    let stopNo = 0;
    for (const s of data) {
      const a = s.attendance;
      const gaps = findGaps(s);
      // the line goes only through counted points, so the line = the km; dashed red over a tracking gap
      const used = s.points.filter((p) => p.used);
      for (let i = 1; i < used.length; i++) {
        const t0 = new Date(used[i - 1].t).getTime();
        const t1 = new Date(used[i].t).getTime();
        const gap = gaps.some(([g0, g1]) => g0 >= t0 && g1 <= t1);
        L.polyline(
          [
            [used[i - 1].lat, used[i - 1].lng],
            [used[i].lat, used[i].lng],
          ],
          gap ? { color: RED, dashArray: '6 8', weight: 3 } : { color: INDIGO, weight: 5, opacity: 0.9 },
        ).addTo(lg);
      }
      for (const p of s.points) {
        if (p.mock) {
          L.circleMarker([p.lat, p.lng], { radius: 6, color: RED }).bindTooltip(`FAKE GPS – not counted · ${fmtT(p.t)}`).addTo(lg);
          continue;
        }
        all.push([p.lat, p.lng]);
        if (p.why && WHY[p.why]) {
          L.circleMarker([p.lat, p.lng], { radius: 4, color: ORANGE })
            .bindTooltip(`Not counted: ${WHY[p.why]} · ${fmtT(p.t)} · ±${Math.round(p.acc ?? 0)} m`)
            .addTo(lg);
        }
      }
      for (const st of findStops(s)) {
        stopNo++;
        L.marker([st.lat, st.lng], {
          icon: L.divIcon({
            className: '',
            html: `<div style="width:24px;height:24px;border-radius:50%;background:${PURPLE};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px #0004;display:flex;align-items:center;justify-content:center;font:700 11px sans-serif">${stopNo}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        })
          .bindTooltip(`Stop ${stopNo}: ${fmtT(st.from)}–${fmtT(st.to)} (${fmtMin(st.mins)})`)
          .addTo(lg);
      }
      const pin = (lat: number, lng: number, color: string, text: string) =>
        L.circleMarker([lat, lng], { radius: 9, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).bindPopup(text).addTo(lg);
      if (a.in_lat != null && a.in_lng != null)
        pin(
          a.in_lat,
          a.in_lng,
          GREEN,
          `<b>Punch in</b> ${fmtT(a.in_at)} · ±${Math.round(a.in_accuracy_m ?? 0)} m${a.in_status === 'mock' ? '<br><b style="color:#c62828">FAKE GPS</b>' : ''}`,
        );
      if (a.out_lat != null && a.out_lng != null)
        pin(
          a.out_lat,
          a.out_lng,
          RED,
          `<b>Punch out</b> ${fmtT(a.out_at)}${a.out_auto ? ' (automatic)' : ''}${a.out_mocked ? '<br><b style="color:#c62828">FAKE GPS</b>' : ''}`,
        );
    }
    if (all.length && map.current) map.current.fitBounds(all, { padding: [40, 40], maxZoom: 17 });
  }, [data, layer, map]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 bg-white rounded-xl border border-gray-200 shadow-sm p-3">
        <label className="text-xs font-semibold text-gray-600">
          Staff
          <select
            value={staffId}
            onChange={(e) => onStaff(e.target.value)}
            className="block mt-1 px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white min-w-[200px]"
          >
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name}
                {s.tracking ? '' : ' (tracking off)'}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-gray-600">
          Date
          <input
            type="date"
            value={date}
            max={todayISO()}
            onChange={(e) => onDate(e.target.value)}
            className="block mt-1 px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg"
          />
        </label>
        {msg && <span className="text-xs text-gray-500 pb-2">{msg}</span>}
      </div>
      {summary && summary.sessions > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {[
            ['Distance', `${summary.km.toFixed(2)} km`],
            ['On duty', fmtMin(summary.duty)],
            ['Sessions', summary.sessions],
            ['Locations', summary.points],
            ['Counted in km', summary.counted],
            ['Gaps > 15 min', summary.gaps],
            ['Fake GPS points', summary.fake],
          ].map(([k, v]) => (
            <div key={k as string} className="bg-white rounded-lg border border-gray-200 px-3 py-2">
              <div className="text-[11px] text-gray-500">{k}</div>
              <div className="text-base font-bold text-gray-900">{v}</div>
            </div>
          ))}
        </div>
      )}
      {summary && summary.sessions === 0 && <p className="text-sm text-gray-500">No duty on this day.</p>}
      <MapBox box={box} />
      {(stops.length > 0 || events.length > 0) && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">What</th>
                <th className="px-3 py-2 text-left">Time</th>
                <th className="px-3 py-2 text-left">Details</th>
              </tr>
            </thead>
            <tbody>
              {stops.map((st, k) => (
                <tr key={`s${k}`} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-semibold" style={{ color: PURPLE }}>
                    Stop {k + 1}
                  </td>
                  <td className="px-3 py-2">
                    {fmtT(st.from)} – {fmtT(st.to)} · {fmtMin(st.mins)}
                  </td>
                  <td className="px-3 py-2">
                    <a className="text-[#3949ab] hover:underline" target="_blank" rel="noreferrer" href={mapsLink(st.lat, st.lng) ?? '#'}>
                      {st.lat.toFixed(6)}, {st.lng.toFixed(6)}
                    </a>
                  </td>
                </tr>
              ))}
              {events.map((e, k) => (
                <tr key={`e${k}`} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-semibold text-orange-700">{e.kind.replace(/_/g, ' ')}</td>
                  <td className="px-3 py-2">{fmtT(e.t)}</td>
                  <td className="px-3 py-2 text-gray-500">{Object.keys(e.detail ?? {}).length ? JSON.stringify(e.detail) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- attendance
const AttendancePanel: React.FC<{ onRoute: (staffId: string, date: string) => void }> = ({ onRoute }) => {
  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState<Attendance[] | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let alive = true;
    setMsg('Loading…');
    trackingService
      .attendance(date)
      .then((r) => {
        if (!alive) return;
        setRows(r);
        setMsg('');
      })
      .catch((e: Error) => alive && setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [date]);

  const place = (lat: number | null, lng: number | null) => {
    const href = mapsLink(lat, lng);
    return href ? (
      <a className="text-[#3949ab] hover:underline" target="_blank" rel="noreferrer" href={href}>
        map
      </a>
    ) : (
      '–'
    );
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
      <div className="flex items-end gap-3 p-3">
        <label className="text-xs font-semibold text-gray-600">
          Date
          <input
            type="date"
            value={date}
            max={todayISO()}
            onChange={(e) => setDate(e.target.value)}
            className="block mt-1 px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg"
          />
        </label>
        {msg && <span className="text-xs text-gray-500 pb-2">{msg}</span>}
      </div>
      {rows && rows.length === 0 && <p className="px-4 pb-4 text-sm text-gray-500">No attendance on this date.</p>}
      {rows && rows.length > 0 && (
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-500 uppercase">
            <tr>
              <th className="px-4 py-2 text-left">Staff</th>
              <th className="px-3 py-2 text-left">In</th>
              <th className="px-3 py-2 text-left">In place</th>
              <th className="px-3 py-2 text-left">Out</th>
              <th className="px-3 py-2 text-left">Out place</th>
              <th className="px-3 py-2 text-right">Duty</th>
              <th className="px-3 py-2 text-right">Km</th>
              <th className="px-3 py-2 text-left">Vehicle</th>
              <th className="px-3 py-2 text-left">Device</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-t border-gray-100">
                <td className="px-4 py-2 font-semibold text-gray-900">{a.staff_name}</td>
                <td className="px-3 py-2">
                  {fmtT(a.in_at)}
                  {a.in_status === 'mock' && <span className="ml-1 text-rose-600 font-semibold">fake GPS</span>}
                </td>
                <td className="px-3 py-2">{place(a.in_lat, a.in_lng)}</td>
                <td className="px-3 py-2">
                  {a.out_at ? (
                    <>
                      {fmtT(a.out_at)}
                      {a.out_auto && <span className="ml-1 text-gray-500">(auto)</span>}
                    </>
                  ) : (
                    <span className="text-emerald-700 font-semibold">on duty</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {place(a.out_lat, a.out_lng)}
                  {a.out_mocked && <span className="ml-1 text-rose-600 font-semibold">fake GPS</span>}
                </td>
                <td className="px-3 py-2 text-right">{fmtMin(dutyMinutes(a))}</td>
                <td className="px-3 py-2 text-right font-semibold">{a.km_total ?? '–'}</td>
                <td className="px-3 py-2">{a.vehicle ?? ''}</td>
                <td className="px-3 py-2 text-gray-500">{a.device_info ?? ''}</td>
                <td className="px-3 py-2 text-right">
                  <button onClick={() => onRoute(a.staff_id, a.work_date)} className="text-[#3949ab] font-semibold cursor-pointer hover:underline">
                    Route
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- settings (Admin)
const FIELDS: { key: keyof TrackingSettings; label: string; hint: string; type: 'int' | 'num' | 'time' }[] = [
  { key: 'track_min_move_m', label: 'Save a location every', hint: 'metres moved (20–1000). Applies from the next Punch In.', type: 'int' },
  { key: 'track_interval_s', label: 'Status check / upload every', hint: 'seconds (30–900). Applies from the next Punch In.', type: 'int' },
  { key: 'max_accuracy_m', label: 'Ignore locations less accurate than', hint: 'metres (10–200)', type: 'int' },
  { key: 'road_factor', label: 'Road correction for km', hint: '1.00–1.50 (straight lines × this)', type: 'num' },
  { key: 'auto_punch_out', label: 'Automatic punch out at', hint: 'days still open at this time are closed', type: 'time' },
  { key: 'retention_days', label: 'Keep route points for', hint: 'days (7–365). Km, punch times and alerts are kept.', type: 'int' },
];

const SettingsPanel: React.FC<{ settings: TrackingSettings | null; onSaved: (s: TrackingSettings) => void }> = ({ settings, onSaved }) => {
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, String(settings[f.key] ?? '')])));
  }, [settings]);

  const save = async () => {
    const patch: Record<string, number | string> = {};
    for (const f of FIELDS) {
      const v = (form[f.key] ?? '').trim();
      if (!v) continue;
      patch[f.key] = f.type === 'int' ? parseInt(v, 10) : f.type === 'num' ? parseFloat(v) : v;
    }
    setBusy(true);
    setMsg('');
    try {
      const s = await trackingService.saveSettings(patch as Partial<TrackingSettings>);
      onSaved(s);
      setMsg('Saved.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return <p className="text-sm text-gray-500">Loading…</p>;
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 max-w-2xl space-y-3">
      <h2 className="text-sm font-bold text-gray-900">Tracking settings</h2>
      {FIELDS.map((f) => (
        <label key={f.key} className="grid grid-cols-1 sm:grid-cols-[220px_140px_1fr] items-center gap-2 text-xs">
          <span className="font-semibold text-gray-700">{f.label}</span>
          <input
            type={f.type === 'time' ? 'time' : 'text'}
            inputMode={f.type === 'time' ? undefined : 'decimal'}
            value={form[f.key] ?? ''}
            onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            className="px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg"
          />
          <span className="text-gray-500">{f.hint}</span>
        </label>
      ))}
      <div className="flex items-center gap-3 pt-2">
        <button
          onClick={save}
          disabled={busy}
          className="px-4 py-2 rounded-lg bg-[#1a237e] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {msg && <span className="text-xs text-gray-600">{msg}</span>}
      </div>
    </div>
  );
};

export default TrackingView;
