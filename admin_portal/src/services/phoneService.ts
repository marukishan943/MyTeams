import { supabase } from '../lib/supabase';
import { phoneKey } from '../lib/phoneKey';
import type { Customer, Lead } from '../types/crm';

export interface PhoneOwner {
  kind: 'lead' | 'customer';
  id?: string;
  number: string;
  name: string;
  company?: string;
  staff_name?: string;
}

export interface PhoneExclude {
  /** the lead being edited / converted */
  leadId?: string | null;
  /** the customer being edited, or the customer a lead was converted into */
  customerId?: string | null;
}

/** "Lead #4130 SOLARIZ GREEN POWER (staff: Sachin Chauhan)" */
export function describeOwner(o: PhoneOwner): string {
  const who = o.company && o.company !== o.name ? `${o.name} (${o.company})` : o.name;
  return `${o.kind === 'lead' ? 'Lead' : 'Customer'} #${o.number} ${who}${o.staff_name ? ` · staff: ${o.staff_name}` : ''}`;
}

export const phoneService = {
  /**
   * Does another lead / customer of this company already have the number?
   * Asks the database (it sees every staff member's records); if that function is not installed yet it falls back to the
   * records this user can see, so the check still works for the user's own records.
   */
  async findOwner(phone: string, exclude: PhoneExclude, local: { leads: Lead[]; customers: Customer[] }): Promise<PhoneOwner | null> {
    const key = phoneKey(phone);
    if (!key) return null;
    const { data, error } = await supabase.rpc('find_phone_owner', {
      p_phone: phone,
      p_exclude_lead: exclude.leadId || null,
      p_exclude_customer: exclude.customerId || null,
    });
    if (!error && Array.isArray(data)) {
      const row = data[0] as (PhoneOwner & { name: string }) | undefined;
      return row ? { kind: row.kind, id: row.id, number: row.number, name: row.name, company: row.company, staff_name: row.staff_name } : null;
    }
    // fallback: what this user can see
    const lead = local.leads.find((l) => l.id !== exclude.leadId && l.customer_id !== exclude.customerId && phoneKey(l.phone) === key);
    if (lead) return { kind: 'lead', id: lead.id, number: lead.lead_number, name: lead.name, company: lead.company, staff_name: lead.staff_name };
    const cust = local.customers.find(
      (c) =>
        c.customer_number !== 'SYS_CONFIG' &&
        c.id !== exclude.customerId &&
        phoneKey(c.phone) === key &&
        !(exclude.leadId && local.leads.some((l) => l.id === exclude.leadId && l.customer_id === c.id))
    );
    return cust ? { kind: 'customer', id: cust.id, number: cust.customer_number, name: cust.name, company: cust.company, staff_name: cust.staff_name } : null;
  },

  /** for imports: which of these numbers already exist (key -> owner), one call for the whole file */
  async existingKeys(keys: string[], local: { leads: Lead[]; customers: Customer[] }): Promise<Map<string, PhoneOwner>> {
    const found = new Map<string, PhoneOwner>();
    const unique = [...new Set(keys.filter(Boolean))];
    if (unique.length === 0) return found;
    for (let i = 0; i < unique.length; i += 500) {
      const { data, error } = await supabase.rpc('existing_phone_keys', { p_keys: unique.slice(i, i + 500) });
      if (error || !Array.isArray(data)) {
        // function not installed: use what this user can see
        const want = new Set(unique);
        local.leads.forEach((l) => {
          const k = phoneKey(l.phone);
          if (k && want.has(k) && !found.has(k)) found.set(k, { kind: 'lead', number: l.lead_number, name: l.name });
        });
        local.customers.forEach((c) => {
          const k = phoneKey(c.phone);
          if (k && c.customer_number !== 'SYS_CONFIG' && want.has(k) && !found.has(k)) found.set(k, { kind: 'customer', number: c.customer_number, name: c.name });
        });
        return found;
      }
      (data as { key: string; kind: 'lead' | 'customer'; number: string; name: string }[]).forEach((r) => {
        if (!found.has(r.key)) found.set(r.key, { kind: r.kind, number: r.number, name: r.name });
      });
    }
    return found;
  },
};
