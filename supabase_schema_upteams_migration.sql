-- ==============================================================================
-- UPTEAMS -> MYTEAMS CRM MIGRATION SCHEMA
-- Adds every UpTeams CRM field/table that MyTeams was missing.
-- Safe to re-run (IF NOT EXISTS everywhere). Does not drop existing columns.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. CONFIGURABLE LEAD STAGES / SOURCES / CAMPAIGNS (UpTeams: Settings > Lead Settings)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_stages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key VARCHAR(50) NOT NULL UNIQUE,          -- value stored in leads.stage
    name VARCHAR(100) NOT NULL,
    color VARCHAR(20) NOT NULL DEFAULT '#007bff',
    status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    order_no INT NOT NULL DEFAULT 0,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    upteams_id TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lead_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key VARCHAR(50) NOT NULL UNIQUE,          -- value stored in leads.source
    name VARCHAR(100) NOT NULL,
    order_no INT NOT NULL DEFAULT 0,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    upteams_id TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lead_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL UNIQUE,
    order_no INT NOT NULL DEFAULT 0,
    upteams_id TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.customer_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(20) NOT NULL DEFAULT '#007bff',
    order_no INT NOT NULL DEFAULT 0,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    upteams_id TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Custom fields (UpTeams: Form Builder / Lead Settings > Custom Fields)
CREATE TABLE IF NOT EXISTS public.custom_fields (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module VARCHAR(30) NOT NULL,              -- 'lead' | 'contact' | 'order'
    field_key VARCHAR(100) NOT NULL,          -- key used inside custom_fields jsonb / mapped column
    label VARCHAR(255) NOT NULL,
    field_type VARCHAR(30) NOT NULL DEFAULT 'text', -- text | dropdown | image | number | date
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    section VARCHAR(255) DEFAULT '',
    is_required BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    order_no INT NOT NULL DEFAULT 0,
    upteams_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (module, field_key)
);

-- ------------------------------------------------------------------------------
-- 2. LEADS: contact + lead fields that exist in UpTeams
-- ------------------------------------------------------------------------------
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS upteams_id TEXT;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS upteams_contact_id TEXT;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS street TEXT DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS area TEXT DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS lat_long VARCHAR(100) DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS campaign VARCHAR(255) DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS reference VARCHAR(255) DEFAULT '';          -- lead custom field REFERANCE
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS contact_reference VARCHAR(255) DEFAULT '';  -- contact custom field REFERANCE
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS updated_by_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS upteams_raw JSONB;
ALTER TABLE public.leads ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.leads ALTER COLUMN phone SET DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_upteams_id ON public.leads(upteams_id) WHERE upteams_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_upteams_contact_id ON public.leads(upteams_contact_id);
CREATE INDEX IF NOT EXISTS idx_leads_staff_name ON public.leads(staff_name);
CREATE INDEX IF NOT EXISTS idx_leads_date ON public.leads(date DESC);
CREATE INDEX IF NOT EXISTS idx_leads_source ON public.leads(source);

-- Sequential lead numbers (UpTeams continues from its last ID)
CREATE SEQUENCE IF NOT EXISTS public.lead_number_seq START 1;
CREATE OR REPLACE FUNCTION public.set_lead_number()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.lead_number IS NULL OR NEW.lead_number = '' THEN
        NEW.lead_number := nextval('public.lead_number_seq')::text;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_set_lead_number ON public.leads;
CREATE TRIGGER trg_set_lead_number BEFORE INSERT ON public.leads
    FOR EACH ROW EXECUTE FUNCTION public.set_lead_number();

-- Callable from the apps to preview the next number
CREATE OR REPLACE FUNCTION public.next_lead_number()
RETURNS TEXT AS $$
    SELECT nextval('public.lead_number_seq')::text;
$$ LANGUAGE sql;

-- ------------------------------------------------------------------------------
-- 3. LEAD NOTES: author, contact link, system (stage-change) notes
-- ------------------------------------------------------------------------------
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS staff_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS upteams_id TEXT;
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS upteams_contact_id TEXT;
ALTER TABLE public.lead_notes ADD COLUMN IF NOT EXISTS upteams_module_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_notes_upteams_id ON public.lead_notes(upteams_id, lead_id) WHERE upteams_id IS NOT NULL;

