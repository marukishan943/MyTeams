import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Phone, MessageCircle, Users, MapPin, Maximize2, Plus, Play, Eye, Search, SlidersHorizontal, X } from 'lucide-react';
import { Modal } from '../common/Modal';
import { TaskDetailModal, type TaskRelated } from './TaskDetailModal';
import type { CrmTask, Customer, Lead } from '../../types/crm';
import { followupLabel } from '../../lib/followupRules';
import { TaskEditModal, type TaskEditPatch } from './TaskEditModal';
import { SendMessageModal, type MessageTarget } from '../leads/SendMessageModal';

type Tab = 'overdue' | 'today' | 'upcoming' | 'later' | 'done' | 'all';
type DatePreset = 'any' | 'today' | 'tomorrow' | 'next7' | 'month';

interface TaskBoardProps {
  tasks: CrmTask[];
  leads: Lead[];
  customers: Customer[];
  currentUserName: string;
  /** admin / manager: sees several people's tasks, can assign and delete */
  canAssign: boolean;
  staffList: string[];
  loading?: boolean;
  error?: string;
  onAdd: () => void;
  onOpenLead?: (lead: Lead) => void;
  onOpenCustomer?: (customer: Customer) => void;
  onComplete: (task: CrmTask, note: string) => Promise<void>;
  onReschedule: (task: CrmTask, dueIso: string, note: string) => Promise<void>;
  onAddNote: (task: CrmTask, note: string) => Promise<void>;
  onReopen: (task: CrmTask) => Promise<void>;
  onDelete: (task: CrmTask) => Promise<void>;
  /** optional: lets the dashboard set the staff filter (clicking a staff in "Tasks by staff") */
  staffFilter?: string;
  onStaffFilterChange?: (staff: string) => void;
  /** 'card' = dashboard box (opens a big window on a tab click), 'page' = the Tasks & Follow-ups module */
  variant?: 'card' | 'page' | 'mini';
  /**
   * Upcoming shows only the next N days after today; later ones go to a "Later" tab.
   * Not set = Upcoming shows every future task (the original behaviour).
   */
  upcomingDays?: number;
  /** Admin edit (flag `auto_followups`): shows Edit on a task; not set = no Edit button */
  onEditTask?: (task: CrmTask, patch: TaskEditPatch) => Promise<void>;
  /** who may delete a task; not set = Admin / Manager / the person who gave it (original rule) */
  canDeleteTask?: (task: CrmTask) => boolean;
  /** shows a WhatsApp button in the task window (opens the message-template window for the task's lead / customer) */
  whatsApp?: boolean;
  /** stage key -> stage name, used in the message template variables */
  stageName?: (key: string) => string;
}

const TYPE_ICON: Record<CrmTask['type'], React.ReactNode> = {
  call: <Phone className="w-3.5 h-3.5" />,
  whatsapp: <MessageCircle className="w-3.5 h-3.5" />,
  meeting: <Users className="w-3.5 h-3.5" />,
  visit: <MapPin className="w-3.5 h-3.5" />,
  other: <ClipboardList className="w-3.5 h-3.5" />,
};
const PRIORITY_CLS: Record<CrmTask['priority'], string> = {
  high: 'bg-rose-50 text-rose-700 border-rose-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-gray-50 text-gray-600 border-gray-200',
};
const DATE_LABEL: Record<DatePreset, string> = { any: 'Any date', today: 'Due today', tomorrow: 'Due tomorrow', next7: 'Next 7 days', month: 'This month' };

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

function formatDue(iso: string) {
  const d = new Date(iso);
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return { date, time };
}

const selCls = 'h-8 text-xs border border-gray-300 rounded-lg px-2 bg-white cursor-pointer';

