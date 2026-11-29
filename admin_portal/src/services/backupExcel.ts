import * as XLSX from 'xlsx';
import { calcLine } from '../components/sales/salesUtils';

/**
 * Readable Excel files for the backup ZIP (folder excel/): one workbook per area (Leads, Customers, Proforma Invoices,
 * Invoices, Payments, Products & Stock, Purchase, Expenses, Tasks, Users) with real names instead of ids,
 * dates as dd-mm-yyyy, and the invoice items on their own sheet. Built from the tables the backup already read.
 */

type Row = Record<string, unknown>;
export type TableData = Record<string, Row[]>;
export interface ExcelFile {
  name: string;
  data: Uint8Array;
}

/** tables this export reads (the Excel-only backup reads just these) */
export const EXCEL_TABLES = [
  'leads', 'lead_notes', 'lead_stages', 'lead_sources', 'custom_fields',
  'customers', 'customer_notes', 'customer_categories',
  'lead_orders', 'order_payments',
  'inventory', 'stock_adjustments',
  'vendors', 'purchase_bills', 'vendor_payments',
  'expenses', 'expense_payments',
  'crm_tasks', 'team_users',
] as const;

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v).replace(/^"+|"+$/g, '').trim());
const n = (v: unknown): number => Number(v) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

function day(v: unknown): string {
  const raw = s(v);
  if (!raw) return '';
  const d = new Date(raw.length === 10 ? `${raw}T00:00:00` : raw);
  if (Number.isNaN(d.getTime())) return raw;
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}
function dayTime(v: unknown): string {
  const raw = s(v);
  const d = new Date(raw);
  if (!raw || Number.isNaN(d.getTime())) return raw;
  return `${day(raw)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const rowsOf = (t: TableData, name: string): Row[] => t[name] || [];
const has = (t: TableData, name: string) => Array.isArray(t[name]);

function sheet(rows: Row[], emptyNote = '(no records)') {
  return rows.length ? XLSX.utils.json_to_sheet(rows) : XLSX.utils.aoa_to_sheet([[emptyNote]]);
}

/** widen the columns to fit their content (max 50 characters) */
function fit(ws: XLSX.WorkSheet, rows: Row[]) {
  if (!rows.length) return ws;
  const keys = Object.keys(rows[0]);
  ws['!cols'] = keys.map((k) => ({
    wch: Math.min(50, Math.max(k.length + 2, ...rows.slice(0, 200).map((r) => String(r[k] ?? '').length + 2))),
  }));
  return ws;
}

function workbook(name: string, sheets: { title: string; rows: Row[] }[]): ExcelFile {
  const wb = XLSX.utils.book_new();
  sheets.forEach(({ title, rows }) => XLSX.utils.book_append_sheet(wb, fit(sheet(rows), rows), title.slice(0, 31)));
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return { name, data: new Uint8Array(out) };
}

function extraList(raw: unknown, key: 'phones' | 'emails'): string {
  const list = (raw as { phones?: { value?: string; label?: string }[]; emails?: { value?: string; label?: string }[] } | null)?.[key];
  return Array.isArray(list) ? list.map((x) => (x.label ? `${x.value} (${x.label})` : x.value)).filter(Boolean).join(', ') : '';
}

export function buildExcelFiles(t: TableData): ExcelFile[] {
  const files: ExcelFile[] = [];

  const stageName = new Map(rowsOf(t, 'lead_stages').map((x) => [s(x.key), s(x.name)]));
  const sourceName = new Map(rowsOf(t, 'lead_sources').map((x) => [s(x.key), s(x.name)]));
  const leadFieldLabel = new Map(rowsOf(t, 'custom_fields').filter((x) => s(x.module) === 'lead').map((x) => [s(x.field_key), s(x.label)]));

  const leads = rowsOf(t, 'leads');
  const customers = rowsOf(t, 'customers').filter((c) => s(c.customer_number) !== 'SYS_CONFIG');
  const leadById = new Map(leads.map((l) => [s(l.id), l]));
  const customerById = new Map(customers.map((c) => [s(c.id), c]));

  /* ───────── Leads.xlsx ───────── */
  if (has(t, 'leads')) {
    const leadRows = leads.map((l) => {
      const cf = (l.custom_fields && typeof l.custom_fields === 'object' ? l.custom_fields : {}) as Record<string, unknown>;
      const row: Row = {
        'Lead No': s(l.lead_number),
        Date: day(l.date || l.created_at),
        Name: s(l.name),
        Company: s(l.company),
        Phone: s(l.phone),
        Email: s(l.email),
        Website: s(l.website),
        'GST No': s(l.gst),
        Stage: stageName.get(s(l.stage)) || s(l.stage),
        Source: sourceName.get(s(l.source)) || s(l.source),
        Rating: n(l.rating),
        Value: n(l.value),
        Staff: s(l.staff_name),
        Campaign: s(l.campaign),
        Title: s(l.title),
        Note: s(l.note),
        Address: s(l.address) || [s(l.street), s(l.area)].filter(Boolean).join(', '),
        City: s(l.city),
        State: s(l.state),
        Pincode: s(l.pincode),
        Country: s(l.country),
        Location: s(l.lat_long),
        'Extra Phones': extraList(cf.extra_contacts, 'phones'),
        'Extra Emails': extraList(cf.extra_contacts, 'emails'),
        'Created By': s(l.created_by_name),
        'Created At': dayTime(l.created_at),
      };
      // the company's own lead fields (Product, Communication …) with their names
      Object.entries(cf).forEach(([k, v]) => {
        if (['note', 'attachment', 'extra_contacts'].includes(k) || v === null || v === undefined || v === '') return;
        row[leadFieldLabel.get(k) || k] = typeof v === 'object' ? JSON.stringify(v) : s(v);
      });
      return row;
    });
    const noteRows = rowsOf(t, 'lead_notes').map((x) => {
      const l = leadById.get(s(x.lead_id));
      return {
        'Lead No': s(l?.lead_number),
        'Lead Name': s(l?.name),
        Company: s(l?.company),
        Note: s(x.content),
        Type: x.is_system ? 'System' : 'Note',
        By: s(x.staff_name),
        Date: dayTime(x.created_at),
      };
    });
    files.push(workbook('Leads.xlsx', [{ title: 'Leads', rows: leadRows }, { title: 'Lead Notes', rows: noteRows }]));
  }

  /* ───────── Customers.xlsx ───────── */
  if (has(t, 'customers')) {
    const custRows = customers.map((c) => ({
      'Customer No': s(c.customer_number),
      Name: s(c.name),
      Company: s(c.company),
      Phone: s(c.phone),
      Email: s(c.email),
      Website: s(c.website),
      'GST No': s(c.gst),
      Category: s(c.category),
      Status: s(c.status),
      Staff: s(c.staff_name),
      Address: s(c.address) || [s(c.street), s(c.area)].filter(Boolean).join(', '),
      City: s(c.city),
      State: s(c.state),
      Pincode: s(c.pincode),
      Country: s(c.country),
      Location: s(c.lat_long),
      'Extra Phones': extraList(c.extra_contacts, 'phones'),
      'Extra Emails': extraList(c.extra_contacts, 'emails'),
      'Created By': s(c.created_by),
      'Created At': dayTime(c.created_at),
    }));
    const noteRows = rowsOf(t, 'customer_notes').map((x) => {
      const c = customerById.get(s(x.customer_id));
      return {
        'Customer No': s(c?.customer_number),
        'Customer Name': s(c?.name),
        Company: s(c?.company),
        Note: s(x.content),
        Type: x.is_system ? 'System' : 'Note',
        By: s(x.staff_name),
        Date: dayTime(x.created_at),
      };
    });
    files.push(workbook('Customers.xlsx', [{ title: 'Customers', rows: custRows }, { title: 'Customer Notes', rows: noteRows }]));
  }

  /* ───────── Proforma Invoices / Invoices / Orders ───────── */
  const orders = rowsOf(t, 'lead_orders');
  const docNo = (o: Row) => `${s(o.id_prefix) || (o.type === 'invoice' ? 'INV-' : o.type === 'proforma_invoice' ? 'PFI-' : 'ORD-')}${s(o.order_number)}`;
  const party = (o: Row) => {
    const c = o.customer_id ? customerById.get(s(o.customer_id)) : undefined;
    const l = o.lead_id ? leadById.get(s(o.lead_id)) : undefined;
    const src = c || l;
    return {
      name: s(src?.company) && s(src?.company) !== s(src?.name) ? `${s(src?.name)} (${s(src?.company)})` : s(src?.name) || s(o.reference_name),
      phone: s(src?.phone),
      gst: s(src?.gst),
      kind: c ? 'Customer' : l ? 'Lead' : '',
    };
  };
  const orderById = new Map(orders.map((o) => [s(o.id), o]));

  const docWorkbook = (type: 'invoice' | 'proforma_invoice' | 'order', file: string, label: string) => {
    const list = orders.filter((o) => s(o.type) === type);
    if (!list.length && !has(t, 'lead_orders')) return;
    const summary = list.map((o) => {
      const p = party(o);
      const total = n(o.total_amount);
      const paid = n(o.payment_amount);
      const dsp = (o.dispatch && typeof o.dispatch === 'object' ? o.dispatch : {}) as Record<string, unknown>;
      return {
        [`${label} No`]: docNo(o),
        Date: day(o.date),
        'Due Date': day(o.due_date),
        Party: p.name,
        'Party Type': p.kind,
        Phone: p.phone,
        'GST No': p.gst,
        Staff: s(o.staff_name),
        Status: s(o.status),
        'Taxable Amount': r2(n(o.taxable_amount)),
        Discount: r2(n(o.total_discount)),
        Tax: r2(n(o.total_tax)),
        'Round Off': r2(n(o.round_off_amount)),
        Total: r2(total),
        ...(type === 'invoice'
          ? { Paid: r2(paid), Due: r2(total - paid), 'Payment Status': s(o.payment_status), 'Dispatch Status': s(dsp.status), Courier: s(dsp.courier), 'Tracking No': s(dsp.tracking_no) }
          : {}),
        Notes: s(o.notes),
        'Created By': s(o.created_by_name),
        'Created At': dayTime(o.created_at),
      };
    });
    const items: Row[] = [];
    list.forEach((o) => {
      const p = party(o);
      (Array.isArray(o.items) ? (o.items as Row[]) : []).forEach((it, i) => {
        const line = calcLine({
          quantity: n(it.quantity), rate: n(it.rate), discount: n(it.discount), discount_type: it.discount_type as number | undefined, tax_percent: n(it.tax_percent),
        });
        items.push({
          [`${label} No`]: docNo(o),
          Date: day(o.date),
          Party: p.name,
          '#': i + 1,
          Product: s(it.product),
          HSN: s(it.hsn),
          Quantity: n(it.quantity),
          Unit: s(it.unit),
          Rate: r2(n(it.rate)),
          Discount: it.discount_type === 0 ? `${r2(n(it.discount))} per unit` : `${r2(n(it.discount))}%`,
          'Tax %': n(it.tax_percent),
          Taxable: line.taxable,
          Tax: line.tax,
          Amount: line.amount,
          Description: s(it.description),
        });
      });
    });
    files.push(workbook(file, [{ title: `${label}s`, rows: summary }, { title: 'Items', rows: items }]));
  };
  docWorkbook('proforma_invoice', 'Proforma_Invoices.xlsx', 'Proforma Invoice');
  docWorkbook('invoice', 'Invoices.xlsx', 'Invoice');
  if (orders.some((o) => s(o.type) === 'order')) docWorkbook('order', 'Orders.xlsx', 'Order');

  /* ───────── Payments.xlsx ───────── */
  if (has(t, 'order_payments')) {
    const rows = rowsOf(t, 'order_payments').map((p) => {
      const o = orderById.get(s(p.sales_id) || s(p.order_id));
      const pt = o ? party(o) : { name: s(p.contact_name), phone: '' };
      return {
        'Payment No': s(p.payment_number),
        Date: day(p.date),
        'Invoice No': o ? docNo(o) : '',
        Party: pt.name || s(p.contact_name),
        Mode: s(p.mode),
        Amount: r2(n(p.amount)),
        Staff: s(p.staff_name),
        'Created At': dayTime(p.created_at),
      };
    });
    files.push(workbook('Payments.xlsx', [{ title: 'Payments', rows }]));
  }

  /* ───────── Products_and_Stock.xlsx ───────── */
  if (has(t, 'inventory')) {
    const products = rowsOf(t, 'inventory').map((p) => ({
      Product: s(p.name),
      'SKU / Code': s(p.sku),
      Category: s(p.category),
      Unit: s(p.unit),
      Rate: r2(n(p.rate)),
      'Tax %': n(p.tax_percent),
      'HSN / SAC': s(p.hsn_code),
      'Current Stock': p.track_stock === false ? 'Not tracked' : n(p.quantity),
      'Low Stock Level': n(p.min_stock),
      Status: p.track_stock === false ? 'Service' : s(p.status),
      Description: s(p.description),
    }));
    const adjLabel: Record<string, string> = { opening: 'Opening Stock', sample: 'Sample', wastage: 'Wastage / Damage', correction: 'Stock Correction' };
    const adj: Row[] = [];
    rowsOf(t, 'stock_adjustments').forEach((a) => {
      const given = s(a.given_to) || s((a.contact_kind === 'lead' ? leadById : customerById).get(s(a.contact_id))?.name);
      (Array.isArray(a.items) ? (a.items as Row[]) : []).forEach((it) =>
        adj.push({
          'Entry No': `ADJ-${String(n(a.adj_number)).padStart(3, '0')}`,
          Date: day(a.date),
          Type: adjLabel[s(a.type)] || s(a.type),
          Product: s(it.product),
          Quantity: n(it.quantity),
          Unit: s(it.unit),
          Reason: s(it.reason),
          'Given To': given,
          Staff: s(a.staff_name),
          Note: s(a.note),
        })
      );
    });
    files.push(workbook('Products_and_Stock.xlsx', [{ title: 'Products', rows: products }, { title: 'Stock Out Entries', rows: adj }]));
  }

  /* ───────── Purchase.xlsx ───────── */
  if (has(t, 'purchase_bills') || has(t, 'vendors')) {
    const vendors = rowsOf(t, 'vendors');
    const vendorById = new Map(vendors.map((v) => [s(v.id), v]));
    const vendorRows = vendors.map((v) => ({
      'Vendor No': n(v.vendor_number),
      Name: s(v.name),
      Company: s(v.company),
      Phone: s(v.phone),
      Email: s(v.email),
      GSTIN: s(v.gstin),
      PAN: s(v.pan),
      Address: s(v.address),
      City: s(v.city),
      State: s(v.state),
      Pincode: s(v.pincode),
      'Opening Balance': r2(n(v.opening_balance)),
      Status: s(v.status),
      Note: s(v.note),
    }));
    const bills = rowsOf(t, 'purchase_bills');
    const billNo = (b: Row) => `BILL-${String(n(b.bill_number)).padStart(3, '0')}`;
    const vendorName = (id: unknown) => s(vendorById.get(s(id))?.company) || s(vendorById.get(s(id))?.name);
    const billRows = bills.map((b) => ({
      'Bill No': billNo(b),
      'Vendor Bill No': s(b.vendor_bill_no),
      Vendor: vendorName(b.vendor_id),
      'Bill Date': day(b.bill_date),
      'Due Date': day(b.due_date),
      'Taxable Amount': r2(n(b.taxable_amount)),
      Discount: r2(n(b.total_discount)),
      Tax: r2(n(b.total_tax)),
      Total: r2(n(b.total_amount)),
      Paid: r2(n(b.paid_amount)),
      Due: r2(n(b.total_amount) - n(b.paid_amount)),
      'Payment Status': s(b.payment_status),
      Status: s(b.status),
      Note: s(b.note),
      'Created By': s(b.created_by_name),
    }));
    const billItems: Row[] = [];
    bills.forEach((b) =>
      (Array.isArray(b.items) ? (b.items as Row[]) : []).forEach((it, i) => {
        const line = calcLine({ quantity: n(it.quantity), rate: n(it.rate), discount: n(it.discount), discount_type: it.discount_type as number | undefined, tax_percent: n(it.tax_percent) });
        billItems.push({
          'Bill No': billNo(b), Vendor: vendorName(b.vendor_id), Date: day(b.bill_date), '#': i + 1, Product: s(it.product), HSN: s(it.hsn),
          Quantity: n(it.quantity), Unit: s(it.unit), Rate: r2(n(it.rate)), 'Tax %': n(it.tax_percent), Amount: line.amount,
        });
      })
    );
    const billById = new Map(bills.map((b) => [s(b.id), b]));
    const payRows = rowsOf(t, 'vendor_payments').map((p) => {
      const b = billById.get(s(p.bill_id));
      return {
        'Payment No': n(p.payment_number),
        Date: day(p.date),
        'Bill No': b ? billNo(b) : '',
        Vendor: vendorName(p.vendor_id || b?.vendor_id),
        Amount: r2(n(p.amount)),
        Mode: s(p.mode),
        Reference: s(p.reference),
        Note: s(p.note),
        Staff: s(p.staff_name),
      };
    });
    files.push(
      workbook('Purchase.xlsx', [
        { title: 'Vendors', rows: vendorRows },
        { title: 'Purchase Bills', rows: billRows },
        { title: 'Bill Items', rows: billItems },
        { title: 'Vendor Payments', rows: payRows },
      ])
    );
  }

  /* ───────── Expenses.xlsx ───────── */
  if (has(t, 'expenses')) {
    const exp = rowsOf(t, 'expenses').map((e) => ({
      'Expense No': s(e.expense_number),
      Date: day(e.date),
      Staff: s(e.staff_name),
      Category: s(e.category),
      'Expense For': s(e.head),
      Units: n(e.units),
      Amount: r2(n(e.amount)),
      'Approved Amount': r2(n(e.approved_amount)),
      Status: s(e.status),
      Note: s(e.note),
      'Decision Comments': s(e.decision_comments),
      'Receipt / Files': [s(e.receipt_url), ...(Array.isArray(e.attachments) ? (e.attachments as Row[]).map((a) => s(a.url)) : [])].filter(Boolean).join('  '),
    }));
    const pay = rowsOf(t, 'expense_payments').map((p) => ({
      Date: day(p.date), Staff: s(p.staff_name), Type: s(p.type), Mode: s(p.mode), Amount: r2(n(p.amount)), Reference: s(p.reference), Note: s(p.note), 'Paid By': s(p.created_by),
    }));
    files.push(workbook('Expenses.xlsx', [{ title: 'Expenses', rows: exp }, { title: 'Payments to Staff', rows: pay }]));
  }

  /* ───────── Tasks.xlsx (Tasks & Follow-ups) ───────── */
  if (has(t, 'crm_tasks') && rowsOf(t, 'crm_tasks').length) {
    const rows = rowsOf(t, 'crm_tasks').map((k) => {
      const l = k.lead_id ? leadById.get(s(k.lead_id)) : undefined;
      const c = k.customer_id ? customerById.get(s(k.customer_id)) : undefined;
      const notes = Array.isArray(k.notes) ? (k.notes as Row[]).map((x) => `${dayTime(x.at)} ${s(x.by)}: ${s(x.text)}`).join(' | ') : '';
      return {
        Due: dayTime(k.due_at),
        Type: s(k.type),
        Task: s(k.title),
        'For': s((l || c)?.name),
        'For (No)': s(l?.lead_number || c?.customer_number),
        'For (Type)': l ? 'Lead' : c ? 'Customer' : '',
        'Assigned To': s(k.assigned_to),
        'Given By': s(k.assigned_by),
        Priority: s(k.priority),
        Status: s(k.status),
        'Completed By': s(k.completed_by),
        'Completed At': dayTime(k.completed_at),
        'Follow-up': k.auto_step ? `${n(k.auto_step)} of ${n(k.auto_total)} (${stageName.get(s(k.auto_stage)) || s(k.auto_stage)})` : '',
        Notes: notes,
      };
    });
    files.push(workbook('Tasks_and_Followups.xlsx', [{ title: 'Tasks', rows }]));
  }

  /* ───────── Users.xlsx (no passwords) ───────── */
  if (has(t, 'team_users')) {
    const rows = rowsOf(t, 'team_users').map((u) => ({
      'User Code': s(u.user_code),
      Name: `${s(u.first_name)} ${s(u.last_name)}`.trim(),
      Email: s(u.email),
      Mobile: s(u.mobile),
      Role: s(u.role_name) || s(u.role),
      Designation: s(u.designation),
      'Reporting Head': s(u.reporting_head),
      Active: u.is_active === false ? 'No' : 'Yes',
    }));
    files.push(workbook('Users.xlsx', [{ title: 'Users', rows }]));
  }

  return files;
}
