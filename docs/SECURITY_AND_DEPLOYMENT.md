# Security & Deployment Checklist

## Security Audit Remediations Implemented in V1

1. **Rate Limiting:** `globalApiLimiter` (120 req/15m per IP), `writeActionLimiter` (25 writes/15m keyed by `req.user.id` or IPv6-safe `ipKeyGenerator`), and `webhookLimiter` (60 req/min).
2. **HTTP Headers & Fingerprinting:** `helmet()` enabled, `x-powered-by` disabled, and frontend `<meta>` CSP in `frontend/index.html` (for production hosting, move CSP into HTTP response headers without `'unsafe-inline'` in `script-src` and remove `localhost` entries).
3. **Request Body Limits:** JSON body parsing capped at `16kb`.
4. **Protected Health Diagnostics:** `/api/db-check` requires `requireAuth` and omits database record-count details (`hasRecords` removed).
5. **Campus Email Restrictions:** Configurable server-side `ALLOWED_EMAIL_DOMAINS` checked inside `requireAuth` (returns `403` for non-campus domains; empty = unrestricted until college domain is supplied).
6. **Upload Byte Validation & EXIF Stripping:** `POST /api/uploads/item-image` enforces 5 MB `multer` limits, magic-byte checks (`JPEG`/`PNG`/`WebP`), and re-encoding via `sharp` to strip EXIF/GPS metadata before storing under `${req.user.id}/${uuid}.${ext}`.
7. **Logout Cache Cleanup:** `clearSignedImageUrlCache()` clears cached signed Storage URLs on sign-out and auth state drop.
8. **Privacy Hardening:** Item and owner-claim responses strip raw `user_id` and `claimant_id`, returning `is_owner: boolean` instead.
9. **Consistent UUID Validation:** All `:id` route parameters validated with Zod `z.uuid()`.
10. **Production HTTPS Enforcement:** `parseEnvConfig()` throws at startup if `NODE_ENV=production` and `SUPABASE_URL`, `CORS_ORIGIN`, or `N8N_WEBHOOK_URL` lacks `https://`.
11. **Admin RBAC & Audit Logs:** Admin routes enforce `requireAuth` + `requireAdmin` (`app_metadata.role === 'admin'` or `public.user_roles`) and record actions in `public.admin_audit_logs`.

## Pre-Launch Configuration Checklist

- [ ] Apply pending SQL migrations `0002`–`0005` in Supabase SQL Editor ([MIGRATIONS.md](MIGRATIONS.md)).
- [ ] Configure `ALLOWED_EMAIL_DOMAINS` in `backend/.env` with your verified campus domain(s) (never leave blank for closed campus launches).
- [ ] Enable Supabase Auth **Confirm email** + CAPTCHA / bot protection in Supabase Dashboard (**Auth -> Settings**).
- [ ] Assign initial admin account in `public.user_roles` or Supabase `app_metadata`.
- [ ] Configure HTTPS hosting for frontend (`VITE_API_BASE_URL=https://...`) and backend (`NODE_ENV=production`, `TRUST_PROXY=true`, `CORS_ORIGIN=https://...`).
- [ ] Enable automatic Supabase PostgreSQL daily backups / Point-in-Time Recovery (PITR).
- [ ] Optional: Add `AI_PROVIDER` + `AI_API_KEY`, `EMAIL_PROVIDER=resend` + `EMAIL_API_KEY` + `EMAIL_FROM`, and `N8N_WEBHOOK_URL` + `N8N_WEBHOOK_SECRET`.
- [ ] Run `npm audit` and test `GET /api/health` + `GET /api/auth/config` after deploying.
