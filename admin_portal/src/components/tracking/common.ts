import { useEffect, useState } from 'react';
import type { DaySession, DayVisit, LiveStaff, RoutePoint, TrackedStaff } from '../../services/trackingService';

// ---------------------------------------------------------------- colours (design pack)
export const INDIGO = '#3949ab';
export const GREEN = '#0f9d58';
export const BLUE = '#2563eb';
export const GREY = '#9ca3af';
export const RED = '#e11d48';
export const ORANGE = '#f59e0b';
export const PURPLE = '#6a1b9a';
export const STALE_MIN = 15;

// ---------------------------------------------------------------- time / numbers
export const todayISO = () => isoDate(new Date());
export const isoDate = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDate(d);
};
export const fmtT = (t?: string | number | Date | null) =>
  t ? new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '–';
export const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const minutesSince = (t?: string | null) => (t ? (Date.now() - new Date(t).getTime()) / 60000 : Infinity);
/** 3 h 40 min / 25 min */
export const fmtMin = (m: number) =>
  m < 60 ? `${Math.max(0, Math.round(m))} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
/** 4 h 40 m (tables) */
export const fmtHm = (m: number) => `${Math.floor(m / 60)} h ${Math.round(m % 60)} m`;
export const ago = (t?: string | null) => {
  const m = minutesSince(t);
  if (!Number.isFinite(m)) return '–';
  if (m < 1) return 'just now';
  return m < 60 ? `${Math.round(m)} min ago` : `${fmtMin(m)} ago`;
};
export const km1 = (v: number | string | null | undefined) => Number(v ?? 0).toFixed(1);
export const metres = (a: [number, number], b: [number, number]) => {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b[0] - a[0]) / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(r(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
};
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
export const initials = (name: string) => {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase();
};
export const companyName = () => {
  try {
    const c = JSON.parse(localStorage.getItem('myteams_company_config') || '{}');
    return (c.company_name || c.brand_name || '') as string;
  } catch {
    return '';
  }
};

// ---------------------------------------------------------------- teams ("All teams" = everyone)
/** teams = reporting heads that have people under them */
export const teamsOf = (staff: TrackedStaff[]) =>
  [...new Set(staff.map((s) => (s.reporting_head || '').trim()).filter((h) => h && staff.some((s) => s.full_name === h)))].sort();
export const inTeam = (team: string, name: string, head?: string | null) =>
  !team || name === team || (head || '').trim() === team;

// ---------------------------------------------------------------- live status
export type LiveKind = 'moving' | 'still' | 'stale' | 'alert';
export interface LiveState {
  kind: LiveKind;
  color: string;
  label: string;
  /** the grey line under the name */
  line: string;
  warn: boolean;
}

export function liveState(s: LiveStaff): LiveState {
  const gpsOff = s.last_state === 'gps_off';
  const permLost = s.last_state === 'permission_lost';
  const fake = s.mock_count > 0 && minutesSince(s.last_at) < 120;
  if (fake) return { kind: 'alert', color: RED, label: 'Fake GPS', line: 'Fake GPS detected', warn: true };
  if (gpsOff) return { kind: 'alert', color: RED, label: 'GPS off', line: 'GPS turned off', warn: true };
  if (permLost) return { kind: 'alert', color: RED, label: 'Permission off', line: 'Location permission removed', warn: true };
  const m = minutesSince(s.last_at);
  if (m > STALE_MIN)
    return { kind: 'stale', color: GREY, label: 'No update', line: s.last_at ? `No update for ${fmtMin(m)}` : 'No location yet', warn: false };
  const kmh = Math.round((s.speed_mps ?? 0) * 3.6);
  if (kmh >= 4 && minutesSince(s.last_move_at) < 5)
    return { kind: 'moving', color: GREEN, label: 'Moving', line: `Moving · ${kmh} km/h`, warn: false };
  const still = fmtMin(minutesSince(s.last_move_at ?? s.in_at));
  if (s.visit?.name) return { kind: 'still', color: BLUE, label: 'At a visit', line: `At ${s.visit.name} · ${fmtMin(minutesSince(s.visit.since))}`, warn: false };
  return { kind: 'still', color: BLUE, label: 'Still', line: `Still · ${still}`, warn: false };
}

// ---------------------------------------------------------------- addresses (OpenStreetMap Nominatim, cached)
const addrCache = new Map<string, string>();
const addrWait = new Map<string, Promise<string | null>>();
let addrChain: Promise<unknown> = Promise.resolve();
const STORE = 'myteams_geo_addr_v1';
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}') as Record<string, string>;
  Object.entries(saved).forEach(([k, v]) => addrCache.set(k, v));
} catch {
  /* no cache */
}
const addrKey = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;
const saveCache = () => {
  try {
    const entries = [...addrCache.entries()].slice(-800);
    localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* full */
  }
};

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  neighbourhood?: string;
  suburb?: string;
  quarter?: string;
  village?: string;
  town?: string;
  city?: string;
  county?: string;
  state_district?: string;
  postcode?: string;
  amenity?: string;
  building?: string;
  shop?: string;
}

const formatAddress = (a: NominatimAddress, name?: string) => {
  const place = name || a.amenity || a.building || a.shop;
  const road = a.road || a.pedestrian;
  const area = a.neighbourhood || a.suburb || a.quarter || a.village;
  const city = a.city || a.town || a.county || a.state_district;
  const parts = [place, road, area, city ? `${city}${a.postcode ? ` ${a.postcode}` : ''}` : a.postcode].filter(
    (x, i, arr): x is string => !!x && arr.indexOf(x) === i,
  );
  return parts.join(', ');
};

/** full street address for a position; one request per second at most, results kept in the browser */
export function lookupAddress(lat: number, lng: number): Promise<string | null> {
  const k = addrKey(lat, lng);
  if (addrCache.has(k)) return Promise.resolve(addrCache.get(k)!);
  if (addrWait.has(k)) return addrWait.get(k)!;
  const p = (addrChain = addrChain.then(async () => {
    if (addrCache.has(k)) return addrCache.get(k)!;
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=en`,
      );
      const j = (await r.json()) as { name?: string; display_name?: string; address?: NominatimAddress };
      let text = j.address ? formatAddress(j.address, j.name) : '';
      // no road / place known: use the first parts of the full place name (without state and country)
      if (j.address && !(j.address.road || j.address.pedestrian || j.name) && j.display_name) {
        const parts = j.display_name.split(',').map((x) => x.trim());
        text = parts.slice(0, Math.max(2, parts.length - 3)).join(', ') + (j.address.postcode ? ` ${j.address.postcode}` : '');
      }
      if (text) {
        addrCache.set(k, text);
        saveCache();
      }
      return text || null;
    } catch {
      return null;
    } finally {
      await new Promise((res) => setTimeout(res, 1100));
    }
  })) as Promise<string | null>;
  addrWait.set(k, p);
  p.finally(() => addrWait.delete(k));
  return p;
}

