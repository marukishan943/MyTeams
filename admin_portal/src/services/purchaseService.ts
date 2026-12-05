import { supabase } from '../lib/supabase';
import type {
  BillAttachment,
  LedgerRow,
  PurchaseBill,
  StockAdjustment,
  Vendor,
  VendorPayment,
} from '../types/crm';

/**
 * Purchase module: vendors, purchase bills (stock in), vendor payments and
 * stock adjustments (opening stock, samples, wastage, corrections).
 * Stock itself is recalculated by the database (supabase_schema_purchase.sql).
 */

/** totals of one product from the stock ledger; net stock = opening + purchased − sold − sample − wastage + correction */
export interface StockSummary {
  opening: number;
  purchased: number;
  sold: number;
  sample: number;
  wastage: number;
  correction: number;
}
export const netStock = (s?: StockSummary) => (s ? s.opening + s.purchased - s.sold - s.sample - s.wastage + s.correction : 0);

const num = (v: unknown) => Number(v || 0);
const now = () => new Date().toISOString();

export const purLabel = (b: Pick<PurchaseBill, 'bill_number'>) => `PUR-${String(b.bill_number).padStart(3, '0')}`;
export const adjLabel = (a: Pick<StockAdjustment, 'adj_number'>) => `ADJ-${String(a.adj_number).padStart(3, '0')}`;
export const venLabel = (v: Pick<Vendor, 'vendor_number'>) => `VEN-${String(v.vendor_number).padStart(3, '0')}`;

function toBill(r: Record<string, unknown>): PurchaseBill {
  return {
    ...(r as unknown as PurchaseBill),
    items: Array.isArray(r.items) ? (r.items as PurchaseBill['items']) : [],
    attachments: Array.isArray(r.attachments) ? (r.attachments as BillAttachment[]) : [],
    taxable_amount: num(r.taxable_amount),
    total_tax: num(r.total_tax),
    discount_value: num(r.discount_value),
    total_discount: num(r.total_discount),
    round_off_amount: num(r.round_off_amount),
    total_amount: num(r.total_amount),
    paid_amount: num(r.paid_amount),
  };
}

function friendly(e: unknown): Error {
  const msg = (e as { message?: string })?.message || String(e);
  if (/relation .* does not exist|Could not find the table/i.test(msg))
    return new Error('The Purchase tables are not set up yet. Run supabase_schema_purchase.sql in Supabase → SQL Editor.');
  if (/violates row-level security|permission denied/i.test(msg)) return new Error('You do not have permission for this action.');
  if (/violates foreign key constraint/i.test(msg)) return new Error('This record is used by other entries and cannot be deleted.');
  return e instanceof Error ? e : new Error(msg);
}

