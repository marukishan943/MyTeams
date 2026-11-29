import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Send,
  MoreHorizontal,
  Edit2,
  RefreshCw,
  Eye,
  Calendar,
  User as UserIcon,
  FileText,
  Receipt,
  CreditCard,
  Info,
  ArrowLeftRight,
  User,
  Download,
  Ban,
  ChevronLeft,
  ChevronRight,
  Share2,
  Mail,
  Trash2,
  ArrowUpDown,
  Check,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { SalesOrder, PaymentRecord, Customer, Lead } from '../../types/crm';
import {
  STATUS_META,
  calcTotals,
  docLabel,
  fmtDate,
  fmtINR,
  orderStatusKey,
  resolveContact,
  useCompany,
  type SalesContact,
  type StatusKey,
} from './salesUtils';
import { printOrderDocument } from './orderDocument';
import { shareBillWithImage } from './shareBill';
import { PaymentRowMenu } from './EditPaymentModal';

import { confirmDialog } from '../common/confirmDialog';
import { TotalsStrip } from '../common/TotalsStrip';
interface SalesListProps {
  orders: SalesOrder[];
  payments: PaymentRecord[];
  customers?: Customer[];
  leads?: Lead[];
  onOpenAdd: (type: SalesOrder['type']) => void;
  onOpenEdit: (order: SalesOrder) => void;
  onOpenDetail: (order: SalesOrder) => void;
  onDeleteOrder?: (id: string) => void;
  onOpenRecordPayment: () => void;
  onRecordPaymentFor?: (order: SalesOrder) => void;
  onRequestCancel?: (order: SalesOrder) => void;
  onRequestConvert?: (order: SalesOrder) => void;
  onDeletePayment?: (id: string) => void;
  /** opens the Edit Payment dialog (payment row "..." menu) */
  onEditPayment?: (id: string) => void;
  canDelete?: boolean;
  onUpdateStatus?: (id: string, newStatus: SalesOrder['status']) => Promise<void>;
  onRefresh?: () => void;
  staffList?: string[];
  /** false hides "Download All" (flag `admin_only_download`: only the Admin may download); default shown */
  canDownloadAll?: boolean;
}

type SubTab = 'proforma_invoice' | 'invoice' | 'payments';
type SortKey = 'date' | 'id' | 'contact' | 'note' | 'amount' | 'staff';
type DatePreset = 'all' | 'today' | 'yesterday' | 'this_week' | 'last_7' | 'this_month' | 'last_month' | 'this_year' | 'custom';

const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This Week' },
  { id: 'last_7', label: 'Last 7 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'this_year', label: 'This Year' },
  { id: 'custom', label: 'Custom Range' },
];

const OPTIONAL_COLUMNS = [
  { id: 'due_date', label: 'Due Date' },
  { id: 'address', label: 'Address' },
  { id: 'territory', label: 'Territory' },
  { id: 'gst', label: 'GST' },
  { id: 'taxable', label: 'Taxable (₹)' },
  { id: 'tax', label: 'Tax (₹)' },
] as const;
type OptionalCol = (typeof OPTIONAL_COLUMNS)[number]['id'];

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function presetRange(p: DatePreset, from: string, to: string): [string, string] | null {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const add = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  switch (p) {
    case 'today':
      return [ymd(today), ymd(today)];
    case 'yesterday':
      return [ymd(add(today, -1)), ymd(add(today, -1))];
    case 'this_week': {
      const dow = (today.getDay() + 6) % 7; // Monday start
      return [ymd(add(today, -dow)), ymd(today)];
    }
    case 'last_7':
      return [ymd(add(today, -6)), ymd(today)];
    case 'this_month':
      return [ymd(new Date(today.getFullYear(), today.getMonth(), 1)), ymd(today)];
    case 'last_month':
      return [ymd(new Date(today.getFullYear(), today.getMonth() - 1, 1)), ymd(new Date(today.getFullYear(), today.getMonth(), 0))];
    case 'this_year':
      return [ymd(new Date(today.getFullYear(), 0, 1)), ymd(today)];
    case 'custom':
      return from || to ? [from || '0000-01-01', to || '9999-12-31'] : null;
    default:
      return null;
  }
}

function getInitials(name?: string): string {
  if (!name) return '??';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatSalesDate(dateStr?: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    if (open) document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open, close]);
  return ref;
}

const menuItem = 'w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer text-xs';

