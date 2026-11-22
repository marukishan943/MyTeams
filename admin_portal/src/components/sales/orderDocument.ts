/**
 * PFI / Invoice bill — same layout as the UpTeams PDF.
 * One HTML builder is used for the View popup, the PDF (print) and the PNG image,
 * so all three always look the same.
 */
import QRCode from 'qrcode';
import { toCanvas } from 'html-to-image';
import type { SalesOrder } from '../../types/crm';
import { calcLine, calcTotals, docName, round2, type Company, type SalesContact } from './salesUtils';
import { findSafeCut } from '../dashboard/performanceReport';

/* ───────────── helpers ───────────── */

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));

/** UpTeams prints plain numbers: 4860, 874.8, 5734.8 */
const num = (v: unknown) => String(round2(Number(v) || 0));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "21 Jul 2026" */
export const billDate = (d?: string | null) => {
  if (!d) return '';
  const dt = new Date(d.length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(dt.getTime()) ? '' : `${dt.getDate()} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
};

/** "PFI-003" (UpTeams pads the number to 3 digits on the PDF) */
export const billNumber = (o: Pick<SalesOrder, 'type' | 'order_number' | 'id_prefix'>) => {
  const raw = String(o.order_number ?? '');
  if (/^[A-Z]+-/i.test(raw)) return raw;
  const prefix = o.id_prefix || (o.type === 'proforma_invoice' ? 'PFI-' : o.type === 'invoice' ? 'INV-' : 'ORD-');
  return `${prefix}${/^\d+$/.test(raw) ? raw.padStart(3, '0') : raw}`;
};

/* GST state codes → "Place of Supply: 24 - GUJARAT" and SGST/CGST vs IGST */
const STATE_CODES: Record<string, string> = {
  '01': 'JAMMU AND KASHMIR', '02': 'HIMACHAL PRADESH', '03': 'PUNJAB', '04': 'CHANDIGARH', '05': 'UTTARAKHAND',
  '06': 'HARYANA', '07': 'DELHI', '08': 'RAJASTHAN', '09': 'UTTAR PRADESH', '10': 'BIHAR', '11': 'SIKKIM',
  '12': 'ARUNACHAL PRADESH', '13': 'NAGALAND', '14': 'MANIPUR', '15': 'MIZORAM', '16': 'TRIPURA', '17': 'MEGHALAYA',
  '18': 'ASSAM', '19': 'WEST BENGAL', '20': 'JHARKHAND', '21': 'ODISHA', '22': 'CHHATTISGARH', '23': 'MADHYA PRADESH',
  '24': 'GUJARAT', '26': 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU', '27': 'MAHARASHTRA', '29': 'KARNATAKA', '30': 'GOA',
  '31': 'LAKSHADWEEP', '32': 'KERALA', '33': 'TAMIL NADU', '34': 'PUDUCHERRY', '35': 'ANDAMAN AND NICOBAR ISLANDS',
  '36': 'TELANGANA', '37': 'ANDHRA PRADESH', '38': 'LADAKH',
};
const norm = (s: string) => s.toUpperCase().replace(/&/g, 'AND').replace(/[^A-Z]/g, '');
const stateCodeFor = (gst?: string, state?: string): string => {
  const g = String(gst || '').trim().slice(0, 2);
  if (STATE_CODES[g]) return g;
  const n = norm(String(state || ''));
  if (!n) return '';
  const hit = Object.entries(STATE_CODES).find(([, name]) => norm(name) === n);
  return hit ? hit[0] : '';
};

/* "Five Thousand Seven Hundred Thirty-five Rupees Only." (UpTeams wording) */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const w2 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? '-' + ONES[n % 10].toLowerCase() : ''}`);
const w3 = (n: number) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + w2(n % 100) : ''}` : w2(n));
export function billAmountInWords(amount: number): string {
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${w3(crore)} Crore`);
  if (lakh) parts.push(`${w2(lakh)} Lakh`);
  if (thousand) parts.push(`${w2(thousand)} Thousand`);
  if (rest) parts.push(w3(rest));
  let s = `${parts.join(' ') || 'Zero'} Rupees`;
  if (paise) s += ` and ${w2(paise)} Paise`;
  return `${s} Only.`;
}

/* ───────────── UPI ───────────── */

/** Same link UpTeams encodes in its QR: upi://pay?pa=<upi id>&am=<amount> */
export const upiLink = (upiId: string, amount: number) =>
  `upi://pay?pa=${encodeURIComponent(upiId.trim()).replace(/%40/g, '@')}${amount > 0 ? `&am=${round2(amount)}` : ''}`;

