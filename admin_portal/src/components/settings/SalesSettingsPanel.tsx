import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Trash2, Save, Upload } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CompanyConfig, SettingsListItem } from '../../types/crm';
import { supabase } from '../../lib/supabase';
import { settingsService } from '../../services/settingsService';
import { SettingsListManager, btnPrimary, inputCls, labelCls } from './SettingsListManager';
import { CustomFieldsManager } from './CustomFieldsManager';
import { SettingsTabs } from './SettingsTabs';

import { confirmDialog } from '../common/confirmDialog';
type Tab = 'settings' | 'products' | 'categories' | 'units' | 'payment' | 'statuses' | 'fields';

interface Product {
  id?: string;
  name: string;
  category: string;
  unit: string;
  rate: number;
  tax_percent: number;
  hsn_code: string;
  description: string;
  image_url?: string;
  order_no?: number;
  /** low stock level: the dashboard warns when the stock is at or below this number (0 = no warning) */
  min_stock?: number;
}

const blankProduct: Product = { name: '', category: '', unit: '', rate: 0, tax_percent: 18, hsn_code: '', description: '', image_url: '', min_stock: 0 };

export const SalesSettingsPanel: React.FC = () => {
  const [tab, setTab] = useState<Tab>('settings');
  const [cfg, setCfg] = useState<Partial<CompanyConfig>>({});
  const [msg, setMsg] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<SettingsListItem[]>([]);
  const [units, setUnits] = useState<SettingsListItem[]>([]);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProducts = async () => {
    const { data } = await supabase.from('inventory').select('*').order('order_no').order('name');
    setProducts((data as Product[]) || []);
  };

  useEffect(() => {
    settingsService.fetchCompany().then((c) => c && setCfg(c));
    loadProducts();
    settingsService.fetchList('product_category').then(setCategories);
    settingsService.fetchList('unit').then(setUnits);
  }, [tab]);

  const set = (k: keyof CompanyConfig, v: string) => setCfg((c) => ({ ...c, [k]: v }));

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await settingsService.saveCompany({
        pan: cfg.pan,
        quotation_prefix: cfg.quotation_prefix,
        proforma_prefix: cfg.proforma_prefix,
        invoice_prefix: cfg.invoice_prefix,
        order_prefix: cfg.order_prefix,
        bank_name: cfg.bank_name,
        bank_branch: cfg.bank_branch,
        upi_id: cfg.upi_id,
        bank_account_no: cfg.bank_account_no,
        bank_ifsc: cfg.bank_ifsc,
        invoice_notes: cfg.invoice_notes,
        terms: cfg.terms,
      });
      setMsg('Sales settings saved.');
    } catch (err) {
      setMsg(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
      setTimeout(() => setMsg(''), 3000);
    }
  };

  const saveProduct = async () => {
    if (!editProduct?.name.trim()) return alert('Name is required');
    setBusy(true);
    const row = {
      name: editProduct.name.trim(),
      category: editProduct.category || 'General',
      unit: editProduct.unit || '',
      rate: Number(editProduct.rate) || 0,
      tax_percent: Number(editProduct.tax_percent) || 0,
      hsn_code: editProduct.hsn_code || '',
      description: editProduct.description || '',
      image_url: editProduct.image_url || '',
      min_stock: Math.max(0, Number(editProduct.min_stock) || 0),
      updated_at: new Date().toISOString(),
    };
    const res = editProduct.id
      ? await supabase.from('inventory').update(row).eq('id', editProduct.id)
      : await supabase.from('inventory').insert([{ ...row, order_no: products.length + 1 }]);
    setBusy(false);
    if (res.error) return alert(res.error.message);
    setEditProduct(null);
    loadProducts();
  };

  const deleteProduct = async (p: Product) => {
    if (!(await confirmDialog(`Are you sure want to delete "${p.name}"?`))) return;
    const res = await supabase.from('inventory').delete().eq('id', p.id);
    if (res.error) return alert(res.error.message);
    loadProducts();
  };

  const uploadImage = async (file: File) => {
    try {
      const url = await settingsService.uploadFile('products', file);
      setEditProduct((p) => (p ? { ...p, image_url: url } : p));
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const field = (label: string, k: keyof CompanyConfig, mono = false) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input className={`${inputCls} ${mono ? 'font-mono' : ''}`} value={String(cfg[k] ?? '')} onChange={(e) => set(k, e.target.value)} />
    </div>
  );

  return (
    <div className="space-y-4">
      <h2 className="text-base font-bold text-gray-900">Sales Settings</h2>
      <SettingsTabs
        tabs={[
          { id: 'settings', label: 'Settings' },
          { id: 'products', label: 'Products' },
          { id: 'categories', label: 'Product Categories' },
          { id: 'units', label: 'Units' },
          { id: 'payment', label: 'Payment Modes' },
          { id: 'statuses', label: 'Order Statuses' },
          { id: 'fields', label: 'Custom Fields' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'settings' && (
        <form onSubmit={saveSettings} className="bg-white border border-gray-200 rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            {field('PAN', 'pan', true)}
            {field('Quotation Prefix', 'quotation_prefix', true)}
            {field('Proforma Invoice Prefix', 'proforma_prefix', true)}
            {field('Invoice Prefix', 'invoice_prefix', true)}
            {field('Order Prefix', 'order_prefix', true)}
          </div>
          <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider pt-1">Bank Details</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {field('Bank Name', 'bank_name')}
            {field('Branch', 'bank_branch')}
            {field('UPI', 'upi_id', true)}
            {field('Account No', 'bank_account_no', true)}
            {field('IFSC Code', 'bank_ifsc', true)}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Notes</label>
              <textarea rows={5} className={inputCls} value={cfg.invoice_notes || ''} onChange={(e) => set('invoice_notes', e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>Terms</label>
              <textarea rows={5} className={inputCls} value={cfg.terms || ''} onChange={(e) => set('terms', e.target.value)} />
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
            {msg && <span className="text-xs text-emerald-600">{msg}</span>}
            <button type="submit" disabled={busy} className={btnPrimary}><Save className="w-3.5 h-3.5" /> Save</button>
          </div>
        </form>
      )}

      {tab === 'products' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button className={btnPrimary} onClick={() => setEditProduct({ ...blankProduct })}><Plus className="w-3.5 h-3.5" /> Add Product</button>
          </div>
          <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#f8fafc] text-gray-600">
                <tr>
                  {['Name', 'Category', 'Unit', 'Price (₹)', 'Tax', 'HSN/SAC', 'Low Stock At'].map((h) => (
                    <th key={h} className="text-left px-3 py-2.5 font-semibold">{h}</th>
                  ))}
                  <th className="w-20"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {products.length === 0 && <tr><td colSpan={8} className="text-center py-6 text-gray-400">No records found</td></tr>}
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        {p.image_url && <img src={p.image_url} alt="" className="w-7 h-7 rounded object-cover border border-gray-200" />}
                        <div>
                          <div className="font-semibold">{p.name}</div>
                          {p.description && <div className="text-[10px] text-gray-400">{p.description}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">{p.category}</td>
                    <td className="px-3 py-2.5">{p.unit}</td>
                    <td className="px-3 py-2.5">{Number(p.rate).toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2.5">{p.tax_percent}%</td>
                    <td className="px-3 py-2.5 font-mono">{p.hsn_code}</td>
                    <td className="px-3 py-2.5">{Number(p.min_stock) > 0 ? `${Number(p.min_stock).toLocaleString('en-IN')} ${p.unit || ''}` : <span className="text-gray-300">—</span>}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button onClick={() => setEditProduct(p)} className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"><Edit2 className="w-3.5 h-3.5" /></button>
                      <button onClick={() => deleteProduct(p)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Modal isOpen={!!editProduct} onClose={() => setEditProduct(null)} title={editProduct?.id ? 'Edit Product' : 'Add Product'} maxWidth="xl">
            {editProduct && (
              <div className="space-y-3">
                <div>
                  <label className={labelCls}>Name <span className="text-rose-500">*</span></label>
                  <input className={inputCls} value={editProduct.name} onChange={(e) => setEditProduct({ ...editProduct, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Price</label>
                    <input type="number" className={inputCls} value={editProduct.rate} onChange={(e) => setEditProduct({ ...editProduct, rate: Number(e.target.value) })} />
                  </div>
                  <div>
                    <label className={labelCls}>Tax (%)</label>
                    <input type="number" className={inputCls} value={editProduct.tax_percent} onChange={(e) => setEditProduct({ ...editProduct, tax_percent: Number(e.target.value) })} />
                  </div>
                  <div>
                    <label className={labelCls}>Unit</label>
                    <select className={inputCls} value={editProduct.unit} onChange={(e) => setEditProduct({ ...editProduct, unit: e.target.value })}>
                      <option value="">Please Select</option>
                      {units.map((u) => <option key={u.id} value={u.short_code || u.name}>{u.short_code ? `${u.short_code} (${u.name})` : u.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Category</label>
                    <select className={inputCls} value={editProduct.category} onChange={(e) => setEditProduct({ ...editProduct, category: e.target.value })}>
                      <option value="">Please Select</option>
                      {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>HSN/SAC</label>
                    <input className={inputCls} value={editProduct.hsn_code} onChange={(e) => setEditProduct({ ...editProduct, hsn_code: e.target.value })} />
                  </div>
                  <div>
                    <label className={labelCls}>Low Stock Level</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className={inputCls}
                      value={editProduct.min_stock ?? 0}
                      onChange={(e) => setEditProduct({ ...editProduct, min_stock: Number(e.target.value) })}
                      placeholder="e.g. 50"
                    />
                    <p className="mt-1 text-[10px] text-gray-400">When the stock is this number or less, the dashboard shows a low stock warning. 0 = no warning.</p>
                  </div>
                  <div>
                    <label className={labelCls}>Image</label>
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-gray-300 rounded-lg text-xs cursor-pointer hover:bg-gray-50">
                      <Upload className="w-3.5 h-3.5" /> {editProduct.image_url ? 'Replace image' : 'Upload image'}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadImage(e.target.files[0])} />
                    </label>
                    {editProduct.image_url && <img src={editProduct.image_url} alt="" className="mt-2 w-16 h-16 rounded object-cover border border-gray-200" />}
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Description (default)</label>
                  <textarea rows={3} className={inputCls} value={editProduct.description} onChange={(e) => setEditProduct({ ...editProduct, description: e.target.value })} />
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                  <button onClick={() => setEditProduct(null)} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Cancel</button>
                  <button className={btnPrimary} disabled={busy} onClick={saveProduct}>{busy ? 'Saving…' : 'Save'}</button>
                </div>
              </div>
            )}
          </Modal>
        </div>
      )}

      {tab === 'categories' && <SettingsListManager listType="product_category" addLabel="Add Category" />}
      {tab === 'units' && <SettingsListManager listType="unit" addLabel="Add Unit" withShortCode />}
      {tab === 'payment' && <SettingsListManager listType="payment_mode" addLabel="Add Payment Mode" />}
      {tab === 'statuses' && <SettingsListManager listType="order_status" addLabel="Add Status" withColor />}
      {tab === 'fields' && <CustomFieldsManager module="order" withShowInPdf />}
    </div>
  );
};
