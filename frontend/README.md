# Frontend — Campus Lost & Found

React 19 + Vite single-page application for students, staff, and administrators.

## Environment Setup

Copy `frontend/.env.example` to `frontend/.env.local` and configure:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_API_BASE_URL` (defaults to `http://localhost:5000`)

Never place `SUPABASE_SECRET_KEY`, `AI_API_KEY`, or `N8N_WEBHOOK_SECRET` in frontend environment variables.

## Commands

```bash
npm install
npm run dev      # Start local dev server at http://localhost:5173
npm run lint     # Run ESLint
npm run build    # Build production bundle into dist/
```