ALTER TABLE public.customer_notes ADD COLUMN IF NOT EXISTS staff_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.customer_notes ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.customer_notes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE public.customer_notes ADD COLUMN IF NOT EXISTS upteams_id TEXT;
ALTER TABLE public.customer_notes ADD COLUMN IF NOT EXISTS upteams_module_id TEXT;
CREATE INDEX IF NOT EXISTS idx_customer_notes_customer_id ON public.customer_notes(customer_id);
ALTER TABLE public.customer_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all on customer_notes" ON public.customer_notes;
CREATE POLICY "Allow all on customer_notes" ON public.customer_notes FOR ALL USING (true) WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 4. CUSTOMERS: UpTeams contact fields
-- ------------------------------------------------------------------------------
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS upteams_id TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS street TEXT DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS area TEXT DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lat_long VARCHAR(100) DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS reference VARCHAR(255) DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES public.customers(id) ON DELETE SET NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS upteams_raw JSONB;
ALTER TABLE public.customers ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE public.customers ALTER COLUMN phone SET DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_upteams_id ON public.customers(upteams_id) WHERE upteams_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 5. SALES (proforma invoices / invoices) + PAYMENTS
-- ------------------------------------------------------------------------------
ALTER TABLE public.lead_orders ALTER COLUMN lead_id DROP NOT NULL;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS upteams_id TEXT;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS id_prefix VARCHAR(20) DEFAULT '';
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS total_tax NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS round_off_amount NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS payment_amount NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'unpaid';
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS public_link TEXT DEFAULT '';
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.lead_orders ADD COLUMN IF NOT EXISTS upteams_raw JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_orders_upteams_id ON public.lead_orders(upteams_id) WHERE upteams_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lead_orders_customer_id ON public.lead_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_lead_orders_type ON public.lead_orders(type);

ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS payment_number VARCHAR(50) DEFAULT '';
ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS staff_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS note TEXT DEFAULT '';
ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS upteams_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_payments_upteams_id ON public.order_payments(upteams_id) WHERE upteams_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 6. INVENTORY (products) / EXPENSES  (portal already reads these tables)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name VARCHAR(255) NOT NULL,
    sku VARCHAR(100) DEFAULT '',
    category VARCHAR(100) DEFAULT 'General',
    unit VARCHAR(50) DEFAULT 'Pcs',
    quantity NUMERIC NOT NULL DEFAULT 0,
    min_stock NUMERIC NOT NULL DEFAULT 0,
    rate NUMERIC NOT NULL DEFAULT 0,
    tax_percent NUMERIC NOT NULL DEFAULT 0,
    hsn_code VARCHAR(50) DEFAULT '',
    description TEXT DEFAULT '',
    status VARCHAR(30) DEFAULT 'In Stock',
    order_no INT DEFAULT 0,
    upteams_id TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.expenses (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    expense_number VARCHAR(50) DEFAULT '',
    staff_name VARCHAR(255) DEFAULT '',
    category VARCHAR(100) DEFAULT 'Other',
    head VARCHAR(255) DEFAULT '',
    units NUMERIC DEFAULT 0,
    amount NUMERIC NOT NULL DEFAULT 0,
    approved_amount NUMERIC DEFAULT 0,
    date DATE,
    status VARCHAR(30) DEFAULT 'Pending',
    note TEXT DEFAULT '',
    receipt_url TEXT DEFAULT '',
    attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
    decision_comments TEXT DEFAULT '',
    upteams_id TEXT UNIQUE,
    upteams_raw JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 7. TEMPLATES / USERS
-- ------------------------------------------------------------------------------
ALTER TABLE public.message_templates ADD COLUMN IF NOT EXISTS subject TEXT DEFAULT '';
ALTER TABLE public.message_templates ADD COLUMN IF NOT EXISTS upteams_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_message_templates_upteams_id ON public.message_templates(upteams_id) WHERE upteams_id IS NOT NULL;

ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS designation VARCHAR(255) DEFAULT '';
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS upteams_id TEXT;

-- ------------------------------------------------------------------------------
-- 8. RLS (same open policy model the rest of MyTeams uses)
-- ------------------------------------------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['lead_stages','lead_sources','lead_campaigns','customer_categories','custom_fields','inventory','expenses']
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS "Allow all on %s" ON public.%I', t, t);
        EXECUTE format('CREATE POLICY "Allow all on %s" ON public.%I FOR ALL USING (true) WITH CHECK (true)', t, t);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 9. SEED UpTeams configuration (stages/sources match UpTeams exactly)
-- ------------------------------------------------------------------------------
INSERT INTO public.lead_stages (key, name, color, status, order_no, is_default, upteams_id) VALUES
    ('newLead',      'New',           '#007bff', 'open',   1,   TRUE,  '1'),
    ('contacted',    'Contacted',     '#ffc107', 'open',   2,   FALSE, '2'),
    ('proposalSent', 'Proposal Sent', '#17a2b8', 'open',   3,   FALSE, '3'),
    ('sampleSent',   'SAMPLE SENT',   '#28a745', 'open',   4,   FALSE, '8946219'),
    ('disqualified', 'Disqualified',  '#dc3545', 'open',   5,   FALSE, '4'),
    ('converted',    'Converted',     '#28a745', 'closed', 999, TRUE,  '5')
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color, status = EXCLUDED.status,
    order_no = EXCLUDED.order_no, is_default = EXCLUDED.is_default, upteams_id = EXCLUDED.upteams_id;

INSERT INTO public.lead_sources (key, name, order_no, is_default, upteams_id) VALUES
    ('call',    'Call',    1, TRUE,  '1'),
    ('email',   'Email',   2, FALSE, '2'),
    ('website', 'Website', 3, FALSE, '3'),
    ('others',  'Others',  4, FALSE, '4')
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, order_no = EXCLUDED.order_no,
    is_default = EXCLUDED.is_default, upteams_id = EXCLUDED.upteams_id;

INSERT INTO public.custom_fields (module, field_key, label, field_type, options, section, order_no, upteams_id) VALUES
    ('lead', 'reference', 'REFERANCE', 'dropdown',
        '["MEHUL AJAGYA","JITESHBHAI VASANIYA","PRAKASHBHAI HARKHANI","RUSHIBHAI","VIVEKBHAI","OTHER","MANOJBHAI","ISHA VORA","SACHIN CHAUHAN"]'::jsonb,
        'REFERANCE', 1, '6192614'),
    ('lead', 'note', 'Note', 'text', '[]'::jsonb, 'REFERANCE', 2, '1527638'),
    ('lead', 'image', 'Image', 'image', '[]'::jsonb, 'REFERANCE', 3, '6392164'),
    ('contact', 'reference', 'REFERANCE', 'dropdown',
        '["JITESHBHAI VASANIYA","PRAKSHBHAI HARKHANI","VIVEK","MEHUL AJAGYA","MANOJBHAI","ISHA VORA","SACHIN CHAUHAN"]'::jsonb,
        'REFERANCE', 1, '5332457'),
    ('order', 'reference', 'REFERANCE', 'text', '[]'::jsonb, '', 1, '6526864'),
    ('order', 'note', 'NOTE', 'text', '[]'::jsonb, '', 2, '4178542')
ON CONFLICT (module, field_key) DO UPDATE SET label = EXCLUDED.label, field_type = EXCLUDED.field_type,
    options = EXCLUDED.options, section = EXCLUDED.section, order_no = EXCLUDED.order_no, upteams_id = EXCLUDED.upteams_id;

NOTIFY pgrst, 'reload schema';

-- ------------------------------------------------------------------------------
-- 10. SEQUENTIAL NUMBERING (UpTeams behaviour) — customers and PFI / invoices
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_customer_number()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.customer_number IS NULL OR NEW.customer_number = '' THEN
        SELECT (COALESCE(MAX(NULLIF(regexp_replace(customer_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
          INTO NEW.customer_number
          FROM public.customers WHERE customer_number <> 'SYS_CONFIG';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_set_customer_number ON public.customers;
CREATE TRIGGER trg_set_customer_number BEFORE INSERT ON public.customers
    FOR EACH ROW EXECUTE FUNCTION public.set_customer_number();

CREATE OR REPLACE FUNCTION public.set_order_number()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.id_prefix IS NULL OR NEW.id_prefix = '' THEN
        NEW.id_prefix := CASE NEW.type WHEN 'invoice' THEN 'INV-' WHEN 'proforma_invoice' THEN 'PFI-' ELSE 'ORD-' END;
    END IF;
    IF NEW.order_number IS NULL OR NEW.order_number = '' THEN
        SELECT (COALESCE(MAX(NULLIF(regexp_replace(order_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
          INTO NEW.order_number
          FROM public.lead_orders WHERE type = NEW.type;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_set_order_number ON public.lead_orders;
CREATE TRIGGER trg_set_order_number BEFORE INSERT ON public.lead_orders
    FOR EACH ROW EXECUTE FUNCTION public.set_order_number();

-- After importing data, continue lead numbers from the highest migrated ID:
-- SELECT setval('public.lead_number_seq', (SELECT MAX(lead_number::bigint) FROM public.leads));

-- ------------------------------------------------------------------------------
-- 11. FILE STORAGE (lead images / expense receipts copied from UpTeams)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public) VALUES ('crm-files', 'crm-files', true) ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "crm-files public read" ON storage.objects;
CREATE POLICY "crm-files public read" ON storage.objects FOR SELECT USING (bucket_id = 'crm-files');
DROP POLICY IF EXISTS "crm-files anon upload" ON storage.objects;
CREATE POLICY "crm-files anon upload" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'crm-files');