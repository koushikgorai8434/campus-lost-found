-- Migration 0006: Minimum Least-Privilege PostgreSQL Grants for service_role
-- Target tables: public.notifications, public.abuse_reports, public.admin_audit_logs,
--                public.webhook_events, public.user_roles
--
-- Apply order: After 202612180005_admin_moderation_and_audit_logs.sql
-- Security guarantees:
--   - Grants ONLY the exact operations used by backend supabaseAdmin controllers/services.
--   - Never grants TRUNCATE, REFERENCES, TRIGGER, or table-wide ALL privileges.
--   - Never grants elevated privileges to anon or authenticated.
--   - Preserves all existing RLS policies and student column/table restrictions.
--   - No SEQUENCE grants needed (tables use UUID gen_random_uuid() or TEXT primary keys).
--
-- Rollback notes:
--   REVOKE INSERT ON TABLE public.notifications FROM service_role;
--   REVOKE SELECT ON TABLE public.abuse_reports FROM service_role;
--   REVOKE UPDATE (status, admin_notes, reviewed_by, reviewed_at) ON TABLE public.abuse_reports FROM service_role;
--   REVOKE SELECT, INSERT ON TABLE public.admin_audit_logs FROM service_role;
--   REVOKE SELECT, INSERT, UPDATE ON TABLE public.webhook_events FROM service_role;
--   REVOKE SELECT ON TABLE public.user_roles FROM service_role;

BEGIN;

GRANT USAGE ON SCHEMA public TO service_role;

-- 1. public.notifications
-- Backend usage: notificationService.ts inserts notification rows (never selects/updates/deletes via service_role).
GRANT INSERT ON TABLE public.notifications TO service_role;

-- 2. public.abuse_reports
-- Backend usage: adminController.ts reads abuse reports/counts and updates review fields only.
-- reporter_id, item_id, reason, details, created_at remain immutable even for service_role.
GRANT SELECT ON TABLE public.abuse_reports TO service_role;
GRANT UPDATE (status, admin_notes, reviewed_by, reviewed_at)
  ON TABLE public.abuse_reports TO service_role;

-- 3. public.admin_audit_logs
-- Backend usage: adminController.ts appends audit rows and reads activity history (append-only; no UPDATE/DELETE).
GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO service_role;

-- 4. public.webhook_events
-- Backend usage: verifyWebhookSignature.ts & webhookService.ts select/insert/upsert idempotency & retry state (no DELETE).
GRANT SELECT, INSERT, UPDATE ON TABLE public.webhook_events TO service_role;

-- 5. public.user_roles
-- Backend usage: requireAuth.ts reads role as fallback lookup (SQL Editor manages grants; no service_role writes).
GRANT SELECT ON TABLE public.user_roles TO service_role;

COMMIT;