export async function upiQrDataUrl(upiId?: string, amount = 0): Promise<string> {
  if (!upiId?.trim()) return '';
  try {
    return await QRCode.toDataURL(upiLink(upiId, amount), { margin: 1, width: 300, errorCorrectionLevel: 'M' });
  } catch {
    return '';
  }
}

/* ───────────── notes / terms (per document, falling back to Settings → Sales) ───────────── */

export const docNotes = (o: Pick<SalesOrder, 'custom_fields'>, company: Company) =>
  o.custom_fields?.doc_notes ?? company.invoice_notes ?? '';
export const docTerms = (o: Pick<SalesOrder, 'custom_fields'>, company: Company) =>
  o.custom_fields?.doc_terms ?? company.terms ?? '';

/** Amount still payable (used for the UPI QR) */
export const billDue = (o: SalesOrder, paid: number) =>
  o.status === 'cancelled' ? 0 : Math.max(0, round2(Number(o.total_amount || 0) - (o.type === 'invoice' ? paid : 0)));

/* ───────────── HTML ───────────── */

export const BILL_CSS = `
.utb{box-sizing:border-box;width:794px;margin:0 auto;background:#fff;color:#222;padding:22px 24px 28px;
  font-family:"DejaVu Sans",Verdana,Geneva,Tahoma,sans-serif;font-size:11px;line-height:1.45;text-align:left}
.utb *{box-sizing:border-box}
.utb table{border-collapse:collapse;width:100%}
.utb td,.utb th{vertical-align:top;padding:0}
.utb b{font-weight:700}
.utb .box{border:1px solid #d5d5d5}
.utb .hdr td{padding:10px 10px}
.utb .hdr .logo{width:92px;padding-right:0}
.utb .hdr .logo img{max-width:84px;max-height:84px;object-fit:contain;display:block}
.utb .hdr .ttl{text-align:right;white-space:nowrap;width:170px}
.utb .hdr .ttl .t{font-size:11.5px;letter-spacing:.3px}
.utb .bill{border-top:0}
.utb .bill td{padding:10px 10px 12px}
.utb .bill .dt{text-align:right;white-space:nowrap;width:200px}
.utb .items{margin-top:16px}
.utb .items th{font-weight:700;text-align:left;padding:6px 6px;border-bottom:1px solid #bbb;white-space:nowrap}
.utb .items td{padding:7px 6px;border-bottom:1px dotted #c9c9c9}
.utb .items .r{text-align:right}
.utb .items .c{text-align:center}
.utb .items .pimg{display:flex;align-items:center;gap:8px;margin-top:6px;color:#333;font-size:10.5px}
.utb .items .pimg img{width:34px;height:34px;object-fit:contain}
.utb .tot td{padding:6px 6px;border-bottom:1px dotted #c9c9c9;text-align:right}
.utb .tot td.l{width:auto}
.utb .tot td.v{width:110px}
.utb .tot tr.b td{font-weight:700}
.utb .words{text-align:right;font-style:italic;margin-top:6px}
.utb .foot{margin-top:12px}
.utb .foot td{padding:0 4px}
.utb .foot .upi{width:112px;white-space:nowrap}
.utb .foot .upi img{width:84px;height:84px;display:block;margin-top:2px}
.utb .foot .sign{text-align:right;width:260px;font-size:10px}
.utb .foot .sign img{max-height:70px;max-width:160px;object-fit:contain;display:inline-block;margin:6px 0 2px}
.utb .foot .sign .sp{height:58px}
.utb h4{font-size:13px;font-weight:700;margin:22px 0 4px}
.utb .pre{white-space:pre-wrap;word-break:break-word}
.utb .terms .pre{font-size:10px}
`;

export interface BillOptions {
  paid?: number;
  qr?: string;
  /** product id / name → image url */
  productImages?: Record<string, string>;
}

