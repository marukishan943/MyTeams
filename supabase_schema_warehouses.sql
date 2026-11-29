-- COMPANY-SPECIFIC feature (flag `multi_warehouse`, IV SQUARE), additive and backward-compatible.
-- Several warehouses, stock per warehouse, stock transfer between warehouses.
--
-- Rules this file follows:
--  * Nothing existing is rewritten: purchase_bills / lead_orders / stock_adjustments only get a NULLABLE warehouse_id.
--    A document WITHOUT a warehouse (every old record, and anything saved by the mobile app) counts in the company's
--    DEFAULT warehouse ("Warehouse 1"), so old stock needs no data change.
--  * Total stock (inventory.quantity, recalc_inventory_stock) is unchanged: a transfer takes qty out of one warehouse and
--    puts the same qty into another, so the company total does not move.
--  * Only IV SQUARE gets a "Warehouse 1" row. Other companies have no warehouses and keep working exactly as before.
--
-- Rollback (in this order):
--   CREATE OR REPLACE VIEW the two views from supabase_schema_dispatch.sql / the definitions saved at the end of this file
--   DROP VIEW IF EXISTS public.warehouse_stock;
--   DROP TABLE IF EXISTS public.stock_transfers;
--   ALTER TABLE public.purchase_bills DROP COLUMN IF EXISTS warehouse_id;  (same for lead_orders, stock_adjustments)
--   DROP TABLE IF EXISTS public.warehouses;

-- 1. warehouses -----------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.warehouses (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL DEFAULT public.current_company_id(),
    name        TEXT NOT NULL,
    is_default  BOOLEAN NOT NULL DEFAULT false,      -- stock of documents without a warehouse counts here
    is_active   BOOLEAN NOT NULL DEFAULT true,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS warehouses_one_default ON public.warehouses (company_id) WHERE is_default;
CREATE UNIQUE INDEX IF NOT EXISTS warehouses_name_uq ON public.warehouses (company_id, lower(trim(name)));

-- 2. stock transfers ------------------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.stock_transfer_number_seq;
CREATE TABLE IF NOT EXISTS public.stock_transfers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id        UUID NOT NULL DEFAULT public.current_company_id(),
    transfer_number   INTEGER NOT NULL DEFAULT nextval('public.stock_transfer_number_seq'),
    date              DATE NOT NULL DEFAULT CURRENT_DATE,
    from_warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    to_warehouse_id   UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    items             JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id, product_id, product, unit, quantity}]
    note              TEXT,
    staff_name        TEXT,
    created_by_name   TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (from_warehouse_id <> to_warehouse_id)
);

-- 3. warehouse on the documents that move stock ------------------------------------------------------------------
ALTER TABLE public.purchase_bills    ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL;
ALTER TABLE public.lead_orders       ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL;
ALTER TABLE public.stock_adjustments ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL;

