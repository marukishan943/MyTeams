import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Search,
  Plus,
  Send,
  MoreHorizontal,
  Edit2,
  Check,
  XCircle,
  RefreshCw,
  Eye,
  Filter,
  Calendar,
  Tag,
  User as UserIcon,
  Download,
  Upload,
  Contact,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Mail,
  Trash2,
  UserCheck,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { CrmConfig, Customer, SalesOrder } from '../../types/crm';
import type { PhoneOwner } from '../../services/phoneService';
import { customerExtras, extrasText } from '../../lib/extraContacts';
import { TotalsStrip } from '../common/TotalsStrip';
import { ToggleCustomerStatusModal } from './ToggleCustomerStatusModal';
import { ImportCustomersModal } from './ImportCustomersModal';
import { SendMessageModal, type MessageTarget } from '../leads/SendMessageModal';

import { confirmDialog } from '../common/confirmDialog';
interface CustomersListProps {
  customers: Customer[];
  /** sales documents, used for the Total / Paid / Due figures of the listed customers */
  orders?: SalesOrder[];
  config: CrmConfig;
  onOpenAdd: () => void;
  onOpenEdit: (customer: Customer) => void;
  onOpenDetail: (customer: Customer) => void;
  onDelete: (id: string) => void;
  onToggleStatus?: (customerId: string, newStatus: 'Active' | 'Inactive') => Promise<void> | void;
  onImport: (rows: Partial<Customer>[]) => Promise<number>;
  onBulkDelete: (ids: string[]) => Promise<void>;
  onBulkAssign: (ids: string[], staffName: string) => Promise<void>;
  onRefresh: () => void;
  isRefreshing?: boolean;
  staffList?: string[];
  /** import: which numbers already belong to a lead / customer (those rows are skipped) */
  checkNumbers?: (keys: string[]) => Promise<Map<string, PhoneOwner>>;
  /** false hides "Download All" (flag `admin_only_download`: only the Admin may download); default shown */
  canDownloadAll?: boolean;
}

// ── Columns: same list, order and defaults as UpTeams "Show" menu. ID and Staff are always shown. ──
type ColumnKey =
  | 'name' | 'company' | 'phone' | 'whatsapp' | 'email' | 'website' | 'gst' | 'location' | 'street' | 'area'
  | 'city' | 'state' | 'pincode' | 'country' | 'category' | 'active' | 'created_by' | 'created_at';

const COLUMNS: { key: ColumnKey; label: string; defaultVisible: boolean; center?: boolean }[] = [
  { key: 'name', label: 'Name', defaultVisible: true },
  { key: 'company', label: 'Company', defaultVisible: false },
  { key: 'phone', label: 'Phone', defaultVisible: false },
  { key: 'whatsapp', label: 'Whatsapp', defaultVisible: false },
  { key: 'email', label: 'Email', defaultVisible: false },
  { key: 'website', label: 'Website', defaultVisible: false },
  { key: 'gst', label: 'GST', defaultVisible: false },
  { key: 'location', label: 'Location', defaultVisible: true },
  { key: 'street', label: 'Street', defaultVisible: false },
  { key: 'area', label: 'Area', defaultVisible: true },
  { key: 'city', label: 'City', defaultVisible: false },
  { key: 'state', label: 'State', defaultVisible: false },
  { key: 'pincode', label: 'Pincode', defaultVisible: false },
  { key: 'country', label: 'Country', defaultVisible: false },
  { key: 'category', label: 'Category', defaultVisible: true },
  { key: 'active', label: 'Active', defaultVisible: true, center: true },
  { key: 'created_by', label: 'Created By', defaultVisible: false },
  { key: 'created_at', label: 'Created On', defaultVisible: false },
];

const COLS_STORAGE_KEY = 'myteams_customers_columns_v2';
const MULTI_STORAGE_KEY = 'myteams_customers_multiselect';
const defaultCols = () => new Set(COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));

// ── Date presets (UpTeams list) ──
type DatePreset =
  | 'all' | 'today' | 'yesterday' | 'tomorrow' | 'thisWeek' | 'lastWeek' | 'nextWeek'
  | 'thisMonth' | 'lastMonth' | 'nextMonth' | 'custom';
