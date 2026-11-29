-- GENERAL, additive: fast answers for the Quick Questions chat (admin portal, QuickAskBot.tsx).
-- Each function returns only the answer (counts / totals / a short list) instead of the portal downloading whole tables.
-- Safe to re-run. Nothing existing is changed.
--
-- Security: these are SECURITY INVOKER functions (the default), so the caller's normal row-level security applies:
-- every user still sees only their own company, and Staff / Manager only the rows they can already see.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.qa_leads_between(timestamptz, timestamptz);
--   DROP FUNCTION IF EXISTS public.qa_overdue_tasks(int);
--   DROP FUNCTION IF EXISTS public.qa_invoice_sales(date, date);
--   DROP FUNCTION IF EXISTS public.qa_low_stock();
--   DROP FUNCTION IF EXISTS public.qa_expenses_between(date, date);

-- Leads created in [p_from, p_to): total + count per staff
CREATE OR REPLACE FUNCTION public.qa_leads_between(p_from timestamptz, p_to timestamptz)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH l AS (
        SELECT coalesce(nullif(trim(staff_name), ''), 'Unassigned') AS staff
          FROM public.leads
         WHERE coalesce(date, created_at) >= p_from AND coalesce(date, created_at) < p_to
    )
    SELECT json_build_object(
        'total', (SELECT count(*) FROM l),
        'by_staff', coalesce((SELECT json_agg(json_build_object('name', staff, 'count', n) ORDER BY n DESC, staff)
                                FROM (SELECT staff, count(*) AS n FROM l GROUP BY staff) s), '[]'::json)
    );
$$;

