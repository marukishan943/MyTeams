import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Search,
  Plus,
  MoreHorizontal,
  Edit2,
  Trash2,
  CornerUpRight,
  RefreshCw,
  Eye,
  Filter,
  Calendar,
  Tag,
  User as UserIcon,
  Download,
  Upload,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Mail,
  UserCheck,
  X,
  Star,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { CrmConfig, Lead } from '../../types/crm';
import { ConvertLeadModal } from './ConvertLeadModal';
import { SendMessageModal, type MessageTarget } from './SendMessageModal';
import { ImportLeadsModal } from './ImportLeadsModal';
import type { PhoneOwner } from '../../services/phoneService';
import { extrasText, leadExtras } from '../../lib/extraContacts';

import { confirmDialog } from '../common/confirmDialog';
import { TotalsStrip } from '../common/TotalsStrip';
interface LeadsListProps {
  leads: Lead[];
  config: CrmConfig;
  onOpenAdd: () => void;
  onOpenEdit: (lead: Lead) => void;
  onOpenDetail: (lead: Lead) => void;
  onDelete: (id: string) => void;
  onBulkDelete: (ids: string[]) => Promise<void>;
  onBulkAssign: (ids: string[], staffName: string) => Promise<void>;
  onImport: (rows: Partial<Lead>[]) => Promise<number>;
  onRefresh: () => void;
  isRefreshing?: boolean;
  onConvertToCustomer?: (lead: Lead) => Promise<void> | void;
  staffList: string[];
  /** flag `phone_country_code`: adds a Country filter (default off) */
  countryFilterEnabled?: boolean;
  /** import: which numbers already belong to a lead / customer (those rows are skipped) */
  checkNumbers?: (keys: string[]) => Promise<Map<string, PhoneOwner>>;
  /** false hides "Download All" (flag `admin_only_download`: only the Admin may download); default shown */
  canDownloadAll?: boolean;
  /** opened from a dashboard click: resets the filters and applies this stage / country (nonce makes each click count) */
  preset?: { stage?: string; country?: string; ids?: string[]; label?: string; nonce: number } | null;
}

// ── Columns (UpTeams list columns + optional extras) ──
type StaticColumnKey =
  | 'date' | 'lead_number' | 'name' | 'company' | 'phone' | 'email' | 'title' | 'note' | 'city' | 'stage' | 'staff'
  | 'source' | 'rating' | 'value' | 'area' | 'state' | 'country' | 'created_by' | 'created_at';
/** Lead custom fields are extra columns keyed "cf:<field_key>" (hidden until switched on in the eye menu). */
type ColumnKey = StaticColumnKey | `cf:${string}`;

const COLUMNS: { key: ColumnKey; label: string; defaultVisible: boolean }[] = [
  { key: 'date', label: 'Date', defaultVisible: true },
  { key: 'lead_number', label: 'ID', defaultVisible: true },
  { key: 'name', label: 'Name', defaultVisible: true },
  { key: 'company', label: 'Company', defaultVisible: true },
  { key: 'phone', label: 'Phone', defaultVisible: true },
  { key: 'email', label: 'Email', defaultVisible: true },
  { key: 'title', label: 'Title', defaultVisible: true },
  { key: 'note', label: 'Note', defaultVisible: true },
  { key: 'city', label: 'City', defaultVisible: true },
  { key: 'stage', label: 'Stage', defaultVisible: true },
  { key: 'staff', label: 'Staff', defaultVisible: true },
  { key: 'source', label: 'Source', defaultVisible: false },
  { key: 'rating', label: 'Rating', defaultVisible: false },
  { key: 'value', label: 'Value (₹)', defaultVisible: false },
  { key: 'area', label: 'Area', defaultVisible: false },
  { key: 'state', label: 'State', defaultVisible: false },
  { key: 'country', label: 'Country', defaultVisible: false },
  { key: 'created_by', label: 'Created By', defaultVisible: false },
  { key: 'created_at', label: 'Created At', defaultVisible: false },
];

const COLS_STORAGE_KEY = 'myteams_leads_columns';

type DatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom';
const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 Days' },
  { id: 'last30', label: 'Last 30 Days' },
  { id: 'thisMonth', label: 'This Month' },
  { id: 'lastMonth', label: 'Last Month' },
  { id: 'custom', label: 'Custom Range' },
];

