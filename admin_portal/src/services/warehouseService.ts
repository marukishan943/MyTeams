import { supabase } from '../lib/supabase';
import type { StockTransfer, StockTransferItem, Warehouse, WarehouseStockMap } from '../types/crm';

/**
 * Multiple warehouses (flag `multi_warehouse`, supabase_schema_warehouses.sql).
 * Stock of a document without a warehouse counts in the company's default warehouse, so old records need no change.
 */

const num = (v: unknown) => Number(v || 0);
const now = () => new Date().toISOString();

function friendly(e: unknown): Error {
  const msg = (e as { message?: string })?.message || String(e);
  if (/relation .* does not exist|Could not find the table|Could not find the .* column/i.test(msg))
    return new Error('Warehouses are not set up yet. Run supabase_schema_warehouses.sql in Supabase → SQL Editor.');
  if (/warehouses_name_uq|duplicate key/i.test(msg)) return new Error('A warehouse with this name already exists.');
  if (/violates row-level security|permission denied/i.test(msg)) return new Error('You do not have permission for this action.');
  if (/violates foreign key constraint/i.test(msg)) return new Error('This warehouse is used by stock entries, so it cannot be deleted. Mark it Inactive instead.');
  return e instanceof Error ? e : new Error(msg);
}

export const trfLabel = (t: Pick<StockTransfer, 'transfer_number'>) => `TRF-${String(t.transfer_number).padStart(3, '0')}`;

export const warehouseService = {
  async fetchWarehouses(): Promise<Warehouse[]> {
    const { data, error } = await supabase.from('warehouses').select('*').order('is_default', { ascending: false }).order('created_at', { ascending: true });
    if (error) throw friendly(error);
    return (data || []) as Warehouse[];
  },

  async saveWarehouse(w: { name: string; note?: string | null; is_active?: boolean }, id?: string): Promise<Warehouse> {
    const name = (w.name || '').trim();
    if (!name) throw new Error('Warehouse name is required.');
    const row = { name, note: w.note?.trim() || null, ...(w.is_active === undefined ? {} : { is_active: w.is_active }), updated_at: now() };
    const q = id ? supabase.from('warehouses').update(row).eq('id', id).select().single() : supabase.from('warehouses').insert([row]).select().single();
    const { data, error } = await q;
    if (error) throw friendly(error);
    return data as Warehouse;
  },

  async deleteWarehouse(id: string): Promise<void> {
    const { error } = await supabase.from('warehouses').delete().eq('id', id);
    if (error) throw friendly(error);
  },

  /** quantity of every product in every warehouse (from the warehouse_stock view) */
  async fetchStock(): Promise<WarehouseStockMap> {
    const out: WarehouseStockMap = {};
    const { data, error } = await supabase.from('warehouse_stock').select('product_id,warehouse_id,qty');
    if (error) throw friendly(error);
    for (const r of data || []) {
      if (!r.product_id || !r.warehouse_id) continue;
      (out[r.product_id] ||= {})[r.warehouse_id] = num(r.qty);
    }
    return out;
  },

  async fetchTransfers(): Promise<StockTransfer[]> {
    const { data, error } = await supabase.from('stock_transfers').select('*').order('date', { ascending: false }).order('transfer_number', { ascending: false });
    if (error) throw friendly(error);
    return (data || []).map((t) => ({ ...t, items: Array.isArray(t.items) ? t.items : [] })) as StockTransfer[];
  },

  async saveTransfer(
    t: { date: string; from_warehouse_id: string; to_warehouse_id: string; items: StockTransferItem[]; note?: string; staff_name?: string; created_by_name?: string },
    stock: WarehouseStockMap,
    /** editing: the transfer being changed (its old effect is taken back before the new one is checked) */
    old?: StockTransfer
  ): Promise<void> {
    if (!t.from_warehouse_id || !t.to_warehouse_id) throw new Error('Select the From and To warehouse.');
    if (t.from_warehouse_id === t.to_warehouse_id) throw new Error('From and To warehouse must be different.');
    const items = t.items.filter((i) => i.product && num(i.quantity) > 0);
    if (!items.length) throw new Error('Add at least one product with a quantity.');
    // stock after this transfer (the old version, when editing, is reversed first); nothing may go below zero
    const after: WarehouseStockMap = {};
    Object.entries(stock).forEach(([p, m]) => (after[p] = { ...m }));
    const bump = (p: string | undefined, wh: string, d: number) => {
      if (!p) return;
      (after[p] ||= {})[wh] = (after[p][wh] || 0) + d;
    };
    old?.items.forEach((i) => {
      bump(i.product_id, old.from_warehouse_id, num(i.quantity));
      bump(i.product_id, old.to_warehouse_id, -num(i.quantity));
    });
    items.forEach((i) => {
      bump(i.product_id, t.from_warehouse_id, -num(i.quantity));
      bump(i.product_id, t.to_warehouse_id, num(i.quantity));
    });
    for (const [p, m] of Object.entries(after)) {
      for (const [wh, q] of Object.entries(m)) {
        const before = stock[p]?.[wh] || 0;
        if (q < -1e-9 && q < before) {
          const name = items.find((i) => i.product_id === p)?.product || old?.items.find((i) => i.product_id === p)?.product || 'Product';
          throw new Error(`${name}: not enough stock in ${wh === t.from_warehouse_id ? 'the From warehouse' : 'that warehouse (it was already used)'} (it would become ${q.toLocaleString('en-IN', { maximumFractionDigits: 3 })}).`);
        }
      }
    }
    const row = { date: t.date, from_warehouse_id: t.from_warehouse_id, to_warehouse_id: t.to_warehouse_id, items, note: t.note?.trim() || null, staff_name: t.staff_name || null };
    const { error } = old
      ? await supabase.from('stock_transfers').update(row).eq('id', old.id)
      : await supabase.from('stock_transfers').insert([{ ...row, created_by_name: t.created_by_name || null }]);
    if (error) throw friendly(error);
  },

  async deleteTransfer(id: string): Promise<void> {
    const { error } = await supabase.from('stock_transfers').delete().eq('id', id);
    if (error) throw friendly(error);
  },
};
