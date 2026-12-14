import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import { Check, ChevronDown, Download, Flag, Pause, Play, Square, TriangleAlert, Waypoints, WifiOff } from 'lucide-react';
import { trackingService, type DaySession, type DayVisit, type TrackedStaff } from '../../services/trackingService';
import { GREEN, INDIGO, ORANGE, PURPLE, RED, analyseDay, esc, fmtMin, fmtT, initials, useAddress, type TimelineItem } from './common';
import { Avatar, DateNav, SVG, pinIcon, useMap } from './ui';

export const RoutePanel: React.FC<{
  slot: HTMLDivElement | null;
  staff: TrackedStaff[];
  staffId: string;
  date: string;
  onStaff: (id: string) => void;
  onDate: (d: string) => void;
}> = ({ slot, staff, staffId, date, onStaff, onDate }) => {
  const { box, map, layer, ready } = useMap();
  const replayLayer = useRef<L.LayerGroup | null>(null);
  const page = useRef<HTMLDivElement | null>(null);
  const [data, setData] = useState<DaySession[] | null>(null);
  const [visits, setVisits] = useState<DayVisit[]>([]);
  const [msg, setMsg] = useState('');
  const [exporting, setExporting] = useState(false);
  const person = staff.find((s) => s.id === staffId);

  useEffect(() => {
    if (!staffId || !date) return;
    let alive = true;
    setMsg('Loading…');
    setData(null);
    Promise.all([trackingService.dayRoute(staffId, date), trackingService.dayVisits(staffId, date).catch(() => [] as DayVisit[])])
      .then(([d, v]) => {
        if (!alive) return;
        setData(d);
        setVisits(v);
        setMsg('');
      })
      .catch((e: Error) => alive && setMsg(e.message));
    return () => {
      alive = false;
    };
  }, [staffId, date]);

  const day = useMemo(() => (data ? analyseDay(data, visits) : null), [data, visits]);

  // draw the day
  useEffect(() => {
    const lg = layer.current;
    if (!ready || !lg) return;
    lg.clearLayers();
    if (!data || !day) return;
    const bounds: [number, number][] = [];
    for (const s of data) {
      const used = s.points.filter((p) => p.used && !p.mock);
      for (let i = 1; i < used.length; i++) {
        const a = used[i - 1];
        const b = used[i];
        const t0 = new Date(a.t).getTime();
        const t1 = new Date(b.t).getTime();
        const gap = day.gaps.some((g) => g.from < t1 && g.to > t0);
        L.polyline(
          [
            [a.lat, a.lng],
            [b.lat, b.lng],
          ],
          gap ? { color: RED, weight: 4, dashArray: '8 10' } : { color: INDIGO, weight: 5, opacity: 0.95 },
        ).addTo(lg);
      }
      used.forEach((p, i) => {
        bounds.push([p.lat, p.lng]);
        if (i % 3 === 0) L.circleMarker([p.lat, p.lng], { radius: 4, color: INDIGO, weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(fmtT(p.t)).addTo(lg);
      });
      const a = s.attendance;
      if (a.in_lat != null && a.in_lng != null) {
        bounds.push([a.in_lat, a.in_lng]);
        L.marker([a.in_lat, a.in_lng], { icon: pinIcon({ color: GREEN, size: 34, html: SVG.flag }) })
          .bindTooltip(`Punch in ${fmtT(a.in_at)}`)
          .addTo(lg);
      }
      if (a.out_lat != null && a.out_lng != null) {
        bounds.push([a.out_lat, a.out_lng]);
        L.marker([a.out_lat, a.out_lng], { icon: pinIcon({ color: RED, size: 34, html: SVG.stop }) })
          .bindTooltip(`Punch out ${fmtT(a.out_at)}${a.out_auto ? ' (automatic)' : ''}`)
          .addTo(lg);
      }
    }
    for (const st of day.stops) {
      L.marker([st.lat, st.lng], { icon: pinIcon({ color: PURPLE, size: 30, text: String(st.no) }), zIndexOffset: 500 })
        .bindTooltip(`Stop ${st.no} · ${fmtMin((st.to - st.from) / 60000)} · ${fmtT(st.from)}–${fmtT(st.to)}`)
        .addTo(lg);
    }
    for (const v of day.visits) {
      if (v.lat == null || v.lng == null) continue;
      const atLead = v.awayM != null && v.awayM <= 300;
      L.marker([v.lat, v.lng], { icon: pinIcon({ color: atLead ? '#10b981' : ORANGE, size: 28, html: atLead ? SVG.check : SVG.warn }), zIndexOffset: 400 })
        .bindTooltip(`Visit: ${esc(v.visit.lead_name ?? 'lead')}${v.awayM != null ? ` · ${v.awayM < 1000 ? `${Math.round(v.awayM)} m` : `${(v.awayM / 1000).toFixed(1)} km`} from the lead location` : ''}`)
        .addTo(lg);
    }
    if (bounds.length && map.current) map.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
  }, [data, day, ready, layer, map]);

  const exportPdf = async () => {
    if (!page.current) return;
    setExporting(true);
    try {
      const [{ toPng }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')]);
      const node = page.current;
      const png = await toPng(node, { pixelRatio: 2, backgroundColor: '#f6f7fb', cacheBust: true });
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      const W = pdf.internal.pageSize.getWidth();
      const H = pdf.internal.pageSize.getHeight();
      const ratio = node.offsetHeight / node.offsetWidth;
      const w = Math.min(W - 40, (H - 70) / ratio);
      pdf.setFontSize(14);
      pdf.text(`Day route – ${person?.full_name ?? ''} – ${date}`, 20, 30);
      pdf.addImage(png, 'PNG', 20, 45, w, w * ratio);
      pdf.save(`day-route-${(person?.full_name ?? 'staff').replace(/\s+/g, '-')}-${date}.pdf`);
    } catch (e) {
      setMsg(`Could not export: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  const summary: [string, string][] = day
    ? [
        [`${day.km.toFixed(1)} km`, 'Distance'],
        [fmtMin(day.dutyMin), 'On duty'],
        [String(day.stops.length), 'Stops'],
        [String(day.visits.length), 'Visits'],
        [fmtMin(day.gpsOffMin), 'GPS off'],
      ]
    : [];

  return (
    <div ref={page} className="space-y-4">
      {slot &&
        createPortal(
          <button
            onClick={exportPdf}
            disabled={!data?.length || exporting}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-800 shadow-sm cursor-pointer hover:bg-gray-50 disabled:opacity-50"
          >
            <Download className="w-4 h-4" /> {exporting ? 'Exporting…' : 'Export PDF'}
          </button>,
          slot,
        )}

      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative inline-flex items-center gap-2 h-12 pl-2 pr-9 rounded-xl border border-gray-200 bg-white shadow-sm cursor-pointer">
            <Avatar name={person?.full_name ?? '?'} size="sm" dark />
            <span className="text-sm font-semibold text-gray-900">{person?.full_name ?? 'Pick a person'}</span>
            <ChevronDown className="w-4 h-4 text-gray-500 absolute right-3" />
            <select value={staffId} onChange={(e) => onStaff(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Staff">
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                  {s.tracking ? '' : ' (tracking off)'}
                </option>
              ))}
            </select>
          </label>
          <DateNav value={date} onChange={onDate} />
          {msg && <span className="text-xs text-gray-500">{msg}</span>}
        </div>
        {day && data && data.length > 0 && (
          <div className="flex bg-white rounded-2xl border border-gray-200 shadow-sm px-2 py-2.5 overflow-x-auto">
            {summary.map(([v, k], i) => (
              <div key={k} className={`px-4 ${i ? 'border-l border-gray-200' : ''}`}>
                <div className="text-lg font-bold text-gray-900 whitespace-nowrap">{v}</div>
                <div className="text-xs text-gray-500">{k}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {data && data.length === 0 && (
        <div className="p-4 rounded-xl bg-white border border-gray-200 text-sm text-gray-500">
          {person?.full_name ?? 'This person'} did not punch in on this day.
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4">
        <div className="relative flex-1 rounded-2xl overflow-hidden border border-gray-200 shadow-sm bg-gray-100" style={{ minHeight: 560, height: 'calc(100vh - 330px)' }}>
          <div ref={box} className="absolute inset-0" />
          {data && data.length > 0 && <Replay sessions={data} map={map.current} layerRef={replayLayer} name={person?.full_name ?? ''} />}
        </div>
        <div className="lg:w-[420px] shrink-0 bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col overflow-hidden" style={{ maxHeight: 'calc(100vh - 330px)', minHeight: 560 }}>
          <div className="px-4 py-3 border-b border-gray-100 font-bold text-gray-900">Timeline</div>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            {!day || !data?.length ? (
              <p className="text-sm text-gray-500">{data ? 'No duty on this day.' : 'Loading…'}</p>
            ) : (
              day.timeline.map((it, i) => <TimelineRow key={i} item={it} last={i === day.timeline.length - 1} />)
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- timeline
const Addr: React.FC<{ lat: number | null; lng: number | null }> = ({ lat, lng }) => {
  const a = useAddress(lat, lng);
  if (lat == null || lng == null) return null;
  return <div className="text-[13px] text-gray-600">{a ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`}</div>;
};

const TimelineRow: React.FC<{ item: TimelineItem; last: boolean }> = ({ item, last }) => {
  let icon: React.ReactNode;
  let title: React.ReactNode;
  let time = '';
  let body: React.ReactNode = null;
  const circle = (bg: string, child: React.ReactNode, dashed = false) => (
    <span
      className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 ${dashed ? 'border-2 border-dashed border-gray-300 text-gray-500 bg-white' : 'text-white'}`}
      style={dashed ? undefined : { background: bg }}
    >
      {child}
    </span>
  );
  switch (item.kind) {
    case 'in':
      icon = circle('#10b981', <Flag className="w-4 h-4" />);
      title = <b>Punch in</b>;
      time = fmtT(item.t);
      body = <Addr lat={item.lat} lng={item.lng} />;
      break;
    case 'out':
      icon = circle(item.open ? '#9ca3af' : RED, <Square className="w-3.5 h-3.5 fill-white" />);
      title = <b>{item.open ? 'Still on duty' : item.auto ? 'Automatic punch out' : 'Punch out'}</b>;
      time = item.open ? 'now' : fmtT(item.t);
      body = item.open ? null : item.lat != null ? <Addr lat={item.lat} lng={item.lng} /> : item.auto ? <div className="text-[13px] text-gray-500">Day closed automatically</div> : null;
      break;
    case 'travel':
      icon = circle('', <Waypoints className="w-4 h-4" />, true);
      title = (
        <>
          <b>Travelled {item.km.toFixed(1)} km</b> <span className="text-gray-500">· {fmtMin((item.to - item.from) / 60000)}</span>
        </>
      );
      break;
    case 'stop': {
      const v = item.visit;
      icon = circle(PURPLE, <span className="text-xs font-bold">{item.stop.no}</span>);
      title = (
        <>
          <b>Stop {item.stop.no}</b> <span className="text-gray-500">· {fmtMin((item.stop.to - item.stop.from) / 60000)}</span>
        </>
      );
      time = `${fmtT(item.stop.from)} – ${fmtT(item.stop.to)}`;
      body = (
        <>
          {v?.visit.lead_name && <div className="text-[13px] text-gray-800 font-medium">{v.visit.lead_name}</div>}
          <Addr lat={item.stop.lat} lng={item.stop.lng} />
          {v && <VisitChip awayM={v.awayM} />}
        </>
      );
      break;
    }
    case 'gap':
      icon = circle(ORANGE, <WifiOff className="w-4 h-4" />);
      title = (
        <>
          <b>{item.gap.gpsOff ? 'GPS turned off' : 'No location received'}</b>{' '}
          <span className="text-gray-500">· {fmtMin((item.gap.to - item.gap.from) / 60000)}</span>
        </>
      );
      time = `${fmtT(item.gap.from)} – ${fmtT(item.gap.to)}`;
      body = <div className="text-[13px] text-gray-600">Route here is not known (dashed on the map)</div>;
      break;
    case 'alert':
      icon = circle(RED, <TriangleAlert className="w-4 h-4" />);
      title = <b>{item.text}</b>;
      time = fmtT(item.t);
      break;
  }
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        {icon}
        {!last && <span className="flex-1 w-px bg-gray-200 my-1 min-h-[14px]" />}
      </div>
      <div className="flex-1 pb-4 min-w-0">
        <div className="flex items-start justify-between gap-2 text-sm text-gray-900">
          <div className="min-w-0">{title}</div>
          {time && <span className="text-xs text-gray-500 whitespace-nowrap pt-0.5">{time}</span>}
        </div>
        {body && <div className="mt-0.5 space-y-1">{body}</div>}
      </div>
    </div>
  );
};

const VisitChip: React.FC<{ awayM: number | null }> = ({ awayM }) => {
  if (awayM == null)
    return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-gray-100 text-gray-600">Visit · lead has no saved location</span>;
  const dist = awayM < 1000 ? `${Math.round(awayM)} m` : `${(awayM / 1000).toFixed(1)} km`;
  return awayM <= 300 ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100">
      <Check className="w-3.5 h-3.5" /> Visit · at lead location ({dist})
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-700 ring-1 ring-amber-100">
      <TriangleAlert className="w-3.5 h-3.5" /> Visit · {dist} away from lead location
    </span>
  );
};

// ---------------------------------------------------------------- replay the day
const Replay: React.FC<{
  sessions: DaySession[];
  map: L.Map | null;
  layerRef: React.MutableRefObject<L.LayerGroup | null>;
  name: string;
}> = ({ sessions, map, layerRef, name }) => {
  const pts = useMemo(
    () =>
      sessions
        .flatMap((s) => s.points.filter((p) => !p.mock && (p.used || p.src === 'punch')))
        .map((p) => ({ t: new Date(p.t).getTime(), lat: p.lat, lng: p.lng }))
        .sort((a, b) => a.t - b.t),
    [sessions],
  );
  const t0 = pts[0]?.t ?? 0;
  const t1 = pts[pts.length - 1]?.t ?? 0;
  const [t, setT] = useState(t1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  // the moving pin shows only once the replay is used (it would cover the punch-out pin)
  const [used, setUsed] = useState(false);

  useEffect(() => {
    setT(t1);
    setUsed(false);
  }, [t1]);

  // marker at time t (between two points)
  useEffect(() => {
    if (!map || !pts.length) return;
    if (!layerRef.current) layerRef.current = L.layerGroup().addTo(map);
    const lg = layerRef.current;
    lg.clearLayers();
    if (!used) return;
    let i = pts.findIndex((p) => p.t >= t);
    if (i < 0) i = pts.length - 1;
    const b = pts[i];
    const a = pts[Math.max(0, i - 1)];
    const f = b.t === a.t ? 1 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    const pos: [number, number] = [a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f];
    L.marker(pos, { icon: pinIcon({ color: INDIGO, text: initials(name), size: 32, ring: true }), zIndexOffset: 2000 }).addTo(lg);
    if (playing && !map.getBounds().pad(-0.1).contains(pos)) map.panTo(pos);
  }, [t, pts, map, layerRef, name, playing, used]);

  useEffect(() => () => {
    layerRef.current?.clearLayers();
  }, [layerRef]);

  // 1x = the whole day in about 60 s; 2x / 4x faster
  useEffect(() => {
    if (!playing) return;
    const step = ((t1 - t0) / 600) * speed;
    const id = window.setInterval(() => {
      setT((cur) => {
        const n = cur + step;
        if (n >= t1) {
          setPlaying(false);
          return t1;
        }
        return n;
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, t0, t1]);

  if (pts.length < 2) return null;
  const pct = t1 > t0 ? ((t - t0) / (t1 - t0)) * 100 : 100;
  return (
    <div className="absolute left-3 right-3 bottom-3 z-[500] flex items-center gap-3 px-3 py-2 rounded-2xl bg-white/95 shadow-lg">
      <button
        onClick={() => {
          if (!playing && t >= t1) setT(t0);
          setUsed(true);
          setPlaying((p) => !p);
        }}
        className="w-9 h-9 rounded-full bg-[#3949ab] text-white inline-flex items-center justify-center cursor-pointer"
        aria-label={playing ? 'Pause' : 'Replay the day'}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <span className="text-sm font-semibold text-gray-900 w-[74px]">{fmtT(t)}</span>
      <input
        type="range"
        min={t0}
        max={t1}
        value={t}
        onChange={(e) => {
          setUsed(true);
          setT(Number(e.target.value));
        }}
        className="flex-1 accent-[#3949ab]"
        style={{ background: `linear-gradient(to right, #3949ab ${pct}%, #e5e7eb ${pct}%)` }}
        aria-label="Time of day"
      />
      <button onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))} className="text-xs text-gray-600 whitespace-nowrap cursor-pointer hover:text-gray-900">
        Replay the day · {speed}×
      </button>
    </div>
  );
};
