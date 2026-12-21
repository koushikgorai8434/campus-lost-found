# Campus Lost & Found — n8n Automation Setup & Local Testing

These workflows integrate **n8n** securely with the Campus Lost & Found Express backend.
The core website continues to run AI matching (and deterministic fallback) + in-app notifications locally even if n8n is stopped.

## Workflow Files

1. `01-new-item-matching.json`: Receives signed `item.created` / `item.updated` events from Express and triggers `/api/webhooks/n8n/match-results` with retry backoff.
2. `02-potential-match-notifications.json`: Processes signed match alert events and calls `/api/webhooks/n8n/notify` for deduplicated in-app + optional email alerts.
3. `03-claim-status-notifications.json`: Verifies signed `claim.submitted` / `claim.reviewed` webhook events for custom email/Slack campus alerting.
4. `04-scheduled-open-item-reminders.json`: Daily cron trigger that calls `/api/webhooks/n8n/reminders` to remind owners of reports still `open` after 7+ days.

## Required Environment Variables

In **n8n** (Docker / Desktop / Cloud environment):
- `BACKEND_BASE_URL` (e.g. `https://api.your-campus-domain.edu` or `http://host.docker.internal:5000` locally)
- `N8N_WEBHOOK_SECRET` (high-entropy random string — must match `backend/.env`)

In **backend/.env**:
- `N8N_WEBHOOK_URL=http://localhost:5678/webhook/campus-lost-found-events`
- `N8N_WEBHOOK_SECRET=<same-secret-as-n8n>`

Never expose `N8N_WEBHOOK_SECRET` in `frontend/.env.local`.

## Security Guarantees

- **HMAC-SHA256 Signing:** Every outbound and inbound request computes `HMAC_SHA256(secret, "${timestamp}.${rawBody}")` into `x-webhook-signature`.
- **Replay Protection:** Requests outside a 300-second drift window (`x-webhook-timestamp`) are rejected with `401`.
- **Idempotency:** Duplicate `x-webhook-event-id` headers return `200 { duplicate: true }` without re-running work (`public.webhook_events` + in-memory cache).

## Importing into n8n

1. Start n8n locally (`npx n8n` or Docker `n8nio/n8n`).
2. Set `N8N_WEBHOOK_SECRET` and `BACKEND_BASE_URL` in n8n's environment.
3. Open n8n UI -> **Workflows -> Import from File** and import `01-*.json` through `04-*.json`.
4. Activate the workflows and update `N8N_WEBHOOK_URL` in `backend/.env`.

## Local Signature Testing (PowerShell)

Verify `/api/webhooks/n8n/match-results` directly with an HMAC-signed payload (using your `N8N_WEBHOOK_SECRET` and a real item UUID):
- Unsigned requests immediately return `401`.
- Sending the same `x-webhook-event-id` twice returns `duplicate: true` on the second request.