/** "Kalavad Rd, Mavdi, Rajkot 360004" -> "Kalavad Rd, Mavdi" (tables) */
export const shortAddress = (full?: string | null) => {
  if (!full) return null;
  const p = full.split(',').map((s) => s.trim()).filter(Boolean);
  if (p.length <= 2) return p.join(', ').replace(/\s*\d{6}$/, '');
  return p.slice(p.length >= 4 ? 1 : 0, p.length >= 4 ? 3 : 2).join(', ');
};

export function useAddress(lat?: number | null, lng?: number | null) {
  const k = lat != null && lng != null ? addrKey(lat, lng) : null;
  const [text, setText] = useState<string | null>(k ? addrCache.get(k) ?? null : null);
  useEffect(() => {
    if (lat == null || lng == null) {
      setText(null);
      return;
    }
    let alive = true;
    setText(addrCache.get(addrKey(lat, lng)) ?? null);
    lookupAddress(lat, lng).then((a) => alive && setText(a));
    return () => {
      alive = false;
    };
  }, [lat, lng]);
  return text;
}

// ---------------------------------------------------------------- a day: stops, GPS-off pieces, timeline
export interface Stop {
  no: number;
  from: number;
  to: number;
  lat: number;
  lng: number;
}
export interface Gap {
  from: number;
  to: number;
  /** reported by the phone (GPS switched off) or only seen as missing points */
  gpsOff: boolean;
}
export type TimelineItem =
  | { kind: 'in'; t: number; lat: number | null; lng: number | null }
  | { kind: 'out'; t: number; lat: number | null; lng: number | null; auto: boolean; open: boolean }
  | { kind: 'travel'; from: number; to: number; km: number }
  | { kind: 'stop'; stop: Stop; visit?: VisitCheck }
  | { kind: 'gap'; gap: Gap }
  | { kind: 'alert'; t: number; text: string };

