import type { Customer, ExtraContact, ExtraContacts, Lead } from '../types/crm';

/**
 * Extra phone numbers / emails of a lead or a customer (flag `extra_contacts`).
 * The MAIN Phone and Email are the first ones: WhatsApp, Call and Email buttons always use them.
 * A lead keeps the extras in custom_fields.extra_contacts (no new column), a customer in customers.extra_contacts.
 */

const clean = (list: unknown): ExtraContact[] =>
  Array.isArray(list)
    ? list
        .map((x) => ({ value: String((x as ExtraContact)?.value ?? '').trim(), label: String((x as ExtraContact)?.label ?? '').trim() }))
        .filter((x) => x.value)
        .map((x) => (x.label ? x : { value: x.value }))
    : [];

export function normaliseExtras(raw: unknown): ExtraContacts {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ExtraContacts>;
  return { phones: clean(r.phones), emails: clean(r.emails) };
}

export const leadExtras = (lead?: Partial<Lead> | null): ExtraContacts => normaliseExtras(lead?.custom_fields?.extra_contacts);
export const customerExtras = (c?: Partial<Customer> | null): ExtraContacts => normaliseExtras(c?.extra_contacts);

export const hasExtras = (e: ExtraContacts) => e.phones.length + e.emails.length > 0;

/** extra numbers / emails as one searchable text */
export const extrasText = (e: ExtraContacts) => [...e.phones, ...e.emails].map((x) => `${x.label || ''} ${x.value}`).join(' ');
