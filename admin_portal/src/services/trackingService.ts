import { supabase } from '../lib/supabase';

/**
 * GPS tracking (company flag `geo_tracking`). All reads go through the geo_* database functions,
 * which check the company switch and who may see whom (self / Admin: company / Location Tracking right: own team).
 * See supabase_schema_geo_tracking.sql.
 */

export interface TrackingSettings {
  track_interval_s: number;
  track_min_move_m: number;
  max_accuracy_m: number;
  road_factor: number;
  auto_punch_out: string;
  retention_days: number;
  timezone: string;
  ta_rates: Record<string, number>;
}

export interface TrackingStatus {
  enabled: boolean;
  me?: { id: string; name: string; role: string };
  can_track?: boolean;
  is_admin?: boolean;
  can_view_team?: boolean;
  settings?: TrackingSettings;
}

export interface TrackedStaff {
  id: string;
  full_name: string;
  role: string;
  tracking: boolean;
  active: boolean;
}

export interface LiveStaff {
  attendance_id: string;
  staff_id: string;
  full_name: string;
  in_at: string;
  in_status: 'ok' | 'mock';
  vehicle: string | null;
  km_total: number | null;
  last_at: string | null;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  speed_mps: number | null;
  battery_pct: number | null;
  is_mocked: boolean | null;
  alert_count: number;
}

export interface Attendance {
  id: string;
  staff_id: string;
  staff_name: string;
  work_date: string;
  in_at: string;
  in_lat: number | null;
  in_lng: number | null;
  in_accuracy_m: number | null;
  in_status: 'ok' | 'mock';
  out_at: string | null;
  out_lat: number | null;
  out_lng: number | null;
  out_mocked: boolean;
  out_auto: boolean;
  vehicle: string | null;
  device_info: string | null;
  km_total: number | null;
  km_raw: number | null;
  points_used: number | null;
}

export interface RoutePoint {
  t: string;
  lat: number;
  lng: number;
  acc: number | null;
  spd: number | null;
  bat: number | null;
  mock: boolean;
  src: 'track' | 'turn' | 'still' | 'punch';
  used: boolean;
  why: 'fake_gps' | 'low_accuracy' | 'not_moved' | 'jump' | 'spike' | null;
  late_s: number | null;
}

export interface RouteEvent {
  t: string;
  kind: string;
  detail: Record<string, unknown>;
}

export interface DaySession {
  attendance: Attendance;
  points: RoutePoint[];
  events: RouteEvent[];
}

const rpc = async <T,>(fn: string, params?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw new Error(error.message);
  return data as T;
};

export const trackingService = {
  status: () => rpc<TrackingStatus>('geo_my_status'),
  staff: () => rpc<TrackedStaff[]>('geo_staff_list'),
  live: () => rpc<LiveStaff[]>('geo_live_staff'),
  dayRoute: (staffId: string, date: string) => rpc<DaySession[]>('geo_day_route', { p_user: staffId, p_date: date }),
  saveSettings: (patch: Partial<TrackingSettings>) => rpc<TrackingSettings>('geo_save_settings', { p: patch }),
  async attendance(date: string): Promise<Attendance[]> {
    // the table is readable only for the rows the caller may see (database policy)
    const { data, error } = await supabase
      .from('geo_attendance')
      .select(
        'id, staff_id, staff_name, work_date, in_at, in_lat, in_lng, in_accuracy_m, in_status, out_at, out_lat, out_lng, out_mocked, out_auto, vehicle, device_info, km_total, km_raw, points_used',
      )
      .eq('work_date', date)
      .order('in_at');
    if (error) throw new Error(error.message);
    return (data ?? []) as Attendance[];
  },
};
