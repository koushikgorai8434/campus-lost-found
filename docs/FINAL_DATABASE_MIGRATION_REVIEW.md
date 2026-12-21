# Final Database Migration Review — Campus Lost & Found V1

This report documents the database migration review, confirmed schema/application corrections, security hardening, test verification, and production readiness classifications for pending migrations `0002` through `0005`.

**Scope Constraint Compliance:** Zero SQL migrations were executed against the live Supabase database, zero production settings were altered, zero existing student records were modified, and no deployment/push occurred.

---

## Live Production Schema Facts Observed (Read-Only)

- **`public.items`:** Live rows hold statuses `['open', 'claimed']`. Constraint probing showed existing `items_status_check` permits `'open'`, `'claimed'`, `'resolved'`, and `'matched'`, while currently rejecting `'closed'` (`23514`). Migration `0001` (`items_restrict_update_open_only`, `items_restrict_delete_open_only`) is already installed.
- **`public.ai_matches`:** Contains `0` rows (`0` duplicate pairs). Constraint probing showed existing `ai_matches_status_check` permits `'suggested'`, `'accepted'`, and `'dismissed'` (`'reviewed'` violated `ai_matches_status_check` with `23514`).
- **Pending tables/RPCs:** `notifications`, `user_roles`, `abuse_reports`, `admin_audit_logs`, `webhook_events`, `confirm_item_recovery`, and `close_open_item` are not yet present in production.

---

## Migration-by-Migration Review & Decision

### 1. `202612180002_item_recovery_and_lifecycle.sql` — **SAFE TO APPLY** *(after corrections applied)*

- **What it changes:**
  - Adds columns `resolved_at TIMESTAMPTZ`, `resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL`, and `closed_at TIMESTAMPTZ` to `public.items`.
  - Safely inspects `pg_constraint` dynamically (without guessing constraint names), aborts if any existing row has an unmapped status, drops old `status` check constraint(s), and installs `items_status_check CHECK (status IN ('open', 'matched', 'claimed', 'resolved', 'closed'))` preserving existing `'matched'` compatibility while enabling `'closed'`.
  - Adds table-level `items_image_path_format_check` (`NOT VALID` so legacy records are never damaged while all new/updated writes must match `UUID/UUID.(jpg|jpeg|png|webp)` with no `..` or nested folders).
  - Adds 4 query indexes (`items_type_status_created_idx`, `items_user_created_idx`, `claims_claimant_created_idx`, `claims_item_status_idx`).
  - Creates `SECURITY DEFINER SET search_path = ''` RPCs `public.confirm_item_recovery(UUID)` (`claimed` -> `resolved` by owner or approved claimant using `FOR UPDATE`) and `public.close_open_item(UUID)` (`open` -> `closed` by owner using `FOR UPDATE`), revoking `PUBLIC`/`anon` and granting `EXECUTE` to `authenticated`.
- **RLS & Compatibility with Migration `0001`:**
  - Tightens `items_restrict_image_path_insert` and `items_restrict_image_path_update` (`AS RESTRICTIVE` `TO authenticated`) to require `image_path IS NULL` or `${auth.uid()}/${uuid}.${ext}` with no traversal (`..`).
  - Preserves `0001`'s `items_restrict_update_open_only` and `items_restrict_delete_open_only`; because both new RPCs are `SECURITY DEFINER`, they run as table owner rather than `authenticated` so `confirm_item_recovery` can transition `claimed` -> `resolved` cleanly while direct PostgREST `UPDATE`/`DELETE` remains blocked on non-open rows.
- **Potential Risks & Outstanding Production Checks:**
  - Before closing maintenance, confirm zero non-UUID filenames exist in `public.items.image_path` if you later wish to run `ALTER TABLE public.items VALIDATE CONSTRAINT items_image_path_format_check;`.
- **Execution Order:** **1st** (immediately after applied `202612180001_protect_claimed_items.sql`).
- **Rollback Notes:** `DROP FUNCTION` for `confirm_item_recovery` and `close_open_item`, drop `items_restrict_image_path_*` policies and `items_image_path_format_check`. Existing rows remain intact.

