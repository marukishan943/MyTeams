import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, Mail, Paperclip, X, Loader2, FileText } from 'lucide-react';
import { Modal } from '../common/Modal';
import type { MessageTemplate } from '../../types/crm';
import { htmlToText, templateService } from '../../services/templateService';
import { settingsService } from '../../services/settingsService';

const MAX_ATTACHMENT_MB = 10;

export interface MessageTarget {
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  staffName?: string;
  id?: string;
  stage?: string;
  amount?: string | number;
  link?: string;
  /** extra template variables, e.g. courier / trackingNo / dispatchDate for the dispatch message */
  extra?: Record<string, string>;
}

interface SendMessageModalProps {
  isOpen: boolean;
  onClose: () => void;
  channel: 'whatsapp' | 'email';
  module: MessageTemplate['module'];
  target: MessageTarget | null;
  /** pre-selects the template with this name (Settings → Templates), if the company has one */
  preferTemplate?: string;
  /** used as that template when the company has none with the preferred name */
  fallbackContent?: string;
  /** called after the message has been opened in WhatsApp / mail */
  onSent?: () => void;
}

function brandName(): string {
  try {
    const saved = localStorage.getItem('myteams_company_config');
    if (saved) {
      const c = JSON.parse(saved);
      return c.brand_name || c.company_name || '';
    }
  } catch (_) {
    /* ignore */
  }
  return '';
}

/** Variables supported by UpTeams templates + MyTeams legacy names. */
export function templateVariables(t: MessageTarget): Record<string, string> {
  const company = t.company || t.name;
  return {
    name: t.name,
    contactName: t.name,
    companyName: company,
    customerCompanyName: company,
    brand_name: brandName(),
    fk_user_id: t.staffName || '',
    staff_name: t.staffName || '',
    id: t.id || '',
    lead_number: t.id || '',
    stage: t.stage || '',
    phone: t.phone || '',
    amount: t.amount != null ? String(t.amount) : '',
    total: t.amount != null ? String(t.amount) : '',
    link: t.link || '',
    ...(t.extra || {}),
  };
}

export const SendMessageModal: React.FC<SendMessageModalProps> = ({ isOpen, onClose, channel, module, target, preferTemplate, fallbackContent, onSent }) => {
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setAttachment(null);
    setUploadError('');
    templateService.fetchTemplates().then(() => {
      let list = templateService.getTemplates(module, channel);
      const wanted = preferTemplate ? list.find((t) => t.name.trim().toLowerCase() === preferTemplate.trim().toLowerCase()) : undefined;
      if (preferTemplate && !wanted && fallbackContent) {
        // the company has no template of that name yet: offer the built-in one (it can be made in Settings → Templates)
        list = [{ id: '__fallback', name: preferTemplate, module, channel, content: fallbackContent, is_default: false }, ...list];
      }
      setTemplates(list);
      const def = (preferTemplate && list.find((t) => t.name.trim().toLowerCase() === preferTemplate.trim().toLowerCase())) || list.find((t) => t.is_default) || list[0];
      setTemplateId(def?.id || '');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, module, channel, preferTemplate]);

  const selected = useMemo(() => templates.find((t) => t.id === templateId), [templates, templateId]);

  // Re-fill only when the template or the contact actually changes (not on every parent render)
  const targetKey = target ? JSON.stringify(target) : '';
  useEffect(() => {
    if (!target || !isOpen) return;
    const vars = templateVariables(target);
    setBody(selected ? htmlToText(templateService.formatMessage(selected.content, vars)) : `Dear ${target.name},`);
    setSubject(selected?.subject ? templateService.formatMessage(selected.subject, vars) : `Regarding ${target.company || target.name}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, targetKey, isOpen]);

  if (!target) return null;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) {
      setUploadError(`File is too large. Maximum size is ${MAX_ATTACHMENT_MB} MB.`);
      return;
    }
    setUploading(true);
    setUploadError('');
    try {
      const url = await settingsService.uploadFile('message-attachments', file);
      setAttachment({ name: file.name, url });
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload attachment.');
    } finally {
      setUploading(false);
    }
  };

  // WhatsApp links and mailto can only carry text, so the uploaded file is shared as a download link
  const finalBody = attachment ? `${body.trimEnd()}\n\n📎 ${attachment.name}\n${attachment.url}` : body;

  const send = () => {
    if (channel === 'whatsapp') {
      if (!target.phone) {
        alert('No phone number available for WhatsApp.');
        return;
      }
      window.open(templateService.getWhatsAppUrl(target.phone, finalBody), '_blank');
    } else {
      if (!target.email) {
        alert('No email address available for this contact.');
        return;
      }
      window.location.href = templateService.getMailtoUrl(target.email, subject, finalBody);
    }
    onSent?.();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={channel === 'whatsapp' ? 'Select WhatsApp Template' : 'Send Email'}
      maxWidth="xl"
    >
      <div className="space-y-3 text-xs">
        {channel === 'email' && (
          <div>
            <label className="block font-semibold text-gray-700 mb-1">To</label>
            <input value={target.email || ''} readOnly className="w-full border border-gray-200 bg-gray-50 rounded-lg p-2" />
          </div>
        )}
        <div>
          <label className="block font-semibold text-gray-700 mb-1">Template</label>
          <select
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="w-full border border-gray-300 rounded-lg p-2 focus:ring-2 focus:ring-[#3949ab]"
          >
            <option value="">No template</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.is_default ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </div>
        {channel === 'email' && (
          <div>
            <label className="block font-semibold text-gray-700 mb-1">Subject</label>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full border border-gray-300 rounded-lg p-2 focus:ring-2 focus:ring-[#3949ab]"
            />
          </div>
        )}
        <div>
          <label className="block font-semibold text-gray-700 mb-1">Message</label>
          <textarea
            rows={8}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="w-full border border-gray-300 rounded-lg p-2 focus:ring-2 focus:ring-[#3949ab]"
          />
        </div>
        <div>
          <label className="block font-semibold text-gray-700 mb-1">Attachment</label>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.zip"
            onChange={handleFile}
          />
          {attachment ? (
            <div className="flex items-center gap-2 border border-gray-200 bg-gray-50 rounded-lg px-2.5 py-2">
              <FileText className="w-4 h-4 text-[#3949ab] shrink-0" />
              <a href={attachment.url} target="_blank" rel="noreferrer" className="flex-1 truncate text-[#1a237e] hover:underline">
                {attachment.name}
              </a>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                title="Remove attachment"
                className="p-0.5 rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-dashed border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 hover:border-[#3949ab] disabled:opacity-60 cursor-pointer"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />}
              {uploading ? 'Uploading…' : 'Attach file'}
            </button>
          )}
          {uploadError ? (
            <p className="mt-1 text-rose-600">{uploadError}</p>
          ) : (
            <p className="mt-1 text-gray-400">
              Image, PDF or document up to {MAX_ATTACHMENT_MB} MB. It is sent as a download link in the message.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
          <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            Cancel
          </button>
          <button
            onClick={send}
            disabled={uploading}
            className={`px-4 py-2 rounded-lg font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              channel === 'whatsapp' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#1a237e] hover:bg-[#151c65]'
            }`}
          >
            {channel === 'whatsapp' ? <MessageCircle className="w-3.5 h-3.5" /> : <Mail className="w-3.5 h-3.5" />}
            {channel === 'whatsapp' ? 'Send WhatsApp' : 'Open in Mail'}
          </button>
        </div>
      </div>
    </Modal>
  );
};
