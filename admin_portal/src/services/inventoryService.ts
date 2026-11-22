import { supabase } from '../lib/supabase';
import type { InventoryItem } from '../types/crm';

export const inventoryService = {
  async fetchInventory(): Promise<InventoryItem[]> {
    try {
      const { data, error } = await supabase
        .from('inventory')
        .select('*')
        .order('name', { ascending: true });

      // only what the database returns: never sample products or another login's cached list
      if (error) {
        console.warn('Could not load inventory:', error.message);
        return [];
      }
      return data || [];
    } catch {
      return [];
    }
  },

  async addProduct(item: Partial<InventoryItem>): Promise<InventoryItem> {
    const qty = item.quantity || 0;
    const min = item.min_stock || 10;
    const status: InventoryItem['status'] =
      qty <= 0 ? 'Out of Stock' : qty <= min ? 'Low Stock' : 'In Stock';

    const newItem: InventoryItem = {
      id: `inv-${Date.now()}`,
      name: item.name || '',
      sku: item.sku || `SKU-${Math.floor(100 + Math.random() * 900)}`,
      category: item.category || 'General',
      unit: item.unit || 'Pcs',
      quantity: qty,
      min_stock: min,
      rate: item.rate || 0,
      status,
      updated_at: new Date().toISOString(),
    };

    try {
      await supabase.from('inventory').insert([newItem]);
    } catch (e) {
      console.warn(e);
    }

    const current = await this.fetchInventory();
    const updated = [newItem, ...current];
    localStorage.setItem('myteams_inventory', JSON.stringify(updated));
    return newItem;
  },

  async updateStock(id: string, deltaQty: number): Promise<void> {
    const current = await this.fetchInventory();
    const updated = current.map((i) => {
      if (i.id === id) {
        const newQty = i.quantity + deltaQty;
        const newStatus: InventoryItem['status'] =
          newQty <= 0 ? 'Out of Stock' : newQty <= i.min_stock ? 'Low Stock' : 'In Stock';
        return {
          ...i,
          quantity: newQty,
          status: newStatus,
          updated_at: new Date().toISOString(),
        };
      }
      return i;
    });

    try {
      const changed = updated.find((i) => i.id === id);
      if (changed) {
        await supabase
          .from('inventory')
          .update({
            quantity: changed.quantity,
            status: changed.status,
            updated_at: changed.updated_at,
          })
          .eq('id', id);
      }
    } catch (e) {
      console.warn(e);
    }

    localStorage.setItem('myteams_inventory', JSON.stringify(updated));
  },

  async deleteProduct(id: string): Promise<void> {
    try {
      await supabase.from('inventory').delete().eq('id', id);
    } catch (e) {
      console.warn(e);
    }
    const current = await this.fetchInventory();
    const updated = current.filter((i) => i.id !== id);
    localStorage.setItem('myteams_inventory', JSON.stringify(updated));
  },
};
