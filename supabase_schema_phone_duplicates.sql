-- GENERAL, additive, backward-compatible: "one mobile number = one lead / customer" check used by the web portal.
-- NOT yet run. Creates two read-only functions; no table, column or row is changed, and nothing is blocked by the
-- database itself (existing duplicates, the mobile app and imports done in SQL keep working). The portal calls these
-- to refuse a NEW duplicate. A company can switch the check off with Settings -> Customer Settings -> "Contacts Duplicate".
--
-- Why a function: a Staff user only sees his own leads (row-level security), but the number may already belong to another
-- staff member's lead. SECURITY DEFINER lets the check see the whole company, and ONLY the company of the signed-in user.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.find_phone_owner(text, uuid, uuid);
--   DROP FUNCTION IF EXISTS public.existing_phone_keys(text[]);
--   DROP FUNCTION IF EXISTS public.phone_key(text);

-- last 10 digits of a number ("+91 98765 43210", "09876543210", '"98765 43210 "' -> 9876543210); NULL for too short / all zeros
CREATE OR REPLACE FUNCTION public.phone_key(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN length(d) >= 7 AND d !~ '^0+$' THEN right(d, 10) ELSE NULL END
      FROM (SELECT regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') AS d) x;
$$;

-- who already has this number (up to 5 rows).
--   p_exclude_lead / p_exclude_customer: the record being edited, and the customer linked to a lead (and the lead linked
--   to a customer) so a lead and the customer it was converted into may share the number.
CREATE OR REPLACE FUNCTION public.find_phone_owner(p_phone text, p_exclude_lead uuid DEFAULT NULL, p_exclude_customer uuid DEFAULT NULL)
RETURNS TABLE (kind text, id uuid, number text, name text, company text, staff_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH k AS (SELECT public.phone_key(p_phone) AS key)
    SELECT * FROM (
        SELECT 'lead'::text AS kind, l.id, l.lead_number::text AS number, l.name::text, l.company::text, l.staff_name::text
          FROM public.leads l, k
         WHERE k.key IS NOT NULL
           AND l.company_id = public.current_company_id()
           AND public.phone_key(l.phone) = k.key
           AND l.id IS DISTINCT FROM p_exclude_lead
           AND (p_exclude_customer IS NULL OR l.customer_id IS DISTINCT FROM p_exclude_customer)
        UNION ALL
        SELECT 'customer'::text, c.id, c.customer_number::text, c.name::text, c.company::text, c.staff_name::text
          FROM public.customers c, k
         WHERE k.key IS NOT NULL
           AND c.company_id = public.current_company_id()
           AND c.customer_number <> 'SYS_CONFIG'
           AND public.phone_key(c.phone) = k.key
           AND c.id IS DISTINCT FROM p_exclude_customer
           AND (p_exclude_lead IS NULL OR NOT EXISTS (SELECT 1 FROM public.leads x WHERE x.id = p_exclude_lead AND x.customer_id = c.id))
    ) r
    LIMIT 5;
$$;

-- for imports: which of these numbers (already as phone_key values) exist in the company
CREATE OR REPLACE FUNCTION public.existing_phone_keys(p_keys text[])
RETURNS TABLE (key text, kind text, number text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.phone_key(l.phone), 'lead'::text, l.lead_number::text, l.name::text
      FROM public.leads l
     WHERE l.company_id = public.current_company_id() AND public.phone_key(l.phone) = ANY (p_keys)
    UNION ALL
    SELECT public.phone_key(c.phone), 'customer'::text, c.customer_number::text, c.name::text
      FROM public.customers c
     WHERE c.company_id = public.current_company_id() AND c.customer_number <> 'SYS_CONFIG' AND public.phone_key(c.phone) = ANY (p_keys);
$$;

REVOKE ALL ON FUNCTION public.phone_key(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.find_phone_owner(text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.existing_phone_keys(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.phone_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.find_phone_owner(text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.existing_phone_keys(text[]) TO authenticated;
