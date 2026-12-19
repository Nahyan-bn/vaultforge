/**
 * VAULTFORGE — Master Vault & Zero-Knowledge Cloud Sync Store
 * Zero raw DEK/KEK material or plaintext account digests are ever stored or persisted.
 * All encryption, decryption, envelope wrapping, dual-DEK merges, and cloud sealing run inside the Web Worker.
 */

import { create } from 'zustand';
import { cryptoBridge } from '../crypto/bridge';
import { BackupAbortError, parseAndValidateBackupInput } from '../crypto/backupValidation';
import type { BackupPackage, CloudVaultRow, KdfParams } from '../crypto/types';
import { getSupabaseClient } from '../lib/supabase';
import {
  assertServerRowSafety,
  checkAal2Satisfied,
  deleteCloudVaultRow,
  enrollTotpFactor,
  fetchCloudVaultRow,
  getMfaStatus,
  pushCloudVaultRevision,
  SCHEMA_VERSION,
  serializeCloudVaultPlaintext,
  syncRetryScheduler,
  unenrollTotpFactor,
  verifyTotpFactor,
  type AalState,
  type DeleteCloudVaultResult,
  type MfaFactorSummary,
  type SyncStatus
} from '../services/cloudSyncService';
import {
  storageManager,
  DEFAULT_PREFERENCES,
  type VaultMetadata,
  type EncryptedRecordRow,
  type AuditEventRow,
  type VaultPreferences,
  type SyncStateRow
} from '../storage/indexedDb';
import {
  clearBreachPrefixCache,
  getRecordPasswordVersionTs,
  runBreachCheckBatch,
  type BreachStatus,
  type ItemBreachResult,
  type RunBreachBatchSummary
} from '../services/breachCheckService';
import type { DecryptedRecord, LoginCredential, NewRecordInput, VaultAnalytics, VaultCategory } from '../types/vault';
import { analyzeVaultHealth } from '../utils/securityAnalysis';
import { clearClipboardNow } from '../utils/clipboardManager';
import { broadcastForceLock, subscribeForceLock } from '../utils/crossTabSync';
import { ephemeralPasswordGuard } from '../utils/passwordSeparation';
import { mergeVaultCategories, mergeVaultRecords } from '../utils/syncMerge';

export interface CloudUserSummary {
  id: string;
  email?: string | null;
}

function generateCsprngId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const rotatingVaults = new Set<string>();
let inFlightSync: Promise<void> | null = null;
let activeBreachController: AbortController | null = null;
let activeBreachRunId = 0;

function abortAndClearBreachState(): void {
  activeBreachRunId += 1;
  if (activeBreachController) {
    activeBreachController.abort();
    activeBreachController = null;
  }
  clearBreachPrefixCache();
}

function assertNotRotating(vaultId: string) {
  if (rotatingVaults.has(vaultId) || storageManager.isVaultRotating(vaultId)) {
    throw new Error('ROTATION_IN_PROGRESS: Vault write blocked while master password rotation is in progress.');
  }
}

function isSecurityOrFatalSyncError(msg: string): boolean {
  return (
    msg.includes('ROLLBACK_DETECTED') ||
    msg.includes('KDF_FLOOR_VIOLATION') ||
    msg.includes('PAYLOAD_TOO_LARGE') ||
    msg.includes('AAL2_REQUIRED') ||
    msg.includes('MFA_REQUIRED') ||
    msg.includes('unauthorized')
  );
}

async function sealAllRecordsForStorage(
  vaultId: string,
  saltHex: string,
  records: DecryptedRecord[],
  categories: VaultCategory[]
): Promise<EncryptedRecordRow[]> {
  const rows: EncryptedRecordRow[] = [];
  for (const rec of records) {
    const { payload, digestHex } = await cryptoBridge.sealRecord(
      vaultId,
      saltHex,
      rec.id,
      JSON.stringify(rec)
    );
    rows.push({
      id: rec.id,
      vaultId,
      type: rec.type,
      encryptedPayload: payload,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      isDeleted: Boolean(rec.isDeleted),
      isFavorite: Boolean(rec.isFavorite ?? rec.favorite),
      category: rec.category || '',
      digestHex
    });
  }

  if (categories.length > 0) {
    const catId = `vf_categories_${vaultId}`;
    const now = Date.now();
    const { payload, digestHex } = await cryptoBridge.sealRecord(
      vaultId,
      saltHex,
      catId,
      JSON.stringify({
        type: 'vault_categories',
        categories,
        updatedAt: now
      })
    );
    rows.push({
      id: catId,
      vaultId,
      type: 'vault_categories',
      encryptedPayload: payload,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isFavorite: false,
      category: '',
      digestHex
    });
  }

  return rows;
}

interface VaultState {
  availableVaults: VaultMetadata[];
  activeVault: VaultMetadata | null;
  isUnlocked: boolean;
  records: DecryptedRecord[];
  categories: VaultCategory[];
  analytics: VaultAnalytics;
  auditEvents: AuditEventRow[];
  preferences: VaultPreferences;
  lastActivity: number;
  autoLockRemainingSeconds: number;
  isLoading: boolean;
  isRotatingPassword: boolean;
  errorMessage: string | null;

  // Phase 3: Cloud Auth, AAL2 MFA & Zero-Knowledge Sync State
  cloudUser: CloudUserSummary | null;
  cloudSession: any | null;
  authPendingEmailConfirmation: string | null;
  authLoading: boolean;
  authError: string | null;
  mfaFactors: MfaFactorSummary[];
  aalState: AalState;
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  lastSyncedRevision: number;
  pendingCloudEnvelope: CloudVaultRow | null;
  pendingConflictCloudRow: CloudVaultRow | null;
  accountMismatchVaultId: string | null;
  deviceId: string | null;

  refreshVaults: () => Promise<void>;
  createVault: (
    name: string,
    color: string,
    masterPassword: string,
    customKdfParams?: Partial<KdfParams>
  ) => Promise<{ recoveryKeyHex: string; vaultId: string }>;
  unlockVault: (vaultId: string, masterPassword: string) => Promise<boolean>;
  unlockWithRecoveryKey: (vaultId: string, recoveryKeyHex: string) => Promise<boolean>;
  unlockCloudVaultWithPassword: (masterPassword: string) => Promise<boolean>;
  unlockCloudVaultWithRecovery: (recoveryKeyHex: string) => Promise<boolean>;
  lockVault: () => Promise<void>;
  panicLock: () => Promise<void>;
  updateActivity: () => void;
  addRecord: (record: NewRecordInput) => Promise<void>;
  updateRecord: (record: DecryptedRecord) => Promise<void>;
  deleteRecord: (id: string, permanent?: boolean) => Promise<void>;
  restoreRecord: (id: string) => Promise<void>;
  addCategory: (name: string, color: string) => Promise<VaultCategory>;
  updateCategory: (id: string, updates: Partial<Pick<VaultCategory, 'name' | 'color'>>) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  importBackup: (
    backupPackageOrText: BackupPackage | string,
    credentials: { password?: string; recoveryKeyHex?: string }
  ) => Promise<{ imported: number; skipped: number; invalid: number }>;
  exportBackupPackage: () => Promise<BackupPackage>;
  changeMasterPassword: (
    currentPassword: string,
    newPassword: string,
    customKdfParams?: Partial<KdfParams>
  ) => Promise<boolean>;
  logAudit: (
    category: AuditEventRow['category'],
    severity: AuditEventRow['severity'],
    description: string,
    sanitizedTargetId?: string
  ) => Promise<void>;
  updatePreferences: (newPrefs: Partial<VaultPreferences>) => Promise<void>;

  // Phase 3 Auth, MFA & Sync Actions
  initCloudAuth: () => Promise<() => void>;
  signUpWithEmail: (email: string, password: string) => Promise<{ needsEmailConfirmation: boolean }>;
  resendSignupConfirmation: (email: string) => Promise<void>;
  clearPendingConfirmation: () => void;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: (options?: { wipeLocal?: boolean }) => Promise<void>;
  refreshCloudAccountState: () => Promise<void>;
  refreshMfaState: () => Promise<void>;
  verifyMfaChallenge: (factorId: string, code: string) => Promise<void>;
  enrollTotp: (friendlyName: string) => Promise<{ id: string; qrCode: string; secret: string; uri: string }>;
  verifyTotpEnrollment: (factorId: string, code: string) => Promise<void>;
  unenrollTotp: (factorId: string) => Promise<void>;
  syncWithCloud: () => Promise<void>;
  resolveDualDataConflict: (
    mode: 'merge' | 'keep_cloud' | 'keep_local',
    opts?: {
      cloudPassword?: string;
      cloudRecoveryKeyHex?: string;
      localPassword?: string;
      customKdfParams?: Partial<KdfParams>;
    }
  ) => Promise<{ newRecoveryKeyHex?: string; conflictCopyCount?: number }>;
  resolveRemoteDeletion: (mode: 'reupload_local' | 'wipe_local') => Promise<void>;
  deleteCloudVaultData: (options?: { wipeLocal?: boolean }) => Promise<DeleteCloudVaultResult>;
  wipeLocalAccountData: (vaultId?: string) => Promise<void>;
  uiRequestedTab: string | null;
  uiCloudAuthOpen: boolean;
  breachResults: Record<string, ItemBreachResult>;
  isCheckingBreaches: boolean;
  breachCheckNotice: string | null;
  breachSummary: RunBreachBatchSummary | null;
  requestUiTab: (tab: string | null) => void;
  requestCloudAuthModal: (open: boolean) => void;
  setBreachCheckOptIn: (enabled: boolean) => Promise<void>;
  checkPasswordBreaches: (options?: {
    maxBatchPrefixes?: number;
    maxConcurrency?: number;
    cacheTtlMs?: number;
    jitterMinMs?: number;
    jitterMaxMs?: number;
    backoff429Ms?: number;
  }) => Promise<RunBreachBatchSummary>;
  cancelBreachCheck: () => void;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  availableVaults: [],
  activeVault: null,
  isUnlocked: false,
  records: [],
  categories: [],
  analytics: analyzeVaultHealth([], 180),
  auditEvents: [],
  preferences: DEFAULT_PREFERENCES,
  lastActivity: Date.now(),
  autoLockRemainingSeconds: DEFAULT_PREFERENCES.autoLockMinutes * 60,
  isLoading: false,
  isRotatingPassword: false,
  errorMessage: null,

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
  deviceId: null,
  uiRequestedTab: null,
  uiCloudAuthOpen: false,
  breachResults: {},
  isCheckingBreaches: false,
  breachCheckNotice: null,
  breachSummary: null,

  requestUiTab: (tab) => set({ uiRequestedTab: tab }),
  requestCloudAuthModal: (open) => set({ uiCloudAuthOpen: open }),

