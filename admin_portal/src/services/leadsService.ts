import { supabase } from '../lib/supabase';
import type { Lead, LeadNote, LeadStageConfig } from '../types/crm';

const PAGE_SIZE = 1000; // PostgREST returns at most 1000 rows per request

/** Fetch every row of a query by paging with .range() (Supabase caps a single response at 1000 rows). */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return all;
}

// Columns the list needs (upteams_raw is large and only kept for audit)
const LEAD_COLUMNS =
  'id,lead_number,name,company,phone,email,website,gst,territory,address,street,area,city,state,pincode,country,lat_long,' +
  'date,source,stage,rating,title,value,note,reference,contact_reference,campaign,custom_fields,visit_images,is_closed,' +
  'staff_name,user_id,customer_id,created_by_name,updated_by_name,upteams_id,upteams_contact_id,created_at,updated_at';

let stageClosedCache: Record<string, boolean> | null = null;

async function isClosedStage(stage: string): Promise<boolean> {
  if (!stageClosedCache) {
    const { data } = await supabase.from('lead_stages').select('key,status');
    stageClosedCache = {};
    (data || []).forEach((s: Pick<LeadStageConfig, 'key' | 'status'>) => {
      stageClosedCache![s.key] = s.status === 'closed';
    });
  }
  return stageClosedCache[stage] ?? stage === 'converted';
}

export function resetStageCache() {
  stageClosedCache = null;
}

