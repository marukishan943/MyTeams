/**
 * Monthly Performance Report (PDF with graphs).
 *  - one page per salesperson: achievement stage, incentive, all numbers, graphs, invoice list
 *  - team report (Admin / Manager): team summary page + one page per salesperson
 * Pages are HTML + inline SVG charts, rendered off-screen and saved as an A4 PDF.
 */
import { toCanvas } from 'html-to-image';
import type { Customer, Lead, PaymentRecord, SalesOrder } from '../../types/crm';
import { calcLine, docLabel } from '../sales/salesUtils';
import { invoiceValue, isStaff, planForStaff, shortINR, stageFor, type TargetPlan } from '../../services/targetService';

export interface ReportInput {
  staffNames: string[];
  /** true = team summary page first */
  team: boolean;
  y: number;
  m: number;
  plans: TargetPlan[];
  orders: SalesOrder[];
  payments: PaymentRecord[];
  leads: Lead[];
  customers: Customer[];
  onProgress?: (done: number, total: number) => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PAGE_W = 794;
const PAGE_H = 1123;

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
export const inr = (v: number) => `₹${Math.round(Number(v) || 0).toLocaleString('en-IN')}`;
const day = (s?: string | null) => new Date(`${String(s || '').slice(0, 10)}T00:00:00`);
const inMonth = (s: string | null | undefined, y: number, m: number) => {
  const d = day(s);
  return d.getFullYear() === y && d.getMonth() === m;
};
const stageColor = (i: number, n: number) => {
  if (i < 0) return { solid: '#94a3b8', soft: '#f1f5f9', text: '#475569' };
  const t = n <= 1 ? 1 : i / (n - 1);
  const hue = 235 - t * 195;
  return { solid: `hsl(${hue} 70% 52%)`, soft: `hsl(${hue} 80% 95%)`, text: `hsl(${hue} 65% 32%)` };
};

/* ───────────── numbers ───────────── */

export interface StaffMonth {
  name: string;
  plan?: TargetPlan;
  sales: number;
  stageIdx: number;
  stageName: string;
  incentive: number;
  nextName: string;
  toNext: number;
  invoices: SalesOrder[];
  invoiceCount: number;
  avgInvoice: number;
  piCount: number;
  piValue: number;
  piConverted: number;
  collected: number;
  outstanding: number;
  leadsNew: number;
  leadsConverted: number;
  customersNew: number;
  daily: number[];
  last6: { label: string; sales: number }[];
  clients: { name: string; amount: number }[];
  products: { name: string; amount: number; qty: number }[];
}

function staffMonth(name: string, inp: ReportInput, ctx: { custName: Map<string, string>; leadName: Map<string, string>; staffByDoc: Map<string, string> }): StaffMonth {
  const { y, m, orders, payments, leads, customers, plans } = inp;
  const plan = planForStaff(plans, name);
  const basis = plan?.basis || 'with_tax';
  const mine = orders.filter((o) => isStaff(o.staff_name, name) && o.status !== 'cancelled');
  const allInv = mine.filter((o) => o.type === 'invoice');
  const inv = allInv.filter((o) => inMonth(o.date || o.created_at, y, m)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const pis = mine.filter((o) => o.type === 'proforma_invoice' && inMonth(o.date || o.created_at, y, m));
  const sales = inv.reduce((s, o) => s + invoiceValue(o, basis), 0);
  const prog = plan ? stageFor(plan.slabs, sales) : undefined;

  const daysIn = new Date(y, m + 1, 0).getDate();
  const daily = Array.from({ length: daysIn }, () => 0);
  inv.forEach((o) => {
    daily[day(o.date || o.created_at).getDate() - 1] += invoiceValue(o, basis);
  });

  const last6 = Array.from({ length: 6 }, (_, k) => {
    const d = new Date(y, m - 5 + k, 1);
    return {
      label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`,
      sales: allInv.filter((o) => inMonth(o.date || o.created_at, d.getFullYear(), d.getMonth())).reduce((s, o) => s + invoiceValue(o, basis), 0),
    };
  });

  const cm = new Map<string, { name: string; amount: number }>();
  const pm = new Map<string, { name: string; amount: number; qty: number }>();
  inv.forEach((o) => {
    const cn = (o.customer_id && ctx.custName.get(o.customer_id)) || (o.lead_id && ctx.leadName.get(o.lead_id)) || o.reference_name || 'Unknown';
    const c = cm.get(cn) || { name: cn, amount: 0 };
    c.amount += Number(o.total_amount || 0);
    cm.set(cn, c);
    (o.items || []).forEach((it) => {
      const pn = (it.product || 'Item').trim();
      const p = pm.get(pn.toLowerCase()) || { name: pn, amount: 0, qty: 0 };
      p.amount += calcLine(it).amount;
      p.qty += Number(it.quantity || 0);
      pm.set(pn.toLowerCase(), p);
    });
  });

  const collected = payments
    .filter((p) => inMonth(p.date, y, m) && isStaff(ctx.staffByDoc.get(p.sales_id) || p.staff_name, name))
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const outstanding = allInv.reduce((s, o) => s + Math.max(0, Number(o.total_amount || 0) - Number(o.payment_amount || 0)), 0);
  const myLeads = leads.filter((l) => isStaff(l.staff_name, name) && inMonth(l.date || l.created_at, y, m));

  return {
    name,
    plan,
    sales,
    stageIdx: prog?.index ?? -1,
    stageName: prog?.stage?.name || '',
    incentive: prog?.incentive || 0,
    nextName: prog?.next?.name || '',
    toNext: prog?.toNext || 0,
    invoices: inv,
    invoiceCount: inv.length,
    avgInvoice: inv.length ? sales / inv.length : 0,
    piCount: pis.length,
    piValue: pis.reduce((s, o) => s + Number(o.total_amount || 0), 0),
    piConverted: pis.filter((o) => o.status === 'converted' || o.status === 'delivered').length,
    collected,
    outstanding,
    leadsNew: myLeads.length,
    leadsConverted: myLeads.filter((l) => l.stage === 'converted').length,
    customersNew: customers.filter((c) => isStaff(c.staff_name, name) && inMonth(c.created_at, y, m)).length,
    daily,
    last6,
    clients: [...cm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
    products: [...pm.values()].sort((a, b) => b.amount - a.amount).slice(0, 10),
  };
}

/* ───────────── SVG charts ───────────── */

export function vBars(rows: { label: string; value: number; color: string; sub?: string }[], w: number, h: number, fmt = shortINR): string {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const padB = rows.some((r) => r.sub) ? 34 : 22;
  const padT = 16;
  const bw = Math.min(46, (w - 10) / Math.max(1, rows.length) - 8);
  const step = (w - 10) / Math.max(1, rows.length);
  const bars = rows
    .map((r, i) => {
      const bh = ((h - padB - padT) * r.value) / max;
      const x = 5 + i * step + (step - bw) / 2;
      const yy = h - padB - bh;
      return `<rect x="${x}" y="${yy}" width="${bw}" height="${Math.max(0, bh)}" rx="3" fill="${r.color}"/>
        ${r.value ? `<text x="${x + bw / 2}" y="${yy - 4}" font-size="9" text-anchor="middle" fill="#334155" font-weight="700">${esc(fmt(r.value))}</text>` : ''}
        <text x="${x + bw / 2}" y="${h - padB + 12}" font-size="9" text-anchor="middle" fill="#475569">${esc(r.label.length > 12 ? r.label.slice(0, 11) + '…' : r.label)}</text>
        ${r.sub ? `<text x="${x + bw / 2}" y="${h - padB + 24}" font-size="8" text-anchor="middle" fill="#94a3b8">${esc(r.sub.length > 14 ? r.sub.slice(0, 13) + '…' : r.sub)}</text>` : ''}`;
    })
    .join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="${h - padB}" x2="${w}" y2="${h - padB}" stroke="#e2e8f0"/>${bars}</svg>`;
}

export function hBars(rows: { label: string; value: number; sub?: string }[], w: number, color: string): string {
  if (!rows.length) return `<div class="empty">No data this month</div>`;
  const rowH = 22;
  const h = rows.length * rowH + 4;
  const labelW = 150;
  const valW = 70;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const body = rows
    .map((r, i) => {
      const y = i * rowH + 4;
      const bw = ((w - labelW - valW - 8) * r.value) / max;
      const lab = r.label.length > 24 ? r.label.slice(0, 23) + '…' : r.label;
      return `<text x="0" y="${y + 13}" font-size="9.5" fill="#1e293b">${i + 1}. ${esc(lab)}</text>
        <rect x="${labelW}" y="${y + 4}" width="${Math.max(2, bw)}" height="11" rx="3" fill="${color}"/>
        <text x="${w}" y="${y + 13}" font-size="9.5" text-anchor="end" fill="#0f172a" font-weight="700">${esc(inr(r.value))}</text>`;
    })
    .join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

/** cumulative sales through the month with the stage thresholds as dashed lines */
function cumulativeChart(daily: number[], plan: TargetPlan | undefined, w: number, h: number): string {
  const cum: number[] = [];
  daily.reduce((s, v, i) => ((cum[i] = s + v), s + v), 0);
  const total = cum[cum.length - 1] || 0;
  const slabs = plan?.slabs || [];
  const prog = plan ? stageFor(slabs, total) : undefined;
  // show the reached stage and the next two
  const lines = slabs.filter((_, i) => prog && i >= Math.max(0, prog.index) && i <= Math.max(0, prog.index) + 2);
  const max = Math.max(1, total, ...lines.map((s) => s.from)) * 1.08;
  const padL = 46;
  const padB = 18;
  const X = (i: number) => padL + ((w - padL - 6) * i) / Math.max(1, daily.length - 1);
  const Y = (v: number) => 6 + (h - padB - 6) * (1 - v / max);
  const path = cum.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const area = `${path} L${X(cum.length - 1)},${Y(0)} L${X(0)},${Y(0)} Z`;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => `<line x1="${padL}" x2="${w}" y1="${Y(max * t)}" y2="${Y(max * t)}" stroke="#f1f5f9"/><text x="${padL - 4}" y="${Y(max * t) + 3}" font-size="8" text-anchor="end" fill="#94a3b8">${shortINR(max * t)}</text>`)
    .join('');
  const thresholds = lines
    .map((s) => {
      const i = slabs.indexOf(s);
      const c = stageColor(i, slabs.length).solid;
      return `<line x1="${padL}" x2="${w}" y1="${Y(s.from)}" y2="${Y(s.from)}" stroke="${c}" stroke-dasharray="4 3"/><text x="${w - 2}" y="${Y(s.from) - 3}" font-size="8.5" text-anchor="end" fill="${c}" font-weight="700">${esc(s.name)} ${shortINR(s.from)}</text>`;
    })
    .join('');
  const ticks = [1, 5, 10, 15, 20, 25, daily.length]
    .filter((d, i, a) => d <= daily.length && a.indexOf(d) === i)
    .map((d) => `<text x="${X(d - 1)}" y="${h - 4}" font-size="8" text-anchor="middle" fill="#94a3b8">${d}</text>`)
    .join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${grid}<path d="${area}" fill="#3949ab18"/><path d="${path}" fill="none" stroke="#3949ab" stroke-width="2"/>${thresholds}${ticks}</svg>`;
}

/** stage ladder (static) */
function ladder(plan: TargetPlan, sales: number, w: number, h: number): string {
  const slabs = plan.slabs;
  const n = slabs.length;
  const prog = stageFor(slabs, sales);
  const step = w / Math.max(1, n);
  const bw = step - 6;
  const padB = 30;
  const bars = slabs
    .map((s, i) => {
      const bh = (h - padB - 16) * (0.26 + 0.74 * (n <= 1 ? 1 : i / (n - 1)));
      const x = i * step + 3;
      const yy = h - padB - bh;
      const fill = i <= prog.index ? 1 : i === prog.index + 1 ? prog.stepFraction : 0;
      const c = stageColor(i, n);
      const name = s.name.split(' ');
      return `<rect x="${x}" y="${yy}" width="${bw}" height="${bh}" rx="4" fill="#f1f5f9" stroke="${i <= prog.index ? c.solid : '#e2e8f0'}"/>
        <rect x="${x}" y="${yy + bh * (1 - fill)}" width="${bw}" height="${bh * fill}" rx="4" fill="${c.solid}"/>
        ${i === prog.index ? `<rect x="${x - 2}" y="${yy - 2}" width="${bw + 4}" height="${bh + 4}" rx="5" fill="none" stroke="${c.solid}" stroke-width="2.5"/><text x="${x + bw / 2}" y="${yy - 6}" font-size="9" text-anchor="middle" font-weight="800" fill="${c.solid}">YOU</text>` : ''}
        ${s.incentive ? `<text x="${x + bw / 2}" y="${h - padB - 4}" font-size="7.5" text-anchor="middle" fill="${fill > 0.3 ? '#fff' : '#64748b'}" font-weight="700">+${shortINR(s.incentive)}</text>` : ''}
        <text x="${x + bw / 2}" y="${h - padB + 10}" font-size="7.5" text-anchor="middle" fill="${i <= prog.index ? c.text : '#64748b'}" font-weight="600">${esc(name[0])}</text>
        <text x="${x + bw / 2}" y="${h - padB + 19}" font-size="7.5" text-anchor="middle" fill="${i <= prog.index ? c.text : '#64748b'}" font-weight="600">${esc(name.slice(1).join(' '))}</text>
        <text x="${x + bw / 2}" y="${h - padB + 28}" font-size="7" text-anchor="middle" fill="#94a3b8">${shortINR(s.from)}</text>`;
    })
    .join('');
  return `<svg width="${w}" height="${h + 6}" viewBox="0 0 ${w} ${h + 6}" xmlns="http://www.w3.org/2000/svg">${bars}</svg>`;
}

/* ───────────── pages ───────────── */

const CSS = `
.rp{box-sizing:border-box;width:${PAGE_W}px;min-height:${PAGE_H}px;background:#fff;color:#0f172a;padding:26px 30px;font-family:"Segoe UI",Roboto,Arial,sans-serif;font-size:11px}
.rp *{box-sizing:border-box}
.rp .hd{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #1a237e;padding-bottom:10px;margin-bottom:14px}
.rp .hd img{max-height:46px;max-width:120px;object-fit:contain}
.rp .hd .t{font-size:18px;font-weight:800;color:#1a237e}
.rp .hd .s{font-size:11px;color:#64748b;margin-top:2px}
.rp .hd .r{text-align:right;font-size:10px;color:#64748b}
.rp .tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px}
.rp .tile{border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px}
.rp .tile .k{font-size:8.5px;text-transform:uppercase;letter-spacing:.4px;color:#64748b;font-weight:700}
.rp .tile .v{font-size:16px;font-weight:800;margin-top:2px}
.rp .tile .n{font-size:9px;color:#64748b;margin-top:1px}
.rp .box{border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-bottom:12px}
.rp .box h4{margin:0 0 8px;font-size:11.5px;font-weight:800;color:#1e293b}
.rp .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.rp table{width:100%;border-collapse:collapse;font-size:9.5px}
.rp th{background:#f1f5f9;text-align:left;padding:5px 6px;font-weight:700;color:#475569}
.rp td{padding:4px 6px;border-bottom:1px solid #f1f5f9}
.rp .r{text-align:right}
.rp .pill{display:inline-block;padding:1px 6px;border-radius:4px;font-size:9px;font-weight:700}
.rp .empty{color:#94a3b8;font-size:10px;padding:10px 0;text-align:center}
.rp .ft{margin-top:10px;font-size:8.5px;color:#94a3b8;text-align:center}
`;

function companyInfo() {
  try {
    const c = JSON.parse(localStorage.getItem('myteams_company_config') || '{}');
    return { name: c.company_name || c.brand_name || 'MyTeams', logo: c.logo_url || '' };
  } catch {
    return { name: 'MyTeams', logo: '' };
  }
}

export const header = (title: string, sub: string, y: number, m: number) => {
  const c = companyInfo();
  return `<div class="hd"><div style="display:flex;align-items:center;gap:12px">${c.logo ? `<img src="${esc(c.logo)}" crossorigin="anonymous"/>` : ''}
    <div><div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div></div></div>
    <div class="r"><b style="color:#0f172a;font-size:12px">${FULL[m]} ${y}</b><br/>${esc(c.name)}<br/>Generated ${new Date().toLocaleDateString('en-GB')}</div></div>`;
};

export const tile = (k: string, v: string, n = '', color = '#0f172a', bg = '#fff') =>
  `<div class="tile" style="background:${bg}"><div class="k">${esc(k)}</div><div class="v" style="color:${color}">${v}</div>${n ? `<div class="n">${n}</div>` : ''}</div>`;

function staffPage(s: StaffMonth, inp: ReportInput): string {
  const n = s.plan?.slabs.length || 0;
  const col = stageColor(s.stageIdx, n);
  const conv = s.piCount ? Math.round((s.piConverted / s.piCount) * 100) : 0;
  const leadConv = s.leadsNew ? Math.round((s.leadsConverted / s.leadsNew) * 100) : 0;
  const rows = s.invoices
    .map(
      (o) => `<tr><td>${day(o.date || o.created_at).toLocaleDateString('en-GB')}</td><td>${esc(docLabel(o))}</td>
      <td>${esc((o.customer_id && custNameCache.get(o.customer_id)) || (o.lead_id && leadNameCache.get(o.lead_id)) || o.reference_name || '')}</td>
      <td class="r">${inr(Number(o.total_amount || 0))}</td><td class="r">${inr(Number(o.payment_amount || 0))}</td>
      <td>${esc(o.payment_status === 'paid' ? 'Paid' : Number(o.payment_amount || 0) > 0 ? 'Part paid' : 'Unpaid')}</td></tr>`
    )
    .join('');
  return `<div class="rp">
    ${header(s.name, `Monthly Performance Report${s.plan ? ` · ${s.plan.name}` : ''}`, inp.y, inp.m)}
    <div class="tiles">
      ${tile('Sales', inr(s.sales), s.plan?.basis === 'taxable' ? 'Taxable value, excl. GST' : 'Invoice total, incl. GST')}
      ${tile('Achievement stage', s.plan ? esc(s.stageName || 'Not started') : 'No target', s.plan ? (s.nextName ? `${inr(s.toNext)} more to ${esc(s.nextName)}` : 'Top stage reached') : '', col.text, col.soft)}
      ${tile('Incentive earned', s.plan ? inr(s.incentive) : '—', '', '#047857', '#ecfdf5')}
      ${tile('Collected', inr(s.collected), `Outstanding ${inr(s.outstanding)}`)}
      ${tile('Invoices', String(s.invoiceCount), `Avg ${inr(s.avgInvoice)}`)}
      ${tile('Proforma Invoices', String(s.piCount), `${inr(s.piValue)} · ${conv}% converted`)}
      ${tile('New leads', String(s.leadsNew), `${s.leadsConverted} converted (${leadConv}%)`)}
      ${tile('New customers', String(s.customersNew))}
    </div>
    ${s.plan && n ? `<div class="box"><h4>Achievement stages</h4>${ladder(s.plan, s.sales, PAGE_W - 86, 150)}</div>` : ''}
    <div class="row">
      <div class="box"><h4>Sales through the month (cumulative)</h4>${cumulativeChart(s.daily, s.plan, (PAGE_W - 60 - 12) / 2 - 26, 160)}</div>
      <div class="box"><h4>Last 6 months</h4>${vBars(
        s.last6.map((r) => {
          const st = s.plan ? stageFor(s.plan.slabs, r.sales).index : -1;
          return { label: r.label, value: r.sales, color: stageColor(st, n).solid, sub: s.plan && st >= 0 ? s.plan.slabs[st].name : '' };
        }),
        (PAGE_W - 60 - 12) / 2 - 26,
        160
      )}</div>
    </div>
    <div class="row">
      <div class="box"><h4>Top 10 clients</h4>${hBars(s.clients.map((c) => ({ label: c.name, value: c.amount })), (PAGE_W - 60 - 12) / 2 - 26, '#5c6bc0')}</div>
      <div class="box"><h4>Top 10 products</h4>${hBars(s.products.map((p) => ({ label: `${p.name} (${Math.round(p.qty)})`, value: p.amount })), (PAGE_W - 60 - 12) / 2 - 26, '#10b981')}</div>
    </div>
    <div class="box"><h4>Invoices this month (${s.invoiceCount})</h4>
      ${s.invoiceCount ? `<table><thead><tr><th>Date</th><th>Invoice</th><th>Client</th><th class="r">Amount</th><th class="r">Paid</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="empty">No invoices this month</div>'}
    </div>
    <div class="ft">Cancelled invoices are not counted. Collected = payments received this month on this person's invoices.</div>
  </div>`;
}

function teamPage(all: StaffMonth[], inp: ReportInput): string {
  const sorted = [...all].sort((a, b) => b.sales - a.sales);
  const total = sorted.reduce((s, r) => s + r.sales, 0);
  const inc = sorted.reduce((s, r) => s + r.incentive, 0);
  const col = sorted.reduce((s, r) => s + r.collected, 0);
  const out = sorted.reduce((s, r) => s + r.outstanding, 0);
  const inv = sorted.reduce((s, r) => s + r.invoiceCount, 0);
  const pis = sorted.reduce((s, r) => s + r.piCount, 0);
  const leadsN = sorted.reduce((s, r) => s + r.leadsNew, 0);
  const reached = sorted.filter((r) => r.stageIdx >= 0).length;
  const w2 = (PAGE_W - 60 - 12) / 2 - 26;

  // team 6-month trend
  const trend = sorted[0]?.last6.map((x, i) => ({ label: x.label, value: sorted.reduce((s, r) => s + (r.last6[i]?.sales || 0), 0), color: '#3949ab' })) || [];
  // staff per stage
  const plan0 = sorted.find((r) => r.plan)?.plan;
  const stageCounts = plan0
    ? [{ label: 'Not started', value: sorted.filter((r) => r.plan && r.stageIdx < 0).length, color: '#94a3b8' }].concat(
        plan0.slabs.map((sl, i) => ({ label: sl.name, value: sorted.filter((r) => r.plan && r.stageIdx === i).length, color: stageColor(i, plan0.slabs.length).solid }))
      ).filter((x) => x.value > 0)
    : [];

  const rows = sorted
    .map((r, i) => {
      const c = stageColor(r.stageIdx, r.plan?.slabs.length || 0);
      return `<tr><td>${i + 1}</td><td><b>${esc(r.name)}</b></td><td class="r"><b>${inr(r.sales)}</b></td>
        <td>${r.plan ? (r.stageIdx >= 0 ? `<span class="pill" style="background:${c.soft};color:${c.text};border:1px solid ${c.solid}">${esc(r.stageName)}</span>` : 'Not started') : '<span style="color:#94a3b8">No target</span>'}</td>
        <td class="r">${r.plan ? inr(r.incentive) : '—'}</td><td class="r">${r.invoiceCount}</td><td class="r">${r.piCount}</td>
        <td class="r">${inr(r.collected)}</td><td class="r">${inr(r.outstanding)}</td><td class="r">${r.leadsNew}</td><td class="r">${r.customersNew}</td></tr>`;
    })
    .join('');

  return `<div class="rp">
    ${header('Team Performance Report', `${sorted.length} salespeople`, inp.y, inp.m)}
    <div class="tiles">
      ${tile('Team sales', inr(total), `${inv} invoices`)}
      ${tile('Incentives earned', inr(inc), `${reached} of ${sorted.length} reached a stage`, '#047857', '#ecfdf5')}
      ${tile('Collected', inr(col), `Outstanding ${inr(out)}`)}
      ${tile('Top seller', esc(sorted[0]?.sales ? sorted[0].name : '—'), sorted[0]?.sales ? inr(sorted[0].sales) : '')}
      ${tile('Proforma Invoices', String(pis))}
      ${tile('New leads', String(leadsN))}
      ${tile('New customers', String(sorted.reduce((s, r) => s + r.customersNew, 0)))}
      ${tile('Avg sales / person', inr(sorted.length ? total / sorted.length : 0))}
    </div>
    <div class="box"><h4>Sales by salesperson (colour = stage reached)</h4>${vBars(
      sorted.map((r) => ({ label: r.name.split(' ')[0], value: r.sales, color: stageColor(r.stageIdx, r.plan?.slabs.length || 0).solid, sub: r.stageName || (r.plan ? 'Not started' : 'No target') })),
      PAGE_W - 86,
      190
    )}</div>
    <div class="row">
      <div class="box"><h4>Sales vs collected</h4>${groupedBars(sorted.slice(0, 8), w2, 170)}</div>
      <div class="box"><h4>${stageCounts.length ? 'Salespeople per stage' : 'Team sales, last 6 months'}</h4>${stageCounts.length ? vBars(stageCounts, w2, 170, (v) => String(v)) : vBars(trend, w2, 170)}</div>
    </div>
    ${stageCounts.length ? `<div class="box"><h4>Team sales, last 6 months</h4>${vBars(trend, PAGE_W - 86, 150)}</div>` : ''}
    <div class="box"><h4>Salesperson summary</h4>
      <table><thead><tr><th>#</th><th>Salesperson</th><th class="r">Sales</th><th>Stage</th><th class="r">Incentive</th><th class="r">Inv.</th><th class="r">PI</th><th class="r">Collected</th><th class="r">Outstanding</th><th class="r">Leads</th><th class="r">Cust.</th></tr></thead>
      <tbody>${rows}</tbody></table>
    </div>
    <div class="ft">Each salesperson's detailed page follows.</div>
  </div>`;
}

function groupedBars(rows: StaffMonth[], w: number, h: number): string {
  const max = Math.max(1, ...rows.flatMap((r) => [r.sales, r.collected]));
  const padB = 22;
  const step = (w - 10) / Math.max(1, rows.length);
  const bw = Math.min(18, step / 2 - 4);
  const bars = rows
    .map((r, i) => {
      const x = 5 + i * step + step / 2 - bw - 1;
      const h1 = ((h - padB - 14) * r.sales) / max;
      const h2 = ((h - padB - 14) * r.collected) / max;
      return `<rect x="${x}" y="${h - padB - h1}" width="${bw}" height="${h1}" rx="2" fill="#3949ab"/>
        <rect x="${x + bw + 2}" y="${h - padB - h2}" width="${bw}" height="${h2}" rx="2" fill="#10b981"/>
        <text x="${x + bw}" y="${h - padB + 12}" font-size="8.5" text-anchor="middle" fill="#475569">${esc(r.name.split(' ')[0].slice(0, 10))}</text>`;
    })
    .join('');
  const legend = `<rect x="${w - 120}" y="0" width="8" height="8" fill="#3949ab"/><text x="${w - 108}" y="8" font-size="8.5" fill="#475569">Sales</text>
    <rect x="${w - 70}" y="0" width="8" height="8" fill="#10b981"/><text x="${w - 58}" y="8" font-size="8.5" fill="#475569">Collected</text>`;
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="${h - padB}" x2="${w}" y2="${h - padB}" stroke="#e2e8f0"/>${legend}${bars}</svg>`;
}

/* name caches used while building one report */
let custNameCache = new Map<string, string>();
let leadNameCache = new Map<string, string>();

/* ───────────── render + save ───────────── */

export async function renderPage(html: string, extraCss = '', imageWaitMs = 5000): Promise<HTMLCanvasElement> {
  return (await renderPageWithBreaks(html, extraCss, imageWaitMs)).canvas;
}

/**
 * Renders one report page and also returns the places where a new A4 sheet may start without
 * cutting anything: the bottom edge of every full-width block or table row (charts are never split).
 */
async function renderPageWithBreaks(
  html: string,
  extraCss = '',
  imageWaitMs = 5000
): Promise<{ canvas: HTMLCanvasElement; breaks: number[]; cssHeight: number }> {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAGE_W}px;background:#fff;z-index:-1;pointer-events:none`;
  host.innerHTML = `<style>${CSS}${extraCss}</style>${html}`;
  document.body.appendChild(host);
  try {
    const node = host.querySelector('.rp') as HTMLElement;
    await Promise.race([
      Promise.all([...node.querySelectorAll('img')].map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => ((img.onload = () => r()), (img.onerror = () => r())))))),
      new Promise((r) => setTimeout(r, imageWaitMs)),
    ]);
    // a page that runs over gets extra room so the last line is never clipped (it continues on the next sheet)
    const height = node.scrollHeight > PAGE_H ? Math.ceil(node.scrollHeight) + 32 : PAGE_H;
    // safe sheet breaks: below full-width rows / blocks (side-by-side columns are never cut across)
    const breaks: number[] = [];
    if (height > PAGE_H) {
      const box = node.getBoundingClientRect();
      const minW = box.width * 0.85;
      node.querySelectorAll('tr, div, table, p, h1, h2, h3, h4, section, ul, li').forEach((el) => {
        if (el.closest('svg')) return;
        const r = el.getBoundingClientRect();
        if (r.width < minW || r.height <= 0) return;
        const bottom = Math.round(r.bottom - box.top);
        if (bottom > 0 && bottom < height) breaks.push(bottom);
      });
      breaks.sort((a, b) => a - b);
    }
    const canvas = await toCanvas(node, {
      width: PAGE_W,
      height,
      canvasWidth: PAGE_W,
      canvasHeight: height,
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      style: { margin: '0' },
      imagePlaceholder: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    });
    return { canvas, breaks, cssHeight: height };
  } finally {
    host.remove();
  }
}

export function buildReportPages(inp: ReportInput): { pages: string[]; staff: StaffMonth[] } {
  custNameCache = new Map(inp.customers.map((c) => [c.id, c.company || c.name]));
  leadNameCache = new Map(inp.leads.map((l) => [l.id, l.company || l.name]));
  const staffByDoc = new Map<string, string>();
  inp.orders.forEach((o) => o.type === 'invoice' && staffByDoc.set(docLabel(o), o.staff_name || ''));
  const ctx = { custName: custNameCache, leadName: leadNameCache, staffByDoc };
  const staff = inp.staffNames.map((n) => staffMonth(n, inp, ctx));
  const ordered = [...staff].sort((a, b) => b.sales - a.sales);
  const pages = [...(inp.team ? [teamPage(staff, inp)] : []), ...ordered.map((s) => staffPage(s, inp))];
  return { pages, staff };
}

/**
 * Where to end a sheet, read from the rendered image itself (the on-screen layout can drift a few
 * pixels from the image on long pages): scanning up from the sheet end, the first table-row border
 * line, else the first blank gap of a few pixel rows. Returns null when nothing safe is found.
 */
export function findSafeCut(ctx: CanvasRenderingContext2D, width: number, yMin: number, yMax: number): number | null {
  if (yMax - yMin < 8) return null;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, yMin, width, yMax - yMin).data;
  } catch {
    return null; // canvas not readable (should not happen: images are inlined)
  }
  const rowInfo = (r: number) => {
    let dark = 0;
    let light = 0;
    const base = r * width * 4;
    for (let x = 0; x < width; x += 2) {
      const i = base + x * 4;
      const lum = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
      if (lum < 175) dark++;
      else if (lum < 246) light++;
    }
    return { dark, light, n: Math.ceil(width / 2) };
  };
  let blankRun = 0;
  let firstBlank: number | null = null;
  for (let r = yMax - yMin - 1; r >= 0; r--) {
    const { dark, light, n } = rowInfo(r);
    // a table row border: a long light-grey line with no text on it -> cut just below it
    if (dark === 0 && light > n * 0.55) return yMin + r + 1;
    if (dark === 0) {
      blankRun++;
      if (blankRun >= 6 && firstBlank === null) firstBlank = yMin + r + blankRun - 1;
    } else blankRun = 0;
  }
  return firstBlank;
}

/** Renders HTML pages (class "rp") and saves them as one A4 PDF. Tall pages continue on the next sheet. */
export async function savePagesAsPdf(
  pages: string[],
  fileName: string,
  opts: { onProgress?: (done: number, total: number) => void; extraCss?: string; imageWaitMs?: number } = {}
) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const TOP_MARGIN_PT = 28; // continuation sheets start a little below the edge, like a real page
  let first = true;
  for (let i = 0; i < pages.length; i++) {
    opts.onProgress?.(i, pages.length);
    const { canvas, breaks, cssHeight } = await renderPageWithBreaks(pages[i], opts.extraCss, opts.imageWaitMs);
    const pxPerPt = canvas.width / pageW;
    const sheetPx = Math.floor(pageH * pxPerPt);
    const marginPx = Math.round(TOP_MARGIN_PT * pxPerPt);
    const cut = breaks.map((b) => Math.round(b * (canvas.height / cssHeight)));
    const pixels = canvas.getContext('2d', { willReadFrequently: true });
    let y = 0;
    let sheet = 0;
    while (y < canvas.height) {
      const room = sheet === 0 ? sheetPx : sheetPx - marginPx;
      let end = Math.min(y + room, canvas.height);
      if (end < canvas.height) {
        // end the sheet below a row border / in a blank gap (read from the image), never through a row or chart
        const lowest = y + Math.round(room * 0.55);
        const safe = pixels ? findSafeCut(pixels, canvas.width, lowest, end) : null;
        if (safe) end = safe;
        else {
          const fit = cut.filter((b) => b > lowest && b <= y + room);
          if (fit.length) end = fit[fit.length - 1];
        }
      }
      const h = end - y;
      if (sheet > 0 && end >= canvas.height && h < canvas.width * 0.06) break; // only empty space left
      const part = document.createElement('canvas');
      part.width = canvas.width;
      part.height = h;
      const ctx = part.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, part.width, h);
      ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (!first) pdf.addPage();
      first = false;
      const top = sheet === 0 ? 0 : TOP_MARGIN_PT;
      pdf.addImage(part.toDataURL('image/jpeg', 0.9), 'JPEG', 0, top, pageW, h / pxPerPt);
      y = end;
      sheet++;
    }
  }
  opts.onProgress?.(pages.length, pages.length);
  pdf.setProperties({ title: fileName });
  pdf.save(`${fileName.replace(/[^\w.-]+/g, '_')}.pdf`);
}

export async function downloadPerformanceReport(inp: ReportInput, fileName: string) {
  const { pages } = buildReportPages(inp);
  await savePagesAsPdf(pages, fileName, { onProgress: inp.onProgress });
}