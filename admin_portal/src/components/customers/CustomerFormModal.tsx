import React, { useState, useEffect } from 'react';
import { Building2, Mail, Globe, Tag, FileText, User as UserIcon, Plus, Minus } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CrmConfig, Customer } from '../../types/crm';

interface CustomerFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: Partial<Customer>) => Promise<void>;
  initialData?: Customer | null;
  staffList: string[];
  config: CrmConfig;
  /** Existing customer numbers, used to suggest the next ID and block duplicates (UpTeams behaviour) */
  existingNumbers: string[];
}

const COUNTRIES = [
  'India', 'Afghanistan', 'Australia', 'Bahrain', 'Bangladesh', 'Bhutan', 'Canada', 'China', 'France', 'Germany',
  'Indonesia', 'Italy', 'Japan', 'Kenya', 'Kuwait', 'Malaysia', 'Maldives', 'Mauritius', 'Myanmar', 'Nepal',
  'Netherlands', 'New Zealand', 'Nigeria', 'Oman', 'Pakistan', 'Philippines', 'Qatar', 'Saudi Arabia', 'Singapore',
  'South Africa', 'Sri Lanka', 'Tanzania', 'Thailand', 'Uganda', 'United Arab Emirates', 'United Kingdom',
  'United States', 'Vietnam',
];

const inputCls =
  'w-full h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';
const labelCls = 'block text-xs font-semibold text-gray-600 mb-1';

/** Input with a grey icon/prefix cell on the left, like the UpTeams form. */
const Addon: React.FC<{ prefix: React.ReactNode; children: React.ReactNode }> = ({ prefix, children }) => (
  <div className="flex h-9 border border-gray-300 rounded-lg bg-white overflow-hidden focus-within:ring-2 focus-within:ring-[#3949ab] focus-within:border-[#3949ab]">
    <span className="flex items-center justify-center px-2.5 bg-gray-50 border-r border-gray-300 text-gray-500 text-xs shrink-0">{prefix}</span>
    {children}
  </div>
);
const addonInput = 'flex-1 min-w-0 text-xs px-2.5 outline-none bg-transparent';

const Req = () => <span className="text-rose-500"> *</span>;

const Card: React.FC<{ title: React.ReactNode; children?: React.ReactNode; onTitleClick?: () => void }> = ({ title, children, onTitleClick }) => (
  <section className="rounded-lg border border-gray-200 bg-white">
    <h4
      onClick={onTitleClick}
      className={`px-4 py-3 text-sm font-semibold text-gray-800 flex items-center gap-1.5 ${children ? 'border-b border-gray-200' : ''} ${onTitleClick ? 'cursor-pointer select-none' : ''}`}
    >
      {title}
    </h4>
    {children && <div className="p-4">{children}</div>}
  </section>
);

