-- ==============================================================================
-- MYTEAMS: automatic expense numbers (same rule as leads / customers)
-- An expense saved with an empty expense_number gets the next number of its company.
-- Run in Supabase Dashboard -> SQL Editor -> Run. Safe to re-run.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.set_expense_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.expense_number IS NULL OR NEW.expense_number = '' THEN
    SELECT (coalesce(max(nullif(regexp_replace(expense_number, '[^0-9]', '', 'g'), '')::bigint), 0) + 1)::text
      INTO NEW.expense_number
      FROM public.expenses
     WHERE company_id = NEW.company_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_set_expense_number ON public.expenses;
CREATE TRIGGER trg_set_expense_number
  BEFORE INSERT ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_expense_number();
