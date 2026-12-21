-- Migration: Protect claimed/resolved/non-open items from direct UPDATE or DELETE
-- Target table: public.items
--
-- Notes:
-- 1. Existing permissive policy names on public.items were not present in local SQL files,
--    so this migration adds AS RESTRICTIVE policies scoped TO authenticated.
-- 2. In PostgreSQL, RESTRICTIVE policies are combined with permissive policies using AND,
--    so owners still pass their permissive ownership policy ONLY when status = 'open',
--    and cannot directly tamper with status via PostgREST (WITH CHECK (status = 'open')).
-- 3. Existing SECURITY DEFINER functions (e.g., public.review_item_claim) execute with
--    table-owner privileges (not as the authenticated role) and continue to update
--    items.status from 'open' to 'claimed' when approving a claim.

BEGIN;

ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS items_restrict_update_open_only ON public.items;
CREATE POLICY items_restrict_update_open_only
  ON public.items
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (status = 'open')
  WITH CHECK (status = 'open');

DROP POLICY IF EXISTS items_restrict_delete_open_only ON public.items;
CREATE POLICY items_restrict_delete_open_only
  ON public.items
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (status = 'open');

COMMIT;
