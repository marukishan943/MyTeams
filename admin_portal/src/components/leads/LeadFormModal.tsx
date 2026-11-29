import React, { useState, useEffect } from 'react';
import { Star } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { CrmConfig, ExtraContact, Lead } from '../../types/crm';
import { PhoneWithCode, CountrySelect } from '../common/PhoneWithCode';
import { phoneKey } from '../../lib/phoneKey';
import { ExtraContactsEditor } from '../common/ExtraContactsEditor';
import { hasExtras, leadExtras, normaliseExtras } from '../../lib/extraContacts';
import { describeOwner, type PhoneExclude, type PhoneOwner } from '../../services/phoneService';
import { dialOfCountry, joinPhone, splitPhone } from '../../lib/countries';
import {
  LEAD_ATTACHMENT_MAX_BYTES,
  getLeadAttachment,
  openLeadAttachment,
  removeLeadAttachment,
  uploadLeadAttachment,
} from '../../lib/leadAttachment';

interface LeadFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (leadData: Partial<Lead>) => Promise<void>;
  initialData?: Lead | null;
  staffList: string[];
  config: CrmConfig;
  /** company setting "Optional Phone": phone is not compulsory (default off = compulsory, as before) */
  phoneOptional?: boolean;
  /** flag `phone_country_code`: country-code dropdown + country dropdown (default off) */
  phoneCountryCode?: boolean;
  /** flag `lead_attachment`: one file up to 1 MB per lead (default off) */
  attachmentEnabled?: boolean;
  companyId?: string;
  /** refuses a number another lead / customer already has: returns that record, or null when the number is free */
  checkPhone?: (phone: string, exclude: PhoneExclude) => Promise<PhoneOwner | null>;
  /** flag `extra_contacts`: "Add more contact number / email" under Phone and Email (optional) */
  extraContacts?: boolean;
}

const toDateInput = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};

/** Older leads store the address split across street/area; show them as one block. */
const combinedAddress = (lead: Partial<Lead>) =>
  lead.address?.trim() ||
  [lead.street, lead.area].filter((x) => x && x.trim()).join(', ');

const inputCls =
  'w-full h-9 text-xs border border-gray-300 rounded-lg px-2.5 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none';
const textareaCls =
  'w-full text-xs border border-gray-300 rounded-lg px-2.5 py-2 bg-white focus:ring-2 focus:ring-[#3949ab] focus:border-[#3949ab] outline-none resize-y';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
const gridCls = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="rounded-lg border border-gray-200">
    <h4 className="px-4 py-2.5 border-b border-gray-200 bg-gray-50 rounded-t-lg text-xs font-bold text-gray-600 uppercase tracking-wider">
      {title}
    </h4>
    <div className="p-4">{children}</div>
  </section>
);

const Field: React.FC<{ label: React.ReactNode; className?: string; children: React.ReactNode }> = ({
  label,
  className = '',
  children,
}) => (
  <div className={className}>
    <label className={labelCls}>{label}</label>
    {children}
  </div>
);

const Required = () => <span className="text-rose-500"> *</span>;

