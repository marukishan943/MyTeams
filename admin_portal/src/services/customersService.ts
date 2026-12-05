import { supabase } from '../lib/supabase';
import type { Customer, CustomerNote } from '../types/crm';
import { fetchAllRows } from './leadsService';

export const customersService = {
  async fetchCustomers(): Promise<Customer[]> {
    try {
      return await fetchAllRows<Customer>((from, to) =>
        supabase
          .from('customers')
          .select(
            'id,customer_number,name,company,phone,email,website,category,status,gst,territory,address,street,area,city,state,pincode,country,lat_long,reference,parent_id,visit_images,staff_name,created_by,upteams_id,created_at,updated_at'
          )
          .neq('customer_number', 'SYS_CONFIG')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }) // unique last key so the pages never overlap
          .range(from, to) as unknown as PromiseLike<{ data: Customer[] | null; error: unknown }>
      );
    } catch (error) {
      console.error('Error fetching customers:', error);
      throw error;
    }
  },

  async createCustomer(customer: Partial<Customer>): Promise<Customer> {
    // Empty -> database trigger assigns the next sequential customer number (UpTeams behaviour)
    const customerNumber = customer.customer_number || '';

    const newCustomer = {
      ...customer,
      customer_number: customerNumber,
      category: customer.category || 'New',
      status: customer.status || 'Active',
      country: customer.country ?? 'India',
      created_by: customer.created_by || 'ISUN BEVERAGES',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('customers')
      .insert([newCustomer])
      .select()
      .single();

    if (error) {
      console.error('Error creating customer:', error);
      throw error;
    }
    return data;
  },

  async updateCustomer(
    id: string,
    updates: Partial<Customer>,
    previous?: Customer | null,
    staffName = ''
  ): Promise<Customer> {
    const updatePayload: Record<string, unknown> = {
      ...updates,
      updated_at: new Date().toISOString(),
    };
    delete updatePayload.id;
    delete updatePayload.created_at;

    const { data, error } = await supabase
      .from('customers')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating customer:', error);
      throw error;
    }

    // UpTeams writes automatic audit notes, e.g. "Company changed: abc > ABC"
    if (previous) {
      const tracked: [keyof Customer, string][] = [
        ['name', 'Name'],
        ['company', 'Company'],
        ['phone', 'Phone'],
        ['email', 'Email'],
        ['category', 'Category'],
        ['staff_name', 'Staff'],
        ['reference', 'REFERANCE'],
        ['status', 'Status'],
      ];
      const audit = tracked
        .filter(([key]) => key in updates && String(updates[key] ?? '') !== String(previous[key] ?? ''))
        .map(([key, label]) => `${label} changed: ${previous[key] ?? ''} > ${updates[key] ?? ''}`);
      if (audit.length) {
        const now = new Date().toISOString();
        const { error: noteError } = await supabase.from('customer_notes').insert(
          audit.map((content) => ({ customer_id: id, content, is_system: true, staff_name: staffName, created_at: now }))
        );
        if (noteError) console.error('Error writing customer audit notes:', noteError);
      }
    }
    return data;
  },

  async deleteCustomers(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from('customers').delete().in('id', ids.slice(i, i + 200));
      if (error) throw error;
    }
  },

  async assignStaff(ids: string[], staffName: string): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase
        .from('customers')
        .update({ staff_name: staffName, updated_at: new Date().toISOString() })
        .in('id', ids.slice(i, i + 200));
      if (error) throw error;
    }
  },

  async fetchCustomerNotes(customerId: string): Promise<CustomerNote[]> {
    const { data, error } = await supabase
      .from('customer_notes')
      .select('*')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('Error fetching customer notes:', error);
      return [];
    }
    return data || [];
  },

  async addCustomerNote(customerId: string, content: string, staffName = ''): Promise<CustomerNote> {
    const { data, error } = await supabase
      .from('customer_notes')
      .insert([{ customer_id: customerId, content, staff_name: staffName, created_at: new Date().toISOString() }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async updateCustomerNote(noteId: string, content: string): Promise<CustomerNote> {
    const { data, error } = await supabase
      .from('customer_notes')
      .update({ content, updated_at: new Date().toISOString() })
      .eq('id', noteId)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  async deleteCustomerNote(noteId: string): Promise<void> {
    const { error } = await supabase.from('customer_notes').delete().eq('id', noteId);
    if (error) throw error;
  },

  /** Bulk import (Excel/CSV). Rows without customer_number get the next sequence number. */
  async importCustomers(rows: Partial<Customer>[]): Promise<number> {
    let inserted = 0;
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200).map((r) => ({
        ...r,
        customer_number: r.customer_number?.toString().trim() || '',
        category: r.category || 'New',
        status: r.status || 'Active',
        country: r.country ?? 'India',
        created_at: now,
        updated_at: now,
      }));
      const { error, count } = await supabase.from('customers').insert(chunk, { count: 'exact' });
      if (error) throw error;
      inserted += count ?? chunk.length;
    }
    return inserted;
  },

  async deleteCustomer(id: string): Promise<void> {
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) {
      console.error('Error deleting customer:', error);
      throw error;
    }
  },
};
