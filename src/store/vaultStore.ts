/**
 * VAULTFORGE — Master Vault State Management (Stage 1 Compile-Safe Baseline)
 */

import { create } from 'zustand';
import { cryptoBridge } from '../crypto/bridge';
import {
  storageManager,
  type VaultMetadata,
  type EncryptedRecordRow,
  type AuditEventRow,
  type VaultPreferences
} from '../storage/indexedDb';
import type { DecryptedRecord, NewRecordInput, VaultAnalytics } from '../types/vault';
import { analyzeVaultHealth } from '../utils/securityAnalysis';

function generateCsprngId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

interface VaultState {
  availableVaults: VaultMetadata[];
  activeVault: VaultMetadata | null;
  isUnlocked: boolean;
  activeDekHex: string | null;
  records: DecryptedRecord[];
  analytics: VaultAnalytics;
  auditEvents: AuditEventRow[];
  preferences: VaultPreferences;
  lastActivity: number;
  autoLockRemainingSeconds: number;
  isLoading: boolean;
  errorMessage: string | null;

  refreshVaults: () => Promise<void>;
  createVault: (
    name: string,
    color: string,
    masterPassword: string,
    customKdfParams?: { opslimit: number; memlimit: number }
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
  changeMasterPassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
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
  activeDekHex: null,
  records: [],
  analytics: analyzeVaultHealth([], 180),
  auditEvents: [],
  preferences: {
    autoLockMinutes: 10,
    clipboardClearSeconds: 30,
    lowGraphicsMode: false,
    passwordAgeThresholdDays: 180
  },
  lastActivity: Date.now(),
  autoLockRemainingSeconds: 600,
  isLoading: false,
  errorMessage: null,

  refreshVaults: async () => {
    try {
      const vaults = await storageManager.getAllVaults(false);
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
      const defaultKdf = await cryptoBridge.calibrateKdf();
      const kdfParams = {
        opslimit: customKdfParams?.opslimit || defaultKdf.opslimit,
        memlimit: customKdfParams?.memlimit || defaultKdf.memlimit,
        algorithm: defaultKdf.algorithm
      };

      const saltGen = await cryptoBridge.generateDek();
      const saltHex = saltGen.dekHex.slice(0, 32);

      const { kekHex } = await cryptoBridge.deriveKek(masterPassword, saltHex, kdfParams);
      const { dekHex } = await cryptoBridge.generateDek();
      const { wrapped: primaryWrappedDek } = await cryptoBridge.wrapKey(dekHex, kekHex);

      const recoverySecretGen = await cryptoBridge.generateDek();
      const recoveryKeyHex = recoverySecretGen.dekHex;
      const { hashHex: recoveryKekHex } = await cryptoBridge.hashDigest(
        `VF_RECOVERY_KEY_DERIVATION:${recoveryKeyHex}`
      );
      const { wrapped: recoveryWrappedDek } = await cryptoBridge.wrapKey(
        dekHex,
        recoveryKekHex,
        'VAULTFORGE_RECOVERY_ENVELOPE_V1'
      );

      const now = Date.now();
      const vaultId = generateCsprngId('vf');

      const newVault: VaultMetadata = {
        id: vaultId,
        name,
        color,
        saltHex,
        kdfParams,
        primaryWrappedDek,
        recoveryWrappedDek,
        preferredAuthMethod: 'password',
        createdAt: now,
        updatedAt: now
      };

      await storageManager.saveVaultMetadata(newVault, false);

      const genesisHash = '0000000000000000000000000000000000000000000000000000000000000000';
      const eventDesc = `Vault "${name}" created with Argon2id`;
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
      await storageManager.logAuditEvent(auditEvent, false);

      set({
        activeVault: newVault,
        isUnlocked: true,
        activeDekHex: dekHex,
        records: [],
        analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
        auditEvents: [auditEvent],
        isLoading: false,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().refreshVaults();
      return { recoveryKeyHex, vaultId };
    } catch (e: any) {
      set({ isLoading: false, errorMessage: e?.message || 'Failed to create vault' });
      throw e;
    }
  },

  unlockVault: async (vaultId, masterPassword) => {
    set({ isLoading: true, errorMessage: null });
    try {
      await cryptoBridge.init();
      const rawVault = await storageManager.getVaultMetadata(vaultId, false);
      if (!rawVault) throw new Error('Vault not found on this device');

      const { kekHex } = await cryptoBridge.deriveKek(masterPassword, rawVault.saltHex, rawVault.kdfParams);
      let dekHex: string;
      try {
        const unwrapped = await cryptoBridge.unwrapKey(rawVault.primaryWrappedDek, kekHex);
        dekHex = unwrapped.dekHex;
      } catch {
        set({ isLoading: false, errorMessage: 'Invalid master password or corrupted envelope' });
        return false;
      }

      // Strip any legacy PIN/Iris/Gov-ID/Biometric fields after successful Master Password unlock
      const vault: VaultMetadata = {
        id: rawVault.id,
        name: rawVault.name,
        color: rawVault.color,
        saltHex: rawVault.saltHex,
        kdfParams: rawVault.kdfParams,
        primaryWrappedDek: rawVault.primaryWrappedDek,
        recoveryWrappedDek: rawVault.recoveryWrappedDek,
        createdAt: rawVault.createdAt,
        updatedAt: rawVault.updatedAt,
        preferredAuthMethod: 'password'
      };
      const rawAny = rawVault as unknown as Record<string, unknown>;
      if ('pinAuth' in rawAny || 'irisConfig' in rawAny || 'irisAuth' in rawAny || 'govVerification' in rawAny || 'biometricAuth' in rawAny) {
        await storageManager.saveVaultMetadata(vault, false);
      }

      const encryptedRows = await storageManager.getEncryptedRecords(vaultId, false);
      const decryptedRecords: DecryptedRecord[] = [];

      for (const row of encryptedRows) {
        try {
          const { plaintext } = await cryptoBridge.openRecord(row.encryptedPayload, dekHex);
          decryptedRecords.push(JSON.parse(plaintext));
        } catch (decryptErr) {
          console.error(`Record ${row.id} failed AEAD authentication:`, decryptErr);
        }
      }

      const auditEvents = await storageManager.getAuditEvents(vaultId, false);
      const analytics = analyzeVaultHealth(decryptedRecords, get().preferences.passwordAgeThresholdDays);

      set({
        activeVault: vault,
        isUnlocked: true,
        activeDekHex: dekHex,
        records: decryptedRecords,
        analytics,
        auditEvents,
        isLoading: false,
        lastActivity: Date.now(),
        autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
      });

      await get().logAudit('AUTH', 'INFO', `Vault "${vault.name}" unlocked`);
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
      const vault = await storageManager.getVaultMetadata(vaultId, false);
      if (!vault) throw new Error('Vault metadata not found');

      const { hashHex: recoveryKekHex } = await cryptoBridge.hashDigest(
        `VF_RECOVERY_KEY_DERIVATION:${recoveryKeyHex.trim()}`
      );
      const { dekHex } = await cryptoBridge.unwrapKey(
        vault.recoveryWrappedDek,
        recoveryKekHex,
        'VAULTFORGE_RECOVERY_ENVELOPE_V1'
      );

      const encryptedRows = await storageManager.getEncryptedRecords(vaultId, false);
      const decryptedRecords: DecryptedRecord[] = [];

      for (const row of encryptedRows) {
        try {
          const { plaintext } = await cryptoBridge.openRecord(row.encryptedPayload, dekHex);
          decryptedRecords.push(JSON.parse(plaintext));
        } catch (e) {
          console.error(e);
        }
      }

      const auditEvents = await storageManager.getAuditEvents(vaultId, false);
      const analytics = analyzeVaultHealth(decryptedRecords, get().preferences.passwordAgeThresholdDays);

      set({
        activeVault: vault,
        isUnlocked: true,
        activeDekHex: dekHex,
        records: decryptedRecords,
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
    await cryptoBridge.panicLock();
    set({
      isUnlocked: false,
      activeDekHex: null,
      records: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null
    });
  },

  panicLock: async () => {
    await cryptoBridge.panicLock();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText('');
      }
    } catch {
      // Best-effort clear
    }
    set({
      isUnlocked: false,
      activeDekHex: null,
      records: [],
      analytics: analyzeVaultHealth([], get().preferences.passwordAgeThresholdDays),
      activeVault: null
    });
  },

  updateActivity: () => {
    set({
      lastActivity: Date.now(),
      autoLockRemainingSeconds: get().preferences.autoLockMinutes * 60
    });
  },

  addRecord: async (recordData) => {
    const { activeVault, activeDekHex, records } = get();
    if (!activeVault || !activeDekHex) throw new Error('Vault is locked');

    const now = Date.now();
    const id = generateCsprngId('rec');
    const fullRecord: DecryptedRecord = {
      ...recordData,
      id,
      vaultId: activeVault.id,
      createdAt: now,
      updatedAt: now
    } as DecryptedRecord;

    const plaintext = JSON.stringify(fullRecord);
    const ad = `VAULTFORGE_RECORD:${activeVault.id}:${id}`;
    const { payload } = await cryptoBridge.sealRecord(plaintext, activeDekHex, ad);
    const { hashHex: digestHex } = await cryptoBridge.hashDigest(payload.ciphertextHex);

    const row: EncryptedRecordRow = {
      id,
      vaultId: activeVault.id,
      type: fullRecord.type,
      encryptedPayload: payload,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
      isFavorite: fullRecord.isFavorite || false,
      category: fullRecord.category || 'General',
      digestHex
    };

    await storageManager.saveEncryptedRecord(row, false);
    const updatedRecords = [...records, fullRecord];
    set({
      records: updatedRecords,
      analytics: analyzeVaultHealth(updatedRecords, get().preferences.passwordAgeThresholdDays)
    });
  },

  updateRecord: async (updatedRecord) => {
    const { activeVault, activeDekHex, records } = get();
    if (!activeVault || !activeDekHex) throw new Error('Vault is locked');

    const now = Date.now();
    const modifiedRecord = { ...updatedRecord, updatedAt: now };
    const plaintext = JSON.stringify(modifiedRecord);
    const ad = `VAULTFORGE_RECORD:${activeVault.id}:${modifiedRecord.id}`;
    const { payload } = await cryptoBridge.sealRecord(plaintext, activeDekHex, ad);
    const { hashHex: digestHex } = await cryptoBridge.hashDigest(payload.ciphertextHex);

    const row: EncryptedRecordRow = {
      id: modifiedRecord.id,
      vaultId: activeVault.id,
      type: modifiedRecord.type,
      encryptedPayload: payload,
      createdAt: modifiedRecord.createdAt,
      updatedAt: now,
      isDeleted: modifiedRecord.isDeleted,
      isFavorite: modifiedRecord.isFavorite,
      category: modifiedRecord.category || 'General',
      digestHex
    };

    await storageManager.saveEncryptedRecord(row, false);
    const updatedList = records.map((r) => (r.id === modifiedRecord.id ? modifiedRecord : r));
    set({
      records: updatedList,
      analytics: analyzeVaultHealth(updatedList, get().preferences.passwordAgeThresholdDays)
    });
  },

  deleteRecord: async (id, permanent = false) => {
    const { records } = get();
    const target = records.find((r) => r.id === id);
    if (!target) return;

    if (permanent) {
      await storageManager.deleteEncryptedRecord(id, false);
      const filtered = records.filter((r) => r.id !== id);
      set({
        records: filtered,
        analytics: analyzeVaultHealth(filtered, get().preferences.passwordAgeThresholdDays)
      });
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

  changeMasterPassword: async (currentPassword, newPassword) => {
    const { activeVault, activeDekHex } = get();
    if (!activeVault || !activeDekHex) return false;

    try {
      const { kekHex: currentKek } = await cryptoBridge.deriveKek(
        currentPassword,
        activeVault.saltHex,
        activeVault.kdfParams
      );
      await cryptoBridge.unwrapKey(activeVault.primaryWrappedDek, currentKek);
    } catch {
      return false;
    }

    const saltGen = await cryptoBridge.generateDek();
    const newSaltHex = saltGen.dekHex.slice(0, 32);
    const { kekHex: newKekHex } = await cryptoBridge.deriveKek(newPassword, newSaltHex, activeVault.kdfParams);
    const { wrapped: newWrappedDek } = await cryptoBridge.wrapKey(activeDekHex, newKekHex);

    const updatedVault: VaultMetadata = {
      ...activeVault,
      saltHex: newSaltHex,
      primaryWrappedDek: newWrappedDek,
      updatedAt: Date.now()
    };

    await storageManager.saveVaultMetadata(updatedVault, false);
    set({ activeVault: updatedVault });
    return true;
  },

  logAudit: async (category, severity, description, sanitizedTargetId) => {
    const { activeVault, auditEvents } = get();
    if (!activeVault) return;

    const now = Date.now();
    const prevHash =
      auditEvents.length > 0
        ? auditEvents[0].currHash
        : '0000000000000000000000000000000000000000000000000000000000000000';
    const { hashHex: currHash } = await cryptoBridge.hashDigest(`${prevHash}:${category}:${description}:${now}`);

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

    await storageManager.logAuditEvent(event, false);
    set({ auditEvents: [event, ...auditEvents].slice(0, 200) });
  },

  updatePreferences: async (newPrefs) => {
    const updated = { ...get().preferences, ...newPrefs };
    await storageManager.savePreferences(updated);
    set({ preferences: updated });
  }
}));
