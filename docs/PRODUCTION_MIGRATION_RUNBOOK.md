# Production Database Migration Runbook — Campus Lost & Found V1

Use this runbook to apply the four pending V1 SQL migrations in **Supabase Dashboard -> SQL Editor**.

## Pre-Flight Checklist

1. Confirm `202612180001_protect_claimed_items.sql` is already applied (`items_restrict_update_open_only` and `items_restrict_delete_open_only` active on `public.items`).
2. Take an on-demand Supabase database snapshot/backup before modifying production schema.
3. Run each migration **one at a time, in exact numerical order** (`0002` -> `0003` -> `0004` -> `0005`). Every script is wrapped in `BEGIN; ... COMMIT;` so a failure rolls back atomically.

---

## Migration 1 (`0002`): Item Recovery & Lifecycle

**File:** `supabase/migrations/202612180002_item_recovery_and_lifecycle.sql`

### What It Changes
- Adds `resolved_at`, `resolved_by`, and `closed_at` columns to `public.items`.
- Dynamically inspects `pg_constraint` on `public.items`, confirms existing rows use recognized lifecycle values, and installs `items_status_check` permitting `'open'`, `'matched'`, `'claimed'`, `'resolved'`, and `'closed'`.
- Adds `items_image_path_format_check` (`NOT VALID`) plus strict `AS RESTRICTIVE` `INSERT` and `UPDATE` RLS policies requiring `image_path` to be `NULL` or match `${auth.uid()}/${uuid}.(jpg|jpeg|png|webp)` without `..` or nested folders.
- Creates 4 query indexes on `items` and `claims`.
- Creates concurrency-safe `SECURITY DEFINER SET search_path = ''` functions `public.confirm_item_recovery(UUID)` and `public.close_open_item(UUID)`, restricted to `authenticated`.
- Preserves Migration `0001`'s `items_restrict_update_open_only` and `items_restrict_delete_open_only` policies.

### Complete SQL (Copy into Supabase SQL Editor)

```sql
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
```

### Expected Successful Execution Behaviour
Supabase SQL Editor returns **`Success. No rows returned`**.

### Read-Only Verification Query

```sql
SELECT column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'items'
   AND column_name IN ('resolved_at', 'resolved_by', 'closed_at');

SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = 'public.items'::regclass
   AND contype = 'c';

SELECT policyname, cmd, permissive, roles
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename = 'items'
 ORDER BY policyname;

SELECT proname, prosecdef, proconfig
  FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace
   AND proname IN ('confirm_item_recovery', 'close_open_item');
```

### Troubleshooting
- **Error `Cannot enforce items lifecycle status constraint: existing row(s) have unmapped status values (...)`:** Inspect unexpected values with `SELECT DISTINCT status, COUNT(*) FROM public.items GROUP BY 1;` and normalize or map them manually before retrying `0002`.
- **Error `dependent objects ...` or lock timeout:** Re-run during low traffic; `0002` holds brief metadata locks only while altering `public.items`.

---

## Migration 2 (`0003`): AI Matches Security & Indexes

**File:** `supabase/migrations/202612180003_ai_matches_security_and_indexes.sql`

### What It Changes
- Adds `provider` (`'deterministic'` default) and `updated_at` columns to `public.ai_matches`.
- Verifies zero duplicate `(lost_item_id, found_item_id)` rows exist before creating the unique index `ai_matches_lost_found_unique_idx` and lookup indexes.
- Revokes all `INSERT`, `UPDATE`, `DELETE` privileges from `authenticated` (and `ALL` from `anon`), drops `ai_matches_update_participants`, and keeps `ai_matches_select_participants` (`SELECT` only for owners of either item).

### Complete SQL (Copy into Supabase SQL Editor)

```sql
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
```

### Expected Successful Execution Behaviour
Supabase SQL Editor returns **`Success. No rows returned`**.

### Read-Only Verification Query

```sql
SELECT indexname, indexdef
  FROM pg_indexes
 WHERE schemaname = 'public'
   AND tablename = 'ai_matches'
 ORDER BY indexname;

SELECT grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND table_name = 'ai_matches'
   AND grantee IN ('anon', 'authenticated')
 ORDER BY grantee, privilege_type;

SELECT policyname, cmd
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename = 'ai_matches';
```

### Troubleshooting
- **Error `Cannot create unique index ai_matches_lost_found_unique_idx: N duplicate (lost_item_id, found_item_id) pair(s) already exist`:** Inspect duplicates with `SELECT lost_item_id, found_item_id, array_agg(id ORDER BY created_at DESC) FROM public.ai_matches GROUP BY 1, 2 HAVING COUNT(*) > 1;`, keep the preferred record manually, delete stale duplicates, and re-run `0003`.

---

## Migration 3 (`0004`): Notifications Table

**File:** `supabase/migrations/202612180004_notifications_table.sql`

### What It Changes
- Creates `public.notifications` with `event_key` uniqueness and index `notifications_user_read_created_idx`.
- Enables strict per-user `SELECT`/`UPDATE` RLS (`auth.uid() = user_id`), revokes `INSERT`/`DELETE` from `authenticated`, and grants **column-level `UPDATE (is_read, read_at)` ONLY** so users cannot tamper with `user_id`, `type`, `title`, `message`, `event_key`, or `related_*`.