export function buildBillHtml(o: SalesOrder, c: SalesContact, company: Company, opts: BillOptions = {}): string {
  const items = o.items || [];
  const t = calcTotals(items, o.discount_type || 'fixed', Number(o.discount_value || 0), false);
  const taxable = items.length ? t.taxable : Number(o.taxable_amount || 0);
  const tax = items.length ? t.tax : Number(o.total_tax || 0);
  const paid = o.type === 'invoice' ? Number(opts.paid ?? o.payment_amount ?? 0) : 0;
  const total = Number(o.total_amount || 0);
  const due = billDue(o, paid);

  const ownCode = stateCodeFor(company.gstin);
  const posCode = stateCodeFor(c.gst, c.state);
  const interState = !!ownCode && !!posCode && ownCode !== posCode;

  const rows = items
    .map((it, i) => {
      const l = calcLine(it);
      const img = opts.productImages?.[it.product_id || ''] || opts.productImages?.[it.product || ''];
      const sub =
        img || it.description
          ? `<div class="pimg">${img ? `<img src="${esc(img)}" crossorigin="anonymous"/>` : ''}${it.description ? `<span class="pre">${esc(it.description)}</span>` : ''}</div>`
          : '';
      const disc = Number(it.discount) > 0 ? `<div style="font-size:10px;color:#555">Discount: ${it.discount_type === 0 ? '₹' + num(it.discount) + '/unit' : num(it.discount) + '%'}</div>` : '';
      return `<tr>
        <td>${i + 1}</td>
        <td><b>${esc(it.product)}</b>${disc}${sub}</td>
        <td class="c">${esc(it.hsn || '')}</td>
        <td class="r"><b>${num(it.rate)}</b></td>
        <td class="r">${num(it.quantity)}${it.unit ? ` ${esc(it.unit)}` : ''}</td>
        <td class="r">${num(l.taxable)}</td>
        <td class="r">${num(l.tax)} (${num(it.tax_percent)}%)</td>
        <td class="r">${num(l.amount)}</td>
      </tr>`;
    })
    .join('');

  const tr = (label: string, value: string, bold = false) =>
    `<tr${bold ? ' class="b"' : ''}><td class="l">${label}</td><td class="v">${value}</td></tr>`;
  const taxRows = interState
    ? tr('IGST', num(tax))
    : tr('SGST', num(tax / 2)) + tr('CGST', num(tax - round2(tax / 2)));

  const cityLine = [c.city, c.state, c.country].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  const cityFull = cityLine ? `${esc(cityLine)}${c.pincode ? ` - ${esc(c.pincode)}` : ''}.` : c.pincode ? esc(c.pincode) : '';
  const street = c.streetArea || (cityLine ? '' : c.address);

  const bank =
    company.bank_name || company.bank_account_no || company.bank_ifsc || company.bank_branch
      ? `<b>Bank Details:</b>
         ${company.bank_name ? `<div>Bank: <b>${esc(company.bank_name)}</b></div>` : ''}
         ${company.bank_account_no ? `<div>Account #: <b>${esc(company.bank_account_no)}</b></div>` : ''}
         ${company.bank_ifsc ? `<div>IFSC Code: <b>${esc(company.bank_ifsc)}</b></div>` : ''}
         ${company.bank_branch ? `<div>Branch: <b>${esc(company.bank_branch)}</b></div>` : ''}`
      : '';

  const notes = docNotes(o, company).trim();
  const terms = docTerms(o, company).trim();
  const companyName = company.company_name || company.brand_name || '';

  return `<div class="utb">
  <div class="box">
    <table class="hdr"><tr>
      ${company.logo_url ? `<td class="logo"><img src="${esc(company.logo_url)}" crossorigin="anonymous" alt=""/></td>` : ''}
      <td>
        <b>${esc(companyName)}</b>
        ${company.gstin || company.pan ? `<div>${company.gstin ? `<b>GSTIN</b> ${esc(company.gstin)}` : ''}${company.gstin && company.pan ? '&nbsp; ' : ''}${company.pan ? `<b>PAN</b> ${esc(company.pan)}` : ''}</div>` : ''}
        ${company.billing_address ? `<div>${esc(company.billing_address)}</div>` : ''}
        ${company.phone || company.email ? `<div>${company.phone ? `Phone: ${esc(company.phone)}` : ''}${company.phone && company.email ? '&nbsp;&nbsp; ' : ''}${company.email ? `Email: ${esc(company.email)}` : ''}</div>` : ''}
        ${company.website ? `<div>Website: ${esc(company.website)}</div>` : ''}
      </td>
      <td class="ttl"><div class="t">${esc(docName(o.type).toUpperCase())}</div><div><b># ${esc(billNumber(o))}</b></div>
        ${o.status === 'cancelled' ? '<div style="color:#c62828;font-weight:700;margin-top:2px">CANCELLED</div>' : ''}</td>
    </tr></table>
  </div>
  <div class="box bill"><table><tr>
    <td>
      <div>Bill To</div>
      <div><b>${esc(c.company || c.name)}</b></div>
      ${c.gst ? `<div><b>GSTIN: ${esc(c.gst)}</b></div>` : ''}
      ${street ? `<div>${esc(street)}${cityFull ? ',' : ''}</div>` : ''}
      ${cityFull ? `<div>${cityFull}</div>` : ''}
      ${c.phone ? `<div>Phone: ${esc(c.phone)}</div>` : ''}
      ${posCode ? `<div style="margin-top:12px"><b>Place of Supply:</b> ${posCode} - ${STATE_CODES[posCode]}</div>` : ''}
    </td>
    <td class="dt">Date: <b>${billDate(o.date)}</b></td>
  </tr></table></div>

  <table class="items">
    <thead><tr><th style="width:22px">#</th><th>Product</th><th class="c">HSN/SAC</th><th class="r">Rate (₹)</th><th class="r">Quantity</th><th class="r">Taxable</th><th class="r">Tax</th><th class="r">Amount (₹)</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="8" class="c">No items</td></tr>'}</tbody>
  </table>

  <table class="tot">
    ${tr('Taxable', num(taxable), true)}
    ${taxRows}
    ${Number(o.total_discount || 0) ? tr('Discount', '-' + num(o.total_discount)) : ''}
    ${Number(o.round_off_amount || 0) ? tr('Round Off', num(o.round_off_amount)) : ''}
    ${tr('Total', num(total), true)}
    ${paid > 0 ? tr('Paid', num(paid), true) : ''}
    ${o.status !== 'cancelled' && due > 0.009 ? tr('Due', num(due), true) : ''}
  </table>
  <div class="words">Total amount (in words): ${billAmountInWords(total)}</div>

  <table class="foot"><tr>
    ${opts.qr ? `<td class="upi"><b>Pay using UPI:</b><img src="${opts.qr}" alt="UPI QR"/></td>` : ''}
    <td>${bank}</td>
    <td class="sign">For ${esc(companyName)}
      ${company.signature_url ? `<div><img src="${esc(company.signature_url)}" crossorigin="anonymous" alt=""/></div>` : '<div class="sp"></div>'}
      <div>Authorized Signatory</div></td>
  </tr></table>

  ${notes ? `<div class="notes"><h4>Notes:</h4><div class="pre">${esc(notes)}</div></div>` : ''}
  ${terms ? `<div class="terms"><h4>Terms and Conditions:</h4><div class="pre">${esc(terms)}</div></div>` : ''}
</div>`;
}

/* ───────────── Export (PDF file / PNG image) ─────────────
 * The bill is rendered off-screen at full A4 width (794px) so the download never depends on
 * the size of the popup: nothing is cropped and the page is always centred.
 */

const PAGE_W = 794;
const BLANK_PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

export interface BillExportInput {
  order: SalesOrder;
  contact: SalesContact;
  company: Company;
  paid?: number;
  productImages?: Record<string, string>;
}

/** "PFI-003 - Shree Traders" (ID + customer name; characters Windows does not allow are removed) */
export const billFileName = (o: SalesOrder, c: SalesContact) => {
  const who = String(c.company || c.name || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return who ? `${billNumber(o)} - ${who}` : billNumber(o);
};

async function renderBillCanvas({ order, contact, company, paid, productImages }: BillExportInput): Promise<HTMLCanvasElement> {
  const paidAmt = order.type === 'invoice' ? Number(paid ?? order.payment_amount ?? 0) : 0;
  const qr = await upiQrDataUrl(company.upi_id, billDue(order, paidAmt));

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAGE_W}px;background:#fff;z-index:-1;pointer-events:none`;
  host.innerHTML = `<style>${BILL_CSS}</style>${buildBillHtml(order, contact, company, { paid: paidAmt, qr, productImages })}`;
  document.body.appendChild(host);
  try {
    const node = host.querySelector('.utb') as HTMLElement;
    // wait for logo / product pictures / stamp (max 6s)
    await Promise.race([
      Promise.all(
        [...node.querySelectorAll('img')].map((img) =>
          img.complete ? Promise.resolve() : new Promise<void>((r) => ((img.onload = () => r()), (img.onerror = () => r())))
        )
      ),
      new Promise((r) => setTimeout(r, 6000)),
    ]);
    const height = Math.ceil(node.scrollHeight);
    return await toCanvas(node, {
      width: PAGE_W,
      height,
      canvasWidth: PAGE_W,
      canvasHeight: height,
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      cacheBust: true,
      style: { margin: '0', width: `${PAGE_W}px`, maxWidth: 'none' },
      // a picture that cannot be fetched is left blank instead of failing the whole export
      imagePlaceholder: BLANK_PX,
    });
  } finally {
    host.remove();
  }
}