export interface VisitCheck {
  visit: DayVisit;
  /** metres between the lead's saved place and where the person was during the visit (null = lead has no place) */
  awayM: number | null;
  lat: number | null;
  lng: number | null;
}

export interface DayAnalysis {
  km: number;
  dutyMin: number;
  stops: Stop[];
  gaps: Gap[];
  gpsOffMin: number;
  timeline: TimelineItem[];
  used: RoutePoint[];
  visits: VisitCheck[];
  start: number | null;
  end: number | null;
}

const ts = (t: string) => new Date(t).getTime();

/** stayed within 150 m for 10+ minutes, on trustworthy positions only */
function findStops(points: RoutePoint[]): Omit<Stop, 'no'>[] {
  const trusted = points.filter((p) => !p.mock && (p.used || p.why === 'not_moved'));
  const out: Omit<Stop, 'no'>[] = [];
  let i = 0;
  while (i < trusted.length) {
    let j = i;
    while (j + 1 < trusted.length && metres([trusted[i].lat, trusted[i].lng], [trusted[j + 1].lat, trusted[j + 1].lng]) < 150) j++;
    const from = ts(trusted[i].t);
    const to = ts(trusted[j].t);
    if ((to - from) / 60000 >= 10) out.push({ from, to, lat: trusted[i].lat, lng: trusted[i].lng });
    i = j + 1;
  }
  return out;
}

const parseLatLng = (s?: string | null): [number, number] | null => {
  const m = (s || '').match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0) ? [a, b] : null;
};

