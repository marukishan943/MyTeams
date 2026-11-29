import React, { useState, useEffect, useMemo } from 'react';
import { Modal } from '../common/Modal';
import { getLeadAttachment, openLeadAttachment } from '../../lib/leadAttachment';
import { LeadFollowupLog } from '../tasks/LeadFollowupLog';
import { leadExtras } from '../../lib/extraContacts';
import {
  Building,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Send,
  Trash2,
  Edit2,
  Clock,
  Star,
  User as UserIcon,
  Globe,
  FileText,
  Tag,
  MessageCircle,
  Check,
  X,
  Target,
} from 'lucide-react';
import type { CrmConfig, Lead, LeadNote, SalesOrder } from '../../types/crm';
import { leadsService } from '../../services/leadsService';
import { SendMessageModal } from './SendMessageModal';

import { confirmDialog } from '../common/confirmDialog';
interface LeadDetailModalProps {
  lead: Lead | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (lead: Lead) => void;
  onDelete: (id: string) => void;
  onStageChange: (leadId: string, stage: string) => Promise<void>;
  onUpdateLead: (leadId: string, updates: Partial<Lead>) => Promise<void>;
  onOpenOrder?: (order: SalesOrder) => void;
  config: CrmConfig;
  orders: SalesOrder[];
  currentUserName?: string;
  /** flag `task_manager`: shows an "Add task" button that opens the task form for this lead */
  onAddTask?: (lead: Lead) => void;
  /** flag `task_manager`: adds a "Follow-ups" tab (the follow-up log of this lead); the key reloads it when tasks change */
  followupsKey?: string;
}

type Tab = 'lead' | 'notes' | 'sales' | 'followups';

function hexToRgba(hex: string, alpha: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
  };
};

const initials = (name?: string) => {
  if (!name) return '??';
  const p = name.trim().split(/\s+/);
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase();
};

