import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChartColumn, Map as MapIcon, Route as RouteIcon, Settings, TriangleAlert } from 'lucide-react';
import { trackingService, type TrackedStaff, type TrackingSettings } from '../../services/trackingService';
import { companyName, teamsOf, todayISO } from './common';
import { LivePanel } from './LivePanel';
import { RoutePanel } from './RoutePanel';
import { AttendancePanel } from './AttendancePanel';
import { AlertsPanel, ReportsPanel } from './AlertsReports';
import { SettingsPanel } from './SettingsPanel';

/**
 * Field Tracking (company switch `geo_tracking`), as in the design pack (12 Dec 2026):
 * Live map · Day route · Attendance · Alerts · Reports · Geo settings (Admin).
 * Admin sees everyone, a role with "Location Tracking" sees their team (the database decides).
 * Maps: OpenStreetMap (Leaflet). No allowance and no vehicle.
 */
export type Tab = 'live' | 'route' | 'attendance' | 'alerts' | 'reports' | 'settings';

export const TrackingView: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [tab, setTab] = useState<Tab>('live');
  const [staff, setStaff] = useState<TrackedStaff[]>([]);
  const [settings, setSettings] = useState<TrackingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState('');
  const [alertCount, setAlertCount] = useState(0);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const company = useMemo(() => companyName(), []);

  // Day route selection (also set from Live map / Attendance / Alerts)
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
        setRouteStaff((cur) => cur || list.find((s) => s.tracking)?.id || list[0]?.id || '');
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const loadAlertCount = useCallback(() => {
    const d = todayISO();
    trackingService
      .alerts(d, d)
      .then((a) => setAlertCount(a.filter((x) => x.kind !== 'auto_punch_out' && x.kind !== 'reboot').length))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadAlertCount();
    const t = window.setInterval(loadAlertCount, 120000);
    return () => window.clearInterval(t);
  }, [loadAlertCount]);

  const openRoute = useCallback((staffId: string, date: string) => {
    setRouteStaff(staffId);
    setRouteDate(date);
    setTab('route');
  }, []);

  const teams = useMemo(() => teamsOf(staff), [staff]);
  const subtitle: Record<Tab, string> = {
    live: `Where your field staff are right now${company ? ` · ${company}` : ''}`,
    route: 'One person’s day: the route, stops, visits and km',
    attendance: 'Daily register: punch in / out, place, hours and km · every day counts automatically',
    alerts: 'GPS off, fake GPS and other problems during duty',
    reports: 'Days, km and hours on duty per person',
    settings: `How tracking works${company ? ` for ${company}` : ''}`,
  };
  const tabs: { id: Tab; label: string; icon: typeof MapIcon; badge?: number }[] = [
    { id: 'live', label: 'Live map', icon: MapIcon },
    { id: 'route', label: 'Day route', icon: RouteIcon },
    { id: 'attendance', label: 'Attendance', icon: CalendarDays },
    { id: 'alerts', label: 'Alerts', icon: TriangleAlert, badge: alertCount },
    { id: 'reports', label: 'Reports', icon: ChartColumn },
    ...(isAdmin ? [{ id: 'settings' as Tab, label: 'Geo settings', icon: Settings }] : []),
  ];

  return (
    <div className="p-4 sm:p-6 lg:px-8 space-y-5 bg-[#f6f7fb] min-h-full">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-gray-900 leading-tight">Field Tracking</h1>
          <p className="text-sm text-gray-500 mt-0.5">{subtitle[tab]}</p>
        </div>
        {/* each tab puts its own buttons here (Live · refreshes every minute, All teams, Export …) */}
        <div ref={setSlot} className="flex flex-wrap items-center gap-2 lg:justify-end" />
      </div>

      <div className="flex gap-1 sm:gap-4 border-b border-gray-200 overflow-x-auto">
        {tabs.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`relative inline-flex items-center gap-2 px-2 sm:px-3 pb-3 pt-1 text-[15px] whitespace-nowrap cursor-pointer transition-colors ${
              tab === id ? 'text-[#3949ab] font-semibold' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Icon className="w-[18px] h-[18px]" /> {label}
            {!!badge && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold inline-flex items-center justify-center">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
            {tab === id && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-[#3949ab]" />}
          </button>
        ))}
      </div>

      {error && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-sm">{error}</div>}

      {tab === 'live' && <LivePanel slot={slot} staff={staff} teams={teams} team={team} onTeam={setTeam} onRoute={(id) => openRoute(id, todayISO())} />}
      {tab === 'route' && (
        <RoutePanel slot={slot} staff={staff} staffId={routeStaff} date={routeDate} onStaff={setRouteStaff} onDate={setRouteDate} />
      )}
      {tab === 'attendance' && (
        <AttendancePanel slot={slot} teams={teams} team={team} onTeam={setTeam} onRoute={openRoute} lateAfter={settings?.late_after ?? '09:30'} />
      )}
      {tab === 'alerts' && <AlertsPanel slot={slot} staff={staff} teams={teams} team={team} onTeam={setTeam} onRoute={openRoute} />}
      {tab === 'reports' && <ReportsPanel slot={slot} staff={staff} teams={teams} team={team} onTeam={setTeam} />}
      {tab === 'settings' && isAdmin && <SettingsPanel settings={settings} onSaved={setSettings} />}
    </div>
  );
};

export default TrackingView;
