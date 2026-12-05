import { supabase } from '../lib/supabase';
import type { Customer, DispatchInfo, SalesOrder } from '../types/crm';
import { fetchAllRows } from './leadsService';

const ORDER_COLUMNS =
  'id,order_number,id_prefix,lead_id,customer_id,reference_name,notes,type,status,date,due_date,staff_name,' +
  'taxable_amount,total_tax,discount_type,discount_value,total_discount,round_off,round_off_amount,total_amount,' +
  'payment_amount,payment_status,public_link,custom_fields,created_by_name,upteams_id,dispatch,items,created_at,updated_at';

// multiple warehouses (flag `multi_warehouse`): each invoice also carries its warehouse. Databases without the
// warehouse_id column (supabase_schema_warehouses.sql not run) fall back to the old column list.
let warehouseColumn: 'unknown' | 'yes' | 'no' = 'unknown';

const asOrder =(r: SalesOrder): SalesOrder => ({ ...r, items: Array.isArray(r.items) ? r.items : [] });

export const salesService = {
  async fetchOrders(type?: 'order' | 'invoice' | 'proforma_invoice'): Promise<SalesOrder[]> {
    let data: SalesOrder[];
    const load = (cols: string) =>
      fetchAllRows<SalesOrder>((from, to) => {
        let query = supabase.from('lead_orders').select(cols).order('date', { ascending: false }).order('created_at', { ascending: false })
          .order('id', { ascending: false }); // unique last key so the pages never overlap
        if (type) query = query.eq('type', type);
        return query.range(from, to) as unknown as PromiseLike<{ data: SalesOrder[] | null; error: unknown }>;
      });
    try {
      if (warehouseColumn === 'no') data = await load(ORDER_COLUMNS);
      else {
        try {
          data = await load(`${ORDER_COLUMNS},warehouse_id`);
          warehouseColumn = 'yes';
        } catch (e) {
          if (!/warehouse_id/i.test(String((e as { message?: string })?.message || e))) throw e;
          warehouseColumn = 'no';
          data = await load(ORDER_COLUMNS);
        }
      }
    } catch (error) {
      console.error('Error fetching sales orders:', error);
      throw error;
    }
    return (data || []).map((order) => ({
      ...order,
      items: Array.isArray(order.items) ? order.items : [],
    }));
  },

  async createOrder(order: Partial<SalesOrder>): Promise<SalesOrder> {
    // Empty -> database trigger assigns the next number per document type (PFI-/INV- like UpTeams)
    const orderNumber = order.order_number || '';

    const newOrder = {
      ...order,
      order_number: orderNumber,
      type: order.type || 'invoice',
      status: order.status || 'open',
      date: order.date || new Date().toISOString().split('T')[0],
      items: order.items || [],
      taxable_amount: order.taxable_amount || 0,
      discount_value: order.discount_value || 0,
      total_amount: order.total_amount || 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('lead_orders')
      .insert([newOrder])
      .select()
      .single();

    if (error) {
      console.error('Error creating sales order:', error);
      throw error;
    }
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items : [],
    };
  },

  async updateOrder(id: string, updates: Partial<SalesOrder>): Promise<SalesOrder> {
    const updatePayload = {
      ...updates,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('lead_orders')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating sales order:', error);
      throw error;
    }
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items : [],
    };
  },

  /**
   * UpTeams "Convert to Invoice": copies the proforma invoice (contact, items, totals, custom fields)
   * into a new invoice with the next INV- number, then marks the proforma invoice as Converted.
   */
  async convertToInvoice(
    pfi: SalesOrder,
    invoicePrefix = 'INV-',
    dispatch: DispatchInfo | null = null,
    warehouseId?: string
  ): Promise<{ invoice: SalesOrder; proforma: SalesOrder }> {
    const today = new Date().toISOString().split('T')[0];
    const invoice = await this.createOrder({
      type: 'invoice',
      id_prefix: invoicePrefix || 'INV-',
      order_number: '',
      lead_id: pfi.lead_id || null,
      customer_id: pfi.customer_id || null,
      reference_name: pfi.reference_name || '',
      notes: pfi.notes || '',
      custom_fields: pfi.custom_fields || {},
      staff_name: pfi.staff_name || '',
      status: 'open',
      date: today,
      due_date: pfi.due_date || null,
      items: pfi.items || [],
      taxable_amount: pfi.taxable_amount || 0,
      total_tax: pfi.total_tax || 0,
      discount_type: pfi.discount_type || 'fixed',
      discount_value: pfi.discount_value || 0,
      total_discount: pfi.total_discount || 0,
      round_off: pfi.round_off ?? false,
      round_off_amount: pfi.round_off_amount || 0,
      total_amount: pfi.total_amount || 0,
      payment_amount: 0,
      payment_status: 'unpaid',
      created_by_name: pfi.created_by_name || '',
      ...(dispatch ? { dispatch } : {}),
      ...(warehouseId ? { warehouse_id: warehouseId } : {}),
    });
    const proforma = await this.updateOrder(pfi.id, { status: 'converted' });
    return { invoice, proforma };
  },

  async fetchOrderPayments(orderId: string) {
    const { data, error } = await supabase
      .from('order_payments')
      .select('id,order_id,amount,mode,date,payment_number,staff_name,note,created_at')
      .eq('order_id', orderId)
      .order('date', { ascending: true });
    if (error) throw error;
    return (data || []) as {
      id: string;
      order_id: string;
      amount: number;
      mode: string;
      date: string;
      payment_number?: string;
      staff_name?: string;
      note?: string;
      created_at: string;
    }[];
  },

  /**
   * Flag `dispatch_notify`: the courier details were sent to the customer. Saved through a database function, because
   * a salesman may only update his own invoices and the dispatch department none. Returns the invoice's new dispatch info.
   */
  async markCustomerNotified(order: SalesOrder, by: string): Promise<DispatchInfo> {
    const { data, error } = await supabase.rpc('dispatch_mark_notified', { p_order: order.id, p_by: by, p_notified: true });
    if (error) throw new Error(error.message);
    return ((data as SalesOrder)?.dispatch || { ...order.dispatch!, customer_notified_at: new Date().toISOString(), customer_notified_by: by }) as DispatchInfo;
  },

  /** Dispatch department: invoices sent to dispatch (+ the customers they need). The database checks the Dispatch right. */
  async fetchDispatchQueue(): Promise<{ orders: SalesOrder[]; customers: Customer[] }> {
    const { data, error } = await supabase.rpc('dispatch_queue');
    if (error) throw error;
    const d = (data || {}) as { orders?: SalesOrder[]; customers?: Customer[] };
    return { orders: (d.orders || []).map(asOrder), customers: d.customers || [] };
  },

  /** Dispatch department / Admin: tracking number + courier / transport → the invoice shows "Dispatch Done". */
  async completeDispatch(orderId: string, input: { tracking_no: string; courier: string; note?: string; date?: string; invoice_no?: string }): Promise<SalesOrder> {
    // invoice_no is only sent by companies with flag `dispatch_notify` (it uses the wrapper function that also saves it)
    const withInvoiceNo = input.invoice_no !== undefined;
    const { data, error } = await supabase.rpc(withInvoiceNo ? 'dispatch_complete_notify' : 'dispatch_complete', {
      p_order: orderId,
      p_tracking: input.tracking_no,
      p_courier: input.courier,
      ...(withInvoiceNo ? { p_invoice_no: input.invoice_no } : {}),
      p_note: input.note || null,
      ...(input.date ? { p_date: input.date } : {}),
    });
    if (error) throw new Error(error.message);
    return asOrder(data as SalesOrder);
  },

  async deleteOrder(id: string): Promise<void> {
    const { error } = await supabase.from('lead_orders').delete().eq('id', id);
    if (error) {
      console.error('Error deleting sales order:', error);
      throw error;
    }
  },
};
