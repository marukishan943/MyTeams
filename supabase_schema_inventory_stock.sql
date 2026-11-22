-- ==============================================================================
-- INVENTORY STOCK  (net stock = purchases − sales)
-- Sales  = quantities on all Invoices that are not cancelled (Proforma Invoices do not move stock).
-- Purchases = 0 for now; the purchase module (vendor purchase bills) will be added later and
--             only needs to add its quantities in recalc_inventory_stock() below.
-- Stock is recalculated automatically whenever an invoice is added / edited / cancelled / deleted.
-- ==============================================================================

-- Products that are services (e.g. TRANSPORT) do not keep stock
ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS track_stock BOOLEAN NOT NULL DEFAULT true;
UPDATE public.inventory SET track_stock = false WHERE upper(trim(name)) = 'TRANSPORT';

CREATE OR REPLACE FUNCTION public.recalc_inventory_stock()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER            -- counts every invoice, whatever the signed-in user may see
SET search_path = public
AS $$
BEGIN
  WITH sold AS (
    SELECT x.id AS product_id, SUM(COALESCE(NULLIF(it->>'quantity', '')::numeric, 0)) AS qty
    FROM public.lead_orders o
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) it
    JOIN LATERAL (
      -- item → product: by product id, then UpTeams product id, then name
      SELECT p.id FROM public.inventory p
      WHERE p.id = it->>'product_id'
         OR (p.upteams_id IS NOT NULL AND p.upteams_id = it->>'product_id')
         OR upper(trim(p.name)) = upper(trim(it->>'product'))
      ORDER BY (p.id = it->>'product_id') DESC NULLS LAST, (p.upteams_id = it->>'product_id') DESC NULLS LAST
      LIMIT 1
    ) x ON true
    WHERE o.type = 'invoice' AND COALESCE(o.status, '') <> 'cancelled'
    GROUP BY x.id
  ),
  purchased AS (
    -- purchase module (later): SELECT product_id, SUM(quantity) FROM purchase items … GROUP BY product_id
    SELECT NULL::text AS product_id, 0::numeric AS qty WHERE false
  ),
  net AS (
    SELECT i.id,
           CASE WHEN i.track_stock THEN COALESCE(pu.qty, 0) - COALESCE(s.qty, 0) ELSE 0 END AS qty,
           COALESCE(i.min_stock, 0) AS min_stock
    FROM public.inventory i
    LEFT JOIN sold s ON s.product_id = i.id
    LEFT JOIN purchased pu ON pu.product_id = i.id
  )
  UPDATE public.inventory i
  SET quantity = n.qty,
      status = CASE WHEN n.qty <= 0 THEN 'Out of Stock' WHEN n.qty <= n.min_stock THEN 'Low Stock' ELSE 'In Stock' END
  FROM net n
  WHERE i.id = n.id
    AND (i.quantity IS DISTINCT FROM n.qty
         OR i.status IS DISTINCT FROM CASE WHEN n.qty <= 0 THEN 'Out of Stock' WHEN n.qty <= n.min_stock THEN 'Low Stock' ELSE 'In Stock' END);
END;
$$;

REVOKE ALL ON FUNCTION public.recalc_inventory_stock() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalc_inventory_stock() TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_recalc_inventory_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.recalc_inventory_stock();
  RETURN NULL;
END;
$$;

-- once per statement (cheap: only a handful of products)
DROP TRIGGER IF EXISTS trg_inventory_stock_from_orders ON public.lead_orders;
CREATE TRIGGER trg_inventory_stock_from_orders
AFTER INSERT OR DELETE OR UPDATE OF items, status, type ON public.lead_orders
FOR EACH STATEMENT EXECUTE FUNCTION public.trg_recalc_inventory_stock();

-- stock out for all invoices made so far
SELECT public.recalc_inventory_stock();
SELECT name, quantity, unit, status, track_stock FROM public.inventory ORDER BY order_no, name;