  refreshVaults: async () => {
    try {
      const [allVaults, prefs, deviceId] = await Promise.all([
        storageManager.getAllVaults(),
        storageManager.getPreferences(),
        storageManager.getOrCreateDeviceId()
      ]);

      const { cloudUser } = get();
      let mismatchId: string | null = null;
      const filteredVaults = allVaults.filter((v) => {
        if (cloudUser && v.ownerUserId && v.ownerUserId !== cloudUser.id) {
          mismatchId = v.id;
          return false;
        }
        return true;
      });

      set({
        availableVaults: filteredVaults,
        preferences: prefs,
        deviceId,
        accountMismatchVaultId: mismatchId
      });
    } catch (e: any) {
      set({ errorMessage: e?.message || 'Failed to list vaults' });
    }
  },

  createVault: async (name, color, masterPassword, customKdfParams) => {
    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const calibrated = customKdfParams ? customKdfParams : await cryptoBridge.calibrateKdf();
      const now = Date.now();
      const vaultId = generateCsprngId('vf');
      const { cloudUser } = get();
      const ownerUserId = cloudUser?.id;

      const created = await cryptoBridge.createVault(
        vaultId,
        masterPassword,
        calibrated,
        ownerUserId
      );

      const newVault: VaultMetadata = {
        id: vaultId,
        name,
        color,
        saltHex: created.saltHex,
        kdfParams: created.kdfParams,
        primaryWrappedDek: created.primaryWrappedDek,
        recoveryWrappedDek: created.recoveryWrappedDek,
        ownerUserId,
        envelopeVersion: created.envelopeVersion,
        recoveryVersion: created.recoveryVersion,
        preferredAuthMethod: 'password',
        createdAt: now,
        updatedAt: now
      };

      await storageManager.saveVaultMetadata(newVault);

      const genesisHash = '0000000000000000000000000000000000000000000000000000000000000000';
      const eventDesc = `Vault "${name}" created with Argon2id (m=${Math.round(
        created.kdfParams.memlimit / 1024 / 1024
      )}MB, t=${created.kdfParams.opslimit})`;
      const { hashHex: currHash } = await cryptoBridge.hashDigest(`${genesisHash}:${eventDesc}:${now}`);

      const auditEvent: AuditEventRow = {
        id: generateCsprngId('aud'),
        vaultId,
        timestamp: now,
        category: 'VAULT',
        severity: 'INFO',
        description: eventDesc,
        prevHash: genesisHash,
        currHash
      };
      await storageManager.logAuditEvent(auditEvent);

      set({
        activeVault: newVault,
        isUnlocked: true,
        records: [],
        categories: [],
        analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
        auditEvents: [auditEvent],
        isLoading: false,
        pendingCloudEnvelope: null,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      if (cloudUser && !get().aalState.needsAal2) {
        await get().syncWithCloud();
      } else if (cloudUser && get().aalState.needsAal2) {
        set({ syncStatus: 'mfa_required' });
      }
      return { recoveryKeyHex: created.recoveryKeyHex, vaultId };
    } catch (e: any) {
      set({ isLoading: false, errorMessage: e?.message || 'Failed to create vault' });
      throw e;
    }
  },

  unlockVault: async (vaultId, masterPassword) => {
    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const rawVault = await storageManager.getVaultMetadata(vaultId);
      if (!rawVault) throw new Error('Vault not found on this device');

      const { cloudUser } = get();
      if (cloudUser && rawVault.ownerUserId && rawVault.ownerUserId !== cloudUser.id) {
        set({
          isLoading: false,
          accountMismatchVaultId: vaultId,
          errorMessage:
            'ACCOUNT_ISOLATION: This local vault belongs to a different cloud account. Wipe local device cache or switch accounts.'
        });
        return false;
      }

      const targetUserId = rawVault.ownerUserId || cloudUser?.id;
      const encryptedRows = await storageManager.getEncryptedRecords(vaultId);
      let unlockedResult;
      try {
        unlockedResult = await cryptoBridge.unlockWithPassword(
          vaultId,
          rawVault.saltHex,
          rawVault.kdfParams,
          rawVault.primaryWrappedDek,
          masterPassword,
          encryptedRows,
          {
            userId: targetUserId,
            envelopeVersion: rawVault.envelopeVersion ?? 1,
            isFromServer: false
          }
        );
      } catch (err: any) {
        set({
          isLoading: false,
          errorMessage: err?.message?.startsWith('KDF_FLOOR_VIOLATION')
            ? err.message
            : 'Invalid master password or corrupted envelope'
        });
        return false;
      }

      let updatedVault: VaultMetadata;
      if (unlockedResult.migratedPrimary) {
        updatedVault = await storageManager.saveMigratedPrimaryAtomic(
          vaultId,
          rawVault.saltHex,
          {
            ...unlockedResult.migratedPrimary,
            ownerUserId: targetUserId
          }
        );
      } else {
        // Strip any legacy PIN / Iris / Gov-ID / WebAuthn fields after successful Master Password unlock
        updatedVault =
          (await storageManager.stripLegacyMetadataAtomic(
            vaultId,
            rawVault.saltHex,
            targetUserId
          )) || rawVault;
      }

      const auditEvents = await storageManager.getAuditEvents(vaultId);
      const analytics = analyzeVaultHealth(
        unlockedResult.records,
        get().preferences.passwordAgeThresholdDays
      );

      set({
        activeVault: updatedVault,
        isUnlocked: true,
        records: unlockedResult.records,
        categories: unlockedResult.categories,
        analytics,
        auditEvents,
        isLoading: false,
        pendingCloudEnvelope: null,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      await get().logAudit('AUTH', 'INFO', `Vault "${updatedVault.name}" unlocked`);

      if (cloudUser) {
        if (get().aalState.needsAal2) {
          set({ syncStatus: 'mfa_required' });
        } else {
          await get().syncWithCloud();
        }
      }
      return true;
    } catch (e: any) {
      set({ isLoading: false, errorMessage: e?.message || 'Authentication error' });
      return false;
    }
  },

  unlockWithRecoveryKey: async (vaultId, recoveryKeyHex) => {
    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const rawVault = await storageManager.getVaultMetadata(vaultId);
      if (!rawVault) throw new Error('Vault metadata not found');

      const { cloudUser } = get();
      if (cloudUser && rawVault.ownerUserId && rawVault.ownerUserId !== cloudUser.id) {
        set({
          isLoading: false,
          accountMismatchVaultId: vaultId,
          errorMessage:
            'ACCOUNT_ISOLATION: This local vault belongs to a different cloud account.'
        });
        return false;
      }

      const targetUserId = rawVault.ownerUserId || cloudUser?.id;
      const encryptedRows = await storageManager.getEncryptedRecords(vaultId);
      let unlockedResult;
      try {
        unlockedResult = await cryptoBridge.unlockWithRecovery(
          vaultId,
          rawVault.saltHex,
          rawVault.recoveryWrappedDek,
          recoveryKeyHex,
          encryptedRows,
          {
            userId: targetUserId,
            recoveryVersion: rawVault.recoveryVersion ?? 1,
            isFromServer: false
          }
        );
      } catch (err: any) {
        set({
          isLoading: false,
          errorMessage: err?.message?.startsWith('KDF_FLOOR_VIOLATION')
            ? err.message
            : 'Invalid emergency recovery key'
        });
        return false;
      }

      let updatedVault: VaultMetadata;
      if (unlockedResult.migratedRecovery) {
        updatedVault = await storageManager.saveMigratedRecoveryAtomic(
          vaultId,
          rawVault.saltHex,
          {
            ...unlockedResult.migratedRecovery,
            ownerUserId: targetUserId
          }
        );
      } else {
        updatedVault =
          (await storageManager.stripLegacyMetadataAtomic(
            vaultId,
            rawVault.saltHex,
            targetUserId
          )) || rawVault;
      }

      const auditEvents = await storageManager.getAuditEvents(vaultId);
      const analytics = analyzeVaultHealth(
        unlockedResult.records,
        get().preferences.passwordAgeThresholdDays
      );

      set({
        activeVault: updatedVault,
        isUnlocked: true,
        records: unlockedResult.records,
        categories: unlockedResult.categories,
        analytics,
        auditEvents,
        isLoading: false,
        pendingCloudEnvelope: null,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      await get().logAudit('AUTH', 'WARNING', 'Vault unlocked via Emergency Recovery Key');

      if (cloudUser && !get().aalState.needsAal2) {
        await get().syncWithCloud();
      }
      return true;
    } catch (e: any) {
      set({ isLoading: false, errorMessage: e?.message || 'Invalid recovery key' });
      return false;
    }
  },

  unlockCloudVaultWithPassword: async (masterPassword) => {
    const { pendingCloudEnvelope, cloudUser } = get();
    if (!pendingCloudEnvelope || !cloudUser) {
      throw new Error('No cloud vault pending unlock.');
    }

    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const existingSync = await storageManager.getSyncState(cloudUser.id);
      assertServerRowSafety(pendingCloudEnvelope, existingSync);

      const unlockedResult = await cryptoBridge.unlockWithPassword(
        pendingCloudEnvelope.vault_id,
        pendingCloudEnvelope.salt_hex,
        pendingCloudEnvelope.kdf_params,
        pendingCloudEnvelope.primary_wrapped_dek,
        masterPassword,
        [],
        {
          userId: cloudUser.id,
          envelopeVersion: pendingCloudEnvelope.envelope_version,
          isFromServer: true,
          cloudPayload: {
            ciphertext: pendingCloudEnvelope.ciphertext,
            nonce: pendingCloudEnvelope.nonce,
            revision: pendingCloudEnvelope.revision,
            envelopeVersion: pendingCloudEnvelope.envelope_version,
            schemaVersion: pendingCloudEnvelope.schema_version
          }
        }
      );

      const cloudData = unlockedResult.cloudVaultData || {
        vaultName: 'Cloud Vault',
        vaultColor: '#2F6BFF',
        records: [],
        categories: []
      };

      const now = Date.now();
      const envVer = unlockedResult.migratedPrimary
        ? unlockedResult.migratedPrimary.envelopeVersion
        : pendingCloudEnvelope.envelope_version;
      const saltHex = unlockedResult.migratedPrimary
        ? unlockedResult.migratedPrimary.saltHex
        : pendingCloudEnvelope.salt_hex;
      const kdfParams = unlockedResult.migratedPrimary
        ? unlockedResult.migratedPrimary.kdfParams
        : pendingCloudEnvelope.kdf_params;
      const primaryWrapped = unlockedResult.migratedPrimary
        ? unlockedResult.migratedPrimary.primaryWrappedDek
        : pendingCloudEnvelope.primary_wrapped_dek;

      const meta: VaultMetadata = {
        id: pendingCloudEnvelope.vault_id,
        name: cloudData.vaultName,
        color: cloudData.vaultColor,
        saltHex,
        kdfParams,
        primaryWrappedDek: primaryWrapped,
        recoveryWrappedDek: pendingCloudEnvelope.recovery_wrapped_dek || {
          nonceHex: '',
          tagHex: '',
          cipherDekHex: ''
        },
        ownerUserId: cloudUser.id,
        envelopeVersion: envVer,
        recoveryVersion: pendingCloudEnvelope.recovery_version,
        preferredAuthMethod: 'password',
        createdAt: now,
        updatedAt: now
      };

      const sealedRows = await sealAllRecordsForStorage(
        meta.id,
        meta.saltHex,
        cloudData.records,
        cloudData.categories
      );

      const deviceId = await storageManager.getOrCreateDeviceId();
      const syncState: SyncStateRow = {
        userId: cloudUser.id,
        vaultId: meta.id,
        lastSyncedRevision: pendingCloudEnvelope.revision,
        highestSeenRevision: pendingCloudEnvelope.revision,
        highestSeenEnvelopeVersion: pendingCloudEnvelope.envelope_version,
        highestSeenRecoveryVersion: pendingCloudEnvelope.recovery_version,
        lastSyncedAt: now,
        deviceId
      };

      await storageManager.replaceVaultRecordsAtomic(null, meta, sealedRows, syncState);

      set({
        activeVault: meta,
        isUnlocked: true,
        records: cloudData.records,
        categories: cloudData.categories,
        analytics: analyzeVaultHealth(
          cloudData.records,
          get().preferences.passwordAgeThresholdDays
        ),
        auditEvents: [],
        isLoading: false,
        pendingCloudEnvelope: null,
        lastSyncedAt: now,
        lastSyncedRevision: pendingCloudEnvelope.revision,
        syncStatus: unlockedResult.migratedPrimary ? 'pending' : 'synced',
        syncError: null,
        lastActivity: now,
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      await get().logAudit('SYNC', 'INFO', `Unlocked & hydrated cloud vault "${meta.name}"`);
      if (unlockedResult.migratedPrimary) {
        await get().syncWithCloud();
      }
      return true;
    } catch (e: any) {
      set({
        isLoading: false,
        errorMessage: e?.message || 'Invalid master password or cloud verification failed'
      });
      return false;
    }
  },

  unlockCloudVaultWithRecovery: async (recoveryKeyHex) => {
    const { pendingCloudEnvelope, cloudUser } = get();
    if (!pendingCloudEnvelope || !cloudUser) {
      throw new Error('No cloud vault pending unlock.');
    }
    if (!pendingCloudEnvelope.recovery_wrapped_dek) {
      set({ errorMessage: 'Cloud vault does not have a recovery envelope.' });
      return false;
    }

    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const existingSync = await storageManager.getSyncState(cloudUser.id);
      assertServerRowSafety(pendingCloudEnvelope, existingSync);

      const unlockedResult = await cryptoBridge.unlockWithRecovery(
        pendingCloudEnvelope.vault_id,
        pendingCloudEnvelope.salt_hex,
        pendingCloudEnvelope.recovery_wrapped_dek,
        recoveryKeyHex,
        [],
        {
          userId: cloudUser.id,
          recoveryVersion: pendingCloudEnvelope.recovery_version,
          isFromServer: true,
          cloudPayload: {
            ciphertext: pendingCloudEnvelope.ciphertext,
            nonce: pendingCloudEnvelope.nonce,
            revision: pendingCloudEnvelope.revision,
            envelopeVersion: pendingCloudEnvelope.envelope_version,
            schemaVersion: pendingCloudEnvelope.schema_version
          }
        }
      );

      const cloudData = unlockedResult.cloudVaultData || {
        vaultName: 'Cloud Vault',
        vaultColor: '#2F6BFF',
        records: [],
        categories: []
      };

      const now = Date.now();
      const recVer = unlockedResult.migratedRecovery
        ? unlockedResult.migratedRecovery.recoveryVersion
        : pendingCloudEnvelope.recovery_version;
      const recWrapped = unlockedResult.migratedRecovery
        ? unlockedResult.migratedRecovery.recoveryWrappedDek
        : pendingCloudEnvelope.recovery_wrapped_dek;

      const meta: VaultMetadata = {
        id: pendingCloudEnvelope.vault_id,
        name: cloudData.vaultName,
        color: cloudData.vaultColor,
        saltHex: pendingCloudEnvelope.salt_hex,
        kdfParams: pendingCloudEnvelope.kdf_params,
        primaryWrappedDek: pendingCloudEnvelope.primary_wrapped_dek,
        recoveryWrappedDek: recWrapped,
        ownerUserId: cloudUser.id,
        envelopeVersion: pendingCloudEnvelope.envelope_version,
        recoveryVersion: recVer,
        preferredAuthMethod: 'recovery',
        createdAt: now,
        updatedAt: now
      };

      const sealedRows = await sealAllRecordsForStorage(
        meta.id,
        meta.saltHex,
        cloudData.records,
        cloudData.categories
      );

      const deviceId = await storageManager.getOrCreateDeviceId();
      const syncState: SyncStateRow = {
        userId: cloudUser.id,
        vaultId: meta.id,
        lastSyncedRevision: pendingCloudEnvelope.revision,
        highestSeenRevision: pendingCloudEnvelope.revision,
        highestSeenEnvelopeVersion: pendingCloudEnvelope.envelope_version,
        highestSeenRecoveryVersion: pendingCloudEnvelope.recovery_version,
        lastSyncedAt: now,
        deviceId
      };

      await storageManager.replaceVaultRecordsAtomic(null, meta, sealedRows, syncState);

      set({
        activeVault: meta,
        isUnlocked: true,
        records: cloudData.records,
        categories: cloudData.categories,
        analytics: analyzeVaultHealth(
          cloudData.records,
          get().preferences.passwordAgeThresholdDays
        ),
        auditEvents: [],
        isLoading: false,
        pendingCloudEnvelope: null,
        lastSyncedAt: now,
        lastSyncedRevision: pendingCloudEnvelope.revision,
        syncStatus: unlockedResult.migratedRecovery ? 'pending' : 'synced',
        syncError: null,
        lastActivity: now,
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      await get().logAudit('SYNC', 'WARNING', `Recovered & hydrated cloud vault "${meta.name}"`);
      if (unlockedResult.migratedRecovery) {
        await get().syncWithCloud();
      }
      return true;
    } catch (e: any) {
      set({
        isLoading: false,
        errorMessage: e?.message || 'Invalid emergency recovery key or verification failed'
      });
      return false;
    }
  },

  lockVault: async () => {
    abortAndClearBreachState();
    const prevVault = get().activeVault;
    await cryptoBridge.lockSession();
    ephemeralPasswordGuard.wipe();

    let nextSyncStatus: SyncStatus = get().syncStatus;
    if (prevVault && get().cloudUser) {
      const queue = await storageManager.getPendingQueue(prevVault.id);
      if (queue.length > 0) {
        nextSyncStatus = 'pending, unlock to sync';
      }
    }

    set({
      isUnlocked: false,
      records: [],
      categories: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null,
      autoLockRemainingSeconds: 0,
      syncStatus: nextSyncStatus,
      breachResults: {},
      isCheckingBreaches: false,
      breachCheckNotice: null,
      breachSummary: null
    });
  },

  panicLock: async () => {
    abortAndClearBreachState();
    const prevVault = get().activeVault;
    await cryptoBridge.panicLock();
    ephemeralPasswordGuard.wipe();
    await clearClipboardNow();

    let nextSyncStatus: SyncStatus = get().syncStatus;
    if (prevVault && get().cloudUser) {
      const queue = await storageManager.getPendingQueue(prevVault.id);
      if (queue.length > 0) {
        nextSyncStatus = 'pending, unlock to sync';
      }
    }

    set({
      isUnlocked: false,
      records: [],
      categories: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null,
      autoLockRemainingSeconds: 0,
      syncStatus: nextSyncStatus,
      breachResults: {},
      isCheckingBreaches: false,
      breachCheckNotice: null,
      breachSummary: null
    });
  },

  updateActivity: () => {
    set({
      lastActivity: Date.now(),
      autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
    });
  },

  addRecord: async (recordData) => {
    const { activeVault, isUnlocked, records, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const now = Date.now();
    const id = generateCsprngId('rec');
    const fav = Boolean(recordData.isFavorite ?? recordData.favorite ?? false);
    const deviceId = get().deviceId || (await storageManager.getOrCreateDeviceId());

    const fullRecord: DecryptedRecord = {
      ...recordData,
      id,
      vaultId: activeVault.id,
      isFavorite: fav,
      favorite: fav,
      version: 1,
      deviceId,
      createdAt: now,
      updatedAt: now,
      ...(recordData.type === 'login' ? { passwordUpdatedAt: now } : {})
    } as DecryptedRecord;

    const { payload, digestHex } = await cryptoBridge.sealRecord(
      activeVault.id,
      activeVault.saltHex,
      id,
      JSON.stringify(fullRecord)
    );

    const row: EncryptedRecordRow = {
      id,
      vaultId: activeVault.id,
      type: fullRecord.type,
      encryptedPayload: payload,
      createdAt: now,
      updatedAt: now,
      isDeleted: Boolean(fullRecord.isDeleted),
      isFavorite: fav,
      category: fullRecord.category || '',
      digestHex
    };

    const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
    assertNotRotating(activeVault.id);
    await storageManager.saveRecordsAtomic(activeVault.id, activeVault.saltHex, [row], {
      enqueueForSync: shouldEnqueue,
      ownerUserId: cloudUser?.id || activeVault.ownerUserId
    });

    const updatedRecords = [...records, fullRecord];
    set({
      records: updatedRecords,
      analytics: analyzeVaultHealth(updatedRecords, get().preferences.passwordAgeThresholdDays),
      ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
    });
    await get().logAudit('RECORD', 'INFO', `Created ${fullRecord.type} item "${fullRecord.title}"`, id);

    if (cloudUser && !get().aalState.needsAal2) {
      void get().syncWithCloud();
    }
  },

  updateRecord: async (updatedRecord) => {
    const { activeVault, isUnlocked, records, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const existing = records.find((r) => r.id === updatedRecord.id);
    const now = Date.now();
    const fav = Boolean(updatedRecord.isFavorite ?? updatedRecord.favorite ?? false);
    const deviceId = get().deviceId || (await storageManager.getOrCreateDeviceId());

    let passwordUpdatedAt = updatedRecord.passwordUpdatedAt;
    if (updatedRecord.type === 'login') {
      const priorPasswordTs =
        existing?.passwordUpdatedAt ?? existing?.updatedAt ?? existing?.createdAt ?? now;
      const passwordChanged =
        existing && existing.type === 'login'
          ? existing.password !== updatedRecord.password
          : true;
      passwordUpdatedAt = passwordChanged ? now : priorPasswordTs;
    }

    const nextVersion = (existing?.version ?? updatedRecord.version ?? 0) + 1;
    const isNowDeleted = Boolean(updatedRecord.isDeleted);
    const deletedAt = isNowDeleted
      ? updatedRecord.deletedAt ?? now
      : undefined;

    const modifiedRecord: DecryptedRecord = {
      ...updatedRecord,
      isFavorite: fav,
      favorite: fav,
      version: nextVersion,
      deviceId,
      deletedAt,
      updatedAt: now,
      ...(updatedRecord.type === 'login' ? { passwordUpdatedAt } : {})
    } as DecryptedRecord;

    const { payload, digestHex } = await cryptoBridge.sealRecord(
      activeVault.id,
      activeVault.saltHex,
      modifiedRecord.id,
      JSON.stringify(modifiedRecord)
    );

    const row: EncryptedRecordRow = {
      id: modifiedRecord.id,
      vaultId: activeVault.id,
      type: modifiedRecord.type,
      encryptedPayload: payload,
      createdAt: modifiedRecord.createdAt,
      updatedAt: now,
      isDeleted: isNowDeleted,
      isFavorite: fav,
      category: modifiedRecord.category || '',
      digestHex
    };

    const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
    assertNotRotating(activeVault.id);
    await storageManager.saveRecordsAtomic(activeVault.id, activeVault.saltHex, [row], {
      enqueueForSync: shouldEnqueue,
      ownerUserId: cloudUser?.id || activeVault.ownerUserId
    });

    const updatedList = records.map((r) => (r.id === modifiedRecord.id ? modifiedRecord : r));
    const nextBreachResults = { ...get().breachResults };
    if (
      modifiedRecord.type === 'login' &&
      existing &&
      existing.type === 'login' &&
      existing.password !== (modifiedRecord as LoginCredential).password
    ) {
      delete nextBreachResults[modifiedRecord.id];
    }

    set({
      records: updatedList,
      analytics: analyzeVaultHealth(updatedList, get().preferences.passwordAgeThresholdDays),
      breachResults: nextBreachResults,
      ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
    });
    await get().logAudit('RECORD', 'INFO', `Updated item "${modifiedRecord.title}"`, modifiedRecord.id);

    if (cloudUser && !get().aalState.needsAal2) {
      void get().syncWithCloud();
    }
  },

  deleteRecord: async (id, permanent = false) => {
    const { activeVault, isUnlocked, records, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const target = records.find((r) => r.id === id);
    if (!target) return;

    if (permanent) {
      const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
      await storageManager.deleteEncryptedRecordAtomic(activeVault.id, activeVault.saltHex, id, {
        enqueueForSync: shouldEnqueue,
        ownerUserId: cloudUser?.id || activeVault.ownerUserId
      });
      const filtered = records.filter((r) => r.id !== id);
      const nextBreachResults = { ...get().breachResults };
      delete nextBreachResults[id];
      set({
        records: filtered,
        analytics: analyzeVaultHealth(filtered, get().preferences.passwordAgeThresholdDays),
        breachResults: nextBreachResults,
        ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
      });
      await get().logAudit('RECORD', 'WARNING', `Permanently deleted item "${target.title}"`, id);
      if (cloudUser && !get().aalState.needsAal2) {
        void get().syncWithCloud();
      }
    } else {
      await get().updateRecord({
        ...target,
        isDeleted: true,
        deletedAt: Date.now()
      });
    }
  },

  restoreRecord: async (id) => {
    const { records } = get();
    const target = records.find((r) => r.id === id);
    if (!target) return;
    await get().updateRecord({ ...target, isDeleted: false, deletedAt: undefined });
  },

  addCategory: async (name, color) => {
    const { activeVault, isUnlocked, categories, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const trimmed = name.trim();
    if (!trimmed) throw new Error('Category name cannot be empty');

    const newCat: VaultCategory = {
      id: generateCsprngId('cat'),
      name: trimmed,
      color: color || '#22E3FF'
    };
    const nextCategories = [...categories, newCat];
    const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
    await persistCategoriesRecord(activeVault, nextCategories, shouldEnqueue, cloudUser?.id);
    set({
      categories: nextCategories,
      ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
    });
    if (cloudUser && !get().aalState.needsAal2) {
      void get().syncWithCloud();
    }
    return newCat;
  },

  updateCategory: async (id, updates) => {
    const { activeVault, isUnlocked, categories, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const nextCategories = categories.map((c) =>
      c.id === id
        ? {
            ...c,
            ...(updates.name !== undefined ? { name: updates.name.trim() || c.name } : {}),
            ...(updates.color !== undefined ? { color: updates.color } : {})
          }
        : c
    );
    const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
    await persistCategoriesRecord(activeVault, nextCategories, shouldEnqueue, cloudUser?.id);
    set({
      categories: nextCategories,
      ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
    });
    if (cloudUser && !get().aalState.needsAal2) {
      void get().syncWithCloud();
    }
  },

  deleteCategory: async (id) => {
    const { activeVault, isUnlocked, categories, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    // Deleting a category NEVER deletes its items; items stay intact and become uncategorized.
    const nextCategories = categories.filter((c) => c.id !== id);
    const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);
    await persistCategoriesRecord(activeVault, nextCategories, shouldEnqueue, cloudUser?.id);
    set({
      categories: nextCategories,
      ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
    });
    if (cloudUser && !get().aalState.needsAal2) {
      void get().syncWithCloud();
    }
  },

  importBackup: async (backupPackageOrText, credentials) => {
    const { activeVault, isUnlocked, categories, records, cloudUser } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    try {
      const validatedPkg = parseAndValidateBackupInput(backupPackageOrText);
      const deviceId = get().deviceId || (await storageManager.getOrCreateDeviceId());
      const shouldEnqueue = Boolean(cloudUser || activeVault.ownerUserId);

      const { result, wroteRows } = await storageManager.executeUnderVaultWriteLock(
        activeVault.id,
        activeVault.saltHex,
        async ({ getExistingRows, commitRowsAtomic }) => {
          assertNotRotating(activeVault.id);
          const existingRows = await getExistingRows();

          const workerRes = await cryptoBridge.importBackup(
            activeVault.id,
            activeVault.saltHex,
            validatedPkg,
            {
              deviceId,
              password: credentials.password,
              recoveryKeyHex: credentials.recoveryKeyHex,
              existingRows,
              existingCategories: categories
            }
          );

          assertNotRotating(activeVault.id);

          const rowsToPersist: EncryptedRecordRow[] = [...workerRes.sealedRows];
          if (workerRes.categoriesRow) {
            rowsToPersist.push(workerRes.categoriesRow);
          }

          if (rowsToPersist.length > 0) {
            await commitRowsAtomic(rowsToPersist, {
              enqueueForSync: shouldEnqueue,
              ownerUserId: cloudUser?.id || activeVault.ownerUserId
            });
          }

          return { result: workerRes, wroteRows: rowsToPersist.length };
        }
      );

      const nextRecords = [...records, ...result.decryptedItems];
      const nextCategories = result.categoriesRow ? result.mergedCategories : categories;

      if (wroteRows > 0) {
        set({
          records: nextRecords,
          categories: nextCategories,
          analytics: analyzeVaultHealth(nextRecords, get().preferences.passwordAgeThresholdDays),
          ...(shouldEnqueue ? { syncStatus: get().aalState.needsAal2 ? 'mfa_required' : 'pending' } : {})
        });
      }

      await get().logAudit(
        'BACKUP',
        'INFO',
        `Imported ${result.imported} item(s) (${result.skipped} skipped, ${result.invalid} invalid)`
      );

      if (wroteRows > 0 && cloudUser && !get().aalState.needsAal2) {
        void get().syncWithCloud();
      }

      return {
        imported: result.imported,
        skipped: result.skipped,
        invalid: result.invalid
      };
    } catch (err: any) {
      const msg = typeof err?.message === 'string' ? err.message : '';
      if (
        err instanceof BackupAbortError ||
        msg.startsWith('ROTATION_IN_PROGRESS') ||
        msg.startsWith('STALE_VAULT_SESSION') ||
        msg.startsWith('VAULT_LOCKED') ||
        msg.startsWith('KDF_FLOOR_VIOLATION') ||
        msg === 'Vault is locked'
      ) {
        throw err;
      }
      throw new Error('Backup decryption failed. Check your Master Password or Recovery Key.');
    }
  },

  exportBackupPackage: async () => {
    const { activeVault, isUnlocked } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');

    const encryptedRows = await storageManager.getEncryptedRecords(activeVault.id);
    const pkg: BackupPackage = {
      format: 'VAULTFORGE_ENCRYPTED_BACKUP',
      version: '1.1',
      exportedAt: Date.now(),
      vaultMeta: {
        vaultId: activeVault.id,
        name: activeVault.name,
        color: activeVault.color,
        saltHex: activeVault.saltHex,
        kdfParams: activeVault.kdfParams,
        primaryWrappedDek: activeVault.primaryWrappedDek,
        recoveryWrappedDek: activeVault.recoveryWrappedDek,
        envelopeVersion: activeVault.envelopeVersion ?? 1,
        recoveryVersion: activeVault.recoveryVersion ?? 1
      },
      encryptedRecords: encryptedRows
    };

    await get().logAudit(
      'BACKUP',
      'INFO',
      `Exported encrypted .vfvault backup (${encryptedRows.length} records)`
    );

    return pkg;
  },

  changeMasterPassword: async (currentPassword, newPassword, customKdfParams) => {
    if (inFlightSync) {
      await inFlightSync.catch(() => {});
    }
    const { activeVault, isUnlocked, cloudUser } = get();
    if (!activeVault || !isUnlocked) return false;

    const oldSaltHex = activeVault.saltHex;
    rotatingVaults.add(activeVault.id);
    set({ isRotatingPassword: true, errorMessage: null });

    try {
      // 1. Verify current password & re-wrap primaryWrappedDek ONLY inside worker (never touch recoveryWrappedDek)
      const rotated = await cryptoBridge.rewrapDek(
        activeVault.id,
        oldSaltHex,
        activeVault.kdfParams,
        activeVault.primaryWrappedDek,
        currentPassword,
        newPassword,
        customKdfParams,
        {
          userId: activeVault.ownerUserId || cloudUser?.id,
          currentEnvelopeVersion: activeVault.envelopeVersion ?? 1
        }
      );

      // 2. Commit new saltHex, kdfParams, primaryWrappedDek, envelopeVersion, updatedAt in a single atomic IDB transaction
      const updatedVault = await storageManager.rotateMasterPasswordAtomic(
        activeVault.id,
        oldSaltHex,
        {
          newSaltHex: rotated.newSaltHex,
          newKdfParams: rotated.newKdfParams,
          newPrimaryWrappedDek: rotated.newPrimaryWrappedDek,
          newEnvelopeVersion: rotated.newEnvelopeVersion,
          updatedAt: Date.now()
        }
      );

      // 3. Advance worker session salt to match committed IDB metadata
      await cryptoBridge.commitSessionSalt(activeVault.id, oldSaltHex, updatedVault.saltHex);

      // 4. Broadcast cross-tab force-lock so all other open tabs wipe memory immediately
      broadcastForceLock(activeVault.id, updatedVault.saltHex);

      rotatingVaults.delete(activeVault.id);
      set({ activeVault: updatedVault, isRotatingPassword: false });
      await get().refreshVaults();
      await get().logAudit(
        'VAULT',
        'WARNING',
        `Master password updated (envelope v${updatedVault.envelopeVersion}, recovery envelope preserved)`
      );

      // 5. Push rotated primary envelope atomically to cloud if signed in & AAL2 satisfied
      if (cloudUser && !get().aalState.needsAal2) {
        await get().syncWithCloud();
      } else if (cloudUser) {
        set({ syncStatus: 'pending' });
      }
      return true;
    } catch (e: any) {
      set({
        isRotatingPassword: false,
        errorMessage: e?.message || 'Failed to update master password'
      });
      return false;
    } finally {
      rotatingVaults.delete(activeVault.id);
    }
  },

  logAudit: async (category, severity, description, sanitizedTargetId) => {
    const { activeVault, auditEvents } = get();
    if (!activeVault) return;

    const now = Date.now();
    const prevHash =
      auditEvents.length > 0
        ? auditEvents[0].currHash
        : '0000000000000000000000000000000000000000000000000000000000000000';
    const { hashHex: currHash } = await cryptoBridge.hashDigest(
      `${prevHash}:${category}:${description}:${now}`
    );

    const event: AuditEventRow = {
      id: generateCsprngId('aud'),
      vaultId: activeVault.id,
      timestamp: now,
      category,
      severity,
      description,
      sanitizedTargetId,
      prevHash,
      currHash
    };

    await storageManager.logAuditEvent(event);
    set({ auditEvents: [event, ...auditEvents].slice(0, 200) });
  },

  updatePreferences: async (newPrefs) => {
    const current = get().preferences;
    const updated: VaultPreferences = {
      ...current,
      ...newPrefs,
      generatorDefaults: {
        ...DEFAULT_PREFERENCES.generatorDefaults!,
        ...(current.generatorDefaults || {}),
        ...(newPrefs.generatorDefaults || {})
      }
    };
    await storageManager.savePreferences(updated);
    set({
      preferences: updated,
      ...(get().isUnlocked
        ? {
            analytics: analyzeVaultHealth(get().records, updated.passwordAgeThresholdDays),
            autoLockRemainingSeconds: updated.autoLockMinutes * 60
          }
        : {})
    });
  },

  // =========================================================================
  // PHASE 3: Cloud Authentication, AAL2 TOTP MFA & Zero-Knowledge Cloud Sync
  // =========================================================================

  initCloudAuth: async () => {
    const supabase = getSupabaseClient();
    const deviceId = await storageManager.getOrCreateDeviceId();
    set({ deviceId });

    if (!supabase) {
      await get().refreshVaults();
      return () => {};
    }

    const { data } = await supabase.auth.getSession();
    const session = data?.session ?? null;
    const user = session?.user ? { id: session.user.id, email: session.user.email } : null;
    set({ cloudSession: session, cloudUser: user });

    await get().refreshVaults();
    if (user) {
      await get().refreshCloudAccountState();
    }

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      const nextUser = nextSession?.user
        ? { id: nextSession.user.id, email: nextSession.user.email }
        : null;

      if (event === 'SIGNED_OUT' || !nextUser) {
        abortAndClearBreachState();
        await get().lockVault();
        set({
          cloudSession: null,
          cloudUser: null,
          mfaFactors: [],
          aalState: { currentLevel: null, nextLevel: null, needsAal2: false },
          pendingCloudEnvelope: null,
          pendingConflictCloudRow: null,
          syncStatus: 'offline',
          syncError: null
        });
        await get().refreshVaults();
        return;
      }

      set({ cloudSession: nextSession, cloudUser: nextUser });
      await get().refreshVaults();
      await get().refreshCloudAccountState();
    });

    let onOnline: (() => void) | undefined;
    if (typeof window !== 'undefined') {
      onOnline = () => {
        if (get().cloudUser && get().isUnlocked && !get().aalState.needsAal2) {
          void get().syncWithCloud();
        }
      };
      window.addEventListener('online', onOnline);
    }

    return () => {
      sub?.subscription?.unsubscribe();
      if (onOnline && typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
    };
  },

  signUpWithEmail: async (email, password) => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client is not configured.');

    set({ authLoading: true, authError: null });
    try {
      await ephemeralPasswordGuard.setAccountPassword(password);
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password
      });

      if (error) {
        if ((error as any).status === 429 || error.message?.toLowerCase().includes('rate limit')) {
          throw new Error('Too many confirmation requests. Please wait a minute before trying again.');
        }
        throw new Error(error.message);
      }

      const cleanEmail = email.trim();
      if (data.user && !data.session) {
        set({
          authLoading: false,
          authPendingEmailConfirmation: cleanEmail,
          authError: null
        });
        return { needsEmailConfirmation: true };
      }

      const user = data.session?.user
        ? { id: data.session.user.id, email: data.session.user.email }
        : null;
      set({
        cloudSession: data.session,
        cloudUser: user,
        authPendingEmailConfirmation: null,
        authLoading: false
      });
      await get().refreshVaults();
      if (user) await get().refreshCloudAccountState();
      return { needsEmailConfirmation: false };
    } catch (e: any) {
      ephemeralPasswordGuard.wipe();
      set({ authLoading: false, authError: e?.message || 'Sign up failed' });
      throw e;
    }
  },

  resendSignupConfirmation: async (email) => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client is not configured.');
    set({ authLoading: true, authError: null });
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim()
      });
      if (error) {
        if ((error as any).status === 429 || error.message?.toLowerCase().includes('rate limit')) {
          throw new Error('Rate limit reached. Wait 60 seconds before requesting another confirmation email.');
        }
        throw new Error(error.message);
      }
      set({ authLoading: false });
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'Failed to resend confirmation email' });
      throw e;
    }
  },

