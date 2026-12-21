-- Migration 0004: Persistent per-user in-app notifications with strict RLS,
-- event_key deduplication, and column-level UPDATE privileges limited to read status.
--
-- Apply order: After 202612180003_ai_matches_security_and_indexes.sql
-- Rollback notes:
--   DROP TABLE IF EXISTS public.notifications;

BEGIN;

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (
    type IN (
      'potential_match',
      'claim_submitted',
      'claim_approved',
      'claim_rejected',
      'recovery_confirmed',
      'item_status_changed',
      'moderation_notice'
    )
  ),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_item_id UUID REFERENCES public.items(id) ON DELETE SET NULL,
  related_claim_id UUID REFERENCES public.claims(id) ON DELETE SET NULL,
  event_key TEXT UNIQUE,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_user_read_created_idx
  ON public.notifications (user_id, is_read, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Least privilege: owners can read their own rows and update ONLY is_read and read_at.
-- user_id, type, title, message, event_key, related_* remain immutable to authenticated clients.
REVOKE ALL ON TABLE public.notifications FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.notifications FROM authenticated;
GRANT SELECT ON TABLE public.notifications TO authenticated;
GRANT UPDATE (is_read, read_at) ON TABLE public.notifications TO authenticated;

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMIT;
