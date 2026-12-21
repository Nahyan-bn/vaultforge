# VaultForge User Guide (`v2-production`)

> **Important Notice:** VaultForge has **not** had an external security audit. There is **no password reset or server-side account recovery** for your Vault Master Password. Keep your 256-bit Emergency Recovery Key backed up offline.

---

## 1. Starting From Scratch (Empty Vault Onboarding)

VaultForge contains no demo accounts, no sample logins, and no prefilled vault names (`src/pages/VaultCreation.tsx`, `src/store/vaultStore.ts`).

### Creating Your Vault (`src/pages/VaultCreation.tsx`)
1. From the landing page (`src/pages/LandingPage.tsx`) or sidebar (`src/components/layout/Sidebar.tsx`), open **Create Vault** (`currentTab === 'create'` in `src/App.tsx`).
2. **Step 1 — Vault Identity:** Enter your own vault name (starts blank; empty names cannot advance) and choose an accent color, then press **Next: Master Password** (`src/pages/VaultCreation.tsx`).
3. **Step 2 — Master Password:** Enter and confirm a strong Master Password (minimum 8 characters; you can click **Generate Strong** to generate a 22-character CSPRNG password) (`src/pages/VaultCreation.tsx`).
   - If you signed into a Cloud Account in the same browser session, `ephemeralPasswordGuard` rejects choosing an identical Master Password (`src/pages/VaultCreation.tsx`, `src/utils/passwordSeparation.ts`). Never reuse your Cloud Account password as your Master Password.
   - Click **Next: Create Vault & Recovery Key** (`src/pages/VaultCreation.tsx`).
4. **Step 3 — Save Emergency Recovery Key:** Copy or download the one-time `.txt` file containing your 256-bit Recovery Key, check the confirmation box, and click **Next: Open Vault** (`src/pages/VaultCreation.tsx`).

New vaults start completely empty with **Add your first item** or **Import backup** (`src/pages/Vault.tsx`).

---

## 2. Unlocking Your Vault (`src/pages/UnlockVault.tsx`, `src/components/visuals/CyberLaptopHero.tsx`)

- **Master Password Unlock:** Select your vault (if more than one local vault exists) and enter your Master Password to derive the KEK inside the Web Worker (`unlockVault` in `src/store/vaultStore.ts`). After 3 consecutive failed attempts, client-side throttling applies exponential wait delays (`src/pages/UnlockVault.tsx`).
- **Emergency Recovery Key Unlock:** Switch to the **Recovery Key** tab and paste your 64-hex (with or without hyphens) Recovery Key (`unlockWithRecoveryKey` in `src/store/vaultStore.ts`).
- **Quick Search & Panic Lock:** Once unlocked, press `⌘K` / `Ctrl+K` for quick vault search (`src/components/layout/Navbar.tsx`) or `Ctrl+Shift+L` / **Panic Lock** to lock, zero worker keys, and attempt an immediate clipboard clear (`src/components/layout/AppShell.tsx`, `src/store/vaultStore.ts`).

---

## 3. Managing Items, Categories & Secrets (`src/pages/Vault.tsx`)

- **Supported Item Types:** `Login`, `Payment Card`, `Secure Note`, and `API Key` (`src/pages/Vault.tsx`, `src/types/vault.ts`).
- **Custom Key-Value Fields:** Add arbitrary key/value pairs (optionally marked sensitive for masking) on any item (`src/pages/Vault.tsx`).
- **Encrypted Categories:** Open **Categories** to create, rename, recolor, or delete custom categories (`addCategory`, `updateCategory`, `deleteCategory` in `src/store/vaultStore.ts`). Categories are stored as one encrypted record (`vf_categories_<vaultId>`). Deleting a category leaves its items intact and uncategorized (`src/store/vaultStore.ts`).
- **Favorites, Search & Trash:** Filter by favorites, item type, category, search query (matching title, username, category, or custom field label), or **Trash** (`showTrash`). Soft-deleted items stay in Trash as sync tombstones for up to 90 days unless permanently deleted (`src/pages/Vault.tsx`, `src/utils/syncMerge.ts`).
- **Clipboard Auto-Clear (Best-Effort):** Copying a secret starts a countdown timer (default `30` seconds, configurable `15s` / `30s` / `60s` in Settings) (`src/pages/Settings.tsx`, `src/utils/clipboardManager.ts`). If the browser blocks clearing while unfocused, VaultForge schedules a retry on the next `focus` or `visibilitychange` event (`src/utils/clipboardManager.ts`).

---

## 4. Password Generator & Password Health

- **Password Generator (`src/pages/PasswordGenerator.tsx`):**
  - Switch between **Random Password**, **Passphrase** (built-in 200-word list in `src/crypto/engine.ts`), and **Numeric PIN**.
  - All generators run inside the worker with `sodium.randombytes_uniform()` and Fisher-Yates shuffle (`src/crypto/engine.ts`).
  - Defaults (length and character classes) persist locally in IndexedDB preferences (`src/store/vaultStore.ts`, `src/storage/indexedDb.ts`).
  - When unlocked, **Save to Vault** seals the generated password directly as a login item (`src/pages/PasswordGenerator.tsx`).