const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'thisWeek', label: 'This Week' },
  { id: 'lastWeek', label: 'Last Week' },
  { id: 'nextWeek', label: 'Next Week' },
  { id: 'thisMonth', label: 'This Month' },
  { id: 'lastMonth', label: 'Last Month' },
  { id: 'nextMonth', label: 'Next Month' },
  { id: 'custom', label: 'Custom Range' },
];

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function dateRange(preset: DatePreset, from: string, to: string): [number, number] | null {
  const now = new Date();
  const today = startOfDay(now).getTime();
  const day = 86400000;
  // Week starts on Monday
  const weekStart = today - ((now.getDay() + 6) % 7) * day;
  const month = (offset: number) => new Date(now.getFullYear(), now.getMonth() + offset, 1).getTime();
  switch (preset) {
    case 'today':
      return [today, today + day];
    case 'yesterday':
      return [today - day, today];
    case 'tomorrow':
      return [today + day, today + 2 * day];
    case 'thisWeek':
      return [weekStart, weekStart + 7 * day];
    case 'lastWeek':
      return [weekStart - 7 * day, weekStart];
    case 'nextWeek':
      return [weekStart + 7 * day, weekStart + 14 * day];
    case 'thisMonth':
      return [month(0), month(1)];
    case 'lastMonth':
      return [month(-1), month(0)];
    case 'nextMonth':
      return [month(1), month(2)];
    case 'custom': {
      const f = from ? startOfDay(new Date(from)).getTime() : -Infinity;
      const t = to ? startOfDay(new Date(to)).getTime() + day : Infinity;
      return [f, t];
    }
    default:
      return null;
  }
}

// ── Filter panel fields (UpTeams "Filter" dropdown) ──
type FilterKey =
  | 'customer_number' | 'name' | 'company' | 'phone' | 'email' | 'website' | 'street' | 'area'
  | 'city' | 'state' | 'pincode' | 'country';
const FILTER_FIELDS: { key: FilterKey; label: string }[] = [
  { key: 'customer_number', label: 'ID' },
  { key: 'name', label: 'Name' },
  { key: 'company', label: 'Company' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'website', label: 'Website' },
  { key: 'street', label: 'Street' },
  { key: 'area', label: 'Area' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'pincode', label: 'Pincode' },
  { key: 'country', label: 'Country' },
];
type FilterValues = Partial<Record<FilterKey, string>>;

const FALLBACK_CATEGORIES = [
  { name: 'New', color: '#007bff' },
  { name: 'Bronze', color: '#00bcd4' },
  { name: 'Silver', color: '#6c757d' },
  { name: 'Gold', color: '#ffb300' },
  { name: 'Platinum', color: '#4caf50' },
];

