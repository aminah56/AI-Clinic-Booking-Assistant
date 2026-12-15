# Engineering Decisions (DECISIONS.md)

Where the specification was silent or truncated after Section 4.4 / UI reference HTML, the simplest secure option was chosen and recorded here:

1. **Session token hashing**: Cookie stores a 32-byte random hex token (`HttpOnly`, `SameSite=Lax`, `Secure` in production). The database `sessions.token_hash` stores `HMAC-SHA256(SESSION_SECRET, token)` so stolen DB hashes cannot be brute-forced and `SESSION_SECRET` is enforced on every request.
2. **CSRF protection (`src/auth/originCheck.ts`)**: All mutating API routes (`POST`) verify `Sec-Fetch-Site` (rejecting `cross-site`) and match `Origin`/`Referer` against `ALLOWED_ORIGINS` or the request `Host` header.
3. **Rate limiting (`src/auth/rateLimit.ts`)**: Stateless fixed-window rate limits backed by PostgreSQL `rate_limits` (`login` per IP+email: 20/min; `chat` per patient: 30/min) using real wall clock `now()`.
4. **Pending action TTL & explicit confirmation**: `pending_actions` expire after 10 minutes (`now()`). Typing "yes" or "haan" in chat does NOT execute a mutation; `isYesNoReply` instructs the user to click the Confirm or Cancel button on the card so the AI/chat text can never bypass explicit UI confirmation.
5. **Demo password isolation**: The fixed demo password appears only in `db/seed.ts` (for runtime `bcryptjs` cost-10 hashing). Quick-select buttons on `/login` populate email only, never the password.
6. **Reception Reset endpoint**: `POST /api/reception/reset` requires `RECEPTION` role and `ALLOW_DEMO=true`, returning 403 when `ALLOW_DEMO=false`.
7. **21-day calendar week labels**: `"this"` = up to Sunday of current Mon–Sun week; `"next"` = following Mon–Sun week; `"later"` = remaining days up to day 21.
8. **AI fallback & Grok integration**: `src/config/env.ts` defaults to xAI Grok (`https://api.x.ai/v1/chat/completions`, `grok-3-mini`) and accepts `GROK_API_KEY`, `XAI_API_KEY`, or `AI_API_KEY`. `src/ai/adapter.ts` retries once without `response_format` if a model returns HTTP 400 for `json_object`, and falls back to `src/ai/fallbackParser.ts` if no key is set or the upstream model fails/times out.
9. **Doctor view**: Minimal `/doctor` page and `GET /api/doctor/appointments` strictly scoped to `doctors.user_id = session.userId`.
