# 02 — Authentication

> Read `PROJECT.md` first. Phase 0. Depends on `01-setup.md`.

## Goal
Users can sign in with Google (and optionally email), the API knows who is
calling, and each user can only access their own data. Optional guest mode.

## Decisions
- Use **Supabase Auth**. Do **not** write custom password auth.
- Google sign-in first. Email/password or magic link is optional.
- The client gets a session (JWT) from Supabase. It sends the JWT to the API in
  `Authorization: Bearer <token>`.
- The API **verifies the JWT on every protected request** and attaches `req.user`.
- Row Level Security (RLS) is the second line of defence. Never rely on only one.

## Client tasks
1. Supabase client in `client/src/lib/supabase.ts` (anon key only).
2. Pages/components: `LoginPage`, `AuthProvider` (context with session + user),
   `ProtectedRoute`.
3. "Continue with Google" button, sign-out button.
4. A fetch wrapper `apiFetch()` that automatically adds the Bearer token.
5. On first login, show a **consent checkbox** (terms + privacy policy) and store
   the consent timestamp (see `10-limits-privacy.md`). Block app usage until accepted.

## Server tasks
1. Auth middleware `requireUser`:
   - Read bearer token, verify it with Supabase (`supabase.auth.getUser(token)`
     or JWT verification with the project's JWT secret).
   - Reject with 401 if missing or invalid.
   - Attach `{ id, email }` to `req.user`.
2. Optional middleware `optionalUser` for guest-friendly endpoints.
3. `GET /api/me` returns the current user and their profile row.
4. Create a `profiles` row on first login (or via a database trigger).

## Guest mode (optional, build after the basics work)
- Allow 2–3 try-ons without login.
- Identify a guest by an anonymous Supabase session (anonymous sign-in) or a
  signed cookie. Prefer anonymous Supabase auth so the same RLS rules apply.
- Guest limits are lower than logged-in limits.
- On sign-up, **migrate** the guest's avatar and outfits to the real account
  (link the identity instead of copying data when possible).

## RLS rules (summary, full SQL in `03-database.md`)
- Every user-owned table has `user_id`.
- Policies: a user can `select/insert/update/delete` only rows where
  `user_id = auth.uid()`.
- The server uses the **service role key only inside worker/admin code paths**
  that need it, and must always filter by the verified `user_id` itself.
  Never pass a `user_id` from the request body; take it from `req.user`.

## Security checklist
- [ ] Service role key never reaches the browser or the client bundle
- [ ] CORS only allows `CLIENT_ORIGIN`
- [ ] All protected routes use `requireUser`
- [ ] `user_id` always comes from the verified token, never from user input
- [ ] Rate limit login-adjacent routes
- [ ] Sign-out clears the session on the client

## Out of scope
Roles, teams, organizations, API keys (SaaS stage, see `11-saas-roadmap.md`).

## Definition of done
- [ ] User can sign in with Google and sign out
- [ ] `GET /api/me` works with a valid token and returns 401 without
- [ ] Protected pages redirect to login
- [ ] Consent is recorded before first use
- [ ] A test proves that user A cannot read user B's data (once tables exist)
