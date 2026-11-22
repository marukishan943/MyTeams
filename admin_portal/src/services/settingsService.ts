import { supabase } from '../lib/supabase';
import type {
  CompanyConfig,
  CustomFieldConfig,
  CustomFieldSection,
  CustomForm,
  KpiConfig,
  ReminderConfig,
  SettingsListItem,
  SettingsListType,
} from '../types/crm';

/** UpTeams uses Bootstrap colour names for stages, categories and statuses. */
export const BOOTSTRAP_COLORS: Record<string, string> = {
  primary: '#007bff',
  secondary: '#6c757d',
  success: '#28a745',
  danger: '#dc3545',
  warning: '#ffc107',
  info: '#17a2b8',
  dark: '#343a40',
};
export const colorHex = (c?: string) => (c ? BOOTSTRAP_COLORS[c] || c : '#6c757d');

const COMPANY_COLUMNS =
  'id,company_name,brand_name,phone,email,website,gstin,pan,billing_address,logo_url,timezone,currency,is_dsr_email,' +
  'quotation_prefix,proforma_prefix,invoice_prefix,order_prefix,bank_name,bank_branch,bank_account_no,bank_ifsc,upi_id,' +
  'invoice_notes,terms,customer_settings';

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'field';

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export const settingsService = {
  // ───────────── Company profile / sales settings (single row) ─────────────
  async fetchCompany(): Promise<(CompanyConfig & { id?: string }) | null> {
    // select * so optional columns (signature_url) work whether or not the migration has run
    const { data, error } = await supabase.from('company_settings').select('*').limit(1).maybeSingle();
    if (error || !data) return null;
    const all = data as Record<string, unknown>;
    const row = Object.fromEntries(
      [...COMPANY_COLUMNS.split(','), 'signature_url'].filter((k) => k in all).map((k) => [k, all[k]])
    ) as unknown as CompanyConfig & { id: string };
    try {
      localStorage.setItem('myteams_company_config', JSON.stringify(row));
      window.dispatchEvent(new Event('company_config_updated'));
    } catch (_) {
      /* ignore */
    }
    return row;
  },

  async saveCompany(patch: Partial<CompanyConfig>): Promise<void> {
    const { data: existing } = await supabase.from('company_settings').select('id').limit(1).maybeSingle();
    const allowed = [...COMPANY_COLUMNS.split(','), 'signature_url'].filter((c) => c !== 'id');
    const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
    Object.entries(patch).forEach(([k, v]) => {
      if (allowed.includes(k)) row[k] = v;
    });
    const res = existing?.id
      ? await supabase.from('company_settings').update(row).eq('id', existing.id)
      : await supabase.from('company_settings').insert([row]);
    if (res.error) throw new Error(res.error.message);
    await this.fetchCompany();
  },

  // ───────────── My Profile ─────────────
  async fetchMyProfile(email: string) {
    const { data } = await supabase
      .from('team_users')
      .select('id,first_name,last_name,mobile,email,photo_url')
      .ilike('email', email)
      .maybeSingle();
    return data as { id: string; first_name: string; last_name: string; mobile: string; email: string; photo_url?: string } | null;
  },

  async saveMyProfile(id: string, p: { first_name: string; last_name: string; mobile: string; photo_url?: string }, newPassword?: string) {
    check(await supabase.from('team_users').update(p).eq('id', id));
    if (newPassword) {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
    }
  },

  /** Changes the signed-in user's login email (Supabase Auth + team_users together). */
  async changeMyEmail(newEmail: string): Promise<void> {
    const { data, error } = await supabase.rpc('change_my_email', { new_email: newEmail.trim() });
    if (error) {
      if (/change_my_email|function|schema cache/i.test(error.message)) {
        throw new Error('Email change is not set up in the database yet. Run supabase_schema_profile_billing.sql in Supabase → SQL Editor.');
      }
      throw new Error(error.message);
    }
    const res = data as { success: boolean; error?: string } | null;
    if (!res?.success) throw new Error(res?.error || 'Could not change email.');
    // new access token carries the new email (RLS checks it)
    await supabase.auth.refreshSession();
  },

  async uploadFile(folder: string, file: File): Promise<string> {
    const path = `${folder}/${Date.now()}_${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const { error } = await supabase.storage.from('crm-files').upload(path, file, { upsert: false });
    if (error) throw new Error(error.message);
    return supabase.storage.from('crm-files').getPublicUrl(path).data.publicUrl;
  },

  // ───────────── Settings lists ─────────────
  async fetchList(type: SettingsListType): Promise<SettingsListItem[]> {
    const { data } = await supabase.from('settings_lists').select('*').eq('list_type', type).order('order_no').order('name');
    return (data as SettingsListItem[]) || [];
  },

  async saveListItem(item: Partial<SettingsListItem> & { list_type: SettingsListType }): Promise<void> {
    const row = {
      list_type: item.list_type,
      name: (item.name || '').trim(),
      short_code: item.short_code || '',
      color: item.color || '',
      is_default: item.is_default ?? false,
      order_no: item.order_no ?? 0,
      extra: item.extra || {},
      updated_at: new Date().toISOString(),
    };
    if (!row.name) throw new Error('Name is required');
    const res = item.id
      ? await supabase.from('settings_lists').update(row).eq('id', item.id)
      : await supabase.from('settings_lists').insert([row]);
    if (res.error) throw new Error(res.error.message.includes('duplicate') ? `"${row.name}" already exists` : res.error.message);
  },

  async deleteListItem(id: string): Promise<void> {
    check(await supabase.from('settings_lists').delete().eq('id', id));
  },

  // ───────────── Custom field sections + fields ─────────────
  async fetchSections(module: string): Promise<CustomFieldSection[]> {
    const { data } = await supabase.from('custom_field_sections').select('*').eq('module', module).order('order_no').order('created_at');
    return (data as CustomFieldSection[]) || [];
  },

  async saveSection(s: Partial<CustomFieldSection> & { module: string }): Promise<void> {
    const row = {
      module: s.module,
      name: (s.name || '').trim(),
      is_active: s.is_active ?? true,
      show_in_pdf: s.show_in_pdf ?? false,
      categories: s.categories || [],
      order_no: s.order_no ?? 0,
    };
    if (!row.name) throw new Error('Name is required');
    const res = s.id
      ? await supabase.from('custom_field_sections').update(row).eq('id', s.id)
      : await supabase.from('custom_field_sections').insert([row]);
    if (res.error) throw new Error(res.error.message);
  },

  async deleteSection(id: string): Promise<void> {
    check(await supabase.from('custom_fields').delete().eq('section_id', id));
    check(await supabase.from('custom_field_sections').delete().eq('id', id));
  },

  async fetchFields(module: string): Promise<CustomFieldConfig[]> {
    const { data } = await supabase.from('custom_fields').select('*').eq('module', module).eq('is_active', true).order('order_no');
    // REFERANCE was removed from every module
    return ((data as CustomFieldConfig[]) || []).filter((f) => f.field_key !== 'reference');
  },

  async saveField(f: Partial<CustomFieldConfig> & { module: string }): Promise<void> {
    const row: Record<string, unknown> = {
      module: f.module,
      label: (f.label || '').trim(),
      field_type: f.field_type || 'text',
      options: f.options || [],
      inactive_options: f.inactive_options || [],
      is_required: f.is_required ?? false,
      is_multiple: f.is_multiple ?? false,
      predefined_list: f.predefined_list || '',
      section_id: f.section_id || null,
      is_active: true,
      order_no: f.order_no ?? 0,
    };
    if (!row.label) throw new Error('Label is required');
    if (f.id) {
      check(await supabase.from('custom_fields').update(row).eq('id', f.id));
      return;
    }
    // unique key per module
    const existing = await this.fetchFields(f.module);
    let key = slug(String(row.label));
    let n = 2;
    while (existing.some((e) => e.field_key === key)) key = `${slug(String(row.label))}_${n++}`;
    row.field_key = key;
    const res = await supabase.from('custom_fields').insert([row]);
    if (res.error) throw new Error(res.error.message);
  },

  async deleteField(id: string): Promise<void> {
    // Existing values stay on the records (custom_fields JSON); only the definition is removed.
    check(await supabase.from('custom_fields').delete().eq('id', id));
  },

  // ───────────── Form Builder ─────────────
  async fetchForms(): Promise<CustomForm[]> {
    const { data } = await supabase.from('custom_forms').select('*').order('display_id');
    return (data as CustomForm[]) || [];
  },

  async saveForm(f: Partial<CustomForm>): Promise<CustomForm> {
    const row = {
      name: (f.name || '').trim(),
      role_permissions: f.role_permissions,
      is_active: f.is_active ?? true,
      updated_at: new Date().toISOString(),
    };
    if (!row.name) throw new Error('Name is required');
    const res = f.id
      ? await supabase.from('custom_forms').update(row).eq('id', f.id).select().single()
      : await supabase.from('custom_forms').insert([row]).select().single();
    if (res.error) throw new Error(res.error.message);
    return res.data as CustomForm;
  },

  async deleteForm(id: string): Promise<void> {
    const sections = await this.fetchSections(`form:${id}`);
    for (const s of sections) await this.deleteSection(s.id);
    check(await supabase.from('custom_fields').delete().eq('module', `form:${id}`));
    check(await supabase.from('custom_forms').delete().eq('id', id));
  },

  // ───────────── KPIs ─────────────
  async fetchKpis(): Promise<KpiConfig[]> {
    const { data } = await supabase.from('kpis').select('*').order('created_at');
    return (data as KpiConfig[]) || [];
  },
  async saveKpi(k: Partial<KpiConfig>): Promise<void> {
    const row = { name: (k.name || '').trim(), module: k.module, field: k.field, option: k.option || '' };
    if (!row.name || !row.module || !row.field) throw new Error('Name, Module and Field are required');
    const res = k.id ? await supabase.from('kpis').update(row).eq('id', k.id) : await supabase.from('kpis').insert([row]);
    if (res.error) throw new Error(res.error.message);
  },
  async deleteKpi(id: string): Promise<void> {
    check(await supabase.from('kpis').delete().eq('id', id));
  },

  // ───────────── Reminders ─────────────
  async fetchReminders(): Promise<ReminderConfig[]> {
    const { data } = await supabase.from('reminders').select('*').order('reminder_time');
    return (data as ReminderConfig[]) || [];
  },
  async saveReminder(r: Partial<ReminderConfig>): Promise<void> {
    const row = { field: r.field, option: r.option || '', reminder_time: r.reminder_time, duration: r.duration || 'before' };
    if (!row.field || !row.reminder_time) throw new Error('Field and Time are required');
    const res = r.id ? await supabase.from('reminders').update(row).eq('id', r.id) : await supabase.from('reminders').insert([row]);
    if (res.error) throw new Error(res.error.message);
  },
  async deleteReminder(id: string): Promise<void> {
    check(await supabase.from('reminders').delete().eq('id', id));
  },
};