-- Pending follow-up tasks past their due time: total, count per staff, oldest p_limit with the lead's name
CREATE OR REPLACE FUNCTION public.qa_overdue_tasks(p_limit int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH t AS (
        SELECT id, title, lead_id, due_at, coalesce(nullif(trim(assigned_to), ''), 'Unassigned') AS staff
          FROM public.crm_tasks
         WHERE status = 'pending' AND due_at < now()
    )
    SELECT json_build_object(
        'total', (SELECT count(*) FROM t),
        'by_staff', coalesce((SELECT json_agg(json_build_object('name', staff, 'count', n) ORDER BY n DESC, staff)
                                FROM (SELECT staff, count(*) AS n FROM t GROUP BY staff) s), '[]'::json),
        'items', coalesce((SELECT json_agg(json_build_object('title', x.title, 'lead_id', x.lead_id, 'lead_name', x.lead_name, 'lead_company', x.lead_company,
                                                             'staff', x.staff, 'due_at', x.due_at) ORDER BY x.due_at)
                             FROM (SELECT t.title, t.lead_id, t.staff, t.due_at, l.name AS lead_name, l.company AS lead_company
                                     FROM t LEFT JOIN public.leads l ON l.id = t.lead_id
                                    ORDER BY t.due_at
                                    LIMIT greatest(1, least(coalesce(p_limit, 8), 50))) x), '[]'::json)
    );
$$;

-- Invoice sales per staff in [p_from, p_to) (cancelled not counted), valued both ways a target plan can use
CREATE OR REPLACE FUNCTION public.qa_invoice_sales(p_from date, p_to date)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    SELECT coalesce(json_agg(json_build_object('staff', staff, 'with_tax', with_tax, 'taxable', taxable) ORDER BY with_tax DESC), '[]'::json)
      FROM (SELECT max(trim(staff_name)) AS staff,
                   sum(coalesce(total_amount, 0)) AS with_tax,
                   sum(greatest(0, coalesce(taxable_amount, 0) - coalesce(total_discount, 0))) AS taxable
              FROM public.lead_orders
             WHERE type = 'invoice' AND status <> 'cancelled'
               AND date >= p_from AND date < p_to
               AND coalesce(trim(staff_name), '') <> ''
             GROUP BY lower(trim(staff_name))) s;
$$;

-- Products at or below their "Low Stock Level" (same rule as the dashboard alert)
CREATE OR REPLACE FUNCTION public.qa_low_stock()
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    SELECT coalesce(json_agg(json_build_object('name', name, 'unit', unit, 'quantity', quantity, 'min_stock', min_stock)
                             ORDER BY coalesce(quantity, 0), name), '[]'::json)
      FROM public.inventory
     WHERE coalesce(track_stock, true)
       AND coalesce(min_stock, 0) > 0
       AND coalesce(quantity, 0) <= min_stock;
$$;

-- Expense claims dated in [p_from, p_to): counts and totals per status and per category
CREATE OR REPLACE FUNCTION public.qa_expenses_between(p_from date, p_to date)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH e AS (
        SELECT status, coalesce(nullif(trim(category), ''), 'Other') AS category,
               coalesce(amount, 0) AS amount, coalesce(approved_amount, amount, 0) AS approved
          FROM public.expenses
         WHERE coalesce(date, created_at::date) >= p_from AND coalesce(date, created_at::date) < p_to
    )
    SELECT json_build_object(
        'count', (SELECT count(*) FROM e),
        'claimed', (SELECT coalesce(sum(amount), 0) FROM e WHERE status <> 'Rejected'),
        'approved_count', (SELECT count(*) FROM e WHERE status = 'Approved'),
        'approved_amount', (SELECT coalesce(sum(approved), 0) FROM e WHERE status = 'Approved'),
        'pending_count', (SELECT count(*) FROM e WHERE status = 'Pending'),
        'pending_amount', (SELECT coalesce(sum(amount), 0) FROM e WHERE status = 'Pending'),
        'rejected_count', (SELECT count(*) FROM e WHERE status = 'Rejected'),
        'by_category', coalesce((SELECT json_agg(json_build_object('name', category, 'amount', a) ORDER BY a DESC)
                                   FROM (SELECT category, sum(amount) AS a FROM e WHERE status <> 'Rejected' GROUP BY category) c), '[]'::json)
    );
$$;

REVOKE ALL ON FUNCTION public.qa_leads_between(timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_overdue_tasks(int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_invoice_sales(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_low_stock() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_expenses_between(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_leads_between(timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_overdue_tasks(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_invoice_sales(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_low_stock() TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_expenses_between(date, date) TO authenticated;

-- ───────────── more questions (added later; same rules: SECURITY INVOKER, caller's row-level security) ─────────────
-- Rollback for this part:
--   DROP FUNCTION IF EXISTS public.qa_tasks_due(timestamptz, timestamptz, int);
--   DROP FUNCTION IF EXISTS public.qa_pending_payments(int);
--   DROP FUNCTION IF EXISTS public.qa_dispatch_pending(int);
--   DROP FUNCTION IF EXISTS public.qa_top_customers(date, date, int);
--   DROP FUNCTION IF EXISTS public.qa_leads_by_stage();
--   DROP FUNCTION IF EXISTS public._qa_party(uuid, uuid, text);

-- Pending follow-up tasks due in [p_from, p_to) (e.g. today): total, count per staff, first p_limit with the lead's name
CREATE OR REPLACE FUNCTION public.qa_tasks_due(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH t AS (
        SELECT id, title, lead_id, due_at, coalesce(nullif(trim(assigned_to), ''), 'Unassigned') AS staff
          FROM public.crm_tasks
         WHERE status = 'pending' AND due_at >= p_from AND due_at < p_to
    )
    SELECT json_build_object(
        'total', (SELECT count(*) FROM t),
        'by_staff', coalesce((SELECT json_agg(json_build_object('name', staff, 'count', n) ORDER BY n DESC, staff)
                                FROM (SELECT staff, count(*) AS n FROM t GROUP BY staff) s), '[]'::json),
        'items', coalesce((SELECT json_agg(json_build_object('title', x.title, 'lead_id', x.lead_id, 'lead_name', x.lead_name, 'lead_company', x.lead_company,
                                                             'staff', x.staff, 'due_at', x.due_at) ORDER BY x.due_at)
                             FROM (SELECT t.title, t.lead_id, t.staff, t.due_at, l.name AS lead_name, l.company AS lead_company
                                     FROM t LEFT JOIN public.leads l ON l.id = t.lead_id
                                    ORDER BY t.due_at
                                    LIMIT greatest(1, least(coalesce(p_limit, 8), 50))) x), '[]'::json)
    );
$$;

-- who an invoice is for: its customer, else its lead, else the typed reference name
CREATE OR REPLACE FUNCTION public._qa_party(p_customer uuid, p_lead uuid, p_ref text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    SELECT coalesce(
        (SELECT nullif(trim(coalesce(nullif(trim(c.company), ''), c.name)), '') FROM public.customers c WHERE c.id = p_customer),
        (SELECT nullif(trim(coalesce(nullif(trim(l.company), ''), l.name)), '') FROM public.leads l WHERE l.id = p_lead),
        nullif(trim(p_ref), ''),
        'Unknown');
$$;

-- Invoices not fully paid (cancelled not counted): count, total due, oldest p_limit
CREATE OR REPLACE FUNCTION public.qa_pending_payments(p_limit int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH o AS (
        SELECT id, id_prefix, order_number, date, staff_name, customer_id, lead_id, reference_name,
               coalesce(total_amount, 0) - coalesce(payment_amount, 0) AS due
          FROM public.lead_orders
         WHERE type = 'invoice' AND status <> 'cancelled'
           AND coalesce(total_amount, 0) - coalesce(payment_amount, 0) > 0.5
    )
    SELECT json_build_object(
        'count', (SELECT count(*) FROM o),
        'total', (SELECT coalesce(sum(due), 0) FROM o),
        'items', coalesce((SELECT json_agg(json_build_object('id', x.id, 'id_prefix', x.id_prefix, 'order_number', x.order_number,
                                                             'date', x.date, 'staff', x.staff_name, 'due', x.due,
                                                             'party', public._qa_party(x.customer_id, x.lead_id, x.reference_name))
                                           ORDER BY x.date, x.order_number)
                             FROM (SELECT * FROM o ORDER BY date, order_number
                                    LIMIT greatest(1, least(coalesce(p_limit, 8), 50))) x), '[]'::json)
    );
$$;

-- Invoices waiting for the dispatch department: count, oldest p_limit
CREATE OR REPLACE FUNCTION public.qa_dispatch_pending(p_limit int DEFAULT 8)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    WITH o AS (
        SELECT id, id_prefix, order_number, date, staff_name, customer_id, lead_id, reference_name
          FROM public.lead_orders
         WHERE type = 'invoice' AND status <> 'cancelled' AND dispatch ->> 'status' = 'pending'
    )
    SELECT json_build_object(
        'count', (SELECT count(*) FROM o),
        'items', coalesce((SELECT json_agg(json_build_object('id', x.id, 'id_prefix', x.id_prefix, 'order_number', x.order_number,
                                                             'date', x.date, 'staff', x.staff_name,
                                                             'party', public._qa_party(x.customer_id, x.lead_id, x.reference_name))
                                           ORDER BY x.date, x.order_number)
                             FROM (SELECT * FROM o ORDER BY date, order_number
                                    LIMIT greatest(1, least(coalesce(p_limit, 8), 50))) x), '[]'::json)
    );
$$;

-- Biggest buyers by invoice value in [p_from, p_to) (cancelled not counted)
CREATE OR REPLACE FUNCTION public.qa_top_customers(p_from date, p_to date, p_limit int DEFAULT 5)
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    SELECT coalesce(json_agg(json_build_object('customer_id', customer_id, 'lead_id', lead_id, 'party', party,
                                               'amount', amount, 'invoices', invoices) ORDER BY amount DESC), '[]'::json)
      FROM (SELECT max(customer_id::text)::uuid AS customer_id, max(lead_id::text)::uuid AS lead_id,
                   public._qa_party(max(customer_id::text)::uuid, max(lead_id::text)::uuid, max(reference_name)) AS party,
                   sum(coalesce(total_amount, 0)) AS amount, count(*) AS invoices
              FROM public.lead_orders
             WHERE type = 'invoice' AND status <> 'cancelled' AND date >= p_from AND date < p_to
             GROUP BY coalesce(customer_id::text, 'lead:' || lead_id::text, 'ref:' || lower(trim(coalesce(reference_name, ''))))
             ORDER BY sum(coalesce(total_amount, 0)) DESC
             LIMIT greatest(1, least(coalesce(p_limit, 5), 20))) s;
$$;

-- All leads per stage key (same count as the dashboard "Leads by stage" card)
CREATE OR REPLACE FUNCTION public.qa_leads_by_stage()
RETURNS json LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
    SELECT coalesce(json_agg(json_build_object('stage', stage, 'count', n) ORDER BY n DESC), '[]'::json)
      FROM (SELECT coalesce(stage, '') AS stage, count(*) AS n FROM public.leads GROUP BY coalesce(stage, '')) s;
$$;

REVOKE ALL ON FUNCTION public.qa_tasks_due(timestamptz, timestamptz, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._qa_party(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_pending_payments(int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_dispatch_pending(int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_top_customers(date, date, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_leads_by_stage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_tasks_due(timestamptz, timestamptz, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public._qa_party(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_pending_payments(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_dispatch_pending(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_top_customers(date, date, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_leads_by_stage() TO authenticated;