function triggerDownload(href: string, fileName: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** The bill as a PNG file (same picture as "Image"), used to attach it when sharing on WhatsApp / Email. */
export async function billImageFile(input: BillExportInput): Promise<File> {
  const canvas = await renderBillCanvas(input);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png')
  );
  return new File([blob], `${billFileName(input.order, input.contact)}.png`, { type: 'image/png' });
}

/** Downloads the bill as a PNG image (full A4 width, nothing cropped). */
export async function downloadBillImage(input: BillExportInput) {
  const canvas = await renderBillCanvas(input);
  triggerDownload(canvas.toDataURL('image/png'), `${billFileName(input.order, input.contact)}.png`);
}

/**
 * Image (PNG) and PDF of the bill from ONE render — used when sharing on WhatsApp / Email
 * (image to attach, PDF behind the "Download PDF" link).
 */
export async function billShareFiles(input: BillExportInput): Promise<{ image: File; pdf: File }> {
  const canvas = await renderBillCanvas(input);
  const name = billFileName(input.order, input.contact);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png')
  );
  const pdf = await canvasToPdf(canvas, input.order);
  return {
    image: new File([png], `${name}.png`, { type: 'image/png' }),
    pdf: new File([pdf.output('blob')], `${name}.pdf`, { type: 'application/pdf' }),
  };
}

