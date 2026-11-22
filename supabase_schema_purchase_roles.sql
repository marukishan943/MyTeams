-- ==============================================================================
-- PURCHASE MODULE ACCESS BY ROLE  (run after supabase_schema_purchase.sql; safe to re-run)
-- Settings → Roles → Purchase: View (enabled) / Add / Edit / Delete decide who can read and change
-- vendors, purchase bills, vendor payments and stock entries.
-- A role without a "purchases" entry gets: Admin = all, Manager = view/add/edit, Staff = none.
-- ==============================================================================

-- 1. Save the default Purchase permission into roles that do not have one yet
UPDATE public.roles
SET permissions = COALESCE(permissions, '{}'::jsonb) || jsonb_build_object('purchases',
      CASE lower(COALESCE(access, name))
        WHEN 'admin'   THEN '{"enabled": true,  "add": true,  "edit": true,  "delete": true}'::jsonb
        WHEN 'manager' THEN '{"enabled": true,  "add": true,  "edit": true,  "delete": false}'::jsonb
        ELSE                '{"enabled": false, "add": false, "edit": false, "delete": false}'::jsonb
      END)
WHERE NOT (COALESCE(permissions, '{}'::jsonb) ? 'purchases');

-- 2. Does the signed-in user's role allow this Purchase action?  ('enabled' | 'add' | 'edit' | 'delete')
CREATE OR REPLACE FUNCTION public.can_purchase(p_action TEXT)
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
      AND COALESCE((r.permissions -> 'purchases' ->> 'enabled')::boolean, lower(t.role) IN ('admin', 'manager'))
      AND (p_action = 'enabled'
           OR COALESCE((r.permissions -> 'purchases' ->> p_action)::boolean,
                       CASE WHEN p_action = 'delete' THEN lower(t.role) = 'admin' ELSE lower(t.role) IN ('admin', 'manager') END))
  );
$$;
REVOKE ALL ON FUNCTION public.can_purchase(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_purchase(TEXT) TO authenticated;

-- 3. Row security on the Purchase tables follows the role
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendors', 'purchase_bills', 'vendor_payments', 'stock_adjustments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "team read" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "team insert" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "team update" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "delete" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role read" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role add" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role edit" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "role read" ON public.%I FOR SELECT TO authenticated USING (public.can_purchase(''enabled''))', t);
    EXECUTE format('CREATE POLICY "role add" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_purchase(''add''))', t);
    EXECUTE format('CREATE POLICY "role edit" ON public.%I FOR UPDATE TO authenticated USING (public.can_purchase(''edit'')) WITH CHECK (public.can_purchase(''edit''))', t);
    EXECUTE format('CREATE POLICY "role delete" ON public.%I FOR DELETE TO authenticated USING (public.can_purchase(''delete''))', t);
  END LOOP;
END $$;

-- 4. Stock movements: one internal view (used for stock), and the team-readable ledger on top of it,
--    so the Inventory ledger stays complete for team members without Purchase access.
CREATE OR REPLACE VIEW public.inventory_movements AS
  SELECT public.match_inventory_product(it) AS product_id,
         o.date::date AS date, 'invoice'::text AS doc_type, o.id::text AS doc_id,
         COALESCE(o.id_prefix, 'INV-') || o.order_number::text AS doc_label,
         COALESCE(NULLIF(c.company, ''), c.name, NULLIF(l.company, ''), l.name, o.reference_name, '') AS party,
         0::numeric AS qty_in,
         COALESCE(NULLIF(it->>'quantity', '')::numeric, 0) AS qty_out,
         NULLIF(it->>'rate', '')::numeric AS rate,
         o.created_at
  FROM public.lead_orders o
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) it
  LEFT JOIN public.customers c ON c.id::text = o.customer_id::text
  LEFT JOIN public.leads l ON l.id::text = o.lead_id::text
  WHERE o.type = 'invoice' AND COALESCE(o.status, '') <> 'cancelled'
UNION ALL
  SELECT public.match_inventory_product(it), b.bill_date, 'purchase', b.id::text,
         'PUR-' || lpad(b.bill_number::text, 3, '0'),
         COALESCE(NULLIF(v.company, ''), v.name, ''),
         COALESCE(NULLIF(it->>'quantity', '')::numeric, 0), 0,
         NULLIF(it->>'rate', '')::numeric, b.created_at
  FROM public.purchase_bills b
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.items) = 'array' THEN b.items ELSE '[]'::jsonb END) it
  LEFT JOIN public.vendors v ON v.id = b.vendor_id
  WHERE b.status <> 'cancelled'
UNION ALL
  SELECT public.match_inventory_product(it), a.date, a.type, a.id::text,
         'ADJ-' || lpad(a.adj_number::text, 3, '0'),
         COALESCE(a.given_to, NULLIF(it->>'reason', ''), ''),
         CASE WHEN a.type = 'opening' THEN q WHEN a.type = 'correction' AND q > 0 THEN q ELSE 0 END,
         CASE WHEN a.type IN ('sample', 'wastage') THEN abs(q) WHEN a.type = 'correction' AND q < 0 THEN -q ELSE 0 END,
         NULL, a.created_at
  FROM public.stock_adjustments a
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items) = 'array' THEN a.items ELSE '[]'::jsonb END) it
  CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(it->>'quantity', '')::numeric, 0) AS q) qq;
REVOKE ALL ON public.inventory_movements FROM PUBLIC, anon, authenticated;

DROP VIEW IF EXISTS public.inventory_ledger;
CREATE VIEW public.inventory_ledger AS
  SELECT * FROM public.inventory_movements WHERE public.is_team_member();
REVOKE ALL ON public.inventory_ledger FROM PUBLIC, anon, authenticated;   -- read-only for the team
GRANT SELECT ON public.inventory_ledger TO authenticated;

-- 5. Stock is always computed from every movement, whoever saves the change
CREATE OR REPLACE FUNCTION public.recalc_inventory_stock()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  WITH mv AS (
    SELECT product_id, SUM(qty_in - qty_out) AS qty FROM public.inventory_movements
    WHERE product_id IS NOT NULL GROUP BY product_id
  ),
  net AS (
    SELECT i.id, CASE WHEN i.track_stock THEN COALESCE(m.qty, 0) ELSE 0 END AS qty, COALESCE(i.min_stock, 0) AS min_stock
    FROM public.inventory i LEFT JOIN mv m ON m.product_id = i.id
  )
  UPDATE public.inventory i
  SET quantity = n.qty,
      status = CASE WHEN n.qty <= 0 THEN 'Out of Stock' WHEN n.qty <= n.min_stock THEN 'Low Stock' ELSE 'In Stock' END,
      updated_at = now()
  FROM net n
  WHERE i.id = n.id
    AND (i.quantity IS DISTINCT FROM n.qty
         OR i.status IS DISTINCT FROM CASE WHEN n.qty <= 0 THEN 'Out of Stock' WHEN n.qty <= n.min_stock THEN 'Low Stock' ELSE 'In Stock' END);
END;
$$;
REVOKE ALL ON FUNCTION public.recalc_inventory_stock() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalc_inventory_stock() TO authenticated;

SELECT public.recalc_inventory_stock();
