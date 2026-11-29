import { supabase } from '../lib/supabase';
import type { PlatformCompany } from '../types/crm';

/** Platform owner (Master Admin) actions. The database checks platform_admins on every call. */

function fail(error: { message: string } | null, data?: unknown): void {
  if (error) throw new Error(error.message);
  const d = data as { success?: boolean; error?: string } | null;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
}

export interface FeatureLogEntry {
  flag: string;
  old_value: boolean;
  new_value: boolean;
  note: string | null;
  changed_by: string | null;
  changed_at: string;
}

export interface CompanyFeatures {
  flags: Record<string, boolean>;
  has_settings: boolean;
  /** number of warehouses; null = warehouses not set up in the database */
  warehouses: number | null;
  log: FeatureLogEntry[];
}

export interface NewCompanyInput {
  name: string;
  max_users: number;
  valid_until: string | null;
  admin_first: string;
  admin_last: string;
  admin_email: string;
  admin_mobile: string;
  admin_password: string;
}

export const platformService = {
  async list(): Promise<PlatformCompany[]> {
    const { data, error } = await supabase.rpc('platform_list_companies');
    fail(error);
    return (data || []) as PlatformCompany[];
  },

  async create(input: NewCompanyInput): Promise<void> {
    const { data, error } = await supabase.rpc('platform_create_company', {
      p_name: input.name,
      p_max_users: input.max_users,
      p_valid_until: input.valid_until || null,
      p_admin_first: input.admin_first,
      p_admin_last: input.admin_last,
      p_admin_email: input.admin_email,
      p_admin_mobile: input.admin_mobile,
      p_admin_password: input.admin_password,
    });
    fail(error, data);
  },

  async update(c: Pick<PlatformCompany, 'id' | 'name' | 'max_users' | 'valid_until' | 'status' | 'notes'>): Promise<void> {
    const { data, error } = await supabase.rpc('platform_update_company', {
      p_id: c.id,
      p_name: c.name,
      p_max_users: c.max_users,
      p_valid_until: c.valid_until || null,
      p_status: c.status,
      p_notes: c.notes ?? null,
    });
    fail(error, data);
  },

  /** one company's feature switches + its last 20 switch changes (platform owner only, checked in the database) */
  async getFeatures(companyId: string): Promise<CompanyFeatures> {
    const { data, error } = await supabase.rpc('platform_get_company_features', { p_company: companyId });
    fail(error);
    const d = (data || {}) as Partial<CompanyFeatures>;
    return { flags: d.flags || {}, has_settings: d.has_settings === true, warehouses: d.warehouses ?? null, log: d.log || [] };
  },

  /** change ONE switch; `expected` = the value the screen showed (refused if it changed meanwhile) */
  async setFeature(companyId: string, flag: string, on: boolean, expected: boolean): Promise<{ changed: boolean; note?: string | null }> {
    const { data, error } = await supabase.rpc('platform_set_company_feature', {
      p_company: companyId,
      p_flag: flag,
      p_on: on,
      p_expected: expected,
    });
    fail(error, data);
    const d = (data || {}) as { changed?: boolean; note?: string | null };
    return { changed: d.changed === true, note: d.note ?? null };
  },

  async setUserPassword(email: string, password: string): Promise<void> {
    const { data, error } = await supabase.rpc('platform_set_user_password', { p_email: email, p_password: password });
    fail(error, data);
  },

  async addAdmin(companyId: string, a: { first: string; last: string; email: string; mobile: string; password: string }): Promise<void> {
    const { data, error } = await supabase.rpc('platform_add_company_admin', {
      p_company: companyId,
      p_first: a.first,
      p_last: a.last,
      p_email: a.email,
      p_mobile: a.mobile,
      p_password: a.password,
    });
    fail(error, data);
  },
};
