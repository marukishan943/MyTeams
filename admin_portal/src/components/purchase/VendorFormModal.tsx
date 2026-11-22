import React, { useState } from 'react';
import type { Vendor } from '../../types/crm';
import { purchaseService } from '../../services/purchaseService';
import { confirmDialog } from '../common/confirmDialog';
import { Dialog, btnPrimary, btnSecondary, inputCls, labelCls } from './purchaseUi';

export const VendorFormModal: React.FC<{
  vendor: Vendor | null;
  vendors: Vendor[];
  currentUserName: string;
  onClose: () => void;
  onSaved: (v: Vendor) => void;
}> = ({ vendor, vendors, currentUserName, onClose, onSaved }) => {
  const [f, setF] = useState<Partial<Vendor>>(() => vendor || { status: 'Active', opening_balance: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof Vendor, v: string | number) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setErr('');
    if (!f.name?.trim()) return setErr('Vendor name is required.');
    const digits = (f.phone || '').replace(/\D/g, '');
    const gst = (f.gstin || '').trim().toUpperCase();
    const dup = vendors.find(
      (v) =>
        v.id !== vendor?.id &&
        ((digits && (v.phone || '').replace(/\D/g, '').endsWith(digits.slice(-10))) || (gst && (v.gstin || '').toUpperCase() === gst))
    );
    if (dup && !(await confirmDialog(`${dup.company || dup.name} already has this phone number or GSTIN. Save anyway?`, { title: 'Possible duplicate', confirmText: 'Save', danger: false })))
      return;
    setBusy(true);
    try {
      onSaved(await purchaseService.saveVendor({ ...f, created_by_name: currentUserName }, vendor?.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof Vendor, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input className={inputCls} value={(f[k] as string | number | undefined) ?? ''} onChange={(e) => set(k, e.target.value)} {...props} />
    </div>
  );

  return (
    <Dialog
      title={vendor ? `Edit Vendor` : 'Add Vendor'}
      onClose={onClose}
      footer={
        <>
          <button className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button className={btnPrimary} onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field('name', 'Contact Name *', { autoFocus: true })}
        {field('company', 'Company')}
        {field('phone', 'Phone', { inputMode: 'tel' })}
        {field('email', 'Email', { type: 'email' })}
        {field('gstin', 'GSTIN', { maxLength: 15 })}
        {field('pan', 'PAN', { maxLength: 10 })}
        <div className="sm:col-span-2">{field('address', 'Address')}</div>
        {field('city', 'City')}
        {field('state', 'State')}
        {field('pincode', 'Pincode', { inputMode: 'numeric' })}
        {field('opening_balance', 'Opening Balance (₹ we owe)', { type: 'number', step: '0.01' })}
        <div>
          <label className={labelCls}>Status</label>
          <select className={inputCls} value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls}>Note</label>
          <textarea className={inputCls} rows={2} value={f.note || ''} onChange={(e) => set('note', e.target.value)} />
        </div>
      </div>
      {err && <p className="mt-3 text-xs text-rose-600 font-semibold">{err}</p>}
    </Dialog>
  );
};
