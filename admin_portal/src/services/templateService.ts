import { supabase } from '../lib/supabase';
import type { MessageTemplate } from '../types/crm';

export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: 'tmpl-lead-followup',
    name: 'First Follow-Up Greeting',
    module: 'Leads',
    content: 'Hello {{name}}, following up on our recent discussion regarding your requirements with {{brand_name}}. Please let us know how we can assist you!',
    is_default: true,
    updated_at: '2026-10-25T00:00:00Z',
  },
  {
    id: 'tmpl-lead-intro',
    name: 'Company Introduction & Catalog',
    module: 'Leads',
    content: 'Dear {{name}}, greetings from {{brand_name}}! We received your inquiry and would be glad to share our product catalog and pricing with you.',
    is_default: false,
    updated_at: '2026-10-25T00:00:00Z',
  },
  {
    id: 'tmpl-customer-welcome',
    name: 'Customer Welcome Onboarding',
    module: 'Customers',
    content: 'Dear {{name}}, welcome to {{brand_name}}! Thank you for partnering with us. Your account is active.',
    is_default: true,
    updated_at: '2026-10-25T00:00:00Z',
  },
  {
    id: 'tmpl-pfi-share',
    name: 'Proforma Invoice Share',
    module: 'Proforma Invoices',
    content: 'Dear {{name}}, please find your Proforma Invoice {{id}} from {{brand_name}}. Total Amount: {{total}}. Kindly review.',
    is_default: true,
    updated_at: '2026-10-25T00:00:00Z',
  },
  {
    id: 'tmpl-invoice-payment',
    name: 'Invoice Payment Receipt',
    module: 'Invoices',
    content: 'Dear {{name}}, we have received your payment of {{amount}} against Invoice {{id}}. Thank you for your business with {{brand_name}}!',
    is_default: true,
    updated_at: '2026-10-25T00:00:00Z',
  },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TemplateRow {
  id: string;
  title: string;
  channel: string;
  category: string;
  subject?: string;
  content: string;
  is_default: boolean;
  updated_at?: string;
  created_by?: string | null;
}

const fromRow = (r: TemplateRow): MessageTemplate => ({
  id: r.id,
  name: r.title,
  module: (r.category || 'General') as MessageTemplate['module'],
  channel: (r.channel === 'email' ? 'email' : 'whatsapp') as MessageTemplate['channel'],
  subject: r.subject || '',
  content: r.content,
  is_default: r.is_default,
  updated_at: r.updated_at,
  created_by: r.created_by || undefined,
});