/** UpTeams "Apply Formatting": keep digits only and drop a leading 0 / 91 country code from 12-digit numbers. */
function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  staffList,
  config,
  existingNumbers,
}) => {
  const categories = [...config.customerCategories].sort((a, b) => a.order_no - b.order_no).map((c) => c.name);
  const defaultCategory = config.customerCategories.find((c) => c.is_default)?.name || categories[0] || 'New';

  const nextNumber = () =>
    String(existingNumbers.reduce((max, n) => Math.max(max, parseInt(String(n).replace(/\D/g, ''), 10) || 0), 0) + 1);

  const blank = (): Partial<Customer> => ({
    customer_number: nextNumber(),
    name: '',
    company: '',
    staff_name: '',
    phone: '',
    email: '',
    website: '',
    category: defaultCategory,
    gst: '',
    lat_long: '',
    street: '',
    area: '',
    city: '',
    state: '',
    pincode: '',
    country: 'India',
    status: 'Active',
  });

  const [formData, setFormData] = useState<Partial<Customer>>(blank());
  const [applyFormatting, setApplyFormatting] = useState(true);
  const [showAddress, setShowAddress] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialData) {
      // Older records keep the whole address in `address`; show it in Street so nothing is lost
      const street = initialData.street || (!initialData.area ? initialData.address || '' : '');
      setFormData({ ...initialData, street });
      setShowAddress(true);
    } else {
      setFormData(blank());
      setShowAddress(false);
    }
    setApplyFormatting(true);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData, isOpen]);

  const set = (patch: Partial<Customer>) => setFormData((f) => ({ ...f, ...patch }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = String(formData.customer_number || '').trim();
    const phone = applyFormatting ? formatPhone(formData.phone || '') : (formData.phone || '').trim();

    if (!id) return setError('ID is required.');
    if (existingNumbers.some((n) => n === id && n !== initialData?.customer_number)) {
      return setError(`ID ${id} is already used by another customer.`);
    }
    if (!formData.name?.trim()) return setError('Name is required.');
    if (!formData.staff_name) return setError('Staff is required.');
    if (!phone) return setError('Phone is required.');
    if (!formData.category) return setError('Category is required.');

    setIsSubmitting(true);
    setError('');
    try {
      const address = [formData.street, formData.area].map((x) => (x || '').trim()).filter(Boolean).join(', ');
      await onSubmit({
        ...formData,
        customer_number: id,
        name: formData.name.trim(),
        phone,
        address,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialData ? `Edit Customer #${initialData.customer_number}` : 'Add Customer'}
      maxWidth="4xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 bg-gray-50 -m-6 p-6">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}

        {/* ── Basic Details ── */}
        <Card title="Basic Details">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-4 gap-y-3">
            <div className="lg:col-span-2">
              <label className={labelCls}>ID<Req /></label>
              <input
                type="number"
                min={1}
                value={formData.customer_number || ''}
                onChange={(e) => set({ customer_number: e.target.value })}
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Name<Req /></label>
              <input type="text" value={formData.name || ''} onChange={(e) => set({ name: e.target.value })} className={inputCls} />
            </div>
            <div className="lg:col-span-4">
              <label className={labelCls}>Company</label>
              <Addon prefix={<Building2 className="w-3.5 h-3.5" />}>
                <input type="text" value={formData.company || ''} onChange={(e) => set({ company: e.target.value })} className={addonInput} />
              </Addon>
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Staff<Req /></label>
              <Addon prefix={<UserIcon className="w-3.5 h-3.5" />}>
                <select value={formData.staff_name || ''} onChange={(e) => set({ staff_name: e.target.value })} className={`${addonInput} cursor-pointer`}>
                  <option value="">Please Select</option>
                  {staffList.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                  {formData.staff_name && !staffList.includes(formData.staff_name) && (
                    <option value={formData.staff_name}>{formData.staff_name}</option>
                  )}
                </select>
              </Addon>
            </div>

            <div className="lg:col-span-5">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-gray-600">Phone<Req /></label>
                <label className="flex items-center gap-1 text-[11px] text-gray-600 cursor-pointer" title="Keep digits only and remove +91 / leading 0">
                  <input type="checkbox" checked={applyFormatting} onChange={(e) => setApplyFormatting(e.target.checked)} />
                  Apply Formatting
                </label>
              </div>
              <Addon prefix="+91">
                <input type="tel" value={formData.phone || ''} onChange={(e) => set({ phone: e.target.value })} className={addonInput} />
              </Addon>
            </div>
            <div className="lg:col-span-4">
              <label className={labelCls}>Email</label>
              <Addon prefix={<Mail className="w-3.5 h-3.5" />}>
                <input type="email" value={formData.email || ''} onChange={(e) => set({ email: e.target.value })} className={addonInput} />
              </Addon>
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Website</label>
              <Addon prefix={<Globe className="w-3.5 h-3.5" />}>
                <input type="text" value={formData.website || ''} onChange={(e) => set({ website: e.target.value })} className={addonInput} />
              </Addon>
            </div>

            <div className="lg:col-span-5">
              <label className={labelCls}>Category<Req /></label>
              <Addon prefix={<Tag className="w-3.5 h-3.5" />}>
                <select value={formData.category || ''} onChange={(e) => set({ category: e.target.value })} className={`${addonInput} cursor-pointer`}>
                  <option value="">Please Select</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  {formData.category && !categories.includes(formData.category) && (
                    <option value={formData.category}>{formData.category}</option>
                  )}
                </select>
              </Addon>
            </div>
            <div className="hidden lg:block lg:col-span-7" />

            <div className="lg:col-span-5">
              <label className={labelCls}>GST</label>
              <Addon prefix={<FileText className="w-3.5 h-3.5" />}>
                <input type="text" value={formData.gst || ''} onChange={(e) => set({ gst: e.target.value.toUpperCase() })} className={addonInput} />
              </Addon>
            </div>
          </div>
        </Card>

        {/* ── Address Details (collapsible, like UpTeams) ── */}
        <Card
          title={
            <>
              {showAddress ? <Minus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              Address Details
            </>
          }
          onTitleClick={() => setShowAddress((v) => !v)}
        >
          {showAddress && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">
              <div>
                <label className={labelCls}>Location</label>
                <input type="text" value={formData.lat_long || ''} onChange={(e) => set({ lat_long: e.target.value })} className={inputCls} placeholder="22.3039, 70.8022" />
              </div>
              <div>
                <label className={labelCls}>Street</label>
                <input type="text" value={formData.street || ''} onChange={(e) => set({ street: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Area</label>
                <input type="text" value={formData.area || ''} onChange={(e) => set({ area: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>City</label>
                <input type="text" value={formData.city || ''} onChange={(e) => set({ city: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>State</label>
                <input type="text" value={formData.state || ''} onChange={(e) => set({ state: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Pincode</label>
                <input type="text" value={formData.pincode || ''} onChange={(e) => set({ pincode: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Country</label>
                <select value={formData.country || ''} onChange={(e) => set({ country: e.target.value })} className={`${inputCls} cursor-pointer`}>
                  <option value="">Please Select</option>
                  {COUNTRIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                  {formData.country && !COUNTRIES.includes(formData.country) && <option value={formData.country}>{formData.country}</option>}
                </select>
              </div>
            </div>
          )}
        </Card>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="h-9 px-5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Saving...' : 'Save'}
          </button>
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-100 cursor-pointer">
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
};