  clearPendingConfirmation: () => {
    set({ authPendingEmailConfirmation: null, authError: null });
  },

  signInWithEmail: async (email, password) => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client is not configured.');
    set({ authLoading: true, authError: null });
    try {
      await ephemeralPasswordGuard.setAccountPassword(password);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      });
      if (error) {
        if ((error as any).status === 429) {
          throw new Error('Too many login attempts. Please wait a moment and try again.');
        }
        throw new Error(error.message);
      }
      const user = data.session?.user
        ? { id: data.session.user.id, email: data.session.user.email }
        : null;
      set({
        cloudSession: data.session,
        cloudUser: user,
        authPendingEmailConfirmation: null,
        authLoading: false
      });
      await get().refreshVaults();
      if (user) {
        await get().refreshCloudAccountState();
      }
    } catch (e: any) {
      ephemeralPasswordGuard.wipe();
      set({ authLoading: false, authError: e?.message || 'Sign in failed' });
      throw e;
    }
  },

  signInWithGoogle: async () => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error('Supabase client is not configured.');
    set({ authLoading: true, authError: null });
    try {
      const redirectTo =
        typeof window !== 'undefined' ? window.location.origin : undefined;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo }
      });
      if (error) throw new Error(error.message);
      set({ authLoading: false });
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'Google sign-in failed' });
      throw e;
    }
  },

  signOut: async (options) => {
    abortAndClearBreachState();
    const supabase = getSupabaseClient();
    syncRetryScheduler.reset();
    await get().lockVault();
    ephemeralPasswordGuard.wipe();

    if (options?.wipeLocal) {
      await storageManager.wipeAllLocalData();
    }

    if (supabase) {
      await supabase.auth.signOut();
    }

    set({
      cloudUser: null,
      cloudSession: null,
      authPendingEmailConfirmation: null,
      mfaFactors: [],
      aalState: { currentLevel: null, nextLevel: null, needsAal2: false },
      pendingCloudEnvelope: null,
      pendingConflictCloudRow: null,
      syncStatus: 'offline',
      syncError: null,
      lastSyncedAt: null,
      lastSyncedRevision: 0
    });
    await get().refreshVaults();
  },

  refreshMfaState: async () => {
    const { cloudUser } = get();
    if (!cloudUser) return;
    try {
      const mfa = await getMfaStatus();
      set({ mfaFactors: mfa.factors, aalState: mfa.aal });
    } catch (e: any) {
      set({ authError: e?.message || 'Failed to inspect MFA state' });
    }
  },

  refreshCloudAccountState: async () => {
    const { cloudUser } = get();
    if (!cloudUser) return;

    await get().refreshMfaState();
    const { aalState } = get();
    if (aalState.needsAal2) {
      syncRetryScheduler.reset();
      set({ syncStatus: 'mfa_required', syncError: null });
      return;
    }

    try {
      const [cloudRow, syncState, allVaults] = await Promise.all([
        fetchCloudVaultRow(cloudUser.id),
        storageManager.getSyncState(cloudUser.id),
        storageManager.getAllVaults()
      ]);

      const matchingLocal = allVaults.filter(
        (v) => !v.ownerUserId || v.ownerUserId === cloudUser.id
      );

      if (cloudRow) {
        assertServerRowSafety(cloudRow, syncState);

        if (matchingLocal.length === 0) {
          // Brand-new device with cloud vault waiting for Master Password / Recovery Key unlock
          set({
            pendingCloudEnvelope: cloudRow,
            lastSyncedRevision: syncState?.lastSyncedRevision ?? 0,
            lastSyncedAt: syncState?.lastSyncedAt ?? null,
            syncStatus: 'pending, unlock to sync',
            syncError: null
          });
          return;
        }
      } else if (syncState && syncState.highestSeenRevision > 0) {
        const confirmedAal = await checkAal2Satisfied();
        if (confirmedAal.needsAal2) {
          syncRetryScheduler.reset();
          set({ syncStatus: 'mfa_required', syncError: null });
          return;
        }
        set({
          syncStatus: 'deleted_remotely',
          syncError: 'Cloud vault data was deleted remotely.'
        });
        return;
      }

      if (get().isUnlocked && get().activeVault) {
        await get().syncWithCloud();
      } else if (matchingLocal.length > 0) {
        const queue = await storageManager.getPendingQueue(matchingLocal[0].id);
        set({
          syncStatus: queue.length > 0 || cloudRow ? 'pending, unlock to sync' : 'synced',
          lastSyncedRevision: syncState?.lastSyncedRevision ?? 0,
          lastSyncedAt: syncState?.lastSyncedAt ?? null
        });
      }
    } catch (e: any) {
      const msg = e?.message || 'Cloud check failed';
      if (msg.includes('MFA_REQUIRED') || msg.includes('AAL2_REQUIRED')) {
        syncRetryScheduler.reset();
        set({ syncStatus: 'mfa_required', syncError: msg });
        return;
      }
      set({ syncStatus: 'error', syncError: msg });
    }
  },

  verifyMfaChallenge: async (factorId, code) => {
    set({ authLoading: true, authError: null });
    try {
      await verifyTotpFactor(factorId, code);
      await get().refreshMfaState();
      set({
        authLoading: false,
        syncError: null,
        ...(get().syncStatus === 'mfa_required' ? { syncStatus: 'pending' } : {})
      });
      await get().refreshCloudAccountState();
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'TOTP verification failed' });
      throw e;
    }
  },

  enrollTotp: async (friendlyName) => {
    set({ authLoading: true, authError: null });
    try {
      const data = await enrollTotpFactor(friendlyName);
      await get().refreshMfaState();
      set({ authLoading: false });
      return data;
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'TOTP enrollment failed' });
      throw e;
    }
  },

  verifyTotpEnrollment: async (factorId, code) => {
    set({ authLoading: true, authError: null });
    try {
      await verifyTotpFactor(factorId, code);
      await get().refreshMfaState();
      set({
        authLoading: false,
        syncError: null,
        ...(get().syncStatus === 'mfa_required' ? { syncStatus: 'pending' } : {})
      });
      if (get().cloudUser) {
        await get().refreshCloudAccountState();
      }
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'TOTP verification failed' });
      throw e;
    }
  },

  unenrollTotp: async (factorId) => {
    set({ authLoading: true, authError: null });
    try {
      await unenrollTotpFactor(factorId);
      await get().refreshMfaState();
      set({ authLoading: false });
    } catch (e: any) {
      set({ authLoading: false, authError: e?.message || 'Failed to unenroll TOTP factor' });
      throw e;
    }
  },

  syncWithCloud: async () => {
    if (inFlightSync) {
      await inFlightSync.catch(() => {});
    }

    const runSync = async () => {
      const initialSnap = get();
      if (!initialSnap.cloudUser) {
        set({ syncStatus: 'offline' });
        return;
      }

      const liveAal = await checkAal2Satisfied();
      if (liveAal.needsAal2 || initialSnap.aalState.needsAal2) {
        syncRetryScheduler.reset();
        set({
          syncStatus: 'mfa_required',
          aalState: {
            currentLevel: liveAal.currentLevel,
            nextLevel: liveAal.nextLevel,
            needsAal2: true
          }
        });
        return;
      }

      if (!initialSnap.isUnlocked || !initialSnap.activeVault) {
        const targetVault = initialSnap.activeVault || initialSnap.availableVaults[0];
        if (targetVault) {
          const q = await storageManager.getPendingQueue(targetVault.id);
          set({ syncStatus: q.length > 0 ? 'pending, unlock to sync' : initialSnap.syncStatus });
        } else {
          set({ syncStatus: 'pending, unlock to sync' });
        }
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        set({ syncStatus: 'pending' });
        return;
      }

      const lockVaultId = initialSnap.activeVault.id;
      try {
        await storageManager.withVaultWriteLock(lockVaultId, async () => {
          const fresh = get();
          const cloudUser = fresh.cloudUser;
          const activeVault = fresh.activeVault;
          if (!cloudUser || !fresh.isUnlocked || !activeVault || activeVault.id !== lockVaultId) {
            return;
          }
          if (rotatingVaults.has(activeVault.id)) {
            return;
          }
          const storedMeta = await storageManager.getVaultMetadata(activeVault.id);
          if (!storedMeta || storedMeta.saltHex !== activeVault.saltHex) {
            throw new Error('STALE_VAULT_SESSION: Stored vault salt does not match active session.');
          }
          const localRecords = fresh.records;
          const localCategories = fresh.categories;
        const syncState = await storageManager.getSyncState(cloudUser.id);
        const queue = await storageManager.getPendingQueue(activeVault.id);
        const cloudRow = await fetchCloudVaultRow(cloudUser.id);

        // 1. Remote deletion detection (NEVER resurrect via expected_revision = 0!)
        if (!cloudRow) {
          if (syncState && syncState.highestSeenRevision > 0) {
            syncRetryScheduler.reset();
            set({
              syncStatus: 'deleted_remotely',
              syncError: 'Encrypted cloud vault was deleted from another session or the console.'
            });
            return;
          }

          // First initial upload (expected_revision = 0 -> revision = 1)
          const plaintext = serializeCloudVaultPlaintext({
            vaultName: activeVault.name,
            vaultColor: activeVault.color,
            records: localRecords,
            categories: localCategories
          });
          const envVer = activeVault.envelopeVersion ?? 1;
          const recVer = activeVault.recoveryVersion ?? 1;
          const sealed = await cryptoBridge.sealCloudPayload(
            activeVault.id,
            activeVault.saltHex,
            cloudUser.id,
            1,
            envVer,
            SCHEMA_VERSION,
            plaintext
          );

          const rpcRes = await pushCloudVaultRevision({
            expectedRevision: 0,
            vaultId: activeVault.id,
            primaryWrappedDek: activeVault.primaryWrappedDek,
            recoveryWrappedDek: activeVault.recoveryWrappedDek,
            saltHex: activeVault.saltHex,
            kdfParams: activeVault.kdfParams,
            envelopeVersion: envVer,
            recoveryVersion: recVer,
            schemaVersion: SCHEMA_VERSION,
            ciphertext: sealed.ciphertext,
            nonce: sealed.nonce
          });

          if (rpcRes.status === 'ok') {
            const rev = rpcRes.revision ?? 1;
            const now = Date.now();
            const devId = get().deviceId || (await storageManager.getOrCreateDeviceId());
            await storageManager.saveSyncState({
              userId: cloudUser.id,
              vaultId: activeVault.id,
              lastSyncedRevision: rev,
              highestSeenRevision: Math.max(syncState?.highestSeenRevision ?? 0, rev),
              highestSeenEnvelopeVersion: rpcRes.envelope_version ?? envVer,
              highestSeenRecoveryVersion: rpcRes.recovery_version ?? recVer,
              lastSyncedAt: now,
              deviceId: devId
            });
            await storageManager.clearPendingQueue(activeVault.id);
            syncRetryScheduler.reset();
            set({
              syncStatus: 'synced',
              syncError: null,
              lastSyncedAt: now,
              lastSyncedRevision: rev
            });
            return;
          }

          if (rpcRes.status === 'mfa_required') {
            syncRetryScheduler.reset();
            set({
              syncStatus: 'mfa_required',
              syncError: 'TOTP 2FA verification required to push vault changes.'
            });
            return;
          }

          if (rpcRes.status === 'conflict') {
            set({ syncStatus: 'pending' });
            syncRetryScheduler.schedule(() => get().syncWithCloud());
            return;
          }
          throw new Error('Unauthorized cloud push.');
        }

        // 2. Validate hard Argon2id floor & monotonic anti-rollback high-water marks
        assertServerRowSafety(cloudRow, syncState);

        // 3. First-sync dual-data conflict detection (different vaultId with zero local sync baseline)
        if ((!syncState || syncState.highestSeenRevision === 0) && cloudRow.vault_id !== activeVault.id) {
          syncRetryScheduler.reset();
          set({
            syncStatus: 'conflict',
            pendingConflictCloudRow: cloudRow,
            syncError: 'Both this device and your cloud account hold separate encrypted vaults.'
          });
          return;
        }

        // 4. Cross-device Master Password rotation / envelope version bump -> force-lock immediately!
        // Only trigger remote force-lock when server advanced ahead of or diverged at same envelope_version,
        // NOT when this device legitimately rotated Master Password offline (localEnvVer > cloudRow.envelope_version).
        const localEnvVer = activeVault.envelopeVersion ?? 1;
        if (
          cloudRow.envelope_version > localEnvVer ||
          (cloudRow.envelope_version === localEnvVer && cloudRow.salt_hex !== activeVault.saltHex)
        ) {
          const updatedMeta: VaultMetadata = {
            ...activeVault,
            saltHex: cloudRow.salt_hex,
            kdfParams: cloudRow.kdf_params,
            primaryWrappedDek: cloudRow.primary_wrapped_dek,
            envelopeVersion: cloudRow.envelope_version,
            ...(cloudRow.recovery_wrapped_dek &&
            cloudRow.recovery_version >= (activeVault.recoveryVersion ?? 1)
              ? {
                  recoveryWrappedDek: cloudRow.recovery_wrapped_dek,
                  recoveryVersion: cloudRow.recovery_version
                }
              : {}),
            updatedAt: Date.now()
          };
          await storageManager.saveVaultMetadata(updatedMeta);

          const devId = get().deviceId || (await storageManager.getOrCreateDeviceId());
          await storageManager.saveSyncState({
            userId: cloudUser.id,
            vaultId: activeVault.id,
            lastSyncedRevision: syncState?.lastSyncedRevision ?? 0,
            highestSeenRevision: Math.max(syncState?.highestSeenRevision ?? 0, cloudRow.revision),
            highestSeenEnvelopeVersion: cloudRow.envelope_version,
            highestSeenRecoveryVersion: Math.max(
              syncState?.highestSeenRecoveryVersion ?? 0,
              cloudRow.recovery_version
            ),
            lastSyncedAt: syncState?.lastSyncedAt ?? null,
            deviceId: devId
          });

          broadcastForceLock(activeVault.id, cloudRow.salt_hex);
          await get().lockVault();
          set({
            syncStatus: 'pending, unlock to sync',
            syncError:
              'Master password was changed on another device. Unlock with your new Master Password to resume sync.'
          });
          return;
        }

        // 5. Check if already up to date
        const localRecVer = activeVault.recoveryVersion ?? 1;
        const envelopeMigratedLocally =
          localEnvVer > cloudRow.envelope_version || localRecVer > cloudRow.recovery_version;
        const lastSyncedRev = syncState?.lastSyncedRevision ?? 0;

        if (
          cloudRow.revision === lastSyncedRev &&
          queue.length === 0 &&
          !envelopeMigratedLocally &&
          lastSyncedRev > 0
        ) {
          syncRetryScheduler.reset();
          set({
            syncStatus: 'synced',
            syncError: null,
            lastSyncedAt: syncState?.lastSyncedAt ?? Date.now(),
            lastSyncedRevision: cloudRow.revision
          });
          return;
        }

        // 6. Open remote payload inside Web Worker (using matching DEK bound to cloudRow revision/envelope)
        const opened = await cryptoBridge.openCloudPayload(
          cloudRow.vault_id,
          activeVault.saltHex,
          cloudUser.id,
          cloudRow.revision,
          cloudRow.envelope_version,
          cloudRow.schema_version,
          cloudRow.ciphertext,
          cloudRow.nonce
        );
        const parsedCloud = JSON.parse(opened.plaintext);
        const rawCloudRecords: DecryptedRecord[] = Array.isArray(parsedCloud.records)
          ? parsedCloud.records
          : [];
        const cloudCategories: VaultCategory[] = Array.isArray(parsedCloud.categories)
          ? parsedCloud.categories
          : [];

        // Respect permanent deletions queued locally while offline
        const deletedQueueIds = new Set(
          queue.filter((q) => q.op === 'delete').map((q) => q.id)
        );
        const cloudRecords = rawCloudRecords.filter((r) => !deletedQueueIds.has(r.id));

        const devId = get().deviceId || (await storageManager.getOrCreateDeviceId());
        const { merged: mergedRecords } = mergeVaultRecords(
          localRecords,
          cloudRecords,
          {
            targetVaultId: activeVault.id,
            currentDeviceId: devId,
            generateId: () => generateCsprngId('rec'),
            purgeOldTombstones: true
          }
        );
        const mergedCategories = mergeVaultCategories(localCategories, cloudCategories);

        const needPush =
          queue.length > 0 ||
          envelopeMigratedLocally ||
          mergedRecords.length !== rawCloudRecords.length ||
          JSON.stringify(mergedRecords) !== JSON.stringify(rawCloudRecords) ||
          JSON.stringify(mergedCategories) !== JSON.stringify(cloudCategories);

        const sealedLocalRows = await sealAllRecordsForStorage(
          activeVault.id,
          activeVault.saltHex,
          mergedRecords,
          mergedCategories
        );

        if (!needPush) {
          // Pure fast-forward pull
          const now = Date.now();
          const nextSyncState: SyncStateRow = {
            userId: cloudUser.id,
            vaultId: activeVault.id,
            lastSyncedRevision: cloudRow.revision,
            highestSeenRevision: Math.max(syncState?.highestSeenRevision ?? 0, cloudRow.revision),
            highestSeenEnvelopeVersion: Math.max(
              syncState?.highestSeenEnvelopeVersion ?? 0,
              cloudRow.envelope_version
            ),
            highestSeenRecoveryVersion: Math.max(
              syncState?.highestSeenRecoveryVersion ?? 0,
              cloudRow.recovery_version
            ),
            lastSyncedAt: now,
            deviceId: devId
          };
          await storageManager.replaceVaultRecordsAtomic(null, activeVault, sealedLocalRows, nextSyncState);
          syncRetryScheduler.reset();
          set({
            records: mergedRecords,
            categories: mergedCategories,
            analytics: analyzeVaultHealth(
              mergedRecords,
              get().preferences.passwordAgeThresholdDays
            ),
            syncStatus: 'synced',
            syncError: null,
            lastSyncedAt: now,
            lastSyncedRevision: cloudRow.revision
          });
          return;
        }

        // Push merged state via atomic SQL CAS
        const targetRevision = cloudRow.revision + 1;
        const plaintext = serializeCloudVaultPlaintext({
          vaultName: activeVault.name,
          vaultColor: activeVault.color,
          records: mergedRecords,
          categories: mergedCategories
        });
        const sealedCloud = await cryptoBridge.sealCloudPayload(
          activeVault.id,
          activeVault.saltHex,
          cloudUser.id,
          targetRevision,
          localEnvVer,
          SCHEMA_VERSION,
          plaintext
        );

        const rpcRes = await pushCloudVaultRevision({
          expectedRevision: cloudRow.revision,
          vaultId: activeVault.id,
          primaryWrappedDek: activeVault.primaryWrappedDek,
          recoveryWrappedDek: activeVault.recoveryWrappedDek,
          saltHex: activeVault.saltHex,
          kdfParams: activeVault.kdfParams,
          envelopeVersion: localEnvVer,
          recoveryVersion: Math.max(localRecVer, cloudRow.recovery_version),
          schemaVersion: SCHEMA_VERSION,
          ciphertext: sealedCloud.ciphertext,
          nonce: sealedCloud.nonce
        });

        if (rpcRes.status === 'ok') {
          const rev = rpcRes.revision ?? targetRevision;
          const now = Date.now();
          const nextSyncState: SyncStateRow = {
            userId: cloudUser.id,
            vaultId: activeVault.id,
            lastSyncedRevision: rev,
            highestSeenRevision: Math.max(syncState?.highestSeenRevision ?? 0, rev),
            highestSeenEnvelopeVersion: Math.max(
              syncState?.highestSeenEnvelopeVersion ?? 0,
              rpcRes.envelope_version ?? localEnvVer
            ),
            highestSeenRecoveryVersion: Math.max(
              syncState?.highestSeenRecoveryVersion ?? 0,
              rpcRes.recovery_version ?? localRecVer
            ),
            lastSyncedAt: now,
            deviceId: devId
          };

          await storageManager.replaceVaultRecordsAtomic(null, activeVault, sealedLocalRows, nextSyncState);
          syncRetryScheduler.reset();
          set({
            records: mergedRecords,
            categories: mergedCategories,
            analytics: analyzeVaultHealth(
              mergedRecords,
              get().preferences.passwordAgeThresholdDays
            ),
            syncStatus: 'synced',
            syncError: null,
            lastSyncedAt: now,
            lastSyncedRevision: rev
          });
        } else if (rpcRes.status === 'mfa_required') {
          syncRetryScheduler.reset();
          set({
            syncStatus: 'mfa_required',
            syncError: 'TOTP 2FA verification required to push vault changes.'
          });
        } else if (rpcRes.status === 'conflict') {
          set({ syncStatus: 'pending' });
          syncRetryScheduler.schedule(() => get().syncWithCloud());
        } else {
          throw new Error('Unauthorized cloud sync push.');
        }
        });
      } catch (e: any) {
        const msg = e?.message || 'Cloud sync failed.';
        if (isSecurityOrFatalSyncError(msg)) {
          syncRetryScheduler.reset();
          set({
            syncStatus:
              msg.includes('AAL2_REQUIRED') || msg.includes('MFA_REQUIRED')
                ? 'mfa_required'
                : 'error',
            syncError: msg
          });
        } else {
          set({ syncStatus: 'pending', syncError: msg });
          syncRetryScheduler.schedule(() => get().syncWithCloud());
        }
      }
    };

    const current = runSync().finally(() => {
      if (inFlightSync === current) {
        inFlightSync = null;
      }
    });
    inFlightSync = current;
    await current;
  },

  resolveDualDataConflict: async (mode, opts) => {
    const { cloudUser, activeVault, isUnlocked, pendingConflictCloudRow } = get();
    if (!cloudUser || !pendingConflictCloudRow) {
      throw new Error('No dual-data conflict to resolve.');
    }

    const cloudRow = pendingConflictCloudRow;
    assertServerRowSafety(cloudRow, await storageManager.getSyncState(cloudUser.id));

    if (mode === 'keep_cloud') {
      if (activeVault) {
        await storageManager.deleteVault(activeVault.id);
      }
      await get().lockVault();
      set({
        pendingCloudEnvelope: cloudRow,
        pendingConflictCloudRow: null,
        syncStatus: 'pending, unlock to sync',
        syncError: null
      });
      if (opts?.cloudPassword) {
        await get().unlockCloudVaultWithPassword(opts.cloudPassword);
      } else if (opts?.cloudRecoveryKeyHex) {
        await get().unlockCloudVaultWithRecovery(opts.cloudRecoveryKeyHex);
      }
      await get().refreshVaults();
      return {};
    }

    if (!isUnlocked || !activeVault) {
      throw new Error('Local vault must be unlocked to merge or keep local data.');
    }

    if (mode === 'merge') {
      if (!opts?.cloudPassword && !opts?.cloudRecoveryKeyHex) {
        throw new Error('Unlock cloud vault with its Master Password or Recovery Key to merge.');
      }

      const localRows = await storageManager.getEncryptedRecords(activeVault.id);
      const devId = get().deviceId || (await storageManager.getOrCreateDeviceId());

      const merged = await cryptoBridge.mergeCloudWithLocal({
        localVaultId: activeVault.id,
        localSaltHex: activeVault.saltHex,
        userId: cloudUser.id,
        deviceId: devId,
        localRows,
        cloudRow,
        cloudPassword: opts.cloudPassword,
        cloudRecoveryKeyHex: opts.cloudRecoveryKeyHex
      });

      const rpcRes = await pushCloudVaultRevision({
        expectedRevision: cloudRow.revision,
        vaultId: cloudRow.vault_id,
        primaryWrappedDek: cloudRow.primary_wrapped_dek,
        recoveryWrappedDek: cloudRow.recovery_wrapped_dek,
        saltHex: cloudRow.salt_hex,
        kdfParams: cloudRow.kdf_params,
        envelopeVersion: cloudRow.envelope_version,
        recoveryVersion: cloudRow.recovery_version,
        schemaVersion: cloudRow.schema_version,
        ciphertext: merged.cloudSealedPayload.ciphertext,
        nonce: merged.cloudSealedPayload.nonce
      });

      if (rpcRes.status !== 'ok') {
        throw new Error('Cloud conflict occurred during merge; retry merge.');
      }

      const now = Date.now();
      const cloudMeta: VaultMetadata = {
        id: cloudRow.vault_id,
        name: activeVault.name || 'VaultForge Vault',
        color: activeVault.color || '#2F6BFF',
        saltHex: cloudRow.salt_hex,
        kdfParams: cloudRow.kdf_params,
        primaryWrappedDek: cloudRow.primary_wrapped_dek,
        recoveryWrappedDek: cloudRow.recovery_wrapped_dek || activeVault.recoveryWrappedDek,
        ownerUserId: cloudUser.id,
        envelopeVersion: cloudRow.envelope_version,
        recoveryVersion: cloudRow.recovery_version,
        preferredAuthMethod: 'password',
        createdAt: activeVault.createdAt,
        updatedAt: now
      };

      const rowsToSave = merged.categoriesRow
        ? [...merged.sealedLocalRows, merged.categoriesRow]
        : merged.sealedLocalRows;

      const rev = rpcRes.revision ?? merged.targetRevision;
      await storageManager.replaceVaultRecordsAtomic(
        activeVault.id,
        cloudMeta,
        rowsToSave,
        {
          userId: cloudUser.id,
          vaultId: cloudMeta.id,
          lastSyncedRevision: rev,
          highestSeenRevision: rev,
          highestSeenEnvelopeVersion: cloudRow.envelope_version,
          highestSeenRecoveryVersion: cloudRow.recovery_version,
          lastSyncedAt: now,
          deviceId: devId
        }
      );

      set({
        activeVault: cloudMeta,
        records: merged.mergedRecords,
        categories: merged.mergedCategories,
        analytics: analyzeVaultHealth(
          merged.mergedRecords,
          get().preferences.passwordAgeThresholdDays
        ),
        pendingConflictCloudRow: null,
        syncStatus: 'synced',
        syncError: null,
        lastSyncedAt: now,
        lastSyncedRevision: rev
      });
      await get().refreshVaults();
      return { conflictCopyCount: merged.conflictCopyCount };
    }

    // mode === 'keep_local'
    if (!opts?.localPassword) {
      throw new Error('Confirm your local Master Password to overwrite the cloud vault with local data.');
    }

    const oldSaltHex = activeVault.saltHex;
    const targetEnvVer = cloudRow.envelope_version + 1;
    const targetRecVer = cloudRow.recovery_version + 1;

    const rotatedPrimary = await cryptoBridge.rewrapDek(
      activeVault.id,
      oldSaltHex,
      activeVault.kdfParams,
      activeVault.primaryWrappedDek,
      opts.localPassword,
      opts.localPassword,
      opts.customKdfParams || activeVault.kdfParams,
      {
        userId: cloudUser.id,
        currentEnvelopeVersion: activeVault.envelopeVersion ?? 1,
        minEnvelopeVersion: targetEnvVer
      }
    );

    const rotatedRecovery = await cryptoBridge.rotateRecoveryEnvelope(
      activeVault.id,
      oldSaltHex,
      cloudUser.id,
      targetRecVer,
      opts.customKdfParams
    );

    await cryptoBridge.commitSessionSalt(activeVault.id, oldSaltHex, rotatedPrimary.newSaltHex);

    const now = Date.now();
    const nextMeta: VaultMetadata = {
      ...activeVault,
      ownerUserId: cloudUser.id,
      saltHex: rotatedPrimary.newSaltHex,
      kdfParams: rotatedPrimary.newKdfParams,
      primaryWrappedDek: rotatedPrimary.newPrimaryWrappedDek,
      recoveryWrappedDek: rotatedRecovery.recoveryWrappedDek,
      envelopeVersion: rotatedPrimary.newEnvelopeVersion,
      recoveryVersion: rotatedRecovery.recoveryVersion,
      updatedAt: now
    };

    const plaintext = serializeCloudVaultPlaintext({
      vaultName: nextMeta.name,
      vaultColor: nextMeta.color,
      records: get().records,
      categories: get().categories
    });
    const targetRevision = cloudRow.revision + 1;
    const sealed = await cryptoBridge.sealCloudPayload(
      nextMeta.id,
      nextMeta.saltHex,
      cloudUser.id,
      targetRevision,
      nextMeta.envelopeVersion!,
      SCHEMA_VERSION,
      plaintext
    );

    const rpcRes = await pushCloudVaultRevision({
      expectedRevision: cloudRow.revision,
      vaultId: nextMeta.id,
      primaryWrappedDek: nextMeta.primaryWrappedDek,
      recoveryWrappedDek: nextMeta.recoveryWrappedDek,
      saltHex: nextMeta.saltHex,
      kdfParams: nextMeta.kdfParams,
      envelopeVersion: nextMeta.envelopeVersion!,
      recoveryVersion: nextMeta.recoveryVersion!,
      schemaVersion: SCHEMA_VERSION,
      ciphertext: sealed.ciphertext,
      nonce: sealed.nonce
    });

    if (rpcRes.status !== 'ok') {
      throw new Error('Cloud conflict while pushing Keep Local; retry sync.');
    }

    const sealedLocalRows = await sealAllRecordsForStorage(
      nextMeta.id,
      nextMeta.saltHex,
      get().records,
      get().categories
    );
    const devId = get().deviceId || (await storageManager.getOrCreateDeviceId());
    const rev = rpcRes.revision ?? targetRevision;

    await storageManager.replaceVaultRecordsAtomic(null, nextMeta, sealedLocalRows, {
      userId: cloudUser.id,
      vaultId: nextMeta.id,
      lastSyncedRevision: rev,
      highestSeenRevision: rev,
      highestSeenEnvelopeVersion: nextMeta.envelopeVersion!,
      highestSeenRecoveryVersion: nextMeta.recoveryVersion!,
      lastSyncedAt: now,
      deviceId: devId
    });

    set({
      activeVault: nextMeta,
      pendingConflictCloudRow: null,
      syncStatus: 'synced',
      syncError: null,
      lastSyncedAt: now,
      lastSyncedRevision: rev
    });
    await get().refreshVaults();
    return { newRecoveryKeyHex: rotatedRecovery.recoveryKeyHex };
  },

  resolveRemoteDeletion: async (mode) => {
    const { cloudUser, activeVault, isUnlocked } = get();
    if (!cloudUser) throw new Error('Not signed in.');

    if (mode === 'wipe_local') {
      await get().wipeLocalAccountData(activeVault?.id);
      set({ syncStatus: 'offline', syncError: null });
      return;
    }

    if (!isUnlocked || !activeVault) {
      throw new Error('Unlock your local vault first to re-upload it to the cloud.');
    }

    await storageManager.deleteSyncState(cloudUser.id);
    set({ syncStatus: 'pending', syncError: null });
    await get().syncWithCloud();
  },

  deleteCloudVaultData: async (options) => {
    const { cloudUser, activeVault } = get();
    if (!cloudUser) throw new Error('Not signed in.');

    const res = await deleteCloudVaultRow(cloudUser.id);
    if (res.status === 'mfa_required') {
      syncRetryScheduler.reset();
      set({
        syncStatus: 'mfa_required',
        syncError:
          'AAL2_REQUIRED: Verify your 6-digit TOTP authenticator code before deleting cloud vault data.'
      });
      return res;
    }

    if (res.status === 'not_found') {
      return res;
    }

    await storageManager.deleteSyncState(cloudUser.id);

    if (options?.wipeLocal) {
      await get().wipeLocalAccountData(activeVault?.id);
    }

    set({
      syncStatus: options?.wipeLocal ? 'offline' : 'synced',
      syncError: null,
      lastSyncedAt: null,
      lastSyncedRevision: 0,
      pendingCloudEnvelope: null,
      pendingConflictCloudRow: null
    });
    return res;
  },

  wipeLocalAccountData: async (vaultId) => {
    await get().lockVault();
    if (vaultId) {
      await storageManager.deleteVault(vaultId);
    } else {
      await storageManager.wipeAllLocalData();
    }
    set({
      availableVaults: [],
      pendingCloudEnvelope: null,
      pendingConflictCloudRow: null,
      accountMismatchVaultId: null
    });
    await get().refreshVaults();
  },

  setBreachCheckOptIn: async (enabled) => {
    await get().updatePreferences({ breachCheckOptIn: enabled });
    if (!enabled) {
      abortAndClearBreachState();
      set({
        breachResults: {},
        isCheckingBreaches: false,
        breachCheckNotice: null,
        breachSummary: null
      });
    }
  },

  cancelBreachCheck: () => {
    activeBreachRunId += 1;
    if (activeBreachController) {
      activeBreachController.abort();
      activeBreachController = null;
    }
    set({ isCheckingBreaches: false });
  },

  checkPasswordBreaches: async (options) => {
    const { isUnlocked, activeVault, preferences, records } = get();
    if (!isUnlocked || !activeVault) {
      set({ isCheckingBreaches: false, breachCheckNotice: 'Vault is locked.' });
      return {
        skippedOffline: false,
        aborted: true,
        checkedCount: 0,
        breachedCount: 0,
        unavailableCount: 0,
        cappedCount: 0,
        uniquePrefixesQueried: 0
      };
    }

    if (!preferences.breachCheckOptIn) {
      set({
        isCheckingBreaches: false,
        breachCheckNotice: 'Enable the opt-in breach check toggle before running a check.'
      });
      return {
        skippedOffline: false,
        aborted: true,
        checkedCount: 0,
        breachedCount: 0,
        unavailableCount: 0,
        cappedCount: 0,
        uniquePrefixesQueried: 0
      };
    }

    if (activeBreachController) {
      activeBreachController.abort();
    }
    const controller = new AbortController();
    activeBreachController = controller;
    const myRunId = ++activeBreachRunId;
    const sessionVaultId = activeVault.id;
    const sessionSaltHex = activeVault.saltHex;

    const logins = records.filter(
      (r): r is LoginCredential => r.type === 'login' && !r.isDeleted && Boolean(r.password)
    );

    set({ isCheckingBreaches: true, breachCheckNotice: null });

    try {
      const summary = await runBreachCheckBatch({
        vaultId: sessionVaultId,
        saltHex: sessionSaltHex,
        logins,
        signal: controller.signal,
        ...options,
        onStatusUpdate: (updates) => {
          const st = get();
          if (
            controller.signal.aborted ||
            activeBreachRunId !== myRunId ||
            !st.isUnlocked ||
            st.activeVault?.id !== sessionVaultId ||
            st.activeVault?.saltHex !== sessionSaltHex
          ) {
            return;
          }

          const nextMap = { ...st.breachResults };
          for (const u of updates) {
            const currentRec = st.records.find(
              (r): r is LoginCredential => r.id === u.recordId && r.type === 'login' && !r.isDeleted
            );
            // Discard stale updates if item was deleted or password changed in-flight
            if (!currentRec || getRecordPasswordVersionTs(currentRec) !== u.passwordVersionTs) {
              continue;
            }
            nextMap[u.recordId] = u;
          }
          set({ breachResults: nextMap });
        }
      });

      const finalState = get();
      if (
        controller.signal.aborted ||
        activeBreachRunId !== myRunId ||
        !finalState.isUnlocked ||
        finalState.activeVault?.id !== sessionVaultId ||
        finalState.activeVault?.saltHex !== sessionSaltHex
      ) {
        return {
          ...summary,
          aborted: true
        };
      }

      let notice: string | null = null;
      if (summary.skippedOffline) {
        notice = 'Offline: breach check skipped (no network connection).';
      } else if (summary.cappedCount > 0) {
        notice = `Checked up to ${options?.maxBatchPrefixes ?? 25} unique hash prefixes; ${summary.cappedCount} additional item(s) remain Not Checked.`;
      }

      set({
        isCheckingBreaches: false,
        breachSummary: summary,
        breachCheckNotice: notice
      });
      return summary;
    } catch {
      if (activeBreachRunId === myRunId && get().isUnlocked) {
        set({
          isCheckingBreaches: false,
          breachCheckNotice: 'Breach check could not complete; unchecked/failed items remain unknown.'
        });
      }
      return {
        skippedOffline: false,
        aborted: controller.signal.aborted,
        checkedCount: 0,
        breachedCount: 0,
        unavailableCount: 0,
        cappedCount: 0,
        uniquePrefixesQueried: 0
      };
    } finally {
      if (activeBreachController === controller) {
        activeBreachController = null;
      }
    }
  }
}));

