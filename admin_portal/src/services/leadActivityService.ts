import { supabase } from '../lib/supabase';
import { fetchAllRows } from './leadsService';

export interface LeadActivityNote {
  lead_id: string;
  content: string;
  is_system: boolean;
  staff_name: string;
  created_at: string;
}

/**
 * Notes written on leads between two moments (row-level security keeps it to the leads the user may see).
 * Manual notes = a call / visit / follow-up was logged; system notes include "Stage changed: A > B".
 */
export const leadActivityService = {
  async fetchNotes(fromIso: string, toIso: string): Promise<LeadActivityNote[]> {
    const rows = await fetchAllRows<LeadActivityNote>((from, to) =>
      supabase
        .from('lead_notes')
        .select('lead_id,content,is_system,staff_name,created_at')
        .gte('created_at', fromIso)
        .lt('created_at', toIso)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }) // unique last key so the pages never overlap
        .range(from, to) as unknown as PromiseLike<{ data: LeadActivityNote[] | null; error: unknown }>
    );
    return rows.map((r) => ({ ...r, is_system: !!r.is_system, staff_name: r.staff_name || '' }));
  },
};
