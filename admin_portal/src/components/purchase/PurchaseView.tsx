import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Ban,
  Building2,
  Calendar,
  Check,
  CreditCard,
  Download,
  Edit2,
  Eye,
  FileText,
  Info,
  Package,
  PackageMinus,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShoppingCart,
  Trash2,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import type { Customer, InventoryItem, Lead, PurchaseActions, PurchaseBill, PurchaseSection, StockAdjustment, StockAdjustmentType, StockTransfer, Vendor, VendorPayment, Warehouse, WarehouseStockMap } from '../../types/crm';
import { adjLabel, netStock, purchaseService, purLabel, venLabel, type StockSummary } from '../../services/purchaseService';
import { warehouseService } from '../../services/warehouseService';
import { WarehousesTab } from './WarehousesTab';
import { InventoryDetailModal } from '../sales/InventoryDetailModal';
import { confirmDialog } from '../common/confirmDialog';
import { TotalsStrip } from '../common/TotalsStrip';
import { fmtDate, fmtINR, round2 } from '../sales/salesUtils';
import { ADJ_META, PAY_META, RowMenu } from './purchaseUi';
import { VendorFormModal } from './VendorFormModal';
import { PurchaseBillFormModal } from './PurchaseBillFormModal';
import { VendorPaymentModal } from './VendorPaymentModal';
import { StockAdjustmentModal } from './StockAdjustmentModal';
import { BillDetailModal, BillStatusPill, VendorDetailModal, billStatusKey } from './PurchaseDetailModals';

type SubTab = 'vendors' | 'bills' | 'payments' | 'stock' | 'inventory' | 'warehouses';
type DatePreset = 'all' | 'this_month' | 'last_month' | 'this_year' | 'custom';

interface PurchaseViewProps {
  inventory: InventoryItem[];
  customers: Customer[];
  leads: Lead[];
  staffList: string[];
  currentUserName: string;
  /** Settings → Roles → Purchase: Add / Edit / Delete of each part (Vendors, Purchase Bills, Vendor Payments, Stock Out) */
  perm: Record<PurchaseSection, PurchaseActions>;
  /** inventory stock changed (bill / stock entry saved) → reload products */
  onStockChanged: () => void;
  /** Inventory tab → "Add Product" */
  onAddProduct?: () => void;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  /** flag `multi_warehouse`: Warehouses tab, and a warehouse on purchase bills and stock entries */
  multiWarehouse?: boolean;
  /** Settings → Roles → Warehouses: what this user may do in the Warehouses tab */
  warehouseAccess?: { view: boolean; add: boolean; edit: boolean; delete: boolean };
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function presetRange(p: DatePreset, from: string, to: string): [string, string] | null {
  const n = new Date();
  if (p === 'this_month') return [ymd(new Date(n.getFullYear(), n.getMonth(), 1)), ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0))];
  if (p === 'last_month') return [ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)), ymd(new Date(n.getFullYear(), n.getMonth(), 0))];
  if (p === 'this_year') return [`${n.getFullYear()}-01-01`, `${n.getFullYear()}-12-31`];
  if (p === 'custom' && (from || to)) return [from || '0000-01-01', to || '9999-12-31'];
  return null;
}

const PAGE_SIZES = [10, 25, 50, 100];

