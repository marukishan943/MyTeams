-- ==============================================================================
-- DISPATCH  (Invoice → Dispatch department → courier / transport details)
--
-- lead_orders.dispatch (JSONB, NULL = no dispatch tracking, e.g. old invoices):
--   {"status":"pending"|"done", "mode":"department"|"self",
--    "sent_at","sent_by", "done_at","done_by", "tracking_no","courier","note","date"}
-- * "Send to Dispatch" → status pending, mode department  (set by the sales person)
-- * "Self Dispatch Done" → status done, mode self          (set by the sales person)
-- * Dispatch department fills tracking no. + courier / transport → dispatch_complete()
--
-- Settings → Roles → "Dispatch" (permissions.dispatch = true) marks a role as the dispatch department.
-- That role is staff-like (sees only its own sales), so it reads the dispatch queue through
-- dispatch_queue() and saves through dispatch_complete(); nothing else about RLS is widened.
-- Safe to run again.
-- ==============================================================================

ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS dispatch JSONB;
CREATE INDEX IF NOT EXISTS lead_orders_dispatch_status_idx ON public.lead_orders ((dispatch ->> 'status')) WHERE dispatch IS NOT NULL;

-- Does the signed-in user's role have the Dispatch right?
CREATE OR REPLACE FUNCTION public.can_dispatch()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.team_users t
    JOIN LATERAL (
      SELECT r.permissions FROM public.roles r
      WHERE r.company_id = t.company_id
        AND (lower(trim(r.name)) = lower(trim(t.role)) OR lower(trim(r.access)) = lower(trim(t.role)))
      ORDER BY (lower(trim(r.name)) = lower(trim(t.role))) DESC
      LIMIT 1
    ) r ON true
    WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND coalesce(t.is_active, true)
      AND COALESCE((r.permissions ->> 'dispatch')::boolean, false)
  );
$$;
REVOKE ALL ON FUNCTION public.can_dispatch() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_dispatch() TO authenticated;

-- The dispatch queue: every invoice sent to dispatch (pending) + the latest 60 done ones, with the customers they need.
CREATE OR REPLACE FUNCTION public.dispatch_queue()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  co UUID := public.current_company_id();
  res jsonb;
BEGIN
  IF NOT (public.can_dispatch() OR public.is_team_admin()) THEN
    RETURN jsonb_build_object('orders', '[]'::jsonb, 'customers', '[]'::jsonb);
  END IF;
  WITH q AS (
    (SELECT o.* FROM public.lead_orders o
      WHERE o.company_id = co AND o.type = 'invoice' AND COALESCE(o.status, '') <> 'cancelled'
        AND o.dispatch ->> 'status' = 'pending')
    UNION ALL
    (SELECT o.* FROM public.lead_orders o
      WHERE o.company_id = co AND o.type = 'invoice' AND COALESCE(o.status, '') <> 'cancelled'
        AND o.dispatch ->> 'status' = 'done'
      ORDER BY (o.dispatch ->> 'done_at') DESC NULLS LAST LIMIT 60)
  )
  SELECT jsonb_build_object(
           'orders', COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.date DESC, q.created_at DESC) FROM q), '[]'::jsonb),
           'customers', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM public.customers c
                                   WHERE c.company_id = co AND c.id::text IN (SELECT customer_id::text FROM q WHERE customer_id IS NOT NULL)), '[]'::jsonb))
  INTO res;
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_queue() TO authenticated;

