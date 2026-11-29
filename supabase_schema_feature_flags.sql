-- GENERAL, additive, backward-compatible migration: per-company feature flags.
-- NOT yet run. Adds one nullable column; existing rows stay NULL = every flag OFF,
-- so no company (including Company 1) changes behaviour until a flag is switched on.
-- Existing company_settings RLS (company_id = current_company_id()) already covers the column.
--
-- Rollback (only if no code depends on it any more):
--   ALTER TABLE public.company_settings DROP COLUMN IF EXISTS feature_flags;

ALTER TABLE public.company_settings
    ADD COLUMN IF NOT EXISTS feature_flags jsonb;

-- Per-company brand colours (GENERAL hook). NULL = default indigo look, unchanged for every company.
-- Rollback: ALTER TABLE public.company_settings DROP COLUMN IF EXISTS theme;
ALTER TABLE public.company_settings
    ADD COLUMN IF NOT EXISTS theme jsonb;

-- COMPANY-SPECIFIC data, iSun Soil only (soil-brown). Check the company name first, then run:
--   UPDATE public.company_settings
--      SET theme = '{"brand":"#8d6e63","brand_dark":"#5d4037","brand_hover":"#795548","brand_dark_hover":"#4e342e"}'::jsonb
--    WHERE company_id = (SELECT id FROM public.companies WHERE name = 'isunsoil');   -- already applied 2026-11-23
--   -- if iSun Soil has no company_settings row yet, one must be inserted for it first.
-- Remove it again:  UPDATE public.company_settings SET theme = NULL WHERE company_id = '<iSun Soil uuid>';

-- Other flags used by the portal (all default OFF; same UPDATE pattern as below):
--   "dashboard_customize": true   each user shows / hides their own dashboard sections
--   "dashboard_roles": true       Settings -> Roles gets "Dashboard sections"; each role sees only what it is allowed
--   (role choices are stored inside the existing roles.permissions JSON -> no extra column needed)

-- Turn the dashboard show/hide feature ON for one company (replace <company-uuid>):
--   UPDATE public.company_settings
--      SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || '{"dashboard_customize": true}'::jsonb
--    WHERE company_id = '<company-uuid>';
