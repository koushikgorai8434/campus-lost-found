# AI Matching & n8n Automation Guide

## 1. AI-Powered Item Matching (`matchingService.ts`)

Whenever a student creates or updates an `open` report, the backend evaluates opposite-type `open` reports (so a `lost` item only checks `found` items, never another `lost` item or the same user's own reports).

### Dual Engine Architecture
- **Configurable External AI Provider:** Set `AI_PROVIDER=openai` (default model `gpt-4o-mini`) or `AI_PROVIDER=gemini` (default model `gemini-2.0-flash`) alongside `AI_API_KEY` in `backend/.env`. Keys stay strictly on the server.
- **Deterministic Fallback Engine:** If `AI_PROVIDER=none` or `AI_API_KEY` is blank/unreachable, `scoreItemPairDeterministic()` computes a weighted similarity score across:
  - Title similarity (34%, normalized synonym tokens such as `dark` -> `black`, `adapter` -> `charger`, `bag` -> `backpack`)
  - Description overlap (31%)
  - Category match (15%)
  - Location similarity (13%)
  - Occurrence timeframe proximity (7%)
- Reasoning strings explicitly tag `[AI Provider: ...]` or `[Deterministic Fallback]` so users and staff always know how a score was computed.
- Candidate matches scoring `>= 0.30` are persisted in `public.ai_matches` with deduplication across `(lost_item_id, found_item_id)`.
- When an item becomes `claimed`, `resolved`, or `closed`, `expireMatchesForItem()` transitions `suggested` candidates to `dismissed`.
- Never auto-approves claims and never exposes another student's private email or proof message.

## 2. n8n Automation & Email Delivery

Importable workflow templates live in [automation/n8n/](../automation/n8n/README.md):
- `01-new-item-matching.json`
- `02-potential-match-notifications.json`
- `03-claim-status-notifications.json`
- `04-scheduled-open-item-reminders.json`

### Webhook Security
- **HMAC-SHA256 Signatures:** `x-webhook-signature` signs `${timestamp}.${rawBody}` using `N8N_WEBHOOK_SECRET`.
- **Replay Protection:** `x-webhook-timestamp` must fall within 300 seconds of server UTC time.
- **Idempotency:** Duplicate `x-webhook-event-id` values return `{ success: true, duplicate: true }` cleanly.
- **Optional Email Adapter (`emailService.ts`):** Supports `EMAIL_PROVIDER=none` (default, safe in-app only) or `EMAIL_PROVIDER=resend` (requires `EMAIL_API_KEY` and verified `EMAIL_FROM`). Never claims emails were sent when `EMAIL_PROVIDER=none`.
