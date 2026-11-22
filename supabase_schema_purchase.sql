-- ==============================================================================
-- PURCHASE MODULE  (Vendors · Purchase Bills · Vendor Payments · Stock Out / Adjustments)
--
-- Stock per product (track_stock = true):
--   Opening Stock + Purchased − Sold (invoices) − Samples − Wastage ± Corrections
-- Cancelled bills / cancelled invoices / Proforma Invoices never move stock.
-- Run this whole file once in Supabase → SQL Editor. Safe to run again.
-- ==============================================================================

-- ───────────── Vendors ─────────────
CREATE SEQUENCE IF NOT EXISTS public.vendor_number_seq;
CREATE TABLE IF NOT EXISTS public.vendors (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_number    INTEGER NOT NULL DEFAULT nextval('public.vendor_number_seq'),
    name             TEXT NOT NULL,
    company          TEXT,
    phone            TEXT,
    email            TEXT,
    gstin            TEXT,
    pan              TEXT,
    address          TEXT,
    city             TEXT,
    state            TEXT,
    pincode          TEXT,
    opening_balance  NUMERIC NOT NULL DEFAULT 0,
    status           TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
    note             TEXT,
    created_by_name  TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────── Purchase bills ─────────────
CREATE SEQUENCE IF NOT EXISTS public.purchase_bill_number_seq;
CREATE TABLE IF NOT EXISTS public.purchase_bills (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_number      INTEGER NOT NULL DEFAULT nextval('public.purchase_bill_number_seq'),
    vendor_bill_no   TEXT,                       -- the number printed on the vendor's bill
    vendor_id        UUID NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
    bill_date        DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date         DATE,
    -- [{id, product_id, product, hsn, unit, quantity, rate, discount, discount_type (1=% 0=₹), tax_percent}]
    items            JSONB NOT NULL DEFAULT '[]'::jsonb,
    taxable_amount   NUMERIC NOT NULL DEFAULT 0,
    total_tax        NUMERIC NOT NULL DEFAULT 0,
    discount_type    TEXT NOT NULL DEFAULT 'fixed' CHECK (discount_type IN ('fixed', 'percentage')),
    discount_value   NUMERIC NOT NULL DEFAULT 0,
    total_discount   NUMERIC NOT NULL DEFAULT 0,
    round_off        BOOLEAN NOT NULL DEFAULT false,
    round_off_amount NUMERIC NOT NULL DEFAULT 0,
    total_amount     NUMERIC NOT NULL DEFAULT 0,
    paid_amount      NUMERIC NOT NULL DEFAULT 0,
    payment_status   TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
    status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
    attachments      JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{name, url, path}] photo / PDF of the vendor bill
    note             TEXT,
    staff_name       TEXT,
    created_by_name  TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_bills_vendor_idx ON public.purchase_bills(vendor_id);

-- ───────────── Vendor payments ─────────────
CREATE SEQUENCE IF NOT EXISTS public.vendor_payment_number_seq;
CREATE TABLE IF NOT EXISTS public.vendor_payments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_number  INTEGER NOT NULL DEFAULT nextval('public.vendor_payment_number_seq'),
    bill_id         UUID NOT NULL REFERENCES public.purchase_bills(id) ON DELETE CASCADE,
    vendor_id       UUID REFERENCES public.vendors(id) ON DELETE SET NULL,
    amount          NUMERIC NOT NULL CHECK (amount > 0),
    mode            TEXT,
    date            DATE NOT NULL DEFAULT CURRENT_DATE,
    reference       TEXT,                        -- UTR / cheque number
    note            TEXT,
    staff_name      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_payments_bill_idx ON public.vendor_payments(bill_id);

-- ───────────── Stock out / adjustments ─────────────
CREATE SEQUENCE IF NOT EXISTS public.stock_adjustment_number_seq;
CREATE TABLE IF NOT EXISTS public.stock_adjustments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    adj_number      INTEGER NOT NULL DEFAULT nextval('public.stock_adjustment_number_seq'),
    -- opening: +qty · sample: −qty · wastage: −qty · correction: ±qty (signed)
    type            TEXT NOT NULL CHECK (type IN ('opening', 'sample', 'wastage', 'correction')),
    date            DATE NOT NULL DEFAULT CURRENT_DATE,
    items           JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id, product_id, product, unit, quantity, reason}]
    contact_kind    TEXT,                       -- sample: 'customer' | 'lead' | ''
    contact_id      TEXT,
    given_to        TEXT,                       -- sample: name shown in lists
    note            TEXT,
    photo_url       TEXT,
    staff_name      TEXT,
    created_by_name TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────── Security: team members only; deleting vendors / bills / stock entries is Admin only ─────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendors', 'purchase_bills', 'vendor_payments', 'stock_adjustments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "team read" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "team insert" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "team update" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "team read" ON public.%I FOR SELECT TO authenticated USING (public.is_team_member())', t);
    EXECUTE format('CREATE POLICY "team insert" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_team_member())', t);
    EXECUTE format('CREATE POLICY "team update" ON public.%I FOR UPDATE TO authenticated USING (public.is_team_member()) WITH CHECK (public.is_team_member())', t);
    IF t = 'vendor_payments' THEN
      EXECUTE format('CREATE POLICY "delete" ON public.%I FOR DELETE TO authenticated USING (public.is_team_member())', t);
    ELSE
      EXECUTE format('CREATE POLICY "delete" ON public.%I FOR DELETE TO authenticated USING (public.is_team_admin())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
  END LOOP;
END $$;
GRANT USAGE ON SEQUENCE public.vendor_number_seq, public.purchase_bill_number_seq,
                        public.vendor_payment_number_seq, public.stock_adjustment_number_seq TO authenticated;

-- ───────────── Bill paid amount / payment status follow its payments ─────────────
CREATE OR REPLACE FUNCTION public.sync_purchase_bill_paid(p_bill UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.purchase_bills b
  SET paid_amount = x.paid,
      payment_status = CASE WHEN x.paid <= 0 THEN 'unpaid' WHEN x.paid >= b.total_amount THEN 'paid' ELSE 'partial' END,
      updated_at = now()
  FROM (SELECT COALESCE(round(SUM(amount), 2), 0) AS paid FROM public.vendor_payments WHERE bill_id = p_bill) x
  WHERE b.id = p_bill;
END $$;

CREATE OR REPLACE FUNCTION public.trg_vendor_payment_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM public.sync_purchase_bill_paid(OLD.bill_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM public.sync_purchase_bill_paid(NEW.bill_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_vendor_payment_sync ON public.vendor_payments;
CREATE TRIGGER trg_vendor_payment_sync AFTER INSERT OR UPDATE OR DELETE ON public.vendor_payments
FOR EACH ROW EXECUTE FUNCTION public.trg_vendor_payment_sync();

-- a bill whose total is edited keeps the right payment status
CREATE OR REPLACE FUNCTION public.trg_purchase_bill_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.payment_status := CASE WHEN NEW.paid_amount <= 0 THEN 'unpaid'
                             WHEN NEW.paid_amount >= NEW.total_amount THEN 'paid' ELSE 'partial' END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_purchase_bill_status ON public.purchase_bills;
CREATE TRIGGER trg_purchase_bill_status BEFORE INSERT OR UPDATE OF total_amount, paid_amount ON public.purchase_bills
FOR EACH ROW EXECUTE FUNCTION public.trg_purchase_bill_status();

-- ───────────── Item → product match (id, then UpTeams id, then name) ─────────────
CREATE OR REPLACE FUNCTION public.match_inventory_product(p_item JSONB)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.inventory p
  WHERE p.id = p_item->>'product_id'
     OR (p.upteams_id IS NOT NULL AND p.upteams_id = p_item->>'product_id')
     OR upper(trim(p.name)) = upper(trim(p_item->>'product'))
  ORDER BY (p.id = p_item->>'product_id') DESC NULLS LAST, (p.upteams_id = p_item->>'product_id') DESC NULLS LAST
  LIMIT 1
$$;

-- ───────────── Stock movements (one row per item line) — used for stock and for the ledger ─────────────
CREATE OR REPLACE VIEW public.inventory_ledger WITH (security_invoker = true) AS
  -- Sales: invoices that are not cancelled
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
  -- Purchases: bills that are not cancelled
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
  -- Opening stock / samples / wastage / corrections
  SELECT public.match_inventory_product(it), a.date, a.type, a.id::text,
         'ADJ-' || lpad(a.adj_number::text, 3, '0'),
         COALESCE(a.given_to, NULLIF(it->>'reason', ''), ''),
         CASE WHEN a.type = 'opening' THEN q
              WHEN a.type = 'correction' AND q > 0 THEN q ELSE 0 END,
         CASE WHEN a.type IN ('sample', 'wastage') THEN abs(q)
              WHEN a.type = 'correction' AND q < 0 THEN -q ELSE 0 END,
         NULL, a.created_at
  FROM public.stock_adjustments a
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items) = 'array' THEN a.items ELSE '[]'::jsonb END) it
  CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(it->>'quantity', '')::numeric, 0) AS q) qq;
