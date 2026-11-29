import { supabase } from './supabase';

/** Stored inside leads.custom_fields.attachment (no schema change on the leads table). */
export interface LeadAttachment {
  path: string;
  name: string;
  size: number;
  type: string;
}

export const LEAD_ATTACHMENT_BUCKET = 'lead-attachments';
export const LEAD_ATTACHMENT_MAX_BYTES = 1024 * 1024; // 1 MB

/** custom_fields.attachment of a lead, if it has a well-formed one. */
export function getLeadAttachment(customFields?: Record<string, unknown> | null): LeadAttachment | null {
  const a = customFields?.attachment as Partial<LeadAttachment> | undefined;
  return a && typeof a === 'object' && typeof a.path === 'string' && a.path ? (a as LeadAttachment) : null;
}

/** Uploads under "<company_id>/<random>/<file>"; the bucket policy only lets a company use its own first folder. */
export async function uploadLeadAttachment(companyId: string, file: File): Promise<LeadAttachment> {
  if (file.size > LEAD_ATTACHMENT_MAX_BYTES) throw new Error('Attachment must be 1 MB or smaller.');
  const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80) || 'file';
  const path = `${companyId}/${crypto.randomUUID()}/${safe}`;
  const { error } = await supabase.storage.from(LEAD_ATTACHMENT_BUCKET).upload(path, file, {
    contentType: file.type || undefined,
    upsert: false,
  });
  if (error) throw new Error(`Could not upload attachment: ${error.message}`);
  return { path, name: file.name, size: file.size, type: file.type };
}

export async function removeLeadAttachment(path: string): Promise<void> {
  await supabase.storage.from(LEAD_ATTACHMENT_BUCKET).remove([path]);
}

/** Opens the (private) file through a short-lived signed link. */
export async function openLeadAttachment(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(LEAD_ATTACHMENT_BUCKET).createSignedUrl(path, 120);
  if (error || !data?.signedUrl) throw new Error('Could not open attachment.');
  window.open(data.signedUrl, '_blank', 'noopener');
}
