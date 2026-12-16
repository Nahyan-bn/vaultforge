import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import sodium from 'libsodium-wrappers-sumo';
import compatFixture from './fixtures/pre_phase2_compat.json';
import { useVaultStore } from '../store/vaultStore';
import {
  storageManager,
  type EncryptedRecordRow,
  type VaultMetadata
} from '../storage/indexedDb';
import { cryptoBridge } from '../crypto/bridge';
import { setSupabaseClientForTests } from '../lib/supabase';
import { ephemeralPasswordGuard } from '../utils/passwordSeparation';
import { mergeVaultRecords } from '../utils/syncMerge';
import { SyncRetryScheduler } from '../services/cloudSyncService';
import type { CloudVaultRow } from '../crypto/types';
import type { LoginCredential } from '../types/vault';

const TEST_KDF = { opslimit: 2, memlimit: 19 * 1024 * 1024, algorithm: 2 };
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

interface MockSupabaseState {
  currentUserId: string | null;
  currentEmail: string | null;
  session: any | null;
  aalLevel: 'aal1' | 'aal2';
  factors: Array<{
    id: string;
    friendly_name: string;
    factor_type: 'totp';
    status: 'verified' | 'unverified';
    secret: string;
  }>;
  vaultRows: Map<string, CloudVaultRow>;
  rpcCalls: Array<Record<string, any>>;
  refreshSessionCalls: number;
  signupRequiresConfirmation: boolean;
  rateLimitResend: boolean;
  transientRpcError: string | null;
  oauthCalls: Array<{ provider: string; options?: any }>;
  authListeners: Array<(event: string, session: any) => void>;
}