/** Downloads the bill as an A4 PDF file (no pop-up / print dialog needed). Long bills continue on the next page. */
export async function downloadBillPdf(input: BillExportInput) {
  const canvas = await renderBillCanvas(input);
  const pdf = await canvasToPdf(canvas, input.order);
  pdf.save(`${billFileName(input.order, input.contact)}.pdf`);
}

/** The bill as a PDF file (named "PFI-003 - Customer.pdf"), for sharing / uploading. */
export async function billPdfFile(input: BillExportInput): Promise<File> {
  const canvas = await renderBillCanvas(input);
  const pdf = await canvasToPdf(canvas, input.order);
  return new File([pdf.output('blob')], `${billFileName(input.order, input.contact)}.pdf`, { type: 'application/pdf' });
}

async function canvasToPdf(canvas: HTMLCanvasElement, order: SalesOrder) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const pxPerPt = canvas.width / pageW;
  const sheetPx = Math.floor(pageH * pxPerPt);
  const TOP_MARGIN_PT = 28; // continuation pages start a little below the edge
  const marginPx = Math.round(TOP_MARGIN_PT * pxPerPt);
  const pixels = canvas.getContext('2d', { willReadFrequently: true });

  let y = 0;
  let page = 0;
  while (y < canvas.height) {
    const room = page === 0 ? sheetPx : sheetPx - marginPx;
    let end = Math.min(y + room, canvas.height);
    // long bills: end the page under an item row / in a blank gap, never through a row
    if (end < canvas.height && pixels) {
      const safe = findSafeCut(pixels, canvas.width, y + Math.round(room * 0.55), end);
      if (safe) end = safe;
    }
    const h = end - y;
    if (page > 0 && end >= canvas.height && h < canvas.width * 0.04) break; // only white space left
    const part = document.createElement('canvas');
    part.width = canvas.width;
    part.height = h;
    const ctx = part.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, part.width, h);
    ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (page > 0) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.95), 'JPEG', 0, page === 0 ? 0 : TOP_MARGIN_PT, pageW, h / pxPerPt);
    y = end;
    page++;
  }
  pdf.setProperties({ title: `${docName(order.type)} ${billNumber(order)}` });
  return pdf;
}

/** Kept for existing callers: "PDF" now downloads the PDF file directly. */
export async function printOrderDocument(
  o: SalesOrder,
  c: SalesContact,
  company: Company,
  paidAmount?: number,
  productImages?: Record<string, string>
) {
  try {
    await downloadBillPdf({ order: o, contact: c, company, paid: paidAmount, productImages });
  } catch (err) {
    alert(`Could not create the PDF: ${err instanceof Error ? err.message : String(err)}`);
  }
}