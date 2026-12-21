# VaultForge Architecture (`v2-production`)

> **Disclaimer:** VaultForge has **not** undergone an external security audit. Cryptographic protections depend on correct configuration of the host environment (browser WebCrypto/WASM runtime, IndexedDB, CSP headers, and Supabase Auth/Postgres RLS) and sound operational practices.

---

## 1. Client-Side Zero-Knowledge Encryption Model

All encryption, decryption, key derivation, and key wrapping execute client-side inside an isolated Web Worker using `libsodium-wrappers-sumo` compiled to WebAssembly (`src/crypto/worker.ts`, `src/crypto/engine.ts`, `package.json`).

### Cryptographic Primitives & Floors (`src/crypto/kdfFloor.ts`, `src/crypto/engine.ts`)
- **Key Derivation Function (KDF):** Argon2id (`crypto_pwhash_ALG_ARGON2ID13`, algorithm ID `2`) calibrated via `CALIBRATE_KDF` (`src/crypto/engine.ts`).
- **Hard Client-Side Floor (`validateArgon2Floor` in `src/crypto/kdfFloor.ts`):**
  - Memory (`memlimit`): minimum `19 MiB` (`19 * 1024 * 1024` bytes) for all v3 and server envelopes (`16 MiB` accepted only for local non-server pre-Phase-2 compatibility vaults on unlock). Default calibration aims for `32–64 MiB` depending on benchmark timing (`src/crypto/engine.ts`).
  - Iterations (`opslimit`): minimum `2` passes (`3–4` passes default when calibration allows, `src/crypto/engine.ts`).
  - Salt (`saltHex`): minimum `16` bytes (`32` hex characters), maximum `128` bytes (`256` hex chars), validated before KDF execution (`src/crypto/kdfFloor.ts`).
- **Authenticated Encryption (AEAD):** `XChaCha20-Poly1305-IETF` (`crypto_aead_xchacha20poly1305_ietf_encrypt` / `decrypt`) with fresh `24`-byte (`192`-bit) CSPRNG nonces (`sodium.randombytes_buf(24)`) and `16`-byte Poly1305 tags (`src/crypto/engine.ts`).
- **CSPRNG Generation:** Passwords, passphrases (drawn from a built-in 200-word array `PASSPHRASE_WORDS`), and PINs use `sodium.randombytes_uniform()` plus Fisher-Yates shuffle inside the worker (`src/crypto/engine.ts`). Item/vault/audit IDs on the main thread use `crypto.randomUUID()` with `crypto.getRandomValues` fallback (`src/store/vaultStore.ts`). Note: EFF 7,776-word passphrase wordlist generation is **Not implemented**.
- **In-Memory Isolation (`src/crypto/worker.ts`, `src/crypto/bridge.ts`, `src/crypto/engine.ts`):**
  - On `CREATE_VAULT`, `UNLOCK_WITH_PASSWORD`, or `UNLOCK_WITH_RECOVERY`, the active 256-bit Data Encryption Key (`dek: Uint8Array`) is held exclusively inside module-scoped `activeSession` in `src/crypto/engine.ts`, bound to `(vaultId, saltHex)`.
  - Raw `DEK`, `KEK`, or password buffers are never sent back over `postMessage` or stored in Zustand (`src/crypto/bridge.ts`, `src/store/vaultStore.ts`).
  - Temporary password buffers, KEKs, and `activeSession.dek` are cleared via `sodium.memzero()` after use and on `LOCK_SESSION` / `PANIC_LOCK` (`src/crypto/engine.ts`). Note: JavaScript string inputs passed into `postMessage` before worker entry cannot be explicitly zeroed by JS engines; see Threat Model below.

