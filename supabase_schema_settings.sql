-- ==============================================================================
-- MYTEAMS SETTINGS (parity with UpTeams web Settings)
-- Run after supabase_schema_hierarchy.sql. Safe to re-run.
-- Seeds the configuration that existed in UpTeams on 2026-11-11.
-- ==============================================================================

-- 1. Company profile + sales settings (single row) ------------------------------
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS company_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS phone VARCHAR(50) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS email VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS website VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS gstin VARCHAR(50) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS pan VARCHAR(50) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS quotation_prefix VARCHAR(20) DEFAULT 'EST-';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS proforma_prefix VARCHAR(20) DEFAULT 'PFI-';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS invoice_prefix VARCHAR(20) DEFAULT 'INV-';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS order_prefix VARCHAR(20) DEFAULT 'ORD-';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS bank_name VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS bank_account_no VARCHAR(100) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS bank_ifsc VARCHAR(50) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS upi_id VARCHAR(255) DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS invoice_notes TEXT DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS terms TEXT DEFAULT '';
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS customer_settings JSONB NOT NULL DEFAULT
    '{"optional_phone":false,"contacts_duplicate":false,"multiple_contacts":false,"gst_compulsory":false}'::jsonb;
ALTER TABLE public.company_settings ADD COLUMN IF NOT EXISTS dashboard_cards JSONB;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.company_settings) THEN
        INSERT INTO public.company_settings (enabled_modules) VALUES ('{"leads":true,"sales":true,"reports":true,"expenses":true,"settings":true,"customers":true}'::jsonb);
    END IF;
END $$;

UPDATE public.company_settings SET
    company_name = 'IV SQUARE STRUCTURE  INDIA PVT LTD',
    brand_name = 'IV SQUARE STRUCTURE  INDIA PVT LTD',
    phone = '9723793492',
    email = 'ivsquarestructure@gmail.com',
    website = 'https://ivsquarestructure.com/',
    gstin = '24AAFCI9953E1ZF',
    pan = 'AAFCI9953E1ZF',
    timezone = 'Asia/Kolkata (GMT+5:30)',
    currency = 'India Rupee',
    is_dsr_email = true,
    quotation_prefix = 'EST-', proforma_prefix = 'PFI-', invoice_prefix = 'INV-', order_prefix = 'ORD-',
    bank_name = 'HDFC BANK',
    bank_branch = 'BHAKTINAGAR',
    bank_account_no = '50200081652960',
    bank_ifsc = 'HDFC0000661',
    upi_id = 'ivsquarestructureindiaprivatelimite.36969209@hdfcbank',
    invoice_notes = E'Thank you for choosing ISUN GROUP and for your valuable business.\nWe truly appreciate your trust and support.\n\nWe look forward to serving you again.',
    terms = E'1. Goods/Services once sold will not be returned or exchanged unless otherwise agreed in writing. \n2. Any complaint regarding goods/services must be communicated within 5 days from the date of delivery/invoice.\n3. Any dispute arising out of this transaction shall be subject to the jurisdiction of Rajkot, Gujarat.',
    updated_at = now()
WHERE coalesce(company_name, '') = '';

-- 2. Simple settings lists (territories, industries, units, product categories,
--    payment modes, order statuses, expense categories) --------------------------
CREATE TABLE IF NOT EXISTS public.settings_lists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    list_type VARCHAR(40) NOT NULL,      -- territory | industry | unit | product_category | payment_mode | order_status | expense_category
    name VARCHAR(255) NOT NULL,
    short_code VARCHAR(50) DEFAULT '',
    color VARCHAR(20) DEFAULT '',        -- primary | secondary | success | danger | warning | info | dark
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    order_no INT NOT NULL DEFAULT 0,
    extra JSONB NOT NULL DEFAULT '{}'::jsonb,   -- expense_category: {amount, amount_type, roles[]}
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (list_type, name)
);

