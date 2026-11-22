import { useEffect, useState } from 'react';
import type { CompanyConfig, Customer, Lead, OrderItem, SalesOrder } from '../../types/crm';
import { settingsService } from '../../services/settingsService';

/* ───────────────────────── Labels ───────────────────────── */

export const docName = (type: SalesOrder['type']) =>
  type === 'proforma_invoice' ? 'Proforma Invoice' : type === 'invoice' ? 'Invoice' : 'Sales Order';

export const defaultPrefix = (type: SalesOrder['type']) =>
  type === 'proforma_invoice' ? 'PFI-' : type === 'invoice' ? 'INV-' : 'ORD-';

/** "PFI-141" / "INV-96" */
export function docLabel(o: Pick<SalesOrder, 'type' | 'order_number' | 'id_prefix'>): string {
  const num = String(o.order_number ?? '');
  if (/^[A-Z]+-/i.test(num)) return num;
  return `${o.id_prefix || defaultPrefix(o.type)}${num}`;
}

export const fmtINR = (v?: number | null, digits = 2) =>
  Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: digits });

export const fmtDate = (d?: string | null) => {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('en-GB');
};

/* ───────────────────────── Calculations (verified against UpTeams data) ─────────────────────────
 * Item discount_type 1 = percentage, 0 = ₹ per unit.
 * taxable = qty × rate − discount, tax = taxable × tax% , amount = taxable + tax
 * Order discount (₹ or %) is taken off after tax, then optional round-off to the nearest rupee.
 */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function calcLine(it: Partial<OrderItem>) {
  const qty = Number(it.quantity) || 0;
  const rate = Number(it.rate) || 0;
  const d = Number(it.discount) || 0;
  const gross = qty * rate;
  const discount = it.discount_type === 0 ? qty * d : (gross * d) / 100;
  const taxable = round2(gross - discount);
  const tax = round2((taxable * (Number(it.tax_percent) || 0)) / 100);
  return { gross, discount: round2(discount), taxable, tax, amount: round2(taxable + tax) };
}

export function calcTotals(
  items: Partial<OrderItem>[],
  discountType: 'fixed' | 'percentage' = 'fixed',
  discountValue = 0,
  roundOff = false
) {
  let taxable = 0;
  let tax = 0;
  items.forEach((it) => {
    const l = calcLine(it);
    taxable += l.taxable;
    tax += l.tax;
  });
  taxable = round2(taxable);
  tax = round2(tax);
  const v = Number(discountValue) || 0;
  const totalDiscount = round2(discountType === 'percentage' ? (taxable * v) / 100 : v);
  const raw = round2(taxable + tax - totalDiscount);
  const total = roundOff ? Math.round(raw) : raw;
  return { taxable, tax, totalDiscount, roundOffAmount: round2(total - raw), total };
}

/* ───────────────────────── Contact ───────────────────────── */

export interface SalesContact {
  kind: 'customer' | 'lead' | '';
  id: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  gst: string;
  address: string;
  territory: string;
  state: string;
  /** street + area only (UpTeams prints city/state/pincode on a separate line) */
  streetArea?: string;
  city?: string;
  pincode?: string;
  country?: string;
}

const joinAddr = (c: Partial<Customer & Lead>) => {
  const parts: string[] = [];
  [c.address, c.street, c.area, c.city, c.state, c.pincode].forEach((x) => {
    const v = String(x ?? '').trim();
    if (!v) return;
    const lower = v.toLowerCase();
    // skip parts already contained in the address (UpTeams often repeats area/city)
    if (parts.some((p) => p.toLowerCase().includes(lower))) return;
    parts.push(v);
  });
  return parts.join(', ');
};

export function toContact(c: Customer | Lead | undefined, kind: 'customer' | 'lead'): SalesContact | null {
  if (!c) return null;
  return {
    kind,
    id: c.id,
    name: c.name || '',
    company: c.company || '',
    phone: c.phone || '',
    email: c.email || '',
    gst: c.gst || '',
    address: joinAddr(c),
    territory: c.territory || '',
    state: c.state || '',
    streetArea: [c.street || c.address, c.area].map((x) => String(x ?? '').trim()).filter(Boolean).join(', '),
    city: c.city || '',
    pincode: c.pincode || '',
    country: c.country || '',
  };
}

export function resolveContact(
  o: SalesOrder,
  customerMap: Map<string, Customer>,
  leadMap: Map<string, Lead>
): SalesContact {
  const c =
    (o.customer_id && toContact(customerMap.get(o.customer_id), 'customer')) ||
    (o.lead_id && toContact(leadMap.get(o.lead_id), 'lead')) ||
    null;
  return (
    c || {
      kind: '',
      id: '',
      name: o.reference_name || '',
      company: '',
      phone: '',
      email: '',
      gst: '',
      address: '',
      territory: '',
      state: '',
    }
  );
}