### Key Wrapping & Independent Associated Data (AAD) (`src/crypto/kdfFloor.ts`, `src/crypto/engine.ts`)
1. **Vault Creation (`CREATE_VAULT` in `src/crypto/engine.ts`):**
   - Generates a random 32-byte `dek`, a 16-byte primary `saltHex`, and an independent 16-byte `recoverySaltHex` plus 32-byte `recoveryKeyHex`.
   - Derives `primaryKek` from `masterPassword` + `saltHex` + `kdfParams` and wraps `dek` into `primaryWrappedDek` (`aadFormat: 'v3'`) using AAD (`buildPrimaryDekAad` in `src/crypto/kdfFloor.ts`):
     `VAULTFORGE_PRIMARY_DEK_V3|uid=<userId|local>|vault=<vaultId>|ev=<envelopeVersion>|salt=<saltHex>|alg=<alg>|m=<memlimit>|t=<opslimit>`
   - Derives `recoveryKek` independently from `recoveryKeyHex` + `recoverySaltHex` + `recoveryKdfParams` and wraps the same `dek` into `recoveryWrappedDek` (`aadFormat: 'v3'`) using AAD (`buildRecoveryDekAad` in `src/crypto/kdfFloor.ts`):
     `VAULTFORGE_RECOVERY_DEK_V3|uid=<userId|local>|vault=<vaultId>|rv=<recoveryVersion>|rsalt=<recoverySaltHex>|alg=<alg>|m=<memlimit>|t=<opslimit>`
   - Because `recoveryWrappedDek` never binds `envelopeVersion` or primary `saltHex`, rotating the Master Password (`REWRAP_DEK`) rotates `saltHex` and increments `envelopeVersion` without touching `recoveryWrappedDek` or invalidating the Emergency Recovery Key (`src/crypto/engine.ts`, `src/storage/indexedDb.ts`).
2. **Legacy Migration Compatibility (`src/crypto/engine.ts`, `src/storage/indexedDb.ts`):**
   - Pre-Phase-2 local vaults (`aadFormat` unset, `VAULTFORGE_DEK_ENVELOPE_V1` / `VAULTFORGE_RECOVERY_ENVELOPE_V1` with BLAKE2b recovery KDF) unlock cleanly and migrate independently: Master Password unlock upgrades `primaryWrappedDek` only (`envelopeVersion` bumped, OWASP Argon2id params enforced) without altering `recoveryWrappedDek`, and Recovery Key unlock upgrades `recoveryWrappedDek` only (`recoveryVersion` bumped) (`src/crypto/engine.ts`).
   - Legacy auth fields (`pinAuth`, `biometricAuth`, `irisConfig`, `irisAuth`, `govVerification`) are stripped atomically on unlock by `sanitizeVaultMetadata` (`src/storage/indexedDb.ts`).
   - WebAuthn / passkeys, hardware keys, PIN unlock, Iris scan, and Government ID flows are **Not implemented**.
3. **Per-Item Sealing (`SEAL_RECORD` in `src/crypto/engine.ts`):**
   - Each vault item and the vault-level categories object (`type: 'vault_categories'`, ID `vf_categories_<vaultId>`) is sealed with `dek` and bound to AAD `VAULTFORGE_RECORD:<vaultId>:<recordId>`.

---

## 2. Local Persistence & Concurrency (`src/storage/indexedDb.ts`, `src/utils/crossTabSync.ts`)

- **IndexedDB Schema (`vaultforge_secure_store_v1`, `DB_VERSION = 2` in `src/storage/indexedDb.ts`):**
  - `vault_meta`: `VaultMetadata` (`id`, `name`, `color`, `saltHex`, `kdfParams`, wrapped DEKs, `ownerUserId?`, `envelopeVersion?`, `recoveryVersion?`, `createdAt`, `updatedAt`).
  - `encrypted_records`: DEK-encrypted rows (`id`, `vaultId`, `type`, `encryptedPayload`, timestamps, `digestHex`), indexed by `by-vault`, `by-type`, `by-deleted`.
  - `pending_sync_queue`: Strictly DEK-encrypted pending sync entries (`id`, `vaultId`, `ownerUserId`, `op`, `row`, `queuedAt`); no plaintext item fields are stored in the queue (`src/storage/indexedDb.ts`, `src/store/vaultStore.ts`).
  - `sync_state`: Per-user high-water marks (`lastSyncedRevision`, `highestSeenRevision`, `highestSeenEnvelopeVersion`, `highestSeenRecoveryVersion`) plus local `__device__` UUID (`deviceId`) (`src/storage/indexedDb.ts`).
  - `audit_events` and `preferences`: Local tamper-evident hash-chained audit logs and UI/generator/auto-lock preferences (`src/storage/indexedDb.ts`, `src/store/vaultStore.ts`). These two stores are **local-only** and do **not** sync to Supabase.