-- 4. security: same company only (restrictive), team reads, Purchase role writes -------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouses', 'stock_transfers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "company isolation" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "team read" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role add" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role edit" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "role delete" ON public.%I', t);
    EXECUTE format('CREATE POLICY "company isolation" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (company_id = (SELECT public.current_company_id())) WITH CHECK (company_id = (SELECT public.current_company_id()))', t);
    -- everyone in the team reads (the invoice form and the dashboard need the list)
    EXECUTE format('CREATE POLICY "team read" ON public.%I FOR SELECT TO authenticated USING (public.is_team_member())', t);
    EXECUTE format('CREATE POLICY "role add" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_purchase(''add''))', t);
    EXECUTE format('CREATE POLICY "role edit" ON public.%I FOR UPDATE TO authenticated USING (public.can_purchase(''edit'')) WITH CHECK (public.can_purchase(''edit''))', t);
    EXECUTE format('CREATE POLICY "role delete" ON public.%I FOR DELETE TO authenticated USING (public.can_purchase(''delete''))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
  END LOOP;
END $$;
GRANT USAGE ON SEQUENCE public.stock_transfer_number_seq TO authenticated;

-- 5. stock movements: same view as before + warehouse_id (last column) + the two sides of every transfer ---------------
CREATE OR REPLACE VIEW public.inventory_movements AS
SELECT match_inventory_product(it.value, o.company_id) AS product_id, o.date, 'invoice'::text AS doc_type, o.id::text AS doc_id, COALESCE(o.id_prefix, 'INV-'::character varying)::text || o.order_number AS doc_label, COALESCE(NULLIF(c.company::text, ''::text), c.name::text, NULLIF(l.company::text, ''::text), l.name::text, o.reference_name, ''::text) AS party, 0::numeric AS qty_in, COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric) AS qty_out, NULLIF(it.value ->> 'rate'::text, ''::text)::numeric AS rate, o.created_at, o.company_id, o.warehouse_id
FROM lead_orders o
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array'::text THEN o.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN customers c ON c.id::text = o.customer_id::text
LEFT JOIN leads l ON l.id::text = o.lead_id::text
WHERE o.type = 'invoice'::text AND COALESCE(o.status, ''::text) <> 'cancelled'::text AND (o.dispatch IS NULL OR (o.dispatch ->> 'status'::text) = 'done'::text)
UNION ALL
SELECT match_inventory_product(it.value, b.company_id), b.bill_date, 'purchase'::text, b.id::text, 'PUR-'::text || lpad(b.bill_number::text, 3, '0'::text), COALESCE(NULLIF(v.company, ''::text), v.name, ''::text), COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric), 0, NULLIF(it.value ->> 'rate'::text, ''::text)::numeric, b.created_at, b.company_id, b.warehouse_id
FROM purchase_bills b
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.items) = 'array'::text THEN b.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN vendors v ON v.id = b.vendor_id
WHERE b.status <> 'cancelled'::text
UNION ALL
SELECT match_inventory_product(it.value, a.company_id), a.date, a.type, a.id::text, 'ADJ-'::text || lpad(a.adj_number::text, 3, '0'::text), COALESCE(a.given_to, NULLIF(it.value ->> 'reason'::text, ''::text), ''::text), CASE WHEN a.type = 'opening'::text THEN qq.q WHEN a.type = 'correction'::text AND qq.q > 0::numeric THEN qq.q ELSE 0::numeric END, CASE WHEN a.type = ANY (ARRAY['sample'::text, 'wastage'::text]) THEN abs(qq.q) WHEN a.type = 'correction'::text AND qq.q < 0::numeric THEN - qq.q ELSE 0::numeric END, NULL::numeric, a.created_at, a.company_id, a.warehouse_id
FROM stock_adjustments a
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.items) = 'array'::text THEN a.items ELSE '[]'::jsonb END) it(value)
CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric) AS q) qq
UNION ALL
-- transfer, the "out" side (from warehouse)
SELECT match_inventory_product(it.value, t.company_id), t.date, 'transfer_out'::text, t.id::text, 'TRF-'::text || lpad(t.transfer_number::text, 3, '0'::text), COALESCE(wt.name, ''::text), 0::numeric, COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric), NULL::numeric, t.created_at, t.company_id, t.from_warehouse_id
FROM stock_transfers t
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.items) = 'array'::text THEN t.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN warehouses wt ON wt.id = t.to_warehouse_id
UNION ALL
-- transfer, the "in" side (to warehouse)
SELECT match_inventory_product(it.value, t.company_id), t.date, 'transfer_in'::text, t.id::text, 'TRF-'::text || lpad(t.transfer_number::text, 3, '0'::text), COALESCE(wf.name, ''::text), COALESCE(NULLIF(it.value ->> 'quantity'::text, ''::text)::numeric, 0::numeric), 0::numeric, NULL::numeric, t.created_at, t.company_id, t.to_warehouse_id
FROM stock_transfers t
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.items) = 'array'::text THEN t.items ELSE '[]'::jsonb END) it(value)
LEFT JOIN warehouses wf ON wf.id = t.from_warehouse_id;

-- the team-readable ledger: same columns as before + warehouse_id
CREATE OR REPLACE VIEW public.inventory_ledger AS
SELECT product_id, date, doc_type, doc_id, doc_label, party, qty_in, qty_out, rate, created_at, warehouse_id
FROM inventory_movements WHERE company_id = current_company_id();

-- stock of every product in every warehouse (documents without a warehouse count in the company's default one)
CREATE OR REPLACE VIEW public.warehouse_stock AS
SELECT m.product_id, COALESCE(m.warehouse_id, d.id) AS warehouse_id, SUM(m.qty_in - m.qty_out) AS qty
FROM inventory_movements m
LEFT JOIN warehouses d ON d.company_id = m.company_id AND d.is_default
WHERE m.product_id IS NOT NULL AND m.company_id = current_company_id()
GROUP BY m.product_id, COALESCE(m.warehouse_id, d.id);
GRANT SELECT ON public.warehouse_stock TO authenticated;
REVOKE ALL ON public.warehouse_stock FROM anon;
GRANT SELECT ON public.inventory_ledger TO authenticated;

-- 6. IV SQUARE only: the stock it has today becomes "Warehouse 1" (rename it from the Warehouses tab) ---------------------
INSERT INTO public.warehouses (company_id, name, is_default)
SELECT 'ee427580-574a-4e47-ba41-9d405be225d5'::uuid, 'Warehouse 1', true
WHERE EXISTS (SELECT 1 FROM public.companies WHERE id = 'ee427580-574a-4e47-ba41-9d405be225d5')
  AND NOT EXISTS (SELECT 1 FROM public.warehouses WHERE company_id = 'ee427580-574a-4e47-ba41-9d405be225d5');

-- Previous definitions (for rollback): inventory_ledger = SELECT product_id, date, doc_type, doc_id, doc_label, party, qty_in, qty_out,
-- rate, created_at FROM inventory_movements WHERE company_id = current_company_id(); inventory_movements = the three branches
-- above without warehouse_id and without the two transfer branches (see supabase_schema_dispatch.sql).