/* ───────────────────────── Status ───────────────────────── */

export type StatusKey = 'open' | 'converted' | 'cancelled' | 'unpaid' | 'partial' | 'paid';

export function orderStatusKey(o: SalesOrder): StatusKey {
  if (o.status === 'cancelled') return 'cancelled';
  if (o.type === 'invoice') {
    const paid = Number(o.payment_amount || 0);
    if (o.payment_status === 'paid' || (paid > 0 && paid >= Number(o.total_amount || 0))) return 'paid';
    if (o.payment_status === 'partial' || paid > 0) return 'partial';
    return 'unpaid';
  }
  if (o.status === 'converted' || o.status === 'delivered') return 'converted';
  return 'open';
}

export const STATUS_META: Record<StatusKey, { label: string; pill: string; tab: string; tabActive: string }> = {
  open: { label: 'Open', pill: 'bg-[#dbeafe] text-[#2563eb] border-[#bfdbfe]', tab: 'text-[#2196f3] border-[#2196f3]', tabActive: 'bg-[#2196f3]' },
  converted: { label: 'Converted', pill: 'bg-[#d1fae5] text-[#059669] border-[#a7f3d0]', tab: 'text-[#4caf50] border-[#4caf50]', tabActive: 'bg-[#4caf50]' },
  cancelled: { label: 'Cancelled', pill: 'bg-[#fee2e2] text-[#ef4444] border-[#fecaca]', tab: 'text-[#f44336] border-[#f44336]', tabActive: 'bg-[#f44336]' },
  unpaid: { label: 'Unpaid', pill: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]', tab: 'text-[#f59e0b] border-[#f59e0b]', tabActive: 'bg-[#f59e0b]' },
  partial: { label: 'Partially Paid', pill: 'bg-[#dbeafe] text-[#2563eb] border-[#bfdbfe]', tab: 'text-[#2196f3] border-[#2196f3]', tabActive: 'bg-[#2196f3]' },
  paid: { label: 'Fully Paid', pill: 'bg-[#d1fae5] text-[#059669] border-[#a7f3d0]', tab: 'text-[#4caf50] border-[#4caf50]', tabActive: 'bg-[#4caf50]' },
};

export const paymentStatusFor = (paid: number, total: number) =>
  paid <= 0 ? 'unpaid' : paid >= total ? 'paid' : 'partial';

/* ───────────────────────── Company (Settings → Company Profile / Sales) ───────────────────────── */

export type Company = Partial<CompanyConfig>;

function cachedCompany(): Company {
  try {
    return JSON.parse(localStorage.getItem('myteams_company_config') || '{}');
  } catch {
    return {};
  }
}

export function useCompany(): Company {
  const [company, setCompany] = useState<Company>(cachedCompany);
  useEffect(() => {
    settingsService.fetchCompany().then((c) => c && setCompany(c));
    const onUpd = () => setCompany(cachedCompany());
    window.addEventListener('company_config_updated', onUpd);
    return () => window.removeEventListener('company_config_updated', onUpd);
  }, []);
  return company;
}

/* ───────────────────────── Amount in words (Indian system) ───────────────────────── */

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`);
const three = (n: number) =>
  n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + two(n % 100) : ''}` : two(n);

export function amountInWords(amount: number): string {
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  if (rupees === 0 && paise === 0) return 'Zero Rupees Only';
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  let s = `${parts.join(' ')} Rupees`;
  if (paise) s += ` and ${two(paise)} Paise`;
  return `${s} Only`;
}

/* ───────────────────────── Share (UpTeams message format) ───────────────────────── */

export function shareMessage(o: SalesOrder, c: SalesContact, company: Company) {
  const who = c.company || c.name || 'Customer';
  const lines = [
    `Hello *${who}*,`,
    'Thanks for your business!',
    '',
    `${docName(o.type)}: *${docLabel(o)}*`,
    `Total: *₹ ${fmtINR(o.total_amount)}/-*`,
  ];
  return `${lines.join('\n')}\n\nBest Regards,\nTeam ${company.company_name || ''}`;
}

export function whatsappUrl(o: SalesOrder, c: SalesContact, company: Company) {
  const digits = (c.phone || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  return `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(shareMessage(o, c, company))}`;
}

export function mailtoUrl(o: SalesOrder, c: SalesContact, company: Company) {
  const subject = `${docName(o.type)} ${docLabel(o)} - ${company.company_name || ''}`;
  return `mailto:${c.email || ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(shareMessage(o, c, company).replace(/\*/g, ''))}`;
}