- **Cross-Tab Serialization & Rotation Safety:**
  - All IndexedDB writes and cloud sync operations share `storageManager.withVaultWriteLock(vaultId, ...)` using `navigator.locks.request('vaultforge_write_' + vaultId, ...)` when supported, with an in-process mutex queue fallback (`src/storage/indexedDb.ts`).
  - Every write (`saveRecordsAtomic`, `deleteEncryptedRecordAtomic`, `rotateMasterPasswordAtomic`, `saveMigratedPrimaryAtomic`, `saveMigratedRecoveryAtomic`) executes inside a single IndexedDB `readwrite` transaction (with zero external `await`s) verifying `meta.saltHex === expectedSaltHex` (`src/storage/indexedDb.ts`).
  - Immediately after Master Password rotation, `broadcastForceLock` notifies other open tabs via `BroadcastChannel` (`vaultforge_sync`) with a `localStorage` `storage` event fallback so stale tabs wipe in-memory DEKs (`src/utils/crossTabSync.ts`, `src/store/vaultStore.ts`).

---

## 3. Cloud Sync Architecture (`src/services/cloudSyncService.ts`, `supabase/migrations/001_zero_knowledge_vault_sync.sql`)

### Supabase Identity vs. Local Decryption Boundary
- Supabase Auth (`src/lib/supabase.ts`, `src/store/vaultStore.ts`) supports Email/Password and Google OAuth (`signInWithOAuth({ provider: 'google' })`) for **cloud identity verification only**.
- Google OAuth or Email login never unlocks or decrypts the local vault; unlocking still requires the user's Master Password or Emergency Recovery Key inside the Web Worker (`src/store/vaultStore.ts`, `src/pages/UnlockVault.tsx`).
- During interactive Email Sign-Up / Sign-In and vault creation / Master Password rotation, `EphemeralPasswordGuard` (`src/utils/passwordSeparation.ts`) holds a transient in-memory SHA-256 digest of the cloud password, blocks an identical Master Password, and wipes the digest immediately after comparison.

