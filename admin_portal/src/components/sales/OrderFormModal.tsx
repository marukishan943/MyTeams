import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../common/Modal';
import { Plus, Trash2, Search, User, Calendar, ChevronDown } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { SalesOrder, OrderItem, Customer, Lead, InventoryItem, CustomFieldConfig, Warehouse } from '../../types/crm';
import { calcLine, calcTotals, defaultPrefix, docName, fmtINR, useCompany } from './salesUtils';
import { docNotes, docTerms, upiQrDataUrl } from './orderDocument';
import { DispatchChoice, newDispatch, type DispatchChoiceValue } from './DispatchChoice';

interface OrderFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (orderData: Partial<SalesOrder>) => Promise<void>;
  initialData?: SalesOrder | null;
  defaultType?: 'order' | 'invoice' | 'proforma_invoice';
  /** Pre-selects this customer on a new document (UpTeams: "Add" from a customer's Sales tab) */
  defaultCustomerId?: string;
  customers: Customer[];
  leads: Lead[];
  staffList: string[];
  /** existing documents, used to show the next number like UpTeams */
  orders?: SalesOrder[];
  /** Settings → Sales → Custom Fields (module "order") */
  customFields?: CustomFieldConfig[];
  currentUserName?: string;
  /** flag `multi_warehouse`: an invoice asks which warehouse it is dispatched from */
  warehouses?: Warehouse[];
}

const inputCls =
  'w-full text-xs border border-gray-300 rounded-md px-2.5 py-2 bg-white focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

const blankItem = (n: number): OrderItem => ({
  id: `${Date.now()}-${n}`,
  product: '',
  product_id: '',
  description: '',
  hsn: '',
  quantity: 1,
  rate: 0,
  tax_percent: 0,
  discount: 0,
  discount_type: 1,
});