function getInitials(name?: string): string {
  if (!name) return '??';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function hexToRgba(hex: string, alpha: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Older records keep the full address in `address`; UpTeams shows it in the Area column. */
const areaText = (c: Customer) => c.area || c.address || '';

const fieldValue = (c: Customer, key: FilterKey): string => {
  if (key === 'area') return areaText(c);
  return String((c as unknown as Record<string, unknown>)[key] ?? '');
};

// "..." row menu (Edit / Inactive)
function CustomerRowActions({
  customer,
  onOpenEdit,
  onStartToggleStatus,
  onDelete,
}: {
  customer: Customer;
  onOpenEdit: (customer: Customer) => void;
  onStartToggleStatus: (customer: Customer) => void;
  /** shown only for Inactive customers (UpTeams: deactivate first, then delete) */
  onDelete?: (customer: Customer) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="p-1.5 rounded hover:bg-gray-100 text-[#1a237e] transition-colors cursor-pointer"
        title="More actions"
      >
        <MoreHorizontal className="w-4 h-4 text-[#1a237e]" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-36 bg-white rounded-md shadow-xl border border-gray-200 py-1.5 text-xs">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onOpenEdit(customer);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            <Edit2 className="w-4 h-4 text-[#1a237e]" />
            <span>Edit</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onStartToggleStatus(customer);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer"
          >
            {customer.status === 'Active' ? (
              <>
                <XCircle className="w-4 h-4 text-[#1a237e]" />
                <span>Inactive</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 text-emerald-600" />
                <span>Active</span>
              </>
            )}
          </button>
          {customer.status === 'Inactive' && onDelete && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onDelete(customer);
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-rose-600 hover:bg-rose-50 cursor-pointer"
            >
              <Trash2 className="w-4 h-4 text-rose-500" />
              <span>Delete</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Paper-plane row menu (Whatsapp / Email), like UpTeams
function SendMenu({ customer, onSend }: { customer: Customer; onSend: (channel: 'whatsapp' | 'email', c: Customer) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Send"
        className="p-1 rounded hover:bg-blue-50 text-[#1a237e] transition-colors cursor-pointer"
      >
        <Send className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-36 bg-white rounded-md shadow-xl border border-gray-200 py-1.5 text-xs">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onSend('whatsapp', customer);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer"
            title={customer.phone}
          >
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <span>Whatsapp</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
              onSend('email', customer);
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 hover:bg-gray-50 cursor-pointer"
            title={customer.email || ''}
          >
            <Mail className="w-4 h-4 text-[#1a237e]" />
            <span>Email</span>
          </button>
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

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, close]);
  return ref;
}

export const CustomersList: React.FC<CustomersListProps> = ({
  customers,
  orders = [],
  config,
  onOpenAdd,
  onOpenEdit,
  onOpenDetail,
  onDelete,
  onToggleStatus,
  onImport,
  onBulkDelete,
  onBulkAssign,
  onRefresh,
  isRefreshing = false,
  staffList = [],
  checkNumbers,
  canDownloadAll = true,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showDateMenu, setShowDateMenu] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [filterDraft, setFilterDraft] = useState<FilterValues>({});
  const [filters, setFilters] = useState<FilterValues>({});
  const [sort, setSort] = useState<{ key: ColumnKey | 'customer_number' | 'staff'; dir: 'asc' | 'desc' }>({ key: 'customer_number', dir: 'desc' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [showColumns, setShowColumns] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignStaff, setAssignStaff] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [message, setMessage] = useState<{ channel: 'whatsapp' | 'email'; target: MessageTarget } | null>(null);

  const [visibleCols, setVisibleCols] = useState<Set<ColumnKey>>(() => {
    try {
      const saved = localStorage.getItem(COLS_STORAGE_KEY);
      if (saved) return new Set(JSON.parse(saved) as ColumnKey[]);
    } catch (_) {
      /* ignore */
    }
    return defaultCols();
  });
  const [multiSelect, setMultiSelect] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MULTI_STORAGE_KEY) !== 'false';
    } catch (_) {
      return true;
    }
  });
  // Column menu edits a draft; "Save" applies it (UpTeams behaviour)
  const [colsDraft, setColsDraft] = useState<Set<ColumnKey>>(visibleCols);
  const [multiDraft, setMultiDraft] = useState(multiSelect);

  const [customerToToggle, setCustomerToToggle] = useState<Customer | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  const dateMenuRef = useOutsideClose(showDateMenu, () => setShowDateMenu(false));
  const columnsMenuRef = useOutsideClose(showColumns, () => setShowColumns(false));
  const filterMenuRef = useOutsideClose(showFilter, () => setShowFilter(false));

  useEffect(() => {
    try {
      localStorage.setItem(COLS_STORAGE_KEY, JSON.stringify([...visibleCols]));
      localStorage.setItem(MULTI_STORAGE_KEY, String(multiSelect));
    } catch (_) {
      /* ignore */
    }
  }, [visibleCols, multiSelect]);

  const resetPage = () => setCurrentPage(1);

  // Category tabs come from Settings → Customer Categories (with their colours)
  const categories = useMemo(() => {
    const list = [...config.customerCategories].sort((a, b) => a.order_no - b.order_no).map((c) => ({ name: c.name, color: c.color }));
    return list.length ? list : FALLBACK_CATEGORIES;
  }, [config.customerCategories]);
  const defaultCategory = config.customerCategories.find((c) => c.is_default)?.name || categories[0]?.name || 'New';
  const categoryOf = (c: Customer) => (c.category && categories.some((x) => x.name === c.category) ? c.category : defaultCategory);
  const colorOf = (name: string) => categories.find((c) => c.name === name)?.color || '#007bff';

  // Everything except the category tab (tab counts follow the other filters, like UpTeams)
  const baseFiltered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const range = dateRange(datePreset, dateFrom, dateTo);
    const activeFilters = Object.entries(filters).filter(([, v]) => v && v.trim()) as [FilterKey, string][];
    return customers.filter((cust) => {
      if (term) {
        const hay = [
          cust.customer_number, cust.name, cust.company, cust.phone, cust.email, cust.website,
          cust.address, cust.street, cust.area, cust.city, cust.state, cust.pincode, cust.staff_name, cust.gst, extrasText(customerExtras(cust)),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      if (statusFilter !== 'all' && cust.status !== statusFilter) return false;
      if (staffFilter !== 'all' && (cust.staff_name || '') !== staffFilter) return false;
      if (range) {
        const t = new Date(cust.created_at).getTime();
        if (t < range[0] || t >= range[1]) return false;
      }
      for (const [key, value] of activeFilters) {
        const v = value.trim().toLowerCase();
        const actual = fieldValue(cust, key).toLowerCase();
        if (key === 'customer_number' ? actual !== v : !actual.includes(v)) return false;
      }
      return true;
    });
  }, [customers, searchTerm, statusFilter, staffFilter, datePreset, dateFrom, dateTo, filters]);

  const tabCounts = useMemo(() => {
    const acc: Record<string, number> = { all: baseFiltered.length };
    baseFiltered.forEach((c) => {
      const k = categoryOf(c);
      acc[k] = (acc[k] || 0) + 1;
    });
    return acc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseFiltered, categories, defaultCategory]);

  const filteredCustomers = useMemo(() => {
    const list = categoryFilter === 'all' ? baseFiltered : baseFiltered.filter((c) => categoryOf(c) === categoryFilter);
    const val = (c: Customer): string | number => {
      switch (sort.key) {
        case 'customer_number':
          return parseInt(c.customer_number, 10) || 0;
        case 'created_at':
          return new Date(c.created_at).getTime() || 0;
        case 'active':
          return c.status === 'Active' ? 1 : 0;
        case 'staff':
          return (c.staff_name || '').toLowerCase();
        case 'location':
          return (c.lat_long || '').toLowerCase();
        case 'area':
          return areaText(c).toLowerCase();
        case 'whatsapp':
          return c.phone || '';
        case 'category':
          return categoryOf(c).toLowerCase();
        default:
          return String((c as unknown as Record<string, unknown>)[sort.key] ?? '').toLowerCase();
      }
    };
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseFiltered, categoryFilter, sort, categories, defaultCategory]);

  const totalPages = Math.ceil(filteredCustomers.length / itemsPerPage) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCustomers = filteredCustomers.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

  // Total / Paid / Due of the (non-cancelled) invoices of the customers in the current list
  const invoiceTotals = useMemo(() => {
    const ids = new Set(filteredCustomers.map((c) => c.id));
    let total = 0;
    let paid = 0;
    orders.forEach((o) => {
      if (o.type !== 'invoice' || o.status === 'cancelled' || !o.customer_id || !ids.has(o.customer_id)) return;
      total += Number(o.total_amount || 0);
      paid += Number(o.payment_amount || 0);
    });
    return { total, paid, due: Math.max(0, total - paid) };
  }, [filteredCustomers, orders]);

  const allOnPageSelected = paginatedCustomers.length > 0 && paginatedCustomers.every((c) => selected.has(c.id));
  const toggleSelectPage = () => {
    const next = new Set(selected);
    if (allOnPageSelected) paginatedCustomers.forEach((c) => next.delete(c.id));
    else paginatedCustomers.forEach((c) => next.add(c.id));
    setSelected(next);
  };
  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const toggleSort = (key: typeof sort.key) => {
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'created_at' || key === 'customer_number' ? 'desc' : 'asc' }
    );
  };

  const activeFilterCount = Object.values(filters).filter((v) => v && v.trim()).length;

  const applyFilters = () => {
    setFilters(filterDraft);
    setShowFilter(false);
    resetPage();
  };
  const resetFilters = () => {
    setFilterDraft({});
    setFilters({});
    resetPage();
  };

  const openColumns = () => {
    setColsDraft(new Set(visibleCols));
    setMultiDraft(multiSelect);
    setShowColumns((v) => !v);
  };

  const isVisible = (k: ColumnKey) => visibleCols.has(k);
  const visibleColumnDefs = COLUMNS.filter((c) => isVisible(c.key));

  const cellText = (c: Customer, key: ColumnKey): string => {
    switch (key) {
      case 'name':
        return c.name || '';
      case 'whatsapp':
        return c.phone || '';
      case 'location':
        return c.lat_long || '';
      case 'area':
        return areaText(c);
      case 'active':
        return c.status === 'Active' ? 'Yes' : 'No';
      case 'category':
        return categoryOf(c);
      case 'created_at':
        return c.created_at ? new Date(c.created_at).toLocaleString('en-GB') : '';
      default:
        return String((c as unknown as Record<string, unknown>)[key] ?? '');
    }
  };

  // Excel export uses the columns currently shown, like UpTeams
  const handleDownloadAll = () => {
    if (filteredCustomers.length === 0) {
      alert('No customers available to download.');
      return;
    }
    const exportRows = filteredCustomers.map((c) => {
      const row: Record<string, string> = { ID: c.customer_number || '' };
      visibleColumnDefs.forEach((col) => {
        row[col.label] = cellText(c, col.key);
      });
      row.Staff = c.staff_name || '';
      return row;
    });
    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const keys = Object.keys(exportRows[0] || {});
    worksheet['!cols'] = keys.map((key) => {
      let maxLen = key.length;
      for (const row of exportRows) maxLen = Math.max(maxLen, Math.min(String(row[key] ?? '').length, 60));
      return { wch: Math.max(maxLen + 3, 10) };
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');
    XLSX.writeFile(workbook, 'Customers.xlsx');
  };

  const handleConfirmToggle = async (customerId: string, targetStatus: 'Active' | 'Inactive') => {
    if (!onToggleStatus) return;
    setIsUpdatingStatus(true);
    try {
      await onToggleStatus(customerId, targetStatus);
    } finally {
      setIsUpdatingStatus(false);
      setCustomerToToggle(null);
    }
  };

  const runBulkDelete = async () => {
    // Only Inactive customers can be deleted (UpTeams rule)
    const chosen = customers.filter((c) => selected.has(c.id));
    const deletable = chosen.filter((c) => c.status === 'Inactive');
    const activeCount = chosen.length - deletable.length;
    if (!deletable.length) {
      await confirmDialog(
        `The selected customers are Active.\nMark them Inactive first, then delete.`,
        { title: 'Cannot Delete', confirmText: 'OK', cancelText: 'Close', danger: false }
      );
      return;
    }
    const msg =
      `Are you sure want to delete (${deletable.length}) Inactive Customers?` +
      (activeCount ? `\n${activeCount} Active customer(s) will be skipped.` : '') +
      `\nThis cannot be undone.`;
    if (!(await confirmDialog(msg, { title: 'Delete Customers?', confirmText: 'Yes, Delete', cancelText: 'No' }))) return;
    setBulkBusy(true);
    try {
      await onBulkDelete(deletable.map((c) => c.id));
      setSelected(new Set());
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkAssign = async () => {
    if (!assignStaff) return;
    setBulkBusy(true);
    try {
      await onBulkAssign([...selected], assignStaff);
      setSelected(new Set());
      setAssignOpen(false);
      setAssignStaff('');
    } finally {
      setBulkBusy(false);
    }
  };

  const openMessage = (channel: 'whatsapp' | 'email', c: Customer) =>
    setMessage({
      channel,
      target: { name: c.name, company: c.company, phone: c.phone, email: c.email, staffName: c.staff_name, id: c.customer_number },
    });

  const CategoryPill = ({ name }: { name: string }) => {
    const color = colorOf(name);
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap"
        style={{ color, backgroundColor: hexToRgba(color, 0.18) }}
      >
        {name}
      </span>
    );
  };

  const renderCell = (c: Customer, key: ColumnKey) => {
    switch (key) {
      case 'name':
        return (
          <div>
            <div className="font-semibold text-gray-700 text-xs max-w-56 truncate" title={c.name}>{c.name}</div>
            {c.company && <div className="text-gray-500 text-[11px] max-w-56 truncate mt-0.5">{c.company}</div>}
          </div>
        );
      case 'phone':
        return c.phone ? <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap text-[#3949ab] hover:underline">{c.phone}</a> : null;
      case 'whatsapp':
        return c.phone ? (
          <button onClick={(e) => { e.stopPropagation(); openMessage('whatsapp', c); }} className="whitespace-nowrap text-emerald-700 hover:underline cursor-pointer">
            {c.phone}
          </button>
        ) : null;
      case 'email':
        return c.email ? <a href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()} className="truncate block max-w-44 text-[#3949ab] hover:underline">{c.email}</a> : null;
      case 'website':
        return <span className="truncate block max-w-40 text-gray-600">{c.website || ''}</span>;
      case 'location':
        return c.lat_long ? (
          <a
            href={`https://www.google.com/maps?q=${encodeURIComponent(c.lat_long)}`}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="whitespace-nowrap text-[#3949ab] hover:underline"
          >
            {c.lat_long}
          </a>
        ) : null;
      case 'area':
        return <span className="line-clamp-2 leading-relaxed text-gray-700 max-w-md">{areaText(c)}</span>;
      case 'category':
        return <CategoryPill name={categoryOf(c)} />;
      case 'active':
        return c.status === 'Active' ? <Check className="w-4 h-4 text-[#7b1fa2] mx-auto stroke-[2.5]" /> : null;
      case 'gst':
        return <span className="font-mono text-gray-700">{c.gst || ''}</span>;
      case 'created_at':
        return (
          <span className="whitespace-nowrap text-gray-700">
            {c.created_at ? new Date(c.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
          </span>
        );
      default:
        return <span className="text-gray-700">{cellText(c, key)}</span>;
    }
  };

  const SortHead = ({ k, label, center }: { k: typeof sort.key; label: string; center?: boolean }) => (
    <th className={`px-3.5 py-3 whitespace-nowrap ${center ? 'text-center' : ''}`}>
      <button onClick={() => toggleSort(k)} className={`flex items-center gap-1.5 text-gray-700 cursor-pointer ${center ? 'mx-auto' : ''}`}>
        <span>{label}</span>
        <span className={sort.key === k ? 'text-[#1a237e]' : 'text-gray-300'}>{sort.key === k ? (sort.dir === 'asc' ? '▲' : '▼') : '⇅'}</span>
      </button>
    </th>
  );

  const selectCls = 'bg-transparent outline-none text-xs text-gray-700 cursor-pointer pr-1';
  const filterBox = 'flex items-center border border-gray-300 rounded px-2.5 py-1.5 bg-white text-xs text-gray-700';
  const iconBtn = 'p-1.5 rounded bg-[#1a237e] hover:bg-[#151c65] text-white transition-colors cursor-pointer shadow-2xs relative';
  const colCount = visibleColumnDefs.length + 3 + (multiSelect ? 1 : 0);

  return (
    <div className="w-full bg-white flex flex-col min-h-screen text-gray-800">
      {/* ── TOP HEADER BAR ── */}
      <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2.5 shadow-2xs">
        <div className="flex items-center gap-2 mr-1">
          <div className="w-7 h-7 rounded-md bg-[#1a237e] text-white flex items-center justify-center font-bold text-xs shadow-2xs">
            <Contact className="w-4 h-4 fill-white" />
          </div>
          <span className="text-base font-bold text-gray-900 tracking-tight">Customers</span>
        </div>

        {canDownloadAll && (
          <button
            onClick={handleDownloadAll}
            title="Download the filtered customers (shown columns) in Excel format"
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download All</span>
          </button>
        )}

        {/* Search */}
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

        {/* Date (created on) */}
        <div className="relative" ref={dateMenuRef}>
          <button className={`${filterBox} gap-2 cursor-pointer min-w-28 justify-between`} onClick={() => setShowDateMenu((v) => !v)} title="Created On">
            <span>
              {datePreset === 'custom' && (dateFrom || dateTo) ? `${dateFrom || '…'} → ${dateTo || '…'}` : DATE_PRESETS.find((d) => d.id === datePreset)?.label}
            </span>
            <Calendar className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          </button>
          {showDateMenu && (
            <div className="absolute left-0 top-9 z-40 w-48 bg-white border border-gray-200 rounded-md shadow-xl p-1.5 text-xs">
              {DATE_PRESETS.map((d) => (
                <button
                  key={d.id}
                  onClick={() => {
                    setDatePreset(d.id);
                    resetPage();
                    if (d.id !== 'custom') setShowDateMenu(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded cursor-pointer ${datePreset === d.id ? 'bg-[#1a237e] text-white' : 'hover:bg-gray-50'}`}
                >
                  {d.label}
                </button>
              ))}
              {datePreset === 'custom' && (
                <div className="pt-2 mt-1 border-t border-gray-100 space-y-1.5">
                  <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); resetPage(); }} className="w-full border border-gray-300 rounded p-1.5" />
                  <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); resetPage(); }} className="w-full border border-gray-300 rounded p-1.5" />
                  <button onClick={() => setShowDateMenu(false)} className="w-full bg-[#1a237e] text-white rounded py-1.5 font-semibold cursor-pointer">Apply</button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Status */}
        <div className={filterBox}>
          <select className={selectCls} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); resetPage(); }}>
            <option value="all">Status: All</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          <Tag className="w-3.5 h-3.5 text-gray-400 shrink-0" />
        </div>

        {/* Staff */}
        <div className={filterBox}>
          <select className={selectCls} value={staffFilter} onChange={(e) => { setStaffFilter(e.target.value); resetPage(); }}>
            <option value="all">Staff: All</option>
            {staffList.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
          <UserIcon className="w-3.5 h-3.5 text-gray-400 shrink-0" />
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          {/* Filter dropdown */}
          <div className="relative" ref={filterMenuRef}>
            <button
              title="Filter"
              onClick={() => {
                setFilterDraft(filters);
                setShowFilter((v) => !v);
              }}
              className={iconBtn}
            >
              <Filter className="w-3.5 h-3.5" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {showFilter && (
              <div className="absolute right-0 top-9 z-40 w-64 bg-white border border-gray-200 rounded-md shadow-xl text-xs">
                <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100">
                  <span className="font-bold text-gray-800">Filter</span>
                  <button onClick={resetFilters} className="text-[#1a237e] font-semibold hover:underline cursor-pointer">Reset</button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyFilters();
                  }}
                >
                  <div className="p-3 space-y-2 max-h-80 overflow-y-auto">
                    {FILTER_FIELDS.map((f) => (
                      <input
                        key={f.key}
                        placeholder={f.label}
                        value={filterDraft[f.key] || ''}
                        onChange={(e) => setFilterDraft({ ...filterDraft, [f.key]: e.target.value })}
                        className="w-full border border-gray-300 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-[#1a237e] outline-none"
                      />
                    ))}
                  </div>
                  <div className="px-3 py-2 border-t border-gray-100">
                    <button type="submit" className="px-4 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded font-semibold cursor-pointer">Apply</button>
                  </div>
                </form>
              </div>
            )}
          </div>

          <button title="Refresh" onClick={onRefresh} disabled={isRefreshing} className={iconBtn}>
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>

          {/* Column visibility ("Show") */}
          <div className="relative" ref={columnsMenuRef}>
            <button title="Column Visibility" onClick={openColumns} className={iconBtn}>
              <Eye className="w-3.5 h-3.5" />
            </button>
            {showColumns && (
              <div className="absolute right-0 top-9 z-40 w-56 bg-white border border-gray-200 rounded-md shadow-xl text-xs">
                <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100">
                  <span className="font-bold text-gray-800">Show</span>
                  <button
                    onClick={() => {
                      setColsDraft(defaultCols());
                      setMultiDraft(true);
                    }}
                    className="text-[#1a237e] font-semibold hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
                <div className="p-1.5 max-h-80 overflow-y-auto">
                  {[{ key: 'multi' as const, label: 'Multiple Selection' }, ...COLUMNS].map((c) => {
                    const on = c.key === 'multi' ? multiDraft : colsDraft.has(c.key);
                    return (
                      <label key={c.key} className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-gray-50 rounded cursor-pointer">
                        <span>{c.label}</span>
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={on}
                          onChange={() => {
                            if (c.key === 'multi') return setMultiDraft(!multiDraft);
                            const next = new Set(colsDraft);
                            if (next.has(c.key)) next.delete(c.key);
                            else next.add(c.key);
                            setColsDraft(next);
                          }}
                        />
                        <span className={`relative w-8 h-4 rounded-full transition-colors ${on ? 'bg-[#1a237e]' : 'bg-gray-300'}`}>
                          <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="px-3 py-2 border-t border-gray-100">
                  <button
                    onClick={() => {
                      setVisibleCols(new Set(colsDraft));
                      setMultiSelect(multiDraft);
                      if (!multiDraft) setSelected(new Set());
                      setShowColumns(false);
                    }}
                    className="px-4 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={() => setImportOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import</span>
          </button>
          <button
            onClick={onOpenAdd}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Customer</span>
          </button>
        </div>
      </div>

      {/* ── TOTALS (top-left): invoices of the listed customers ── */}
      <TotalsStrip
        items={[
          { label: 'Total', value: invoiceTotals.total, tone: 'blue' },
          { label: 'Paid', value: invoiceTotals.paid, tone: 'green' },
          { label: 'Due', value: invoiceTotals.due, tone: 'amber' },
        ]}
      />

      {/* ── CATEGORY TABS + BULK ACTIONS ── */}
      <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2">
        {[{ name: 'all', label: 'All', color: '#1a237e' }, ...categories.map((c) => ({ ...c, label: c.name }))].map((tab) => {
          const isActive = categoryFilter === tab.name;
          return (
            <button
              key={tab.name}
              onClick={() => {
                setCategoryFilter(tab.name);
                resetPage();
              }}
              className="px-2.5 py-1 rounded text-xs font-bold whitespace-nowrap transition-all cursor-pointer border"
              style={
                isActive
                  ? { backgroundColor: tab.color, color: '#fff', borderColor: tab.color }
                  : { backgroundColor: hexToRgba(tab.color, 0.08), color: tab.color, borderColor: hexToRgba(tab.color, 0.6) }
              }
            >
              {tab.label} {tabCounts[tab.name] ?? 0}
            </button>
          );
        })}

        {multiSelect && selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 ml-2 text-xs">
            <button
              disabled={bulkBusy}
              onClick={runBulkDelete}
              className="flex items-center gap-1 px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete ({selected.size})
            </button>
            {assignOpen ? (
              <>
                <select value={assignStaff} onChange={(e) => setAssignStaff(e.target.value)} className="border border-gray-300 rounded px-2 py-1 bg-white">
                  <option value="">Please Select</option>
                  {staffList.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <button disabled={!assignStaff || bulkBusy} onClick={runBulkAssign} className="px-3 py-1 bg-[#1a237e] text-white rounded font-semibold disabled:opacity-50 cursor-pointer">
                  {bulkBusy ? 'Assigning…' : 'Assign'}
                </button>
                <button onClick={() => setAssignOpen(false)} className="px-3 py-1 border border-gray-300 bg-white rounded cursor-pointer">Cancel</button>
              </>
            ) : (
              <button onClick={() => setAssignOpen(true)} className="flex items-center gap-1 px-3 py-1 bg-[#1a237e] hover:bg-[#151c65] text-white rounded font-semibold cursor-pointer">
                <UserCheck className="w-3.5 h-3.5" /> Assign ({selected.size})
              </button>
            )}
            {selected.size < filteredCustomers.length && (
              <button onClick={() => setSelected(new Set(filteredCustomers.map((c) => c.id)))} className="text-[#1a237e] underline cursor-pointer">
                Select all {filteredCustomers.length.toLocaleString()}
              </button>
            )}
            <button onClick={() => setSelected(new Set())} className="text-gray-500 hover:text-gray-800 cursor-pointer">Clear</button>
          </div>
        )}
      </div>

      {/* ── CUSTOMERS TABLE ── */}
      <div className="w-full flex-1 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="bg-[#f8fafc] border-b border-gray-200 text-gray-600 font-semibold text-xs">
            <tr>
              {multiSelect && (
                <th className="pl-4 pr-1 py-3 w-8">
                  <input type="checkbox" checked={allOnPageSelected} onChange={toggleSelectPage} className="cursor-pointer" />
                </th>
              )}
              <SortHead k="customer_number" label="ID" />
              {visibleColumnDefs.map((c) => (
                <SortHead key={c.key} k={c.key} label={c.label} center={c.center} />
              ))}
              <SortHead k="staff" label="Staff" />
              <th className="px-3.5 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 bg-white">
            {paginatedCustomers.map((cust) => {
              const isSelected = selected.has(cust.id);
              return (
                <tr
                  key={cust.id}
                  className={`transition-colors cursor-pointer ${isSelected ? 'bg-blue-50/60' : 'hover:bg-blue-50/20'}`}
                  onClick={() => onOpenDetail(cust)}
                >
                  {multiSelect && (
                    <td className="pl-4 pr-1 py-3" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(cust.id)} className="cursor-pointer" />
                    </td>
                  )}
                  <td className="px-3.5 py-3 whitespace-nowrap">
                    <span className="text-[#1a237e] font-bold">{cust.customer_number}</span>
                  </td>
                  {visibleColumnDefs.map((c) => (
                    <td key={c.key} className={`px-3.5 py-3 ${c.center ? 'text-center' : ''}`}>
                      {renderCell(cust, c.key)}
                    </td>
                  ))}
                  <td className="px-3.5 py-3">
                    <div
                      title={cust.staff_name || 'Unassigned'}
                      className="w-8 h-8 rounded-full bg-[#e8eaf6] text-[#3949ab] text-xs font-bold flex items-center justify-center uppercase shrink-0"
                    >
                      {getInitials(cust.staff_name)}
                    </div>
                  </td>
                  <td className="px-3.5 py-3 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1.5">
                      <SendMenu customer={cust} onSend={openMessage} />
                      <CustomerRowActions
                        customer={cust}
                        onOpenEdit={onOpenEdit}
                        onStartToggleStatus={(c) => setCustomerToToggle(c)}
                        onDelete={async (c) => {
                          const ok = await confirmDialog(
                            `Delete customer #${c.customer_number} (${c.name})?\nThis permanently removes the customer and cannot be undone.`,
                            { title: 'Delete Customer?', confirmText: 'Yes, Delete', cancelText: 'No, Keep' }
                          );
                          if (ok) onDelete(c.id);
                        }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}

            {paginatedCustomers.length === 0 && (
              <tr>
                <td colSpan={colCount} className="text-center py-16 text-gray-400 text-xs">
                  No records found
                  {activeFilterCount > 0 && (
                    <button onClick={resetFilters} className="ml-2 text-[#1a237e] underline cursor-pointer">Reset filters</button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ── BOTTOM BAR: PAGINATION ── */}
      <div className="w-full px-4 py-3 border-t border-gray-200 flex flex-wrap items-center justify-end gap-3 text-xs text-gray-500 bg-white">
        <span>
          Showing {filteredCustomers.length === 0 ? 0 : (safePage - 1) * itemsPerPage + 1} - {Math.min(safePage * itemsPerPage, filteredCustomers.length)} of{' '}
          {filteredCustomers.length.toLocaleString()}
        </span>
        <select
          value={itemsPerPage}
          onChange={(e) => {
            setItemsPerPage(Number(e.target.value));
            resetPage();
          }}
          className="border border-gray-300 rounded px-2 py-1 text-xs text-gray-700 bg-white focus:outline-none focus:ring-1 focus:ring-[#1a237e] cursor-pointer"
        >
          <option value={10}>10</option>
          <option value={25}>25</option>
          <option value={50}>50</option>
          <option value={100}>100</option>
        </select>
        <div className="flex items-center gap-1">
          <button
            disabled={safePage === 1}
            onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
            className="min-w-[28px] h-7 px-1.5 rounded flex items-center justify-center text-blue-600 hover:bg-gray-100 disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors"
            title="Previous page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          {getPageNumbers(safePage, totalPages).map((p, idx) =>
            typeof p === 'string' ? (
              <span key={`ellipsis-${idx}`} className="px-1 text-gray-400 select-none">…</span>
            ) : (
              <button
                key={`page-${p}`}
                onClick={() => setCurrentPage(p)}
                className={`min-w-[28px] h-7 px-2 rounded flex items-center justify-center text-xs transition-colors cursor-pointer ${
                  p === safePage ? 'bg-[#1a237e] text-white font-semibold shadow-xs' : 'text-blue-600 hover:bg-gray-100'
                }`}
              >
                {p}
              </button>
            )
          )}
          <button
            disabled={safePage === totalPages || filteredCustomers.length === 0}
            onClick={() => setCurrentPage(Math.min(totalPages, safePage + 1))}
            className="min-w-[28px] h-7 px-1.5 rounded flex items-center justify-center text-blue-600 hover:bg-gray-100 disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors"
            title="Next page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <ToggleCustomerStatusModal
        customer={customerToToggle}
        isOpen={!!customerToToggle}
        onClose={() => setCustomerToToggle(null)}
        onConfirm={handleConfirmToggle}
        isUpdating={isUpdatingStatus}
      />

      <ImportCustomersModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        categories={categories.map((c) => c.name)}
        staffList={staffList}
        onImport={onImport}
        checkNumbers={checkNumbers}
      />

      <SendMessageModal
        isOpen={!!message}
        onClose={() => setMessage(null)}
        channel={message?.channel || 'whatsapp'}
        module="Customers"
        target={message?.target || null}
      />
    </div>
  );
};
