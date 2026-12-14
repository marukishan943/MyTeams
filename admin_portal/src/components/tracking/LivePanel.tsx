import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import { CirclePause, Clock, MapPin, Navigation, Route as RouteIcon, Search, Smartphone, TriangleAlert, Users, Waypoints, X } from 'lucide-react';
import { trackingService, type LiveStaff, type TrackedStaff } from '../../services/trackingService';
import { BLUE, GREEN, GREY, RED, ago, fmtMin, inTeam, initials, km1, liveState, minutesSince, todayISO, useAddress, type LiveKind } from './common';
import { Avatar, TeamSelect, pinIcon, useMap } from './ui';

type Filter = 'all' | LiveKind;

export const LivePanel: React.FC<{
  slot: HTMLDivElement | null;
  staff: TrackedStaff[];
  teams: string[];
  team: string;
  onTeam: (t: string) => void;
  onRoute: (staffId: string) => void;
}> = ({ slot, staff, teams, team, onTeam, onRoute }) => {
  const { box, map, layer, ready } = useMap();
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const [rows, setRows] = useState<LiveStaff[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [cardPos, setCardPos] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const fitted = useRef(false);

  const load = useCallback(async () => {
    try {
      setRows(await trackingService.live());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 60000);
    return () => window.clearInterval(t);
  }, [load]);

  const people = useMemo(
    () => (rows ?? []).filter((r) => inTeam(team, r.full_name, r.reporting_head)).map((r) => ({ r, st: liveState(r) })),
    [rows, team],
  );
  const tracked = staff.filter((s) => s.tracking && s.active && inTeam(team, s.full_name, s.reporting_head)).length;
  const count = (k: LiveKind) => people.filter((p) => p.st.kind === k).length;
  const kmToday = people.reduce((n, p) => n + Number(p.r.km_total ?? 0), 0);
  const shown = people.filter(
    (p) => (filter === 'all' || p.st.kind === filter) && (!q.trim() || p.r.full_name.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const selected = people.find((p) => p.r.staff_id === sel) ?? null;

  // pins
  useEffect(() => {
    const lg = layer.current;
    if (!ready || !lg) return;
    lg.clearLayers();
    const pts: [number, number][] = [];
    for (const { r, st } of people) {
      if (r.lat == null || r.lng == null) continue;
      pts.push([r.lat, r.lng]);
      const isSel = r.staff_id === sel;
      L.marker([r.lat, r.lng], {
        icon: pinIcon({ color: st.color, text: initials(r.full_name), size: isSel ? 44 : 34, ring: isSel }),
        zIndexOffset: isSel ? 1000 : 0,
      })
        .on('click', () => setSel(r.staff_id))
        .addTo(lg);
    }
    if (pts.length && !fitted.current && map.current) {
      map.current.fitBounds(pts, { padding: [60, 60], maxZoom: 15 });
      fitted.current = true;
    }
  }, [people, sel, ready, layer, map]);

  // the selected person's route today (light line, like the design)
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    if (!routeLayer.current) routeLayer.current = L.layerGroup().addTo(m);
    const lg = routeLayer.current;
    lg.clearLayers();
    if (!sel) return;
    let alive = true;
    trackingService
      .dayRoute(sel, todayISO())
      .then((d) => {
        if (!alive) return;
        const used = d.flatMap((s) => s.points.filter((p) => p.used && !p.mock)).map((p) => [p.lat, p.lng] as [number, number]);
        if (used.length > 1) L.polyline(used, { color: '#3949ab', weight: 4, opacity: 0.55 }).addTo(lg);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sel, ready, map]);

  // keep the details card above the selected pin
  useEffect(() => {
    const m = map.current;
    if (!m || !selected || selected.r.lat == null || selected.r.lng == null) {
      setCardPos(null);
      return;
    }
    const ll: [number, number] = [selected.r.lat, selected.r.lng];
    const place = () => {
      const p = m.latLngToContainerPoint(ll);
      const size = m.getSize();
      // keep the card inside the map: below the pin when the pin is near the top, never past the sides
      setCardPos({ x: Math.min(Math.max(p.x, 160), Math.max(160, size.x - 160)), y: p.y, below: p.y < 350 });
    };
    place();
    m.on('move zoom resize', place);
    return () => {
      m.off('move zoom resize', place);
    };
  }, [selected, map]);

  const pick = (id: string) => {
    setSel(id);
    const p = people.find((x) => x.r.staff_id === id);
    if (p?.r.lat != null && p.r.lng != null && map.current) {
      const m = map.current;
      // leave room for the card above the pin
      const target = m.project([p.r.lat, p.r.lng], Math.max(m.getZoom(), 14)).subtract([0, 120]);
      m.setView(m.unproject(target, Math.max(m.getZoom(), 14)), Math.max(m.getZoom(), 14));
    }
  };

  const stats: { icon: typeof Users; tone: string; value: React.ReactNode; label: string }[] = [
    { icon: Users, tone: 'bg-indigo-50 text-[#3949ab]', value: <>{people.length}<span className="text-sm font-medium text-gray-400"> / {tracked}</span></>, label: 'On duty now' },
    { icon: Navigation, tone: 'bg-emerald-50 text-emerald-600', value: count('moving'), label: 'Moving' },
    { icon: CirclePause, tone: 'bg-blue-50 text-blue-600', value: count('still'), label: 'Still / at a visit' },
    { icon: Clock, tone: 'bg-gray-100 text-gray-500', value: count('stale'), label: `No update 15+ min` },
    { icon: TriangleAlert, tone: 'bg-rose-50 text-rose-600', value: count('alert'), label: 'Need attention' },
    { icon: Waypoints, tone: 'bg-amber-50 text-amber-600', value: <>{km1(kmToday)}<span className="text-sm font-medium text-gray-500"> km</span></>, label: 'Travelled today' },
  ];
  const chips: { id: Filter; label: React.ReactNode }[] = [
    { id: 'all', label: `All ${people.length}` },
    { id: 'moving', label: <><Dot c={GREEN} /> Moving {count('moving')}</> },
    { id: 'still', label: <><Dot c={BLUE} /> Still {count('still')}</> },
    { id: 'stale', label: <><Dot c={GREY} /> {count('stale')}</> },
    { id: 'alert', label: <><Dot c={RED} /> {count('alert')}</> },
  ];

  return (
    <div className="space-y-4">
      {slot &&
        createPortal(
          <>
            <span className="inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-600 shadow-sm">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-100" /> Live · refreshes every minute
            </span>
            <TeamSelect teams={teams} value={team} onChange={onTeam} />
          </>,
          slot,
        )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {stats.map(({ icon: Icon, tone, value, label }) => (
          <div key={label} className="flex items-center gap-3 bg-white rounded-2xl border border-gray-200 px-4 py-3.5 shadow-sm">
            <span className={`w-10 h-10 rounded-xl inline-flex items-center justify-center ${tone}`}>
              <Icon className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <div className="text-xl font-bold text-gray-900 leading-tight">{value}</div>
              <div className="text-xs text-gray-500 truncate">{label}</div>
            </div>
          </div>
        ))}
      </div>

      {error && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">{error}</div>}

      <div className="flex flex-col lg:flex-row gap-4" style={{ minHeight: 560 }}>
        <div className="lg:w-[360px] xl:w-[400px] shrink-0 bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col overflow-hidden" style={{ maxHeight: 'calc(100vh - 300px)', minHeight: 560 }}>
          <div className="p-3 space-y-3 border-b border-gray-100">
            <label className="flex items-center gap-2 h-10 px-3 rounded-xl border border-gray-200">
              <Search className="w-4 h-4 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff…" className="flex-1 text-sm outline-none bg-transparent" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setFilter(c.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                    filter === c.id ? 'bg-[#3949ab] text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {rows === null && <p className="p-4 text-sm text-gray-500">Loading…</p>}
            {rows !== null && shown.length === 0 && (
              <p className="p-4 text-sm text-gray-500">{people.length ? 'Nobody matches.' : 'Nobody is on duty right now.'}</p>
            )}
            {shown.map(({ r, st }) => (
              <button
                key={r.attendance_id}
                onClick={() => pick(r.staff_id)}
                className={`w-full text-left flex items-center gap-3 px-3 py-2.5 border-b border-gray-100 cursor-pointer ${
                  sel === r.staff_id ? 'bg-indigo-50/70 shadow-[inset_3px_0_0_#3949ab]' : 'hover:bg-gray-50'
                }`}
              >
                <Avatar name={r.full_name} dark dot={st.color} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-gray-900 truncate">{r.full_name}</div>
                  <div className={`text-xs truncate flex items-center gap-1 ${st.warn ? 'text-gray-700' : 'text-gray-500'}`}>
                    {st.warn && <TriangleAlert className="w-3.5 h-3.5 shrink-0" />} {st.line}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-gray-900">{km1(r.km_total)} km</div>
                  <div className="text-xs text-gray-500">
                    {ago(r.last_at)}
                    {r.battery_pct != null && (
                      <>
                        {' · '}
                        <span className={r.battery_pct < 20 ? 'text-rose-600 font-semibold' : ''}>{r.battery_pct}%</span>
                      </>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="relative flex-1 rounded-2xl overflow-hidden border border-gray-200 shadow-sm bg-gray-100" style={{ minHeight: 560 }}>
          <div ref={box} className="absolute inset-0" />
          {selected && cardPos && (
            <PinCard
              s={selected.r}
              color={selected.st.color}
              label={selected.st.label}
              x={cardPos.x}
              y={cardPos.y}
              below={cardPos.below}
              onClose={() => setSel(null)}
              onRoute={() => onRoute(selected.r.staff_id)}
            />
          )}
          <div className="absolute left-3 bottom-3 z-[500] flex items-center gap-3 px-3 py-1.5 rounded-xl bg-white/95 shadow text-xs text-gray-700">
            <span className="inline-flex items-center gap-1.5"><Dot c={GREEN} /> Moving</span>
            <span className="inline-flex items-center gap-1.5"><Dot c={BLUE} /> Still</span>
            <span className="inline-flex items-center gap-1.5"><Dot c={GREY} /> No update 15+ min</span>
            <span className="inline-flex items-center gap-1.5"><Dot c={RED} /> Alert</span>
          </div>
        </div>
      </div>
    </div>
  );
};

const Dot: React.FC<{ c: string }> = ({ c }) => <span className="w-2 h-2 rounded-full inline-block" style={{ background: c }} />;

const PinCard: React.FC<{
  s: LiveStaff;
  color: string;
  label: string;
  x: number;
  y: number;
  below: boolean;
  onClose: () => void;
  onRoute: () => void;
}> = ({ s, color, label, x, y, below, onClose, onRoute }) => {
  const address = useAddress(s.lat, s.lng);
  const kmh = Math.round((s.speed_mps ?? 0) * 3.6);
  const cell = (k: string, v: React.ReactNode) => (
    <div>
      <div className="text-[11px] text-gray-500">{k}</div>
      <div className="text-sm font-bold text-gray-900">{v}</div>
    </div>
  );
  return (
    <div
      className="absolute z-[600] w-[300px] bg-white rounded-2xl shadow-xl border border-gray-100 p-4"
      style={{ left: x, top: y, transform: below ? 'translate(-50%, 34px)' : 'translate(-50%, calc(-100% - 34px))' }}
    >
      <div className="flex items-center gap-2 mb-3">
        <span className="font-bold text-gray-900 truncate">{s.full_name}</span>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold uppercase" style={{ background: `${color}1f`, color }}>
          ● {label}
        </span>
        <button onClick={onClose} className="ml-auto text-gray-400 hover:text-gray-700 cursor-pointer" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {cell('Last update', ago(s.last_at))}
        {cell('Speed', `${kmh} km/h`)}
        {cell('Today', `${km1(s.km_total)} km`)}
        {cell('On duty', fmtMin(minutesSince(s.in_at)))}
        {cell('Battery', s.battery_pct != null ? `${s.battery_pct}%` : '–')}
        {cell('Accuracy', s.accuracy_m != null ? `±${Math.round(s.accuracy_m)} m` : '–')}
      </div>
      <div className="mt-3 flex gap-2 p-2.5 rounded-xl bg-gray-50 text-[13px] text-gray-700">
        <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-gray-500" />
        <span>{address ?? (s.lat != null ? `${s.lat.toFixed(5)}, ${s.lng?.toFixed(5)}` : 'No location yet')}</span>
      </div>
      <div className="mt-3 flex gap-2">
        <button onClick={onRoute} className="flex-1 inline-flex items-center justify-center gap-2 h-9 rounded-lg bg-[#3949ab] text-white text-sm font-semibold cursor-pointer hover:bg-[#303f9f]">
          <RouteIcon className="w-4 h-4" /> Open day route
        </button>
        {s.mobile ? (
          <a href={`tel:${s.mobile}`} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <Smartphone className="w-4 h-4" /> Call
          </a>
        ) : (
          <span className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-100 text-sm text-gray-300" title="No mobile number saved">
            <Smartphone className="w-4 h-4" /> Call
          </span>
        )}
      </div>
      {!below && <span className="absolute left-1/2 -bottom-2 w-4 h-4 bg-white border-r border-b border-gray-100 rotate-45 -translate-x-1/2" />}
    </div>
  );
};