### Complete SQL (Copy into Supabase SQL Editor)

```sql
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
```

### Expected Successful Execution Behaviour
Supabase SQL Editor returns **`Success. No rows returned`**.

### Read-Only Verification Query

```sql
SELECT column_name, privilege_type
  FROM information_schema.column_privileges
 WHERE table_schema = 'public'
   AND table_name = 'notifications'
   AND grantee = 'authenticated'
 ORDER BY privilege_type, column_name;

SELECT policyname, cmd
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename = 'notifications'
 ORDER BY policyname;
```

*(Confirm `UPDATE` privilege appears ONLY on `is_read` and `read_at`.)*

### Troubleshooting
- **Error `relation "public.claims" does not exist` or `"public.items" does not exist`:** Confirm you selected the correct Supabase project in the top bar before running `0004`.
- **If column-level `UPDATE` errors during mark-read in PostgREST:** Ensure the caller query only includes `is_read` and `read_at` in the `UPDATE` payload (already verified in `notificationController.ts`).

---

## Migration 4 (`0005`): Admin Roles, Abuse Reports, Audit Logs & Webhook Events

**File:** `supabase/migrations/202612180005_admin_moderation_and_audit_logs.sql`

### What It Changes
- Creates `public.user_roles` (`SELECT` own row only for `authenticated`; writes blocked except via SQL Editor or `service_role`).
- Creates `public.abuse_reports` (`reason` length `3..200` enforced dynamically and aligned with backend Zod + UI), allowing students to insert/read their own flags while restricting updates/reviews to Express admin `service_role`.
- Creates `public.admin_audit_logs` and `public.webhook_events` with `REVOKE ALL FROM PUBLIC, anon, authenticated`.

### Complete SQL (Copy into Supabase SQL Editor)

```sql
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
```

### Expected Successful Execution Behaviour
Supabase SQL Editor returns **`Success. No rows returned`**.

### Read-Only Verification Query

```sql
SELECT table_name
  FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('user_roles', 'abuse_reports', 'admin_audit_logs', 'webhook_events')
 ORDER BY table_name;

SELECT conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = 'public.abuse_reports'::regclass
   AND contype = 'c';

SELECT grantee, table_name, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND table_name IN ('user_roles', 'abuse_reports', 'admin_audit_logs', 'webhook_events')
   AND grantee IN ('anon', 'authenticated')
 ORDER BY table_name, grantee, privilege_type;
```

### Troubleshooting
- **Error `existing rows violate abuse_reports_reason_length_check`:** If an older row had `< 3` characters in `reason`, inspect it with `SELECT id, char_length(reason), reason FROM public.abuse_reports WHERE char_length(reason) < 3;` before re-running.
- **PostgREST caches old schema briefly:** After applying `0002`–`0005`, if an endpoint returns a stale PostgREST schema error (`PGRST202` / `PGRST205`), execute `NOTIFY pgrst, 'reload schema';` once in the SQL Editor.

---

## Migration 5 (`0006`): Service Role Least-Privilege Table Grants

**File:** `supabase/migrations/202612180006_service_role_least_privilege_grants.sql`

### What It Changes
- Grants ONLY the exact PostgreSQL privileges required by backend `supabaseAdmin` operations to `service_role` on `public.notifications`, `public.abuse_reports`, `public.admin_audit_logs`, `public.webhook_events`, and `public.user_roles`.
- Does **not** grant `TRUNCATE`, `REFERENCES`, `TRIGGER`, `ALL`, or any `SEQUENCE` privileges, and does **not** alter `anon` or `authenticated` privileges or RLS policies.

### Complete SQL (Copy into Supabase SQL Editor)

```sql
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
```

### Expected Successful Execution Behaviour
Supabase SQL Editor returns **`Success. No rows returned`**.

### Read-Only Verification Query

```sql
SELECT grantee, table_name, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND table_name IN ('notifications', 'abuse_reports', 'admin_audit_logs', 'webhook_events', 'user_roles')
   AND grantee = 'service_role'
 ORDER BY table_name, privilege_type;

SELECT grantee, table_name, column_name, privilege_type
  FROM information_schema.column_privileges
 WHERE table_schema = 'public'
   AND table_name = 'abuse_reports'
   AND grantee = 'service_role'
   AND privilege_type = 'UPDATE'
 ORDER BY column_name;
```

*(Confirm NO `DELETE`, `TRUNCATE`, `REFERENCES`, or `TRIGGER` privileges appear for `service_role`, and `UPDATE` on `abuse_reports` is limited to `admin_notes`, `reviewed_at`, `reviewed_by`, `status`.)*

---

## Optional Post-Migration Step: Assign First Admin

Replace `admin@your-campus-domain.edu` with a verified existing user's email address in **Supabase SQL Editor**:

```sql
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'
  FROM auth.users
 WHERE email = 'admin@your-campus-domain.edu'
ON CONFLICT (user_id) DO UPDATE SET role = 'admin';
```
