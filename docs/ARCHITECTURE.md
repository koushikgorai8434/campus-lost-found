# System Architecture — Campus Lost & Found V1

## Overview

Campus Lost & Found separates public client presentation, trusted API enforcement, row-level database security, private binary storage, AI evaluation, and asynchronous automation:

1. **Browser (React 19 + Vite):**
   - Authenticates directly with Supabase Auth and holds a short-lived JWT session.
   - Sends `Authorization: Bearer <access_token>` to the Express API via [frontend/src/lib/api.js](../frontend/src/lib/api.js).
   - Never embeds secret keys or service-role tokens.
   - Clears cached signed Storage URLs immediately upon sign-out.

2. **Express API (`backend/src/`):**
   - **Security Layer:** `helmet()`, `express.json({ limit: '16kb' })`, disabled `x-powered-by`, `globalApiLimiter`, `writeActionLimiter`, `webhookLimiter`, strict route UUID validation, and sanitized error responses.
   - **Auth Middleware:** `requireAuth` validates JWTs via `supabaseAdmin.auth.getUser(token)`, enforces optional `ALLOWED_EMAIL_DOMAINS`, resolves `isAdmin` from `app_metadata.role` or `public.user_roles`, and builds request-scoped Supabase clients (`createUserSupabaseClient(token)`) so PostgreSQL RLS always executes as the caller.
   - **Upload Pipeline (`POST /api/uploads/item-image`):** Reads multipart files in memory (`multer`, 5 MB limit), verifies magic bytes (`JPEG`/`PNG`/`WebP`), strips EXIF/GPS metadata with `sharp`, and writes under `${req.user.id}/${uuid}.${ext}` using the caller's JWT.
   - **AI Matching Engine (`matchingService.ts`):** Evaluates opposite-type `open` reports with optional OpenAI/Gemini provider calls and automatic deterministic keyword/category/location/date fallback.
   - **Automation & Webhooks (`webhookService.ts`, `verifyWebhookSignature.ts`):** Emits and receives HMAC-SHA256 signed events with 300-second replay protection and `event_id` deduplication.

3. **Supabase PostgreSQL & Storage:**
   - Core tables: `profiles`, `items`, `claims`, `ai_matches`.
   - V1 extension tables (via migrations `0002`–`0005`): `notifications`, `user_roles`, `abuse_reports`, `admin_audit_logs`, `webhook_events`.
   - Transactional recovery RPCs: `submit_item_claim`, `review_item_claim`, `confirm_item_recovery`, `close_open_item`.
   - Private Storage bucket `item-images` accessed only via authenticated 1-hour signed URLs.