---

### 2. `202612180003_ai_matches_security_and_indexes.sql` — **SAFE TO APPLY** *(after corrections applied)*

- **What it changes:**
  - Adds `provider TEXT NOT NULL DEFAULT 'deterministic'` and `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()` to `public.ai_matches`.
  - Runs a non-destructive `DO $$` duplicate pre-check on `(lost_item_id, found_item_id)` that aborts cleanly if duplicates exist (without deleting rows automatically) before creating `ai_matches_lost_found_unique_idx`, `ai_matches_lost_item_idx`, and `ai_matches_found_item_idx`.
- **RLS & Privilege Hardening Applied:**
  - Revokes `ALL` from `anon` and revokes `INSERT, UPDATE, DELETE` from `authenticated`, leaving only `GRANT SELECT ON TABLE public.ai_matches TO authenticated`.
  - Drops the earlier `ai_matches_update_participants` policy; match status updates (`'accepted'`, `'dismissed'`) execute exclusively through the Express endpoint (`PATCH /api/matches/:id/status`) after participant verification, keeping `confidence_score`, `reasoning`, `lost_item_id`, and `found_item_id` completely immutable to clients.
  - Preserves participant-only read access via `ai_matches_select_participants`.
- **Application Alignment Applied:** Updated `matchStatusUpdateSchema` (`v1Schema.ts`), `matchController.ts`, `MatchesSection.jsx`, and `integration.test.ts` from `'reviewed'` to `'accepted' | 'dismissed'` so client updates satisfy production `ai_matches_status_check` (`'suggested' | 'accepted' | 'dismissed'`).
- **Execution Order:** **2nd** (after `0002`).
- **Rollback Notes:** Drop `ai_matches_select_participants` and indexes if rolling back; existing match rows remain intact.

---

### 3. `202612180004_notifications_table.sql` — **SAFE TO APPLY** *(with column-level UPDATE hardening applied)*

- **What it changes:**
  - Creates `public.notifications` (`id`, `user_id`, `type`, `title`, `message`, `related_item_id`, `related_claim_id`, `event_key UNIQUE`, `is_read`, `read_at`, `created_at`) and index `notifications_user_read_created_idx`.
- **RLS & Privilege Hardening Applied:**
  - Revokes `ALL` from `anon`, revokes `INSERT, UPDATE, DELETE` from `authenticated`, grants `SELECT`, and grants **column-level `UPDATE (is_read, read_at)` ONLY** to `authenticated` alongside `notifications_select_own` and `notifications_update_own` (`auth.uid() = user_id`).
  - Verified compatible with `notificationController.ts` (`markNotificationRead` and `markAllNotificationsRead` only modify `{ is_read, read_at }`). Authenticated users cannot tamper with `user_id`, `type`, `title`, `message`, `event_key`, or `related_*`.
- **Execution Order:** **3rd** (after `0003`).
- **Rollback Notes:** `DROP TABLE IF EXISTS public.notifications;` (export rows first if used in production).

---

### 4. `202612180005_admin_moderation_and_audit_logs.sql` — **SAFE TO APPLY** *(after SQL & Admin UI corrections applied)*

- **What it changes:**
  - Creates `public.user_roles` (`SELECT` own row only for `authenticated`; writable only via SQL Editor or `service_role`), `public.abuse_reports` (`reason` aligned to `3..200` characters via both table DDL and dynamic `pg_constraint` update), `public.admin_audit_logs` (`REVOKE ALL FROM PUBLIC, anon, authenticated`), and `public.webhook_events` (`REVOKE ALL FROM PUBLIC, anon, authenticated`).
