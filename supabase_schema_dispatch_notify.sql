-- COMPANY-SPECIFIC feature (flag `dispatch_notify`, IV SQUARE), additive. Run after supabase_schema_dispatch.sql; safe to re-run.
-- "Send Details" tab of the Dispatch window: after the salesman sends the courier details to the customer on WhatsApp, the
-- invoice is marked (dispatch.customer_notified_at / customer_notified_by) and leaves that tab.
-- A salesman can only update his own invoices (row-level security), and the dispatch department none, so the mark is saved
-- through this function. It changes ONLY those two keys inside the invoice's `dispatch` JSON, of an invoice of the user's
-- own company that is already dispatched. p_notified = false takes the mark back.
--
-- Rollback: DROP FUNCTION IF EXISTS public.dispatch_mark_notified(uuid, text, boolean);

CREATE OR REPLACE FUNCTION public.dispatch_mark_notified(p_order UUID, p_by TEXT, p_notified BOOLEAN DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  co UUID := public.current_company_id();
  row_ jsonb;
BEGIN
  IF co IS NULL OR NOT public.is_team_member() THEN
    RAISE EXCEPTION 'You are not allowed to do this.';
  END IF;

  UPDATE public.lead_orders o
  SET dispatch = CASE
        WHEN p_notified THEN o.dispatch || jsonb_build_object('customer_notified_at', now(), 'customer_notified_by', COALESCE(p_by, ''))
        ELSE (o.dispatch - 'customer_notified_at') - 'customer_notified_by'
      END
  WHERE o.id = p_order AND o.company_id = co AND o.type = 'invoice'
    AND COALESCE(o.status, '') <> 'cancelled'
    AND o.dispatch ->> 'status' = 'done'
  RETURNING to_jsonb(o) INTO row_;

  IF row_ IS NULL THEN
    RAISE EXCEPTION 'This invoice is not dispatched yet.';
  END IF;
  RETURN row_;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_mark_notified(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_mark_notified(UUID, TEXT, BOOLEAN) TO authenticated;
