import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { addDays, fmtDate, initials, todayISO } from './common';

/** A Leaflet map (OpenStreetMap); zoom + layer buttons on the right like the design. */
export function useMap(opts?: { zoomControl?: boolean }) {
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: false, attributionControl: true }).setView([22.3039, 70.8022], 12);
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: true,
      attribution: '&copy; OpenStreetMap',
    }).addTo(m);
    const humanitarian = L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: true,
      attribution: '&copy; OpenStreetMap, Humanitarian style',
    });
    if (opts?.zoomControl !== false) L.control.zoom({ position: 'topright' }).addTo(m);
    L.control.layers({ 'Street map': street, 'Humanitarian map': humanitarian }, undefined, { position: 'topright' }).addTo(m);
    m.attributionControl.setPrefix(false);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    setReady(true);
    return () => {
      m.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { box, map, layer, ready };
}

/** round pin with initials or an icon, as a Leaflet icon */
export const pinIcon = (opts: { color: string; text?: string; size?: number; ring?: boolean; square?: boolean; html?: string }) => {
  const size = opts.size ?? 30;
  const inner = opts.html ?? `<span style="font:700 ${Math.round(size * 0.38)}px Inter,system-ui,sans-serif">${opts.text ?? ''}</span>`;
  return L.divIcon({
    className: '',
    html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${opts.color};color:#fff;border:3px solid #fff;
      box-shadow:0 1px 5px #0005${opts.ring ? `,0 0 0 6px ${opts.color}33` : ''};display:flex;align-items:center;justify-content:center">${inner}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
};

export const SVG = {
  flag: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.33 2q2 0 3.67-.67a1 1 0 0 1 1.33.95v9.65a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.53"/></svg>',
  stop: '<div style="width:10px;height:10px;border-radius:2px;background:#fff"></div>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  warn: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
};

export const Avatar: React.FC<{ name: string; size?: 'sm' | 'md'; dot?: string; dark?: boolean }> = ({ name, size = 'md', dot, dark }) => (
  <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-bold ${
    size === 'sm' ? 'w-8 h-8 text-[11px]' : 'w-10 h-10 text-sm'
  } ${dark ? 'bg-[#3949ab] text-white' : 'bg-indigo-50 text-[#3949ab]'}`}>
    {initials(name)}
    {dot && <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white" style={{ background: dot }} />}
  </span>
);

export const Chip: React.FC<{ tone: 'green' | 'blue' | 'amber' | 'red' | 'grey'; children: React.ReactNode; className?: string }> = ({
  tone,
  children,
  className = '',
}) => {
  const t = {
    green: 'bg-emerald-50 text-emerald-700',
    blue: 'bg-blue-50 text-blue-700',
    amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
    red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-100',
    grey: 'bg-gray-100 text-gray-600',
  }[tone];
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap ${t} ${className}`}>{children}</span>;
};

export const TeamSelect: React.FC<{ teams: string[]; value: string; onChange: (v: string) => void }> = ({ teams, value, onChange }) => (
  <label className="relative inline-flex items-center gap-2 h-10 pl-3 pr-8 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-800 shadow-sm cursor-pointer">
    <Users className="w-4 h-4 text-gray-600" />
    <span>{value ? `Team ${value}` : 'All teams'}</span>
    <ChevronDown className="w-4 h-4 text-gray-500 absolute right-2.5" />
    <select value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label="Team">
      <option value="">All teams</option>
      {teams.map((t) => (
        <option key={t} value={t}>
          Team {t}
        </option>
      ))}
    </select>
  </label>
);

export const DateNav: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const input = useRef<HTMLInputElement | null>(null);
  const btn = 'inline-flex items-center justify-center h-10 rounded-xl border border-gray-200 bg-white shadow-sm text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-40 disabled:cursor-default';
  return (
    <div className="inline-flex items-center gap-2">
      <button className={`${btn} w-10`} onClick={() => onChange(addDays(value, -1))} aria-label="Previous day">
        <ChevronLeft className="w-4 h-4" />
      </button>
      <button className={`${btn} relative gap-2 px-3 text-sm font-semibold`} onClick={() => input.current?.showPicker?.()}>
        <Calendar className="w-4 h-4 text-gray-600" /> {fmtDate(value)}
        <input
          ref={input}
          type="date"
          value={value}
          max={todayISO()}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="absolute inset-0 opacity-0 pointer-events-none"
          tabIndex={-1}
        />
      </button>
      <button className={`${btn} w-10`} disabled={value >= todayISO()} onClick={() => onChange(addDays(value, 1))} aria-label="Next day">
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
};

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="p-8 text-center text-sm text-gray-500">{children}</div>
);
