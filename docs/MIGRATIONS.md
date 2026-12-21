# Database Migrations Guide

> **Important:** Production SQL migrations are **versioned and reviewed** here before execution. Do not apply schema changes casually.

## Existing Applied Schema

1. Core tables already live in production: `public.profiles`, `public.items`, `public.claims`, `public.ai_matches`
2. Claim workflow RPCs already live: `public.submit_item_claim(uuid, text)`, `public.review_item_claim(uuid, text)`
3. Applied security fix: `202612180001_protect_claimed_items.sql` (locks claimed/resolved items against edit/delete at the RLS layer)

## Pending V1 Migrations (Apply in Exact Order)

Run these scripts inside **Supabase Dashboard -> SQL Editor** (or Supabase CLI) in ascending filename order:

1. [supabase/migrations/202612180002_item_recovery_and_lifecycle.sql](../supabase/migrations/202612180002_item_recovery_and_lifecycle.sql)
   - Adds recovery lifecycle metadata columns (`resolved_at`, `resolved_by`, `closed_at`), `image_path` ownership CHECK/trigger enforcement, filter/search indexes, and `SECURITY DEFINER` RPCs `confirm_item_recovery(uuid)` and `close_open_item(uuid)`.
2. [supabase/migrations/202612180003_ai_matches_security_and_indexes.sql](../supabase/migrations/202612180003_ai_matches_security_and_indexes.sql)
   - Adds unique constraint on `(lost_item_id, found_item_id)`, participant-only RLS policies (`ai_matches_read_participants`, `ai_matches_update_participants`), and lookup indexes.
3. [supabase/migrations/202612180004_notifications_table.sql](../supabase/migrations/202612180004_notifications_table.sql)
   - Creates `public.notifications` with unique `event_key` deduplication and strict per-user SELECT/UPDATE RLS policies.
4. [supabase/migrations/202612180005_admin_moderation_and_audit_logs.sql](../supabase/migrations/202612180005_admin_moderation_and_audit_logs.sql)
   - Creates `public.user_roles`, `public.abuse_reports`, `public.admin_audit_logs`, and `public.webhook_events` with least-privilege RLS.
5. [supabase/migrations/202612180006_service_role_least_privilege_grants.sql](../supabase/migrations/202612180006_service_role_least_privilege_grants.sql)
   - Grants minimum required table/column privileges (`SELECT`/`INSERT`/`UPDATE` as actually needed) to `service_role` on `notifications`, `abuse_reports`, `admin_audit_logs`, `webhook_events`, and `user_roles` without granting `TRUNCATE`, `REFERENCES`, `TRIGGER`, `ALL`, or changing `anon`/`authenticated` permissions.

## Assigning the Initial Admin Account

After applying `202612180005_admin_moderation_and_audit_logs.sql`, promote a trusted campus staff user in the SQL Editor (replace the email with your real admin email):

```sql
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'
FROM auth.users
WHERE email = 'admin@your-campus-domain.edu'
ON CONFLICT (user_id) DO UPDATE SET role = 'admin';
```

Never allow frontend sign-up forms or client API calls to set admin roles.

## Rollback Notes

- Each migration uses idempotent `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `DROP POLICY IF EXISTS` guards.
- Before rolling back `0002`–`0005`, export any production rows created in `notifications`, `abuse_reports`, or `admin_audit_logs`. Core `items`, `claims`, and `profiles` data remains intact.
