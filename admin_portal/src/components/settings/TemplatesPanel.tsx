import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Pencil, Trash2, ChevronLeft, ChevronRight, Bold, Italic, List, ListOrdered, Link2, Quote, Undo2, Redo2 } from 'lucide-react';
import type { MessageTemplate } from '../../types/crm';
import { templateService } from '../../services/templateService';

import { confirmDialog } from '../common/confirmDialog';
/* Settings → Templates, same screens and rules as UpTeams:
 * - Whatsapp / Email tabs, table Name · Subject · Event · Module · Action
 * - "Default" templates can be edited but not deleted
 * - Add/Edit page: Module (locked when editing), Status, Name, Subject, rich-text body, Placeholders tags
 */

type Channel = 'whatsapp' | 'email';
type Module = MessageTemplate['module'];

const MODULES: Module[] = ['Leads', 'Customers', 'Proforma Invoices', 'Invoices'];

const TAGS: Record<string, { label: string; tag: string }[]> = {
  Leads: [
    { label: 'Id', tag: 'id' },
    { label: 'Customer Name', tag: 'contactName' },
    { label: 'Phone', tag: 'phone' },
    { label: 'Email', tag: 'email' },
    { label: 'Customer Company', tag: 'customerCompanyName' },
    { label: 'Address', tag: 'contactAddress' },
    { label: 'Title', tag: 'title' },
    { label: 'Date', tag: 'date' },
    { label: 'Website', tag: 'website' },
    { label: 'Lead Stage', tag: 'stage' },
    { label: 'Lead Source', tag: 'source' },
    { label: 'Lead Campaign', tag: 'campaign' },
    { label: 'Created On', tag: 'created_at' },
    { label: 'Brand Name', tag: 'brand_name' },
    { label: 'Company Name', tag: 'companyName' },
    { label: 'Staff', tag: 'fk_user_id' },
  ],
  Customers: [
    { label: 'Id', tag: 'id' },
    { label: 'Name', tag: 'name' },
    { label: 'Phone', tag: 'phone' },
    { label: 'Email', tag: 'email' },
    { label: 'Customer Company', tag: 'customerCompanyName' },
    { label: 'Address', tag: 'address' },
    { label: 'Category', tag: 'category' },
    { label: 'Territory', tag: 'territory' },
    { label: 'Industry', tag: 'industry' },
    { label: 'Created On', tag: 'created_at' },
    { label: 'Brand Name', tag: 'brand_name' },
    { label: 'Company Name', tag: 'companyName' },
    { label: 'Staff', tag: 'fk_user_id' },
  ],
  'Proforma Invoices': [
    { label: 'Proforma Number', tag: 'id' },
    { label: 'Name', tag: 'contactName' },
    { label: 'Email', tag: 'email' },
    { label: 'Phone', tag: 'phone' },
    { label: 'Address', tag: 'contactAddress' },
    { label: 'Customer Company', tag: 'customerCompanyName' },
    { label: 'Amount', tag: 'amount' },
    { label: 'Public Link', tag: 'link' },
    { label: 'Created On', tag: 'created_at' },
    { label: 'Brand Name', tag: 'brand_name' },
    { label: 'Company Name', tag: 'companyName' },
  ],
  Invoices: [
    { label: 'Invoice Number', tag: 'id' },
    { label: 'Customer Name', tag: 'contactName' },
    { label: 'Email', tag: 'email' },
    { label: 'Phone', tag: 'phone' },
    { label: 'Address', tag: 'contactAddress' },
    { label: 'Amount', tag: 'amount' },
    { label: 'Customer Company', tag: 'customerCompanyName' },
    { label: 'Public Link', tag: 'link' },
    { label: 'Created On', tag: 'created_at' },
    { label: 'Brand Name', tag: 'brand_name' },
    { label: 'Company Name', tag: 'companyName' },
  ],
};

/** flag `dispatch_notify`: extra Invoice placeholders for the "courier details to the customer" message */
const DISPATCH_TAGS = [
  { label: 'Courier / Transport', tag: 'courier' },
  { label: 'Tracking / LR No.', tag: 'trackingNo' },
  { label: 'Dispatch Date', tag: 'dispatchDate' },
];

const inputCls =
  'w-full h-9 border border-gray-300 rounded-md px-3 text-xs bg-white focus:outline-none focus:border-[#1a237e] focus:ring-1 focus:ring-[#1a237e] disabled:bg-gray-100 disabled:text-gray-500';
const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';

/** plain text (older templates) → simple HTML for the editor */
const toHtml = (s: string) =>
  /<[a-z][\s\S]*>/i.test(s)
    ? s
    : s
        .split('\n')
        .map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
        .join('<br>');

