/**
 * Monthly Expense Report (PDF) — "Travelling Expenses Statement", like the sheet the team already uses,
 * plus summary tiles and graphs, then the bill photos (8 per page, labelled with the expense ID).
 * One statement per person; "All staff" adds a team summary page first.
 */
import type { Expense, ExpensePayment } from '../../types/crm';
import { staffBalance } from '../../services/expensePaymentsService';
import { esc, header, inr, savePagesAsPdf, tile, vBars } from '../dashboard/performanceReport';

export interface ExpenseReportInput {
  expenses: Expense[];
  staffNames: string[];
  y: number;
  m: number;
  /** 'all' = every claim, 'approved' = approved only */
  status: 'all' | 'approved';
  includeBills: boolean;
  /** company → staff payments (advances / settlements) for the balance section */
  payments?: ExpensePayment[];
  onProgress?: (done: number, total: number) => void;
}

/** "Advance with staff ₹500" / "Company to pay ₹1,200" / "Settled" */
const balanceText = (v: number) => (v < -0.5 ? `Company to pay ${inr(-v)}` : v > 0.5 ? `Advance with staff ${inr(v)}` : 'Settled');
const balanceColor = (v: number) => (v < -0.5 ? '#b91c1c' : v > 0.5 ? '#047857' : '#475569');

const PAGE_W = 794;
const ROWS_PER_PAGE = 22;
const ROWS_FIRST_PAGE = 10;
const BILLS_PER_PAGE = 8;
const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const CAT_COLORS: Record<string, string> = {
  travel: '#3949ab',
  food: '#f59e0b',
  hotel: '#10b981',
  advance: '#ef4444',
  other: '#8b5cf6',
};
const catColor = (c: string, i = 0) => CAT_COLORS[c.trim().toLowerCase()] || `hsl(${(i * 67 + 190) % 360} 60% 52%)`;

const norm = (s?: string | null) => String(s || '').trim().toLowerCase();
const d = (s?: string | null) => new Date(`${String(s || '').slice(0, 10)}T00:00:00`);
const ddmmyyyy = (s?: string | null) => {
  const x = d(s);
  return Number.isNaN(x.getTime()) ? '' : `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}/${x.getFullYear()}`;
};
const isImage = (url: string) => /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(url);
const bills = (e: Expense) => {
  const list = (Array.isArray(e.attachments) ? e.attachments : []).map((a) => a.url).filter(Boolean);
  if (!list.length && e.receipt_url) list.push(e.receipt_url);
  return [...new Set(list)];
};
const approvedOf = (e: Expense) => (e.status === 'Approved' ? Number(e.approved_amount ?? e.amount ?? 0) || Number(e.amount || 0) : 0);
const what = (e: Expense) => (e.head || e.note || '').trim();

export const EXTRA_CSS = `
.rp .st{display:inline-block;padding:1px 6px;border-radius:4px;font-size:8.5px;font-weight:700}
.rp .st.Approved{background:#d1fae5;color:#047857}.rp .st.Pending{background:#fef3c7;color:#b45309}.rp .st.Rejected{background:#fee2e2;color:#b91c1c}
.rp .bill{color:#3949ab;font-weight:600}.rp .cash{color:#94a3b8}
.rp .ttl td{font-weight:800;background:#f8fafc;border-top:2px solid #cbd5e1}
.rp .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rp .bcell{border:1px solid #e2e8f0;border-radius:8px;padding:6px;height:236px;display:flex;flex-direction:column}
.rp .bcell .cap{font-size:9px;color:#475569;display:flex;justify-content:space-between;margin-bottom:4px}
.rp .bcell .cap b{color:#0f172a}
.rp .bcell .im{flex:1;display:flex;align-items:center;justify-content:center;background:#f8fafc;border-radius:4px;overflow:hidden}
.rp .bcell img{max-width:100%;max-height:196px;object-fit:contain}
.rp .bcell .file{font-size:9px;color:#3949ab;word-break:break-all;padding:8px;text-align:center}
.rp .sign{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:26px;font-size:9.5px;color:#475569;text-align:center}
.rp .sign div{border-top:1px solid #94a3b8;padding-top:4px}
.rp .legend{display:flex;flex-direction:column;gap:5px;font-size:10px}
.rp .legend span.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
`;

