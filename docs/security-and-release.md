# VaultForge Security & Release Guide (`v2-production`)

> **Disclaimer:** VaultForge has **not** undergone an external security audit. Automated test suites in `src/test/` validate client crypto, IndexedDB concurrency, and mocked Supabase interactions, but live Postgres/Supabase Auth behavior (`Needs confirmation` per release) must be verified manually against your staging/production Supabase project using the checklists below.

---

## 1. Environment Variables & `.env.local` Exclusion

### Client Public Variables (`.env.example`, `src/lib/supabase.ts`)
VaultForge reads **only** two Vite client variables via `import.meta.env`:
- `VITE_SUPABASE_URL` (e.g., `https://your-project-ref.supabase.co`)
- `VITE_SUPABASE_PUBLISHABLE_KEY` (e.g., `sb_publishable_your_public_key_here`)

For Vercel deployments (`vercel.json`), configure both variables under **both Preview and Production** environments so Preview builds (`Continue with Google` and Email Sync) are active (`src/lib/supabase.ts`, `src/components/auth/CloudAuthPanel.tsx`). Never put `service_role` or `SUPABASE_SERVICE_ROLE_KEY` into `VITE_*` variables or `src/`.

### Git Exclusion Rules (`.gitignore`)
- `.gitignore` excludes `.env`, `.env.local`, and `.env*.local` (lines 6–8).
- Always confirm `.env.local` is unindexed before committing:
  ```bash
  git check-ignore -v .env.local
  git ls-files .env.local   # Must return nothing
  ```

---

## 2. Supabase Auth Redirect Allowlist

In **Supabase Dashboard -> Authentication -> URL Configuration -> Redirect URLs**, add your local, production, and Vercel Preview origins (because `signInWithGoogle()` sets `redirectTo: window.location.origin` in `src/store/vaultStore.ts`):
- Local dev: `http://localhost:5173/**`
- Production origin: `https://your-production-domain.vercel.app/**`
- Preview pattern: `https://your-project-*-your-scope.vercel.app/**`

Ensure Google Provider is enabled in **Authentication -> Providers -> Google**, and TOTP MFA is enabled in **Authentication -> MFA**.

---

## 3. SQL Migration Run Order (`supabase/migrations/001_zero_knowledge_vault_sync.sql`)

Run `supabase/migrations/001_zero_knowledge_vault_sync.sql` against your Supabase Postgres database (via Supabase SQL Editor or Supabase CLI; there is only this single migration file—do not create an out-of-band schema):
1. Creates `public.user_vaults` (5 MB ciphertext cap via `octet_length(ciphertext) <= 5242880`, non-null checks, one row per `user_id`).
2. Revokes `PUBLIC, anon` table privileges and grants `SELECT, INSERT, UPDATE, DELETE` to `authenticated`.
3. Creates `private` schema and `private.mfa_aal_satisfied()` (`SECURITY DEFINER`, `SET search_path = ''`) enforcing `(SELECT auth.uid()) IS NOT NULL` and either no verified MFA factors or `aal = 'aal2'`.
4. Enables and forces RLS (`FORCE ROW LEVEL SECURITY`) with per-action policies (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) plus restrictive policy `user_vaults_require_mfa_aal2`.
5. Creates `public.push_vault_revision(...)` (`SECURITY INVOKER`, `SET search_path = ''`) enforcing `private.mfa_aal_satisfied()` and atomic Compare-and-Swap (`revision`, `envelope_version`, `recovery_version`).

---

## 4. Manual RLS & CAS Verification Checklist (`supabase/migrations/001_zero_knowledge_vault_sync.sql`)

*Live Postgres RLS enforcement is **Needs confirmation** per Supabase project because Vitest uses a mocked client (`src/test/phase3_cloud_sync.test.ts`).*

Use placeholder test accounts (`user@example.com` = `00000000-0000-0000-0000-000000000001`, `other-user@example.com` = `00000000-0000-0000-0000-000000000002`) in a `BEGIN; ... ROLLBACK;` block in SQL Editor:

