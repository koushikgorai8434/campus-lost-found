-- Migration 0003: Secure public.ai_matches with participant-only SELECT RLS,
-- revoke direct client mutations (Express handles status updates server-side),
-- verify zero duplicate pairs before enforcing uniqueness, and add indexes.
--
-- Apply order: After 202612180002_item_recovery_and_lifecycle.sql
-- Rollback notes:
--   DROP POLICY IF EXISTS ai_matches_select_participants ON public.ai_matches;
--   DROP INDEX IF EXISTS ai_matches_lost_found_unique_idx;
--   DROP INDEX IF EXISTS ai_matches_lost_item_idx;
--   DROP INDEX IF EXISTS ai_matches_found_item_idx;

BEGIN;

ALTER TABLE public.ai_matches
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'deterministic',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Non-destructive pre-check: abort if duplicate pairs exist instead of deleting existing rows automatically.
DO $$
DECLARE
  v_duplicate_pairs BIGINT;
BEGIN
  SELECT COUNT(*)
    INTO v_duplicate_pairs
    FROM (
      SELECT lost_item_id, found_item_id
        FROM public.ai_matches
       GROUP BY lost_item_id, found_item_id
      HAVING COUNT(*) > 1
    ) duplicates;

  IF v_duplicate_pairs > 0 THEN
    RAISE EXCEPTION
      'Cannot create unique index ai_matches_lost_found_unique_idx: % duplicate (lost_item_id, found_item_id) pair(s) already exist in public.ai_matches. Inspect and resolve duplicates manually without data loss before retrying.',
      v_duplicate_pairs;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ai_matches_lost_found_unique_idx
  ON public.ai_matches (lost_item_id, found_item_id);

CREATE INDEX IF NOT EXISTS ai_matches_lost_item_idx
  ON public.ai_matches (lost_item_id, status, confidence_score DESC);

CREATE INDEX IF NOT EXISTS ai_matches_found_item_idx
  ON public.ai_matches (found_item_id, status, confidence_score DESC);

ALTER TABLE public.ai_matches ENABLE ROW LEVEL SECURITY;

-- Least privilege: authenticated students can only READ matches involving their own items.
-- Match inserts, updates, and dismissals execute exclusively via Express server-side authorization.
REVOKE ALL ON TABLE public.ai_matches FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.ai_matches FROM authenticated;
GRANT SELECT ON TABLE public.ai_matches TO authenticated;

DROP POLICY IF EXISTS ai_matches_update_participants ON public.ai_matches;
DROP POLICY IF EXISTS ai_matches_select_participants ON public.ai_matches;
CREATE POLICY ai_matches_select_participants
  ON public.ai_matches
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.items i
       WHERE i.id IN (ai_matches.lost_item_id, ai_matches.found_item_id)
         AND i.user_id = auth.uid()
    )
  );

COMMIT;