GRANT SELECT ON public.inventory_ledger TO authenticated;
REVOKE ALL ON public.inventory_ledger FROM anon;

-- ───────────── Net stock = Σ in − Σ out (replaces the invoice-only version) ─────────────
CREATE OR REPLACE FUNCTION public.recalc_inventory_stock()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER            -- counts every document, whatever the signed-in user may see
SET search_path = public
AS $$
BEGIN
  WITH mv AS (
    SELECT product_id, SUM(qty_in - qty_out) AS qty
    FROM public.inventory_ledger
    WHERE product_id IS NOT NULL
    GROUP BY product_id
  ),
  net AS (
    SELECT i.id,
           CASE WHEN i.track_stock THEN COALESCE(m.qty, 0) ELSE 0 END AS qty,
           COALESCE(i.min_stock, 0) AS min_stock
    FROM public.inventory i
    LEFT JOIN mv m ON m.product_id = i.id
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

-- recalculation runs once per statement on every table that moves stock
DROP TRIGGER IF EXISTS trg_inventory_stock_from_purchases ON public.purchase_bills;
CREATE TRIGGER trg_inventory_stock_from_purchases
AFTER INSERT OR DELETE OR UPDATE OF items, status ON public.purchase_bills
FOR EACH STATEMENT EXECUTE FUNCTION public.trg_recalc_inventory_stock();

DROP TRIGGER IF EXISTS trg_inventory_stock_from_adjustments ON public.stock_adjustments;
CREATE TRIGGER trg_inventory_stock_from_adjustments
AFTER INSERT OR DELETE OR UPDATE OF items, type ON public.stock_adjustments
FOR EACH STATEMENT EXECUTE FUNCTION public.trg_recalc_inventory_stock();

-- a product's track_stock switch also re-calculates
DROP TRIGGER IF EXISTS trg_inventory_stock_from_products ON public.inventory;
CREATE TRIGGER trg_inventory_stock_from_products
AFTER INSERT OR UPDATE OF track_stock, min_stock ON public.inventory
FOR EACH STATEMENT WHEN (pg_trigger_depth() < 1) EXECUTE FUNCTION public.trg_recalc_inventory_stock();

SELECT public.recalc_inventory_stock();
SELECT name, quantity, unit, status, track_stock FROM public.inventory ORDER BY name;