const isEmptyHtml = (html: string) => !html.replace(/<br\s*\/?>|<\/?p>|&nbsp;|\s/gi, '');

/* ───────────── rich text editor (B, I, lists, link, quote, undo, redo) ───────────── */
function RichEditor({ html, onChange, editorRef }: { html: string; onChange: (v: string) => void; editorRef: React.RefObject<HTMLDivElement | null> }) {
  const loaded = useRef(false);
  useEffect(() => {
    if (editorRef.current && !loaded.current) {
      editorRef.current.innerHTML = html;
      loaded.current = true;
    }
  }, [html, editorRef]);

  const cmd = (name: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(name, false, value);
    onChange(editorRef.current?.innerHTML || '');
  };
  const btn = 'p-1.5 rounded hover:bg-gray-100 text-gray-700 cursor-pointer';
  return (
    <div className="border border-gray-300 rounded-md overflow-hidden focus-within:border-[#1a237e]">
      <div className="flex items-center gap-0.5 px-2 py-1 border-b border-gray-200 bg-white">
        <button type="button" className={btn} title="Bold" onClick={() => cmd('bold')}><Bold className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn} title="Italic" onClick={() => cmd('italic')}><Italic className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn} title="Bulleted list" onClick={() => cmd('insertUnorderedList')}><List className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn} title="Numbered list" onClick={() => cmd('insertOrderedList')}><ListOrdered className="w-3.5 h-3.5" /></button>
        <button
          type="button"
          className={btn}
          title="Link"
          onClick={() => {
            const url = window.prompt('Link URL');
            if (url) cmd('createLink', /^https?:|^mailto:/i.test(url) ? url : `https://${url}`);
          }}
        >
          <Link2 className="w-3.5 h-3.5" />
        </button>
        <button type="button" className={btn} title="Quote" onClick={() => cmd('formatBlock', 'blockquote')}><Quote className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn} title="Undo" onClick={() => cmd('undo')}><Undo2 className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn} title="Redo" onClick={() => cmd('redo')}><Redo2 className="w-3.5 h-3.5" /></button>
      </div>
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onChange((e.target as HTMLDivElement).innerHTML)}
        className="min-h-[220px] max-h-[460px] overflow-y-auto p-3 text-xs text-gray-800 outline-none leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-300 [&_blockquote]:pl-3 [&_blockquote]:text-gray-600 [&_a]:text-[#3949ab] [&_a]:underline"
      />
    </div>
  );
}

