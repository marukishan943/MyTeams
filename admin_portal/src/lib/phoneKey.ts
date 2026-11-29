/**
 * The part of a phone number that identifies the person: its last 10 digits, so "+91 98765 43210", "098765 43210" and
 * '"98765 43210 "' are the same number. Too short numbers and all-zero placeholders have no key (never "duplicates").
 * Same rule as public.phone_key() in the database.
 */
export function phoneKey(raw?: string | null): string | null {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 7 || /^0+$/.test(digits)) return null;
  return digits.slice(-10);
}