export const LeadFormModal: React.FC<LeadFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  staffList,
  config,
  phoneOptional = false,
  phoneCountryCode = false,
  attachmentEnabled = false,
  companyId,
  checkPhone,
  extraContacts = false,
}) => {
  const defaultStage =
    config.stages.find((s) => s.is_default && s.status === 'open')?.key || config.stages[0]?.key || 'newLead';
  const defaultSource = config.sources.find((s) => s.is_default)?.key || config.sources[0]?.key || 'call';

  const blank = (): Partial<Lead> => ({
    // lead_number is left blank so the database trigger assigns the next sequential number
    lead_number: '',
    date: new Date().toISOString(),
    source: defaultSource,
    stage: defaultStage,
    rating: 0,
    note: '',
    campaign: '',
    name: '',
    company: '',
    staff_name: staffList[0] || '',
    phone: '',
    email: '',
    website: '',
    gst: '',
    lat_long: '',
    address: '',
    city: '',
    state: '',
    pincode: '',
    country: 'India',
    custom_fields: {},
  });

  const [formData, setFormData] = useState<Partial<Lead>>(blank());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [dial, setDial] = useState('91');
  const [newFile, setNewFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [extraPhones, setExtraPhones] = useState<ExtraContact[]>([]);
  const [extraEmails, setExtraEmails] = useState<ExtraContact[]>([]);

  useEffect(() => {
    const ex = leadExtras(initialData);
    setExtraPhones(ex.phones);
    setExtraEmails(ex.emails);
    const base = initialData ? { ...initialData, address: combinedAddress(initialData) } : blank();
    if (phoneCountryCode) {
      const sp = splitPhone(base.phone, dialOfCountry(base.country) || '91');
      base.phone = sp.number;
      setDial(sp.dial);
    }
    setFormData(base);
    setNewFile(null);
    setRemoveFile(false);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData, isOpen]);

  const set = (patch: Partial<Lead>) => setFormData((f) => ({ ...f, ...patch }));

  const leadFields = config.customFields.filter(
    (f) => f.module === 'lead' && !['reference', 'note', 'image'].includes(f.field_key)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name?.trim() && !formData.company?.trim()) {
      setError('Contact Name or Company is required.');
      return;
    }
    if (!phoneOptional && !formData.phone?.trim()) {
      setError('Phone number is required.');
      return;
    }
    setIsSubmitting(true);
    setError('');
    try {
      // one mobile number = one lead / customer (an old record keeps its number; only a new or changed number is checked)
      const wantedPhone = phoneCountryCode ? joinPhone(dial, formData.phone || '') : (formData.phone || '');
      if (checkPhone && wantedPhone.trim() && (!initialData || phoneKey(wantedPhone) !== phoneKey(initialData.phone))) {
        const owner = await checkPhone(wantedPhone, { leadId: initialData?.id, customerId: initialData?.customer_id });
        if (owner) throw new Error(`This mobile number is already used by ${describeOwner(owner)}. One number can have only one lead / customer.`);
      }
      const address = formData.address?.trim() || '';
      const custom: Record<string, unknown> = { ...(formData.custom_fields || {}), note: formData.note || '' };
      if (extraContacts) {
        // extra numbers / emails are optional; empty rows are dropped
        const extras = normaliseExtras({ phones: extraPhones, emails: extraEmails });
        if (hasExtras(extras)) custom.extra_contacts = extras;
        else delete custom.extra_contacts;
      }
      const oldAttachment = getLeadAttachment(custom);
      if (attachmentEnabled) {
        if (newFile) {
          if (!companyId) throw new Error('Company not loaded yet, please try again.');
          custom.attachment = await uploadLeadAttachment(companyId, newFile);
        } else if (removeFile) {
          delete custom.attachment;
        }
      }
      const payload: Partial<Lead> = {
        ...formData,
        phone: phoneCountryCode ? joinPhone(dial, formData.phone || '') : formData.phone,
        name: formData.name?.trim() || formData.company?.trim(),
        address,
        // Lead detail view and list read street/area, so keep them in sync with the single address box
        street: address,
        area: '',
        custom_fields: custom as Lead['custom_fields'],
      };
      await onSubmit(payload);
      // the old file is no longer referenced once the lead is saved with a new one / without one
      if (attachmentEnabled && oldAttachment && (newFile || removeFile)) {
        removeLeadAttachment(oldAttachment.path).catch(() => undefined);
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save lead.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const customValue = (key: string) => String((formData.custom_fields || {})[key] ?? '');
  const setCustom = (key: string, value: string) =>
    set({ custom_fields: { ...(formData.custom_fields || {}), [key]: value } });

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialData ? `Edit Lead #${initialData.lead_number}` : 'Add Lead'}
      maxWidth="4xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}

        {/* ── Lead Details ── */}
        <Section title="Lead Details">
          <div className={gridCls}>
            <Field label="Date">
              <input
                type="date"
                value={toDateInput(formData.date)}
                onChange={(e) => set({ date: e.target.value ? `${e.target.value}T00:00:00+05:30` : undefined })}
                className={inputCls}
              />
            </Field>
            <Field label="Source">
              <select value={formData.source || ''} onChange={(e) => set({ source: e.target.value })} className={inputCls}>
                <option value="">Please Select</option>
                {config.sources.map((s) => (
                  <option key={s.key} value={s.key}>{s.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Stage">
              <select value={formData.stage || defaultStage} onChange={(e) => set({ stage: e.target.value })} className={inputCls}>
                {[...config.stages].sort((a, b) => a.order_no - b.order_no).map((s) => (
                  <option key={s.key} value={s.key}>{s.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Rating">
              <div className="flex items-center gap-0.5 h-9">
                {[1, 2, 3, 4, 5].map((i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => set({ rating: formData.rating === i ? 0 : i })}
                    className="cursor-pointer p-0.5"
                    title={`${i} star${i > 1 ? 's' : ''}`}
                  >
                    <Star className={`w-5 h-5 ${i <= (formData.rating || 0) ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`} />
                  </button>
                ))}
              </div>
            </Field>

            {config.campaigns.length > 0 && (
              <Field label="Campaign">
                <select value={formData.campaign || ''} onChange={(e) => set({ campaign: e.target.value })} className={inputCls}>
                  <option value="">Please Select</option>
                  {config.campaigns.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </Field>
            )}

            {leadFields.map((f) => (
              <Field key={f.id} label={<>{f.label}{f.is_required && <Required />}</>}>
                {f.field_type === 'dropdown' && f.is_multiple ? (
                  <select
                    multiple
                    value={customValue(f.field_key) ? customValue(f.field_key).split(', ') : []}
                    onChange={(e) => setCustom(f.field_key, Array.from(e.target.selectedOptions).map((o) => o.value).join(', '))}
                    className={`${inputCls} h-[64px]`}
                    required={f.is_required}
                  >
                    {f.options.map((o) => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                ) : f.field_type === 'dropdown' ? (
                  <select value={customValue(f.field_key)} onChange={(e) => setCustom(f.field_key, e.target.value)} className={inputCls} required={f.is_required}>
                    <option value="">Please Select</option>
                    {f.options.map((o) => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                ) : f.field_type === 'checkboxes' || f.field_type === 'radiobuttons' ? (
                  <div className="flex flex-wrap gap-3 pt-1.5 text-xs">
                    {f.options.map((o) => {
                      const selected = customValue(f.field_key) ? customValue(f.field_key).split(', ') : [];
                      return (
                        <label key={o} className="flex items-center gap-1.5">
                          <input
                            type={f.field_type === 'checkboxes' ? 'checkbox' : 'radio'}
                            name={`cf_${f.field_key}`}
                            checked={selected.includes(o)}
                            onChange={(e) =>
                              setCustom(
                                f.field_key,
                                f.field_type === 'radiobuttons'
                                  ? o
                                  : (e.target.checked ? [...selected, o] : selected.filter((x) => x !== o)).join(', ')
                              )
                            }
                          />
                          {o}
                        </label>
                      );
                    })}
                  </div>
                ) : f.field_type === 'textarea' ? (
                  <textarea rows={2} value={customValue(f.field_key)} onChange={(e) => setCustom(f.field_key, e.target.value)} className={inputCls} required={f.is_required} />
                ) : (
                  <input
                    type={f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : f.field_type === 'time' ? 'time' : 'text'}
                    value={customValue(f.field_key)}
                    onChange={(e) => setCustom(f.field_key, e.target.value)}
                    className={inputCls}
                    required={f.is_required}
                    placeholder={f.field_type === 'location' ? 'Latitude, Longitude' : f.field_type === 'photo' || f.field_type === 'image' ? 'Image URL' : undefined}
                  />
                )}
              </Field>
            ))}

            <Field label="Note" className="sm:col-span-2 lg:col-span-4">
              <input type="text" value={formData.note || ''} onChange={(e) => set({ note: e.target.value })} className={inputCls} placeholder="e.g. REI EXPO" />
            </Field>

            {attachmentEnabled && (
              <Field label="Attachment (max 1 MB)" className="sm:col-span-2 lg:col-span-4">
                {(() => {
                  const current = removeFile ? null : getLeadAttachment(formData.custom_fields);
                  return (
                    <div className="space-y-1.5">
                      {current && !newFile && (
                        <div className="flex items-center gap-3 text-xs">
                          <button type="button" onClick={() => openLeadAttachment(current.path).catch((e) => setError(e.message))} className="text-[#1a237e] underline cursor-pointer">
                            {current.name}
                          </button>
                          <span className="text-gray-400">{(current.size / 1024).toFixed(0)} KB</span>
                          <button type="button" onClick={() => setRemoveFile(true)} className="text-rose-600 cursor-pointer">Remove</button>
                        </div>
                      )}
                      <input
                        type="file"
                        key={`${isOpen}-${removeFile}-${newFile ? 'x' : 'o'}`}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          if (f && f.size > LEAD_ATTACHMENT_MAX_BYTES) {
                            setError('Attachment must be 1 MB or smaller.');
                            e.target.value = '';
                            return;
                          }
                          setError('');
                          setNewFile(f);
                        }}
                        className="block text-xs text-gray-600 file:mr-3 file:h-8 file:px-3 file:rounded-lg file:border file:border-gray-300 file:bg-white file:text-xs file:font-semibold file:cursor-pointer"
                      />
                      {current && <p className="text-[11px] text-gray-400">Choosing a new file replaces the current one.</p>}
                    </div>
                  );
                })()}
              </Field>
            )}

            {(formData.visit_images || []).length > 0 && (
              <Field label="Image" className="sm:col-span-2 lg:col-span-4">
                <div className="flex flex-wrap gap-2">
                  {(formData.visit_images || []).map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      <img src={url} alt="Lead attachment" className="w-16 h-16 object-cover rounded border border-gray-200" />
                    </a>
                  ))}
                </div>
              </Field>
            )}
          </div>
        </Section>

        {/* ── Contact Details ── */}
        <Section title="Contact Details">
          <div className={gridCls}>
            <Field label={<>Name<Required /></>}>
              <input type="text" value={formData.name || ''} onChange={(e) => set({ name: e.target.value })} className={inputCls} placeholder="e.g. Rajesh Patel" />
            </Field>
            <Field label="Company">
              <input type="text" value={formData.company || ''} onChange={(e) => set({ company: e.target.value })} className={inputCls} placeholder="e.g. Patel Trading Co." />
            </Field>
            <Field label={<>Phone{!phoneOptional && <Required />}</>}>
              {phoneCountryCode ? (
                <PhoneWithCode dial={dial} number={formData.phone || ''} onChange={(d, n) => { setDial(d); set({ phone: n }); }} />
              ) : (
                <input type="text" value={formData.phone || ''} onChange={(e) => set({ phone: e.target.value })} className={inputCls} placeholder="9876543210" />
              )}
              {extraContacts && (
                <div className="mt-1.5"><ExtraContactsEditor kind="phone" items={extraPhones} onChange={setExtraPhones} /></div>
              )}
            </Field>
            <Field label="Email">
              <input type="email" value={formData.email || ''} onChange={(e) => set({ email: e.target.value })} className={inputCls} placeholder="name@example.com" />
              {extraContacts && (
                <div className="mt-1.5"><ExtraContactsEditor kind="email" items={extraEmails} onChange={setExtraEmails} /></div>
              )}
            </Field>

            <Field label="Website">
              <input type="text" value={formData.website || ''} onChange={(e) => set({ website: e.target.value })} className={inputCls} />
            </Field>
            <Field label="GST No.">
              <input type="text" value={formData.gst || ''} onChange={(e) => set({ gst: e.target.value.toUpperCase() })} className={inputCls} />
            </Field>
            <Field label="Staff">
              <select value={formData.staff_name || ''} onChange={(e) => set({ staff_name: e.target.value })} className={inputCls}>
                <option value="">Unassigned</option>
                {staffList.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Location (Lat, Long)">
              <input type="text" value={formData.lat_long || ''} onChange={(e) => set({ lat_long: e.target.value })} className={inputCls} placeholder="22.3039, 70.8022" />
            </Field>

            <Field label="Address" className="sm:col-span-2 lg:col-span-4">
              <textarea
                rows={2}
                value={formData.address || ''}
                onChange={(e) => set({ address: e.target.value })}
                className={textareaCls}
                placeholder="Street, area, landmark"
              />
            </Field>

            <Field label="City">
              <input type="text" value={formData.city || ''} onChange={(e) => set({ city: e.target.value })} className={inputCls} />
            </Field>
            <Field label="State">
              <input type="text" value={formData.state || ''} onChange={(e) => set({ state: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Zip / Pincode">
              <input type="text" value={formData.pincode || ''} onChange={(e) => set({ pincode: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Country">
              {phoneCountryCode ? (
                <CountrySelect
                  value={formData.country || ''}
                  onChange={(name) => {
                    set({ country: name });
                    const d = dialOfCountry(name);
                    if (d) setDial(d);
                  }}
                  className={`${inputCls} cursor-pointer`}
                />
              ) : (
                <input type="text" value={formData.country || ''} onChange={(e) => set({ country: e.target.value })} className={inputCls} />
              )}
            </Field>
          </div>
        </Section>

        <div className="pt-1 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 px-4 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={isSubmitting} className="h-9 px-5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer">
            {isSubmitting ? 'Saving...' : initialData ? 'Update Lead' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