function createMockSupabase(initial?: Partial<MockSupabaseState>) {
  const state: MockSupabaseState = {
    currentUserId: null,
    currentEmail: null,
    session: null,
    aalLevel: 'aal1',
    factors: [],
    vaultRows: new Map<string, CloudVaultRow>(),
    rpcCalls: [],
    refreshSessionCalls: 0,
    signupRequiresConfirmation: false,
    rateLimitResend: false,
    transientRpcError: null,
    oauthCalls: [],
    authListeners: [],
    ...initial
  };

  if (state.currentUserId && !state.session) {
    state.session = {
      access_token: 'mock-jwt',
      user: { id: state.currentUserId, email: state.currentEmail || 'user@example.com' }
    };
  }

  const mfaSatisfied = () => {
    const hasVerified = state.factors.some((f) => f.status === 'verified');
    return !hasVerified || state.aalLevel === 'aal2';
  };

  const client: any = {
    __state: state,
    auth: {
      async getSession() {
        return { data: { session: state.session }, error: null };
      },
      onAuthStateChange(cb: (event: string, session: any) => void) {
        state.authListeners.push(cb);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                state.authListeners = state.authListeners.filter((l) => l !== cb);
              }
            }
          }
        };
      },
      async signUp({ email }: { email: string; password: string }) {
        const uid = USER_A;
        if (state.signupRequiresConfirmation) {
          return {
            data: { user: { id: uid, email }, session: null },
            error: null
          };
        }
        state.currentUserId = uid;
        state.currentEmail = email;
        state.session = { access_token: 'mock-jwt', user: { id: uid, email } };
        return { data: { user: state.session.user, session: state.session }, error: null };
      },
      async resend() {
        if (state.rateLimitResend) {
          return {
            data: {},
            error: { status: 429, message: 'Email rate limit exceeded' }
          };
        }
        return { data: {}, error: null };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        const uid = state.currentUserId || USER_A;
        state.currentUserId = uid;
        state.currentEmail = email;
        state.session = { access_token: 'mock-jwt', user: { id: uid, email } };
        return { data: { user: state.session.user, session: state.session }, error: null };
      },
      async signInWithOAuth(args: any) {
        state.oauthCalls.push(args);
        return { data: { url: 'https://accounts.google.com/mock' }, error: null };
      },
      async signOut() {
        state.session = null;
        state.currentUserId = null;
        return { error: null };
      },
      async refreshSession() {
        state.refreshSessionCalls += 1;
        return { data: { session: state.session }, error: null };
      },
      mfa: {
        async getAuthenticatorAssuranceLevel() {
          const hasVerified = state.factors.some((f) => f.status === 'verified');
          return {
            data: {
              currentLevel: state.aalLevel,
              nextLevel: hasVerified ? 'aal2' : 'aal1'
            },
            error: null
          };
        },
        async listFactors() {
          return {
            data: {
              totp: state.factors.filter((f) => f.status === 'verified'),
              all: state.factors
            },
            error: null
          };
        },
        async enroll({ friendlyName }: { factorType: 'totp'; friendlyName: string }) {
          const id = `fac_${state.factors.length + 1}`;
          const secret = 'JBSWY3DPEHPK3PXP';
          state.factors.push({
            id,
            friendly_name: friendlyName,
            factor_type: 'totp',
            status: 'unverified',
            secret
          });
          return {
            data: {
              id,
              totp: {
                qr_code: 'data:image/svg+xml;utf8,<svg></svg>',
                secret,
                uri: `otpauth://totp/VaultForge?secret=${secret}`
              }
            },
            error: null
          };
        },
        async challenge({ factorId }: { factorId: string }) {
          return { data: { id: `chal_${factorId}` }, error: null };
        },
        async verify({ factorId, code }: { factorId: string; code: string }) {
          if (code !== '123456') {
            return { data: null, error: { message: 'Invalid TOTP code' } };
          }
          const target = state.factors.find((f) => f.id === factorId);
          if (target) target.status = 'verified';
          state.aalLevel = 'aal2';
          return { data: { verified: true }, error: null };
        },
        async unenroll({ factorId }: { factorId: string }) {
          if (state.aalLevel !== 'aal2') {
            return {
              data: null,
              error: { code: 'insufficient_aal', message: 'AAL2 required to unenroll MFA factor' }
            };
          }
          state.factors = state.factors.filter((f) => f.id !== factorId);
          return { data: { id: factorId }, error: null };
        }
      }
    },
    from(table: string) {
      if (table !== 'user_vaults') throw new Error(`Unknown table ${table}`);
      return {
        select() {
          return {
            eq(_col: string, uid: string) {
              return {
                async maybeSingle() {
                  if (!state.currentUserId || state.currentUserId !== uid) {
                    return { data: null, error: null };
                  }
                  if (!mfaSatisfied()) {
                    return { data: null, error: { message: 'AAL2 MFA policy blocked read' } };
                  }
                  const row = state.vaultRows.get(uid) || null;
                  return { data: row ? structuredClone(row) : null, error: null };
                }
              };
            }
          };
        },
        delete() {
          return {
            eq(_col: string, uid: string) {
              return {
                async select() {
                  if (!mfaSatisfied()) {
                    // Simulate RLS silently filtering 0 rows at aal1
                    return { data: [], error: null };
                  }
                  if (state.currentUserId !== uid) {
                    return { data: [], error: { code: '42501', message: 'RLS denied cross-user delete' } };
                  }
                  const existed = state.vaultRows.delete(uid);
                  return { data: existed ? [{ user_id: uid }] : [], error: null };
                }
              };
            }
          };
        }
      };
    },
    async rpc(fnName: string, args: Record<string, any>) {
      if (fnName !== 'push_vault_revision') {
        return { data: null, error: { message: `Unknown rpc ${fnName}` } };
      }
      state.rpcCalls.push(structuredClone(args));
      if (state.transientRpcError) {
        return { data: null, error: { message: state.transientRpcError } };
      }
      if (!state.currentUserId) {
        return { data: { status: 'unauthorized' }, error: null };
      }
      if (!mfaSatisfied()) {
        return { data: null, error: { message: 'AAL2 MFA policy blocked push_vault_revision' } };
      }
      const uid = state.currentUserId;
      const existing = state.vaultRows.get(uid);
      const expected = args.p_expected_revision;

      if (expected === 0) {
        if (existing) {
          return { data: { status: 'conflict' }, error: null };
        }
        const inserted: CloudVaultRow = {
          user_id: uid,
          vault_id: args.p_vault_id,
          primary_wrapped_dek: structuredClone(args.p_primary_wrapped_dek),
          recovery_wrapped_dek: structuredClone(args.p_recovery_wrapped_dek),
          salt_hex: args.p_salt_hex,
          kdf_params: structuredClone(args.p_kdf_params),
          envelope_version: args.p_envelope_version,
          recovery_version: args.p_recovery_version,
          revision: 1,
          schema_version: args.p_schema_version,
          ciphertext: args.p_ciphertext,
          nonce: args.p_nonce,
          updated_at: new Date().toISOString()
        };
        state.vaultRows.set(uid, inserted);
        return {
          data: {
            status: 'ok',
            revision: 1,
            envelope_version: inserted.envelope_version,
            recovery_version: inserted.recovery_version
          },
          error: null
        };
      }

      if (!existing || existing.revision !== expected) {
        return { data: { status: 'conflict' }, error: null };
      }

      const envValid =
        args.p_envelope_version > existing.envelope_version ||
        (args.p_envelope_version === existing.envelope_version &&
          args.p_vault_id === existing.vault_id &&
          args.p_salt_hex === existing.salt_hex &&
          JSON.stringify(args.p_kdf_params) === JSON.stringify(existing.kdf_params) &&
          JSON.stringify(args.p_primary_wrapped_dek) ===
            JSON.stringify(existing.primary_wrapped_dek));

      const recValid =
        args.p_recovery_version > existing.recovery_version ||
        (args.p_recovery_version === existing.recovery_version &&
          JSON.stringify(args.p_recovery_wrapped_dek) ===
            JSON.stringify(existing.recovery_wrapped_dek));

      if (!envValid || !recValid) {
        return { data: { status: 'conflict' }, error: null };
      }

      const updated: CloudVaultRow = {
        user_id: uid,
        vault_id: args.p_vault_id,
        primary_wrapped_dek: structuredClone(args.p_primary_wrapped_dek),
        recovery_wrapped_dek: structuredClone(args.p_recovery_wrapped_dek),
        salt_hex: args.p_salt_hex,
        kdf_params: structuredClone(args.p_kdf_params),
        envelope_version: args.p_envelope_version,
        recovery_version: args.p_recovery_version,
        revision: expected + 1,
        schema_version: args.p_schema_version,
        ciphertext: args.p_ciphertext,
        nonce: args.p_nonce,
        updated_at: new Date().toISOString()
      };
      state.vaultRows.set(uid, updated);
      return {
        data: {
          status: 'ok',
          revision: updated.revision,
          envelope_version: updated.envelope_version,
          recovery_version: updated.recovery_version
        },
        error: null
      };
    }
  };

  return client;
}

