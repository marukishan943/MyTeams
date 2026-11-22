-- ==============================================================================
-- MYTEAMS: SUBSCRIPTION BILLING (like UpTeams Settings > Billing)
--   * Price per user per month (default 399, no GST) set by the platform owner
--   * Company Admin: Settings > Billing -> plan, licenses, expiry, Renew (Quarterly / Half Yearly / Yearly)
--     -> pays by UPI / bank and enters the UTR -> request is "Pending"
--   * Platform owner: Companies console -> approve -> invoice "Paid", users + valid till updated
--   * An expired / suspended company's Admin can still log in to Billing only, to renew
-- Requires supabase_schema_multi_company.sql. Safe to re-run.
-- ALREADY APPLIED to the live project on 2026-11-14 (price 399, GST 0).
-- ==============================================================================

-- 1. Platform billing settings (one row) ----------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_billing_settings (
    id                     int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    plan_name              text    NOT NULL DEFAULT 'MyTeams Standard',
    price_per_user_month   numeric NOT NULL DEFAULT 399 CHECK (price_per_user_month >= 0),
    gst_percent            numeric NOT NULL DEFAULT 0 CHECK (gst_percent >= 0 AND gst_percent <= 28),
    included_modules       text[]  NOT NULL DEFAULT ARRAY['Leads','Customers','Proforma Invoices','Invoices','Payments',
                                     'Inventory','Purchase','Expenses','Targets & Performance','Reports','Templates','Mobile App'],
    seller_name            text NOT NULL DEFAULT '',
    seller_address         text NOT NULL DEFAULT '',
    seller_phone           text NOT NULL DEFAULT '',
    seller_email           text NOT NULL DEFAULT '',
    seller_gstin           text NOT NULL DEFAULT '',
    upi_id                 text NOT NULL DEFAULT '',
    upi_payee_name         text NOT NULL DEFAULT '',
    bank_details           text NOT NULL DEFAULT '',
    payment_note           text NOT NULL DEFAULT '',
    updated_at             timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.platform_billing_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE public.platform_billing_settings ENABLE ROW LEVEL SECURITY;   -- functions only

-- per-company price (a special deal); NULL = the standard price above
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS price_per_user_month numeric CHECK (price_per_user_month >= 0);
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS period_start date;

-- 2. Subscription invoices ---------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.billing_invoice_seq;

CREATE TABLE IF NOT EXISTS public.billing_invoices (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
    invoice_no      text NOT NULL UNIQUE DEFAULT ('MT-' || lpad(nextval('public.billing_invoice_seq')::text, 4, '0')),
    period          text NOT NULL CHECK (period IN ('quarterly', 'half_yearly', 'yearly')),
    months          int  NOT NULL CHECK (months > 0),
    users           int  NOT NULL CHECK (users > 0),
    price_per_user_month numeric NOT NULL,
    taxable         numeric NOT NULL,
    gst_percent     numeric NOT NULL DEFAULT 0,
    gst_amount      numeric NOT NULL DEFAULT 0,
    total           numeric NOT NULL,
    period_start    date NOT NULL,
    period_end      date NOT NULL,
    status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected', 'cancelled')),
    payment_mode    text NOT NULL DEFAULT 'UPI',
    payment_ref     text NOT NULL DEFAULT '',
    payment_date    date,
    note            text NOT NULL DEFAULT '',
    reject_reason   text NOT NULL DEFAULT '',
    requested_by    text NOT NULL DEFAULT '',
    decided_by      text NOT NULL DEFAULT '',
    decided_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_invoices_company_idx ON public.billing_invoices (company_id, created_at DESC);
-- at most one open renewal request per company
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_one_pending ON public.billing_invoices (company_id) WHERE status = 'pending';
ALTER TABLE public.billing_invoices ENABLE ROW LEVEL SECURITY;   -- read/write only through the functions below

-- 3. Helpers ------------------------------------------------------------------------
-- The caller's company if they are an active Admin, even when the company is expired / suspended
CREATE OR REPLACE FUNCTION public._billing_company()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT t.company_id FROM public.team_users t
     WHERE lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
       AND coalesce(t.is_active, true)
       AND btrim(t.role) = 'Admin'
     LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._billing_company() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._period_months(p_period text)
RETURNS int LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_period WHEN 'quarterly' THEN 3 WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 END;
$$;

-- next period starts the day after the current one ends, or today if already expired
CREATE OR REPLACE FUNCTION public._next_period_start(p_company uuid)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT CASE WHEN c.valid_until IS NOT NULL AND c.valid_until >= current_date
                THEN c.valid_until + 1 ELSE current_date END
      FROM public.companies c WHERE c.id = p_company;
$$;
REVOKE ALL ON FUNCTION public._next_period_start(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._company_price(p_company uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(c.price_per_user_month, s.price_per_user_month)
      FROM public.companies c, public.platform_billing_settings s
     WHERE c.id = p_company AND s.id = 1;
$$;
REVOKE ALL ON FUNCTION public._company_price(uuid) FROM PUBLIC, anon, authenticated;

-- applies a paid invoice: users + validity of the company
CREATE OR REPLACE FUNCTION public._apply_paid_invoice(p_invoice uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    inv   public.billing_invoices%ROWTYPE;
    v_start date;
BEGIN
    SELECT * INTO inv FROM public.billing_invoices WHERE id = p_invoice FOR UPDATE;
    v_start := public._next_period_start(inv.company_id);
    UPDATE public.billing_invoices
       SET period_start = v_start,
           period_end = (v_start + make_interval(months => inv.months))::date - 1
     WHERE id = p_invoice;
    UPDATE public.companies c
       SET max_users = inv.users,
           valid_until = (v_start + make_interval(months => inv.months))::date - 1,
           period_start = CASE WHEN c.valid_until IS NULL OR c.valid_until < current_date THEN v_start ELSE coalesce(c.period_start, v_start) END,
           updated_at = now()
     WHERE c.id = inv.company_id;
END;
$$;
REVOKE ALL ON FUNCTION public._apply_paid_invoice(uuid) FROM PUBLIC, anon, authenticated;

-- 4. Company Admin: Settings > Billing ------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_overview()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cid uuid := public._billing_company();
BEGIN
    IF v_cid IS NULL THEN RAISE EXCEPTION 'Only a company Admin can open Billing.'; END IF;
    RETURN (
        SELECT json_build_object(
            'company', json_build_object(
                'id', c.id, 'name', c.name, 'status', c.status, 'plan', c.plan,
                'max_users', c.max_users, 'valid_until', c.valid_until, 'period_start', c.period_start,
                'used_users', (SELECT count(*) FROM public.team_users t WHERE t.company_id = c.id AND coalesce(t.is_active, true)),
                'days_left', CASE WHEN c.valid_until IS NULL THEN NULL ELSE c.valid_until - current_date END,
                'next_period_start', public._next_period_start(c.id)),
            'pricing', json_build_object(
                'plan_name', s.plan_name,
                'price_per_user_month', coalesce(c.price_per_user_month, s.price_per_user_month),
                'standard_price', s.price_per_user_month,
                'gst_percent', s.gst_percent,
                'included_modules', s.included_modules),
            'payment', json_build_object(
                'upi_id', s.upi_id, 'upi_payee_name', s.upi_payee_name,
                'bank_details', s.bank_details, 'payment_note', s.payment_note),
            'seller', json_build_object(
                'name', s.seller_name, 'address', s.seller_address, 'phone', s.seller_phone,
                'email', s.seller_email, 'gstin', s.seller_gstin),
            'invoices', coalesce((
                SELECT json_agg(row_to_json(i) ORDER BY i.created_at DESC)
                  FROM (SELECT id, invoice_no, period, months, users, price_per_user_month, taxable, gst_percent,
                               gst_amount, total, period_start, period_end, status, payment_mode, payment_ref,
                               payment_date, note, reject_reason, created_at, decided_at
                          FROM public.billing_invoices WHERE company_id = c.id) i), '[]'::json)
        )
          FROM public.companies c, public.platform_billing_settings s
         WHERE c.id = v_cid AND s.id = 1
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.billing_request_renewal(
    p_period text, p_users int, p_payment_mode text, p_payment_ref text, p_payment_date date, p_note text DEFAULT '')
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_cid    uuid := public._billing_company();
    v_months int  := public._period_months(p_period);
    v_price  numeric;
    v_gst    numeric;
    v_used   int;
    v_start  date;
    v_tax    numeric;
    v_id     uuid;
    v_no     text;
BEGIN
    IF v_cid IS NULL THEN RAISE EXCEPTION 'Only a company Admin can renew the plan.'; END IF;
    IF v_months IS NULL THEN RAISE EXCEPTION 'Choose Quarterly, Half Yearly or Yearly.'; END IF;
    SELECT count(*) INTO v_used FROM public.team_users WHERE company_id = v_cid AND coalesce(is_active, true);
    IF coalesce(p_users, 0) < 1 THEN RAISE EXCEPTION 'Number of users must be at least 1.'; END IF;
    IF p_users < v_used THEN
        RAISE EXCEPTION 'You have % active users. Choose at least % users, or deactivate users first.', v_used, v_used;
    END IF;
    IF length(trim(coalesce(p_payment_ref, ''))) < 4 THEN
        RAISE EXCEPTION 'Enter the UTR / transaction reference of your payment.';
    END IF;
    IF p_payment_date IS NULL OR p_payment_date > current_date OR p_payment_date < current_date - 30 THEN
        RAISE EXCEPTION 'Enter the payment date (within the last 30 days).';
    END IF;
    IF EXISTS (SELECT 1 FROM public.billing_invoices WHERE company_id = v_cid AND status = 'pending') THEN
        RAISE EXCEPTION 'A renewal is already waiting for approval. Cancel it first to send a new one.';
    END IF;

    v_price := public._company_price(v_cid);
    SELECT gst_percent INTO v_gst FROM public.platform_billing_settings WHERE id = 1;
    v_start := public._next_period_start(v_cid);
    v_tax   := round(v_price * p_users * v_months, 2);

    INSERT INTO public.billing_invoices (company_id, period, months, users, price_per_user_month, taxable,
                                         gst_percent, gst_amount, total, period_start, period_end,
                                         payment_mode, payment_ref, payment_date, note, requested_by)
    VALUES (v_cid, p_period, v_months, p_users, v_price, v_tax,
            v_gst, round(v_tax * v_gst / 100, 2), round(v_tax * (1 + v_gst / 100), 2),
            v_start, (v_start + make_interval(months => v_months))::date - 1,
            coalesce(nullif(trim(p_payment_mode), ''), 'UPI'), trim(p_payment_ref), p_payment_date,
            coalesce(trim(p_note), ''), lower(coalesce(auth.jwt() ->> 'email', '')))
    RETURNING id, invoice_no INTO v_id, v_no;
    RETURN json_build_object('success', true, 'id', v_id, 'invoice_no', v_no);
END;
$$;

CREATE OR REPLACE FUNCTION public.billing_cancel_request(p_id uuid)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public.billing_invoices SET status = 'cancelled', decided_at = now(),
           decided_by = lower(coalesce(auth.jwt() ->> 'email', ''))
     WHERE id = p_id AND status = 'pending' AND company_id = public._billing_company();
    IF NOT FOUND THEN RAISE EXCEPTION 'This request can no longer be cancelled.'; END IF;
    RETURN json_build_object('success', true);
END;
$$;

-- 5. Platform owner ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_billing_list()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    RETURN coalesce((
        SELECT json_agg(row_to_json(x) ORDER BY (x.status = 'pending') DESC, x.created_at DESC)
          FROM (SELECT i.*, c.name AS company_name, c.valid_until AS company_valid_until, c.max_users AS company_max_users
                  FROM public.billing_invoices i JOIN public.companies c ON c.id = i.company_id) x
    ), '[]'::json);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_billing_decide(p_id uuid, p_approve boolean, p_reason text DEFAULT '')
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billing_invoices WHERE id = p_id AND status = 'pending') THEN
        RAISE EXCEPTION 'This request was already handled.';
    END IF;
    IF p_approve THEN
        UPDATE public.billing_invoices SET status = 'paid', decided_at = now(),
               decided_by = lower(coalesce(auth.jwt() ->> 'email', '')) WHERE id = p_id;
        PERFORM public._apply_paid_invoice(p_id);
    ELSE
        IF trim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'Give a reason so the company knows what to fix.'; END IF;
        UPDATE public.billing_invoices SET status = 'rejected', reject_reason = trim(p_reason), decided_at = now(),
               decided_by = lower(coalesce(auth.jwt() ->> 'email', '')) WHERE id = p_id;
    END IF;
    RETURN json_build_object('success', true);
END;
$$;

-- Owner records a payment received directly (cash / cheque / bank) -> paid invoice, applied at once
CREATE OR REPLACE FUNCTION public.platform_billing_record(
    p_company uuid, p_period text, p_users int, p_payment_mode text, p_payment_ref text, p_payment_date date, p_note text DEFAULT '')
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_months int := public._period_months(p_period);
    v_price numeric;
    v_gst numeric;
    v_tax numeric;
    v_start date;
    v_id uuid;
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF v_months IS NULL THEN RAISE EXCEPTION 'Choose Quarterly, Half Yearly or Yearly.'; END IF;
    IF coalesce(p_users, 0) < 1 THEN RAISE EXCEPTION 'Number of users must be at least 1.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = p_company) THEN RAISE EXCEPTION 'Company not found.'; END IF;
    UPDATE public.billing_invoices SET status = 'cancelled', decided_at = now(), note = note || ' (replaced by owner entry)'
     WHERE company_id = p_company AND status = 'pending';
    v_price := public._company_price(p_company);
    SELECT gst_percent INTO v_gst FROM public.platform_billing_settings WHERE id = 1;
    v_start := public._next_period_start(p_company);
    v_tax := round(v_price * p_users * v_months, 2);
    INSERT INTO public.billing_invoices (company_id, period, months, users, price_per_user_month, taxable,
                                         gst_percent, gst_amount, total, period_start, period_end, status,
                                         payment_mode, payment_ref, payment_date, note, requested_by, decided_by, decided_at)
    VALUES (p_company, p_period, v_months, p_users, v_price, v_tax, v_gst, round(v_tax * v_gst / 100, 2),
            round(v_tax * (1 + v_gst / 100), 2), v_start, (v_start + make_interval(months => v_months))::date - 1, 'paid',
            coalesce(nullif(trim(p_payment_mode), ''), 'Cash'), coalesce(trim(p_payment_ref), ''),
            coalesce(p_payment_date, current_date), coalesce(trim(p_note), ''),
            lower(coalesce(auth.jwt() ->> 'email', '')), lower(coalesce(auth.jwt() ->> 'email', '')), now())
    RETURNING id INTO v_id;
    PERFORM public._apply_paid_invoice(v_id);
    RETURN json_build_object('success', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_billing_settings_get()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    RETURN (SELECT row_to_json(s) FROM public.platform_billing_settings s WHERE id = 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_billing_settings_save(p jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    UPDATE public.platform_billing_settings SET
        plan_name            = coalesce(nullif(trim(p ->> 'plan_name'), ''), plan_name),
        price_per_user_month = coalesce((p ->> 'price_per_user_month')::numeric, price_per_user_month),
        gst_percent          = coalesce((p ->> 'gst_percent')::numeric, gst_percent),
        included_modules     = coalesce((SELECT array_agg(trim(x)) FROM jsonb_array_elements_text(p -> 'included_modules') x WHERE trim(x) <> ''), included_modules),
        seller_name          = coalesce(p ->> 'seller_name', seller_name),
        seller_address       = coalesce(p ->> 'seller_address', seller_address),
        seller_phone         = coalesce(p ->> 'seller_phone', seller_phone),
        seller_email         = coalesce(p ->> 'seller_email', seller_email),
        seller_gstin         = coalesce(p ->> 'seller_gstin', seller_gstin),
        upi_id               = coalesce(p ->> 'upi_id', upi_id),
        upi_payee_name       = coalesce(p ->> 'upi_payee_name', upi_payee_name),
        bank_details         = coalesce(p ->> 'bank_details', bank_details),
        payment_note         = coalesce(p ->> 'payment_note', payment_note),
        updated_at           = now()
     WHERE id = 1;
    RETURN json_build_object('success', true);
END;
$$;

-- per-company special price (NULL = standard)
CREATE OR REPLACE FUNCTION public.platform_set_company_price(p_company uuid, p_price numeric)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    IF p_price IS NOT NULL AND p_price < 0 THEN RAISE EXCEPTION 'Price cannot be negative.'; END IF;
    UPDATE public.companies SET price_per_user_month = p_price, updated_at = now() WHERE id = p_company;
    RETURN json_build_object('success', true);
END;
$$;

-- 6. Login: an expired / suspended company's Admin may open Billing only ----------------------
CREATE OR REPLACE FUNCTION public.my_account()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_tid     text;
    v_active  boolean;
    v_role    text;
    v_cid     uuid;
    v_name    text;
    v_status  text;
    v_until   date;
    v_max     int;
    v_used    int;
    v_reason  text;
BEGIN
    SELECT t.id, coalesce(t.is_active, true), t.company_id, btrim(t.role)
      INTO v_tid, v_active, v_cid, v_role
      FROM public.team_users t WHERE lower(t.email) = v_email LIMIT 1;
    IF v_cid IS NOT NULL THEN
        SELECT c.name, c.status, c.valid_until, c.max_users INTO v_name, v_status, v_until, v_max
          FROM public.companies c WHERE c.id = v_cid;
        SELECT count(*) INTO v_used FROM public.team_users WHERE company_id = v_cid AND coalesce(is_active, true);
    END IF;
    v_reason := CASE
        WHEN v_tid IS NULL THEN 'not_member'
        WHEN NOT v_active THEN 'inactive'
        WHEN v_status <> 'active' THEN 'suspended'
        WHEN v_until IS NOT NULL AND v_until < current_date THEN 'expired'
        ELSE NULL END;
    RETURN json_build_object(
        'email', v_email,
        'is_platform_admin', public.is_platform_admin(),
        'blocked_reason', v_reason,
        'billing_access', v_reason IN ('suspended', 'expired') AND v_active AND v_role = 'Admin',
        'company', CASE WHEN v_cid IS NULL THEN NULL ELSE json_build_object(
            'id', v_cid, 'name', v_name, 'status', v_status, 'valid_until', v_until,
            'max_users', v_max, 'used_users', v_used) END
    );
END;
$$;

REVOKE ALL ON FUNCTION public.billing_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.billing_request_renewal(text, int, text, text, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.billing_cancel_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_billing_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_billing_decide(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_billing_record(uuid, text, int, text, text, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_billing_settings_get() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_billing_settings_save(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_set_company_price(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.billing_request_renewal(text, int, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.billing_cancel_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_decide(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_record(uuid, text, int, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_settings_get() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_billing_settings_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_company_price(uuid, numeric) TO authenticated;

-- platform_list_companies: add price so the owner sees special deals
CREATE OR REPLACE FUNCTION public.platform_list_companies()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Only the platform owner can do this.'; END IF;
    RETURN (
        SELECT coalesce(json_agg(row_to_json(x) ORDER BY x.created_at), '[]'::json)
          FROM (
            SELECT c.id, c.name, c.status, c.max_users, c.valid_until, c.plan, c.notes, c.created_at,
                   c.price_per_user_month,
                   (SELECT count(*) FROM public.team_users t WHERE t.company_id = c.id AND coalesce(t.is_active, true)) AS used_users,
                   (SELECT count(*) FROM public.team_users t WHERE t.company_id = c.id) AS total_users,
                   (SELECT count(*) FROM public.billing_invoices b WHERE b.company_id = c.id AND b.status = 'pending') AS pending_payments,
                   (SELECT coalesce(json_agg(json_build_object(
                               'name', trim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')),
                               'email', t.email, 'active', coalesce(t.is_active, true))), '[]'::json)
                      FROM public.team_users t WHERE t.company_id = c.id AND btrim(t.role) = 'Admin') AS admins
              FROM public.companies c
          ) x
    );
END;
$$;

NOTIFY pgrst, 'reload schema';