export const TaskBoard: React.FC<TaskBoardProps> = ({
  tasks,
  leads,
  customers,
  currentUserName,
  canAssign,
  staffList,
  loading,
  error,
  onAdd,
  onOpenLead,
  onOpenCustomer,
  onComplete,
  onReschedule,
  onAddNote,
  onReopen,
  onDelete,
  staffFilter,
  onStaffFilterChange,
  variant = 'card',
  upcomingDays,
  onEditTask,
  canDeleteTask,
  whatsApp,
  stageName,
}) => {
  const [editId, setEditId] = useState<string | null>(null);
  const [waOpen, setWaOpen] = useState(false);
  const isPage = variant === 'page';
  const isMini = variant === 'mini';
  const [tab, setTab] = useState<Tab>(isPage ? 'all' : 'today');
  const [localStaff, setLocalStaff] = useState('all');
  const staff = staffFilter ?? localStaff;
  const setStaff = onStaffFilterChange ?? setLocalStaff;
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | CrmTask['type']>('all');
  const [priority, setPriority] = useState<'all' | CrmTask['priority']>('all');
  const [forKind, setForKind] = useState<'all' | 'lead' | 'customer' | 'general'>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('any');
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(isPage ? 25 : 10);
  const [popup, setPopup] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // time passes while the screen stays open: re-sort into Overdue / Today every 30 seconds
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const leadById = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const relatedOf = (t: CrmTask): TaskRelated | null => {
    if (t.lead_id) {
      const l = leadById.get(t.lead_id);
      return l
        ? { kind: 'Lead', name: l.name, company: l.company, phone: l.phone, open: () => { setOpenId(null); setPopup(false); onOpenLead?.(l); } }
        : { kind: 'Lead', name: 'Lead (not visible)' };
    }
    if (t.customer_id) {
      const c = customerById.get(t.customer_id);
      return c
        ? { kind: 'Customer', name: c.name, company: c.company, phone: c.phone, open: () => { setOpenId(null); setPopup(false); onOpenCustomer?.(c); } }
        : { kind: 'Customer', name: 'Customer (not visible)' };
    }
    return null;
  };

  const activeFilterCount =
    (search.trim() ? 1 : 0) + (type !== 'all' ? 1 : 0) + (priority !== 'all' ? 1 : 0) + (forKind !== 'all' ? 1 : 0) + (datePreset !== 'any' ? 1 : 0) + (staff !== 'all' ? 1 : 0);
  const clearFilters = () => {
    setSearch('');
    setType('all');
    setPriority('all');
    setForKind('all');
    setDatePreset('any');
    setStaff('all');
  };

  // every filter except the tab; the tab counts below follow these filters
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const today = startOfDay(new Date(now));
    const day = 86400000;
    const range: [number, number] | null =
      datePreset === 'today' ? [today, today + day]
      : datePreset === 'tomorrow' ? [today + day, today + 2 * day]
      : datePreset === 'next7' ? [today, today + 8 * day]
      : datePreset === 'month' ? [new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime(), new Date(new Date(now).getFullYear(), new Date(now).getMonth() + 1, 1).getTime()]
      : null;
    return tasks.filter((t) => {
      if (staff !== 'all' && t.assigned_to !== staff) return false;
      if (type !== 'all' && t.type !== type) return false;
      if (priority !== 'all' && t.priority !== priority) return false;
      if (forKind === 'lead' && !t.lead_id) return false;
      if (forKind === 'customer' && !t.customer_id) return false;
      if (forKind === 'general' && (t.lead_id || t.customer_id)) return false;
      if (range) {
        const due = new Date(t.due_at).getTime();
        if (due < range[0] || due >= range[1]) return false;
      }
      if (term) {
        const rel = relatedOf(t);
        const hay = [t.title, t.assigned_to, t.assigned_by, rel?.name, rel?.company, rel?.phone, ...(t.notes || []).map((n) => n.text)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, staff, type, priority, forKind, datePreset, search, now, leadById, customerById]);

  const buckets = useMemo(() => {
    const today0 = startOfDay(new Date(now));
    const tomorrow = today0 + 86400000;
    // end of the "upcoming" window: the N days after today (Infinity = no limit)
    const windowEnd = upcomingDays ? today0 + (upcomingDays + 1) * 86400000 : Infinity;
    const pending = filtered.filter((t) => t.status === 'pending');
    const due = (t: CrmTask) => new Date(t.due_at).getTime();
    const done = filtered
      .filter((t) => t.status === 'done')
      .sort((a, b) => new Date(b.completed_at || 0).getTime() - new Date(a.completed_at || 0).getTime());
    return {
      // overdue = the due time has passed (also earlier today), today = still to come today
      overdue: pending.filter((t) => due(t) < now).sort((a, b) => due(a) - due(b)),
      today: pending.filter((t) => due(t) >= now && due(t) < tomorrow).sort((a, b) => due(a) - due(b)),
      upcoming: pending.filter((t) => due(t) >= tomorrow && due(t) < windowEnd).sort((a, b) => due(a) - due(b)),
      later: pending.filter((t) => due(t) >= windowEnd).sort((a, b) => due(a) - due(b)),
      done,
      all: [...filtered].sort((a, b) => due(a) - due(b)),
    } as Record<Tab, CrmTask[]>;
  }, [filtered, now, upcomingDays]);

  const rows = buckets[tab];
  const shown = rows.slice(0, limit);
  const tabs: { id: Tab; label: string; cls: string }[] = [
    { id: 'overdue', label: 'Overdue', cls: 'text-rose-600 border-rose-300' },
    { id: 'today', label: 'Today', cls: 'text-[#1a237e] border-[#1a237e]/40' },
    { id: 'upcoming', label: upcomingDays ? `Upcoming ${upcomingDays}d` : 'Upcoming', cls: 'text-amber-700 border-amber-300' },
    ...(upcomingDays ? [{ id: 'later' as Tab, label: 'Later', cls: 'text-gray-600 border-gray-300' }] : []),
    { id: 'done', label: 'Done', cls: 'text-emerald-700 border-emerald-300' },
  ];

  const openTask = openId ? tasks.find((t) => t.id === openId) || null : null;

  // who the WhatsApp message goes to: the lead / customer of the open task
  const waTarget: MessageTarget | null = (() => {
    if (!openTask) return null;
    if (openTask.lead_id) {
      const l = leadById.get(openTask.lead_id);
      return l ? { name: l.name, company: l.company, phone: l.phone, email: l.email, staffName: l.staff_name, id: l.lead_number, stage: stageName ? stageName(l.stage) : l.stage } : null;
    }
    if (openTask.customer_id) {
      const c = customerById.get(openTask.customer_id);
      return c ? { name: c.name, company: c.company, phone: c.phone, email: c.email, staffName: c.staff_name, id: c.customer_number } : null;
    }
    return null;
  })();
  const showAssignee = canAssign || staff !== 'all';
  // the dashboard card has no "All" tab: leave it when the big window closes
  const closePopup = () => {
    setPopup(false);
    if (tab === 'all') setTab('today');
  };

  const tabsBar = (inBig: boolean) => (
    <div className="flex flex-wrap gap-2">
      {(inBig ? [{ id: 'all' as Tab, label: 'All', cls: 'text-gray-700 border-gray-300' }, ...tabs] : tabs).map((t) => (
        <button
          key={t.id}
          onClick={() => { setTab(t.id); setLimit(isPage || inBig ? 25 : 10); if (!inBig) setPopup(true); }}
          title={inBig ? undefined : 'Open in a big window'}
          className={`px-3 py-1 rounded text-xs font-bold border cursor-pointer ${tab === t.id ? 'bg-gray-900 text-white border-transparent' : `bg-white ${t.cls}`}`}
        >
          {t.label} <span className="ml-1">{buckets[t.id].length}</span>
        </button>
      ))}
    </div>
  );

  // search + filters: always visible in the module / big window, behind a "Filters" button on the dashboard card
  const filterBar = (inBig: boolean) => {
    const selects = (
      <>
        {canAssign && (
          <select value={staff} onChange={(e) => setStaff(e.target.value)} className={selCls} title="Assigned to">
            <option value="all">All staff</option>
            {staffList.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        )}
        <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className={selCls} title="Type">
          <option value="all">All types</option>
          <option value="call">Call</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="meeting">Meeting</option>
          <option value="visit">Visit</option>
          <option value="other">Other</option>
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className={selCls} title="Priority">
          <option value="all">All priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select value={forKind} onChange={(e) => setForKind(e.target.value as typeof forKind)} className={selCls} title="Related to">
          <option value="all">Leads &amp; customers</option>
          <option value="lead">Lead tasks</option>
          <option value="customer">Customer tasks</option>
          <option value="general">General tasks</option>
        </select>
        <select value={datePreset} onChange={(e) => setDatePreset(e.target.value as DatePreset)} className={selCls} title="Due date">
          {(Object.keys(DATE_LABEL) as DatePreset[]).map((k) => (
            <option key={k} value={k}>{DATE_LABEL[k]}</option>
          ))}
        </select>
      </>
    );
    return (
      <div className="px-5 pt-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48 max-w-md">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setLimit(isPage || inBig ? 25 : 10); }}
              placeholder="Search task, lead / customer, phone, staff, note…"
              className="w-full h-8 pl-8 pr-2 text-xs border border-gray-300 rounded-lg bg-white focus:ring-1 focus:ring-[#1a237e] focus:border-[#1a237e] outline-none"
            />
          </div>
          {!inBig && (
            <button onClick={() => setShowFilters((v) => !v)} className="relative inline-flex items-center gap-1.5 h-8 px-3 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
              <SlidersHorizontal className="w-3.5 h-3.5" /> Filters
              {activeFilterCount > 0 && <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center">{activeFilterCount}</span>}
            </button>
          )}
          {inBig && selects}
          {activeFilterCount > 0 && (
            <button onClick={clearFilters} className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer">
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>
        {!inBig && showFilters && <div className="flex flex-wrap items-center gap-2">{selects}</div>}
      </div>
    );
  };

  const table = (inBig: boolean) => (
    <div className="overflow-x-auto mt-2">
      <table className="w-full text-xs text-left">
        <thead className="bg-gray-50 text-gray-600">
          <tr>
            <th className="px-5 py-2 font-semibold whitespace-nowrap">{tab === 'done' ? 'Done on' : 'Due'}</th>
            <th className="px-3 py-2 font-semibold">For</th>
            <th className="px-3 py-2 font-semibold">Task</th>
            {showAssignee && <th className="px-3 py-2 font-semibold">Assigned to</th>}
            <th className="px-3 py-2 font-semibold">Priority</th>
            <th className="px-5 py-2 font-semibold text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {shown.map((t) => {
            const rel = relatedOf(t);
            const isDone = t.status === 'done';
            const when = formatDue(tab === 'done' && isDone ? t.completed_at || t.due_at : t.due_at);
            const late = !isDone && new Date(t.due_at).getTime() < now;
            return (
              <tr key={t.id} className="align-top hover:bg-gray-50/60">
                <td className="px-5 py-2.5 whitespace-nowrap">
                  <div className={`font-semibold ${late ? 'text-rose-600' : isDone ? 'text-emerald-700' : 'text-gray-800'}`}>{when.date}</div>
                  <div className="text-[11px] text-gray-400">{when.time}{tab === 'all' && isDone ? ' · done' : ''}</div>
                </td>
                <td className="px-3 py-2.5 max-w-52">
                  {rel ? (
                    <button type="button" onClick={rel.open} className="text-left cursor-pointer group">
                      <div className="font-semibold text-gray-800 truncate group-hover:text-[#1a237e] group-hover:underline">{rel.name}</div>
                      <div className="text-[11px] text-gray-400 truncate">{rel.kind}{rel.company ? ` · ${rel.company}` : ''}{rel.phone ? ` · ${rel.phone}` : ''}</div>
                    </button>
                  ) : (
                    <span className="text-gray-400">General task</span>
                  )}
                </td>
                <td className="px-3 py-2.5 max-w-72">
                  <div className="flex items-start gap-1.5 text-gray-800">
                    <span className="mt-0.5 text-[#3949ab] shrink-0">{TYPE_ICON[t.type]}</span>
                    <span className="whitespace-pre-wrap break-words">{t.title}</span>
                  </div>
                  {followupLabel(t) && (
                    <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 text-[10px] font-semibold">{followupLabel(t)}</span>
                  )}
                  {t.assigned_by && t.assigned_by !== t.assigned_to && (
                    <div className="text-[11px] text-gray-400 mt-0.5">Given by {t.assigned_by}</div>
                  )}
                  {(t.notes || []).length > 0 && <div className="text-[11px] text-gray-400 mt-0.5">{(t.notes || []).length} note{(t.notes || []).length > 1 ? 's' : ''}</div>}
                </td>
                {showAssignee && <td className="px-3 py-2.5 text-gray-700 whitespace-nowrap">{t.assigned_to}</td>}
                <td className="px-3 py-2.5">
                  <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${PRIORITY_CLS[t.priority]}`}>{t.priority}</span>
                </td>
                <td className="px-5 py-2.5 text-right whitespace-nowrap">
                  <button
                    onClick={() => setOpenId(t.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-semibold cursor-pointer ${!isDone ? 'bg-[#1a237e] hover:bg-[#151c65] text-white' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  >
                    {!isDone ? <><Play className="w-3 h-3" /> Start task</> : <><Eye className="w-3.5 h-3.5" /> View</>}
                  </button>
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={showAssignee ? 6 : 5} className="px-5 py-8 text-center text-gray-400">
                {loading ? 'Loading tasks…' : activeFilterCount > 0 ? 'No tasks match your search / filters.' : tab === 'overdue' ? 'Nothing overdue 🎉' : tab === 'today' ? 'No tasks for today' : tab === 'upcoming' ? (upcomingDays ? `No follow-ups in the next ${upcomingDays} days` : 'No upcoming tasks') : tab === 'later' ? 'Nothing scheduled later' : tab === 'done' ? 'No completed tasks yet' : 'No tasks yet'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > shown.length && (
        <div className="px-5 py-3 text-center text-xs">
          <button onClick={() => (inBig ? setLimit((l) => l + 25) : setPopup(true))} className="text-[#1a237e] font-semibold hover:underline cursor-pointer">
            {inBig ? `Show more (${rows.length - shown.length} left)` : `Show all ${rows.length} in the big window`}
          </button>
        </div>
      )}
    </div>
  );

  const addButton = (
    <button onClick={onAdd} className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer">
      <Plus className="w-3.5 h-3.5" />
      <span>{canAssign ? 'Assign Task' : 'Add Follow-up'}</span>
    </button>
  );

  // big window + task window + WhatsApp + admin edit: shared by the card, the mini box and the page
  const overlays = (
    <>
      {/* big window: the same list, bigger, with search, filters and every action */}
      {popup && !isPage && (
        <Modal isOpen onClose={closePopup} title={canAssign ? 'Tasks & Follow-ups' : 'My Tasks'} maxWidth="6xl">
          <div className="-mx-5">{filterBar(true)}</div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            {tabsBar(true)}
            <button onClick={() => { closePopup(); onAdd(); }} className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              <span>{canAssign ? 'Assign Task' : 'Add Follow-up'}</span>
            </button>
          </div>
          {table(true)}
        </Modal>
      )}

      <TaskDetailModal
        task={openTask}
        related={openTask ? relatedOf(openTask) : null}
        canDelete={!!openTask && (canDeleteTask ? canDeleteTask(openTask) : canAssign || openTask.assigned_by === currentUserName)}
        onEditClick={onEditTask ? (t) => setEditId(t.id) : undefined}
        onWhatsApp={whatsApp && waTarget?.phone ? () => setWaOpen(true) : undefined}
        onClose={() => setOpenId(null)}
        onComplete={onComplete}
        onReschedule={onReschedule}
        onAddNote={onAddNote}
        onReopen={onReopen}
        onDelete={onDelete}
      />
      {whatsApp && (
        <SendMessageModal
          isOpen={waOpen && !!waTarget}
          onClose={() => setWaOpen(false)}
          channel="whatsapp"
          module={openTask?.customer_id ? 'Customers' : 'Leads'}
          target={waTarget}
        />
      )}
      {onEditTask && (
        <TaskEditModal
          task={editId ? tasks.find((t) => t.id === editId) || null : null}
          staffList={staffList}
          onClose={() => setEditId(null)}
          onSave={onEditTask}
        />
      )}
    </>
  );

  // small fixed-size box (same size as Current Stock / Dispatch): never grows, the list scrolls inside;
  // a click on the title, a tab or "Show all" opens the big window, closing it brings back the same small box
  if (isMini) {
    return (
      <>
        <div id="task-board" className="bg-white rounded-xl border border-gray-200 shadow-2xs flex flex-col w-full h-48 overflow-hidden">
          <div className="px-3 pt-2.5 pb-1.5 flex items-center gap-2">
            <button type="button" onClick={() => setPopup(true)} title="Open the big window" className="flex items-center gap-1.5 text-left cursor-pointer hover:opacity-80 min-w-0">
              <span className="w-6 h-6 rounded-md bg-[#e8eaf6] text-[#3949ab] flex items-center justify-center shrink-0">
                <ClipboardList className="w-3.5 h-3.5" />
              </span>
              <span className="text-xs font-bold text-gray-900 truncate">{canAssign ? 'Tasks & Follow-ups' : 'My Tasks'}</span>
              <Maximize2 className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            </button>
            <button onClick={onAdd} className="ml-auto inline-flex items-center gap-1 h-6 px-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-md text-[11px] font-semibold cursor-pointer shrink-0">
              <Plus className="w-3 h-3" />
              <span>{canAssign ? 'Assign Task' : 'Add Follow-up'}</span>
            </button>
          </div>
          <div className="px-3 flex gap-1 overflow-x-auto">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => { setTab(t.id); setLimit(25); setPopup(true); }}
                title="Open in a big window"
                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer whitespace-nowrap ${tab === t.id ? 'bg-gray-900 text-white border-transparent' : `bg-white ${t.cls}`}`}
              >
                {t.label} <span className="ml-0.5">{buckets[t.id].length}</span>
              </button>
            ))}
          </div>
          {error && <div className="mx-3 mt-1.5 px-2 py-1 bg-amber-50 border border-amber-200 text-amber-800 text-[10px] rounded">{error}</div>}
          <div className="flex-1 min-h-0 overflow-y-auto mt-1.5 px-1.5 pb-1.5">
            {rows.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[11px] text-gray-400 text-center px-3">
                {loading ? 'Loading tasks…' : tab === 'overdue' ? 'Nothing overdue 🎉' : tab === 'today' ? 'No tasks for today' : tab === 'upcoming' ? (upcomingDays ? `No follow-ups in the next ${upcomingDays} days` : 'No upcoming tasks') : tab === 'later' ? 'Nothing scheduled later' : 'No completed tasks yet'}
              </div>
            ) : (
              rows.slice(0, 15).map((t) => {
                const rel = relatedOf(t);
                const isDone = t.status === 'done';
                const when = formatDue(tab === 'done' && isDone ? t.completed_at || t.due_at : t.due_at);
                const late = !isDone && new Date(t.due_at).getTime() < now;
                return (
                  <button key={t.id} type="button" onClick={() => setOpenId(t.id)} className="w-full text-left px-1.5 py-1 rounded-md hover:bg-gray-50 cursor-pointer border-b border-gray-50 last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-gray-900 truncate">{rel ? rel.name : 'General task'}</span>
                      <span className={`text-[10px] font-semibold shrink-0 ${late ? 'text-rose-600' : isDone ? 'text-emerald-700' : 'text-gray-500'}`}>{when.date} · {when.time}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                      <span className="text-[#3949ab] shrink-0">{TYPE_ICON[t.type]}</span>
                      <span className="truncate">{t.title}</span>
                      {showAssignee && <span className="ml-auto text-[10px] text-gray-400 shrink-0">{t.assigned_to}</span>}
                    </div>
                  </button>
                );
              })
            )}
            {rows.length > 15 && (
              <button onClick={() => setPopup(true)} className="w-full py-1 text-[11px] text-[#1a237e] font-semibold hover:underline cursor-pointer">
                Show all {rows.length} in the big window
              </button>
            )}
          </div>
        </div>
        {overlays}
      </>
    );
  }

  return (
    <div id={isPage ? undefined : 'task-board'} className="bg-white rounded-xl border border-gray-200 shadow-2xs">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#e8eaf6] text-[#3949ab] flex items-center justify-center">
            <ClipboardList className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-gray-900">{canAssign ? 'Tasks & Follow-ups' : 'My Tasks'}</h3>
            <p className="text-[11px] text-gray-500">
              {canAssign ? 'Tasks you gave and your team’s follow-ups' : 'Follow-ups and tasks given to you'}
              {!isPage && ' · click a tab to open the big view'}
            </p>
          </div>
        </div>
        {addButton}
      </div>

      {filterBar(isPage)}
      <div className="px-5 pt-3">{tabsBar(isPage)}</div>
      {error && <div className="mx-5 mt-3 p-2.5 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg">{error}</div>}
      {table(isPage)}

      {overlays}
    </div>
  );
};
