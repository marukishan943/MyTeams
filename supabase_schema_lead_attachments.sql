-- GENERAL, additive, backward-compatible: private storage bucket for lead attachments (flag "lead_attachment").
-- NOT yet run. Creates a new bucket + policies only; no existing table or row is touched, so no company
-- (including Company 1) changes behaviour until the feature flag is switched on for it.
-- Files live at "<company_id>/<random>/<file name>"; policies only allow a user's own company folder (tenant-scoped).
-- The reference to the file is kept in leads.custom_fields.attachment, so the leads table needs no new column.
--
-- Rollback:
--   DROP POLICY IF EXISTS lead_attachments_select ON storage.objects;
--   DROP POLICY IF EXISTS lead_attachments_insert ON storage.objects;
--   DROP POLICY IF EXISTS lead_attachments_delete ON storage.objects;
--   (delete uploaded files first from Storage, then) DELETE FROM storage.buckets WHERE id = 'lead-attachments';

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('lead-attachments', 'lead-attachments', false, 1048576)   -- 1 MB, enforced by the server too
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS lead_attachments_select ON storage.objects;
CREATE POLICY lead_attachments_select ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'lead-attachments' AND (storage.foldername(name))[1] = public.current_company_id()::text);

DROP POLICY IF EXISTS lead_attachments_insert ON storage.objects;
CREATE POLICY lead_attachments_insert ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'lead-attachments' AND (storage.foldername(name))[1] = public.current_company_id()::text);

DROP POLICY IF EXISTS lead_attachments_delete ON storage.objects;
CREATE POLICY lead_attachments_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'lead-attachments' AND (storage.foldername(name))[1] = public.current_company_id()::text);

-- Turn it on for ONE company (replace <company-uuid>; also set "phone_country_code" the same way if wanted):
--   UPDATE public.company_settings
--      SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || '{"lead_attachment": true, "phone_country_code": true}'::jsonb
--    WHERE company_id = '<company-uuid>';