export const purchaseService = {
  /* ───────── Vendors ───────── */
  async fetchVendors(): Promise<Vendor[]> {
    const { data, error } = await supabase.from('vendors').select('*').order('vendor_number', { ascending: false });
    if (error) throw friendly(error);
    return (data || []).map((v) => ({ ...v, opening_balance: num(v.opening_balance) }));
  },

  async saveVendor(v: Partial<Vendor>, id?: string): Promise<Vendor> {
    const row = {
      name: (v.name || '').trim(),
      company: v.company?.trim() || null,
      phone: v.phone?.trim() || null,
      email: v.email?.trim() || null,
      gstin: v.gstin?.trim().toUpperCase() || null,
      pan: v.pan?.trim().toUpperCase() || null,
      address: v.address?.trim() || null,
      city: v.city?.trim() || null,
      state: v.state?.trim() || null,
      pincode: v.pincode?.trim() || null,
      opening_balance: num(v.opening_balance),
      status: v.status || 'Active',
      note: v.note?.trim() || null,
      updated_at: now(),
    };
    if (!row.name) throw new Error('Vendor name is required.');
    const q = id
      ? supabase.from('vendors').update(row).eq('id', id).select().single()
      : supabase.from('vendors').insert([{ ...row, created_by_name: v.created_by_name || null }]).select().single();
    const { data, error } = await q;
    if (error) throw friendly(error);
    return data as Vendor;
  },

  async deleteVendor(id: string): Promise<void> {
    const { count } = await supabase.from('purchase_bills').select('id', { count: 'exact', head: true }).eq('vendor_id', id);
    if (count) throw new Error('This vendor has purchase bills, so it cannot be deleted. Keep it Inactive instead.');
    const { error } = await supabase.from('vendors').delete().eq('id', id);
    if (error) throw friendly(error);
  },

  /* ───────── Purchase bills ───────── */
  async fetchBills(): Promise<PurchaseBill[]> {
    const { data, error } = await supabase.from('purchase_bills').select('*').order('bill_date', { ascending: false }).order('bill_number', { ascending: false });
    if (error) throw friendly(error);
    return (data || []).map(toBill);
  },

  async saveBill(b: Partial<PurchaseBill>, id?: string): Promise<PurchaseBill> {
    if (!b.vendor_id) throw new Error('Please select a vendor.');
    const items = (b.items || []).filter((i) => i.product && num(i.quantity) > 0);
    if (!items.length) throw new Error('Add at least one product with a quantity.');
    const row = {
      vendor_id: b.vendor_id,
      vendor_bill_no: b.vendor_bill_no?.trim() || null,
      bill_date: b.bill_date,
      due_date: b.due_date || null,
      items,
      taxable_amount: num(b.taxable_amount),
      total_tax: num(b.total_tax),
      discount_type: b.discount_type || 'fixed',
      discount_value: num(b.discount_value),
      total_discount: num(b.total_discount),
      round_off: !!b.round_off,
      round_off_amount: num(b.round_off_amount),
      total_amount: num(b.total_amount),
      attachments: b.attachments || [],
      note: b.note?.trim() || null,
      staff_name: b.staff_name || null,
      updated_at: now(),
      // only sent by companies with multiple warehouses (flag `multi_warehouse`)
      ...(b.warehouse_id !== undefined ? { warehouse_id: b.warehouse_id || null } : {}),
    };
    const q = id
      ? supabase.from('purchase_bills').update(row).eq('id', id).select().single()
      : supabase.from('purchase_bills').insert([{ ...row, created_by_name: b.created_by_name || null }]).select().single();
    const { data, error } = await q;
    if (error) throw friendly(error);
    return toBill(data);
  },

  async setBillStatus(id: string, status: 'open' | 'cancelled'): Promise<void> {
    const { error } = await supabase.from('purchase_bills').update({ status, updated_at: now() }).eq('id', id);
    if (error) throw friendly(error);
  },

  async deleteBill(id: string): Promise<void> {
    const { data: b } = await supabase.from('purchase_bills').select('attachments').eq('id', id).maybeSingle();
    const { error } = await supabase.from('purchase_bills').delete().eq('id', id);
    if (error) throw friendly(error);
    const paths = ((b?.attachments as BillAttachment[]) || []).map((a) => a.path).filter(Boolean);
    if (paths.length) await supabase.storage.from('crm-files').remove(paths);
  },

  /** uploads a photo / PDF of the vendor's bill to crm-files/purchases/… */
  async uploadAttachment(file: File): Promise<BillAttachment> {
    const safe = file.name.replace(/[^\w.-]+/g, '_');
    const path = `purchases/${Date.now()}_${safe}`;
    const { error } = await supabase.storage.from('crm-files').upload(path, file, { upsert: false, contentType: file.type || undefined });
    if (error) throw friendly(error);
    const url = supabase.storage.from('crm-files').getPublicUrl(path).data.publicUrl;
    return { name: file.name, url, path };
  },

  async removeAttachment(path: string): Promise<void> {
    if (path) await supabase.storage.from('crm-files').remove([path]);
  },

  /* ───────── Vendor payments (bill paid amount / status is synced by the database) ───────── */
  async fetchPayments(): Promise<VendorPayment[]> {
    const { data, error } = await supabase.from('vendor_payments').select('*').order('date', { ascending: false }).order('payment_number', { ascending: false });
    if (error) throw friendly(error);
    return (data || []).map((p) => ({ ...p, amount: num(p.amount) }));
  },

  async savePayment(p: Partial<VendorPayment>, id?: string): Promise<void> {
    if (!(num(p.amount) > 0)) throw new Error('Amount must be greater than 0.');
    if (!p.bill_id) throw new Error('Please select a purchase bill.');
    const row = {
      bill_id: p.bill_id,
      vendor_id: p.vendor_id || null,
      amount: num(p.amount),
      mode: p.mode || null,
      date: p.date,
      reference: p.reference?.trim() || null,
      note: p.note?.trim() || null,
      staff_name: p.staff_name || null,
    };
    const { error } = id
      ? await supabase.from('vendor_payments').update(row).eq('id', id)
      : await supabase.from('vendor_payments').insert([row]);
    if (error) throw friendly(error);
  },

  async deletePayment(id: string): Promise<void> {
    const { error } = await supabase.from('vendor_payments').delete().eq('id', id);
    if (error) throw friendly(error);
  },

  /* ───────── Stock out / adjustments ───────── */
  async fetchAdjustments(): Promise<StockAdjustment[]> {
    const { data, error } = await supabase.from('stock_adjustments').select('*').order('date', { ascending: false }).order('adj_number', { ascending: false });
    if (error) throw friendly(error);
    return (data || []).map((a) => ({ ...a, items: Array.isArray(a.items) ? a.items : [] }));
  },

  async saveAdjustment(a: Partial<StockAdjustment>, id?: string): Promise<void> {
    const items = (a.items || []).filter((i) => i.product && num(i.quantity) !== 0);
    if (!items.length) throw new Error('Add at least one product with a quantity.');
    if (a.type !== 'correction' && items.some((i) => num(i.quantity) < 0)) throw new Error('Quantity must be more than 0.');
    const row = {
      type: a.type,
      date: a.date,
      items,
      contact_kind: a.contact_kind || null,
      contact_id: a.contact_id || null,
      given_to: a.given_to?.trim() || null,
      note: a.note?.trim() || null,
      photo_url: a.photo_url || null,
      staff_name: a.staff_name || null,
      updated_at: now(),
      ...(a.warehouse_id !== undefined ? { warehouse_id: a.warehouse_id || null } : {}),
    };
    const { error } = id
      ? await supabase.from('stock_adjustments').update(row).eq('id', id)
      : await supabase.from('stock_adjustments').insert([{ ...row, created_by_name: a.created_by_name || null }]);
    if (error) throw friendly(error);
  },

  async deleteAdjustment(id: string): Promise<void> {
    const { error } = await supabase.from('stock_adjustments').delete().eq('id', id);
    if (error) throw friendly(error);
  },

  /**
   * Stock figures of every product, added up from the stock ledger (one row per document line):
   * opening · purchased · sold · sample · wastage · correction (±).
   * The ledger is read in pages of 1000 rows so a long history is never cut off.
   */
  async fetchStockSummary(): Promise<Record<string, StockSummary>> {
    const out: Record<string, StockSummary> = {};
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('inventory_ledger')
        .select('product_id,doc_type,qty_in,qty_out,date,created_at')
        .order('date', { ascending: true })
        .order('created_at', { ascending: true })
        // the ledger view has no id: sort on every column read so rows that tie are identical and the
        // 1000-row pages can never count a different line twice or skip one
        .order('doc_id', { ascending: true })
        .order('product_id', { ascending: true })
        .order('doc_type', { ascending: true })
        .order('qty_in', { ascending: true })
        .order('qty_out', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw friendly(error);
      for (const r of data || []) {
        if (!r.product_id) continue;
        const s = (out[r.product_id] ||= { opening: 0, purchased: 0, sold: 0, sample: 0, wastage: 0, correction: 0 });
        const inn = num(r.qty_in);
        const outq = num(r.qty_out);
        if (r.doc_type === 'opening') s.opening += inn;
        else if (r.doc_type === 'purchase') s.purchased += inn;
        else if (r.doc_type === 'invoice') s.sold += outq;
        else if (r.doc_type === 'sample') s.sample += outq;
        else if (r.doc_type === 'wastage') s.wastage += outq;
        else if (r.doc_type === 'correction') s.correction += inn - outq;
      }
      if (!data || data.length < PAGE) break;
    }
    return out;
  },

  /* ───────── Stock ledger of one product ───────── */
  async fetchLedger(productId: string): Promise<LedgerRow[]> {
    const { data, error } = await supabase
      .from('inventory_ledger')
      .select('*')
      .eq('product_id', productId)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw friendly(error);
    return (data || []).map((r) => ({ ...r, qty_in: num(r.qty_in), qty_out: num(r.qty_out), rate: r.rate == null ? null : num(r.rate) }));
  },
};