-- Dispatch department / Admin: add tracking no. + courier → the invoice becomes "Dispatch done"
CREATE OR REPLACE FUNCTION public.dispatch_complete(
  p_order UUID, p_tracking TEXT, p_courier TEXT, p_note TEXT DEFAULT NULL, p_date DATE DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  co UUID := public.current_company_id();
  me TEXT;
  row_ jsonb;
BEGIN
  IF NOT (public.can_dispatch() OR public.is_team_admin()) THEN
    RAISE EXCEPTION 'You do not have the Dispatch right.';
  END IF;
  IF COALESCE(trim(p_tracking), '') = '' THEN RAISE EXCEPTION 'Enter the tracking number.'; END IF;
  IF COALESCE(trim(p_courier), '') = '' THEN RAISE EXCEPTION 'Enter the courier / transport name.'; END IF;

  SELECT NULLIF(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '') INTO me
  FROM public.team_users WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) LIMIT 1;

  UPDATE public.lead_orders o
  SET dispatch = COALESCE(o.dispatch, '{}'::jsonb) || jsonb_build_object(
        'status', 'done',
        'done_at', now(),
        'done_by', COALESCE(me, auth.jwt() ->> 'email'),
        'tracking_no', trim(p_tracking),
        'courier', trim(p_courier),
        'note', NULLIF(trim(coalesce(p_note, '')), ''),
        'date', p_date),
      updated_at = now()
  WHERE o.id = p_order AND o.company_id = co AND o.type = 'invoice'
    AND COALESCE(o.status, '') <> 'cancelled'
    AND o.dispatch ->> 'status' = 'pending'
  RETURNING to_jsonb(o) INTO row_;

  IF row_ IS NULL THEN
    RAISE EXCEPTION 'This invoice is not waiting for dispatch (already done or cancelled).';
  END IF;
  RETURN row_;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_complete(UUID, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_complete(UUID, TEXT, TEXT, TEXT, DATE) TO authenticated;

-- ==============================================================================
-- STOCK GOES OUT ONLY WHEN THE INVOICE IS DISPATCHED
-- An invoice sent to dispatch (status 'pending') does not reduce stock. Self Dispatch Done / Dispatch Done does.
-- Invoices without dispatch tracking (made before this feature) count as before.
-- ==============================================================================
CREATE OR REPLACE VIEW public.inventory_movements AS
SELECT match_inventory_product(it.value, o.company_id) AS product_id, o.date, 'invoice'::text AS doc_type, o.id::text AS doc_id, COALESCE(o.id_prefix, 'INV-'::character varying)::text || o.order_number AS doc_label, COALESCE(NULLIF(c.company::text, ''::text), c.name::text, NULLIF(l.company::text, ''::text), l.name::text, o.reference_name, ''::text) AS party, 0::numeric AS qty_in, COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric) AS qty_out, NULLIF(it.value ->> 'rate'::text, ''::text)::numeric AS rate, o.created_at, o.company_id
FROM lead_orders o
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array'::text THEN o.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN customers c ON c.id::text = o.customer_id::text
LEFT JOIN leads l ON l.id::text = o.lead_id::text
WHERE o.type = 'invoice'::text AND COALESCE(o.status, ''::text) <> 'cancelled'::text
  AND (o.dispatch IS NULL OR o.dispatch ->> 'status' = 'done')
UNION ALL
SELECT match_inventory_product(it.value, b.company_id) AS product_id, b.bill_date AS date, 'purchase'::text AS doc_type, b.id::text AS doc_id, 'PUR-'::text || lpad(b.bill_number::text, 3, '0'::text) AS doc_label, COALESCE(NULLIF(v.company, ''::text), v.name, ''::text) AS party, COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric) AS qty_in, 0 AS qty_out, NULLIF(it.value ->> 'rate'::text, ''::text)::numeric AS rate, b.created_at, b.company_id
FROM purchase_bills b
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.items) = 'array'::text THEN b.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN vendors v ON v.id = b.vendor_id
WHERE b.status <> 'cancelled'::text
UNION ALL
SELECT match_inventory_product(it.value, a.company_id) AS product_id, a.date, a.type AS doc_type, a.id::text AS doc_id, 'ADJ-'::text || lpad(a.adj_number::text, 3, '0'::text) AS doc_label, COALESCE(a.given_to, NULLIF(it.value ->> 'reason'::text, ''::text), ''::text) AS party, CASE WHEN a.type = 'opening'::text THEN qq.q WHEN a.type = 'correction'::text AND qq.q > 0::numeric THEN qq.q ELSE 0::numeric END AS qty_in, CASE WHEN a.type = ANY (ARRAY['sample'::text, 'wastage'::text]) THEN abs(qq.q) WHEN a.type = 'correction'::text AND qq.q < 0::numeric THEN - qq.q ELSE 0::numeric END AS qty_out, NULL::numeric AS rate, a.created_at, a.company_id
FROM stock_adjustments a
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items) = 'array'::text THEN a.items ELSE '[]'::jsonb END) it(value)
CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric) AS q) qq;

-- stock is recalculated when an invoice's dispatch status changes
DROP TRIGGER IF EXISTS trg_inventory_stock_from_orders ON public.lead_orders;
CREATE TRIGGER trg_inventory_stock_from_orders
AFTER INSERT OR DELETE OR UPDATE OF items, status, type, dispatch ON public.lead_orders
FOR EACH STATEMENT EXECUTE FUNCTION public.trg_recalc_inventory_stock();

SELECT public.recalc_inventory_stock();