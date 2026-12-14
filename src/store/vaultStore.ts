/**
 * VAULTFORGE — Master Vault State Management
 * Zero raw DEK/KEK material stored in main-thread state.
 * All encryption, decryption, wrapping, and backup re-sealing run inside the isolated worker.
 */

import { create } from 'zustand';
import { cryptoBridge } from '../crypto/bridge';
import type { BackupPackage, KdfParams } from '../crypto/types';
import {
  storageManager,
  DEFAULT_PREFERENCES,
  type VaultMetadata,
  type EncryptedRecordRow,
  type AuditEventRow,
  type VaultPreferences
} from '../storage/indexedDb';
import type { DecryptedRecord, NewRecordInput, VaultAnalytics, VaultCategory } from '../types/vault';
import { analyzeVaultHealth } from '../utils/securityAnalysis';
import { clearClipboardNow } from '../utils/clipboardManager';
import { broadcastForceLock, subscribeForceLock } from '../utils/crossTabSync';

function generateCsprngId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const rotatingVaults = new Set<string>();

function assertNotRotating(vaultId: string) {
  if (rotatingVaults.has(vaultId) || storageManager.isVaultRotating(vaultId)) {
    throw new Error('ROTATION_IN_PROGRESS: Vault write blocked while master password rotation is in progress.');
  }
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

  refreshVaults: () => Promise<void>;
  createVault: (
    name: string,
    color: string,
    masterPassword: string,
    customKdfParams?: Partial<KdfParams>
  ) => Promise<{ recoveryKeyHex: string; vaultId: string }>;
  unlockVault: (vaultId: string, masterPassword: string) => Promise<boolean>;
  unlockWithRecoveryKey: (vaultId: string, recoveryKeyHex: string) => Promise<boolean>;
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
    backupPackage: BackupPackage,
    credentials: { password?: string; recoveryKeyHex?: string }
  ) => Promise<{ importedCount: number; categoriesMerged: number }>;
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

  refreshVaults: async () => {
    try {
      const vaults = await storageManager.getAllVaults();
      const prefs = await storageManager.getPreferences();
      set({ availableVaults: vaults, preferences: prefs });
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

      const created = await cryptoBridge.createVault(vaultId, masterPassword, calibrated);

      const newVault: VaultMetadata = {
        id: vaultId,
        name,
        color,
        saltHex: created.saltHex,
        kdfParams: created.kdfParams,
        primaryWrappedDek: created.primaryWrappedDek,
        recoveryWrappedDek: created.recoveryWrappedDek,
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
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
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

      const encryptedRows = await storageManager.getEncryptedRecords(vaultId);
      let unlockedResult;
      try {
        unlockedResult = await cryptoBridge.unlockWithPassword(
          vaultId,
          rawVault.saltHex,
          rawVault.kdfParams,
          rawVault.primaryWrappedDek,
          masterPassword,
          encryptedRows
        );
      } catch {
        set({ isLoading: false, errorMessage: 'Invalid master password or corrupted envelope' });
        return false;
      }

      // Strip any legacy PIN / Iris / Gov-ID / WebAuthn fields after successful Master Password unlock
      const cleanedVault =
        (await storageManager.stripLegacyMetadataAtomic(vaultId, rawVault.saltHex)) || rawVault;

      const auditEvents = await storageManager.getAuditEvents(vaultId);
      const analytics = analyzeVaultHealth(
        unlockedResult.records,
        get().preferences.passwordAgeThresholdDays
      );

      set({
        activeVault: cleanedVault,
        isUnlocked: true,
        records: unlockedResult.records,
        categories: unlockedResult.categories,
        analytics,
        auditEvents,
        isLoading: false,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      await get().logAudit('AUTH', 'INFO', `Vault "${cleanedVault.name}" unlocked`);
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

      const encryptedRows = await storageManager.getEncryptedRecords(vaultId);
      let unlockedResult;
      try {
        unlockedResult = await cryptoBridge.unlockWithRecovery(
          vaultId,
          rawVault.saltHex,
          rawVault.recoveryWrappedDek,
          recoveryKeyHex,
          encryptedRows
        );
      } catch {
        set({ isLoading: false, errorMessage: 'Invalid emergency recovery key' });
        return false;
      }

      const cleanedVault =
        (await storageManager.stripLegacyMetadataAtomic(vaultId, rawVault.saltHex)) || rawVault;

      const auditEvents = await storageManager.getAuditEvents(vaultId);
      const analytics = analyzeVaultHealth(
        unlockedResult.records,
        get().preferences.passwordAgeThresholdDays
      );

      set({
        activeVault: cleanedVault,
        isUnlocked: true,
        records: unlockedResult.records,
        categories: unlockedResult.categories,
        analytics,
        auditEvents,
        isLoading: false,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().logAudit('AUTH', 'WARNING', 'Vault unlocked via Emergency Recovery Key');
      return true;
    } catch (e: any) {
      set({ isLoading: false, errorMessage: e?.message || 'Invalid recovery key' });
      return false;
    }
  },

  lockVault: async () => {
    await cryptoBridge.lockSession();
    set({
      isUnlocked: false,
      records: [],
      categories: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null,
      autoLockRemainingSeconds: 0
    });
  },

  panicLock: async () => {
    await cryptoBridge.panicLock();
    await clearClipboardNow();
    set({
      isUnlocked: false,
      records: [],
      categories: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null,
      autoLockRemainingSeconds: 0
    });
  },

  updateActivity: () => {
    set({
      lastActivity: Date.now(),
      autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
    });
  },

  addRecord: async (recordData) => {
    const { activeVault, isUnlocked, records } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const now = Date.now();
    const id = generateCsprngId('rec');
    const fav = Boolean(recordData.isFavorite ?? recordData.favorite ?? false);

    const fullRecord: DecryptedRecord = {
      ...recordData,
      id,
      vaultId: activeVault.id,
      isFavorite: fav,
      favorite: fav,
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

    assertNotRotating(activeVault.id);
    await storageManager.saveRecordsAtomic(activeVault.id, activeVault.saltHex, [row]);

    const updatedRecords = [...records, fullRecord];
    set({
      records: updatedRecords,
      analytics: analyzeVaultHealth(updatedRecords, get().preferences.passwordAgeThresholdDays)
    });
    await get().logAudit('RECORD', 'INFO', `Created ${fullRecord.type} item "${fullRecord.title}"`, id);
  },

  updateRecord: async (updatedRecord) => {
    const { activeVault, isUnlocked, records } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const existing = records.find((r) => r.id === updatedRecord.id);
    const now = Date.now();
    const fav = Boolean(updatedRecord.isFavorite ?? updatedRecord.favorite ?? false);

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

    const modifiedRecord: DecryptedRecord = {
      ...updatedRecord,
      isFavorite: fav,
      favorite: fav,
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
      isDeleted: Boolean(modifiedRecord.isDeleted),
      isFavorite: fav,
      category: modifiedRecord.category || '',
      digestHex
    };

    assertNotRotating(activeVault.id);
    await storageManager.saveRecordsAtomic(activeVault.id, activeVault.saltHex, [row]);

    const updatedList = records.map((r) => (r.id === modifiedRecord.id ? modifiedRecord : r));
    set({
      records: updatedList,
      analytics: analyzeVaultHealth(updatedList, get().preferences.passwordAgeThresholdDays)
    });
    await get().logAudit('RECORD', 'INFO', `Updated item "${modifiedRecord.title}"`, modifiedRecord.id);
  },

  deleteRecord: async (id, permanent = false) => {
    const { activeVault, isUnlocked, records } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const target = records.find((r) => r.id === id);
    if (!target) return;

    if (permanent) {
      await storageManager.deleteEncryptedRecordAtomic(activeVault.id, activeVault.saltHex, id);
      const filtered = records.filter((r) => r.id !== id);
      set({
        records: filtered,
        analytics: analyzeVaultHealth(filtered, get().preferences.passwordAgeThresholdDays)
      });
      await get().logAudit('RECORD', 'WARNING', `Permanently deleted item "${target.title}"`, id);
    } else {
      await get().updateRecord({ ...target, isDeleted: true });
    }
  },

  restoreRecord: async (id) => {
    const { records } = get();
    const target = records.find((r) => r.id === id);
    if (!target) return;
    await get().updateRecord({ ...target, isDeleted: false });
  },

  addCategory: async (name, color) => {
    const { activeVault, isUnlocked, categories } = get();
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
    await persistCategoriesRecord(activeVault, nextCategories);
    set({ categories: nextCategories });
    return newCat;
  },

  updateCategory: async (id, updates) => {
    const { activeVault, isUnlocked, categories } = get();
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
    await persistCategoriesRecord(activeVault, nextCategories);
    set({ categories: nextCategories });
  },

  deleteCategory: async (id) => {
    const { activeVault, isUnlocked, categories } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    // Deleting a category NEVER deletes its items; items stay intact and become uncategorized.
    const nextCategories = categories.filter((c) => c.id !== id);
    await persistCategoriesRecord(activeVault, nextCategories);
    set({ categories: nextCategories });
  },

  importBackup: async (backupPackage, credentials) => {
    const { activeVault, isUnlocked, categories, records } = get();
    if (!activeVault || !isUnlocked) throw new Error('Vault is locked');
    assertNotRotating(activeVault.id);

    const result = await cryptoBridge.importBackup(
      activeVault.id,
      activeVault.saltHex,
      backupPackage,
      {
        password: credentials.password,
        recoveryKeyHex: credentials.recoveryKeyHex,
        existingCategories: categories
      }
    );

    const rowsToPersist: EncryptedRecordRow[] = [...result.sealedRows];
    if (result.categoriesRow) {
      rowsToPersist.push(result.categoriesRow);
    }

    assertNotRotating(activeVault.id);
    if (rowsToPersist.length > 0) {
      await storageManager.saveRecordsAtomic(activeVault.id, activeVault.saltHex, rowsToPersist);
    }

    const nextRecords = [...records, ...result.decryptedItems];
    const nextCategories = result.categoriesRow ? result.mergedCategories : categories;

    set({
      records: nextRecords,
      categories: nextCategories,
      analytics: analyzeVaultHealth(nextRecords, get().preferences.passwordAgeThresholdDays)
    });

    await get().logAudit(
      'BACKUP',
      'INFO',
      `Imported ${result.decryptedItems.length} encrypted records cleanly`
    );

    return {
      importedCount: result.decryptedItems.length,
      categoriesMerged: result.categoriesRow ? result.mergedCategories.length - categories.length : 0
    };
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
        recoveryWrappedDek: activeVault.recoveryWrappedDek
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
    const { activeVault, isUnlocked } = get();
    if (!activeVault || !isUnlocked) return false;

    const oldSaltHex = activeVault.saltHex;
    rotatingVaults.add(activeVault.id);
    set({ isRotatingPassword: true, errorMessage: null });

    try {
      // 1. Verify current password & re-wrap DEK inside worker (does NOT re-encrypt items)
      const rotated = await cryptoBridge.rewrapDek(
        activeVault.id,
        oldSaltHex,
        activeVault.kdfParams,
        activeVault.primaryWrappedDek,
        currentPassword,
        newPassword,
        customKdfParams
      );

      // 2. Commit new saltHex, kdfParams, primaryWrappedDek, updatedAt in a single atomic IDB transaction
      const updatedVault = await storageManager.rotateMasterPasswordAtomic(
        activeVault.id,
        oldSaltHex,
        {
          newSaltHex: rotated.newSaltHex,
          newKdfParams: rotated.newKdfParams,
          newPrimaryWrappedDek: rotated.newPrimaryWrappedDek,
          updatedAt: Date.now()
        }
      );

      // 3. Advance worker session salt to match committed IDB metadata
      await cryptoBridge.commitSessionSalt(activeVault.id, oldSaltHex, updatedVault.saltHex);

      // 4. Broadcast cross-tab force-lock so all other open tabs wipe memory immediately
      broadcastForceLock(activeVault.id, updatedVault.saltHex);

      set({ activeVault: updatedVault, isRotatingPassword: false });
      await get().refreshVaults();
      await get().logAudit(
        'VAULT',
        'WARNING',
        'Master password updated and DEK envelope re-wrapped with fresh salt'
      );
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
  }
}));

async function persistCategoriesRecord(
  vault: VaultMetadata,
  categories: VaultCategory[]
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
  await storageManager.saveRecordsAtomic(vault.id, vault.saltHex, [row]);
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