/* Paper-plane menu: Whatsapp / Email (UpTeams) */
function SendMenu({ order, contact, company }: { order: SalesOrder; contact: SalesContact; company: ReturnType<typeof useCompany> }) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Send"
        className="p-1 rounded hover:bg-blue-50 text-[#1a237e] cursor-pointer"
      >
        <Send className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-7 z-50 w-36 bg-white rounded-md shadow-xl border border-gray-200 py-1.5">
          {/* the PI / Invoice image is attached with the message */}
          <button
            className={menuItem}
            title={contact.phone}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              shareBillWithImage('whatsapp', { order, contact, company });
            }}
          >
            <Share2 className="w-4 h-4 text-emerald-600" /> Whatsapp
          </button>
          <button
            className={menuItem}
            title={contact.email}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              shareBillWithImage('email', { order, contact, company });
            }}
          >
            <Mail className="w-4 h-4 text-[#1a237e]" /> Email
          </button>
        </div>
      )}
    </div>
  );
}

/* "..." menu — same options as UpTeams per document status */
function OrderRowActions({
  order,
  onView,
  onDownload,
  onEdit,
  onConvert,
  onRecordPayment,
  onCancel,
  onReopen,
  onDelete,
}: {
  order: SalesOrder;
  onView: () => void;
  onDownload: () => void;
  onEdit: () => void;
  onConvert?: () => void;
  onRecordPayment?: () => void;
  onCancel?: () => void;
  /** cancelled PFI → back to Open (UpTeams "Re-Open") */
  onReopen?: () => void;
  /** cancelled PFI only, like UpTeams */
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  const st = orderStatusKey(order);
  const isPFI = order.type === 'proforma_invoice';
  const run = (fn?: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen(false);
    fn?.();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="p-1.5 rounded hover:bg-gray-100 text-[#1a237e] cursor-pointer"
        title="More actions"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-44 bg-white rounded-md shadow-xl border border-gray-200 py-1.5">
          <button onClick={run(onView)} className={menuItem}>
            <Eye className="w-4 h-4 text-[#1a237e]" /> View
          </button>
          <button onClick={run(onDownload)} className={menuItem}>
            <Download className="w-4 h-4 text-[#1a237e]" /> Download
          </button>
          {(st === 'open' || (!isPFI && st !== 'cancelled')) && (
            <button onClick={run(onEdit)} className={menuItem}>
              <Edit2 className="w-4 h-4 text-[#1a237e]" /> Edit
            </button>
          )}
          {isPFI && st === 'open' && onConvert && (
            <button onClick={run(onConvert)} className={menuItem}>
              <ArrowLeftRight className="w-4 h-4 text-[#1a237e]" /> Convert to Invoice
            </button>
          )}
          {!isPFI && st !== 'cancelled' && st !== 'paid' && onRecordPayment && (
            <button onClick={run(onRecordPayment)} className={menuItem}>
              <CreditCard className="w-4 h-4 text-[#1a237e]" /> Record Payment
            </button>
          )}
          {/* UpTeams: an invoice can be cancelled only while nothing is paid on it */}
          {st !== 'cancelled' && (isPFI || Number(order.payment_amount || 0) === 0) && onCancel && (
            <button onClick={run(onCancel)} className={`${menuItem} text-rose-600`}>
              <Ban className="w-4 h-4 text-rose-500" /> Cancel
            </button>
          )}
          {isPFI && st === 'cancelled' && onReopen && (
            <button onClick={run(onReopen)} className={menuItem}>
              <Check className="w-4 h-4 text-[#1a237e]" /> Re-Open
            </button>
          )}
          {/* a cancelled PI or Invoice can be deleted (Admin) */}
          {st === 'cancelled' && onDelete && (
            <button onClick={run(onDelete)} className={`${menuItem} text-rose-600`}>
              <Trash2 className="w-4 h-4 text-rose-500" /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function getPageNumbers(current: number, total: number): (number | string)[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, '...', total];
  if (current >= total - 3) return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
  return [1, '...', current - 1, current, current + 1, '...', total];
}

const PFI_TABS: StatusKey[] = ['open', 'converted', 'cancelled'];
const INV_TABS: StatusKey[] = ['unpaid', 'partial', 'paid', 'cancelled'];

export const SalesList: React.FC<SalesListProps> = ({
  orders,
  payments,
  customers = [],
  leads = [],
  onOpenAdd,
  onOpenEdit,
  onOpenDetail,
  onOpenRecordPayment,
  onRecordPaymentFor,
  onRequestCancel,
  onRequestConvert,
  onDeletePayment,
  onEditPayment,
  onDeleteOrder,
  onUpdateStatus,
  canDelete = false,
  onRefresh,
  staffList = [],
  canDownloadAll = true,
}) => {
  const company = useCompany();
  const [subTab, setSubTab] = useState<SubTab>('proforma_invoice');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StatusKey>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'date', dir: 'desc' });
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [colsOpen, setColsOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState<OptionalCol[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('myteams_sales_cols') || '[]');
    } catch {
      return [];
    }
  });
  const colsRef = useOutsideClose(colsOpen, () => setColsOpen(false));

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const leadMap = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads]);
  const contactOf = useMemo(() => {
    const cache = new Map<string, SalesContact>();
    orders.forEach((o) => cache.set(o.id, resolveContact(o, customerMap, leadMap)));
    return (o: SalesOrder) => cache.get(o.id) || resolveContact(o, customerMap, leadMap);
  }, [orders, customerMap, leadMap]);

  const toggleCol = (id: OptionalCol) =>
    setVisibleCols((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem('myteams_sales_cols', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  const showCol = (id: OptionalCol) => visibleCols.includes(id);

  const resetPage = () => setCurrentPage(1);
  const isOrderView = subTab === 'proforma_invoice' || subTab === 'invoice';
  const range = presetRange(datePreset, dateFrom, dateTo);
  const inRange = (d?: string) => !range || (!!d && d.slice(0, 10) >= range[0] && d.slice(0, 10) <= range[1]);
  const q = searchTerm.trim().toLowerCase();

  // ── Orders (Proforma Invoices / Invoices) ──
  const typeOrders = useMemo(() => orders.filter((o) => o.type === subTab), [orders, subTab]);
  const baseFiltered = typeOrders.filter((o) => {
    if (staffFilter !== 'all' && o.staff_name !== staffFilter) return false;
    if (!inRange(o.date)) return false;
    if (!q) return true;
    const c = contactOf(o);
    return [docLabel(o), o.order_number, c.name, c.company, c.phone, o.staff_name, o.custom_fields?.note, o.notes, ...(o.items || []).map((i) => i.product)]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });
  const statusCounts = baseFiltered.reduce<Record<string, number>>((acc, o) => {
    const k = orderStatusKey(o);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const filteredOrders = baseFiltered
    .filter((o) => statusFilter === 'all' || orderStatusKey(o) === statusFilter)
    .sort((a, b) => {
      const dir = sort.dir === 'asc' ? 1 : -1;
      const val = (o: SalesOrder): string | number => {
        switch (sort.key) {
          case 'id':
            return parseInt(String(o.order_number).replace(/\D/g, ''), 10) || 0;
          case 'contact':
            return contactOf(o).name.toLowerCase();
          case 'note':
            return (o.custom_fields?.note || o.notes || '').toLowerCase();
          case 'amount':
            return Number(o.total_amount || 0);
          case 'staff':
            return (o.staff_name || '').toLowerCase();
          default:
            return `${o.date || ''}|${o.created_at || ''}`;
        }
      };
      const A = val(a);
      const B = val(b);
      return A < B ? -dir : A > B ? dir : 0;
    });

  // ── Payments ──
  const filteredPayments = payments.filter((p) => {
    if (staffFilter !== 'all' && p.staff_name !== staffFilter) return false;
    if (!inRange(p.date)) return false;
    if (!q) return true;
    return [p.contact_name, p.company_name, p.sales_id, p.mode, p.staff_name, p.payment_number]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  // ── Summary ──
  const sum = (list: SalesOrder[]) => list.reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const activeOrders = filteredOrders.filter((o) => orderStatusKey(o) !== 'cancelled');
  const totalAmount = sum(activeOrders); // UpTeams excludes cancelled documents from Total
  const convertedAmount = sum(filteredOrders.filter((o) => orderStatusKey(o) === 'converted'));
  const openAmount = sum(filteredOrders.filter((o) => orderStatusKey(o) === 'open'));
  const paidAmount = activeOrders.reduce((s, o) => s + Number(o.payment_amount || 0), 0);
  const dueAmount = Math.max(0, sum(activeOrders) - paidAmount);
  const paymentsTotal = filteredPayments.reduce((s, p) => s + Number(p.amount || 0), 0);

  // ── Pagination ──
  const totalItems = isOrderView ? filteredOrders.length : filteredPayments.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const page = Math.min(currentPage, totalPages);
  const slice = <T,>(arr: T[]) => arr.slice((page - 1) * itemsPerPage, page * itemsPerPage);
  const paginatedOrders = slice(filteredOrders);
  const paginatedPayments = slice(filteredPayments);

  const findOrderByLabel = (label: string) => orders.find((o) => docLabel(o) === label);

  const handleDownloadAll = () => {
    let rows: Record<string, unknown>[] = [];
    let sheet = '';
    let file = '';
    if (isOrderView) {
      const isPFI = subTab === 'proforma_invoice';
      rows = filteredOrders.map((o) => {
        const c = contactOf(o);
        const t = calcTotals(o.items || [], o.discount_type || 'fixed', Number(o.discount_value || 0), false);
        return {
          Date: fmtDate(o.date),
          'Due Date': fmtDate(o.due_date),
          ID: docLabel(o),
          Contact: c.name,
          Company: c.company,
          Phone: c.phone,
          Address: c.address,
          Territory: c.territory,
          GST: c.gst,
          Items: (o.items || []).map((i) => `${i.product} x ${i.quantity}`).join('\n'),
          NOTE: o.custom_fields?.note || o.notes || '',
          'Taxable (₹)': (o.items || []).length ? t.taxable : Number(o.taxable_amount || 0),
          'Tax (₹)': (o.items || []).length ? t.tax : Number(o.total_tax || 0),
          'Amount (₹)': Number(o.total_amount || 0),
          ...(isPFI ? {} : { 'Paid (₹)': Number(o.payment_amount || 0) }),
          Status: STATUS_META[orderStatusKey(o)].label,
          Staff: o.staff_name || '',
        };
      });
      sheet = isPFI ? 'Proforma Invoices' : 'Invoices';
      file = isPFI ? 'Proforma_Invoices.xlsx' : 'Invoices.xlsx';
    } else {
      rows = filteredPayments.map((p) => ({
        Date: fmtDate(p.date),
        'Invoice ID': p.sales_id,
        Contact: p.contact_name,
        Company: p.company_name || '',
        Mode: p.mode,
        'Amount (₹)': p.amount,
        Staff: p.staff_name,
      }));
      sheet = 'Payments';
      file = 'Payments.xlsx';
    }
    if (!rows.length) {
      alert('No records available to download.');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = Object.keys(rows[0]).map((k) => ({
      wch: Math.min(60, Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length)) + 3),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheet);
    XLSX.writeFile(wb, file);
  };

  const subTitle =
    subTab === 'proforma_invoice' ? 'Proforma Invoices' : subTab === 'invoice' ? 'Invoices' : 'Payments';

  const SortTh = ({ k, label, right = false }: { k: SortKey; label: string; right?: boolean }) => (
    <th className={`px-3.5 py-3.5 whitespace-nowrap ${right ? 'text-right' : ''}`}>
      <button
        onClick={() => setSort((s) => ({ key: k, dir: s.key === k && s.dir === 'desc' ? 'asc' : 'desc' }))}
        className={`inline-flex items-center gap-1.5 text-gray-700 cursor-pointer ${right ? 'flex-row-reverse' : ''}`}
      >
        <span>{label}</span>
        <ArrowUpDown className={`w-3 h-3 ${sort.key === k ? 'text-[#1a237e]' : 'text-gray-300'}`} />
      </button>
    </th>
  );

  const navBtn = (id: SubTab, label: string, Icon: typeof FileText) => (
    <button
      onClick={() => {
        setSubTab(id);
        resetPage();
        setStatusFilter('all');
      }}
      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
        subTab === id ? 'bg-blue-50/70 text-[#1a237e] font-bold' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
      }`}
    >
      <Icon className={`w-4 h-4 ${subTab === id ? 'text-[#1a237e]' : 'text-gray-400'}`} />
      <span>{label}</span>
    </button>
  );

  const addBtn = (label: string, onClick: () => void) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
    >
      <Plus className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );

  const statusTabs = subTab === 'proforma_invoice' ? PFI_TABS : INV_TABS;
  const optionalColCount = visibleCols.length;

  return (
    <div className="w-full bg-white flex min-h-screen text-gray-800">
      {/* ── Sales sub-navigation ── */}
      <div className="w-48 sm:w-52 border-r border-gray-200 bg-white flex flex-col shrink-0 select-none">
        <div className="px-5 py-3.5 border-b border-gray-200">
          <h2 className="text-base font-bold text-gray-900 tracking-tight">Sales</h2>
        </div>
        <nav className="p-2 space-y-1 text-xs font-semibold">
          {navBtn('proforma_invoice', 'Proforma Invoices', FileText)}
          {navBtn('invoice', 'Invoices', Receipt)}
          {navBtn('payments', 'Payments', CreditCard)}
        </nav>
      </div>

      <div className="flex-1 flex flex-col min-w-0 bg-white">
        {/* ── Top bar ── */}
        <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2.5 shadow-2xs">
          <div className="flex items-center gap-2 mr-1">
            <FileText className="w-5 h-5 text-[#1a237e]" />
            <span className="text-base font-bold text-gray-900 tracking-tight">{subTitle}</span>
          </div>

          {canDownloadAll && (
            <button
              onClick={handleDownloadAll}
              title={`Download ${subTitle} in Excel format`}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download All</span>
            </button>
          )}

          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <input
              type="text"
              placeholder="Search..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                resetPage();
              }}
              className="w-full text-xs pl-3 pr-8 py-1.5 border border-gray-300 rounded focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none bg-white"
            />
            <Search className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5" />
          </div>

          {(
            <>
              <div className="flex items-center border border-gray-300 rounded px-2.5 py-1.5 bg-white text-xs text-gray-700 gap-1">
                <select
                  value={datePreset}
                  onChange={(e) => {
                    setDatePreset(e.target.value as DatePreset);
                    resetPage();
                  }}
                  className="bg-transparent outline-none text-xs text-gray-700 cursor-pointer pr-1"
                >
                  {DATE_PRESETS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <Calendar className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              </div>
              {datePreset === 'custom' && (
                <div className="flex items-center gap-1 text-xs">
                  <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-gray-300 rounded px-2 py-1" />
                  <span className="text-gray-400">to</span>
                  <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-gray-300 rounded px-2 py-1" />
                </div>
              )}

              <div className="flex items-center border border-gray-300 rounded px-2.5 py-1.5 bg-white text-xs text-gray-700">
                <select
                  className="bg-transparent outline-none text-xs text-gray-700 cursor-pointer pr-1"
                  value={staffFilter}
                  onChange={(e) => {
                    setStaffFilter(e.target.value);
                    resetPage();
                  }}
                >
                  <option value="all">Staff</option>
                  {staffList.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <UserIcon className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              </div>
            </>
          )}

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              title="Refresh"
              onClick={() => (onRefresh ? onRefresh() : window.location.reload())}
              className="p-1.5 rounded bg-[#1a237e] hover:bg-[#151c65] text-white transition-colors cursor-pointer shadow-2xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            {isOrderView && (
              <div className="relative" ref={colsRef}>
                <button
                  title="Column Visibility"
                  onClick={() => setColsOpen((v) => !v)}
                  className="p-1.5 rounded bg-[#1a237e] hover:bg-[#151c65] text-white transition-colors cursor-pointer shadow-2xs"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                {colsOpen && (
                  <div className="absolute right-0 top-9 z-50 w-48 bg-white rounded-md shadow-xl border border-gray-200 py-2 text-xs">
                    <div className="px-3 pb-1.5 text-[11px] font-semibold text-gray-500 uppercase">Show columns</div>
                    {OPTIONAL_COLUMNS.map((c) => (
                      <label key={c.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer">
                        <input type="checkbox" checked={showCol(c.id)} onChange={() => toggleCol(c.id)} className="accent-[#1a237e]" />
                        {c.label}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}

            {subTab === 'proforma_invoice' && addBtn('Add Proforma Invoice', () => onOpenAdd('proforma_invoice'))}
            {subTab === 'invoice' && addBtn('Add Invoice', () => onOpenAdd('invoice'))}
            {subTab === 'payments' && addBtn('Record Payment', onOpenRecordPayment)}
          </div>
        </div>

        {/* ── Totals (top-left) ── */}
        {subTab === 'proforma_invoice' && (
          <TotalsStrip
            items={[
              { label: 'Total', value: totalAmount, tone: 'blue' },
              { label: 'Converted', value: convertedAmount, tone: 'green' },
              { label: 'Open', value: openAmount, tone: 'amber' },
            ]}
          />
        )}
        {subTab === 'invoice' && (
          <TotalsStrip
            items={[
              { label: 'Total', value: sum(activeOrders), tone: 'blue' },
              { label: 'Paid', value: paidAmount, tone: 'green' },
              { label: 'Due', value: dueAmount, tone: 'amber' },
            ]}
          />
        )}
        {subTab === 'payments' && <TotalsStrip items={[{ label: 'Total', value: paymentsTotal, tone: 'green' }]} />}

        {/* ── Status tabs ── */}
        {isOrderView && (
          <div className="w-full bg-white px-4 py-2 border-b border-gray-200 flex items-center gap-2 overflow-x-auto">
            <button
              onClick={() => {
                setStatusFilter('all');
                resetPage();
              }}
              className={`px-3 py-0.5 rounded text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
                statusFilter === 'all' ? 'bg-[#1a237e] text-white border-transparent shadow-2xs' : 'bg-white text-blue-600 border-blue-500 hover:opacity-85'
              }`}
            >
              All <span className="ml-1.5">{baseFiltered.length}</span>
            </button>
            {statusTabs.map((k) => (
              <button
                key={k}
                onClick={() => {
                  setStatusFilter(k);
                  resetPage();
                }}
                className={`px-3 py-0.5 rounded text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
                  statusFilter === k ? `${STATUS_META[k].tabActive} text-white border-transparent shadow-2xs` : `bg-white ${STATUS_META[k].tab} hover:opacity-85`
                }`}
              >
                {STATUS_META[k].label} <span className="ml-1.5">{statusCounts[k] || 0}</span>
              </button>
            ))}
          </div>
        )}

        {/* ── Proforma Invoices / Invoices table ── */}
        {isOrderView && (
          <div className="w-full flex-1 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#f8fafc] border-b border-gray-200 text-gray-600 font-semibold text-xs">
                <tr>
                  <SortTh k="date" label="Date" />
                  {showCol('due_date') && <th className="px-3.5 py-3.5 whitespace-nowrap">Due Date</th>}
                  <SortTh k="id" label="ID" />
                  <SortTh k="contact" label="Contact" />
                  {showCol('address') && <th className="px-3.5 py-3.5">Address</th>}
                  {showCol('territory') && <th className="px-3.5 py-3.5">Territory</th>}
                  {showCol('gst') && <th className="px-3.5 py-3.5">GST</th>}
                  <th className="px-3.5 py-3.5 text-center">Items</th>
                  <SortTh k="note" label="NOTE" />
                  {showCol('taxable') && <th className="px-3.5 py-3.5 text-right whitespace-nowrap">Taxable (₹)</th>}
                  {showCol('tax') && <th className="px-3.5 py-3.5 text-right whitespace-nowrap">Tax (₹)</th>}
                  <SortTh k="amount" label="Amount (₹)" right />
                  <th className="px-3.5 py-3.5">Status</th>
                  <SortTh k="staff" label="Staff" />
                  <th className="px-3.5 py-3.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {paginatedOrders.map((order) => {
                  const c = contactOf(order);
                  const st = orderStatusKey(order);
                  const itemsTip = (order.items || []).map((i) => `${i.product} x ${i.quantity}`).join('\n');
                  const t =
                    showCol('taxable') || showCol('tax')
                      ? calcTotals(order.items || [], order.discount_type || 'fixed', Number(order.discount_value || 0), false)
                      : null;
                  return (
                    <tr key={order.id} className="hover:bg-blue-50/20 transition-colors cursor-pointer" onClick={() => onOpenDetail(order)}>
                      <td className="px-3.5 py-3.5 whitespace-nowrap text-gray-700 font-medium">{formatSalesDate(order.date)}</td>
                      {showCol('due_date') && <td className="px-3.5 py-3.5 whitespace-nowrap text-gray-600">{order.due_date ? formatSalesDate(order.due_date) : ''}</td>}
                      <td className="px-3.5 py-3.5 whitespace-nowrap">
                        <span className="text-[#1a237e] font-bold text-xs">{docLabel(order)}</span>
                      </td>
                      <td className="px-3.5 py-3.5">
                        <div className="flex items-start gap-1.5">
                          <User className="w-3.5 h-3.5 text-gray-400 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold text-gray-700 text-xs max-w-52 truncate" title={c.name}>
                              {c.name || '—'}
                            </div>
                            {c.company && <div className="text-gray-500 text-[11px] max-w-52 truncate mt-0.5">{c.company}</div>}
                          </div>
                        </div>
                      </td>
                      {showCol('address') && <td className="px-3.5 py-3.5 text-gray-600 max-w-56 truncate" title={c.address}>{c.address}</td>}
                      {showCol('territory') && <td className="px-3.5 py-3.5 text-gray-600">{c.territory}</td>}
                      {showCol('gst') && <td className="px-3.5 py-3.5 text-gray-600 whitespace-nowrap">{c.gst}</td>}
                      <td className="px-3.5 py-3.5 text-center">
                        <span className="text-[#1a237e] font-bold text-xs cursor-help" title={itemsTip}>
                          {(order.items || []).length}
                        </span>
                      </td>
                      <td className="px-3.5 py-3.5 text-gray-600 text-xs max-w-40">
                        <span className="truncate block max-w-40" title={order.custom_fields?.note || order.notes || ''}>
                          {order.custom_fields?.note || order.notes || ''}
                        </span>
                      </td>
                      {showCol('taxable') && <td className="px-3.5 py-3.5 text-right">{fmtINR((order.items || []).length ? t?.taxable : order.taxable_amount)}</td>}
                      {showCol('tax') && <td className="px-3.5 py-3.5 text-right">{fmtINR((order.items || []).length ? t?.tax : order.total_tax)}</td>}
                      <td className="px-3.5 py-3.5 whitespace-nowrap text-right font-semibold text-gray-800">{fmtINR(order.total_amount)}</td>
                      <td className="px-3.5 py-3.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${STATUS_META[st].pill}`}>
                          {STATUS_META[st].label}
                          {st === 'converted' && <ArrowLeftRight className="w-3 h-3" />}
                        </span>
                        {order.type === 'invoice' && order.dispatch && st !== 'cancelled' && (
                          <div
                            title={order.dispatch.status === 'done' ? [order.dispatch.courier, order.dispatch.tracking_no].filter(Boolean).join(' · ') : 'Waiting for the dispatch department'}
                            className={`mt-1 text-[10px] font-semibold ${order.dispatch.status === 'done' ? 'text-emerald-600' : 'text-amber-600'}`}
                          >
                            {order.dispatch.status === 'done' ? 'Dispatch Done' : 'Dispatch Pending'}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-3.5 whitespace-nowrap">
                        <div
                          title={order.staff_name || 'Unassigned'}
                          className="w-8 h-8 rounded-full bg-[#e8eaf6] text-[#3949ab] text-xs font-bold flex items-center justify-center uppercase shrink-0"
                        >
                          {getInitials(order.staff_name)}
                        </div>
                      </td>
                      <td className="px-3.5 py-3.5 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <button onClick={() => onOpenDetail(order)} title="View" className="p-1 rounded hover:bg-blue-50 text-[#1a237e] cursor-pointer">
                            <Info className="w-4 h-4" />
                          </button>
                          <SendMenu order={order} contact={c} company={company} />
                          <OrderRowActions
                            order={order}
                            onView={() => onOpenDetail(order)}
                            onDownload={() => printOrderDocument(order, c, company)}
                            onEdit={() => onOpenEdit(order)}
                            onConvert={onRequestConvert ? () => onRequestConvert(order) : undefined}
                            onRecordPayment={onRecordPaymentFor ? () => onRecordPaymentFor(order) : undefined}
                            onCancel={onRequestCancel ? () => onRequestCancel(order) : undefined}
                            onReopen={
                              onUpdateStatus
                                ? async () => {
                                    if (await confirmDialog(`Re-open Proforma Invoice ${docLabel(order)}?`, { title: 'Re-Open', confirmText: 'Re-Open', danger: false }))
                                      await onUpdateStatus(order.id, 'open');
                                  }
                                : undefined
                            }
                            onDelete={
                              canDelete && onDeleteOrder
                                ? async () => {
                                    if (
                                      await confirmDialog(
                                        `Delete ${order.type === 'invoice' ? 'Invoice' : 'Proforma Invoice'} ${docLabel(order)} permanently?${
                                          order.type === 'invoice' ? ' Its payments are deleted too.' : ''
                                        } This cannot be undone.`
                                      )
                                    )
                                      onDeleteOrder(order.id);
                                  }
                                : undefined
                            }
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {paginatedOrders.length === 0 && (
                  <tr>
                    <td colSpan={9 + optionalColCount} className="text-center py-16 text-gray-400 text-xs">
                      No {subTitle.toLowerCase()} match your current search or filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Payments table ── */}
        {subTab === 'payments' && (
          <div className="w-full flex-1 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#f8fafc] border-b border-gray-200 text-gray-700 font-semibold text-xs">
                <tr>
                  <th className="px-3.5 py-3.5">Date</th>
                  <th className="px-3.5 py-3.5">Invoice</th>
                  <th className="px-3.5 py-3.5">Contact</th>
                  <th className="px-3.5 py-3.5">Mode</th>
                  <th className="px-3.5 py-3.5 text-right">Amount (₹)</th>
                  <th className="px-3.5 py-3.5">Staff</th>
                  <th className="px-3.5 py-3.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {paginatedPayments.map((p) => {
                  const ord = findOrderByLabel(p.sales_id);
                  return (
                    <tr key={p.id} className="hover:bg-blue-50/20 transition-colors">
                      <td className="px-3.5 py-3.5 text-gray-700">{formatSalesDate(p.date)}</td>
                      <td className="px-3.5 py-3.5">
                        {ord ? (
                          <button onClick={() => onOpenDetail(ord)} className="font-bold text-[#1a237e] hover:underline cursor-pointer">
                            {p.sales_id}
                          </button>
                        ) : (
                          <span className="font-bold text-gray-700">{p.sales_id}</span>
                        )}
                      </td>
                      <td className="px-3.5 py-3.5">
                        <div className="font-semibold text-gray-700">{p.contact_name}</div>
                        {p.company_name && p.company_name !== p.contact_name && <div className="text-[11px] text-gray-500">{p.company_name}</div>}
                      </td>
                      <td className="px-3.5 py-3.5">
                        <span className="px-2 py-0.5 rounded text-[11px] border border-gray-400 text-gray-700">{p.mode}</span>
                      </td>
                      <td className="px-3.5 py-3.5 text-right font-bold text-gray-900">{fmtINR(p.amount)}</td>
                      <td className="px-3.5 py-3.5 whitespace-nowrap">
                        <div
                          title={p.staff_name || 'Staff'}
                          className="w-8 h-8 rounded-full bg-[#e8eaf6] text-[#3949ab] text-xs font-bold flex items-center justify-center uppercase shrink-0"
                        >
                          {getInitials(p.staff_name)}
                        </div>
                      </td>
                      <td className="px-3.5 py-3.5 text-right">
                        {/* "..." → Edit (mode / amount / date / payment status) · Delete */}
                        {onEditPayment && (
                          <PaymentRowMenu
                            onEdit={() => onEditPayment(p.id)}
                            onDelete={
                              canDelete && onDeletePayment
                                ? async () => {
                                    if (await confirmDialog(`Delete payment of ₹${fmtINR(p.amount)} against ${p.sales_id}?`)) onDeletePayment(p.id);
                                  }
                                : undefined
                            }
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredPayments.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center py-16 text-gray-400 text-xs">
                      No payment records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Pagination (totals are shown at the top-left) ── */}
        <div className="w-full px-4 py-3 bg-white border-t border-gray-200 flex flex-wrap items-center justify-end gap-3 text-xs text-gray-500">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Showing {totalItems === 0 ? 0 : (page - 1) * itemsPerPage + 1} - {Math.min(page * itemsPerPage, totalItems)} of {totalItems.toLocaleString()}
            </span>
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value));
                resetPage();
              }}
              className="border border-gray-300 rounded px-2 py-1 text-xs text-gray-700 bg-white cursor-pointer"
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              <button
                disabled={page === 1}
                onClick={() => setCurrentPage(Math.max(1, page - 1))}
                className="min-w-[28px] h-7 px-1.5 rounded flex items-center justify-center text-blue-600 hover:bg-gray-100 disabled:text-gray-300 disabled:cursor-not-allowed cursor-pointer"
                title="Previous page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              {getPageNumbers(page, totalPages).map((p, idx) =>
                typeof p === 'string' ? (
                  <span key={`e-${idx}`} className="px-1 text-gray-400">
                    ...
                  </span>
                ) : (
                  <button
                    key={`p-${p}`}
                    onClick={() => setCurrentPage(p)}
                    className={`min-w-[28px] h-7 px-2 rounded flex items-center justify-center text-xs cursor-pointer ${
                      p === page ? 'bg-[#1a237e] text-white font-semibold' : 'text-blue-600 hover:bg-gray-100'
                    }`}
                  >
                    {p}
                  </button>
                )
              )}
              <button
                disabled={page === totalPages || totalItems === 0}
                onClick={() => setCurrentPage(Math.min(totalPages, page + 1))}
                className="min-w-[28px] h-7 px-1.5 rounded flex items-center justify-center text-blue-600 hover:bg-gray-100 disabled:text-gray-300 disabled:cursor-not-allowed cursor-pointer"
                title="Next page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

    </div>
  );
};
