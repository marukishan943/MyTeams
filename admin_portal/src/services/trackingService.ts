import { supabase } from '../lib/supabase';

/**
 * GPS tracking (company flag `geo_tracking`). All reads go through the geo_* database functions,
 * which check the company switch and who may see whom (self / Admin: company / Location Tracking right: own team).
 * See supabase_schema_geo_tracking.sql. No allowance and no vehicle (design pack, 12 Dec 2026).
 */

export interface TrackingSettings {
  track_interval_s: number;
  track_min_move_m: number;
  max_accuracy_m: number;
  road_factor: number;
  auto_punch_out: string;
  late_after: string;
  retention_days: number;
  timezone: string;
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
  mobile: string | null;
  reporting_head: string | null;
  designation: string | null;
}

export interface LiveStaff {
  attendance_id: string;
  staff_id: string;
  full_name: string;
  in_at: string;
  in_status: 'ok' | 'mock';
  in_lat: number | null;
  in_lng: number | null;
  km_total: number | null;
  last_at: string | null;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  speed_mps: number | null;
  battery_pct: number | null;
  is_mocked: boolean | null;
  last_move_at: string | null;
  alert_count: number;
  mock_count: number;
  /** latest of gps_off / gps_on / permission_lost / service_start */
  last_state: string | null;
  mobile: string | null;
  reporting_head: string | null;
  designation: string | null;
  /** an open CRM visit: lead / company name and since when */
  visit: { name: string | null; since: string } | null;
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
  device_info: string | null;
  km_total: number | null;
  km_raw: number | null;
  points_used: number | null;
  review_status: 'valid' | 'not_valid' | null;
  review_note: string | null;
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

export interface RegisterSession {
  id: string;
  in_at: string;
  in_lat: number | null;
  in_lng: number | null;
  in_status: 'ok' | 'mock';
  out_at: string | null;
  out_lat: number | null;
  out_lng: number | null;
  out_auto: boolean;
  km: number | null;
  mocks: number;
  gps_off_min: number;
  last_at: string | null;
  review_status: 'valid' | 'not_valid' | null;
  review_note: string | null;
  reviewed_by: string | null;
}

export interface RegisterRow {
  staff_id: string;
  full_name: string;
  mobile: string | null;
  reporting_head: string | null;
  designation: string | null;
  sessions: RegisterSession[];
}

export interface TrackingAlert {
  id: number;
  t: string;
  kind: string;
  detail: Record<string, unknown>;
  staff_id: string;
  full_name: string;
  work_date: string;
  attendance_id: string;
  review_status: 'valid' | 'not_valid' | null;
  resolved_at: string | null;
}

export interface ReportRow {
  staff_id: string;
  full_name: string;
  days: number;
  km: number;
  duty_min: number;
  auto_outs: number;
  fake_days: number;
  not_valid_days: number;
}

export interface DayVisit {
  id: string;
  start: string;
  end: string | null;
  purpose: string | null;
  subject: string | null;
  lead_name: string | null;
  lead_latlng: string | null;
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
  dayVisits: (staffId: string, date: string) => rpc<DayVisit[]>('geo_day_visits', { p_user: staffId, p_date: date }),
  register: (date: string) => rpc<RegisterRow[]>('geo_register', { p_date: date }),
  reviewDay: (staffId: string, date: string, valid: boolean, note?: string) =>
    rpc<{ ok: boolean }>('geo_review_day', { p_user: staffId, p_date: date, p_valid: valid, p_note: note ?? null }),
  alerts: (from: string, to: string) => rpc<TrackingAlert[]>('geo_alerts', { p_from: from, p_to: to }),
  report: (from: string, to: string) => rpc<ReportRow[]>('geo_report', { p_from: from, p_to: to }),
  saveSettings: (patch: Partial<TrackingSettings>) => rpc<TrackingSettings>('geo_save_settings', { p: patch }),
};