function getInitials(name?: string): string {
  if (!name) return '??';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const leadDate = (l: Lead) => l.date || l.created_at;

function formatListDate(dateStr?: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
    .replace(',', '');
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function dateRange(preset: DatePreset, from: string, to: string): [number, number] | null {
  const now = new Date();
  const today = startOfDay(now).getTime();
  const day = 86400000;
  switch (preset) {
    case 'today':
      return [today, today + day];
    case 'yesterday':
      return [today - day, today];
    case 'last7':
      return [today - 6 * day, today + day];
    case 'last30':
      return [today - 29 * day, today + day];
    case 'thisMonth':
      return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), today + day];
    case 'lastMonth':
      return [new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(), new Date(now.getFullYear(), now.getMonth(), 1).getTime()];
    case 'custom': {
      const f = from ? startOfDay(new Date(from)).getTime() : -Infinity;
      const t = to ? startOfDay(new Date(to)).getTime() + day : Infinity;
      return [f, t];
    }
    default:
      return null;
  }
}

function hexToRgba(hex: string, alpha: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Dropdown menu for each row's "..." button
function RowActionsMenu({
  lead,
  onOpenEdit,
  onDelete,
  onStartConvert,
  onWhatsApp,
  onEmail,
}: {
  lead: Lead;
  onOpenEdit: (lead: Lead) => void;
  onDelete: (id: string) => void;
  onStartConvert: (lead: Lead) => void;
  onWhatsApp: (lead: Lead) => void;
  onEmail: (lead: Lead) => void;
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

  const item = (icon: React.ReactNode, label: string, action: () => void, danger = false) => (
    <button
      onClick={(e) => {
        e.stopPropagation();
        setOpen(false);
        action();
      }}
      className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-gray-700 cursor-pointer ${
        danger ? 'hover:bg-rose-50 hover:text-rose-600' : 'hover:bg-gray-50'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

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
        <div className="absolute right-0 top-8 z-50 w-52 bg-white rounded-md shadow-xl border border-gray-200 py-1.5 text-xs">
          {item(<MessageCircle className="w-4 h-4 text-emerald-600" />, 'Whatsapp', () => onWhatsApp(lead))}
          {item(<Mail className="w-4 h-4 text-[#1a237e]" />, 'Email', () => onEmail(lead))}
          {item(<Edit2 className="w-4 h-4 text-[#1a237e]" />, 'Edit', () => onOpenEdit(lead))}
          {item(<CornerUpRight className="w-4 h-4 text-[#1a237e]" />, 'Convert to Customer', () => onStartConvert(lead))}
          {item(<Trash2 className="w-4 h-4 text-[#1a237e]" />, 'Delete', async () => {
            if ((await confirmDialog(`Delete lead #${lead.lead_number} (${lead.name})?`))) onDelete(lead.id);
          }, true)}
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

export const LeadsList: React.FC<LeadsListProps> = ({
  leads,
  config,
  onOpenAdd,
  onOpenEdit,
  onOpenDetail,
  onDelete,
  onBulkDelete,
  onBulkAssign,
  onImport,
  onRefresh,
  isRefreshing,
  onConvertToCustomer,
  staffList,
  countryFilterEnabled = false,
  checkNumbers,
  canDownloadAll = true,
  preset,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [countryFilter, setCountryFilter] = useState<string>('all');
  const columnsMenuRef = useRef<HTMLDivElement>(null);
  // only these leads (a number clicked on the dashboard); cleared with "Clear filters"
  const [idsFilter, setIdsFilter] = useState<{ ids: Set<string>; label: string } | null>(null);
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showDateMenu, setShowDateMenu] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [adv, setAdv] = useState({ city: '', state: '', title: '', minRating: 0, campaign: '' });
  const [sort, setSort] = useState<{ key: ColumnKey; dir: 'asc' | 'desc' }>({ key: 'date', dir: 'desc' });
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showColumns, setShowColumns] = useState(false);
  const [visibleCols, setVisibleCols] = useState<Set<ColumnKey>>(() => {
    try {
      const saved = localStorage.getItem(COLS_STORAGE_KEY);
      if (saved) return new Set(JSON.parse(saved) as ColumnKey[]);
    } catch (_) {
      /* ignore */
    }
    return new Set(COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key));
  });
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignStaff, setAssignStaff] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [message, setMessage] = useState<{ channel: 'whatsapp' | 'email'; target: MessageTarget } | null>(null);

  const [leadToConvert, setLeadToConvert] = useState<Lead | null>(null);
  const [isConverting, setIsConverting] = useState(false);

  const stageByKey = useMemo(() => {
    const m: Record<string, CrmConfig['stages'][number]> = {};
    config.stages.forEach((s) => (m[s.key] = s));
    return m;
  }, [config.stages]);
  const sourceName = (key: string) => config.sources.find((s) => s.key === key)?.name || key || '—';
  const stageName = (key: string) => stageByKey[key]?.name || key;
  const sortedStages = useMemo(() => [...config.stages].sort((a, b) => a.order_no - b.order_no), [config.stages]);

  // Custom fields of leads can be shown as columns too (off until chosen)
  const allColumns = useMemo(
    () => [
      ...COLUMNS,
      ...config.customFields
        .filter((f) => f.module === 'lead' && !['reference', 'note', 'image'].includes(f.field_key))
        .map((f) => ({ key: `cf:${f.field_key}` as ColumnKey, label: f.label, defaultVisible: false })),
    ],
    [config.customFields]
  );

  const countries = useMemo(
    () => [...new Set(leads.map((l) => (l.country || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [leads]
  );

  // Close the eye (column visibility) menu when clicking anywhere outside it
  useEffect(() => {
    if (!showColumns) return;
    const handler = (e: MouseEvent) => {
      if (columnsMenuRef.current && !columnsMenuRef.current.contains(e.target as Node)) setShowColumns(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showColumns]);

  useEffect(() => {
    try {
      localStorage.setItem(COLS_STORAGE_KEY, JSON.stringify([...visibleCols]));
    } catch (_) {
      /* ignore */
    }
  }, [visibleCols]);

  const resetPage = () => setCurrentPage(1);

  // Everything except the stage tab (used for tab counts, like UpTeams)
  const baseFiltered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const range = dateRange(datePreset, dateFrom, dateTo);
    return leads.filter((lead) => {
      if (idsFilter && !idsFilter.ids.has(lead.id)) return false;
      if (term) {
        const hay = [
          lead.name, lead.company, lead.phone, lead.lead_number, lead.email, lead.title, lead.note,
          lead.city, lead.state, lead.area, lead.staff_name, extrasText(leadExtras(lead)),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      if (statusFilter !== 'all') {
        const closed = stageByKey[lead.stage]?.status === 'closed';
        if (statusFilter === 'open' ? closed : !closed) return false;
      }
      if (sourceFilter !== 'all' && lead.source !== sourceFilter) return false;
      if (staffFilter !== 'all' && (lead.staff_name || '') !== staffFilter) return false;
      if (countryFilterEnabled && countryFilter !== 'all' && (lead.country || '').trim() !== countryFilter) return false;
      if (range) {
        const t = new Date(leadDate(lead)).getTime();
        if (t < range[0] || t >= range[1]) return false;
      }
      if (adv.city && !(lead.city || '').toLowerCase().includes(adv.city.toLowerCase())) return false;
      if (adv.state && !(lead.state || '').toLowerCase().includes(adv.state.toLowerCase())) return false;
      if (adv.title && !(lead.title || '').toLowerCase().includes(adv.title.toLowerCase())) return false;
      if (adv.campaign && (lead.campaign || '') !== adv.campaign) return false;
      if (adv.minRating && (lead.rating || 0) < adv.minRating) return false;
      return true;
    });
  }, [leads, searchTerm, statusFilter, sourceFilter, staffFilter, countryFilter, countryFilterEnabled, datePreset, dateFrom, dateTo, adv, stageByKey, idsFilter]);

  const stageCounts = useMemo(() => {
    const acc: Record<string, number> = { all: baseFiltered.length };
    baseFiltered.forEach((l) => (acc[l.stage] = (acc[l.stage] || 0) + 1));
    return acc;
  }, [baseFiltered]);

  const filteredLeads = useMemo(() => {
    const list = stageFilter === 'all' ? baseFiltered : baseFiltered.filter((l) => l.stage === stageFilter);
    const val = (l: Lead): string | number => {
      switch (sort.key) {
        case 'date':
          return new Date(leadDate(l)).getTime() || 0;
        case 'created_at':
          return new Date(l.created_at).getTime() || 0;
        case 'lead_number':
          return parseInt(l.lead_number, 10) || 0;
        case 'rating':
          return l.rating || 0;
        case 'value':
          return Number(l.value) || 0;
        case 'stage':
          return stageByKey[l.stage]?.order_no ?? 0;
        case 'staff':
          return (l.staff_name || '').toLowerCase();
        case 'created_by':
          return (l.created_by_name || '').toLowerCase();
        case 'source':
          return sourceName(l.source).toLowerCase();
        default:
          if (sort.key.startsWith('cf:')) return String((l.custom_fields || {})[sort.key.slice(3)] ?? '').toLowerCase();
          return String((l as unknown as Record<string, unknown>)[sort.key] ?? '').toLowerCase();
      }
    };
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      let cmp = va < vb ? -1 : va > vb ? 1 : 0;
      if (cmp === 0 && sort.key === 'date') cmp = (parseInt(a.lead_number, 10) || 0) - (parseInt(b.lead_number, 10) || 0);
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseFiltered, stageFilter, sort, stageByKey]);

  const totalPages = Math.ceil(filteredLeads.length / itemsPerPage) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginatedLeads = filteredLeads.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

  const allOnPageSelected = paginatedLeads.length > 0 && paginatedLeads.every((l) => selected.has(l.id));
  const toggleSelectPage = () => {
    const next = new Set(selected);
    if (allOnPageSelected) paginatedLeads.forEach((l) => next.delete(l.id));
    else paginatedLeads.forEach((l) => next.add(l.id));
    setSelected(next);
  };
  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const toggleSort = (key: ColumnKey) => {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'date' || key === 'created_at' || key === 'lead_number' ? 'desc' : 'asc' }));
  };

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) + (sourceFilter !== 'all' ? 1 : 0) + (staffFilter !== 'all' ? 1 : 0) +
    (countryFilterEnabled && countryFilter !== 'all' ? 1 : 0) + (idsFilter ? 1 : 0) +
    (datePreset !== 'all' ? 1 : 0) + Object.values(adv).filter((v) => v !== '' && v !== 0).length;

  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setSourceFilter('all');
    setStaffFilter('all');
    setCountryFilter('all');
    setIdsFilter(null);
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setAdv({ city: '', state: '', title: '', minRating: 0, campaign: '' });
    resetPage();
  };

  useEffect(() => {
    if (!preset) return;
    clearFilters();
    setStageFilter(preset.stage || 'all');
    setCountryFilter(preset.country || 'all');
    setIdsFilter(preset.ids ? { ids: new Set(preset.ids), label: preset.label || 'Selected from dashboard' } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.nonce]);

  const handleDownloadAll = () => {
    if (filteredLeads.length === 0) {
      alert('No leads available to download.');
      return;
    }
    const exportRows = filteredLeads.map((lead) => ({
      Date: new Date(leadDate(lead)).toLocaleDateString('en-GB'),
      ID: lead.lead_number || '',
      Name: lead.name || '',
      Company: lead.company || '',
      Phone: lead.phone || '',
      Email: lead.email || '',
      Title: lead.title || '',
      Note: lead.note || '',
      Source: sourceName(lead.source),
      Stage: stageName(lead.stage),
      Status: stageByKey[lead.stage]?.status === 'closed' ? 'Closed' : 'Open',
      Rating: lead.rating || 0,
      Value: lead.value ?? '',
      Staff: lead.staff_name || '',
      Website: lead.website || '',
      GST: lead.gst || '',
      Street: lead.street || '',
      Area: lead.area || '',
      City: lead.city || '',
      State: lead.state || '',
      Pincode: lead.pincode || '',
      Country: lead.country || '',
      Location: lead.lat_long || '',
      'Created By': lead.created_by_name || '',
      'Created At': new Date(lead.created_at).toLocaleString('en-GB'),
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const columnKeys = Object.keys(exportRows[0] || {});
    worksheet['!cols'] = columnKeys.map((key) => {
      let maxLen = key.length;
      for (const row of exportRows) {
        const v = String((row as Record<string, unknown>)[key] ?? '');
        if (v.length > maxLen) maxLen = Math.min(v.length, 60);
      }
      return { wch: Math.max(maxLen + 3, 10) };
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Leads');
    XLSX.writeFile(workbook, 'Leads.xlsx');
  };

  const handleConfirmConvert = async (lead: Lead) => {
    if (!onConvertToCustomer) return;
    setIsConverting(true);
    try {
      await onConvertToCustomer(lead);
    } finally {
      setIsConverting(false);
      setLeadToConvert(null);
    }
  };

  const openMessage = (channel: 'whatsapp' | 'email', lead: Lead) =>
    setMessage({
      channel,
      target: {
        name: lead.name,
        company: lead.company,
        phone: lead.phone,
        email: lead.email,
        staffName: lead.staff_name,
        id: lead.lead_number,
        stage: stageName(lead.stage),
      },
    });

  const runBulkDelete = async () => {
    if (!(await confirmDialog(`Are you sure want to delete (${selected.size}) Leads?`))) return;
    setBulkBusy(true);
    try {
      await onBulkDelete([...selected]);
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

  const StagePill = ({ stage }: { stage: string }) => {
    const cfg = stageByKey[stage];
    const color = cfg?.color || '#6b7280';
    return (
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border"
        style={{ backgroundColor: hexToRgba(color, 0.08), color, borderColor: hexToRgba(color, 0.35) }}
      >
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <span>{cfg?.name || stage}</span>
      </span>
    );
  };

  const isVisible = (k: ColumnKey) => visibleCols.has(k);
  const visibleColumnDefs = allColumns.filter((c) => isVisible(c.key));

  const renderCell = (lead: Lead, key: ColumnKey) => {
    if (key.startsWith('cf:')) {
      const v = (lead.custom_fields || {})[key.slice(3)];
      return <span className="text-xs text-gray-700 block max-w-40 truncate" title={v ? String(v) : ''}>{v ? String(v) : ''}</span>;
    }
    switch (key) {
      case 'date':
        return <span className="text-gray-700 font-medium text-xs uppercase whitespace-nowrap">{formatListDate(leadDate(lead))}</span>;
      case 'lead_number':
        return <span className="text-[#1a237e] font-bold font-mono text-sm">{lead.lead_number}</span>;
      case 'name':
        return <span className="font-semibold text-gray-800 text-xs uppercase tracking-tight block max-w-48 truncate" title={lead.name}>{lead.name}</span>;
      case 'company':
        return <span className="text-gray-700 text-xs block max-w-48 truncate" title={lead.company}>{lead.company || '—'}</span>;
      case 'phone':
        return <span className="whitespace-nowrap text-gray-700 text-xs font-medium">{lead.phone}</span>;
      case 'email':
        return <span className="truncate block max-w-36 text-gray-500 text-xs">{lead.email || ''}</span>;
      case 'title':
        return <span className="truncate block max-w-40 text-gray-700 text-xs uppercase" title={lead.title}>{lead.title || ''}</span>;
      case 'note':
        return <span className="truncate block max-w-40 text-gray-600 text-xs" title={lead.note}>{lead.note || ''}</span>;
      case 'city':
        return lead.city ? (
          <div>
            <div className="font-semibold text-gray-800 uppercase text-xs">{lead.city}</div>
            <div className="text-gray-400 uppercase text-[11px] tracking-wide mt-0.5">{lead.state || ''}</div>
          </div>
        ) : (
          <span className="text-gray-300">—</span>
        );
      case 'stage':
        return <StagePill stage={lead.stage} />;
      case 'staff':
        return (
          <div title={lead.staff_name || 'Unassigned'} className="w-8 h-8 rounded-full bg-[#e8eaf6] text-[#3949ab] text-xs font-bold flex items-center justify-center uppercase shrink-0">
            {getInitials(lead.staff_name)}
          </div>
        );
      case 'source':
        return <span className="px-1.5 py-0.5 border border-gray-300 rounded text-[11px] text-gray-700">{sourceName(lead.source)}</span>;
      case 'rating':
        return (
          <span className="inline-flex">
            {[1, 2, 3, 4, 5].map((i) => (
              <Star key={i} className={`w-3 h-3 ${i <= (lead.rating || 0) ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`} />
            ))}
          </span>
        );
      case 'value':
        return <span className="text-xs text-gray-700">{lead.value != null ? Number(lead.value).toLocaleString('en-IN') : ''}</span>;
      case 'area':
        return <span className="text-xs text-gray-700 truncate block max-w-40">{lead.area || lead.street || ''}</span>;
      case 'state':
        return <span className="text-xs text-gray-700 uppercase">{lead.state || ''}</span>;
      case 'country':
        return <span className="text-xs text-gray-700 whitespace-nowrap">{lead.country || ''}</span>;
      case 'created_by':
        return <span className="text-xs text-gray-700">{lead.created_by_name || ''}</span>;
      case 'created_at':
        return <span className="text-xs text-gray-700 whitespace-nowrap">{new Date(lead.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>;
    }
  };

  const selectCls = 'bg-transparent outline-none text-xs text-gray-700 cursor-pointer pr-1';
  const filterBox = 'flex items-center border border-gray-300 rounded px-2.5 py-1.5 bg-white text-xs text-gray-700';
  const iconBtn = 'p-1.5 rounded bg-[#1a237e] hover:bg-[#151c65] text-white transition-colors cursor-pointer shadow-2xs relative';

  return (
    <div className="w-full bg-white flex flex-col min-h-screen text-gray-800">
      {/* ── TOP HEADER BAR ── */}
      <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center gap-2.5 shadow-2xs">
        <div className="flex items-center gap-2 mr-1">
          <div className="w-7 h-7 rounded-md bg-[#1a237e] text-white flex items-center justify-center font-bold text-xs shadow-2xs">
            <ShieldAlert className="w-4 h-4 fill-white" />
          </div>
          <span className="text-base font-bold text-gray-900 tracking-tight">Leads</span>
        </div>

        {canDownloadAll && (
          <button
            onClick={handleDownloadAll}
            title="Download all filtered leads in Excel format"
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

        {/* Status: Open / Closed (UpTeams) */}
        <div className={filterBox}>
          <select className={selectCls} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as 'all' | 'open' | 'closed'); resetPage(); }}>
            <option value="all">Status: All</option>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
          <Tag className="w-3.5 h-3.5 text-gray-400 shrink-0" />
        </div>

        {/* Date */}
        <div className="relative">
          <button className={`${filterBox} gap-2 cursor-pointer`} onClick={() => setShowDateMenu((v) => !v)}>
            <span>{datePreset === 'custom' && (dateFrom || dateTo) ? `${dateFrom || '…'} → ${dateTo || '…'}` : DATE_PRESETS.find((d) => d.id === datePreset)?.label}</span>
            <Calendar className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          </button>
          {showDateMenu && (
            <div className="absolute left-0 top-9 z-40 w-56 bg-white border border-gray-200 rounded-md shadow-xl p-2 text-xs space-y-1">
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
                <div className="pt-2 border-t border-gray-100 space-y-1.5">
                  <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); resetPage(); }} className="w-full border border-gray-300 rounded p-1.5" />
                  <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); resetPage(); }} className="w-full border border-gray-300 rounded p-1.5" />
                  <button onClick={() => setShowDateMenu(false)} className="w-full bg-[#1a237e] text-white rounded py-1.5 font-semibold cursor-pointer">Apply</button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Source */}
        <div className={filterBox}>
          <select className={selectCls} value={sourceFilter} onChange={(e) => { setSourceFilter(e.target.value); resetPage(); }}>
            <option value="all">Source: All</option>
            {config.sources.map((s) => (
              <option key={s.key} value={s.key}>{s.name}</option>
            ))}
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

        {/* Country (flag phone_country_code) */}
        {countryFilterEnabled && (
          <div className={filterBox}>
            <select className={selectCls} value={countryFilter} onChange={(e) => { setCountryFilter(e.target.value); resetPage(); }}>
              <option value="all">Country: All</option>
              {countries.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <Tag className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          </div>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          <button title="Filter" onClick={() => setShowAdvanced((v) => !v)} className={iconBtn}>
            <Filter className="w-3.5 h-3.5" />
            {activeFilterCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center">{activeFilterCount}</span>
            )}
          </button>
          <button title="Refresh" onClick={onRefresh} className={iconBtn}>
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
          <div className="relative" ref={columnsMenuRef}>
            <button title="Column Visibility" onClick={() => setShowColumns((v) => !v)} className={iconBtn}>
              <Eye className="w-3.5 h-3.5" />
            </button>
            {showColumns && (
              <div className="absolute right-0 top-9 z-40 w-52 bg-white border border-gray-200 rounded-md shadow-xl p-2 text-xs max-h-80 overflow-y-auto">
                {allColumns.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-50 rounded cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isVisible(c.key)}
                      onChange={() => {
                        const next = new Set(visibleCols);
                        if (next.has(c.key)) next.delete(c.key);
                        else next.add(c.key);
                        setVisibleCols(next);
                      }}
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
                <button
                  onClick={() => setVisibleCols(new Set(COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key)))}
                  className="w-full mt-1 text-[#1a237e] font-semibold py-1 hover:bg-gray-50 rounded cursor-pointer"
                >
                  Reset to default
                </button>
              </div>
            )}
          </div>
          <button onClick={() => setImportOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Import</span>
          </button>
          <button onClick={onOpenAdd} className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded text-xs font-semibold shadow-2xs transition-colors cursor-pointer">
            <Plus className="w-3.5 h-3.5" />
            <span>Add Lead</span>
          </button>
        </div>
      </div>

      {/* ── ADVANCED FILTER PANEL ── */}
      {showAdvanced && (
        <div className="w-full bg-gray-50 px-4 py-3 border-b border-gray-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <input placeholder="City" value={adv.city} onChange={(e) => { setAdv({ ...adv, city: e.target.value }); resetPage(); }} className="border border-gray-300 rounded px-2 py-1.5 bg-white" />
          <input placeholder="State" value={adv.state} onChange={(e) => { setAdv({ ...adv, state: e.target.value }); resetPage(); }} className="border border-gray-300 rounded px-2 py-1.5 bg-white" />
          <input placeholder="Title contains" value={adv.title} onChange={(e) => { setAdv({ ...adv, title: e.target.value }); resetPage(); }} className="border border-gray-300 rounded px-2 py-1.5 bg-white" />
          <select value={adv.minRating} onChange={(e) => { setAdv({ ...adv, minRating: Number(e.target.value) }); resetPage(); }} className="border border-gray-300 rounded px-2 py-1.5 bg-white">
            <option value={0}>Rating: Any</option>
            {[1, 2, 3, 4, 5].map((r) => (
              <option key={r} value={r}>{r}+ stars</option>
            ))}
          </select>
          {config.campaigns.length > 0 ? (
            <select value={adv.campaign} onChange={(e) => { setAdv({ ...adv, campaign: e.target.value }); resetPage(); }} className="border border-gray-300 rounded px-2 py-1.5 bg-white">
              <option value="">Campaign: All</option>
              {config.campaigns.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
          ) : (
            <button onClick={clearFilters} className="flex items-center justify-center gap-1 border border-gray-300 rounded px-2 py-1.5 bg-white text-rose-600 font-semibold cursor-pointer hover:bg-rose-50">
              <X className="w-3.5 h-3.5" /> Clear all filters
            </button>
          )}
          {config.campaigns.length > 0 && (
            <button onClick={clearFilters} className="flex items-center justify-center gap-1 border border-gray-300 rounded px-2 py-1.5 bg-white text-rose-600 font-semibold cursor-pointer hover:bg-rose-50">
              <X className="w-3.5 h-3.5" /> Clear all filters
            </button>
          )}
        </div>
      )}

      {idsFilter && (
        <div className="w-full bg-indigo-50 px-4 py-2 border-b border-indigo-100 flex items-center gap-2 text-xs text-indigo-900">
          <span>Showing <b>{idsFilter.ids.size}</b> lead{idsFilter.ids.size === 1 ? '' : 's'}: {idsFilter.label}</span>
          <button onClick={() => { setIdsFilter(null); resetPage(); }} className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:underline cursor-pointer">
            <X className="w-3.5 h-3.5" /> Show all leads
          </button>
        </div>
      )}

      {/* ── TOTALS (top-left): lead values of the filtered list ── */}
      <TotalsStrip
        items={[
          { label: 'Total', value: filteredLeads.reduce((s, l) => s + (Number(l.value) || 0), 0), tone: 'blue' },
          {
            label: 'Converted',
            value: filteredLeads.filter((l) => l.stage === 'converted').reduce((s, l) => s + (Number(l.value) || 0), 0),
            tone: 'green',
          },
          { label: 'Open', value: filteredLeads.filter((l) => !l.is_closed).reduce((s, l) => s + (Number(l.value) || 0), 0), tone: 'amber' },
        ]}
      />

      {/* ── STAGE TABS ── */}
      <div className="w-full bg-white px-4 py-2.5 border-b border-gray-200 flex items-center gap-2 overflow-x-auto">
        {[{ key: 'all', name: 'All', color: '#1a237e' }, ...sortedStages].map((tab) => {
          const isActive = stageFilter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => {
                setStageFilter(tab.key);
                resetPage();
              }}
              className="px-3 py-1 rounded text-xs font-bold whitespace-nowrap transition-all cursor-pointer border"
              style={
                isActive
                  ? { backgroundColor: tab.color, color: '#fff', borderColor: 'transparent' }
                  : { backgroundColor: '#fff', color: tab.color, borderColor: tab.color }
              }
            >
              <span>{tab.name}</span>
              <span className="ml-1.5">{stageCounts[tab.key] ?? 0}</span>
            </button>
          );
        })}
      </div>

      {/* ── BULK ACTION BAR ── */}
      {selected.size > 0 && (
        <div className="w-full bg-[#e8eaf6] px-4 py-2 border-b border-[#c5cae9] flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#1a237e]">{selected.size} selected</span>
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
            <button onClick={() => setAssignOpen(true)} className="flex items-center gap-1 px-3 py-1 bg-[#1a237e] text-white rounded font-semibold cursor-pointer">
              <UserCheck className="w-3.5 h-3.5" /> Assign Staff
            </button>
          )}
          <button disabled={bulkBusy} onClick={runBulkDelete} className="flex items-center gap-1 px-3 py-1 bg-rose-600 text-white rounded font-semibold disabled:opacity-50 cursor-pointer">
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
          {selected.size < filteredLeads.length && (
            <button onClick={() => setSelected(new Set(filteredLeads.map((l) => l.id)))} className="text-[#1a237e] underline cursor-pointer">
              Select all {filteredLeads.length.toLocaleString()} matching leads
            </button>
          )}
          <button onClick={() => setSelected(new Set())} className="ml-auto text-gray-600 hover:text-gray-900 cursor-pointer">Clear selection</button>
        </div>
      )}

      {/* ── LEADS TABLE ── */}
      <div className="w-full flex-1 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="bg-[#f8fafc] border-b border-gray-200 text-gray-600 font-semibold text-xs">
            <tr>
              <th className="pl-4 pr-1 py-3.5 w-8">
                <input type="checkbox" checked={allOnPageSelected} onChange={toggleSelectPage} className="cursor-pointer" />
              </th>
              {visibleColumnDefs.map((c) => (
                <th key={c.key} className="px-3.5 py-3.5 whitespace-nowrap">
                  <button onClick={() => toggleSort(c.key)} className="flex items-center gap-1.5 text-gray-700 cursor-pointer">
                    <span>{c.label}</span>
                    <span className={sort.key === c.key ? 'text-[#1a237e]' : 'text-gray-400'}>
                      {sort.key === c.key ? (sort.dir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </button>
                </th>
              ))}
              <th className="px-3.5 py-3.5 text-right whitespace-nowrap"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 bg-white">
            {paginatedLeads.map((lead) => (
              <tr
                key={lead.id}
                className={`transition-colors cursor-pointer ${selected.has(lead.id) ? 'bg-blue-50/60' : 'hover:bg-blue-50/20'}`}
                onClick={() => onOpenDetail(lead)}
              >
                <td className="pl-4 pr-1 py-3.5" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={selected.has(lead.id)} onChange={() => toggleSelect(lead.id)} className="cursor-pointer" />
                </td>
                {visibleColumnDefs.map((c) => (
                  <td key={c.key} className="px-3.5 py-3.5">{renderCell(lead, c.key)}</td>
                ))}
                <td className="px-3.5 py-3.5 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      onClick={() => openMessage('whatsapp', lead)}
                      title="WhatsApp"
                      className="p-1 rounded hover:bg-emerald-50 transition-colors cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4 text-emerald-600" />
                    </button>
                    <RowActionsMenu
                      lead={lead}
                      onOpenEdit={onOpenEdit}
                      onDelete={onDelete}
                      onStartConvert={(l) => setLeadToConvert(l)}
                      onWhatsApp={(l) => openMessage('whatsapp', l)}
                      onEmail={(l) => openMessage('email', l)}
                    />
                  </div>
                </td>
              </tr>
            ))}

            {paginatedLeads.length === 0 && (
              <tr>
                <td colSpan={visibleColumnDefs.length + 2} className="text-center py-16 text-gray-400 text-xs">
                  No leads match your current search or filters.
                  {activeFilterCount > 0 && (
                    <button onClick={clearFilters} className="ml-2 text-[#1a237e] underline cursor-pointer">Clear filters</button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ── BOTTOM BAR: PAGINATION ── */}
      <div className="w-full px-4 py-3 border-t border-gray-200 flex flex-wrap items-center justify-end gap-3 text-xs text-gray-500 bg-white">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-gray-500 text-xs">
            Showing {filteredLeads.length === 0 ? 0 : (safePage - 1) * itemsPerPage + 1} -{' '}
            {Math.min(safePage * itemsPerPage, filteredLeads.length)} of {filteredLeads.length.toLocaleString()}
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
                <span key={`ellipsis-${idx}`} className="px-1 text-gray-400 select-none flex items-center justify-center text-xs">...</span>
              ) : (
                <button
                  key={`page-${p}`}
                  onClick={() => setCurrentPage(p)}
                  className={`min-w-[28px] h-7 px-2 rounded flex items-center justify-center text-xs transition-colors cursor-pointer ${
                    p === safePage ? 'bg-[#1a237e] text-white font-semibold shadow-xs' : 'text-blue-600 hover:bg-gray-100 font-normal'
                  }`}
                >
                  {p}
                </button>
              )
            )}
            <button
              disabled={safePage === totalPages || filteredLeads.length === 0}
              onClick={() => setCurrentPage(Math.min(totalPages, safePage + 1))}
              className="min-w-[28px] h-7 px-1.5 rounded flex items-center justify-center text-blue-600 hover:bg-gray-100 disabled:text-gray-300 disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer transition-colors"
              title="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <ConvertLeadModal
        lead={leadToConvert}
        isOpen={!!leadToConvert}
        onClose={() => setLeadToConvert(null)}
        onConfirm={handleConfirmConvert}
        isConverting={isConverting}
      />

      <SendMessageModal
        isOpen={!!message}
        onClose={() => setMessage(null)}
        channel={message?.channel || 'whatsapp'}
        module="Leads"
        target={message?.target || null}
      />

      <ImportLeadsModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        config={config}
        staffList={staffList}
        onImport={onImport}
        leadFormFormat={countryFilterEnabled}
        checkNumbers={checkNumbers}
      />
    </div>
  );
};
