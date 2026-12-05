import { supabase } from '../lib/supabase';
import type { PaymentRecord } from '../types/crm';
import { fetchAllRows } from './leadsService';

/**
 * Payments live in `order_payments` (shared with the Flutter app), linked to `lead_orders`.
 * This service maps them to the portal's PaymentRecord shape.
 */
interface PaymentRow {
  id: string;
  order_id: string;
  amount: number;
  mode: string;
  date: string;
  payment_number?: string;
  staff_name?: string;
  note?: string;
  created_at: string;
}

interface OrderRef {
  id: string;
  id_prefix?: string;
  order_number: string;
  type: string;
  staff_name?: string;
  customer_id?: string | null;
  lead_id?: string | null;
}

const orderLabel = (o?: OrderRef) =>
  o ? `${o.id_prefix || (o.type === 'invoice' ? 'INV-' : o.type === 'proforma_invoice' ? 'PFI-' : '')}${o.order_number}` : '';

export const paymentsService = {
  async fetchPayments(): Promise<PaymentRecord[]> {
    const payments = await fetchAllRows<PaymentRow>((from, to) =>
      supabase.from('order_payments').select('*').order('date', { ascending: false }).order('id', { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: PaymentRow[] | null; error: unknown }>
    );
    if (!payments.length) return [];

    const orderIds = [...new Set(payments.map((p) => p.order_id))];
    const { data: orders } = await supabase
      .from('lead_orders')
      .select('id,id_prefix,order_number,type,staff_name,customer_id,lead_id')
      .in('id', orderIds);
    const orderMap = new Map<string, OrderRef>((orders || []).map((o: OrderRef) => [o.id, o]));

    const customerIds = [...new Set((orders || []).map((o: OrderRef) => o.customer_id).filter(Boolean))] as string[];
    const leadIds = [...new Set((orders || []).map((o: OrderRef) => o.lead_id).filter(Boolean))] as string[];
    const [{ data: custs }, { data: lds }] = await Promise.all([
      customerIds.length ? supabase.from('customers').select('id,name,company').in('id', customerIds) : Promise.resolve({ data: [] }),
      leadIds.length ? supabase.from('leads').select('id,name,company').in('id', leadIds) : Promise.resolve({ data: [] }),
    ]);
    const contactMap = new Map<string, { name: string; company: string }>();
    [...(custs || []), ...(lds || [])].forEach((c: { id: string; name: string; company: string }) => contactMap.set(c.id, c));

    return payments.map((p) => {
      const o = orderMap.get(p.order_id);
      const contact = o ? contactMap.get(o.customer_id || '') || contactMap.get(o.lead_id || '') : undefined;
      return {
        id: p.id,
        payment_number: p.payment_number || p.id.slice(0, 8),
        sales_id: orderLabel(o),
        contact_name: contact?.name || '',
        company_name: contact?.company || '',
        mode: p.mode as PaymentRecord['mode'],
        amount: Number(p.amount) || 0,
        staff_name: p.staff_name || o?.staff_name || '',
        date: p.date,
        created_at: p.created_at,
      };
    });
  },

  /** sales_id must match an existing invoice / PFI number (e.g. "INV-96"). */
  async recordPayment(payment: Partial<PaymentRecord>): Promise<PaymentRecord> {
    const ref = (payment.sales_id || '').trim().toUpperCase();
    const m = ref.match(/^([A-Z]+-)?(\d+)$/);
    if (!m) throw new Error('Enter a valid Sales ID such as INV-96.');
    let q = supabase.from('lead_orders').select('id,id_prefix,order_number,type,staff_name,customer_id,lead_id,total_amount,payment_amount').eq('order_number', m[2]);
    if (m[1]) q = q.eq('id_prefix', m[1]);
    else q = q.eq('type', 'invoice');
    const { data: found, error: findErr } = await q.limit(1);
    if (findErr) throw findErr;
    const order = found?.[0];
    if (!order) throw new Error(`No invoice found with ID ${ref}.`);

    const row = {
      order_id: order.id,
      amount: payment.amount || 0,
      mode: payment.mode || 'Cash',
      date: payment.date || new Date().toISOString().split('T')[0],
      staff_name: payment.staff_name || '',
      created_at: new Date().toISOString(),
    };
    const { data, error } = await supabase.from('order_payments').insert([row]).select().single();
    if (error) throw error;

    // keep the invoice's paid total / status in sync (UpTeams behaviour)
    const paid = Number(order.payment_amount || 0) + Number(row.amount);
    await supabase
      .from('lead_orders')
      .update({
        payment_amount: paid,
        payment_status: paid <= 0 ? 'unpaid' : paid >= Number(order.total_amount || 0) ? 'paid' : 'partial',
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    return {
      id: data.id,
      payment_number: data.payment_number || data.id.slice(0, 8),
      sales_id: orderLabel(order),
      contact_name: payment.contact_name || '',
      company_name: payment.company_name || '',
      mode: row.mode as PaymentRecord['mode'],
      amount: Number(row.amount),
      staff_name: row.staff_name,
      date: row.date,
      created_at: row.created_at,
    };
  },

  /** Loads one payment with its invoice totals (for the Edit Payment dialog). */
  async getPaymentWithInvoice(id: string) {
    const { data: p, error } = await supabase
      .from('order_payments')
      .select('id,order_id,amount,mode,date,staff_name')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!p) throw new Error('Payment not found.');
    const { data: o } = await supabase
      .from('lead_orders')
      .select('id,id_prefix,order_number,type,total_amount,payment_amount,status')
      .eq('id', p.order_id)
      .maybeSingle();
    const { data: all } = await supabase.from('order_payments').select('id,amount').eq('order_id', p.order_id);
    const otherPaid = (all || []).filter((x) => x.id !== id).reduce((s, x) => s + Number(x.amount || 0), 0);
    return {
      payment: { id: p.id as string, amount: Number(p.amount) || 0, mode: (p.mode as string) || 'Online', date: (p.date as string) || '', staff_name: (p.staff_name as string) || '' },
      invoice: o
        ? { id: o.id as string, label: orderLabel(o as OrderRef), total: Number(o.total_amount || 0), status: o.status as string }
        : null,
      /** total of the invoice's other payments */
      otherPaid,
    };
  },

  /**
   * UpTeams "Edit" on a payment (Mode / Amount / Date). The invoice's paid amount and
   * payment status (Unpaid / Partially Paid / Fully Paid) are recalculated from all its payments.
   */
  async updatePayment(id: string, patch: { amount: number; mode: string; date: string }): Promise<void> {
    if (!(Number(patch.amount) > 0)) throw new Error('Amount must be greater than 0.');
    const { data: p, error: e1 } = await supabase
      .from('order_payments')
      .update({ amount: Number(patch.amount), mode: patch.mode, date: patch.date })
      .eq('id', id)
      .select('order_id')
      .maybeSingle();
    if (e1) throw e1;
    if (!p) throw new Error('Payment not found or you do not have access to it.');
    await this.syncInvoicePaid(p.order_id);
  },

  /** Recalculate an invoice's payment_amount / payment_status from its payments. */
  async syncInvoicePaid(orderId: string): Promise<void> {
    const [{ data: all }, { data: o }] = await Promise.all([
      supabase.from('order_payments').select('amount').eq('order_id', orderId),
      supabase.from('lead_orders').select('total_amount').eq('id', orderId).maybeSingle(),
    ]);
    const paid = Math.round((all || []).reduce((s, x) => s + Number(x.amount || 0), 0) * 100) / 100;
    const total = Number(o?.total_amount || 0);
    const { error } = await supabase
      .from('lead_orders')
      .update({
        payment_amount: paid,
        payment_status: paid <= 0 ? 'unpaid' : paid >= total ? 'paid' : 'partial',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);
    if (error) throw error;
  },

  async deletePayment(id: string): Promise<void> {
    const { data: p } = await supabase.from('order_payments').select('order_id,amount').eq('id', id).maybeSingle();
    const { error } = await supabase.from('order_payments').delete().eq('id', id);
    if (error) throw error;
    if (p?.order_id) await this.syncInvoicePaid(p.order_id);
  },
};
