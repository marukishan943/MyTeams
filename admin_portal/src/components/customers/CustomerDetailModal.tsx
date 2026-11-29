import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../common/Modal';
import {
  Building,
  Phone,
  Mail,
  MapPin,
  Trash2,
  Edit2,
  Globe,
  User as UserIcon,
  Percent,
  Map as MapIcon,
  Landmark,
  Navigation,
  Hash,
  Flag,
  Send,
  Check,
  X,
  Clock,
  Plus,
  ChevronDown,
  MessageCircle,
  XCircle,
  CheckCircle2,
} from 'lucide-react';
import type { CrmConfig, Customer, CustomerNote, SalesOrder } from '../../types/crm';
import { customersService } from '../../services/customersService';
import { SendMessageModal } from '../leads/SendMessageModal';

import { confirmDialog } from '../common/confirmDialog';
import { customerExtras } from '../../lib/extraContacts';
interface CustomerDetailModalProps {
  customer: Customer | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (customer: Customer) => void;
  onDelete: (id: string) => void;
  onToggleStatus: (customerId: string, newStatus: 'Active' | 'Inactive') => Promise<void>;
  config: CrmConfig;
  orders: SalesOrder[];
  onOpenOrder?: (order: SalesOrder) => void;
  onAddOrder?: (type: SalesOrder['type'], customer: Customer) => void;
  currentUserName?: string;
  /** flag `task_manager`: shows an "Add task" button that opens the task form for this customer */
  onAddTask?: (customer: Customer) => void;
}

type Tab = 'customer' | 'notes' | 'sales';

const initials = (name?: string) => {
  if (!name) return '??';
  const p = name.trim().split(/\s+/);
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase();
};

const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
  };
};