- **Application Fixes Applied:**
  - Aligned `abuse_reports.reason` limit to `3..200` chars across Migration `0005`, `backend/src/schemas/itemSchema.ts`, and `frontend/src/components/ItemDetailModal.jsx`.
  - Fixed `frontend/src/components/AdminDashboardSection.jsx` API contract mismatches:
    - `reportsRes?.reports` (instead of `items`)
    - `abuseRes?.abuseReports` (instead of `reports`)
    - `activityRes?.auditLogs`, `activityRes?.recentMatches`, `activityRes?.webhookEvents` (instead of `logs`)
    - `reviewAbuseReport` actions updated to `'reviewed' | 'action_taken' | 'dismissed'` matching `adminAbuseReviewSchema` and `abuse_reports_status_check` (instead of `'resolved'`).
- **Admin Security & Provisioning:**
  - Self-promotion is blocked at both DB (`REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM authenticated`) and API (`requireAdmin` inspects `app_metadata.role` and `public.user_roles`). Initial admin must be assigned via Supabase Dashboard SQL Editor or CLI `service_role`.
- **Execution Order:** **4th** (after `0004`).
- **Rollback Notes:** Drop `webhook_events`, `admin_audit_logs`, `abuse_reports`, and `user_roles` in reverse order.

---

## Exact Recommended Production Execution Order

1. Verify `202612180001_protect_claimed_items.sql` is active (confirmed).
2. Run pre-flight read-only SQL check in Supabase SQL Editor:
   - Check distinct `status` values on `public.items` (`open`, `claimed`, `resolved`, `matched`, `closed`).
   - Check `SELECT lost_item_id, found_item_id, COUNT(*) FROM public.ai_matches GROUP BY 1, 2 HAVING COUNT(*) > 1;` (observed `0` at time of review).
3. Apply **`202612180002_item_recovery_and_lifecycle.sql`**.
4. Apply **`202612180003_ai_matches_security_and_indexes.sql`**.
5. Apply **`202612180004_notifications_table.sql`**.
6. Apply **`202612180005_admin_moderation_and_audit_logs.sql`**.
7. Provision the initial admin user in `public.user_roles` via SQL Editor (`docs/MIGRATIONS.md`).
8. Post-apply checks: confirm `close_open_item`, `confirm_item_recovery`, `notifications` read/unread flow, and `admin` audit/moderation flows return `200`/`201` without `503`.

---

## Final Verification Results (Post-Final-Edit)

| Check | Scope & Outcome |
| --- | --- |
| Backend Typecheck (`npm run typecheck`) | Pass (exit code `0`) |
| Backend Build (`npm run build`) | Pass (exit code `0`) |
| Backend Tests (`npm test`) | Pass — **20/20 tests across 7 suites passed, 0 failed** (covers health/db-check auth, all admin data endpoints + student 403 isolation, upload magic-bytes + EXIF stripping, UUID & 16kb limits, item CRUD privacy, AI match creation + participant-only status authorization, claim review + 409 lock + direct PostgREST RLS verification, lifecycle & notification route checks, HMAC webhook verification + replay, rate limiter, schema bounds) |
| Frontend ESLint (`npm run lint`) | Pass (`0` errors, `0` warnings) |
| Frontend Production Build (`npm run build`) | Pass (exit code `0`, `74` modules bundled into `dist/`) |

---

## Summary Classification Table

| Migration File | Decision | Reason / Prerequisite |
| --- | --- | --- |
| `202612180002_item_recovery_and_lifecycle.sql` | **SAFE TO APPLY** | Status constraint dynamically preserves existing valid rows and adds `'closed'`; strict UUID `image_path` format + ownership RLS added; compatible with `0001`. |
| `202612180003_ai_matches_security_and_indexes.sql` | **SAFE TO APPLY** | Direct `authenticated` `UPDATE` revoked; non-destructive duplicate check guards unique index; app aligned to `'accepted' \| 'dismissed'`. |
| `202612180004_notifications_table.sql` | **SAFE TO APPLY** | Strict per-user RLS with column-level `GRANT UPDATE (is_read, read_at)` matching controller queries. |
| `202612180005_admin_moderation_and_audit_logs.sql` | **SAFE TO APPLY** | `reason` aligned to `3..200` chars across DB/API/UI; `AdminDashboardSection.jsx` keys and review statuses fixed; requires manual SQL admin provisioning after apply. |
