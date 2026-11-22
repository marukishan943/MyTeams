-- ==============================================================================
-- FULL DATA BACKUP (Settings → Data Backup, Admin only)
-- Lists every table in the public schema and every uploaded file, so the portal's
-- one-click backup always includes new tables too. Admins only. Safe to re-run.
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.backup_catalog()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  IF NOT public.is_team_admin() THEN
    RAISE EXCEPTION 'Only an Admin can download a full backup.';
  END IF;
  RETURN jsonb_build_object(
    'tables', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('name', c.relname, 'rows', c.reltuples::bigint) ORDER BY c.relname), '[]'::jsonb)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ),
    'files', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'bucket', o.bucket_id, 'name', o.name,
               'size', COALESCE((o.metadata ->> 'size')::bigint, 0),
               'updated_at', o.updated_at) ORDER BY o.bucket_id, o.name), '[]'::jsonb)
      FROM storage.objects o
      WHERE o.name IS NOT NULL AND right(o.name, 1) <> '/' AND o.name NOT LIKE '%.emptyFolderPlaceholder'
    ),
    'generated_at', now()
  );
END $$;
REVOKE ALL ON FUNCTION public.backup_catalog() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_catalog() TO authenticated;