- **Password Health (`src/pages/PasswordHealth.tsx`, `src/utils/securityAnalysis.ts`, `src/services/breachCheckService.ts`):**
  - Computes 100% locally from decrypted logins: detects **Weak / Short**, **Reused**, and **180+ Days Old** passwords (`passwordAgeThresholdDays = 180` using `passwordUpdatedAt`, falling back to `updatedAt`/`createdAt` for legacy items) (`src/utils/securityAnalysis.ts`, `src/store/vaultStore.ts`).
  - On non-password edits to a legacy login missing `passwordUpdatedAt`, VaultForge preserves age by backfilling `passwordUpdatedAt` from `updatedAt ?? createdAt`; only changing the password itself updates `passwordUpdatedAt` to `now` (`src/store/vaultStore.ts`).
  - **Opt-In Password Breach Check:** Disabled by default (`breachCheckOptIn: false` in local preferences only). Displays *"Sends a 5-character hash prefix to a third party, and your IP address is visible to them."* Checks only run manually when you click **Check now** (never automatically on unlock), compute SHA-1 and `count > 0` vs padding `count === 0` suffix matches strictly inside the worker (`src/crypto/engine.ts`), query `https://api.pwnedpasswords.com/range/<5-CHAR-PREFIX>` with `Add-Padding: true` (`25` unique prefixes max per batch, concurrency `2`, `80–220 ms` CSPRNG jitter, HTTP `429` retry backoff, offline no-op), and report `Not Checked`, `Checking`, `Clean`, `Breached`, or `Unavailable` (unknown—never shown as `Clean`). Changing an item's password automatically resets its status to `Not Checked`, and locking or signing out cancels in-flight checks and wipes the ephemeral 5-minute memory cache (`src/services/breachCheckService.ts`, `src/store/vaultStore.ts`).

---

## 5. Encrypted Backup & Import (`src/pages/BackupRestore.tsx`)

- **Export `.vfvault`:** Downloads an encrypted `.vfvault` JSON package (`version: '1.1'`) containing `vaultMeta` (including `vaultId`) and all DEK-encrypted rows (`exportBackupPackage` in `src/store/vaultStore.ts`).
- **Import `.vfvault`:** Select a `.vfvault` backup (`v1.0` or `v1.1`, up to `10 MiB` / `5,000` items) and enter the backup's **Backup Password** or **Recovery Key**. Pre-parse and pre-KDF bounds reject oversized files, deep JSON nesting (`> 16`), `__proto__`/`constructor` keys, unsupported versions, or out-of-range Argon2id parameters before KDF runs, while wrong passwords or corrupted ciphertexts abort cleanly with zero partial DB changes (`src/crypto/backupValidation.ts`, `src/storage/indexedDb.ts`).
  - **Worker Deduplication, Categories & Results:** All decryption, field allowlisting (stripping legacy auth fields), category name matching/creation (remapping `categoryId`), and content deduplication run inside the worker (`IMPORT_BACKUP` in `src/crypto/engine.ts`). Identical items (matching on `title`, `username`, `password`, `url`, `notes`, resolved `category`, and `customFields`, ignoring IDs, timestamps, `version`, and `deviceId`) are skipped both against your existing vault and within the backup without overwriting existing items. Soft-deleted tombstones (`isDeleted: true` / `deleted: true`) are skipped (`skipped`) and never counted as `invalid`, post-decryption bad-shape items are counted as `invalid` while valid items still import (`version = 1`, fresh `id`, current `deviceId`, preserved `passwordUpdatedAt`), and the summary reports `{ imported, skipped, invalid }`.
- **Plaintext CSV Export:** Requires confirming an explicit security warning checkbox before downloading an unencrypted CSV; cells starting with `=`, `+`, `-`, `@` (or leading tabs/carriage returns) are escaped with a leading `'` against formula injection (`buildPlaintextCsv` / `escapeCsvCell` in `src/crypto/backupValidation.ts`, `src/pages/BackupRestore.tsx`). *(CSV import is **Not implemented**.)*

---

## 6. Cloud Sync, Google Sign-In & TOTP 2FA

### Connecting Cloud Sync (`src/components/auth/CloudAuthPanel.tsx`, `src/pages/UnlockVault.tsx`, `src/pages/Settings.tsx`)
1. Open **Cloud Sign In** (Navbar / Sidebar / Unlock Step 1 / Settings). If `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` is missing in the deployed environment, the auth screen remains visible and reports the exact missing variable name(s) (`src/lib/supabase.ts`, `src/components/auth/CloudAuthPanel.tsx`).
2. Authenticate via **Continue with Google** or **Email & Password** (`Sign In` / `Create Account`).
   - On email sign-up with confirmation enabled, a confirmation-pending screen appears with **Resend confirmation email** and rate-limit (`429`) handling (`src/store/vaultStore.ts`, `src/components/auth/CloudAuthPanel.tsx`).
   - Returning from Google OAuth redirects into the app and routes off the landing screen automatically (`src/App.tsx`).
