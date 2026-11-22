import { supabase } from '../lib/supabase';
import type {
  CrmConfig,
  CustomFieldConfig,
  CustomerCategoryConfig,
  LeadSourceConfig,
  LeadStageConfig,
} from '../types/crm';
import { resetStageCache } from './leadsService';

// Fallbacks mirror the UpTeams defaults so the UI still works before the config tables load.
export const DEFAULT_STAGES: LeadStageConfig[] = [
  { id: 's1', key: 'newLead', name: 'New', color: '#007bff', status: 'open', order_no: 1, is_default: true },
  { id: 's2', key: 'contacted', name: 'Contacted', color: '#ffc107', status: 'open', order_no: 2, is_default: false },
  { id: 's3', key: 'proposalSent', name: 'Proposal Sent', color: '#17a2b8', status: 'open', order_no: 3, is_default: false },
  { id: 's4', key: 'sampleSent', name: 'SAMPLE SENT', color: '#28a745', status: 'open', order_no: 4, is_default: false },
  { id: 's5', key: 'disqualified', name: 'Disqualified', color: '#dc3545', status: 'open', order_no: 5, is_default: false },
  { id: 's6', key: 'converted', name: 'Converted', color: '#28a745', status: 'closed', order_no: 999, is_default: true },
];

export const DEFAULT_SOURCES: LeadSourceConfig[] = [
  { id: 'src1', key: 'call', name: 'Call', order_no: 1, is_default: true },
  { id: 'src2', key: 'email', name: 'Email', order_no: 2, is_default: false },
  { id: 'src3', key: 'website', name: 'Website', order_no: 3, is_default: false },
  { id: 'src4', key: 'others', name: 'Others', order_no: 4, is_default: false },
];

export const DEFAULT_CONFIG: CrmConfig = {
  stages: DEFAULT_STAGES,
  sources: DEFAULT_SOURCES,
  campaigns: [],
  customFields: [],
  customerCategories: [
    { id: 'c1', name: 'New', color: '#007bff', order_no: 1, is_default: true },
    { id: 'c2', name: 'Bronze', color: '#17a2b8', order_no: 2, is_default: false },
    { id: 'c3', name: 'Silver', color: '#6c757d', order_no: 3, is_default: false },
    { id: 'c4', name: 'Gold', color: '#ffc107', order_no: 4, is_default: false },
    { id: 'c5', name: 'Platinum', color: '#28a745', order_no: 999, is_default: true },
  ],
};

const slugKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+(.)/g, (_, c: string) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');

export const crmConfigService = {
  async fetchConfig(): Promise<CrmConfig> {
    try {
      const [stages, sources, campaigns, fields, cats] = await Promise.all([
        supabase.from('lead_stages').select('*').order('order_no'),
        supabase.from('lead_sources').select('*').order('order_no'),
        supabase.from('lead_campaigns').select('id,name').order('order_no'),
        supabase.from('custom_fields').select('*').eq('is_active', true).order('order_no'),
        supabase.from('customer_categories').select('*').order('order_no'),
      ]);
      return {
        stages: stages.data?.length ? (stages.data as LeadStageConfig[]) : DEFAULT_STAGES,
        sources: sources.data?.length ? (sources.data as LeadSourceConfig[]) : DEFAULT_SOURCES,
        campaigns: campaigns.data || [],
        // REFERANCE was removed from every module (old values stay on the records)
        customFields: ((fields.data as CustomFieldConfig[]) || []).filter((f) => f.field_key !== 'reference'),
        customerCategories: cats.data?.length
          ? (cats.data as CustomerCategoryConfig[])
          : DEFAULT_CONFIG.customerCategories,
      };
    } catch (e) {
      console.warn('Could not load CRM config, using defaults', e);
      return DEFAULT_CONFIG;
    }
  },

  // ---- Lead stages ----
  async saveStage(stage: Partial<LeadStageConfig>): Promise<void> {
    const row = {
      key: stage.key || slugKey(stage.name || 'stage'),
      name: stage.name,
      color: stage.color || '#007bff',
      status: stage.status || 'open',
      order_no: stage.order_no ?? 0,
      is_default: stage.is_default ?? false,
      updated_at: new Date().toISOString(),
    };
    const q = stage.id && !stage.id.startsWith('s')
      ? supabase.from('lead_stages').update(row).eq('id', stage.id)
      : supabase.from('lead_stages').insert([row]);
    const { error } = await q;
    if (error) throw error;
    resetStageCache();
  },

  async deleteStage(id: string, key: string): Promise<void> {
    const { count } = await supabase.from('leads').select('id', { count: 'exact', head: true }).eq('stage', key);
    if ((count || 0) > 0) throw new Error(`This stage is used by ${count} leads. Move them to another stage first.`);
    const { error } = await supabase.from('lead_stages').delete().eq('id', id);
    if (error) throw error;
    resetStageCache();
  },

  // ---- Lead sources ----
  async saveSource(source: Partial<LeadSourceConfig>): Promise<void> {
    const row = {
      key: source.key || slugKey(source.name || 'source'),
      name: source.name,
      order_no: source.order_no ?? 0,
      is_default: source.is_default ?? false,
      updated_at: new Date().toISOString(),
    };
    const q = source.id && !source.id.startsWith('src')
      ? supabase.from('lead_sources').update(row).eq('id', source.id)
      : supabase.from('lead_sources').insert([row]);
    const { error } = await q;
    if (error) throw error;
  },

  async deleteSource(id: string, key: string): Promise<void> {
    const { count } = await supabase.from('leads').select('id', { count: 'exact', head: true }).eq('source', key);
    if ((count || 0) > 0) throw new Error(`This source is used by ${count} leads.`);
    const { error } = await supabase.from('lead_sources').delete().eq('id', id);
    if (error) throw error;
  },

  // ---- Campaigns ----
  async saveCampaign(name: string, id?: string): Promise<void> {
    const q = id
      ? supabase.from('lead_campaigns').update({ name }).eq('id', id)
      : supabase.from('lead_campaigns').insert([{ name }]);
    const { error } = await q;
    if (error) throw error;
  },

  async deleteCampaign(id: string): Promise<void> {
    const { error } = await supabase.from('lead_campaigns').delete().eq('id', id);
    if (error) throw error;
  },

  // ---- Custom fields ----
  async saveCustomField(field: Partial<CustomFieldConfig>): Promise<void> {
    const row = {
      module: field.module || 'lead',
      field_key: field.field_key || slugKey(field.label || 'field'),
      label: field.label,
      field_type: field.field_type || 'text',
      options: field.options || [],
      section: field.section || '',
      is_required: field.is_required ?? false,
      is_active: field.is_active ?? true,
      order_no: field.order_no ?? 0,
    };
    const q = field.id
      ? supabase.from('custom_fields').update(row).eq('id', field.id)
      : supabase.from('custom_fields').insert([row]);
    const { error } = await q;
    if (error) throw error;
  },

  async deleteCustomField(id: string): Promise<void> {
    const { error } = await supabase.from('custom_fields').update({ is_active: false }).eq('id', id);
    if (error) throw error;
  },
};