INSERT INTO public.settings_lists (list_type, name, short_code, color, is_default, order_no, extra) VALUES
    ('unit','PIECES','Pcs','',false,1,'{}'),('unit','NUMBERS','Nos','',false,2,'{}'),('unit','KILOGRAMS','Kg','',false,3,'{}'),
    ('unit','GRAMS','g','',false,4,'{}'),('unit','LITERS','Ltr','',false,5,'{}'),('unit','METERS','Mtr','',false,6,'{}'),
    ('unit','SQUARE FEET','Sqft','',false,7,'{}'),('unit','BOX','Box','',false,8,'{}'),('unit','OTHERS','Other','',false,9,'{}'),
    ('product_category','ZINC SPRAY','','',false,1,'{}'),
    ('payment_mode','Online','','',true,1,'{}'),('payment_mode','Cash','','',false,2,'{}'),
    ('order_status','Open','','success',true,1,'{}'),('order_status','Pending','','warning',false,2,'{}'),
    ('order_status','Cancelled','','danger',false,3,'{}'),('order_status','Closed','','secondary',true,999,'{}'),
    ('expense_category','Travel','','',true,1,'{"amount":null,"amount_type":"fixed","roles":["All"]}'),
    ('expense_category','Food','','',false,2,'{"amount":null,"amount_type":"fixed","roles":["All"]}'),
    ('expense_category','Advance','','',true,3,'{"amount":null,"amount_type":"fixed","roles":["All"]}'),
    ('expense_category','HOTEL','','',false,4,'{"amount":null,"amount_type":"fixed","roles":["All"]}'),
    ('expense_category','Other','','',false,5,'{"amount":null,"amount_type":"fixed","roles":["All"]}')
ON CONFLICT (list_type, name) DO NOTHING;

-- 3. Custom field sections (Lead / Contact / Sales / Expense / User / Form) -------
CREATE TABLE IF NOT EXISTS public.custom_field_sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module VARCHAR(60) NOT NULL,          -- lead | contact | order | expense | user | form:<form id>
    name VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    show_in_pdf BOOLEAN NOT NULL DEFAULT FALSE,
    categories JSONB NOT NULL DEFAULT '[]'::jsonb,   -- expense: limit to categories (empty = All)
    order_no INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.custom_fields ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES public.custom_field_sections(id) ON DELETE SET NULL;
ALTER TABLE public.custom_fields ADD COLUMN IF NOT EXISTS is_multiple BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.custom_fields ADD COLUMN IF NOT EXISTS predefined_list VARCHAR(30) DEFAULT '';   -- '' | customers | leads
ALTER TABLE public.custom_fields ADD COLUMN IF NOT EXISTS inactive_options JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Recreate the UpTeams sections and attach the migrated fields
INSERT INTO public.custom_field_sections (module, name, is_active, show_in_pdf, order_no)
SELECT m, 'REFERANCE', true, false, 1 FROM unnest(ARRAY['lead','contact']) m
WHERE NOT EXISTS (SELECT 1 FROM public.custom_field_sections s WHERE s.module = m AND s.name = 'REFERANCE');
INSERT INTO public.custom_field_sections (module, name, is_active, show_in_pdf, order_no)
SELECT 'order', n, true, false, o FROM (VALUES ('REFERANCE',1),('NOTE',2)) v(n,o)
WHERE NOT EXISTS (SELECT 1 FROM public.custom_field_sections s WHERE s.module = 'order' AND s.name = v.n);

UPDATE public.custom_fields f SET section_id = s.id
  FROM public.custom_field_sections s
 WHERE f.section_id IS NULL AND s.module = f.module
   AND ((f.module IN ('lead','contact') AND s.name = 'REFERANCE')
     OR (f.module = 'order' AND f.field_key = 'reference' AND s.name = 'REFERANCE')
     OR (f.module = 'order' AND f.field_key = 'note' AND s.name = 'NOTE'));
UPDATE public.custom_fields SET field_type = 'dropdown' WHERE module = 'order' AND field_key = 'reference';
UPDATE public.custom_fields SET field_type = 'photo' WHERE field_type = 'image';

-- 4. Form Builder ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.custom_forms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    display_id SERIAL,
    name VARCHAR(255) NOT NULL,
    role_permissions JSONB NOT NULL DEFAULT
      '{"Admin":{"enabled":true,"add":true,"edit":true,"delete":true},"Manager":{"enabled":false,"add":false,"edit":false,"delete":false},"Staff":{"enabled":false,"add":false,"edit":false,"delete":false}}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Performance Settings (KPIs) ----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kpis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    module VARCHAR(30) NOT NULL,      -- leads | customers | invoices | forms
    field VARCHAR(60) NOT NULL,       -- source | stage_converted | category | created | paid | <form field>
    option VARCHAR(255) DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Reminders (Company Profile > Reminders) ----------------------------------------
