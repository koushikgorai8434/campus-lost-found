# Campus Lost & Found

A full-stack, security-hardened campus lost-and-found web application powered by **React 19 + Vite**, **Node.js + Express + TypeScript**, **Supabase (PostgreSQL, Auth, Storage, RLS)**, **AI/fallback item matching**, and **n8n automation workflows**.

## Technology Stack

- **Frontend:** React 19, Vite, JavaScript, CSS, `@supabase/supabase-js`
- **Backend:** Node.js, Express 5, TypeScript, Zod, Helmet, `express-rate-limit`, Multer, Sharp
- **Database & Auth:** Supabase PostgreSQL with Row Level Security (RLS), `SECURITY DEFINER` RPCs, and JWT verification
- **Storage:** Private Supabase Storage bucket (`item-images`) with magic-byte verification, EXIF/GPS metadata stripping via Sharp, and 1-hour signed URLs
- **AI Matching:** Configurable OpenAI / Gemini evaluation with deterministic keyword/location/category/time fallback
- **Automation:** Importable HMAC-SHA256 signed n8n workflows (`automation/n8n/`)

## Key Features

- Student authentication (signup, login, session persistence, logout image-cache wipe, optional campus email domain allowlist)
- Lost & Found item browsing with search, type/category/status filters, sorting, and server pagination
- Private photo uploads with EXIF/GPS stripping and signed URLs
- Transactional item claims workflow (`open` -> `claimed` -> `resolved`, plus `open` -> `closed`)
- Claimed-item immutability (`409 Conflict` in Express + PostgREST RLS locks)
- Explainable AI potential matches with privacy-preserving participant RLS
- Persistent in-app notifications + optional Resend email adapter
- Server-verified Admin moderation dashboard, abuse flags, and operational audit logs

## Repository Structure

```text
campus-lost-found/
  frontend/                # React + Vite SPA
  backend/                 # Express + TypeScript API & tests
  supabase/migrations/     # Ordered, idempotent PostgreSQL migrations
  automation/n8n/          # Importable n8n workflow JSONs + setup guide
  docs/                    # Architecture, security, migration, deployment & learning guides
  README.md
```

## Quick Start (Local Development)

1. Copy environment templates:
   - `frontend/.env.example` -> `frontend/.env.local`
   - `backend/.env.example` -> `backend/.env`
2. Apply pending SQL migrations in `supabase/migrations/` in order (see [docs/MIGRATIONS.md](docs/MIGRATIONS.md)).
3. Start the backend API (`http://localhost:5000`):
   ```bash
   cd backend
   npm install
   npm run dev
   ```
4. Start the frontend app (`http://localhost:5173`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Documentation

- [Beginner Walkthrough (Learn the Project)](docs/LEARN_THE_PROJECT.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Database Migrations Guide](docs/MIGRATIONS.md)
- [AI Matching & n8n Automation](docs/AI_AND_AUTOMATION.md)
- [Security & Deployment Checklist](docs/SECURITY_AND_DEPLOYMENT.md)
- [User & Admin Guide](docs/USER_AND_ADMIN_GUIDE.md)
- [Project Completion Report](docs/PROJECT_COMPLETION_REPORT.md)