export const PurchaseView: React.FC<PurchaseViewProps> = ({ inventory, customers, leads, staffList, currentUserName, perm, onStockChanged, onAddProduct, notify, multiWarehouse = false, warehouseAccess }) => {
  const whAccess = warehouseAccess || { view: perm.inventory.view, add: perm.inventory.add, edit: perm.inventory.add, delete: perm.inventory.add };
  const showWarehouses = multiWarehouse && whAccess.view;
  // only the parts this role may open are shown; start on the first of them (Purchase Bills when allowed)
  const ORDER: PurchaseSection[] = ['vendors', 'bills', 'payments', 'stock', 'inventory'];
  const visibleTabs = ORDER.filter((t) => perm[t].view);
  const [tab, setTab] = useState<SubTab>(() => {
    let want = '';
    try {
      want = sessionStorage.getItem('mt-purchase-tab') || ''; // e.g. the dashboard's "Inventory" link
      sessionStorage.removeItem('mt-purchase-tab');
    } catch {
      /* ignore */
    }
    if (want === 'warehouses' && showWarehouses) return 'warehouses';
    const w = ORDER.find((t) => t === want);
    if (w && perm[w].view) return w;
    if (perm.bills.view) return 'bills';
    return visibleTabs[0] || (showWarehouses ? 'warehouses' : 'bills');
  });
  useEffect(() => {
    if (tab === 'warehouses') {
      if (!showWarehouses && visibleTabs.length) setTab(visibleTabs[0]);
      return;
    }
    if (!perm[tab as PurchaseSection].view) {
      if (visibleTabs.length) setTab(visibleTabs[0]);
      else if (showWarehouses) setTab('warehouses');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perm, tab, showWarehouses]);
  // warehouses (flag `multi_warehouse`): the list, stock of every product in each, and the transfers
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [whStock, setWhStock] = useState<WarehouseStockMap>({});
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const needsDocs = perm.vendors.view || perm.bills.view || perm.payments.view;
  const [summary, setSummary] = useState<Record<string, StockSummary>>({});
  const [productDetail, setProductDetail] = useState<InventoryItem | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [bills, setBills] = useState<PurchaseBill[]>([]);
  const [payments, setPayments] = useState<VendorPayment[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [preset, setPreset] = useState<DatePreset>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  // dialogs
  const [vendorForm, setVendorForm] = useState<{ vendor: Vendor | null } | null>(null);
  const [vendorDetail, setVendorDetail] = useState<Vendor | null>(null);
  const [billForm, setBillForm] = useState<{ bill: PurchaseBill | null; vendorId?: string } | null>(null);
  const [billDetailId, setBillDetailId] = useState<string | null>(null);
  const [payForm, setPayForm] = useState<{ payment: VendorPayment | null; billId?: string } | null>(null);
  const [adjForm, setAdjForm] = useState<{ entry: StockAdjustment | null; type?: StockAdjustmentType } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // load only what this role may see
      const [v, b, p, a, s] = await Promise.all([
        needsDocs ? purchaseService.fetchVendors() : Promise.resolve([] as Vendor[]),
        needsDocs ? purchaseService.fetchBills() : Promise.resolve([] as PurchaseBill[]),
        needsDocs ? purchaseService.fetchPayments() : Promise.resolve([] as VendorPayment[]),
        perm.stock.view ? purchaseService.fetchAdjustments() : Promise.resolve([] as StockAdjustment[]),
        perm.inventory.view ? purchaseService.fetchStockSummary().catch(() => ({} as Record<string, StockSummary>)) : Promise.resolve({} as Record<string, StockSummary>),
      ]);
      if (multiWarehouse) {
        const [w, ws, tr] = await Promise.all([
          warehouseService.fetchWarehouses(),
          warehouseService.fetchStock().catch(() => ({} as WarehouseStockMap)),
          warehouseService.fetchTransfers().catch(() => [] as StockTransfer[]),
        ]);
        setWarehouses(w);
        setWhStock(ws);
        setTransfers(tr);
      }
      setSummary(s);
      setVendors(v);
      setBills(b);
      setPayments(p);
      setAdjustments(a);
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsDocs, perm.stock.view, perm.inventory.view, multiWarehouse]);
  useEffect(() => {
    load();
  }, [load]);

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const billMap = useMemo(() => new Map(bills.map((b) => [b.id, b])), [bills]);
  const vName = (id?: string | null) => {
    const v = id ? vendorMap.get(id) : undefined;
    return v ? v.company || v.name : '';
  };

  const run = async (fn: () => Promise<void>, ok: string, stock = false) => {
    try {
      await fn();
      notify('success', ok);
      await load();
      if (stock) onStockChanged();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  };

  /* ── actions ── */
  const cancelBill = async (b: PurchaseBill) => {
    if (b.paid_amount > 0) return notify('error', 'This bill has payments. Delete its payments first, then cancel it.');
    if (!(await confirmDialog(`Cancel purchase bill ${purLabel(b)}? Its quantity will be taken out of stock.`, { title: 'Cancel Bill', confirmText: 'Cancel Bill' }))) return;
    run(() => purchaseService.setBillStatus(b.id, 'cancelled'), `${purLabel(b)} cancelled.`, true);
  };
  const reopenBill = async (b: PurchaseBill) => {
    if (!(await confirmDialog(`Re-open purchase bill ${purLabel(b)}? Its quantity will be added to stock again.`, { title: 'Re-Open', confirmText: 'Re-Open', danger: false }))) return;
    run(() => purchaseService.setBillStatus(b.id, 'open'), `${purLabel(b)} re-opened.`, true);
  };
  const deleteBill = async (b: PurchaseBill) => {
    if (!(await confirmDialog(`Delete purchase bill ${purLabel(b)} permanently? This cannot be undone.`, { title: 'Delete Bill', confirmText: 'Delete' }))) return;
    setBillDetailId(null);
    run(() => purchaseService.deleteBill(b.id), `${purLabel(b)} deleted.`, true);
  };
  const deletePayment = async (p: VendorPayment) => {
    const b = billMap.get(p.bill_id);
    if (!(await confirmDialog(`Delete the payment of ₹${fmtINR(p.amount)}${b ? ` on ${purLabel(b)}` : ''}?`, { title: 'Delete Payment', confirmText: 'Delete' }))) return;
    run(() => purchaseService.deletePayment(p.id), 'Payment deleted.');
  };
  const toggleVendor = async (v: Vendor) => {
    const next = v.status === 'Active' ? 'Inactive' : 'Active';
    if (!(await confirmDialog(`Mark ${v.company || v.name} as ${next}?`, { title: `Mark ${next}`, confirmText: `Mark ${next}`, danger: next === 'Inactive' }))) return;
    run(async () => {
      await purchaseService.saveVendor({ ...v, status: next }, v.id);
    }, `Vendor marked ${next}.`);
  };
  const deleteVendor = async (v: Vendor) => {
    if (!(await confirmDialog(`Delete vendor ${v.company || v.name} permanently? This cannot be undone.`, { title: 'Delete Vendor', confirmText: 'Delete' }))) return;
    setVendorDetail(null);
    run(() => purchaseService.deleteVendor(v.id), 'Vendor deleted.');
  };
  const deleteAdj = async (a: StockAdjustment) => {
    if (!(await confirmDialog(`Delete stock entry ${adjLabel(a)}? Stock will be recalculated without it.`, { title: 'Delete Entry', confirmText: 'Delete' }))) return;
    run(() => purchaseService.deleteAdjustment(a.id), `${adjLabel(a)} deleted.`, true);
  };

  /* ── filtering ── */
  const range = presetRange(preset, from, to);
  const inRange = (d?: string | null) => !range || (!!d && d.slice(0, 10) >= range[0] && d.slice(0, 10) <= range[1]);
  const q = search.trim().toLowerCase();
  const has = (...vals: unknown[]) => !q || vals.filter(Boolean).some((v) => String(v).toLowerCase().includes(q));

  const vendorRows = vendors.filter((v) => has(venLabel(v), v.name, v.company, v.phone, v.gstin, v.city));
  const vendorStats = useMemo(() => {
    const m = new Map<string, { billed: number; paid: number; count: number }>();
    bills
      .filter((b) => b.status !== 'cancelled')
      .forEach((b) => {
        const s = m.get(b.vendor_id) || { billed: 0, paid: 0, count: 0 };
        s.billed += b.total_amount;
        s.paid += b.paid_amount;
        s.count += 1;
        m.set(b.vendor_id, s);
      });
    return m;
  }, [bills]);

  const billBase = bills.filter((b) => inRange(b.bill_date) && has(purLabel(b), b.vendor_bill_no, vName(b.vendor_id), b.note, b.staff_name, ...b.items.map((i) => i.product)));
  const billCounts = billBase.reduce<Record<string, number>>((acc, b) => {
    const k = billStatusKey(b);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const billRows = billBase.filter((b) => status === 'all' || billStatusKey(b) === status);

  const payRows = payments.filter((p) => {
    const b = billMap.get(p.bill_id);
    return inRange(p.date) && has(vName(p.vendor_id || b?.vendor_id), b && purLabel(b), b?.vendor_bill_no, p.mode, p.reference, p.note);
  });

  const adjBase = adjustments.filter((a) => inRange(a.date) && has(adjLabel(a), ADJ_META[a.type].label, a.given_to, a.note, a.staff_name, ...a.items.map((i) => `${i.product} ${i.reason || ''}`)));
  const adjCounts = adjBase.reduce<Record<string, number>>((acc, a) => {
    acc[a.type] = (acc[a.type] || 0) + 1;
    return acc;
  }, {});
  const adjRows = adjBase.filter((a) => status === 'all' || a.type === status);

  /* ── Inventory: products with Opening · Purchased · Sold · Sample · Wastage · Net stock ── */
  const stockOf = (p: InventoryItem) => {
    const s = summary[p.id];
    return { s, net: p.track_stock === false ? 0 : s ? netStock(s) : Number(p.quantity || 0) };
  };
  const stockState = (p: InventoryItem): 'service' | 'out' | 'low' | 'in' => {
    if (p.track_stock === false) return 'service';
    const n = stockOf(p).net;
    return n <= 0 ? 'out' : n <= Number(p.min_stock || 0) ? 'low' : 'in';
  };
  const invBase = inventory.filter((p) => has(p.name, p.sku, p.category, p.hsn_code, p.description));
  const invCounts = invBase.reduce<Record<string, number>>((acc, p) => {
    const k = stockState(p);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const invRows = invBase.filter((p) => status === 'all' || stockState(p) === status);

  const rows: unknown[] =
    tab === 'vendors' ? vendorRows : tab === 'bills' ? billRows : tab === 'payments' ? payRows : tab === 'inventory' ? invRows : adjRows;
  const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
  const cur = Math.min(page, totalPages);
  const slice = <T,>(a: T[]) => a.slice((cur - 1) * perPage, cur * perPage);

  /* ── totals (top-left) ── */
  const activeBills = billRows.filter((b) => b.status !== 'cancelled');
  const billTotal = round2(activeBills.reduce((s, b) => s + b.total_amount, 0));
  const billPaid = round2(activeBills.reduce((s, b) => s + b.paid_amount, 0));
  const qtyOf = (list: StockAdjustment[], t: StockAdjustmentType) =>
    list.filter((a) => a.type === t).reduce((s, a) => s + a.items.reduce((x, i) => x + Math.abs(Number(i.quantity) || 0), 0), 0);

  /* ── Excel ── */
  const download = () => {
    let data: Record<string, unknown>[] = [];
    let name = '';
    if (tab === 'vendors') {
      name = 'Vendors';
      data = vendorRows.map((v) => {
        const s = vendorStats.get(v.id) || { billed: 0, paid: 0, count: 0 };
        return {
          ID: venLabel(v), Name: v.name, Company: v.company || '', Phone: v.phone || '', Email: v.email || '', GSTIN: v.gstin || '', PAN: v.pan || '',
          Address: [v.address, v.city, v.state, v.pincode].filter(Boolean).join(', '), 'Opening (₹)': v.opening_balance || 0,
          Bills: s.count, 'Billed (₹)': round2(s.billed), 'Paid (₹)': round2(s.paid), 'Due (₹)': round2(Number(v.opening_balance || 0) + s.billed - s.paid), Status: v.status,
        };
      });
    } else if (tab === 'bills') {
      name = 'Purchase Bills';
      data = billRows.map((b) => ({
        Date: fmtDate(b.bill_date), ID: purLabel(b), 'Vendor Bill No.': b.vendor_bill_no || '', Vendor: vName(b.vendor_id),
        Items: b.items.map((i) => `${i.product} x ${i.quantity}`).join('\n'), 'Taxable (₹)': b.taxable_amount, 'Tax (₹)': b.total_tax,
        'Amount (₹)': b.total_amount, 'Paid (₹)': b.paid_amount, Status: PAY_META[billStatusKey(b)].label, Staff: b.staff_name || '', Note: b.note || '',
      }));
    } else if (tab === 'payments') {
      name = 'Vendor Payments';
      data = payRows.map((p) => {
        const b = billMap.get(p.bill_id);
        return { Date: fmtDate(p.date), Bill: b ? purLabel(b) : '', 'Vendor Bill No.': b?.vendor_bill_no || '', Vendor: vName(p.vendor_id || b?.vendor_id), Mode: p.mode || '', 'UTR / Cheque': p.reference || '', 'Amount (₹)': p.amount, Note: p.note || '' };
      });
    } else if (tab === 'inventory') {
      name = 'Inventory';
      data = invRows.map((p) => {
        const { s, net } = stockOf(p);
        return {
          Product: p.name, Category: p.category || '', 'HSN/SAC': p.hsn_code || '', Unit: p.unit || '', 'Sale Rate (₹)': p.rate ?? '', 'Tax (%)': p.tax_percent ?? '',
          Opening: s?.opening ?? 0, Purchased: s?.purchased ?? 0, Sold: s?.sold ?? 0, Sample: s?.sample ?? 0, Wastage: s?.wastage ?? 0, Correction: s?.correction ?? 0,
          'Net Stock': p.track_stock === false ? 'Not tracked' : net,
        };
      });
    } else {
      name = 'Stock Out';
      data = adjRows.flatMap((a) =>
        a.items.map((i) => ({ Date: fmtDate(a.date), ID: adjLabel(a), Type: ADJ_META[a.type].label, Product: i.product, Quantity: Number(i.quantity), Unit: i.unit || '', Reason: i.reason || '', 'Given To': a.given_to || '', Staff: a.staff_name || '', Note: a.note || '' }))
      );
    }
    if (!data.length) return notify('info', 'No records available to download.');
    const ws = XLSX.utils.json_to_sheet(data);
    ws['!cols'] = Object.keys(data[0]).map((k) => ({ wch: Math.min(50, Math.max(k.length, ...data.map((r) => String(r[k] ?? '').length)) + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, name);
    XLSX.writeFile(wb, `${name.replace(/ /g, '_')}.xlsx`);
  };

  /* ── layout pieces ── */
  const navBtn = (id: SubTab, label: string, Icon: typeof FileText) => (
    <button
      onClick={() => {
        setTab(id);
        setStatus('all');
        setPage(1);
      }}
      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
        tab === id ? 'bg-blue-50/70 text-[#1a237e] font-bold' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
      }`}
    >
      <Icon className={`w-4 h-4 ${tab === id ? 'text-[#1a237e]' : 'text-gray-400'}`} />
      <span>{label}</span>
    </button>
  );
  const title =
    tab === 'vendors' ? 'Vendors' : tab === 'bills' ? 'Purchase Bills' : tab === 'payments' ? 'Vendor Payments' : tab === 'inventory' ? 'Inventory' : 'Stock Out';
  /** the top-right button follows the Add right of the part that is open */
  const canAddHere =
    tab === 'vendors' ? perm.vendors.add : tab === 'bills' ? perm.bills.add : tab === 'payments' ? perm.payments.add : tab === 'stock' ? perm.stock.add : !!onAddProduct && perm.inventory.add;
  const addBtn =
    tab === 'vendors'
      ? { label: 'Add Vendor', onClick: () => setVendorForm({ vendor: null }) }
      : tab === 'bills'
        ? { label: 'Add Purchase Bill', onClick: () => setBillForm({ bill: null }) }
        : tab === 'payments'
          ? { label: 'Record Payment', onClick: () => setPayForm({ payment: null }) }
          : tab === 'inventory'
            ? { label: 'Add Product', onClick: () => onAddProduct?.() }
            : { label: 'Add Stock Entry', onClick: () => setAdjForm({ entry: null }) };

  const th = 'px-3.5 py-3 whitespace-nowrap text-left font-semibold text-gray-700';
  const td = 'px-3.5 py-3 whitespace-nowrap';
  const statusTab = (id: string, label: string, count: number | undefined, tone: string) => (
    <button
      key={id}
      onClick={() => {
        setStatus(id);
        setPage(1);
      }}
      className={`px-3 py-1 rounded-full border text-xs font-semibold cursor-pointer ${status === id ? `${tone} text-white border-transparent` : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
    >
      {label} <span className="ml-1 opacity-80">{count ?? 0}</span>
    </button>
  );

  const billDetail = billDetailId ? billMap.get(billDetailId) : undefined;

  return (
    <div className="w-full bg-white flex min-h-screen text-gray-800">
      {/* ── sub-navigation ── */}
      <div className="w-48 sm:w-52 border-r border-gray-200 bg-white flex flex-col shrink-0 select-none">
        <div className="px-5 py-3.5 border-b border-gray-200">
          <h2 className="text-base font-bold text-gray-900 tracking-tight">Purchase</h2>
        </div>
        <nav className="p-2 space-y-1 text-xs font-semibold">
          {perm.vendors.view && navBtn('vendors', 'Vendors', Building2)}
          {perm.bills.view && navBtn('bills', 'Purchase Bills', ShoppingCart)}
          {perm.payments.view && navBtn('payments', 'Payments', CreditCard)}
          {perm.stock.view && navBtn('stock', 'Stock Out', PackageMinus)}
          {perm.inventory.view && navBtn('inventory', 'Inventory', Package)}
          {showWarehouses && navBtn('warehouses', 'Warehouses', WarehouseIcon)}
        </nav>
      </div>

      {tab === 'warehouses' && showWarehouses && (
        <WarehousesTab
          warehouses={warehouses}
          stock={whStock}
          transfers={transfers}
          inventory={inventory}
          canAdd={whAccess.add}
          canEdit={whAccess.edit}
          canDelete={whAccess.delete}
          currentUserName={currentUserName}
          onChanged={() => {
            load();
            onStockChanged();
          }}
          notify={notify}
        />
      )}

      <div className={`flex-1 flex flex-col min-w-0 bg-white ${tab === 'warehouses' && showWarehouses ? 'hidden' : ''}`}>
        {/* ── top bar ── */}
        <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2.5 shadow-2xs">
          <div className="flex items-center gap-2 mr-1">
            <ShoppingCart className="w-5 h-5 text-[#1a237e]" />
            <span className="text-base font-bold text-gray-900 tracking-tight">{title}</span>
          </div>
          <button onClick={download} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs cursor-pointer">
            <Download className="w-3.5 h-3.5" /> Download All
          </button>
          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search..."
              className="w-full text-xs pl-3 pr-8 py-1.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#1a237e] outline-none bg-white"
            />
            <Search className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5" />
          </div>
          {tab !== 'vendors' && tab !== 'inventory' && (
            <div className="flex items-center border border-gray-300 rounded px-2.5 py-1.5 bg-white text-xs gap-1">
              <select
                value={preset}
                onChange={(e) => {
                  setPreset(e.target.value as DatePreset);
                  setPage(1);
                }}
                className="bg-transparent outline-none text-xs cursor-pointer pr-1"
              >
                <option value="all">All</option>
                <option value="this_month">This Month</option>
                <option value="last_month">Last Month</option>
                <option value="this_year">This Year</option>
                <option value="custom">Custom Range</option>
              </select>
              <Calendar className="w-3.5 h-3.5 text-gray-400" />
            </div>
          )}
          {tab !== 'vendors' && tab !== 'inventory' && preset === 'custom' && (
            <div className="flex items-center gap-1 text-xs">
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border border-gray-300 rounded px-2 py-1" />
              <span className="text-gray-400">to</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border border-gray-300 rounded px-2 py-1" />
            </div>
          )}
          <div className="flex items-center gap-1.5 ml-auto">
            <button title="Refresh" onClick={() => load()} className="p-1.5 rounded bg-[#1a237e] hover:bg-[#151c65] text-white cursor-pointer shadow-2xs">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {canAddHere && <button
              onClick={addBtn.onClick}
              disabled={!!loadError}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> {addBtn.label}
            </button>}
          </div>
        </div>

        {loadError && <div className="m-4 p-3 rounded-md border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold">{loadError}</div>}

        {/* ── totals ── */}
        {tab === 'bills' && (
          <TotalsStrip
            items={[
              { label: 'Total', value: billTotal, tone: 'blue' },
              { label: 'Paid', value: billPaid, tone: 'green' },
              { label: 'Due', value: round2(billTotal - billPaid), tone: 'amber' },
            ]}
          />
        )}
        {tab === 'payments' && <TotalsStrip items={[{ label: 'Total Paid', value: round2(payRows.reduce((s, p) => s + p.amount, 0)), tone: 'green' }]} />}
        {tab === 'vendors' && (
          <TotalsStrip
            items={[
              { label: 'Vendors', value: vendorRows.length, tone: 'blue', currency: false },
              {
                label: 'Due to Vendors',
                value: round2(
                  vendorRows.reduce((s, v) => {
                    const st = vendorStats.get(v.id);
                    return s + Number(v.opening_balance || 0) + (st ? st.billed - st.paid : 0);
                  }, 0)
                ),
                tone: 'amber',
              },
            ]}
          />
        )}
        {tab === 'stock' && (
          <TotalsStrip
            items={[
              { label: 'Opening Stock', value: qtyOf(adjBase, 'opening'), tone: 'blue', currency: false },
              { label: 'Sample', value: qtyOf(adjBase, 'sample'), tone: 'gray', currency: false },
              { label: 'Wastage', value: qtyOf(adjBase, 'wastage'), tone: 'red', currency: false },
            ]}
          />
        )}

        {tab === 'inventory' && (
          <TotalsStrip
            items={[
              { label: 'Products', value: invBase.length, tone: 'blue', currency: false },
              { label: 'Low Stock', value: invCounts.low || 0, tone: 'amber', currency: false },
              { label: 'Out of Stock', value: invCounts.out || 0, tone: 'red', currency: false },
            ]}
          />
        )}

        {/* ── status tabs ── */}
        {tab === 'inventory' && (
          <div className="px-4 py-2 flex flex-wrap gap-2 border-b border-gray-100">
            {statusTab('all', 'All', invBase.length, 'bg-[#1a237e]')}
            {statusTab('in', 'In Stock', invCounts.in, 'bg-[#4caf50]')}
            {statusTab('low', 'Low Stock', invCounts.low, 'bg-[#f59e0b]')}
            {statusTab('out', 'Out of Stock', invCounts.out, 'bg-[#f44336]')}
          </div>
        )}
        {tab === 'bills' && (
          <div className="px-4 py-2 flex flex-wrap gap-2 border-b border-gray-100">
            {statusTab('all', 'All', billBase.length, 'bg-[#1a237e]')}
            {statusTab('unpaid', 'Unpaid', billCounts.unpaid, 'bg-[#f59e0b]')}
            {statusTab('partial', 'Partially Paid', billCounts.partial, 'bg-[#2196f3]')}
            {statusTab('paid', 'Fully Paid', billCounts.paid, 'bg-[#4caf50]')}
            {statusTab('cancelled', 'Cancelled', billCounts.cancelled, 'bg-[#f44336]')}
          </div>
        )}
        {tab === 'stock' && (
          <div className="px-4 py-2 flex flex-wrap gap-2 border-b border-gray-100">
            {statusTab('all', 'All', adjBase.length, 'bg-[#1a237e]')}
            {(Object.keys(ADJ_META) as StockAdjustmentType[]).map((t) => statusTab(t, ADJ_META[t].label, adjCounts[t], 'bg-[#1a237e]'))}
          </div>
        )}

        {/* ── tables ── */}
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-xs">
            {tab === 'vendors' && (
              <>
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className={th}>ID</th>
                    <th className={th}>Vendor</th>
                    <th className={th}>Phone</th>
                    <th className={th}>GSTIN</th>
                    <th className={th}>City</th>
                    <th className={`${th} text-right`}>Bills</th>
                    <th className={`${th} text-right`}>Billed (₹)</th>
                    <th className={`${th} text-right`}>Due (₹)</th>
                    <th className={th}>Status</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {slice(vendorRows).map((v) => {
                    const s = vendorStats.get(v.id) || { billed: 0, paid: 0, count: 0 };
                    return (
                      <tr key={v.id} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => setVendorDetail(v)}>
                        <td className={`${td} font-semibold text-[#1a237e]`}>{venLabel(v)}</td>
                        <td className={td}>
                          <div className="font-semibold text-gray-900">{v.company || v.name}</div>
                          {v.company && <div className="text-[11px] text-gray-500">{v.name}</div>}
                        </td>
                        <td className={td}>{v.phone || '—'}</td>
                        <td className={td}>{v.gstin || '—'}</td>
                        <td className={td}>{v.city || '—'}</td>
                        <td className={`${td} text-right`}>{s.count}</td>
                        <td className={`${td} text-right`}>{fmtINR(s.billed)}</td>
                        <td className={`${td} text-right font-semibold text-amber-700`}>{fmtINR(round2(Number(v.opening_balance || 0) + s.billed - s.paid))}</td>
                        <td className={td}>
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${v.status === 'Active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-gray-100 text-gray-500 border-gray-200'}`}>
                            {v.status}
                          </span>
                        </td>
                        <td className="px-2" onClick={(e) => e.stopPropagation()}>
                          <RowMenu
                            actions={[
                              { label: 'View', icon: Eye, onClick: () => setVendorDetail(v) },
                              ...(perm.vendors.edit ? [{ label: 'Edit', icon: Edit2, onClick: () => setVendorForm({ vendor: v }) }] : []),
                              ...(perm.bills.add && v.status === 'Active' ? [{ label: 'Add Bill', icon: Plus, onClick: () => setBillForm({ bill: null, vendorId: v.id }) }] : []),
                              ...(perm.vendors.edit ? [{ label: v.status === 'Active' ? 'Mark Inactive' : 'Mark Active', icon: Power, onClick: () => toggleVendor(v) }] : []),
                              ...(perm.vendors.delete && v.status === 'Inactive' ? [{ label: 'Delete', icon: Trash2, onClick: () => deleteVendor(v), danger: true }] : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            )}

            {tab === 'bills' && (
              <>
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>ID</th>
                    <th className={th}>Vendor</th>
                    <th className={th}>Vendor Bill No.</th>
                    <th className={th}>Items</th>
                    <th className={`${th} text-right`}>Amount (₹)</th>
                    <th className={`${th} text-right`}>Paid (₹)</th>
                    <th className={th}>Status</th>
                    <th className={th}>Staff</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {slice(billRows).map((b) => {
                    const st = billStatusKey(b);
                    return (
                      <tr key={b.id} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => setBillDetailId(b.id)}>
                        <td className={td}>{fmtDate(b.bill_date)}</td>
                        <td className={`${td} font-semibold text-[#1a237e]`}>{purLabel(b)}</td>
                        <td className={`${td} font-semibold text-gray-900`}>{vName(b.vendor_id)}</td>
                        <td className={td}>{b.vendor_bill_no || '—'}</td>
                        <td className={td} title={b.items.map((i) => `${i.product} x ${i.quantity}`).join('\n')}>
                          {b.items.map((i) => `${i.product} × ${Number(i.quantity).toLocaleString('en-IN')}`).join(', ').slice(0, 60)}
                        </td>
                        <td className={`${td} text-right font-semibold`}>{fmtINR(b.total_amount)}</td>
                        <td className={`${td} text-right`}>{fmtINR(b.paid_amount)}</td>
                        <td className={td}>
                          <BillStatusPill k={st} />
                        </td>
                        <td className={td}>{b.staff_name || '—'}</td>
                        <td className="px-2" onClick={(e) => e.stopPropagation()}>
                          <RowMenu
                            actions={[
                              { label: 'View', icon: Eye, onClick: () => setBillDetailId(b.id) },
                              ...(perm.bills.edit && st !== 'cancelled' ? [{ label: 'Edit', icon: Edit2, onClick: () => setBillForm({ bill: b }) }] : []),
                              ...(perm.payments.add && (st === 'unpaid' || st === 'partial') ? [{ label: 'Record Payment', icon: CreditCard, onClick: () => setPayForm({ payment: null, billId: b.id }) }] : []),
                              ...(perm.bills.edit && st === 'unpaid' ? [{ label: 'Cancel', icon: Ban, onClick: () => cancelBill(b), danger: true }] : []),
                              ...(perm.bills.edit && st === 'cancelled' ? [{ label: 'Re-Open', icon: Check, onClick: () => reopenBill(b) }] : []),
                              ...(st === 'cancelled' && perm.bills.delete ? [{ label: 'Delete', icon: Trash2, onClick: () => deleteBill(b), danger: true }] : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            )}

            {tab === 'payments' && (
              <>
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Bill</th>
                    <th className={th}>Vendor</th>
                    <th className={th}>Mode</th>
                    <th className={th}>UTR / Cheque</th>
                    <th className={`${th} text-right`}>Amount (₹)</th>
                    <th className={th}>Note</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {slice(payRows).map((p) => {
                    const b = billMap.get(p.bill_id);
                    return (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className={td}>{fmtDate(p.date)}</td>
                        <td className={`${td} font-semibold text-[#1a237e] cursor-pointer hover:underline`} onClick={() => b && setBillDetailId(b.id)}>
                          {b ? purLabel(b) : '—'}
                          {b?.vendor_bill_no && <span className="ml-1 text-gray-400 font-normal">({b.vendor_bill_no})</span>}
                        </td>
                        <td className={`${td} font-semibold`}>{vName(p.vendor_id || b?.vendor_id)}</td>
                        <td className={td}>{p.mode || '—'}</td>
                        <td className={td}>{p.reference || '—'}</td>
                        <td className={`${td} text-right font-semibold`}>{fmtINR(p.amount)}</td>
                        <td className={td}>{p.note || ''}</td>
                        <td className="px-2">
                          <RowMenu
                            actions={[
                              ...(perm.payments.edit ? [{ label: 'Edit', icon: Edit2, onClick: () => setPayForm({ payment: p }) }] : []),
                              ...(perm.payments.delete ? [{ label: 'Delete', icon: Trash2, onClick: () => deletePayment(p), danger: true }] : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            )}

            {tab === 'inventory' && (
              <>
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className={th}>Product</th>
                    <th className={th}>Category</th>
                    <th className={th}>HSN/SAC</th>
                    <th className={`${th} text-right`}>Rate (₹)</th>
                    <th className={`${th} text-right`} title="Opening stock entries">Opening</th>
                    <th className={`${th} text-right`} title="Quantity on purchase bills">Purchased</th>
                    <th className={`${th} text-right`} title="Quantity on invoices (not cancelled)">Sold</th>
                    <th className={`${th} text-right`}>Sample</th>
                    <th className={`${th} text-right`}>Wastage</th>
                    <th className={`${th} text-right`} title="Stock corrections (+ / −)">Correction</th>
                    <th className={`${th} text-right`} title="Opening + Purchased − Sold − Sample − Wastage ± Correction">Net Stock</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {slice(invRows).map((p) => {
                    const { s, net } = stockOf(p);
                    const tracked = p.track_stock !== false;
                    const q = (v?: number) => (tracked ? Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 }) : '—');
                    return (
                      <tr key={p.id} className="hover:bg-blue-50/40 cursor-pointer" onClick={() => setProductDetail(p)} title="Open stock ledger">
                        <td className={td}>
                          <div className="font-bold text-gray-900">{p.name}</div>
                          {p.description && <div className="text-[11px] text-gray-500 max-w-64 truncate">{p.description}</div>}
                        </td>
                        <td className={`${td} text-gray-600`}>{p.category || ''}</td>
                        <td className={`${td} text-gray-600`}>{p.hsn_code || ''}</td>
                        <td className={`${td} text-right`}>{fmtINR(p.rate)}</td>
                        <td className={`${td} text-right`}>{q(s?.opening)}</td>
                        <td className={`${td} text-right text-emerald-700 font-semibold`}>{q(s?.purchased)}</td>
                        <td className={`${td} text-right text-amber-700 font-semibold`}>{q(s?.sold)}</td>
                        <td className={`${td} text-right`}>{q(s?.sample)}</td>
                        <td className={`${td} text-right`}>{q(s?.wastage)}</td>
                        <td className={`${td} text-right`}>{q(s?.correction)}</td>
                        <td className={`${td} text-right font-bold ${!tracked ? 'text-gray-400' : net < 0 ? 'text-rose-600' : 'text-[#1a237e]'}`}>
                          {tracked ? `${net.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${p.unit || ''}` : 'Not tracked'}
                        </td>
                        <td className="px-2" onClick={(e) => e.stopPropagation()}>
                          <button onClick={() => setProductDetail(p)} title="Stock ledger" className="p-1.5 rounded hover:bg-blue-50 text-[#1a237e] cursor-pointer">
                            <Info className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </>
            )}

            {tab === 'stock' && (
              <>
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>ID</th>
                    <th className={th}>Type</th>
                    <th className={th}>Products</th>
                    <th className={th}>Given To / Reason</th>
                    <th className={th}>Staff</th>
                    <th className={th}>Note</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {slice(adjRows).map((a) => (
                    <tr key={a.id} className={`hover:bg-blue-50/40 ${perm.stock.edit ? 'cursor-pointer' : ''}`} onClick={() => perm.stock.edit && setAdjForm({ entry: a })}>
                      <td className={td}>{fmtDate(a.date)}</td>
                      <td className={`${td} font-semibold text-[#1a237e]`}>{adjLabel(a)}</td>
                      <td className={td}>
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${ADJ_META[a.type].pill}`}>{ADJ_META[a.type].label}</span>
                      </td>
                      <td className={td}>
                        {a.items.map((i) => (
                          <div key={i.id}>
                            {i.product}{' '}
                            <span className={`font-semibold ${a.type === 'opening' || (a.type === 'correction' && Number(i.quantity) > 0) ? 'text-emerald-700' : 'text-rose-600'}`}>
                              {a.type === 'opening' || (a.type === 'correction' && Number(i.quantity) > 0) ? '+' : '−'}
                              {Math.abs(Number(i.quantity)).toLocaleString('en-IN')} {i.unit || ''}
                            </span>
                          </div>
                        ))}
                      </td>
                      <td className={`${td} whitespace-normal`}>{a.given_to || a.items.map((i) => i.reason).filter(Boolean).join(', ') || '—'}</td>
                      <td className={td}>{a.staff_name || '—'}</td>
                      <td className={`${td} whitespace-normal`}>{a.note || ''}</td>
                      <td className="px-2" onClick={(e) => e.stopPropagation()}>
                        <RowMenu
                          actions={[
                            ...(perm.stock.edit ? [{ label: 'Edit', icon: Edit2, onClick: () => setAdjForm({ entry: a }) }] : []),
                            ...(perm.stock.delete ? [{ label: 'Delete', icon: Trash2, onClick: () => deleteAdj(a), danger: true }] : []),
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
          {!loading && !loadError && rows.length === 0 && <div className="py-12 text-center text-xs text-gray-400">No records found</div>}
          {loading && rows.length === 0 && <div className="py-12 text-center text-xs text-gray-400">Loading…</div>}
        </div>

        {/* ── pagination ── */}
        {rows.length > 0 && (
          <div className="px-4 py-2.5 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
            <span>
              Showing {(cur - 1) * perPage + 1} - {Math.min(cur * perPage, rows.length)} of {rows.length}
            </span>
            <div className="flex items-center gap-2">
              <select
                value={perPage}
                onChange={(e) => {
                  setPerPage(Number(e.target.value));
                  setPage(1);
                }}
                className="border border-gray-300 rounded px-1.5 py-1"
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <button disabled={cur <= 1} onClick={() => setPage(cur - 1)} className="px-2.5 py-1 border border-gray-300 rounded disabled:opacity-40 cursor-pointer">
                Prev
              </button>
              <span>
                {cur} / {totalPages}
              </span>
              <button disabled={cur >= totalPages} onClick={() => setPage(cur + 1)} className="px-2.5 py-1 border border-gray-300 rounded disabled:opacity-40 cursor-pointer">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <InventoryDetailModal item={productDetail} isOpen={!!productDetail} onClose={() => setProductDetail(null)} />

      {/* ── dialogs (later ones open on top) ── */}
      {vendorDetail && (
        <VendorDetailModal
          vendor={vendorDetail}
          bills={bills}
          payments={payments}
          onClose={() => setVendorDetail(null)}
          onEdit={perm.vendors.edit ? () => setVendorForm({ vendor: vendorDetail }) : undefined}
          onAddBill={perm.bills.add ? () => setBillForm({ bill: null, vendorId: vendorDetail.id }) : undefined}
          onOpenBill={(b) => setBillDetailId(b.id)}
        />
      )}
      {billDetail && (
        <BillDetailModal
          bill={billDetail}
          vendor={vendorMap.get(billDetail.vendor_id)}
          payments={payments}
          onClose={() => setBillDetailId(null)}
          onEdit={perm.bills.edit ? () => setBillForm({ bill: billDetail }) : undefined}
          onRecordPayment={perm.payments.add ? () => setPayForm({ payment: null, billId: billDetail.id }) : undefined}
          onEditPayment={perm.payments.edit ? (p) => setPayForm({ payment: p }) : undefined}
          onDeletePayment={perm.payments.delete ? deletePayment : undefined}
          onCancel={perm.bills.edit ? () => cancelBill(billDetail) : undefined}
          onReopen={perm.bills.edit ? () => reopenBill(billDetail) : undefined}
          onDelete={perm.bills.delete ? () => deleteBill(billDetail) : undefined}
        />
      )}
      {billForm && (
        <PurchaseBillFormModal
          bill={billForm.bill}
          vendors={vendors}
          bills={bills}
          inventory={inventory}
          staffList={staffList}
          currentUserName={currentUserName}
          defaultVendorId={billForm.vendorId}
          warehouses={multiWarehouse ? warehouses : undefined}
          onClose={() => setBillForm(null)}
          onAddVendor={perm.vendors.add ? () => setVendorForm({ vendor: null }) : undefined}
          onSaved={(b) => {
            setBillForm(null);
            notify('success', `Purchase bill ${purLabel(b)} saved. Stock updated.`);
            load();
            onStockChanged();
          }}
        />
      )}
      {payForm && (
        <VendorPaymentModal
          payment={payForm.payment}
          billId={payForm.billId}
          bills={bills}
          payments={payments}
          vendors={vendors}
          currentUserName={currentUserName}
          onClose={() => setPayForm(null)}
          onSaved={() => {
            setPayForm(null);
            notify('success', 'Payment saved.');
            load();
          }}
        />
      )}
      {adjForm && (
        <StockAdjustmentModal
          entry={adjForm.entry}
          defaultType={adjForm.type}
          warehouses={multiWarehouse ? warehouses : undefined}
          warehouseStock={multiWarehouse ? whStock : undefined}
          inventory={inventory}
          customers={customers}
          leads={leads}
          staffList={staffList}
          currentUserName={currentUserName}
          onClose={() => setAdjForm(null)}
          onSaved={() => {
            setAdjForm(null);
            notify('success', 'Stock entry saved. Stock updated.');
            load();
            onStockChanged();
          }}
        />
      )}
      {vendorForm && (
        <VendorFormModal
          vendor={vendorForm.vendor}
          vendors={vendors}
          currentUserName={currentUserName}
          onClose={() => setVendorForm(null)}
          onSaved={(v) => {
            setVendorForm(null);
            notify('success', `Vendor ${v.company || v.name} saved.`);
            load();
            if (vendorDetail?.id === v.id) setVendorDetail(v);
          }}
        />
      )}
    </div>
  );
};
