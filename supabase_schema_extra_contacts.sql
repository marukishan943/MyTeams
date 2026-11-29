-- Additive: extra phone numbers / emails of a customer (portal flag "extra_contacts").
-- NOT yet run. One nullable column; existing rows stay NULL and nothing reads it until a company's flag is on.
-- Leads need NO column: their extras are kept in the existing leads.custom_fields JSON (key "extra_contacts").
-- Shape: {"phones":[{"value":"98765 43210","label":"Office"}], "emails":[{"value":"a@b.com"}]}
--
-- Rollback (after switching the flag off):  ALTER TABLE public.customers DROP COLUMN IF EXISTS extra_contacts;

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS extra_contacts jsonb;

-- Turn it on for ONE company (replace <company-uuid>):
--   UPDATE public.company_settings
--      SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || '{"extra_contacts": true}'::jsonb
--    WHERE company_id = '<company-uuid>';