function hexToRgba(hex: string, alpha: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const docNumber = (o: SalesOrder) =>
  `${o.id_prefix || (o.type === 'invoice' ? 'INV-' : o.type === 'proforma_invoice' ? 'PFI-' : 'ORD-')}${o.order_number}`;

export const CustomerDetailModal: React.FC<CustomerDetailModalProps> = ({
  customer,
  isOpen,
  onClose,
  onEdit,
  onDelete,
  onToggleStatus,
  config,
  orders,
  onOpenOrder,
  onAddOrder,
  onAddTask,
  currentUserName = '',
}) => {
  const [tab, setTab] = useState<Tab>('customer');
  const [notes, setNotes] = useState<CustomerNote[]>([]);
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);
  const [newNote, setNewNote] = useState('');
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [message, setMessage] = useState<'whatsapp' | 'email' | null>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (customer?.id && isOpen) setTab('customer');
  }, [customer?.id, isOpen]);

  // Reload notes when the customer opens or is edited (edits write audit notes)
  useEffect(() => {
    if (!customer?.id || !isOpen) return;
    let alive = true;
    setIsLoadingNotes(true);
    customersService
      .fetchCustomerNotes(customer.id)
      .then((n) => alive && setNotes(n))
      .finally(() => alive && setIsLoadingNotes(false));
    return () => {
      alive = false;
    };
  }, [customer?.id, customer?.updated_at, isOpen]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const h = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [addMenuOpen]);

  const customerOrders = useMemo(() => {
    if (!customer) return [];
    return orders
      .filter((o) => o.customer_id === customer.id)
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [orders, customer]);

  if (!customer) return null;

  const category = config.customerCategories.find((c) => c.name === customer.category);
  const catColor = category?.color || '#007bff';
  const street = customer.street || (!customer.area ? customer.address : '');
  const fullAddress = [street, customer.area, customer.city, customer.state, customer.pincode].filter(Boolean).join(', ');
  const mapsUrl = customer.lat_long
    ? `https://www.google.com/maps?q=${encodeURIComponent(customer.lat_long)}`
    : fullAddress
    ? `https://www.google.com/maps/search/${encodeURIComponent(fullAddress)}`
    : '';

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim()) return;
    setIsAddingNote(true);
    try {
      const created = await customersService.addCustomerNote(customer.id, newNote.trim(), currentUserName);
      setNotes([created, ...notes]);
      setNewNote('');
    } catch {
      alert('Could not add note.');
    } finally {
      setIsAddingNote(false);
    }
  };

  const saveNoteEdit = async (id: string) => {
    if (!editingText.trim()) return;
    try {
      const updated = await customersService.updateCustomerNote(id, editingText.trim());
      setNotes(notes.map((n) => (n.id === id ? updated : n)));
      setEditingNoteId(null);
    } catch {
      alert('Could not update note.');
    }
  };

  const deleteNote = async (id: string) => {
    if (!(await confirmDialog('Are you sure want to delete this record?'))) return;
    try {
      await customersService.deleteCustomerNote(id);
      setNotes(notes.filter((n) => n.id !== id));
    } catch {
      alert('Could not delete note.');
    }
  };

  const Row = ({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) => (
    <div className="flex items-start gap-2 text-xs text-gray-800">
      <span className="w-24 shrink-0 text-gray-500 flex items-center gap-1.5">
        {icon}
        {label}:
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
  const ic = 'w-3.5 h-3.5 text-gray-400';

  const tabBtn = (id: Tab, label: string, count?: number) => (
    <button
      onClick={() => setTab(id)}
      className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
        tab === id ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
      }`}
    >
      {label}
      {count != null && count > 0 && <span className="ml-1 text-gray-400">({count})</span>}
    </button>
  );

  const card = 'bg-white rounded-xl border border-gray-200';
  const cardTitle = 'px-4 py-3 border-b border-gray-100 text-sm font-bold text-gray-800';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`#${customer.customer_number} - ${customer.name}`} maxWidth="4xl">
      <div className="space-y-4">
        {/* Header: category, status, quick actions */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold"
            style={{ color: catColor, backgroundColor: hexToRgba(catColor, 0.15) }}
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: catColor }} />
            {customer.category || 'New'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
              customer.status === 'Active' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
            }`}
          >
            {customer.status}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {customer.phone && (
              <a href={`tel:${customer.phone}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold">
                <Phone className="w-3.5 h-3.5" /> Call
              </a>
            )}
            <button onClick={() => setMessage('whatsapp')} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-semibold cursor-pointer">
              <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
            </button>
            <button onClick={() => setMessage('email')} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-xs font-semibold cursor-pointer">
              <Mail className="w-3.5 h-3.5" /> Email
            </button>
            {onAddTask && (
              <button onClick={() => onAddTask(customer)} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-xs font-semibold cursor-pointer">
                <Clock className="w-3.5 h-3.5" /> Add task
              </button>
            )}
            <button
              onClick={() => {
                onClose();
                onEdit(customer);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" /> Edit
            </button>
          </div>
        </div>

        {/* Tabs (UpTeams: Customer / Notes / Sales) */}
        <div className="flex items-center border-b border-gray-200">
          {tabBtn('customer', 'Customer')}
          {tabBtn('notes', 'Notes', notes.length)}
          {tabBtn('sales', 'Sales', customerOrders.length)}
          {tab === 'sales' && onAddOrder && (
            <div className="relative ml-auto mb-1.5" ref={addMenuRef}>
              <button
                onClick={() => setAddMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {addMenuOpen && (
                <div className="absolute right-0 top-9 z-40 w-44 bg-white border border-gray-200 rounded-md shadow-xl py-1 text-xs">
                  {([
                    ['proforma_invoice', 'Add Proforma Invoice'],
                    ['invoice', 'Add Invoice'],
                  ] as const).map(([type, label]) => (
                    <button
                      key={type}
                      onClick={() => {
                        setAddMenuOpen(false);
                        onAddOrder(type, customer);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-gray-50 cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {tab === 'customer' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="space-y-4">
              <div className={card}>
                <h4 className={cardTitle}>Basic Details</h4>
                <div className="p-4 space-y-2.5">
                  <Row icon={<UserIcon className={ic} />} label="Name">{customer.name}</Row>
                  {customer.company && <Row icon={<Building className={ic} />} label="Company">{customer.company}</Row>}
                  <Row icon={<UserIcon className={ic} />} label="Staff">
                    <span className="inline-flex items-center gap-1.5">
                      <span title={customer.staff_name || 'Unassigned'} className="w-6 h-6 rounded-full bg-[#e8eaf6] text-[#3949ab] text-[10px] font-bold flex items-center justify-center">
                        {initials(customer.staff_name)}
                      </span>
                      {customer.staff_name || 'Unassigned'}
                    </span>
                  </Row>
                  {customer.phone && (
                    <Row icon={<Phone className={ic} />} label="Phone">
                      <a href={`tel:${customer.phone}`} className="text-[#3949ab] hover:underline">{customer.phone}</a>
                    </Row>
                  )}
                  {customer.email && (
                    <Row icon={<Mail className={ic} />} label="Email">
                      <a href={`mailto:${customer.email}`} className="text-[#3949ab] hover:underline">{customer.email}</a>
                    </Row>
                  )}
                  {/* extra numbers / emails (reference only: WhatsApp and Email buttons use the main ones above) */}
                  {customerExtras(customer).phones.map((p, i) => (
                    <Row key={`xp${i}`} icon={<Phone className={ic} />} label={p.label ? `Phone (${p.label})` : 'Alt. Phone'}>
                      <a href={`tel:${p.value}`} className="text-[#3949ab] hover:underline">{p.value}</a>
                    </Row>
                  ))}
                  {customerExtras(customer).emails.map((m, i) => (
                    <Row key={`xe${i}`} icon={<Mail className={ic} />} label={m.label ? `Email (${m.label})` : 'Alt. Email'}>
                      <a href={`mailto:${m.value}`} className="text-[#3949ab] hover:underline">{m.value}</a>
                    </Row>
                  ))}
                  {customer.website && (
                    <Row icon={<Globe className={ic} />} label="Website">
                      <a href={/^https?:/i.test(customer.website) ? customer.website : `https://${customer.website}`} target="_blank" rel="noreferrer" className="text-[#3949ab] hover:underline">
                        {customer.website}
                      </a>
                    </Row>
                  )}
                </div>
              </div>
            </div>

            <div className={card}>
              <h4 className={cardTitle}>Address Details</h4>
              <div className="p-4 space-y-2.5">
                {customer.gst && <Row icon={<Percent className={ic} />} label="GST">{customer.gst}</Row>}
                {customer.lat_long && (
                  <Row icon={<Navigation className={ic} />} label="Location">
                    <a href={mapsUrl} target="_blank" rel="noreferrer" className="text-[#3949ab] hover:underline">{customer.lat_long}</a>
                  </Row>
                )}
                {street && <Row icon={<MapIcon className={ic} />} label={customer.area ? 'Street' : 'Area'}>{street}</Row>}
                {customer.area && <Row icon={<MapIcon className={ic} />} label="Area">{customer.area}</Row>}
                {customer.city && <Row icon={<Landmark className={ic} />} label="City">{customer.city}</Row>}
                {customer.state && <Row icon={<MapPin className={ic} />} label="State">{customer.state}</Row>}
                {customer.pincode && <Row icon={<Hash className={ic} />} label="Pincode">{customer.pincode}</Row>}
                {customer.country && <Row icon={<Flag className={ic} />} label="Country">{customer.country}</Row>}
                {!customer.gst && !fullAddress && !customer.lat_long && <p className="text-xs text-gray-400">No address details.</p>}
                <div className="pt-2 mt-2 border-t border-gray-100 text-[11px] text-gray-400 space-y-0.5">
                  <div>
                    Created {customer.created_by ? `by ${customer.created_by} ` : ''}on {new Date(customer.created_at).toLocaleString('en-GB')}
                  </div>
                  {customer.updated_at && <div>Updated on {new Date(customer.updated_at).toLocaleString('en-GB')}</div>}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <div className="space-y-3">
            <form onSubmit={handleAddNote} className="flex gap-2">
              <input
                type="text"
                placeholder="Add Note..."
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                className="flex-1 text-xs border border-gray-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-[#3949ab] outline-none"
              />
              <button
                type="submit"
                disabled={isAddingNote || !newNote.trim()}
                className="px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {isAddingNote ? 'Adding...' : 'Add Note'}
              </button>
            </form>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-[#f8fafc] text-gray-600">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold w-32">Date &amp; Time</th>
                    <th className="text-left px-3 py-2 font-semibold">Note</th>
                    <th className="text-left px-3 py-2 font-semibold w-16">Staff</th>
                    <th className="w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {isLoadingNotes ? (
                    <tr><td colSpan={4} className="text-center py-6 text-gray-400">Loading notes...</td></tr>
                  ) : notes.length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-6 text-gray-400">No records found</td></tr>
                  ) : (
                    notes.map((n) => {
                      const dt = fmtDateTime(n.created_at);
                      return (
                        <tr key={n.id} className={n.is_system ? 'bg-gray-50/60' : ''}>
                          <td className="px-3 py-2 align-top whitespace-nowrap">
                            <div className="font-medium text-gray-700">{dt.date}</div>
                            <div className="text-gray-400 flex items-center gap-1"><Clock className="w-3 h-3" />{dt.time}</div>
                          </td>
                          <td className="px-3 py-2 align-top text-gray-800">
                            {editingNoteId === n.id ? (
                              <div className="flex gap-1.5">
                                <input value={editingText} onChange={(e) => setEditingText(e.target.value)} className="flex-1 border border-gray-300 rounded px-2 py-1" autoFocus />
                                <button onClick={() => saveNoteEdit(n.id)} className="p-1 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"><Check className="w-4 h-4" /></button>
                                <button onClick={() => setEditingNoteId(null)} className="p-1 text-gray-500 hover:bg-gray-100 rounded cursor-pointer"><X className="w-4 h-4" /></button>
                              </div>
                            ) : (
                              <span className={`whitespace-pre-wrap ${n.is_system ? 'text-gray-500 italic' : ''}`}>{n.content}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 align-top">
                            <span title={n.staff_name || ''} className="w-7 h-7 rounded-full bg-[#e8eaf6] text-[#3949ab] text-[10px] font-bold flex items-center justify-center">
                              {initials(n.staff_name)}
                            </span>
                          </td>
                          <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                            {!n.is_system && editingNoteId !== n.id && (
                              <button
                                onClick={() => {
                                  setEditingNoteId(n.id);
                                  setEditingText(n.content);
                                }}
                                className="p-1 text-[#1a237e] hover:bg-gray-100 rounded cursor-pointer"
                                title="Edit note"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button onClick={() => deleteNote(n.id)} className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer" title="Delete note">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'sales' && (
          <div className="border border-gray-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#f8fafc] text-gray-600">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Date</th>
                  <th className="text-left px-3 py-2 font-semibold">ID</th>
                  <th className="text-center px-3 py-2 font-semibold">Items</th>
                  <th className="text-right px-3 py-2 font-semibold">Amount (₹)</th>
                  <th className="text-right px-3 py-2 font-semibold">Paid (₹)</th>
                  <th className="text-left px-3 py-2 font-semibold">Staff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {customerOrders.length === 0 ? (
                  <tr><td colSpan={6} className="text-center py-6 text-gray-400">No records found</td></tr>
                ) : (
                  customerOrders.map((o) => {
                    return (
                      <tr key={o.id} className="hover:bg-blue-50/30 cursor-pointer" onClick={() => onOpenOrder?.(o)}>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {o.date ? new Date(o.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}
                        </td>
                        <td className="px-3 py-2 font-bold text-[#1a237e] whitespace-nowrap">{docNumber(o)}</td>
                        <td className="px-3 py-2 text-center">{(o.items || []).length}</td>
                        <td className="px-3 py-2 text-right font-semibold">{Number(o.total_amount || 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right">{Number(o.payment_amount || 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2">
                          <span title={o.staff_name || ''} className="w-7 h-7 rounded-full bg-[#e8eaf6] text-[#3949ab] text-[10px] font-bold flex items-center justify-center">
                            {initials(o.staff_name)}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer */}
        <div className="pt-4 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
          {/* UpTeams: a customer must be marked Inactive before it can be deleted */}
          {customer.status === 'Inactive' ? (
            <button
              type="button"
              onClick={async () => {
                const ok = await confirmDialog(
                  `Delete customer #${customer.customer_number} (${customer.name})?\nThis permanently removes the customer and cannot be undone.`,
                  { title: 'Delete Customer?', confirmText: 'Yes, Delete', cancelText: 'No, Keep' }
                );
                if (ok) {
                  onDelete(customer.id);
                  onClose();
                }
              }}
              className="px-3.5 py-2 text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Delete Customer
            </button>
          ) : (
            <span className="text-[11px] text-gray-400">Mark the customer Inactive to delete it.</span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleStatus(customer.id, customer.status === 'Active' ? 'Inactive' : 'Active')}
              className="px-3.5 py-2 border border-gray-300 hover:bg-gray-50 rounded-lg text-xs font-semibold text-gray-700 flex items-center gap-1.5 cursor-pointer"
            >
              {customer.status === 'Active' ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
              Mark {customer.status === 'Active' ? 'Inactive' : 'Active'}
            </button>
            <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
              Close
            </button>
          </div>
        </div>
      </div>

      <SendMessageModal
        isOpen={!!message}
        onClose={() => setMessage(null)}
        channel={message || 'whatsapp'}
        module="Customers"
        target={{
          name: customer.name,
          company: customer.company,
          phone: customer.phone,
          email: customer.email,
          staffName: customer.staff_name,
          id: customer.customer_number,
        }}
      />
    </Modal>
  );
};