1. **Cross-user access denied (User B vs. User A's row):**
   ```sql
   BEGIN;
   SET LOCAL ROLE authenticated;
   SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}';
   SELECT count(*) FROM public.user_vaults WHERE user_id = '00000000-0000-0000-0000-000000000001'; -- Expect 0
   UPDATE public.user_vaults SET revision = 99 WHERE user_id = '00000000-0000-0000-0000-000000000001'; -- Expect 0 rows updated
   DELETE FROM public.user_vaults WHERE user_id = '00000000-0000-0000-0000-000000000001'; -- Expect 0 rows deleted
   ROLLBACK;
   ```
2. **`anon` role denied on table and RPC:**
   ```sql
   BEGIN;
   SET LOCAL ROLE anon;
   SELECT * FROM public.user_vaults; -- Expect permission denied
   SELECT public.push_vault_revision(
     0, 'vf_test', '{}'::jsonb, null, repeat('a', 32), '{}'::jsonb, 1, 1, 1, '00', repeat('b', 16)
   ); -- Expect permission denied
   ROLLBACK;
   ```
3. **`aal1` denied and `aal2` allowed after verified TOTP enrollment:**
   - With a verified factor row for `00000000-0000-0000-0000-000000000001` in `auth.mfa_factors`:
   - `SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}';` -> `SELECT` returns `0`; `push_vault_revision(...)` returns `{"status":"mfa_required"}` (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
   - Re-run with `"aal":"aal2"` -> `SELECT` returns `1` and `push_vault_revision(...)` succeeds (`{"status":"ok", ...}`).
4. **Stale `p_expected_revision` or downgraded `envelope_version` / `recovery_version` rejected:**
   - Calling `push_vault_revision` with `p_expected_revision` != stored `revision`, or `p_envelope_version < envelope_version`, or `p_recovery_version < recovery_version` returns `{"status":"conflict"}` (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
5. **Mutating envelopes without bumping version rejected:**
   - Modifying `p_salt_hex`, `p_kdf_params`, `p_vault_id`, or `p_primary_wrapped_dek` while keeping `p_envelope_version = envelope_version` returns `{"status":"conflict"}`.
   - Modifying `p_recovery_wrapped_dek` while keeping `p_recovery_version = recovery_version` returns `{"status":"conflict"}`.

---

## 5. Manual Google OAuth Client Secret Rotation Checklist (Outside Repo)

1. Open **Google Cloud Console -> APIs & Services -> Credentials**, open your OAuth 2.0 Web Client, and generate a new **Client Secret** (keep the existing secret active during cutover).
2. Open **Supabase Dashboard -> Authentication -> Providers -> Google**, replace the **Client Secret (for OAuth)** with the new secret, and click **Save**.
3. Test end-to-end **Continue with Google** login on your deployed Preview/Production URL (`https://your-project-ref.supabase.co` callback + redirect back to your app).
4. Return to **Google Cloud Console**, confirm logins succeed on the new secret, then **disable** and after verification **delete** the old Client Secret.

---

## 6. Pre-Release Build, Test & CSP Verification

### Automated Local Checks (`package.json`, `src/test/`)
1. Typecheck:
   ```bash
   npx tsc --noEmit
   ```
2. Production bundle (`vite.config.ts`, `tsconfig.json`):
   ```bash
   npm run build
   ```
3. Unit & integration tests (`src/test/crypto_core.test.ts`, `src/test/breach_check.test.ts`, `src/test/backup_hardening.test.ts`, `src/test/vault_workflow.test.ts`, `src/test/phase3_cloud_sync.test.ts`):
   ```bash
   npx vitest run
   ```
   *(Note: Backward-compatibility fixtures in `src/test/fixtures/pre_phase2_compat.json` use **throwaway test credentials** only—never production data. Backup hardening tests verify pre-parse/KDF bounds, `__proto__` rejection, worker deduplication, `{ imported, skipped, invalid }` accounting, atomic zero-partial-write snapshots, and CSV `=`, `+`, `-`, `@` escaping; breach tests use mocked `fetch` without live network calls.)*
4. Secret scan confirming zero `service_role` strings in `src/` and `dist/`:
   ```bash
   git grep -n "service_role\|SUPABASE_SERVICE_ROLE_KEY" -- src/
   ```

### Live Browser CSP & Console Verification (`vercel.json`, `index.html`)
`vercel.json` serves:
- `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.pwnedpasswords.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`

On every Preview deployment (`Needs confirmation` visually per deploy), open browser DevTools -> **Console** & **Network** and verify zero CSP violation errors across:
- Landing page fonts/styles/SVGs (`index.html`, `src/pages/LandingPage.tsx`)
- Argon2id Web Worker & WASM initialization (`src/crypto/worker.ts`)
- Google OAuth / Email Sign-In requests to `https://your-project-ref.supabase.co`
- Opt-in HIBP range requests to `https://api.pwnedpasswords.com/range/<5-CHAR-PREFIX>`, specifically confirming `Add-Padding: true` + CORS `OPTIONS` preflight succeed cleanly under the updated `connect-src` CSP (`src/services/breachCheckService.ts`)
- TOTP enrollment `data:image/svg+xml` QR image rendering (`src/pages/Settings.tsx`)