async function resetTestEnvironment() {
  ephemeralPasswordGuard.wipe();
  setSupabaseClientForTests(undefined);
  await useVaultStore.getState().lockVault();
  useVaultStore.setState({
    cloudUser: null,
    cloudSession: null,
    authPendingEmailConfirmation: null,
    authLoading: false,
    authError: null,
    mfaFactors: [],
    aalState: { currentLevel: null, nextLevel: null, needsAal2: false },
    syncStatus: 'offline',
    syncError: null,
    lastSyncedAt: null,
    lastSyncedRevision: 0,
    pendingCloudEnvelope: null,
    pendingConflictCloudRow: null,
    accountMismatchVaultId: null,
    availableVaults: []
  });

  await storageManager.resetConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('vaultforge_secure_store_v1');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('VAULTFORGE PHASE 3 — Zero-Knowledge Cloud Sync, AAL2 MFA & Isolation Suite', () => {
  beforeAll(async () => {
    await sodium.ready;
    await cryptoBridge.init();
  });

  beforeEach(async () => {
    await resetTestEnvironment();
  });

  afterEach(() => {
    setSupabaseClientForTests(undefined);
    if (typeof navigator !== 'undefined') {
      try {
        Object.defineProperty(globalThis.navigator, 'locks', {
          value: undefined,
          configurable: true
        });
      } catch {
        // Ignore non-configurable navigator environments
      }
    }
  });

  it(
    '1. Master Password change preserves Recovery Key (rewraps primary ONLY with independent AAD)',
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId, recoveryKeyHex } = await useVaultStore
        .getState()
        .createVault('Sync Vault', '#2F6BFF', 'InitialMaster!2026', TEST_KDF);

      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Vault Check',
        username: 'alice@example.com',
        password: 'OriginalSecret#Value1',
        website: 'https://vault.example.com',
        category: '',
        tags: [],
        notes: 'Must survive rotation',
        isFavorite: false,
        isDeleted: false
      });

      const metaBefore = (await storageManager.getVaultMetadata(vaultId))!;
      expect(metaBefore.envelopeVersion).toBe(1);
      expect(metaBefore.recoveryVersion).toBe(1);

      // Change Master Password
      const rotated = await useVaultStore
        .getState()
        .changeMasterPassword('InitialMaster!2026', 'RotatedMaster#2026', TEST_KDF);
      expect(rotated).toBe(true);

      const metaAfter = (await storageManager.getVaultMetadata(vaultId))!;
      expect(metaAfter.envelopeVersion).toBe(2);
      expect(metaAfter.saltHex).not.toBe(metaBefore.saltHex);
      expect(metaAfter.recoveryVersion).toBe(1);
      expect(metaAfter.recoveryWrappedDek).toEqual(metaBefore.recoveryWrappedDek);

      // Lock & unlock with ORIGINAL Recovery Key -> full decryption must succeed
      await useVaultStore.getState().lockVault();
      const recovered = await useVaultStore.getState().unlockWithRecoveryKey(vaultId, recoveryKeyHex);
      expect(recovered).toBe(true);
      expect(useVaultStore.getState().records).toHaveLength(1);
      expect((useVaultStore.getState().records[0] as LoginCredential).password).toBe(
        'OriginalSecret#Value1'
      );
    }
  );

  it(
    '2. Legacy Phase 2 primary unlock migration leaves recoveryWrappedDek untouched, and recovery unlock migrates recoveryWrappedDek independently',
    { timeout: 25000 },
    async () => {
      // Case A: Primary password unlock migrates primaryWrappedDek ONLY
      await storageManager.saveVaultMetadata(compatFixture.vaultMeta as unknown as VaultMetadata);
      await storageManager.saveRecordsAtomic(
        compatFixture.vaultMeta.id,
        compatFixture.vaultMeta.saltHex,
        compatFixture.encryptedRecords as unknown as EncryptedRecordRow[]
      );

      const okPwd = await useVaultStore
        .getState()
        .unlockVault(compatFixture.vaultMeta.id, compatFixture.credentials.masterPassword);
      expect(okPwd).toBe(true);
      expect(useVaultStore.getState().records).toHaveLength(3);

      const afterPrimaryMig = (await storageManager.getVaultMetadata(compatFixture.vaultMeta.id))!;
      expect(afterPrimaryMig.primaryWrappedDek.aadFormat).toBe('v3');
      expect(afterPrimaryMig.envelopeVersion).toBe(2);
      expect(afterPrimaryMig.kdfParams.memlimit).toBeGreaterThanOrEqual(19 * 1024 * 1024);
      // Recovery envelope untouched!
      expect(afterPrimaryMig.recoveryWrappedDek).toEqual(compatFixture.vaultMeta.recoveryWrappedDek);
      expect(afterPrimaryMig.recoveryVersion ?? 1).toBe(1);

      // Case B: Fresh load unlocked via Recovery Key migrates recoveryWrappedDek ONLY
      await resetTestEnvironment();
      await storageManager.saveVaultMetadata(compatFixture.vaultMeta as unknown as VaultMetadata);
      await storageManager.saveRecordsAtomic(
        compatFixture.vaultMeta.id,
        compatFixture.vaultMeta.saltHex,
        compatFixture.encryptedRecords as unknown as EncryptedRecordRow[]
      );

      const okRec = await useVaultStore
        .getState()
        .unlockWithRecoveryKey(
          compatFixture.vaultMeta.id,
          compatFixture.credentials.recoveryKeyHex
        );
      expect(okRec).toBe(true);
      expect(useVaultStore.getState().records).toHaveLength(3);

      const afterRecMig = (await storageManager.getVaultMetadata(compatFixture.vaultMeta.id))!;
      expect(afterRecMig.recoveryWrappedDek.aadFormat).toBe('v3');
      expect(afterRecMig.recoveryVersion).toBe(2);
      expect(afterRecMig.recoveryWrappedDek.recoveryKdfParams?.memlimit).toBeGreaterThanOrEqual(
        19 * 1024 * 1024
      );
      // Primary envelope untouched!
      expect(afterRecMig.primaryWrappedDek).toEqual(compatFixture.vaultMeta.primaryWrappedDek);
    }
  );

  it(
    '3. Wrapped-DEK AAD tampering, below-floor Argon2id params, payload AAD mismatch, and anti-rollback rejection',
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('Hardened Vault', '#2F6BFF', 'StrongPass!2026', TEST_KDF);

      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'AAD Item',
        username: 'aad@example.com',
        password: 'AadPassword#1234',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().syncWithCloud();

      const meta = (await storageManager.getVaultMetadata(vaultId))!;
      const cloudRow = mockSb.__state.vaultRows.get(USER_A)!;
      expect(cloudRow.revision).toBeGreaterThanOrEqual(1);

      // 3a. Tamper primary AAD fields (saltHex / kdfParams / envelopeVersion)
      await expect(
        cryptoBridge.unlockWithPassword(
          vaultId,
          meta.saltHex,
          { ...meta.kdfParams, opslimit: meta.kdfParams.opslimit + 1 },
          meta.primaryWrappedDek,
          'StrongPass!2026',
          [],
          { userId: USER_A, envelopeVersion: 1, isFromServer: true }
        )
      ).rejects.toThrow();

      await expect(
        cryptoBridge.unlockWithPassword(
          vaultId,
          meta.saltHex,
          meta.kdfParams,
          meta.primaryWrappedDek,
          'StrongPass!2026',
          [],
          { userId: USER_A, envelopeVersion: 99, isFromServer: true }
        )
      ).rejects.toThrow();

      // 3b. Below-floor Argon2id params from server (< 19 MiB) rejected BEFORE running KDF
      await expect(
        cryptoBridge.unlockWithPassword(
          vaultId,
          meta.saltHex,
          { opslimit: 2, memlimit: 16 * 1024 * 1024, algorithm: 2 },
          meta.primaryWrappedDek,
          'StrongPass!2026',
          [],
          { userId: USER_A, envelopeVersion: 1, isFromServer: true }
        )
      ).rejects.toThrow(/KDF_FLOOR_VIOLATION/);

      // 3c. Cloud payload AAD mismatch (tampered revision / userId) rejected by Poly1305
      await expect(
        cryptoBridge.openCloudPayload(
          cloudRow.vault_id,
          meta.saltHex,
          USER_A,
          cloudRow.revision + 5, // mismatched revision
          cloudRow.envelope_version,
          cloudRow.schema_version,
          cloudRow.ciphertext,
          cloudRow.nonce
        )
      ).rejects.toThrow();

      // 3d. Server rollback (revision lower than highestSeenRevision) rejected immediately
      mockSb.__state.vaultRows.set(USER_A, {
        ...cloudRow,
        revision: 1
      });
      await storageManager.saveSyncState({
        userId: USER_A,
        vaultId,
        lastSyncedRevision: 5,
        highestSeenRevision: 5,
        highestSeenEnvelopeVersion: 2,
        highestSeenRecoveryVersion: 1,
        lastSyncedAt: Date.now(),
        deviceId: 'dev_test'
      });

      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().syncStatus).toBe('error');
      expect(useVaultStore.getState().syncError).toMatch(/ROLLBACK_DETECTED/);
    }
  );

  it(
    '4. Unlocked-only sync, DEK-encrypted pending_sync_queue (zero plaintext), status transitions & backoff scheduler',
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('Offline Queue Vault', '#2F6BFF', 'QueueMaster!2026', TEST_KDF);

      // Simulate transient network failure so writes stay in encrypted queue
      mockSb.__state.transientRpcError = 'Network timeout';
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'SecretQueuedLogin',
        username: 'secretuser@example.com',
        password: 'SuperSecretQueuedPassword!99',
        website: 'https://secret.example.com',
        category: '',
        tags: [],
        notes: 'Sensitive queued note',
        isFavorite: false,
        isDeleted: false
      });

      // Verify raw IndexedDB pending_sync_queue contains NO plaintext
      const rawQueue = await storageManager.getPendingQueue(vaultId);
      expect(rawQueue.length).toBeGreaterThan(0);
      const serializedQueue = JSON.stringify(rawQueue);
      expect(serializedQueue).not.toContain('SecretQueuedLogin');
      expect(serializedQueue).not.toContain('secretuser@example.com');
      expect(serializedQueue).not.toContain('SuperSecretQueuedPassword!99');
      expect(serializedQueue).not.toContain('Sensitive queued note');

      // Lock vault while queue still has items -> status becomes 'pending, unlock to sync'
      await useVaultStore.getState().lockVault();
      expect(useVaultStore.getState().syncStatus).toBe('pending, unlock to sync');

      // Attempting syncWithCloud while locked MUST NOT push to Supabase RPC
      mockSb.__state.transientRpcError = null;
      const rpcCountBeforeLockedSync = mockSb.__state.rpcCalls.length;
      await useVaultStore.getState().syncWithCloud();
      expect(mockSb.__state.rpcCalls.length).toBe(rpcCountBeforeLockedSync);
      expect(useVaultStore.getState().syncStatus).toBe('pending, unlock to sync');

      // Unlock vault -> automatically seals and pushes queued edits cleanly!
      const unlocked = await useVaultStore.getState().unlockVault(vaultId, 'QueueMaster!2026');
      expect(unlocked).toBe(true);
      expect(mockSb.__state.rpcCalls.length).toBeGreaterThan(rpcCountBeforeLockedSync);
      expect(useVaultStore.getState().syncStatus).toBe('synced');
      expect(await storageManager.getPendingQueue(vaultId)).toHaveLength(0);

      // Verify capped exponential backoff delays
      const scheduler = new SyncRetryScheduler();
      expect(scheduler.getNextDelayMs()).toBe(2000);
      expect(scheduler.getNextDelayMs()).toBe(4000);
      expect(scheduler.getNextDelayMs()).toBe(8000);
      scheduler.reset();
      expect(scheduler.getNextDelayMs()).toBe(2000);
    }
  );

  it(
    '5. Lossless equal-version conflict copy preservation, 90-day tombstone purge, remote deletion detection & navigator.locks serialization',
    { timeout: 25000 },
    async () => {
      // 5a. Equal-version across different devices produces Conflict Copy + 90-day tombstone purge
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const localRecs: LoginCredential[] = [
        {
          id: 'rec_shared',
          vaultId: 'v1',
          type: 'login',
          title: 'Prod DB',
          username: 'admin',
          password: 'DeviceA-Password!',
          website: '',
          category: '',
          tags: [],
          notes: '',
          isFavorite: false,
          isDeleted: false,
          version: 2,
          deviceId: 'device_A',
          createdAt: now - 10000,
          updatedAt: now
        },
        {
          id: 'rec_old_tombstone',
          vaultId: 'v1',
          type: 'login',
          title: 'Expired Deleted Item',
          username: 'old',
          password: 'x',
          website: '',
          category: '',
          tags: [],
          notes: '',
          isFavorite: false,
          isDeleted: true,
          deletedAt: now - 95 * dayMs, // > 90 days ago -> purged
          version: 2,
          deviceId: 'device_A',
          createdAt: now - 100 * dayMs,
          updatedAt: now - 95 * dayMs
        }
      ];

      const remoteRecs: LoginCredential[] = [
        {
          id: 'rec_shared',
          vaultId: 'v1',
          type: 'login',
          title: 'Prod DB',
          username: 'admin',
          password: 'DeviceB-Password!',
          website: '',
          category: '',
          tags: [],
          notes: '',
          isFavorite: false,
          isDeleted: false,
          version: 2,
          deviceId: 'device_B', // > device_A lexicographically
          createdAt: now - 10000,
          updatedAt: now
        }
      ];

      let copyCounter = 0;
      const merged = mergeVaultRecords(localRecs, remoteRecs, {
        targetVaultId: 'v1',
        currentDeviceId: 'device_A',
        generateId: () => `rec_copy_${++copyCounter}`,
        now,
        purgeOldTombstones: true
      });

      expect(merged.conflictCopyCount).toBe(1);
      // Old >90-day tombstone purged; active winner + Conflict Copy kept
      expect(merged.merged.find((r) => r.id === 'rec_old_tombstone')).toBeUndefined();
      const winner = merged.merged.find((r) => r.id === 'rec_shared') as LoginCredential;
      const conflictCopy = merged.merged.find((r) => r.isConflictCopy) as LoginCredential;
      expect(winner.password).toBe('DeviceB-Password!');
      expect(conflictCopy.password).toBe('DeviceA-Password!');
      expect(conflictCopy.title).toContain('Conflict Copy');

      // 5b. Remote deletion detection (no resurrection with expected_revision = 0!) & navigator.locks serialization
      let activeLockCount = 0;
      let maxConcurrentLocks = 0;
      let lockCalls = 0;
      Object.defineProperty(globalThis.navigator, 'locks', {
        configurable: true,
        value: {
          async request(_name: string, cb: () => Promise<any>) {
            lockCalls += 1;
            activeLockCount += 1;
            maxConcurrentLocks = Math.max(maxConcurrentLocks, activeLockCount);
            try {
              return await cb();
            } finally {
              activeLockCount -= 1;
            }
          }
        }
      });

      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      await useVaultStore.getState().createVault('Lock & Delete Vault', '#2F6BFF', 'LockPass!2026', TEST_KDF);
      await Promise.all([
        useVaultStore.getState().addRecord({
          type: 'login',
          title: 'Concurrent Item',
          username: 'u1',
          password: 'Password#1234',
          website: '',
          category: '',
          tags: [],
          notes: '',
          isFavorite: false,
          isDeleted: false
        }),
        useVaultStore.getState().syncWithCloud()
      ]);
      await useVaultStore.getState().syncWithCloud();

      expect(lockCalls).toBeGreaterThanOrEqual(2);
      expect(maxConcurrentLocks).toBe(1);
      expect(useVaultStore.getState().syncStatus).toBe('synced');

      // Delete cloud row directly on server -> syncWithCloud MUST set 'deleted_remotely' without auto-pushing!
      mockSb.__state.vaultRows.delete(USER_A);
      const rpcCountBeforeRemoteDelete = mockSb.__state.rpcCalls.length;
      await useVaultStore.getState().syncWithCloud();

      expect(useVaultStore.getState().syncStatus).toBe('deleted_remotely');
      expect(mockSb.__state.rpcCalls.length).toBe(rpcCountBeforeRemoteDelete);

      // Re-upload explicit choice restores cloud revision 1 cleanly
      await useVaultStore.getState().resolveRemoteDeletion('reupload_local');
      expect(useVaultStore.getState().syncStatus).toBe('synced');
      expect(mockSb.__state.vaultRows.get(USER_A)?.revision).toBe(1);
    }
  );

  it(
    '6. First-sync Dual-DEK Merge (re-sealing local under Cloud DEK) AND Keep Local atomic CAS overwrite',
    { timeout: 25000 },
    async () => {
      // Step 1: Create Cloud Vault on Mock Supabase (from another device)
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const cloudCreated = await useVaultStore
        .getState()
        .createVault('Cloud Vault', '#2F6BFF', 'CloudVaultPass!2026', TEST_KDF);
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Cloud Entry',
        username: 'cloud@example.com',
        password: 'CloudSecret#Value1',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().syncWithCloud();
      const savedCloudRow = structuredClone(mockSb.__state.vaultRows.get(USER_A)!);
      expect(savedCloudRow.vault_id).toBe(cloudCreated.vaultId);

      // Step 2: Wipe local DB to simulate separate local offline vault on Device B before signing in
      await useVaultStore.getState().signOut({ wipeLocal: true });
      const { vaultId: localVaultId } = await useVaultStore
        .getState()
        .createVault('Local Offline Vault', '#22E3FF', 'LocalVaultPass!2026', TEST_KDF);
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Local Entry',
        username: 'local@example.com',
        password: 'LocalSecret#Value2',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      // Sign back into Cloud -> sync hits dual-data conflict
      mockSb.__state.vaultRows.set(USER_A, structuredClone(savedCloudRow));
      await useVaultStore.getState().signInWithEmail('a@example.com', 'AccountPass!999');
      expect(useVaultStore.getState().syncStatus).toBe('conflict');
      expect(useVaultStore.getState().pendingConflictCloudRow?.vault_id).toBe(savedCloudRow.vault_id);

      // 6a. Dual-DEK Merge using Cloud Master Password -> re-seals under Cloud DEK!
      await useVaultStore.getState().resolveDualDataConflict('merge', {
        cloudPassword: 'CloudVaultPass!2026'
      });

      expect(useVaultStore.getState().syncStatus).toBe('synced');
      expect(useVaultStore.getState().activeVault?.id).toBe(savedCloudRow.vault_id);
      expect(useVaultStore.getState().records).toHaveLength(2);
      expect(mockSb.__state.vaultRows.get(USER_A)?.revision).toBe(savedCloudRow.revision + 1);

      // Verify merged vault unlocks cleanly with Cloud Master Password afterward
      await useVaultStore.getState().lockVault();
      const reopened = await useVaultStore
        .getState()
        .unlockVault(savedCloudRow.vault_id, 'CloudVaultPass!2026');
      expect(reopened).toBe(true);
      expect(useVaultStore.getState().records).toHaveLength(2);

      // 6b. Verify Keep Local fallback when cloud credentials aren't used
      await useVaultStore.getState().signOut({ wipeLocal: true });
      await useVaultStore
        .getState()
        .createVault('Replacement Local Vault', '#22C55E', 'KeepLocalPass!2026', TEST_KDF);
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Kept Local Item',
        username: 'kept@example.com',
        password: 'KeptSecret#Value3',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      const currentServerRow = mockSb.__state.vaultRows.get(USER_A)!;
      await useVaultStore.getState().signInWithEmail('a@example.com', 'AccountPass!999');
      expect(useVaultStore.getState().syncStatus).toBe('conflict');

      const keepLocalRes = await useVaultStore.getState().resolveDualDataConflict('keep_local', {
        localPassword: 'KeepLocalPass!2026',
        customKdfParams: TEST_KDF
      });
      expect(keepLocalRes.newRecoveryKeyHex).toHaveLength(64);
      const updatedServer = mockSb.__state.vaultRows.get(USER_A)!;
      expect(updatedServer.revision).toBe(currentServerRow.revision + 1);
      expect(updatedServer.envelope_version).toBe(currentServerRow.envelope_version + 1);
      expect(updatedServer.recovery_version).toBe(currentServerRow.recovery_version + 1);

      // Verify new Recovery Key from Keep Local unlocks cleanly
      await useVaultStore.getState().lockVault();
      const recUnlocked = await useVaultStore
        .getState()
        .unlockWithRecoveryKey(updatedServer.vault_id, keepLocalRes.newRecoveryKeyHex!);
      expect(recUnlocked).toBe(true);
      expect(useVaultStore.getState().records[0].title).toBe('Kept Local Item');
    }
  );

  it(
    '7. Cross-device salt_hex / envelope_version rotation force-locks active device & refuses old password',
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('MultiDevice Vault', '#2F6BFF', 'OldDevicePass!2026', TEST_KDF);

      const originalMeta = (await storageManager.getVaultMetadata(vaultId))!;
      const oldServerRow = mockSb.__state.vaultRows.get(USER_A)!;

      // Simulate Device A rotating Master Password in cloud (new salt + envelope_version = 2)
      const rotatedOnDeviceA = await cryptoBridge.rewrapDek(
        vaultId,
        originalMeta.saltHex,
        originalMeta.kdfParams,
        originalMeta.primaryWrappedDek,
        'OldDevicePass!2026',
        'NewDevicePass#2026',
        TEST_KDF,
        { userId: USER_A, currentEnvelopeVersion: 1 }
      );
      await cryptoBridge.commitSessionSalt(vaultId, originalMeta.saltHex, originalMeta.saltHex);

      mockSb.__state.vaultRows.set(USER_A, {
        ...oldServerRow,
        salt_hex: rotatedOnDeviceA.newSaltHex,
        kdf_params: rotatedOnDeviceA.newKdfParams,
        primary_wrapped_dek: rotatedOnDeviceA.newPrimaryWrappedDek,
        envelope_version: 2,
        revision: oldServerRow.revision + 1
      });

      // Device B syncs -> MUST force-lock immediately & update cached salt_hex!
      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().isUnlocked).toBe(false);
      expect(useVaultStore.getState().syncError).toMatch(/Master password was changed/i);

      // Old password now fails; new password unlocks cleanly!
      const oldTry = await useVaultStore.getState().unlockVault(vaultId, 'OldDevicePass!2026');
      expect(oldTry).toBe(false);

      const newTry = await useVaultStore.getState().unlockVault(vaultId, 'NewDevicePass#2026');
      expect(newTry).toBe(true);
    }
  );

  it(
    '8. Email confirmation pending + 429 rate-limit, Account Password == Master Password block + digest wipe, per-user isolation, sign-out DEK teardown, AAL2 TOTP gate, backup factor & AAL2-gated unenroll',
    { timeout: 25000 },
    async () => {
      // 8a. Signup requiring confirmation + HTTP 429 resend handling
      const mockSb = createMockSupabase({
        signupRequiresConfirmation: true,
        rateLimitResend: true
      });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const signupRes = await useVaultStore.getState().signUpWithEmail('new@example.com', 'CloudAccount!2026');
      expect(signupRes.needsEmailConfirmation).toBe(true);
      expect(useVaultStore.getState().authPendingEmailConfirmation).toBe('new@example.com');

      await expect(
        useVaultStore.getState().resendSignupConfirmation('new@example.com')
      ).rejects.toThrow(/Rate limit/i);

      // Account password == Master Password detection + immediate post-comparison digest wipe
      expect(ephemeralPasswordGuard.hasDigest()).toBe(true);
      expect(await ephemeralPasswordGuard.matchesAndWipe('CloudAccount!2026', true)).toBe(true);
      // Digest MUST be wiped immediately right after comparison!
      expect(ephemeralPasswordGuard.hasDigest()).toBe(false);

      // Sign in as User A -> create vault -> bind ownerUserId
      mockSb.__state.currentUserId = USER_A;
      await useVaultStore.getState().signInWithEmail('a@example.com', 'CloudAccount!2026');
      const { vaultId: vaultAId } = await useVaultStore
        .getState()
        .createVault('User A Vault', '#2F6BFF', 'UserAMaster!2026', TEST_KDF);

      // 8b. Enroll Primary & Backup TOTP Factors
      const fac1 = await useVaultStore.getState().enrollTotp('Primary Authenticator');
      expect(fac1.qrCode).toContain('data:image/svg+xml');
      await useVaultStore.getState().verifyTotpEnrollment(fac1.id, '123456');

      const fac2 = await useVaultStore.getState().enrollTotp('Backup Authenticator');
      await useVaultStore.getState().verifyTotpEnrollment(fac2.id, '123456');
      expect(useVaultStore.getState().mfaFactors.filter((f) => f.status === 'verified')).toHaveLength(2);

      // 8c. AAL2 gate blocks sync & unenroll when at AAL1
      mockSb.__state.aalLevel = 'aal1';
      await useVaultStore.getState().refreshMfaState();
      expect(useVaultStore.getState().aalState.needsAal2).toBe(true);

      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().syncStatus).toBe('mfa_required');

      await expect(useVaultStore.getState().unenrollTotp(fac2.id)).rejects.toThrow(/AAL2_REQUIRED/);
      const blockedDel = await useVaultStore.getState().deleteCloudVaultData();
      expect(blockedDel.status).toBe('mfa_required');
      expect(mockSb.__state.vaultRows.get(USER_A)).toBeDefined();

      // Step up to AAL2 -> unenroll succeeds & calls refreshSession()
      await useVaultStore.getState().verifyMfaChallenge(fac1.id, '123456');
      expect(useVaultStore.getState().aalState.needsAal2).toBe(false);

      const refreshesBefore = mockSb.__state.refreshSessionCalls;
      await useVaultStore.getState().unenrollTotp(fac2.id);
      expect(mockSb.__state.refreshSessionCalls).toBe(refreshesBefore + 1);
      expect(useVaultStore.getState().mfaFactors).toHaveLength(1);

      // 8d. Sign-out clears worker DEK & locks UI, while preserving encrypted local IndexedDB for offline unlock!
      await useVaultStore.getState().signOut({ wipeLocal: false });
      expect(useVaultStore.getState().isUnlocked).toBe(false);
      expect(useVaultStore.getState().cloudUser).toBeNull();
      expect(await storageManager.getVaultMetadata(vaultAId)).toBeDefined();

      // Offline unlock succeeds without cloud session
      const offlineOk = await useVaultStore.getState().unlockVault(vaultAId, 'UserAMaster!2026');
      expect(offlineOk).toBe(true);
      await useVaultStore.getState().lockVault();

      // 8e. Per-user_id account isolation: User B cannot see or unlock User A's local vault
      mockSb.__state.currentUserId = USER_B;
      mockSb.__state.aalLevel = 'aal2';
      mockSb.__state.factors = [];
      await useVaultStore.getState().signInWithEmail('b@example.com', 'UserBPass!2026');
      expect(useVaultStore.getState().availableVaults).toHaveLength(0);
      expect(useVaultStore.getState().accountMismatchVaultId).toBe(vaultAId);
      const crossAccess = await useVaultStore.getState().unlockVault(vaultAId, 'UserAMaster!2026');
      expect(crossAccess).toBe(false);
      expect(useVaultStore.getState().errorMessage).toMatch(/ACCOUNT_ISOLATION/);

      // 8f. User A can delete cloud vault data at AAL2
      mockSb.__state.currentUserId = USER_A;
      await useVaultStore.getState().signInWithEmail('a@example.com', 'CloudAccount!2026');
      expect(mockSb.__state.vaultRows.get(USER_A)).toBeDefined();
      await useVaultStore.getState().deleteCloudVaultData({ wipeLocal: false });
      expect(mockSb.__state.vaultRows.get(USER_A)).toBeUndefined();
      // Local vault kept because wipeLocal: false
      expect(await storageManager.getVaultMetadata(vaultAId)).toBeDefined();
    }
  );

  it(
    "9. 'mfa_required' never becomes 'conflict' or 'deleted_remotely', performs zero retries/merges, keeps queue intact, and guards empty SELECT at AAL1",
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      // Override select to simulate silent 0-row RLS filtering when at AAL1 even if error isn't thrown
      const origFrom = mockSb.from.bind(mockSb);
      mockSb.from = (table: string) => {
        const tbl = origFrom(table);
        return {
          ...tbl,
          select() {
            return {
              eq(_col: string, uid: string) {
                return {
                  async maybeSingle() {
                    const hasVerified = mockSb.__state.factors.some((f: any) => f.status === 'verified');
                    if (hasVerified && mockSb.__state.aalLevel !== 'aal2') {
                      // Empty 0-row result at AAL1 (silent RLS filter)
                      return { data: null, error: null };
                    }
                    const row = mockSb.__state.vaultRows.get(uid) || null;
                    return { data: row ? structuredClone(row) : null, error: null };
                  }
                };
              }
            };
          }
        };
      };

      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('MFA Sync Guard Vault', '#2F6BFF', 'MfaGuardPass!2026', TEST_KDF);

      // Sync baseline established (revision = 1)
      expect(useVaultStore.getState().syncStatus).toBe('synced');
      const syncBaseline = await storageManager.getSyncState(USER_A);
      expect(syncBaseline?.highestSeenRevision).toBe(1);

      // Enroll verified TOTP factor and drop session to AAL1
      const fac = await useVaultStore.getState().enrollTotp('Primary Authenticator');
      await useVaultStore.getState().verifyTotpEnrollment(fac.id, '123456');

      mockSb.__state.aalLevel = 'aal1';
      await useVaultStore.getState().refreshMfaState();

      // Enqueue an edit while AAL1 -> stays in pending_sync_queue, never pushed
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Queued While MFA Required',
        username: 'mfa@example.com',
        password: 'MfaSecret#Password1',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      const rpcCallsBefore = mockSb.__state.rpcCalls.length;
      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().syncStatus).toBe('mfa_required');
      expect(useVaultStore.getState().syncStatus).not.toBe('conflict');
      expect(useVaultStore.getState().syncStatus).not.toBe('deleted_remotely');
      expect(useVaultStore.getState().pendingConflictCloudRow).toBeNull();
      expect(mockSb.__state.rpcCalls.length).toBe(rpcCallsBefore);

      // Also test refreshCloudAccountState & fetchCloudVaultRow against mocked empty SELECT at AAL1
      // Bypassing cached aalState temporarily to force fetchCloudVaultRow's empty-SELECT AAL guard!
      useVaultStore.setState({
        aalState: { currentLevel: 'aal1', nextLevel: 'aal2', needsAal2: false }
      });
      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().syncStatus).toBe('mfa_required');
      expect(useVaultStore.getState().syncStatus).not.toBe('deleted_remotely');

      // Queue remains completely intact
      const queueAfter = await storageManager.getPendingQueue(vaultId);
      expect(queueAfter.length).toBeGreaterThan(0);

      // Simulate server RPC returning explicit { status: 'mfa_required' } directly on push
      const cloudRow = mockSb.__state.vaultRows.get(USER_A)!;
      const pushRes = await (async () => {
        const origRpc = mockSb.rpc;
        mockSb.rpc = async () => ({ data: { status: 'mfa_required' }, error: null });
        mockSb.__state.aalLevel = 'aal2';
        useVaultStore.setState({
          aalState: { currentLevel: 'aal2', nextLevel: 'aal2', needsAal2: false }
        });
        await useVaultStore.getState().syncWithCloud();
        const st = useVaultStore.getState().syncStatus;
        mockSb.rpc = origRpc;
        return st;
      })();
      expect(pushRes).toBe('mfa_required');
      expect(cloudRow.revision).toBe(1);
    }
  );

  it(
    "10. Blocked cloud DELETE returning [] at AAL1 returns 'mfa_required' (never wipes local), and [] at confirmed AAL2 returns 'not_found'",
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('Delete Guard Vault', '#2F6BFF', 'DeleteGuard!2026', TEST_KDF);

      // Enroll verified TOTP factor, then drop to AAL1
      const fac = await useVaultStore.getState().enrollTotp('Primary');
      await useVaultStore.getState().verifyTotpEnrollment(fac.id, '123456');
      mockSb.__state.aalLevel = 'aal1';
      await useVaultStore.getState().refreshMfaState();

      // Attempt DELETE with silent [] RLS filter at AAL1 -> MUST return 'mfa_required' and NOT delete cloud or local
      const aal1DeleteRes = await useVaultStore
        .getState()
        .deleteCloudVaultData({ wipeLocal: true });
      expect(aal1DeleteRes.status).toBe('mfa_required');
      expect(mockSb.__state.vaultRows.get(USER_A)).toBeDefined();
      expect(await storageManager.getVaultMetadata(vaultId)).toBeDefined();

      // Verify TOTP -> remove cloud row on server -> execute DELETE at confirmed AAL2 returning [] -> 'not_found'
      await useVaultStore.getState().verifyMfaChallenge(fac.id, '123456');
      mockSb.__state.vaultRows.delete(USER_A);

      const aal2NotFoundRes = await useVaultStore
        .getState()
        .deleteCloudVaultData({ wipeLocal: true });
      expect(aal2NotFoundRes.status).toBe('not_found');
      // Local vault MUST NOT be wiped on 'not_found' either!
      expect(await storageManager.getVaultMetadata(vaultId)).toBeDefined();
    }
  );

  it(
    "11. TOTP verify() calls refreshSession(), clears 'mfa_required', auto-resumes sync when unlocked, and shows 'pending, unlock to sync' when locked",
    { timeout: 25000 },
    async () => {
      const mockSb = createMockSupabase({ currentUserId: USER_A, currentEmail: 'a@example.com' });
      setSupabaseClientForTests(mockSb);
      await useVaultStore.getState().initCloudAuth();

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('MFA Resume Vault', '#2F6BFF', 'MfaResume!2026', TEST_KDF);

      const fac = await useVaultStore.getState().enrollTotp('Primary');
      await useVaultStore.getState().verifyTotpEnrollment(fac.id, '123456');

      // Case A: Unlocked vault with queued edit under 'mfa_required' -> verify() refreshes session and auto-pushes!
      mockSb.__state.aalLevel = 'aal1';
      await useVaultStore.getState().refreshMfaState();
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Auto Resume Item',
        username: 'resume@example.com',
        password: 'ResumeSecret#Value1',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().syncWithCloud();
      expect(useVaultStore.getState().syncStatus).toBe('mfa_required');
      expect((await storageManager.getPendingQueue(vaultId)).length).toBe(1);

      const refreshesBeforeA = mockSb.__state.refreshSessionCalls;
      await useVaultStore.getState().verifyMfaChallenge(fac.id, '123456');
      expect(mockSb.__state.refreshSessionCalls).toBe(refreshesBeforeA + 1);
      expect(useVaultStore.getState().syncStatus).toBe('synced');
      expect(await storageManager.getPendingQueue(vaultId)).toHaveLength(0);
      expect(mockSb.__state.vaultRows.get(USER_A)?.revision).toBe(2);

      // Case B: Locked vault with queued edit under 'mfa_required' -> verify() refreshes session, does NOT push, shows 'pending, unlock to sync'
      mockSb.__state.aalLevel = 'aal1';
      await useVaultStore.getState().refreshMfaState();
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Locked Queue After MFA',
        username: 'locked@example.com',
        password: 'LockedSecret#Value2',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().syncWithCloud();
      await useVaultStore.getState().lockVault();

      const rpcCallsBeforeVerifyLocked = mockSb.__state.rpcCalls.length;
      const refreshesBeforeB = mockSb.__state.refreshSessionCalls;
      await useVaultStore.getState().verifyMfaChallenge(fac.id, '123456');

      expect(mockSb.__state.refreshSessionCalls).toBe(refreshesBeforeB + 1);
      expect(mockSb.__state.rpcCalls.length).toBe(rpcCallsBeforeVerifyLocked);
      expect(useVaultStore.getState().syncStatus).toBe('pending, unlock to sync');

      // Finally unlock -> queued edit pushes to revision 3
      const ok = await useVaultStore.getState().unlockVault(vaultId, 'MfaResume!2026');
      expect(ok).toBe(true);
      expect(useVaultStore.getState().syncStatus).toBe('synced');
      expect(mockSb.__state.vaultRows.get(USER_A)?.revision).toBe(3);
    }
  );
});