/** UpTeams stores rich-text (HTML) bodies; convert to plain text for WhatsApp / mailto. */
export function htmlToText(html: string): string {
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    // emojis saved as numeric entities (&#128522; / &#x1F60A;) → real emoji
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const safeCodePoint = (n: number) => {
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
};

export const templateService = {
  async fetchTemplates(): Promise<MessageTemplate[]> {
    try {
      const { data, error } = await supabase
        .from('message_templates')
        .select('*')
        .order('category')
        .order('title');
      if (!error && data && data.length > 0) {
        const templates = (data as TemplateRow[]).map(fromRow);
        localStorage.setItem('myteams_message_templates', JSON.stringify(templates));
        return templates;
      }
    } catch (_) {
      // fall through to cache
    }
    const local = localStorage.getItem('myteams_message_templates');
    return local ? JSON.parse(local) : DEFAULT_TEMPLATES;
  },

  /** Persist the full template list to the message_templates table (insert/update/delete). */
  async saveTemplates(templates: MessageTemplate[]): Promise<void> {
    localStorage.setItem('myteams_message_templates', JSON.stringify(templates));
    try {
      const { data: existing } = await supabase.from('message_templates').select('id');
      const keepIds = new Set(templates.filter((t) => UUID_RE.test(t.id)).map((t) => t.id));
      const toDelete = (existing || []).map((r: { id: string }) => r.id).filter((id) => !keepIds.has(id));
      if (toDelete.length) await supabase.from('message_templates').delete().in('id', toDelete);
      for (const t of templates) {
        const row = {
          title: t.name,
          category: t.module,
          channel: t.channel || 'whatsapp',
          subject: t.subject || '',
          content: t.content,
          is_default: t.is_default,
          updated_at: new Date().toISOString(),
        };
        if (UUID_RE.test(t.id)) await supabase.from('message_templates').update(row).eq('id', t.id);
        else await supabase.from('message_templates').insert([row]);
      }
    } catch (e) {
      console.warn('Could not sync templates to cloud:', e);
    }
  },

  /** Insert or update one template (Settings → Templates). Returns the saved template. */
  async saveTemplate(t: Omit<MessageTemplate, 'id'> & { id?: string }): Promise<MessageTemplate> {
    const row = {
      title: t.name.trim(),
      category: t.module,
      channel: t.channel || 'whatsapp',
      subject: t.subject || '',
      content: t.content,
      is_default: t.is_default,
      updated_at: new Date().toISOString(),
    };
    const isUpdate = !!t.id && UUID_RE.test(t.id);
    // created_by is sent only when set (Templates module, flag `templates_module`), so companies without the
    // supabase_schema_template_owner.sql column keep saving exactly as before
    const res = isUpdate
      ? await supabase.from('message_templates').update(row).eq('id', t.id as string).select('*').single()
      : await supabase.from('message_templates').insert([t.created_by ? { ...row, created_by: t.created_by } : row]).select('*').single();
    if (res.error) throw new Error(res.error.message);
    const saved = fromRow(res.data as TemplateRow);
    // keep the local cache (used by the WhatsApp / Email send dialogs) in sync
    try {
      const list: MessageTemplate[] = JSON.parse(localStorage.getItem('myteams_message_templates') || '[]');
      const next = list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved];
      localStorage.setItem('myteams_message_templates', JSON.stringify(next));
    } catch (_) {
      /* ignore */
    }
    return saved;
  },

  async deleteTemplate(id: string): Promise<void> {
    const { error } = await supabase.from('message_templates').delete().eq('id', id);
    if (error) throw new Error(error.message);
    try {
      const list: MessageTemplate[] = JSON.parse(localStorage.getItem('myteams_message_templates') || '[]');
      localStorage.setItem('myteams_message_templates', JSON.stringify(list.filter((x) => x.id !== id)));
    } catch (_) {
      /* ignore */
    }
  },

  /** @deprecated legacy SYS_CONFIG storage, kept for reference */
  async saveTemplatesLegacy(templates: MessageTemplate[]): Promise<void> {
    try {
      const { data: existingConfig } = await supabase
        .from('customers')
        .select('id, company')
        .eq('customer_number', 'SYS_CONFIG')
        .maybeSingle();

      let currentPayload: Record<string, unknown> = {};
      if (existingConfig?.company) {
        try {
          currentPayload = JSON.parse(existingConfig.company);
        } catch (_) {}
      }

      const updatedJson = JSON.stringify({
        ...currentPayload,
        templates,
        updated_at: new Date().toISOString(),
      });

      if (existingConfig?.id) {
        await supabase
          .from('customers')
          .update({
            company: updatedJson,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingConfig.id);
      }
    } catch (e) {
      console.warn('Could not sync templates to cloud:', e);
    }
  },

  getTemplates(module: MessageTemplate['module'], channel: 'whatsapp' | 'email' = 'whatsapp'): MessageTemplate[] {
    try {
      const local = localStorage.getItem('myteams_message_templates');
      const list: MessageTemplate[] = local ? JSON.parse(local) : DEFAULT_TEMPLATES;
      return list.filter((t) => t.module === module && (t.channel || 'whatsapp') === channel);
    } catch {
      return [];
    }
  },

  getDefaultTemplate(
    module: MessageTemplate['module'] = 'Leads',
    channel: 'whatsapp' | 'email' = 'whatsapp'
  ): MessageTemplate {
    try {
      const local = localStorage.getItem('myteams_message_templates');
      const all: MessageTemplate[] = local ? JSON.parse(local) : DEFAULT_TEMPLATES;
      const byChannel = all.filter((t) => (t.channel || 'whatsapp') === channel);
      const list = byChannel.length ? byChannel : all;
      const def = list.find((t) => t.module === module && t.is_default);
      if (def) return def;
      const anyMod = list.find((t) => t.module === module);
      if (anyMod) return anyMod;
      return DEFAULT_TEMPLATES[0];
    } catch {
      return DEFAULT_TEMPLATES[0];
    }
  },

  formatMessage(content: string, variables: Record<string, string | number | undefined | null>): string {
    let result = content;
    for (const [key, val] of Object.entries(variables)) {
      const pattern = new RegExp(`{{\\s*${key}\\s*}}`, 'gi');
      result = result.replace(pattern, val != null ? String(val) : '');
    }
    return result;
  },

  getMailtoUrl(email: string, subject: string, body: string): string {
    return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(htmlToText(body))}`;
  },

  getWhatsAppUrl(phone: string, text: string): string {
    text = htmlToText(text);
    let cleanPhone = phone.replace(/[^0-9]/g, '');
    if (cleanPhone.length === 10) {
      cleanPhone = `91${cleanPhone}`;
    }
    // NFC keeps emoji + skin-tone / variation selectors together.
    // api.whatsapp.com/send is used instead of wa.me: the wa.me redirect re-encodes the text
    // and WhatsApp then shows every emoji as "�".
    const encoded = encodeURIComponent(text.normalize('NFC'));
    return `https://api.whatsapp.com/send?${cleanPhone ? `phone=${cleanPhone}&` : ''}text=${encoded}`;
  },
};
