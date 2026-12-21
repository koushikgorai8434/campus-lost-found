# Learn the Project — Beginner-Friendly Architecture Walkthrough

Welcome to your **Campus Lost & Found V1** codebase! This guide explains how all the folders, files, and security layers fit together in plain language.

## 1. The Three Main Layers

Think of your app like a secure university help desk:
- **Frontend (`frontend/`) — The Reception Window:** Built with React 19 and Vite. It draws buttons, search boxes, item cards, modals, and tabs in the student's browser. It **never** holds master secrets.
- **Backend (`backend/`) — The Security Guard & Coordinator:** Built with Node.js, Express, and TypeScript. Every API call from React stops here first so the guard can check the student's badge (JWT token), rate limits, photo bytes, AI matches, and admin permissions.
- **Supabase (`supabase/migrations/`) — The Locked Filing Cabinet:** PostgreSQL holds the tables (`items`, `claims`, `ai_matches`, `notifications`), Auth holds user logins, and Storage (`item-images`) holds private photographs.

## 2. Step-by-Step Request Lifecycle

When a student signs in and submits a found backpack:
1. **Login (`AuthModal.jsx`):** Supabase Auth verifies their password and gives React a signed session JWT.
2. **Photo Upload (`storage.js` -> `uploadController.ts`):** React sends the image to `POST /api/uploads/item-image`. The backend inspects the actual file bytes (`detectImageTypeFromBytes`) so no fake `.txt` file can slip through, removes hidden camera GPS data with `sharp`, and saves it inside `<user_id>/<uuid>.jpg`.
3. **Create Report (`ReportItemModal.jsx` -> `itemController.ts`):** Express checks Zod validation, creates a **request-scoped Supabase client** wearing the student's own JWT, and inserts the row. PostgreSQL Row Level Security (RLS) double-checks that `auth.uid()` matches `user_id`.
4. **AI Matching (`matchingService.ts`):** Right after creation, Express checks opposite-type `open` reports. If `AI_PROVIDER` and `AI_API_KEY` are configured, it asks OpenAI/Gemini; otherwise it runs the deterministic keyword/synonym/location matcher so "Black backpack near library" still matches "Dark backpack at library entrance".
5. **Claims & Recovery (`claimController.ts`):** Another student submits proof via `POST /api/items/:id/claims`. When the finder approves it, `review_item_claim` marks the claim `approved`, rejects competing pending claims, and locks the item as `claimed`. Neither the API nor direct Supabase REST lets someone edit or delete a `claimed` item (`409 Conflict`). Once handed back, confirming recovery moves it to `resolved`.
6. **Automation (`automation/n8n/`) & Admin (`adminController.ts`):** Outbound events can notify an optional n8n server signed with HMAC-SHA256. Only staff accounts promoted inside the database (`user_roles` or `app_metadata`) can open the Admin moderation endpoints.