export const leadsService = {
  async fetchLeads(): Promise<Lead[]> {
    try {
      return await fetchAllRows<Lead>((from, to) =>
        supabase
          .from('leads')
          .select(LEAD_COLUMNS)
          .order('date', { ascending: false })
          .order('created_at', { ascending: false })
          // many imported leads share the same date + time: without a unique last key the 1000-row pages
          // overlap (some leads counted twice, others missed)
          .order('id', { ascending: false })
          .range(from, to) as unknown as PromiseLike<{ data: Lead[] | null; error: unknown }>
      );
    } catch (error) {
      console.error('Error fetching leads:', error);
      throw error;
    }
  },

  async createLead(lead: Partial<Lead>): Promise<Lead> {
    const stage = lead.stage || 'newLead';
    const now = new Date().toISOString();
    const newLead: Partial<Lead> = {
      ...lead,
      // Empty lead_number lets the database trigger assign the next sequential number
      lead_number: lead.lead_number?.trim() || '',
      source: lead.source ?? 'call',
      stage,
      is_closed: await isClosedStage(stage),
      date: lead.date || now,
      created_at: now,
      updated_at: now,
    };
    delete (newLead as Record<string, unknown>).id;

    const { data, error } = await supabase.from('leads').insert([newLead]).select(LEAD_COLUMNS).single();
    if (error) {
      console.error('Error creating lead:', error);
      throw error;
    }
    return data as unknown as Lead;
  },

  async updateLead(id: string, updates: Partial<Lead>, previous?: Lead | null): Promise<Lead> {
    const updatePayload: Record<string, unknown> = { ...updates, updated_at: new Date().toISOString() };
    delete updatePayload.id;
    delete updatePayload.created_at;

    if (updates.stage) {
      updatePayload.is_closed = await isClosedStage(updates.stage);
    }

    const { data, error } = await supabase
      .from('leads')
      .update(updatePayload)
      .eq('id', id)
      .select(LEAD_COLUMNS)
      .single();

    if (error) {
      console.error('Error updating lead:', error);
      throw error;
    }
    const updated = data as unknown as Lead;

    // UpTeams writes automatic audit notes, e.g. "Stage changed: New > Contacted", "Phone changed: A > B"
    if (previous) {
      const audit: string[] = [];
      const tracked: [keyof Lead, string][] = [
        ['name', 'Name'],
        ['company', 'Company'],
        ['phone', 'Phone'],
        ['email', 'Email'],
      ];
      for (const [key, label] of tracked) {
        if (key in updates && String(updates[key] ?? '') !== String(previous[key] ?? '')) {
          audit.push(`${label} changed: ${previous[key] ?? ''} > ${updates[key] ?? ''}`);
        }
      }
      const needNames =
        (updates.source !== undefined && updates.source !== previous.source) ||
        (updates.stage !== undefined && updates.stage !== previous.stage);
      if (needNames) {
        const [{ data: sources }, { data: stages }] = await Promise.all([
          supabase.from('lead_sources').select('key,name'),
          supabase.from('lead_stages').select('key,name'),
        ]);
        const nameOf = (list: { key: string; name: string }[] | null, k: string) =>
          (list || []).find((s) => s.key === k)?.name || k;
        if (updates.source !== undefined && updates.source !== previous.source) {
          audit.push(`Source changed: ${nameOf(sources, previous.source)} > ${nameOf(sources, updates.source)}`);
        }
        if (updates.stage !== undefined && updates.stage !== previous.stage) {
          audit.push(`Stage changed: ${nameOf(stages, previous.stage)} > ${nameOf(stages, updates.stage)}`);
        }
      }
      if (audit.length) {
        const now = new Date().toISOString();
        await supabase.from('lead_notes').insert(
          audit.map((content) => ({
            lead_id: id,
            content,
            is_system: true,
            staff_name: updates.updated_by_name || '',
            created_at: now,
          }))
        );
      }
    }
    return updated;
  },

  async deleteLead(id: string): Promise<void> {
    const { error } = await supabase.from('leads').delete().eq('id', id);
    if (error) {
      console.error('Error deleting lead:', error);
      throw error;
    }
  },

  async deleteLeads(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from('leads').delete().in('id', ids.slice(i, i + 200));
      if (error) throw error;
    }
  },

  async assignStaff(ids: string[], staffName: string): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase
        .from('leads')
        .update({ staff_name: staffName, updated_at: new Date().toISOString() })
        .in('id', ids.slice(i, i + 200));
      if (error) throw error;
    }
  },

  /** Bulk import (Excel/CSV). Rows without lead_number get the next sequence number. */
  async importLeads(rows: Partial<Lead>[]): Promise<number> {
    let inserted = 0;
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = await Promise.all(
        rows.slice(i, i + 200).map(async (r) => ({
          ...r,
          lead_number: r.lead_number?.toString().trim() || '',
          stage: r.stage || 'newLead',
          source: r.source || 'call',
          is_closed: await isClosedStage(r.stage || 'newLead'),
          date: r.date || now,
          created_at: now,
          updated_at: now,
        }))
      );
      const { error, count } = await supabase.from('leads').insert(chunk, { count: 'exact' });
      if (error) throw error;
      inserted += count ?? chunk.length;
    }
    return inserted;
  },

  async fetchLeadNotes(leadId: string): Promise<LeadNote[]> {
    const { data, error } = await supabase
      .from('lead_notes')
      .select('*')
      .eq('lead_id', leadId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching lead notes:', error);
      return [];
    }
    return data || [];
  },

  async addLeadNote(leadId: string, content: string, staffName = ''): Promise<LeadNote> {
    const { data, error } = await supabase
      .from('lead_notes')
      .insert([{ lead_id: leadId, content, staff_name: staffName, created_at: new Date().toISOString() }])
      .select()
      .single();

    if (error) {
      console.error('Error adding lead note:', error);
      throw error;
    }
    return data;
  },

  async updateLeadNote(noteId: string, content: string): Promise<LeadNote> {
    const { data, error } = await supabase
      .from('lead_notes')
      .update({ content, updated_at: new Date().toISOString() })
      .eq('id', noteId)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async deleteLeadNote(noteId: string): Promise<void> {
    const { error } = await supabase.from('lead_notes').delete().eq('id', noteId);
    if (error) throw error;
  },
};