CREATE TABLE IF NOT EXISTS public.reminders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    field VARCHAR(40) NOT NULL,       -- visit_purpose | task_type | attendance
    option VARCHAR(255) DEFAULT '',
    reminder_time TIME NOT NULL,
    duration VARCHAR(10) NOT NULL DEFAULT 'before',   -- before | after
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Users: UpTeams user fields -----------------------------------------------------
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS date_of_birth DATE;
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS office_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS checkin_radius INT;
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS punchin_radius INT;
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS location_interval INT NOT NULL DEFAULT 0;   -- 0 = on move
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS location_accuracy VARCHAR(20) NOT NULL DEFAULT 'low';
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS attendance_fields JSONB NOT NULL DEFAULT '[]'::jsonb;  -- ["selfie","odometer"]
ALTER TABLE public.team_users ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT '';
UPDATE public.team_users SET designation = 'SALES OFFICER' WHERE upteams_id = '1166993' AND coalesce(designation,'') = '';

-- 8. RLS: team reads, Admin writes ------------------------------------------------------
DO $$
DECLARE t TEXT; p RECORD;
BEGIN
    FOREACH t IN ARRAY ARRAY['settings_lists','custom_field_sections','custom_forms','kpis','reminders'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, t);
        END LOOP;
        EXECUTE format('CREATE POLICY "team read" ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_team_member()))', t);
        EXECUTE format('CREATE POLICY "admin write" ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_team_admin()))', t);
        EXECUTE format('CREATE POLICY "admin update" ON public.%I FOR UPDATE TO authenticated USING ((SELECT public.is_team_admin())) WITH CHECK ((SELECT public.is_team_admin()))', t);
        EXECUTE format('CREATE POLICY "admin delete" ON public.%I FOR DELETE TO authenticated USING ((SELECT public.is_team_admin()))', t);
    END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- 9. Product image + role permissions exactly as configured in UpTeams (2026-11-11)
ALTER TABLE public.inventory ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT '';
UPDATE public.roles SET permissions = '{"location_tracking":false,"visits":false,"tasks":false,"leads":{"enabled":true,"add":true,"edit":true,"delete":true,"reports":false},"customers":{"enabled":true,"add":false,"edit":true,"delete":false},"quotations":false,"proforma_invoices":{"enabled":true,"add":true,"edit":true,"delete":false},"invoices":{"enabled":true,"add":true,"edit":true,"delete":false,"reports":false},"orders":false,"inventory":{"enabled":true,"add":false},"payments":true,"attendance":false,"leaves":false,"expenses":{"enabled":true,"add":true,"edit":true,"decision":false,"delete":true,"reports":true},"forms":true,"pms":false,"payroll":false,"users":{"enabled":false,"add":false,"edit":false,"delete":false}}'::jsonb WHERE name = 'Staff';
UPDATE public.roles SET permissions = '{"location_tracking":false,"visits":false,"tasks":false,"leads":{"enabled":true,"add":true,"edit":true,"delete":true,"reports":true},"customers":{"enabled":true,"add":true,"edit":true,"delete":true},"quotations":false,"proforma_invoices":{"enabled":true,"add":true,"edit":true,"delete":true},"invoices":{"enabled":true,"add":true,"edit":true,"delete":true,"reports":false},"orders":false,"inventory":{"enabled":true,"add":true},"payments":true,"attendance":false,"leaves":false,"expenses":{"enabled":false,"add":false,"edit":false,"decision":false,"delete":false,"reports":false},"forms":true,"pms":false,"payroll":false,"users":{"enabled":false,"add":false,"edit":false,"delete":false}}'::jsonb WHERE name = 'Manager';
-- 10. REFERANCE is compulsory in UpTeams (every migrated lead/customer has one)
UPDATE public.custom_fields SET is_required = true WHERE field_key = 'reference' AND module IN ('lead','contact','order');