### Data Never Sent to Supabase (`src/services/cloudSyncService.ts`, `src/store/vaultStore.ts`)
- Plaintext Master Password, raw Recovery Key (`recoveryKeyHex`), derived KEKs, unwrapped DEK, plaintext credential fields, and `ephemeralPasswordGuard` digests never leave the client (`src/crypto/engine.ts`, `src/services/cloudSyncService.ts`).
- Server storage (`public.user_vaults` in `supabase/migrations/001_zero_knowledge_vault_sync.sql`) stores one atomic row per `user_id` containing only public KDF metadata (`vault_id`, `salt_hex`, `kdf_params`), AEAD-wrapped DEKs (`primary_wrapped_dek`, `recovery_wrapped_dek`), monotonic counters (`envelope_version`, `recovery_version`, `revision`, `schema_version`), `nonce`, and a capped `5242880`-byte (`5 MiB`) `ciphertext` blob (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
- Cloud payload AEAD AAD (`buildCloudPayloadAad` in `src/crypto/kdfFloor.ts`) binds `userId`, `vaultId`, `revision`, `envelopeVersion`, and `schemaVersion`.

### Row Level Security, MFA (AAL1/AAL2) & CAS RPC (`supabase/migrations/001_zero_knowledge_vault_sync.sql`, `src/services/cloudSyncService.ts`)
- **Table Grants & RLS:** Privileges on `public.user_vaults` are revoked from `PUBLIC, anon` and granted only to `authenticated`, with `FORCE ROW LEVEL SECURITY` enabled (`supabase/migrations/001_zero_knowledge_vault_sync.sql`). Permissive policies enforce `(SELECT auth.uid()) = user_id` for `SELECT`, `INSERT`, `UPDATE`, `DELETE`.
- **MFA Helper & Restrictive Policy:** Because `authenticated` cannot query `auth.mfa_factors` directly, `private.mfa_aal_satisfied()` (`LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''`) verifies `(SELECT auth.uid()) IS NOT NULL` AND either zero verified factors exist in `auth.mfa_factors` OR `(SELECT auth.jwt()->>'aal') = 'aal2'`. A restrictive policy `user_vaults_require_mfa_aal2` enforces this on `ALL` operations (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
- **Compare-and-Swap RPC (`public.push_vault_revision`):** Runs as `SECURITY INVOKER` (`SET search_path = ''`):
  - Returns `'mfa_required'` immediately if `private.mfa_aal_satisfied()` is false or if `insufficient_privilege` is raised (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
  - For `p_expected_revision = 0`: inserts `revision = 1` (catches `unique_violation` -> `'conflict'`).
  - For `p_expected_revision > 0`: atomically increments `revision` only when `revision = p_expected_revision`, primary envelope fields (`vault_id`, `salt_hex`, `kdf_params`, `primary_wrapped_dek`) are unchanged unless `p_envelope_version > envelope_version`, and `recovery_wrapped_dek` is unchanged unless `p_recovery_version > recovery_version` (otherwise `IF NOT FOUND` -> `'conflict'`) (`supabase/migrations/001_zero_knowledge_vault_sync.sql`).
- **Silent 0-Row RLS Guards (`src/services/cloudSyncService.ts`, `src/store/vaultStore.ts`):**
  - Before any cloud `SELECT` (`fetchCloudVaultRow`) or `DELETE` (`deleteCloudVaultRow`), the client calls `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` (`checkAal2Satisfied()`).
  - If `SELECT` returns `null` or `DELETE ... .select('user_id')` returns `[]`, the client re-checks AAL so an AAL1 RLS filter transitions cleanly to `syncStatus = 'mfa_required'` (never `'deleted_remotely'`, never `'conflict'`, and never wiping local data). A missing row is classified as `'deleted_remotely'` or `'not_found'` only after AAL2 (or zero verified factors) is confirmed (`src/services/cloudSyncService.ts`, `src/store/vaultStore.ts`).
- **Unlocked-Only Sync & Merge (`src/store/vaultStore.ts`, `src/utils/syncMerge.ts`):**
  - Sync payload sealing/pushing executes only while `isUnlocked === true`. If locked with queued edits, `syncStatus` shows `'pending, unlock to sync'` until unlocked, or resumes automatically upon `verifyMfaChallenge` when unlocked (`src/store/vaultStore.ts`).
  - Conflicting edits on equal record `version` across different `deviceId`s resolve deterministically by `deviceId` and preserve the losing item as a separate `(Conflict Copy)` record (`src/utils/syncMerge.ts`).
  - First-sync conflicts where local and cloud hold distinct `vault_id`s enter `'conflict'` and present `Merge` (Dual-DEK merge in worker requiring cloud password/Recovery Key), `Keep Cloud`, or `Keep Local` (incrementing `envelope_version` and generating a fresh Recovery Key for `recovery_version + 1`) (`src/store/vaultStore.ts`, `src/components/auth/ConflictResolutionModal.tsx`).

---

## 4. Threat Model & Known Limits

- **No external security audit:** Neither the application code nor the SQL schema has been externally audited (`Needs confirmation`).
- **No password recovery (`src/pages/VaultCreation.tsx`, `src/pages/UnlockVault.tsx`, `src/pages/Settings.tsx`):** There is no server-side password reset. If a user loses **both** their Master Password and their 256-bit Emergency Recovery Key, the encrypted data cannot be decrypted or recovered.
- **Anti-rollback limitation on brand-new devices (`src/services/cloudSyncService.ts`, `src/storage/indexedDb.ts`):** High-water marks (`highestSeenRevision`, `highestSeenEnvelopeVersion`, `highestSeenRecoveryVersion`) detect rollback attempts on established devices, but a brand-new device with no local IndexedDB `sync_state` has no prior baseline to detect a rollback presented on initial sync.
- **90-day tombstone purge caveat (`src/utils/syncMerge.ts`):** Deleted items (`isDeleted: true`, `deletedAt`) are synced as tombstones and purged after `TOMBSTONE_PURGE_DAYS = 90` during compaction. If an offline device reconnects more than 90 days after a delete was compacted elsewhere, stale items without tombstones may reappear.
- **TOTP MFA lockout scope (`src/pages/Settings.tsx`, `src/components/auth/CloudAuthPanel.tsx`):** Supabase TOTP does not provide built-in backup recovery codes, so VaultForge supports enrolling a second backup authenticator. Losing all enrolled authenticators locks access to the **cloud account and cloud sync**, not the locally stored encrypted vault (which stays unlockable offline via Master Password or Recovery Key).
- **Clipboard auto-clear is best-effort (`src/utils/clipboardManager.ts`):** Browsers commonly block `navigator.clipboard.writeText('')` if the tab loses focus or visibility; VaultForge flags a pending clear and retries on the next `window` `focus` or `document` `visibilitychange` event, and does not erase OS-level clipboard history managers.
- **Browser runtime memory caveats (`src/crypto/bridge.ts`, `src/crypto/engine.ts`):** While worker `Uint8Array` buffers are scrubbed with `sodium.memzero()`, JavaScript strings (such as decrypted credential fields rendered in React/Zustand while unlocked or passwords passed over `postMessage`) remain subject to browser GC timing. Supabase Auth session JWTs reside in browser storage and depend on strict CSP headers (`vercel.json`).
- **Free-tier Supabase rate limits:** Auth confirmation emails, MFA verifications, and session refreshes are subject to Supabase project quotas (HTTP `429` handling is implemented in `src/store/vaultStore.ts`).

---

## 5. Navigation & State Structure

- **Routing (`src/App.tsx`, `src/components/layout/Sidebar.tsx`, `src/components/layout/AppShell.tsx`, `src/components/layout/Navbar.tsx`):**
  - Routes managed by `currentTab` state in `src/App.tsx`: `'landing'`, `'create'`, `'unlock'`, `'vault'` (aliases `'dashboard'` and `'favorites'`), `'generator'`, `'health'`, `'backup'`, `'settings'`.
  - Protected workspace tabs (`'vault'`, `'health'`, `'backup'`) redirect through `'unlock'` while preserving `intendedTabAfterUnlock` so unlocking advances directly to the requested view (`src/App.tsx`, `src/pages/UnlockVault.tsx`).
  - Returning from OAuth redirects (`?code=` / `#access_token=` / `#error_description=`) while on `'landing'` automatically advances authenticated users into `'unlock'` or `'vault'` (`src/App.tsx`).
  - `LandingPage.tsx` uses no AppShell navbar/sidebar and preserves separate styling boundaries (`src/components/layout/AppShell.tsx`).
- **Central State (`src/store/vaultStore.ts`):** Single Zustand store coordinating local vaults (`availableVaults`, `activeVault`, `isUnlocked`, `records`, `categories`, `analytics`, `auditEvents`, `preferences`), inactivity countdown + Panic Lock (`Ctrl+Shift+L` in `src/components/layout/AppShell.tsx`), Supabase Auth & MFA state (`cloudUser`, `aalState`, `mfaFactors`), and sync state (`syncStatus`, `pendingCloudEnvelope`, `pendingConflictCloudRow`, `accountMismatchVaultId`, `deviceId`).
- **UI Views:**
  - `src/pages/VaultCreation.tsx`: 3-step empty-start creation wizard (`Vault Identity` -> `Master Password` -> `Emergency Recovery Key`) enforcing `ephemeralPasswordGuard` cloud-password separation.
  - `src/pages/UnlockVault.tsx`: Two-step screen displaying optional Cloud Sign-In / Google OAuth + AAL2 status above local or new-device cloud Master Password / Recovery Key unlock.
  - `src/pages/Vault.tsx`: Unified workspace with list/grid views, favorites, trash, encrypted custom categories, custom key-value fields, and best-effort clipboard clear timers.
  - `src/pages/PasswordGenerator.tsx`: Unbiased CSPRNG password, passphrase, and PIN studio with one-click save to unlocked vault.
  - `src/pages/PasswordHealth.tsx`: Live local analysis (weak, reused, and 180+ day unchanged logins) via `src/utils/securityAnalysis.ts`, plus strictly opt-in, manual-trigger HIBP k-Anonymity breach checking (`https://api.pwnedpasswords.com/range/<5-CHAR-PREFIX>`, `Add-Padding: true` only, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`) via `src/services/breachCheckService.ts` and `src/crypto/engine.ts` (`BREACH_COMPUTE_PREFIX` / `BREACH_MATCH_RANGE` keeping full SHA-1 hashes and 35-char suffixes inside the worker, ignoring `count === 0` padding lines, capped at `25` unique prefixes per run with concurrency `2`, `80–220 ms` CSPRNG jitter, HTTP `429` backoff, offline no-op, ephemeral `5`-minute memory TTL cache cleared on lock/sign-out, `AbortController` cancellation, never written to IndexedDB records or synced to Supabase).
  - `src/pages/BackupRestore.tsx`: Hardened encrypted `.vfvault` (`v1.0` / `v1.1`) export and worker-isolated import (`src/crypto/backupValidation.ts`, `src/crypto/engine.ts`, `src/storage/indexedDb.ts`, `src/store/vaultStore.ts`). Enforces pre-parse/pre-KDF limits (`10 MiB`, depth `16`, `5,000` items, Argon2id floor + `20` opslimit / `256 MiB` memlimit / `8` parallelism ceiling), rejects `__proto__`/`constructor` keys, allowlists metadata/record fields (stripping legacy auth fields), aborts atomically on parse/bounds/crypto failure while counting post-decryption malformed items as `invalid`, skips tombstones (`isDeleted` / `deleted`), matches/creates categories by name with `categoryId` remapping, deduplicates inside the worker (against existing vault items and within the backup) without overwriting, and commits atomically under `storageManager.executeUnderVaultWriteLock` (`{ imported, skipped, invalid }`). Plaintext CSV export (`buildPlaintextCsv` / `escapeCsvCell` in `src/crypto/backupValidation.ts`) escapes formula-injection prefixes (`=`, `+`, `-`, `@`, leading tabs/CR) after explicit warning confirmation. *(CSV import is **Not implemented**.)*
  - `src/pages/Settings.tsx`: Always-visible cards for Cloud Sync / Google OAuth, TOTP 2FA enrollment/unenroll (AAL2-gated), Master Password rotation, auto-lock/clipboard/accent preferences, Security Audit Trail (`auditEvents`), and separate Cloud/Local/Vault deletion controls.
  - `src/components/auth/CloudAuthPanel.tsx` & `src/components/auth/ConflictResolutionModal.tsx`: Modals for Email/Google Auth, email-confirmation resend, AAL2 TOTP step-up challenge, dual-DEK first-sync conflict resolution, and remote-deletion handling.
