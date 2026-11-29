-- COMPANY-SPECIFIC feature (flag `multi_warehouse`, IV SQUARE). Run after supabase_schema_warehouses.sql; safe to re-run.
-- Settings -> Roles -> Warehouses: View / Add / Edit / Delete decide who can read and change warehouses and stock transfers.
-- A role without a "warehouses" entry gets: Admin = everything, every other role = nothing (Admin ticks it per role).
-- Only the two new tables (warehouses, stock_transfers) are touched: their write policies move from the Purchase right to
-- the Warehouses right. Reading stays open to the whole team (invoice form and dashboard need the list).
--
-- Rollback:
--   re-create the three "role add / role edit / role delete" policies on both tables with can_purchase('add'/'edit'/'delete')
--   (see supabase_schema_warehouses.sql), then DROP FUNCTION IF EXISTS public.can_warehouse(text);

CREATE OR REPLACE FUNCTION public.can_warehouse(p_action TEXT)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.team_users t
    LEFT JOIN LATERAL (
      SELECT r.permissions FROM public.roles r
      WHERE lower(trim(r.name)) = lower(trim(t.role)) OR lower(trim(r.access)) = lower(trim(t.role))
      ORDER BY (lower(trim(r.name)) = lower(trim(t.role))) DESC
      LIMIT 1
    ) r ON true
    WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND coalesce(t.is_active, true)
      AND COALESCE((r.permissions -> 'warehouses' ->> p_action)::boolean, lower(t.role) = 'admin')
  );
$$;
REVOKE ALL ON FUNCTION public.can_warehouse(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_warehouse(TEXT) TO authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouses', 'stock_transfers'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "role add" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role edit" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "role add" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_warehouse(''add''))', t);
    EXECUTE format('CREATE POLICY "role edit" ON public.%I FOR UPDATE TO authenticated USING (public.can_warehouse(''edit'')) WITH CHECK (public.can_warehouse(''edit''))', t);
    EXECUTE format('CREATE POLICY "role delete" ON public.%I FOR DELETE TO authenticated USING (public.can_warehouse(''delete''))', t);
  END LOOP;
END $$;