async function persistCategoriesRecord(
  vault: VaultMetadata,
  categories: VaultCategory[],
  enqueueForSync = false,
  ownerUserId?: string
): Promise<void> {
  const catRecordId = `vf_categories_${vault.id}`;
  const now = Date.now();
  const plaintext = JSON.stringify({
    type: 'vault_categories',
    categories,
    updatedAt: now
  });

  const { payload, digestHex } = await cryptoBridge.sealRecord(
    vault.id,
    vault.saltHex,
    catRecordId,
    plaintext
  );

  const row: EncryptedRecordRow = {
    id: catRecordId,
    vaultId: vault.id,
    type: 'vault_categories',
    encryptedPayload: payload,
    createdAt: now,
    updatedAt: now,
    isDeleted: false,
    isFavorite: false,
    category: '',
    digestHex
  };

  assertNotRotating(vault.id);
  await storageManager.saveRecordsAtomic(vault.id, vault.saltHex, [row], {
    enqueueForSync,
    ownerUserId: ownerUserId || vault.ownerUserId
  });
}

// Subscribe to cross-tab force-lock broadcasts
if (typeof window !== 'undefined') {
  subscribeForceLock((msg) => {
    const state = useVaultStore.getState();
    if (state.isUnlocked && state.activeVault?.id === msg.vaultId) {
      void state.lockVault();
    }
  });
}