export function analyseDay(sessions: DaySession[], visits: DayVisit[] = []): DayAnalysis {
  const timeline: TimelineItem[] = [];
  const allStops: Stop[] = [];
  const allGaps: Gap[] = [];
  const used: RoutePoint[] = [];
  let km = 0;
  let dutyMin = 0;
  let stopNo = 0;
  const all = sessions.flatMap((s) => s.points).filter((p) => !p.mock);
  const posAt = (t: number) => {
    let best: RoutePoint | null = null;
    for (const p of all) if (!best || Math.abs(ts(p.t) - t) < Math.abs(ts(best.t) - t)) best = p;
    return best;
  };
  const checks: VisitCheck[] = visits.map((v) => {
    const lead = parseLatLng(v.lead_latlng);
    const t0 = ts(v.start);
    const t1 = v.end ? ts(v.end) : t0;
    const during = all.filter((p) => ts(p.t) >= t0 - 5 * 60000 && ts(p.t) <= t1 + 5 * 60000);
    const near = during.length ? during : [posAt(t0)].filter((p): p is RoutePoint => !!p);
    let awayM: number | null = null;
    if (lead && near.length) awayM = Math.min(...near.map((p) => metres([p.lat, p.lng], lead)));
    return { visit: v, awayM, lat: lead?.[0] ?? null, lng: lead?.[1] ?? null };
  });

  for (const s of sessions) {
    const a = s.attendance;
    const inT = ts(a.in_at);
    const outT = a.out_at ? ts(a.out_at) : Date.now();
    dutyMin += (outT - inT) / 60000;
    const sessionKm = Number(a.km_total ?? 0);
    km += sessionKm;
    const pts = s.points.filter((p) => !p.mock);
    const u = pts.filter((p) => p.used);
    used.push(...u);

    // GPS off: reported by the phone (gps_off -> gps_on), else more than 15 min without any point
    const gaps: Gap[] = [];
    const evs = [...s.events].sort((x, y) => ts(x.t) - ts(y.t));
    evs.forEach((e, i) => {
      if (e.kind !== 'gps_off') return;
      const on = evs.slice(i + 1).find((x) => x.kind === 'gps_on');
      gaps.push({ from: ts(e.t), to: on ? ts(on.t) : a.out_at ? outT : Date.now(), gpsOff: true });
    });
    for (let i = 1; i < pts.length; i++) {
      const t0 = ts(pts[i - 1].t);
      const t1 = ts(pts[i].t);
      if ((t1 - t0) / 60000 > STALE_MIN && !gaps.some((g) => g.from < t1 && g.to > t0)) gaps.push({ from: t0, to: t1, gpsOff: false });
    }
    allGaps.push(...gaps);

    const stops = findStops(pts).map((st) => ({ ...st, no: ++stopNo }));
    allStops.push(...stops);

    // travel pieces between punch in / stops / punch out; scaled so they add up exactly to the session km
    const marks = [inT, ...stops.flatMap((st) => [st.from, st.to]), outT];
    const rawLeg = (t0: number, t1: number) => {
      let m = 0;
      for (let i = 1; i < u.length; i++) {
        const tt = ts(u[i].t);
        if (tt > t0 && tt <= t1) m += metres([u[i - 1].lat, u[i - 1].lng], [u[i].lat, u[i].lng]);
      }
      return m;
    };
    const legs: { from: number; to: number; m: number }[] = [];
    for (let i = 0; i < marks.length - 1; i += 2) legs.push({ from: marks[i], to: marks[i + 1], m: rawLeg(marks[i], marks[i + 1]) });
    const rawSum = legs.reduce((n, l) => n + l.m, 0);
    const scale = rawSum > 0 ? sessionKm / (rawSum / 1000) : 0;

    timeline.push({ kind: 'in', t: inT, lat: a.in_lat, lng: a.in_lng });
    const items: TimelineItem[] = [];
    legs.forEach((l, i) => {
      if (l.m > 0 || i === 0 || i === legs.length - 1)
        items.push({ kind: 'travel', from: l.from, to: l.to, km: (l.m / 1000) * scale });
      const st = stops[i];
      if (st) {
        const visit = checks.find((c) => ts(c.visit.start) <= st.to + 5 * 60000 && (c.visit.end ? ts(c.visit.end) : ts(c.visit.start)) >= st.from - 5 * 60000);
        items.push({ kind: 'stop', stop: st, visit });
      }
    });
    for (const g of gaps) items.push({ kind: 'gap', gap: g });
    for (const e of evs) {
      if (e.kind === 'mock') items.push({ kind: 'alert', t: ts(e.t), text: 'Fake GPS app used – location not recorded' });
      if (e.kind === 'permission_lost') items.push({ kind: 'alert', t: ts(e.t), text: 'Location permission removed' });
    }
    const at = (x: TimelineItem) =>
      x.kind === 'travel' ? x.from : x.kind === 'stop' ? x.stop.from : x.kind === 'gap' ? x.gap.from : 't' in x ? x.t : 0;
    items.sort((x, y) => at(x) - at(y));
    timeline.push(...items);
    timeline.push({ kind: 'out', t: outT, lat: a.out_lat, lng: a.out_lng, auto: a.out_auto, open: !a.out_at });
  }
  const gpsOffMin = allGaps.reduce((n, g) => n + (g.to - g.from) / 60000, 0);
  return {
    km,
    dutyMin,
    stops: allStops,
    gaps: allGaps,
    gpsOffMin,
    timeline,
    used,
    visits: checks,
    start: sessions.length ? ts(sessions[0].attendance.in_at) : null,
    end: sessions.length
      ? Math.max(...sessions.map((s) => (s.attendance.out_at ? ts(s.attendance.out_at) : Date.now())))
      : null,
  };
}