export const LeadDetailModal: React.FC<LeadDetailModalProps> = ({
  lead,
  isOpen,
  onClose,
  onEdit,
  onDelete,
  onStageChange,
  onUpdateLead,
  onOpenOrder,
  config,
  orders,
  currentUserName,
  onAddTask,
  followupsKey,
}) => {
  const [tab, setTab] = useState<Tab>('lead');
  const [notes, setNotes] = useState<LeadNote[]>([]);
  const [newNoteContent, setNewNoteContent] = useState('');
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [message, setMessage] = useState<'whatsapp' | 'email' | null>(null);

  useEffect(() => {
    if (lead?.id && isOpen) {
      setTab('lead');
      loadNotes(lead.id);
    }
  }, [lead?.id, isOpen]);

  // Reload notes after a stage change (system note is written), and when automatic follow-ups wrote their log lines
  useEffect(() => {
    if (lead?.id && isOpen) loadNotes(lead.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.stage, followupsKey]);

  const loadNotes = async (leadId: string) => {
    setIsLoadingNotes(true);
    try {
      setNotes(await leadsService.fetchLeadNotes(leadId));
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingNotes(false);
    }
  };

  const leadOrders = useMemo(() => {
    if (!lead) return [];
    return orders
      .filter((o) => o.lead_id === lead.id || (lead.customer_id && o.customer_id === lead.customer_id))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [orders, lead]);

  if (!lead) return null;

  const stage = config.stages.find((s) => s.key === lead.stage);
  const stageColor = stage?.color || '#6b7280';
  const sourceName = config.sources.find((s) => s.key === lead.source)?.name || lead.source || '—';

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteContent.trim()) return;
    setIsAddingNote(true);
    try {
      const created = await leadsService.addLeadNote(lead.id, newNoteContent.trim(), currentUserName || '');
      setNotes([created, ...notes]);
      setNewNoteContent('');
    } catch (err) {
      console.error(err);
      alert('Could not add note.');
    } finally {
      setIsAddingNote(false);
    }
  };

  const saveNoteEdit = async (id: string) => {
    if (!editingText.trim()) return;
    try {
      const updated = await leadsService.updateLeadNote(id, editingText.trim());
      setNotes(notes.map((n) => (n.id === id ? updated : n)));
      setEditingNoteId(null);
    } catch {
      alert('Could not update note.');
    }
  };

  const deleteNote = async (id: string) => {
    if (!(await confirmDialog('Are you sure want to delete this record?'))) return;
    try {
      await leadsService.deleteLeadNote(id);
      setNotes(notes.filter((n) => n.id !== id));
    } catch {
      alert('Could not delete note.');
    }
  };

  const address = [lead.street, lead.area, lead.city, lead.state, lead.pincode, lead.country].filter((x) => x && String(x).trim()).join(', ');
  const mapsUrl = lead.lat_long
    ? `https://www.google.com/maps?q=${encodeURIComponent(lead.lat_long)}`
    : address
    ? `https://www.google.com/maps/search/${encodeURIComponent(address)}`
    : '';

  const Row = ({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) => (
    <div className="flex items-start gap-2 text-xs text-gray-800">
      <span className="font-semibold w-28 shrink-0 text-gray-500 flex items-center gap-1.5">
        {icon}
        {label}:
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );

  const tabBtn = (id: Tab, label: string, count?: number) => (
    <button
      onClick={() => setTab(id)}
      className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
        tab === id ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
      }`}
    >
      {label}
      {count != null && <span className="ml-1 text-gray-400">({count})</span>}
    </button>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`#${lead.lead_number} - ${lead.name}`} maxWidth="4xl">
      <div className="space-y-4">
        {/* Header: rating, stage, quick actions */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center" title="Rating">
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                key={i}
                onClick={() => onUpdateLead(lead.id, { rating: lead.rating === i ? 0 : i })}
                className="p-0.5 cursor-pointer"
              >
                <Star className={`w-4 h-4 ${i <= (lead.rating || 0) ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`} />
              </button>
            ))}
          </div>
          <select
            value={lead.stage}
            onChange={(e) => onStageChange(lead.id, e.target.value)}
            className="px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer outline-none"
            style={{ backgroundColor: hexToRgba(stageColor, 0.1), color: stageColor, borderColor: hexToRgba(stageColor, 0.4) }}
            title="Change stage"
          >
            {[...config.stages].sort((a, b) => a.order_no - b.order_no).map((s) => (
              <option key={s.key} value={s.key}>{s.name}</option>
            ))}
          </select>
          <div className="ml-auto flex items-center gap-2">
            {lead.phone && (
              <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold">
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
              <button onClick={() => onAddTask(lead)} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-lg text-xs font-semibold cursor-pointer">
                <Clock className="w-3.5 h-3.5" /> Add task
              </button>
            )}
            <button
              onClick={() => {
                onClose();
                onEdit(lead);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" /> Edit
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200">
          {tabBtn('lead', 'Lead')}
          {tabBtn('notes', 'Notes', notes.length)}
          {tabBtn('sales', 'Sales', leadOrders.length)}
          {followupsKey !== undefined && tabBtn('followups', 'Follow-ups')}
        </div>

        {tab === 'followups' && followupsKey !== undefined && (
          <LeadFollowupLog leadId={lead.id} refreshKey={followupsKey} stageName={(k) => config.stages.find((s) => s.key === k)?.name || k} />
        )}

        {tab === 'lead' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white p-4 rounded-xl border border-gray-200 space-y-2.5">
              <h4 className="text-sm font-bold text-gray-800 mb-1">Contact Details</h4>
              <Row icon={<UserIcon className="w-3.5 h-3.5 text-gray-400" />} label="Name">
                <span className="font-semibold">{lead.name}</span>
              </Row>
              {lead.company && <Row icon={<Building className="w-3.5 h-3.5 text-gray-400" />} label="Company">{lead.company}</Row>}
              <Row icon={<Phone className="w-3.5 h-3.5 text-gray-400" />} label="Phone">
                <a href={`tel:${lead.phone}`} className="text-[#3949ab] font-semibold hover:underline">{lead.phone}</a>
              </Row>
              {lead.email && (
                <Row icon={<Mail className="w-3.5 h-3.5 text-gray-400" />} label="Email">
                  <a href={`mailto:${lead.email}`} className="text-[#3949ab] hover:underline">{lead.email}</a>
                </Row>
              )}
              {/* extra numbers / emails (reference only: Call, WhatsApp and Email buttons use the main ones above) */}
              {leadExtras(lead).phones.map((p, i) => (
                <Row key={`xp${i}`} icon={<Phone className="w-3.5 h-3.5 text-gray-300" />} label={p.label ? `Phone (${p.label})` : 'Alt. Phone'}>
                  <a href={`tel:${p.value}`} className="text-[#3949ab] hover:underline">{p.value}</a>
                </Row>
              ))}
              {leadExtras(lead).emails.map((m, i) => (
                <Row key={`xe${i}`} icon={<Mail className="w-3.5 h-3.5 text-gray-300" />} label={m.label ? `Email (${m.label})` : 'Alt. Email'}>
                  <a href={`mailto:${m.value}`} className="text-[#3949ab] hover:underline">{m.value}</a>
                </Row>
              ))}
              {lead.website && (
                <Row icon={<Globe className="w-3.5 h-3.5 text-gray-400" />} label="Website">
                  <a href={/^https?:/i.test(lead.website) ? lead.website : `https://${lead.website}`} target="_blank" rel="noreferrer" className="text-[#3949ab] hover:underline">{lead.website}</a>
                </Row>
              )}
              {lead.gst && <Row icon={<FileText className="w-3.5 h-3.5 text-gray-400" />} label="GST No.">{lead.gst}</Row>}
              {address && (
                <Row icon={<MapPin className="w-3.5 h-3.5 text-gray-400" />} label="Address">
                  {mapsUrl ? <a href={mapsUrl} target="_blank" rel="noreferrer" className="hover:underline">{address}</a> : address}
                </Row>
              )}
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 space-y-2.5">
              <h4 className="text-sm font-bold text-gray-800 mb-1">Lead Details</h4>
              <Row icon={<UserIcon className="w-3.5 h-3.5 text-gray-400" />} label="Staff">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-6 h-6 rounded-full bg-[#e8eaf6] text-[#3949ab] text-[10px] font-bold flex items-center justify-center">{initials(lead.staff_name)}</span>
                  {lead.staff_name || 'Unassigned'}
                </span>
              </Row>
              <Row icon={<Calendar className="w-3.5 h-3.5 text-gray-400" />} label="Date">
                {new Date(lead.date || lead.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </Row>
              <Row icon={<Target className="w-3.5 h-3.5 text-gray-400" />} label="Source">
                <span className="px-1.5 py-0.5 border border-gray-400 rounded text-[11px]">{sourceName}</span>
              </Row>
              {lead.title && <Row icon={<FileText className="w-3.5 h-3.5 text-gray-400" />} label="Title">{lead.title}</Row>}
              {lead.value != null && Number(lead.value) > 0 && (
                <Row icon={<Tag className="w-3.5 h-3.5 text-gray-400" />} label="Value">₹ {Number(lead.value).toLocaleString('en-IN')}</Row>
              )}
              {lead.campaign && <Row icon={<Tag className="w-3.5 h-3.5 text-gray-400" />} label="Campaign">{lead.campaign}</Row>}
              {lead.note && <Row icon={<FileText className="w-3.5 h-3.5 text-gray-400" />} label="Note">{lead.note}</Row>}
              {config.customFields
                .filter((f) => f.module === 'lead' && !['reference', 'note', 'image'].includes(f.field_key))
                .map((f) => {
                  const v = (lead.custom_fields || {})[f.field_key];
                  return v ? (
                    <Row key={f.id} icon={<Tag className="w-3.5 h-3.5 text-gray-400" />} label={f.label}>{String(v)}</Row>
                  ) : null;
                })}
              {getLeadAttachment(lead.custom_fields) && (
                <Row icon={<FileText className="w-3.5 h-3.5 text-gray-400" />} label="Attachment">
                  <button
                    type="button"
                    onClick={() => openLeadAttachment(getLeadAttachment(lead.custom_fields)!.path).catch((e) => alert(e.message))}
                    className="text-[#1a237e] underline cursor-pointer text-left"
                  >
                    {getLeadAttachment(lead.custom_fields)!.name}
                  </button>
                </Row>
              )}
              {(lead.visit_images || []).length > 0 && (
                <Row icon={<FileText className="w-3.5 h-3.5 text-gray-400" />} label="Image">
                  <span className="flex flex-wrap gap-2">
                    {(lead.visit_images || []).map((url) => (
                      <a key={url} href={url} target="_blank" rel="noreferrer">
                        <img src={url} alt="Lead attachment" className="w-20 h-20 object-cover rounded border border-gray-200" />
                      </a>
                    ))}
                  </span>
                </Row>
              )}
              <div className="pt-2 mt-2 border-t border-gray-100 text-[11px] text-gray-400 space-y-0.5">
                <div>
                  Created {lead.created_by_name ? `by ${lead.created_by_name} ` : ''}on {new Date(lead.created_at).toLocaleString('en-GB')}
                </div>
                {lead.updated_at && (
                  <div>
                    Updated {lead.updated_by_name ? `by ${lead.updated_by_name} ` : ''}on {new Date(lead.updated_at).toLocaleString('en-GB')}
                  </div>
                )}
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
                value={newNoteContent}
                onChange={(e) => setNewNoteContent(e.target.value)}
                className="flex-1 text-xs border border-gray-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-[#3949ab] outline-none"
              />
              <button
                type="submit"
                disabled={isAddingNote || !newNoteContent.trim()}
                className="px-4 py-2 bg-[#1a237e] hover:bg-[#151c65] text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isAddingNote ? 'Adding...' : 'Add Note'}</span>
              </button>
            </form>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-[#f8fafc] text-gray-600">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold w-28">Date &amp; Time</th>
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
                  <th className="text-left px-3 py-2 font-semibold">Items</th>
                  <th className="text-right px-3 py-2 font-semibold">Amount (₹)</th>
                  <th className="text-right px-3 py-2 font-semibold">Paid (₹)</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-left px-3 py-2 font-semibold">Staff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {leadOrders.length === 0 ? (
                  <tr><td colSpan={7} className="text-center py-6 text-gray-400">No records found</td></tr>
                ) : (
                  leadOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-blue-50/30 cursor-pointer" onClick={() => onOpenOrder?.(o)}>
                      <td className="px-3 py-2 whitespace-nowrap">{o.date ? new Date(o.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}</td>
                      <td className="px-3 py-2 font-bold text-[#1a237e] whitespace-nowrap">{o.id_prefix || (o.type === 'invoice' ? 'INV-' : o.type === 'proforma_invoice' ? 'PFI-' : '')}{o.order_number}</td>
                      <td className="px-3 py-2">{(o.items || []).map((i) => `${i.product} × ${i.quantity}`).join(', ')}</td>
                      <td className="px-3 py-2 text-right font-semibold">{Number(o.total_amount || 0).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 text-right">{Number(o.payment_amount || 0).toLocaleString('en-IN')}</td>
                      <td className="px-3 py-2 capitalize">{o.status}</td>
                      <td className="px-3 py-2">{o.staff_name}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer */}
        <div className="pt-4 border-t border-gray-100 flex items-center justify-between">
          <button
            type="button"
            onClick={async () => {
              if ((await confirmDialog(`Are you sure you want to delete lead #${lead.lead_number}?`))) {
                onDelete(lead.id);
                onClose();
              }
            }}
            className="px-3.5 py-2 text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-semibold flex items-center space-x-1.5 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete Lead</span>
          </button>
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Close
          </button>
        </div>
      </div>

      <SendMessageModal
        isOpen={!!message}
        onClose={() => setMessage(null)}
        channel={message || 'whatsapp'}
        module="Leads"
        target={{
          name: lead.name,
          company: lead.company,
          phone: lead.phone,
          email: lead.email,
          staffName: lead.staff_name,
          id: lead.lead_number,
          stage: stage?.name,
        }}
      />
    </Modal>
  );
};
