-- Migration 0002: Item Lifecycle (OPEN -> CLAIMED -> RESOLVED / CLOSED),
-- strict image_path format + ownership enforcement, performance indexes,
-- and safe SECURITY DEFINER lifecycle RPCs.
--
-- Apply order: After 202612180001_protect_claimed_items.sql
-- Preserves 0001: items_restrict_update_open_only & items_restrict_delete_open_only remain intact.
-- Rollback notes:
--   DROP FUNCTION IF EXISTS public.confirm_item_recovery(UUID);
--   DROP FUNCTION IF EXISTS public.close_open_item(UUID);
--   DROP POLICY IF EXISTS items_restrict_image_path_insert ON public.items;
--   DROP POLICY IF EXISTS items_restrict_image_path_update ON public.items;
--   ALTER TABLE public.items DROP CONSTRAINT IF EXISTS items_image_path_format_check;

BEGIN;

ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

-- Safely update existing status CHECK constraint without guessing its constraint name,
-- verifying first that no existing rows hold an unsupported status.
DO $$
DECLARE
  v_bad_statuses TEXT;
  v_rec RECORD;
BEGIN
  SELECT string_agg(DISTINCT status, ', ')
    INTO v_bad_statuses
    FROM public.items
   WHERE status IS NULL
      OR status NOT IN ('open', 'matched', 'claimed', 'resolved', 'closed');

  IF v_bad_statuses IS NOT NULL THEN
    RAISE EXCEPTION
      'Cannot enforce items lifecycle status constraint: existing row(s) have unmapped status values (%). Review and normalize records manually before applying.',
      v_bad_statuses;
  END IF;

  FOR v_rec IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.items'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ~* '\mstatus\M'
  LOOP
    EXECUTE format('ALTER TABLE public.items DROP CONSTRAINT %I', v_rec.conname);
  END LOOP;

  ALTER TABLE public.items
    ADD CONSTRAINT items_status_check
    CHECK (status IN ('open', 'matched', 'claimed', 'resolved', 'closed'));
END $$;

-- Enforce single-segment UUID/UUID.(jpg|jpeg|png|webp) storage key format on all new/updated writes.
-- Marked NOT VALID so pre-existing records are never damaged during migration, while enforcing on every write.
ALTER TABLE public.items
  DROP CONSTRAINT IF EXISTS items_image_path_format_check;

ALTER TABLE public.items
  ADD CONSTRAINT items_image_path_format_check
  CHECK (
    image_path IS NULL
    OR (
      image_path !~ '\.\.'
      AND image_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
    )
  ) NOT VALID;

-- Enforce image_path ownership (caller's UUID folder + strict UUID image filename) via PostgREST RLS
DROP POLICY IF EXISTS items_restrict_image_path_insert ON public.items;
CREATE POLICY items_restrict_image_path_insert
  ON public.items
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    image_path IS NULL
    OR (
      image_path !~ '\.\.'
      AND image_path ~* (
        '^' || auth.uid()::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
      )
    )
  );

DROP POLICY IF EXISTS items_restrict_image_path_update ON public.items;
CREATE POLICY items_restrict_image_path_update
  ON public.items
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  WITH CHECK (
    image_path IS NULL
    OR (
      image_path !~ '\.\.'
      AND image_path ~* (
        '^' || auth.uid()::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
      )
    )
  );

-- Helpful query indexes
CREATE INDEX IF NOT EXISTS items_type_status_created_idx
  ON public.items (type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS items_user_created_idx
  ON public.items (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS claims_claimant_created_idx
  ON public.claims (claimant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS claims_item_status_idx
  ON public.claims (item_id, status);

-- Concurrency-safe recovery confirmation: CLAIMED -> RESOLVED
CREATE OR REPLACE FUNCTION public.confirm_item_recovery(p_item_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_item RECORD;
  v_is_approved_claimant BOOLEAN := FALSE;
  v_resolved_at TIMESTAMPTZ := now();
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'unauthorized');
  END IF;

  SELECT id, user_id, status
    INTO v_item
    FROM public.items
   WHERE id = p_item_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'item_not_found');
  END IF;

  IF v_item.status <> 'claimed' THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'item_not_claimed');
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.claims c
     WHERE c.item_id = p_item_id
       AND c.claimant_id = v_actor
       AND c.status = 'approved'
  ) INTO v_is_approved_claimant;

  IF v_item.user_id <> v_actor AND NOT v_is_approved_claimant THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'not_recovery_participant');
  END IF;

  UPDATE public.items
     SET status = 'resolved',
         resolved_at = v_resolved_at,
         resolved_by = v_actor
   WHERE id = p_item_id
     AND status = 'claimed';

  RETURN jsonb_build_object(
    'success', TRUE,
    'item_id', p_item_id,
    'item_status', 'resolved',
    'resolved_by', v_actor,
    'resolved_at', v_resolved_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_item_recovery(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_item_recovery(UUID) TO authenticated;

-- Safe owner close for open items: OPEN -> CLOSED
CREATE OR REPLACE FUNCTION public.close_open_item(p_item_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_item RECORD;
  v_closed_at TIMESTAMPTZ := now();
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'unauthorized');
  END IF;

  SELECT id, user_id, status
    INTO v_item
    FROM public.items
   WHERE id = p_item_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'item_not_found');
  END IF;

  IF v_item.user_id <> v_actor THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'not_item_owner');
  END IF;

  IF v_item.status <> 'open' THEN
    RETURN jsonb_build_object('success', FALSE, 'code', 'item_not_open');
  END IF;

  UPDATE public.items
     SET status = 'closed',
         closed_at = v_closed_at
   WHERE id = p_item_id
     AND status = 'open';

  RETURN jsonb_build_object(
    'success', TRUE,
    'item_id', p_item_id,
    'item_status', 'closed',
    'closed_at', v_closed_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_open_item(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_open_item(UUID) TO authenticated;

COMMIT;