/* donut chart (SVG) */
function donut(rows: { label: string; value: number; color: string }[], size = 150): string {
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const r = size / 2 - 8;
  const cx = size / 2;
  const cy = size / 2;
  let a0 = -Math.PI / 2;
  const arcs = rows
    .filter((x) => x.value > 0)
    .map((x) => {
      const frac = x.value / total;
      const a1 = a0 + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
      const path =
        frac >= 0.9999
          ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${x.color}" stroke-width="26"/>`
          : `<path d="M${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)}" fill="none" stroke="${x.color}" stroke-width="26"/>`;
      a0 = a1;
      return path;
    })
    .join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">${arcs}
    <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="9" fill="#64748b">Total</text>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="12" font-weight="800" fill="#0f172a">${esc(inr(total))}</text></svg>`;
}

interface PersonData {
  name: string;
  rows: Expense[];
  claimed: number;
  approved: number;
  pending: number;
  rejected: number;
  withBill: number;
  cash: number;
  cats: { label: string; value: number; color: string; count: number }[];
  daily: number[];
  /** balance before the month, company payments and claims in the month, balance at month end */
  opening: number;
  receivedMonth: number;
  claimsMonth: number;
  closing: number;
  monthPayments: ExpensePayment[];
}

function personData(name: string, inp: ExpenseReportInput): PersonData {
  const rows = inp.expenses
    .filter((e) => norm(e.staff_name) === norm(name))
    .filter((e) => {
      const x = d(e.date);
      return x.getFullYear() === inp.y && x.getMonth() === inp.m;
    })
    .filter((e) => (inp.status === 'approved' ? e.status === 'Approved' : true))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || (Number(b.expense_number) || 0) - (Number(a.expense_number) || 0));
  const catMap = new Map<string, { value: number; count: number }>();
  rows.forEach((e) => {
    const k = (e.category || 'Other').trim();
    const c = catMap.get(k) || { value: 0, count: 0 };
    c.value += Number(e.amount || 0);
    c.count += 1;
    catMap.set(k, c);
  });
  const daysIn = new Date(inp.y, inp.m + 1, 0).getDate();
  const daily = Array.from({ length: daysIn }, () => 0);
  rows.forEach((e) => {
    daily[d(e.date).getDate() - 1] += Number(e.amount || 0);
  });
  const pays = inp.payments || [];
  const start = `${inp.y}-${String(inp.m + 1).padStart(2, '0')}-01`;
  const nx = new Date(inp.y, inp.m + 1, 1);
  const end = `${nx.getFullYear()}-${String(nx.getMonth() + 1).padStart(2, '0')}-01`;
  const opening = staffBalance(name, inp.expenses, pays, start).balance;
  const month = staffBalance(name, inp.expenses, pays, end, start);
  return {
    opening,
    receivedMonth: month.received,
    claimsMonth: month.expenses,
    closing: opening + month.balance,
    monthPayments: pays
      .filter((x) => norm(x.staff_name) === norm(name) && x.date >= start && x.date < end)
      .sort((a, b) => a.date.localeCompare(b.date)),
    name,
    rows,
    claimed: rows.reduce((s, e) => s + Number(e.amount || 0), 0),
    approved: rows.reduce((s, e) => s + approvedOf(e), 0),
    pending: rows.filter((e) => e.status === 'Pending').reduce((s, e) => s + Number(e.amount || 0), 0),
    rejected: rows.filter((e) => e.status === 'Rejected').reduce((s, e) => s + Number(e.amount || 0), 0),
    withBill: rows.filter((e) => bills(e).length).length,
    cash: rows.filter((e) => !bills(e).length).length,
    cats: [...catMap.entries()]
      .sort((a, b) => b[1].value - a[1].value)
      .map(([label, v], i) => ({ label, value: v.value, count: v.count, color: catColor(label, i) })),
    daily,
  };
}

const table = (rows: Expense[], withTotal: PersonData | null) => `
  <table><thead><tr><th>Date</th><th>ID</th><th>Category</th><th>Expense For</th><th>Bill</th><th>Status</th><th class="r">Claimed</th><th class="r">Approved</th></tr></thead>
  <tbody>${rows
    .map((e) => {
      const b = bills(e);
      return `<tr><td>${ddmmyyyy(e.date)}</td><td>${esc(e.expense_number)}</td>
        <td><span style="color:${catColor(e.category || 'Other')};font-weight:700">${esc(e.category || 'Other')}</span></td>
        <td>${esc(what(e))}</td>
        <td>${b.length ? `<span class="bill">Bill${b.length > 1 ? ` ×${b.length}` : ''}</span>` : '<span class="cash">Cash</span>'}</td>
        <td><span class="st ${esc(e.status)}">${esc(e.status)}</span></td>
        <td class="r">${inr(Number(e.amount || 0))}</td><td class="r">${e.status === 'Approved' ? inr(approvedOf(e)) : '—'}</td></tr>`;
    })
    .join('')}
  ${withTotal ? `<tr class="ttl"><td colspan="6">TOTAL EXPENSE (${withTotal.rows.length} claims)</td><td class="r">${inr(withTotal.claimed)}</td><td class="r">${inr(withTotal.approved)}</td></tr>` : ''}
  </tbody></table>`;

function personPages(p: PersonData, inp: ExpenseReportInput): string[] {
  const pages: string[] = [];
  const sub = `Name: ${p.name} · Month: ${FULL[inp.m].slice(0, 3)}-${String(inp.y).slice(2)}${inp.status === 'approved' ? ' · Approved claims only' : ''}`;
  const topCat = p.cats[0];
  const dailyRows = p.daily.map((v, i) => ({ label: String(i + 1), value: v, color: '#5c6bc0' }));
  const first = p.rows.slice(0, ROWS_FIRST_PAGE);
  const rest = p.rows.slice(first.length);

  pages.push(`<div class="rp">
    ${header('Travelling Expenses Statement', sub, inp.y, inp.m)}
    <div class="tiles">
      ${tile('Total claimed', inr(p.claimed), `${p.rows.length} claims`)}
      ${tile('Approved', inr(p.approved), '', '#047857', '#ecfdf5')}
      ${tile('Pending', inr(p.pending), '', '#b45309', '#fffbeb')}
      ${tile('Rejected', inr(p.rejected), '', '#b91c1c', '#fef2f2')}
      ${tile('With bill', String(p.withBill), `${p.cash} cash / no bill`)}
      ${tile('Biggest category', esc(topCat ? topCat.label : '—'), topCat ? `${inr(topCat.value)} · ${Math.round((topCat.value / (p.claimed || 1)) * 100)}%` : '')}
      ${tile('Days with expenses', String(p.daily.filter((v) => v > 0).length), `of ${p.daily.length}`)}
      ${tile('Average per claim', inr(p.rows.length ? p.claimed / p.rows.length : 0))}
    </div>
    ${balanceStrip(p)}
    <div class="row">
      <div class="box"><h4>By category</h4>
        <div style="display:flex;align-items:center;gap:14px">${donut(p.cats)}
          <div class="legend">${p.cats
            .map((c) => `<div><span class="sw" style="background:${c.color}"></span><b>${esc(c.label)}</b> ${inr(c.value)} <span style="color:#94a3b8">(${c.count})</span></div>`)
            .join('') || '<div class="empty">No expenses</div>'}</div></div>
      </div>
      <div class="box"><h4>Claim status</h4>${vBars(
        [
          { label: 'Approved', value: p.approved, color: '#10b981' },
          { label: 'Pending', value: p.pending, color: '#f59e0b' },
          { label: 'Rejected', value: p.rejected, color: '#ef4444' },
        ],
        300,
        150
      )}</div>
    </div>
    <div class="box"><h4>Day-wise spend (${FULL[inp.m]})</h4>${vBars(dailyRows, PAGE_W - 86, 140, (v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : String(Math.round(v))))}</div>
    <div class="box"><h4>Expenses ${rest.length ? `(1–${first.length} of ${p.rows.length})` : `(${p.rows.length})`}</h4>
      ${p.rows.length ? table(first, rest.length ? null : p) : '<div class="empty">No expenses in this month</div>'}
      ${rest.length ? '' : paymentsTable(p) + signBlock()}
    </div>
  </div>`);

  for (let i = 0; i < rest.length; i += ROWS_PER_PAGE) {
    const chunk = rest.slice(i, i + ROWS_PER_PAGE);
    const last = i + ROWS_PER_PAGE >= rest.length;
    pages.push(`<div class="rp">
      ${header('Travelling Expenses Statement', sub, inp.y, inp.m)}
      <div class="box"><h4>Expenses (${first.length + i + 1}–${first.length + i + chunk.length} of ${p.rows.length})</h4>
        ${table(chunk, last ? p : null)}
        ${last ? paymentsTable(p) + signBlock() : ''}
      </div>
    </div>`);
  }

  if (inp.includeBills) {
    const withBills = p.rows.flatMap((e) => bills(e).map((url, k, arr) => ({ e, url, k, n: arr.length })));
    for (let i = 0; i < withBills.length; i += BILLS_PER_PAGE) {
      const chunk = withBills.slice(i, i + BILLS_PER_PAGE);
      pages.push(`<div class="rp">
        ${header('Bills', `${p.name} · ${FULL[inp.m]} ${inp.y} · ${i + 1}–${i + chunk.length} of ${withBills.length}`, inp.y, inp.m)}
        <div class="grid">${chunk
          .map(
            ({ e, url, k, n }) => `<div class="bcell"><div class="cap"><span><b>ID : ${esc(e.expense_number)}</b>${n > 1 ? ` (${k + 1}/${n})` : ''} · ${ddmmyyyy(e.date)}</span><span>${esc(e.category || '')} · <b>${inr(Number(e.amount || 0))}</b></span></div>
            <div class="im">${isImage(url) ? `<img src="${esc(url)}" crossorigin="anonymous"/>` : `<div class="file">📄 ${esc(decodeURIComponent(url.split('/').pop() || 'file'))}<br/>(open in MyTeams to view)</div>`}</div></div>`
          )
          .join('')}</div>
      </div>`);
    }
  }
  return pages;
}

/** Opening balance + received from company − claims = closing balance */
const balCell = (label: string, value: string, sub = '', color = '#0f172a', big = false) =>
  `<div><div style="font-size:8.5px;color:#64748b;font-weight:700;text-transform:uppercase">${label}</div><div style="font-size:${big ? 14 : 13}px;font-weight:${big ? 900 : 800};color:${color}">${value}</div>${sub ? `<div style="font-size:8.5px;color:#94a3b8">${sub}</div>` : ''}</div>`;

const balanceStrip = (p: PersonData) => `<div class="box"><h4>Advance &amp; settlement with company</h4>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:center">
    ${balCell('Opening balance', esc(balanceText(p.opening)), 'before this month', balanceColor(p.opening))}
    ${balCell('+ Received from company', inr(p.receivedMonth), `${p.monthPayments.length} payment${p.monthPayments.length === 1 ? '' : 's'}`)}
    ${balCell('− Claims this month', inr(p.claimsMonth), 'approved + pending')}
    ${balCell('= Closing balance', esc(balanceText(p.closing)), 'end of month', balanceColor(p.closing), true)}
  </div></div>`;

const paymentsTable = (p: PersonData) =>
  p.monthPayments.length
    ? `<h4 style="margin:14px 0 6px">Payments received from company (${p.monthPayments.length})</h4>
      <table><thead><tr><th>Date</th><th>Type</th><th>Mode</th><th>Reference / Note</th><th class="r">Amount</th></tr></thead><tbody>
      ${p.monthPayments
        .map(
          (x) =>
            `<tr><td>${ddmmyyyy(x.date)}</td><td>${esc(x.type)}</td><td>${esc(x.mode)}</td><td>${esc([x.reference, x.note].filter(Boolean).join(' · '))}</td><td class="r">${inr(Number(x.amount || 0))}</td></tr>`
        )
        .join('')}
      <tr class="ttl"><td colspan="4">TOTAL RECEIVED</td><td class="r">${inr(p.receivedMonth)}</td></tr></tbody></table>`
    : '';

const signBlock = () => `<div class="sign"><div>Prepared by</div><div>Checked by</div><div>Approved by</div></div>`;

function teamPage(people: PersonData[], inp: ExpenseReportInput): string {
  const sorted = [...people].sort((a, b) => b.claimed - a.claimed);
  const claimed = sorted.reduce((s, p) => s + p.claimed, 0);
  const approved = sorted.reduce((s, p) => s + p.approved, 0);
  const pending = sorted.reduce((s, p) => s + p.pending, 0);
  const rejected = sorted.reduce((s, p) => s + p.rejected, 0);
  const catMap = new Map<string, number>();
  sorted.forEach((p) => p.cats.forEach((c) => catMap.set(c.label, (catMap.get(c.label) || 0) + c.value)));
  const cats = [...catMap.entries()].sort((a, b) => b[1] - a[1]).map(([label, value], i) => ({ label, value, color: catColor(label, i) }));
  const allCatNames = cats.map((c) => c.label);
  return `<div class="rp">
    ${header('Team Expense Report', `${sorted.length} people${inp.status === 'approved' ? ' · Approved claims only' : ''}`, inp.y, inp.m)}
    <div class="tiles">
      ${tile('Total claimed', inr(claimed), `${sorted.reduce((s, p) => s + p.rows.length, 0)} claims`)}
      ${tile('Approved', inr(approved), '', '#047857', '#ecfdf5')}
      ${tile('Pending', inr(pending), '', '#b45309', '#fffbeb')}
      ${tile('Rejected', inr(rejected), '', '#b91c1c', '#fef2f2')}
      ${tile('Received from company', inr(sorted.reduce((s, p) => s + p.receivedMonth, 0)), 'this month')}
      ${tile('Advance with staff', inr(sorted.reduce((s, p) => s + Math.max(0, p.closing), 0)), 'at month end', '#047857', '#ecfdf5')}
      ${tile('Company to pay', inr(sorted.reduce((s, p) => s + Math.max(0, -p.closing), 0)), 'at month end', '#b91c1c', '#fef2f2')}
      ${tile('Net balance', esc(balanceText(sorted.reduce((s, p) => s + p.closing, 0))), '', balanceColor(sorted.reduce((s, p) => s + p.closing, 0)))}
    </div>
    <div class="box"><h4>Advance &amp; settlement by person</h4>
      <table><thead><tr><th>Person</th><th class="r">Opening</th><th class="r">+ Received</th><th class="r">− Claims</th><th class="r">Closing balance</th></tr></thead>
      <tbody>${sorted
        .map(
          (p) => `<tr><td><b>${esc(p.name)}</b></td><td class="r" style="color:${balanceColor(p.opening)}">${esc(balanceText(p.opening))}</td>
            <td class="r">${inr(p.receivedMonth)}</td><td class="r">${inr(p.claimsMonth)}</td>
            <td class="r" style="font-weight:800;color:${balanceColor(p.closing)}">${esc(balanceText(p.closing))}</td></tr>`
        )
        .join('')}</tbody></table>
    </div>
    <div class="row">
      <div class="box"><h4>By category</h4><div style="display:flex;align-items:center;gap:14px">${donut(cats)}
        <div class="legend">${cats.map((c) => `<div><span class="sw" style="background:${c.color}"></span><b>${esc(c.label)}</b> ${inr(c.value)}</div>`).join('')}</div></div></div>
      <div class="box"><h4>Claimed by person</h4>${vBars(
        sorted.map((p) => ({ label: p.name.split(' ')[0], value: p.claimed, color: '#5c6bc0' })),
        300,
        170
      )}</div>
    </div>
    <div class="box"><h4>Person × category</h4>
      <table><thead><tr><th>Person</th>${allCatNames.map((c) => `<th class="r">${esc(c)}</th>`).join('')}<th class="r">Claimed</th><th class="r">Approved</th><th class="r">Pending</th><th class="r">Claims</th></tr></thead>
      <tbody>${sorted
        .map(
          (p) => `<tr><td><b>${esc(p.name)}</b></td>${allCatNames
            .map((c) => `<td class="r">${(() => { const v = p.cats.find((x) => x.label === c)?.value || 0; return v ? inr(v) : '—'; })()}</td>`)
            .join('')}<td class="r"><b>${inr(p.claimed)}</b></td><td class="r">${inr(p.approved)}</td><td class="r">${inr(p.pending)}</td><td class="r">${p.rows.length}</td></tr>`
        )
        .join('')}
      <tr class="ttl"><td>TOTAL</td>${allCatNames.map((c) => `<td class="r">${inr(catMap.get(c) || 0)}</td>`).join('')}<td class="r">${inr(claimed)}</td><td class="r">${inr(approved)}</td><td class="r">${inr(pending)}</td><td class="r">${sorted.reduce((s, p) => s + p.rows.length, 0)}</td></tr>
      </tbody></table>
    </div>
    <div class="ft">Each person's statement and bills follow.</div>
  </div>`;
}

export function buildExpensePages(inp: ExpenseReportInput) {
  const people = inp.staffNames.map((n) => personData(n, inp)).filter((p) => p.rows.length || p.receivedMonth || Math.abs(p.opening) > 0.5 || inp.staffNames.length === 1);
  const pages = [...(inp.staffNames.length > 1 ? [teamPage(people, inp)] : []), ...people.flatMap((p) => personPages(p, inp))];
  return { pages, people };
}

export async function downloadExpenseReport(inp: ExpenseReportInput, fileName: string) {
  const { pages, people } = buildExpensePages(inp);
  if (!people.some((p) => p.rows.length || p.receivedMonth)) throw new Error(`No expenses found for ${FULL[inp.m]} ${inp.y}.`);
  await savePagesAsPdf(pages, fileName, { onProgress: inp.onProgress, extraCss: EXTRA_CSS, imageWaitMs: 12000 });
}
