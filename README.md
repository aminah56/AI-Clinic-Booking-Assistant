# ShifaCare Family Clinic — AI Clinic Booking Assistant

Stateless Next.js + PostgreSQL booking assistant for **ShifaCare Family Clinic (Islamabad)**. Patients request appointments, reschedules, cancellations, or slot checks in English or Roman Urdu; the AI only interprets intent while the domain rules engine and PostgreSQL constraints enforce availability, working hours, 30-minute grid boundaries, patient isolation, and confirmation-before-save.

## Architecture & Guarantees

1. **Never double-book a doctor**: Enforced by PostgreSQL partial unique index `appt_one_booked_per_slot` (`WHERE status = 'BOOKED'`) plus transaction-scoped `validateSlot()` re-checks during confirmation.
2. **Never change anything without patient confirmation**: Chat only creates `pending_actions`. Confirm and Cancel buttons call `POST /api/patient/pending/confirm` and `POST /api/patient/pending/cancel` directly.
3. **Never book outside working hours**: `validateSlot()` enforces `CLOSED_DAY` (Sat/Sun), `DOCTOR_OFF_DAY`, `OUTSIDE_HOURS` (last slot 30 min before close), `OFF_GRID` (30-min intervals), `PAST` (`clinicNow()`), and `TAKEN`.
4. **Never show one patient another patient's data**: `patient_id` comes strictly from the authenticated `sessions` row; privacy probes and prompt-injection attempts are blocked by `isPrivacyProbe()`.

## Setup

1. Copy `.env.example` to `.env.local` (or `.env`) and fill in `DATABASE_URL` and `SESSION_SECRET`.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run migrations and seed demo data:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
   > Note: `usama@shifacare.example` is the Usama Tariq patient account.
4. Start the app:
   ```bash
   npm run dev
   ```

## Scripts

- `npm run typecheck` — strict TypeScript check
- `npm run lint` — Next.js ESLint check
- `npm run test` — Vitest unit & integration tests (set `TEST_DATABASE_URL` to run DB integration tests)
- `npm run build` — Production Next.js build
- `npm run test:e2e` — Playwright smoke test

## Owner Checklist (Remaining Placeholders)

- [ ] `DATABASE_URL` in `.env` / Vercel Environment Variables (PostgreSQL pooled connection string, e.g. Neon or Supabase Transaction Pooler)
- [ ] `SESSION_SECRET` in `.env` / Vercel Environment Variables (generate with `openssl rand -hex 32`)
- [ ] `GROK_API_KEY` (or `AI_API_KEY`, plus optional `AI_API_KEY_BACKUP`) in `.env` / Vercel Environment Variables (defaults to xAI Grok `https://api.x.ai/v1/chat/completions` with `grok-3-mini`; leave empty to use the built-in deterministic English/Roman Urdu parser)
- [ ] `ALLOWED_ORIGINS` in `.env` / Vercel Environment Variables (production origin URL, e.g. `https://your-app.vercel.app`)
- [ ] Set `ALLOW_DEMO=false` and unset `CLINIC_TODAY` when deploying to real clinic production

## Known Limitations & Growth Path

- Current scope covers single-clinic 30-minute slots with seeded demo accounts; future production growth can add patient self-registration, SMS/WhatsApp reminders, multi-clinic routing, and variable slot durations without changing the core transaction guarantees.