/* ───────────── Add / Edit page ───────────── */
function TemplateForm({
  channel,
  initial,
  onCancel,
  onSaved,
  hasDefault,
  createdBy,
  dispatchTags,
}: {
  channel: Channel;
  initial: MessageTemplate | null;
  onCancel: () => void;
  onSaved: (t: MessageTemplate) => void;
  hasDefault: (module: Module, channel: Channel) => boolean;
  /** set for non-admin staff in the Templates module: the new template belongs to them and is never the company Default */
  createdBy?: string;
  dispatchTags?: boolean;
}) {
  const [module, setModule] = useState<Module | ''>(initial?.module || '');
  const [name, setName] = useState(initial?.name || '');
  const [subject, setSubject] = useState(initial?.subject || '');
  const [body, setBody] = useState(toHtml(initial?.content || ''));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<'subject' | 'body'>('body');
  const subjectRef = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null);

  const rememberCaret = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && editorRef.current?.contains(sel.anchorNode)) savedRange.current = sel.getRangeAt(0).cloneRange();
  };

  const insertTag = (tag: string) => {
    const text = `{{${tag}}}`;
    if (lastFocus.current === 'subject' && subjectRef.current) {
      const el = subjectRef.current;
      const s = el.selectionStart ?? subject.length;
      const e = el.selectionEnd ?? subject.length;
      const next = subject.slice(0, s) + text + subject.slice(e);
      setSubject(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(s + text.length, s + text.length);
      });
      return;
    }
    const ed = editorRef.current;
    if (!ed) return;
    ed.focus();
    const sel = window.getSelection();
    if (sel && savedRange.current) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    document.execCommand('insertText', false, text);
    rememberCaret();
    setBody(ed.innerHTML);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!module) return setError('Module is required.');
    if (!name.trim()) return setError('Name is required.');
    if (!subject.trim()) return setError('Subject is required.');
    if (isEmptyHtml(body)) return setError('Body is required.');
    setSaving(true);
    setError('');
    try {
      const saved = await templateService.saveTemplate({
        id: initial?.id,
        name: name.trim(),
        module,
        channel,
        subject: subject.trim(),
        content: body,
        // the first template of a module becomes its Default (UpTeams keeps one default per module)
        is_default: initial ? initial.is_default : createdBy ? false : !hasDefault(module, channel),
        created_by: initial ? undefined : createdBy,
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const tags = module ? [...(TAGS[module] || []), ...(dispatchTags && module === 'Invoices' ? DISPATCH_TAGS : [])] : [];

  return (
    <form onSubmit={submit} className="space-y-3">
      <h2 className="text-base font-bold text-gray-900">
        {initial ? 'Edit' : 'Add'} {channel === 'whatsapp' ? 'Whatsapp' : 'Email'} Template
      </h2>
      {error && <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">{error}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>
                Module <span className="text-rose-500">*</span>
              </label>
              <select value={module} disabled={!!initial} onChange={(e) => setModule(e.target.value as Module)} className={`${inputCls} cursor-pointer`}>
                <option value="">Please Select</option>
                {[...MODULES, ...(initial && !MODULES.includes(initial.module) ? [initial.module] : [])].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            {module && (
              <div>
                <label className={labelCls}>Status</label>
                <select disabled className={inputCls}>
                  <option>Default</option>
                </select>
              </div>
            )}
            <div className={module ? 'sm:col-span-2' : ''}>
              <label className={labelCls}>
                Name <span className="text-rose-500">*</span>
              </label>
              <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>
              Subject <span className="text-rose-500">*</span>
            </label>
            <input
              ref={subjectRef}
              value={subject}
              onFocus={() => (lastFocus.current = 'subject')}
              onChange={(e) => setSubject(e.target.value)}
              className={inputCls}
            />
          </div>
          <div
            onFocus={() => (lastFocus.current = 'body')}
            onKeyUp={rememberCaret}
            onMouseUp={rememberCaret}
          >
            <label className={labelCls}>
              body <span className="text-rose-500">*</span>
            </label>
            <RichEditor html={body} onChange={setBody} editorRef={editorRef} />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5">
          <h3 className="text-base font-semibold text-gray-900 mb-3">{module || 'Placeholders tags'}</h3>
          {module ? (
            <div className="flex flex-wrap gap-1.5 p-2 bg-gray-50 rounded-lg border border-gray-100">
              {tags.map((t) => (
                <button
                  key={t.label}
                  type="button"
                  title={`{{${t.tag}}}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertTag(t.tag)}
                  className="px-2 py-0.5 rounded bg-[#283593] hover:bg-[#1a237e] text-white text-[11px] font-semibold cursor-pointer"
                >
                  {t.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="h-6 bg-gray-50 rounded border border-gray-100" />
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={saving} className="px-5 py-2 bg-[#1a237e] hover:bg-[#283593] text-white rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-md cursor-pointer">
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ───────────── List ───────────── */
/**
 * Rights inside the sidebar "Templates" module (flag `templates_module`). Not passed in Settings → Templates (Admin, everything).
 * ownOnly: edit / delete only the templates this person created.
 */
export interface TemplatesAccess {
  add: boolean;
  edit: boolean;
  delete: boolean;
  ownOnly: boolean;
  me: string;
}

export const TemplatesPanel: React.FC<{ access?: TemplatesAccess; dispatchTags?: boolean }> = ({ access, dispatchTags }) => {
  const mine = (t: MessageTemplate) => !!access && !!t.created_by && t.created_by.trim().toLowerCase() === access.me.trim().toLowerCase();
  const canAdd = !access || access.add;
  const canEdit = (t: MessageTemplate) => !access || (access.edit && (!access.ownOnly || mine(t)));
  const canDelete = (t: MessageTemplate) => (!access ? !t.is_default : access.delete && (access.ownOnly ? mine(t) : !t.is_default));
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [channel, setChannel] = useState<Channel>('whatsapp');
  const [view, setView] = useState<{ mode: 'list' } | { mode: 'form'; initial: MessageTemplate | null }>({ mode: 'list' });
  const [menuId, setMenuId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  useEffect(() => {
    templateService.fetchTemplates().then((list) => setTemplates(list.filter((t) => !t.id.startsWith('tmpl-'))));
  }, []);

  useEffect(() => {
    const close = () => setMenuId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const rows = useMemo(() => {
    const order = (m: string) => {
      const i = MODULES.indexOf(m as Module);
      return i === -1 ? 99 : i;
    };
    return templates
      .filter((t) => (t.channel || 'whatsapp') === channel)
      .sort((a, b) => order(a.module) - order(b.module) || Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
  }, [templates, channel]);

  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, pages);
  const pageRows = rows.slice((safePage - 1) * perPage, safePage * perPage);

  const hasDefault = (m: Module, ch: Channel) => templates.some((t) => t.module === m && (t.channel || 'whatsapp') === ch && t.is_default);

  const remove = async (t: MessageTemplate) => {
    if (!(await confirmDialog(`Are you sure you want to delete "${t.name}"?`))) return;
    try {
      await templateService.deleteTemplate(t.id);
      setTemplates((prev) => prev.filter((x) => x.id !== t.id));
    } catch (err) {
      alert(`Could not delete template: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (view.mode === 'form') {
    return (
      <TemplateForm
        channel={view.initial?.channel || channel}
        initial={view.initial}
        hasDefault={hasDefault}
        createdBy={access?.ownOnly ? access.me : undefined}
        dispatchTags={dispatchTags}
        onCancel={() => setView({ mode: 'list' })}
        onSaved={(saved) => {
          setTemplates((prev) => (prev.some((x) => x.id === saved.id) ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved]));
          setView({ mode: 'list' });
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <h2 className="text-base font-bold text-gray-900">Templates</h2>
      <div className="bg-white rounded-xl border border-gray-200 shadow-2xs text-xs">
        <div className="flex items-center justify-between gap-3 px-4 pt-2 border-b border-gray-200">
          <div className="flex gap-5">
            {(['whatsapp', 'email'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => {
                  setChannel(ch);
                  setPage(1);
                }}
                className={`py-2 border-b-2 -mb-px font-semibold cursor-pointer ${
                  channel === ch ? 'border-[#1a237e] text-[#1a237e]' : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                {ch === 'whatsapp' ? 'Whatsapp' : 'Email'}
              </button>
            ))}
          </div>
          {canAdd && (
            <button
              type="button"
              onClick={() => setView({ mode: 'form', initial: null })}
              className="mb-2 inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1a237e] hover:bg-[#283593] text-white rounded-md font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add {channel === 'whatsapp' ? 'Whatsapp' : 'Email'} Template
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-gray-600 border-b border-gray-200">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Subject</th>
                <th className="px-4 py-2.5 font-semibold">Event</th>
                <th className="px-4 py-2.5 font-semibold">Module</th>
                {access && <th className="px-4 py-2.5 font-semibold">Created By</th>}
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={access ? 6 : 5} className="text-center text-gray-400 py-8">No records found</td>
                </tr>
              )}
              {pageRows.map((t) => (
                <tr key={t.id} className="hover:bg-gray-50/60">
                  <td className="px-4 py-2.5 text-gray-900">
                    <span>{t.name}</span>
                    {t.is_default && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#e3f2fd] text-[#1565c0] text-[10px] font-semibold">Default</span>}
                  </td>
                  <td className="px-4 py-2.5 text-gray-700">{t.subject || ''}</td>
                  <td className="px-4 py-2.5 text-gray-700" />
                  <td className="px-4 py-2.5">
                    <span className="border border-[#3949ab] text-gray-800 font-semibold px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap">{t.module}</span>
                  </td>
                  {access && <td className="px-4 py-2.5 text-gray-700">{t.created_by || 'Company'}</td>}
                  <td className="px-4 py-2.5 text-right relative">
                    {canEdit(t) || canDelete(t) ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuId(menuId === t.id ? null : t.id);
                      }}
                      className="px-2 py-0.5 rounded hover:bg-gray-100 font-bold text-gray-600 cursor-pointer"
                    >
                      ...
                    </button>
                    ) : (
                      <span className="text-gray-300" title="Only the person who created it can change it">—</span>
                    )}
                    {menuId === t.id && (
                      <div className="absolute right-4 top-9 z-30 w-32 bg-white rounded-md shadow-xl border border-gray-200 py-1 text-left">
                        {canEdit(t) && (
                        <button
                          type="button"
                          onClick={() => setView({ mode: 'form', initial: t })}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 text-gray-700 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                        )}
                        {canDelete(t) && (
                          <button
                            type="button"
                            onClick={() => remove(t)}
                            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-50 text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-end gap-3 px-4 py-3 border-t border-gray-100 text-gray-500">
          <span>
            Showing {total ? (safePage - 1) * perPage + 1 : 0} - {Math.min(safePage * perPage, total)} of {total}
          </span>
          <select
            value={perPage}
            onChange={(e) => {
              setPerPage(Number(e.target.value));
              setPage(1);
            }}
            className="border border-gray-300 rounded px-1.5 py-1 bg-white text-gray-700"
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="p-1 disabled:opacity-30 cursor-pointer">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="w-6 h-6 rounded bg-[#1a237e] text-white font-bold flex items-center justify-center">{safePage}</span>
          <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)} className="p-1 disabled:opacity-30 cursor-pointer">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