/* Searchable customer / lead picker (UpTeams uses an ajax select) */
function ContactPicker({
  kind,
  customers,
  leads,
  value,
  onSelect,
}: {
  kind: 'customer' | 'lead';
  customers: Customer[];
  leads: Lead[];
  value: string;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const list = kind === 'customer' ? customers : leads;
  const selected = list.find((x) => x.id === value);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const src = s
      ? list.filter((x) =>
          [x.name, x.company, x.phone, (x as Lead).lead_number, (x as Customer).customer_number]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(s))
        )
      : list;
    return src.slice(0, 50);
  }, [q, list]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`${inputCls} flex items-center gap-2 text-left cursor-pointer`}
      >
        <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
        <span className={`flex-1 truncate ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
          {selected ? `${selected.name}${selected.company && selected.company !== selected.name ? ` (${selected.company})` : ''}` : 'Please Select'}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-gray-200 rounded-md shadow-xl">
          <div className="p-2 border-b border-gray-100 relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-4 top-4" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${kind === 'customer' ? 'customers' : 'leads'} by name, company, phone…`}
              className={`${inputCls} pl-7`}
            />
          </div>
          <div className="max-h-60 overflow-y-auto text-xs">
            {results.length === 0 && <div className="px-3 py-3 text-gray-400">No results found</div>}
            {results.map((x) => (
              <button
                type="button"
                key={x.id}
                onClick={() => {
                  onSelect(x.id);
                  setOpen(false);
                  setQ('');
                }}
                className={`w-full text-left px-3 py-2 hover:bg-blue-50 cursor-pointer ${x.id === value ? 'bg-blue-50' : ''}`}
              >
                <div className="font-semibold text-gray-800">
                  {kind === 'lead' ? `#${(x as Lead).lead_number} ` : ''}
                  {x.name}
                </div>
                <div className="text-[11px] text-gray-500">
                  {[x.company !== x.name ? x.company : '', x.phone].filter(Boolean).join(' • ')}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const OrderFormModal: React.FC<OrderFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  defaultType = 'invoice',
  defaultCustomerId = '',
  customers,
  leads,
  staffList,
  orders = [],
  customFields = [],
  currentUserName = '',
  warehouses,
}) => {
  const company = useCompany();
  const [warehouseId, setWarehouseId] = useState('');
  const [type, setType] = useState<SalesOrder['type']>(defaultType);
  const [orderNumber, setOrderNumber] = useState('');
  const [contactKind, setContactKind] = useState<'customer' | 'lead'>('customer');
  const [customerId, setCustomerId] = useState('');
  const [leadId, setLeadId] = useState('');
  const [staffName, setStaffName] = useState('');
  const [date, setDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [items, setItems] = useState<OrderItem[]>([blankItem(0)]);
  const [discountType, setDiscountType] = useState<'fixed' | 'percentage'>('fixed');
  const [discountValue, setDiscountValue] = useState(0);
  // Auto round-off: on by default for every new PFI / Invoice
  const [roundOff, setRoundOff] = useState(true);
  const [cf, setCf] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [qr, setQr] = useState('');
  const [products, setProducts] = useState<InventoryItem[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  // new invoices: Send to Dispatch (default) / Self Dispatch Done
  const [dispatchChoice, setDispatchChoice] = useState<DispatchChoiceValue>('department');

  const salesFields = useMemo(
    () =>
      customFields
        // REFERANCE was removed from every module
        .filter((f) => f.module === 'order' && f.is_active !== false && f.field_key !== 'reference')
        .sort((a, b) => a.order_no - b.order_no),
    [customFields]
  );

  const prefix =
    initialData?.id_prefix ||
    (type === 'proforma_invoice' ? company.proforma_prefix : type === 'invoice' ? company.invoice_prefix : company.order_prefix) ||
    defaultPrefix(type);

  const nextNumber = useMemo(() => {
    const max = orders
      .filter((o) => o.type === type)
      .reduce((m, o) => Math.max(m, parseInt(String(o.order_number).replace(/\D/g, ''), 10) || 0), 0);
    return String(max + 1);
  }, [orders, type]);

  useEffect(() => {
    if (isOpen) setDispatchChoice('department');
  }, [isOpen]);

  // dispatch warehouse: the invoice's own, else the company's default one
  useEffect(() => {
    if (!isOpen || !warehouses) return;
    setWarehouseId(initialData?.warehouse_id || warehouses.find((w) => w.is_default)?.id || warehouses[0]?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialData?.id, warehouses?.length]);

  // Products always come fresh from Settings → Sales → Products
  useEffect(() => {
    if (!isOpen) return;
    supabase
      .from('inventory')
      .select('*')
      .order('order_no', { ascending: true })
      .order('name', { ascending: true })
      .then(({ data }) => setProducts((data as InventoryItem[]) || []));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialData) {
      setType(initialData.type);
      setOrderNumber(String(initialData.order_number || ''));
      setContactKind(initialData.customer_id ? 'customer' : initialData.lead_id ? 'lead' : 'customer');
      setCustomerId(initialData.customer_id || '');
      setLeadId(initialData.lead_id || '');
      setStaffName(initialData.staff_name || '');
      setDate(initialData.date || new Date().toISOString().split('T')[0]);
      setDueDate(initialData.due_date || '');
      setItems(
        initialData.items?.length
          ? initialData.items.map((it, i) => ({ ...it, id: it.id || `${Date.now()}-${i}`, discount_type: it.discount_type ?? 1 }))
          : [blankItem(0)]
      );
      setDiscountType(initialData.discount_type === 'percentage' ? 'percentage' : 'fixed');
      setDiscountValue(Number(initialData.discount_value || 0));
      setRoundOff(!!initialData.round_off);
      setCf({
        ...(initialData.custom_fields || {}),
        note: initialData.custom_fields?.note ?? initialData.notes ?? '',
      });
      setNotes(docNotes(initialData, company));
      setTerms(docTerms(initialData, company));
    } else {
      setType(defaultType);
      setOrderNumber('');
      setContactKind('customer');
      setCustomerId(defaultCustomerId);
      setLeadId('');
      const presetStaff = customers.find((c) => c.id === defaultCustomerId)?.staff_name || '';
      setStaffName(
        presetStaff && staffList.includes(presetStaff) ? presetStaff : staffList.includes(currentUserName) ? currentUserName : ''
      );
      setDate(new Date().toISOString().split('T')[0]);
      setDueDate('');
      setItems([blankItem(0)]);
      setDiscountType('fixed');
      setDiscountValue(0);
      setRoundOff(true);
      setCf({});
      // defaults from Settings → Sales Settings (Notes / Terms & Conditions)
      setNotes(company.invoice_notes || '');
      setTerms(company.terms || '');
    }
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData, defaultType, defaultCustomerId, isOpen, staffList, currentUserName]);

  const findProduct = (it: OrderItem) =>
    products.find((p) => p.id === it.product_id) ||
    products.find((p) => p.upteams_id && p.upteams_id === it.product_id) ||
    products.find((p) => p.name === it.product);

  const updateItem = (index: number, patch: Partial<OrderItem>) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));

  const selectProduct = (index: number, productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) {
      updateItem(index, { product_id: '', product: '' });
      return;
    }
    updateItem(index, {
      product_id: p.id,
      product: p.name,
      rate: Number(p.rate) || 0,
      tax_percent: Number(p.tax_percent) || 0,
      hsn: p.hsn_code || '',
      description: p.description || '',
      unit: p.unit || '',
    });
  };

  const totals = calcTotals(items, discountType, discountValue, roundOff);

  // Company settings may arrive after the form opened: fill the defaults if the user has not typed yet
  const notesTouched = useRef(false);
  useEffect(() => {
    if (isOpen) notesTouched.current = false;
  }, [isOpen, initialData]);
  useEffect(() => {
    if (!isOpen || initialData || notesTouched.current) return;
    setNotes(company.invoice_notes || '');
    setTerms(company.terms || '');
  }, [isOpen, initialData, company.invoice_notes, company.terms]);

  // UPI QR for the total (Settings → Sales Settings → UPI), like UpTeams
  useEffect(() => {
    let alive = true;
    if (!isOpen || !company.upi_id || totals.total <= 0) {
      setQr('');
      return;
    }
    const id = setTimeout(() => upiQrDataUrl(company.upi_id, totals.total).then((d) => alive && setQr(d)), 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [isOpen, company.upi_id, totals.total]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const contactId = contactKind === 'customer' ? customerId : leadId;
    if (!contactId) return setError(`Please select a ${contactKind === 'customer' ? 'Customer' : 'Lead'}.`);
    if (!date) return setError('Date is required.');
    if (!staffName) return setError('Please select the Staff.');
    if (items.some((i) => !i.product)) return setError('Please select a product for every item (Settings → Sales → Products).');
    if (items.some((i) => !(Number(i.quantity) > 0))) return setError('Quantity must be greater than 0.');
    const missing = salesFields.find((f) => f.is_required && !String(cf[f.field_key] ?? '').trim());
    if (missing) return setError(`${missing.label} is required.`);

    setIsSubmitting(true);
    setError('');
    const cleanItems = items.map((it, i) => ({
      ...it,
      quantity: Number(it.quantity) || 0,
      rate: Number(it.rate) || 0,
      tax_percent: Number(it.tax_percent) || 0,
      discount: Number(it.discount) || 0,
      order_no: i + 1,
    }));
    const lead = contactKind === 'lead' ? leads.find((l) => l.id === leadId) : undefined;
    const typedNumber = orderNumber.trim();
    try {
      await onSubmit({
        type,
        id_prefix: prefix,
        // empty → database assigns the next number for this document type
        order_number: initialData ? typedNumber || initialData.order_number : typedNumber && typedNumber !== nextNumber ? typedNumber : '',
        customer_id: contactKind === 'customer' ? customerId : lead?.customer_id || null,
        lead_id: contactKind === 'lead' ? leadId : initialData?.lead_id || null,
        reference_name: initialData?.reference_name || '',
        notes: cf.note || '',
        custom_fields: { ...cf, doc_notes: notes, doc_terms: terms },
        staff_name: staffName,
        date,
        due_date: dueDate || null,
        status: initialData?.status || 'open',
        items: cleanItems,
        taxable_amount: totals.taxable,
        total_tax: totals.tax,
        discount_type: discountType,
        discount_value: Number(discountValue) || 0,
        total_discount: totals.totalDiscount,
        round_off: roundOff,
        round_off_amount: totals.roundOffAmount,
        total_amount: totals.total,
        ...(initialData ? {} : { payment_amount: 0, payment_status: 'unpaid', created_by_name: currentUserName }),
        ...(!initialData && type === 'invoice' ? { dispatch: newDispatch(dispatchChoice, currentUserName) } : {}),
        // the warehouse the stock goes out of (only companies with warehouses; a dispatched invoice keeps its own)
        ...(warehouses && type === 'invoice' && initialData?.dispatch?.status !== 'done' ? { warehouse_id: warehouseId || null } : {}),
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Failed to save ${docName(type).toLowerCase()}.`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialData ? `Edit ${docName(type)} #${initialData.order_number}` : `Add ${docName(type)}`}
      maxWidth="5xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}

        {warehouses && type === 'invoice' && (
          <div className="bg-white p-4 rounded-xl border border-gray-200 max-w-sm">
            <label className={labelCls}>
              Dispatch from warehouse <span className="text-rose-500">*</span>
            </label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              disabled={initialData?.dispatch?.status === 'done'}
              className={`${inputCls} cursor-pointer disabled:bg-gray-100`}
              title={initialData?.dispatch?.status === 'done' ? 'Already dispatched: the warehouse cannot be changed' : undefined}
            >
              {warehouses
                .filter((w) => w.is_active || w.id === warehouseId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        {!initialData && type === 'invoice' && (
          <div className="bg-white p-4 rounded-xl border border-gray-200">
            <DispatchChoice value={dispatchChoice} onChange={setDispatchChoice} />
          </div>
        )}

        {/* ── Header: ID / Customer-Lead / Date / Due Date / Staff ── */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white p-4 rounded-xl border border-gray-200">
          <div>
            <label className={labelCls}>
              ID <span className="text-rose-500">*</span>
            </label>
            <div className="flex">
              <span className="px-2.5 py-2 text-xs bg-gray-100 border border-r-0 border-gray-300 rounded-l-md text-gray-600">{prefix}</span>
              <input
                type="text"
                value={orderNumber}
                placeholder={initialData ? '' : nextNumber}
                onChange={(e) => setOrderNumber(e.target.value.replace(/\D/g, ''))}
                className={`${inputCls} rounded-l-none`}
              />
            </div>
          </div>
          <div className="md:col-span-2">
            <div className="flex items-center gap-4 mb-1 text-xs font-semibold text-gray-700">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={contactKind === 'customer'} onChange={() => setContactKind('customer')} />
                Customer <span className="text-rose-500">*</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="radio" checked={contactKind === 'lead'} onChange={() => setContactKind('lead')} />
                Lead
              </label>
            </div>
            <ContactPicker
              kind={contactKind}
              customers={customers}
              leads={leads}
              value={contactKind === 'customer' ? customerId : leadId}
              onSelect={(id) => (contactKind === 'customer' ? setCustomerId(id) : setLeadId(id))}
            />
          </div>
          <div>
            <label className={labelCls}>
              Date <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} pl-8`} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Due Date</label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <input type="date" value={dueDate || ''} onChange={(e) => setDueDate(e.target.value)} className={`${inputCls} pl-8`} />
            </div>
          </div>
          <div>
            <label className={labelCls}>
              Staff <span className="text-rose-500">*</span>
            </label>
            <select value={staffName} onChange={(e) => setStaffName(e.target.value)} className={inputCls}>
              <option value="">Please Select</option>
              {[...new Set([...(staffName && !staffList.includes(staffName) ? [staffName] : []), ...staffList])].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* ── Items ── */}
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
            <span className="text-sm font-bold text-gray-800">Items</span>
            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, blankItem(prev.length)])}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Item
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[760px]">
              <thead className="text-gray-600 border-b border-gray-200">
                <tr>
                  <th className="px-2 py-2 w-8 text-left">#</th>
                  <th className="px-2 py-2 text-left">Product</th>
                  <th className="px-2 py-2 text-right w-28">Rate (₹)</th>
                  <th className="px-2 py-2 text-center w-36">Discount</th>
                  <th className="px-2 py-2 text-center w-24">Quantity</th>
                  <th className="px-2 py-2 text-center w-20">Tax (%)</th>
                  <th className="px-2 py-2 text-right w-28">Amount (₹)</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => {
                  const p = findProduct(it);
                  const line = calcLine(it);
                  return (
                    <tr key={it.id} className="border-b border-gray-100 align-top">
                      <td className="px-2 py-2.5 text-gray-500">{i + 1}</td>
                      <td className="px-2 py-2">
                        <select value={p?.id || (it.product ? '__legacy' : '')} onChange={(e) => selectProduct(i, e.target.value)} className={inputCls}>
                          <option value="">Please Select</option>
                          {!p && it.product && <option value="__legacy">{it.product}</option>}
                          {products.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              {pr.name}
                            </option>
                          ))}
                        </select>
                        <textarea
                          rows={2}
                          placeholder="Description"
                          value={it.description || ''}
                          onChange={(e) => updateItem(i, { description: e.target.value })}
                          className={`${inputCls} mt-1.5`}
                        />
                        {it.hsn && <div className="text-[11px] text-gray-500 mt-1">HSN/SAC: {it.hsn}</div>}
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={it.rate}
                          onChange={(e) => updateItem(i, { rate: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                          className={`${inputCls} text-right`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex">
                          <select
                            value={it.discount_type ?? 1}
                            onChange={(e) => updateItem(i, { discount_type: Number(e.target.value) })}
                            className="text-xs border border-gray-300 border-r-0 rounded-l-md px-1.5 bg-gray-50"
                          >
                            <option value={1}>%</option>
                            <option value={0}>₹</option>
                          </select>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={it.discount}
                            onChange={(e) => updateItem(i, { discount: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                            className={`${inputCls} rounded-l-none text-right`}
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={it.quantity}
                          onChange={(e) => updateItem(i, { quantity: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                          className={`${inputCls} text-center`}
                        />
                        {(it.unit || p?.unit) && <div className="text-[11px] text-gray-500 text-center mt-1">{it.unit || p?.unit}</div>}
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={it.tax_percent}
                          onChange={(e) => updateItem(i, { tax_percent: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                          className={`${inputCls} text-center`}
                        />
                      </td>
                      <td className="px-2 py-2.5 text-right font-semibold text-gray-800">
                        {fmtINR(line.amount)}
                        {line.tax > 0 && <div className="text-[11px] font-normal text-gray-500">Tax {fmtINR(line.tax)}</div>}
                      </td>
                      <td className="px-1 py-2">
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, x) => x !== i))}
                          disabled={items.length <= 1}
                          className="p-1.5 text-gray-400 hover:text-rose-600 disabled:opacity-20 cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {products.length === 0 && (
            <div className="px-4 py-2 text-[11px] text-amber-700 bg-amber-50 border-t border-amber-100">
              No products found. Add products in Settings → Sales Settings → Products.
            </div>
          )}

          {/* ── UPI QR + Totals (UpTeams order) ── */}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-between border-t border-gray-200">
            <div className="p-4 text-xs">
              {qr ? (
                <div className="flex items-center gap-3">
                  <img src={qr} alt="UPI QR" className="w-24 h-24 border border-gray-200 rounded" />
                  <div>
                    <div className="font-semibold text-gray-700">Pay using UPI</div>
                    <div className="text-gray-500 break-all max-w-[220px]">{company.upi_id}</div>
                    <div className="mt-1 font-bold text-gray-900">₹ {fmtINR(totals.total)}</div>
                  </div>
                </div>
              ) : (
                !company.upi_id && (
                  <div className="text-[11px] text-gray-400">Add a UPI ID in Settings → Sales Settings to show a payment QR code.</div>
                )
              )}
            </div>
            <div className="w-full sm:w-96 text-xs divide-y divide-gray-100">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-gray-600">Taxable Amount</span>
                <span className="font-semibold">{fmtINR(totals.taxable)}</span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-gray-600">Tax</span>
                <span className="font-semibold">{fmtINR(totals.tax)}</span>
              </div>
              <div className="flex justify-between items-center px-4 py-2">
                <span className="text-gray-600">Discount</span>
                <div className="flex w-40">
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as 'fixed' | 'percentage')}
                    className="text-xs border border-gray-300 border-r-0 rounded-l-md px-1.5 bg-gray-50"
                  >
                    <option value="fixed">₹</option>
                    <option value="percentage">%</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value === '' ? 0 : parseFloat(e.target.value))}
                    className={`${inputCls} rounded-l-none text-right`}
                  />
                </div>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-gray-600">Total Discount</span>
                <span className="font-semibold">{fmtINR(totals.totalDiscount)}</span>
              </div>
              <div className="flex justify-between items-center px-4 py-2.5">
                <label className="flex items-center gap-2 text-gray-600 cursor-pointer">
                  Round Off
                  <input type="checkbox" checked={roundOff} onChange={(e) => setRoundOff(e.target.checked)} className="accent-[#1a237e]" />
                </label>
                <span className="font-semibold">{totals.roundOffAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between px-4 py-3 text-sm font-bold text-gray-900 bg-gray-50">
                <span>Total</span>
                <span className="text-[#1a237e]">₹{fmtINR(totals.total)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* ── Sales custom fields (REFERANCE, NOTE …) ── */}
        {salesFields.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 rounded-xl border border-gray-200">
            {salesFields.map((f) => {
              const v = cf[f.field_key] ?? '';
              const set = (val: string) => setCf((prev) => ({ ...prev, [f.field_key]: val }));
              const opts = (f.options || []).filter((o) => !(f.inactive_options || []).includes(o) || o === v);
              return (
                <div key={f.id} className={f.field_type === 'textarea' ? 'md:col-span-2' : ''}>
                  <label className={labelCls}>
                    {f.label} {f.is_required && <span className="text-rose-500">*</span>}
                  </label>
                  {f.field_type === 'dropdown' || f.field_type === 'radiobuttons' ? (
                    <select value={v} onChange={(e) => set(e.target.value)} className={inputCls}>
                      <option value="">Please Select</option>
                      {v && !opts.includes(v) && <option value={v}>{v}</option>}
                      {opts.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : f.field_type === 'textarea' ? (
                    <textarea rows={2} value={v} onChange={(e) => set(e.target.value)} className={inputCls} />
                  ) : (
                    <input
                      type={f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : f.field_type === 'time' ? 'time' : 'text'}
                      value={v}
                      onChange={(e) => set(e.target.value)}
                      className={inputCls}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* ── Notes / Terms and Conditions (printed on the PDF, like UpTeams) ── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 rounded-xl border border-gray-200">
          <div>
            <label className={labelCls}>Notes</label>
            <textarea
              rows={4}
              value={notes}
              onChange={(e) => {
                notesTouched.current = true;
                setNotes(e.target.value);
              }}
              placeholder="Thank you for your business."
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Terms and Conditions</label>
            <textarea
              rows={4}
              value={terms}
              onChange={(e) => {
                notesTouched.current = true;
                setTerms(e.target.value);
              }}
              placeholder="1. Goods once sold will not be taken back."
              className={inputCls}
            />
          </div>
        </div>

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-6 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