3. **Two-Step Model:** Cloud authentication verifies account identity only (`Step 1`); you must still unlock your vault locally with your Master Password or Recovery Key (`Step 2`) (`src/pages/UnlockVault.tsx`).
   - Signing out (`signOut`) wipes worker keys and locks the UI while keeping your encrypted local vault in IndexedDB for offline access (`src/store/vaultStore.ts`), unless you choose **Sign Out & Wipe Local Encrypted Data** (`src/components/auth/CloudAuthPanel.tsx`).

### Enrolling TOTP 2FA (`src/pages/Settings.tsx`)
1. Under **Two-Factor Authentication (TOTP 2FA)** in Settings, enter a label (e.g., `Primary Authenticator`) and click **Enroll TOTP Authenticator**.
2. Scan the QR SVG or copy the manual secret into your authenticator app, then verify with a 6-digit code (`enrollTotp`, `verifyTotpEnrollment` in `src/store/vaultStore.ts`).
3. Enroll a **Backup Authenticator** using the same flow—Supabase TOTP has no built-in recovery codes (`src/pages/Settings.tsx`).
4. Losing all authenticators locks **cloud account / sync access**, not your encrypted local vault (`src/pages/Settings.tsx`).
5. Removing a verified factor requires an **AAL2** session; if currently at `aal1`, Settings prompts for a 6-digit step-up challenge first and refreshes your session (`src/services/cloudSyncService.ts`, `src/pages/Settings.tsx`).

### Sync Statuses & Conflicts (`src/components/layout/Navbar.tsx`, `src/components/auth/ConflictResolutionModal.tsx`, `src/store/vaultStore.ts`)
- **`synced`**: Local and cloud revisions match.
- **`pending`**: Local encrypted changes are waiting to push (or backing off after a transient error).
- **`pending, unlock to sync`**: Vault locked while encrypted changes remain in `pending_sync_queue`; unlock to push automatically.
- **`mfa_required`**: Verified TOTP factor enrolled, session at `aal1`; enter your 6-digit TOTP code (`verifyMfaChallenge`) to refresh JWT assurance to `aal2` and resume sync (`src/store/vaultStore.ts`).
- **`conflict`**: Local and cloud hold separate `vault_id`s with no shared baseline (`ConflictResolutionModal.tsx`):
  - **Merge Both**: Requires unlocking the cloud vault (Master Password or Recovery Key) so the worker decrypts both vaults and re-seals merged records under the Cloud DEK, keeping equal-version divergences as `(Conflict Copy)` items (`src/crypto/engine.ts`, `src/utils/syncMerge.ts`).
  - **Keep Cloud**: Discards the conflicting local vault cache so you can unlock the cloud vault.
  - **Keep Local**: Requires confirming your local Master Password, increments `envelope_version` and `recovery_version` atomically, replaces the cloud vault, and displays a newly generated Recovery Key (`src/store/vaultStore.ts`, `src/components/auth/ConflictResolutionModal.tsx`).
- **`deleted_remotely`**: Cloud row is missing (`null`) despite a positive local sync baseline (`highestSeenRevision > 0`) after AAL2 is confirmed. VaultForge never silently re-uploads; choose **Re-upload Local Vault to Cloud** or **Wipe Local Vault Data** (`src/store/vaultStore.ts`, `src/components/auth/ConflictResolutionModal.tsx`).

---

## 7. Settings & Master Password Rotation (`src/pages/Settings.tsx`)

- **Change Master Password:** Requires verifying your **Current Master Password** inside the worker and checks against `ephemeralPasswordGuard`; rotates primary `salt_hex` and `envelopeVersion` atomically in IndexedDB without re-encrypting items or changing `recoveryWrappedDek`, broadcasts cross-tab lock (`src/utils/crossTabSync.ts`), and syncs if online & unlocked (`src/store/vaultStore.ts`).
- **Auto-Lock, Clipboard & Theme:** Configure inactivity lock (`5m` / `10m` / `15m` / `30m`), clipboard timer (`15s` / `30s` / `60s`), and workspace-scoped accent color (`src/components/layout/AppShell.tsx`, `src/pages/Settings.tsx`).
- **Data Deletion:** Separate confirmations exist for **Delete Cloud Vault** (requires typing `"DELETE CLOUD"` and AAL2 if MFA enabled, with an option to keep local encrypted vault offline), **Wipe Local Device**, and **Destroy Current Local Vault Only** (`src/pages/Settings.tsx`).
