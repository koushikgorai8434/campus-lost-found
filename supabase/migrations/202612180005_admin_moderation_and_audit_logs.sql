-- Migration 0005: Trusted Admin Roles, Abuse Reports, Admin Audit Logs, and Webhook Events
-- Aligns abuse_reports.reason max length (200 chars) with backend schema and frontend UI.
--
-- Apply order: After 202612180004_notifications_table.sql
-- Rollback notes:
--   DROP TABLE IF EXISTS public.webhook_events;
--   DROP TABLE IF EXISTS public.admin_audit_logs;
--   DROP TABLE IF EXISTS public.abuse_reports;
--   DROP TABLE IF EXISTS public.user_roles;

BEGIN;

-- Trusted roles table (writable ONLY via SQL Editor or server-side service_role)
CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  granted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_roles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_roles FROM authenticated;
GRANT SELECT ON TABLE public.user_roles TO authenticated;

DROP POLICY IF EXISTS user_roles_select_own ON public.user_roles;
CREATE POLICY user_roles_select_own
  ON public.user_roles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Student-submitted abuse / suspicious item reports
CREATE TABLE IF NOT EXISTS public.abuse_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 200),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed', 'action_taken')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ensure any pre-existing abuse_reports.reason constraint also allows 3..200 characters
DO $$
DECLARE
  v_rec RECORD;
BEGIN
  FOR v_rec IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.abuse_reports'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ~* '\mreason\M'
  LOOP
    EXECUTE format('ALTER TABLE public.abuse_reports DROP CONSTRAINT %I', v_rec.conname);
  END LOOP;

  ALTER TABLE public.abuse_reports
    ADD CONSTRAINT abuse_reports_reason_length_check
    CHECK (char_length(reason) BETWEEN 3 AND 200);
END $$;

CREATE INDEX IF NOT EXISTS abuse_reports_status_created_idx
  ON public.abuse_reports (status, created_at DESC);

ALTER TABLE public.abuse_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.abuse_reports FROM anon;
REVOKE UPDATE, DELETE ON TABLE public.abuse_reports FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.abuse_reports TO authenticated;

DROP POLICY IF EXISTS abuse_reports_insert_own ON public.abuse_reports;
CREATE POLICY abuse_reports_insert_own
  ON public.abuse_reports
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = reporter_id);

DROP POLICY IF EXISTS abuse_reports_select_own ON public.abuse_reports;
CREATE POLICY abuse_reports_select_own
  ON public.abuse_reports
  FOR SELECT
  TO authenticated
  USING (auth.uid() = reporter_id);

-- Privileged admin audit log (service_role only)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
  ON public.admin_audit_logs (created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated;

-- n8n / automation webhook idempotency & failure log (service_role only)
CREATE TABLE IF NOT EXISTS public.webhook_events (
  event_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('pending', 'processed', 'failed')),
  attempts INT NOT NULL DEFAULT 1,
  last_error TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_events_status_idx
  ON public.webhook_events (status, processed_at DESC);

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_events FROM PUBLIC, anon, authenticated;

COMMIT;
