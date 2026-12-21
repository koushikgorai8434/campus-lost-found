# Backend — Campus Lost & Found API

Node.js + Express 5 + TypeScript API server enforcing JWT verification, Zod input validation, rate limiting, EXIF-stripping image uploads, AI/fallback matching, claim workflows, notifications, signed n8n webhooks, and admin moderation.

## Environment Setup

Copy `backend/.env.example` to `backend/.env`. At minimum configure:
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `CORS_ORIGIN`

Optional V1 integrations (work safely in fallback/local mode when unset):
- `ALLOWED_EMAIL_DOMAINS`
- `AI_PROVIDER` (`none` | `openai` | `gemini`), `AI_API_KEY`, `AI_MODEL`
- `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`
- `EMAIL_PROVIDER` (`none` | `resend`), `EMAIL_API_KEY`, `EMAIL_FROM`

## Commands

```bash
npm install
npm run dev         # Start development server with tsx watch
npm run typecheck   # Run TypeScript check
npm run build       # Compile TypeScript to dist/
npm test            # Run unit & integration test suites
npm start           # Run compiled production server (dist/server.js)
```
