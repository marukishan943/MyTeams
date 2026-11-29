-- COMPANY-SPECIFIC feature (flag `dispatch_notify`, IV SQUARE), additive. Run after supabase_schema_dispatch.sql; safe to re-run.
-- Dispatch form gets an "Invoice No." box. The dispatch department types the invoice number to be told to the customer; it
-- is saved in the invoice's `dispatch` JSON (key invoice_no) and used in the courier message sent on WhatsApp.
-- A NEW function wraps the existing dispatch_complete() (same permission check: Dispatch right or Admin); the existing
-- function is not touched, so companies without the flag keep working exactly as before.
--
-- Rollback: DROP FUNCTION IF EXISTS public.dispatch_complete_notify(uuid, text, text, text, text, date);

CREATE OR REPLACE FUNCTION public.dispatch_complete_notify(
  p_order UUID, p_tracking TEXT, p_courier TEXT, p_invoice_no TEXT, p_note TEXT DEFAULT NULL, p_date DATE DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  row_ jsonb;
BEGIN
  -- permission check, validation and the dispatch update itself
  PERFORM public.dispatch_complete(p_order, p_tracking, p_courier, p_note, p_date);

  UPDATE public.lead_orders o
  SET dispatch = o.dispatch || jsonb_build_object('invoice_no', NULLIF(trim(coalesce(p_invoice_no, '')), ''))
  WHERE o.id = p_order AND o.company_id = public.current_company_id()
  RETURNING to_jsonb(o) INTO row_;
  RETURN row_;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_complete_notify(UUID, TEXT, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_complete_notify(UUID, TEXT, TEXT, TEXT, TEXT, DATE) TO authenticated;
