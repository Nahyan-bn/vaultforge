/**
 * VAULTFORGE — IndexedDB Encrypted Storage Engine
 * Atomic transactions, cross-tab write locking (navigator.locks + mutex fallback),
 * stale-salt verification, and legacy metadata stripping.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { KdfParams, WrappedKey, EncryptedPayload } from '../crypto/types';
import type { EncryptedRowType } from '../types/vault';

export interface VaultMetadata {
  id: string;
  name: string;
  color: string;
  saltHex: string;
  kdfParams: KdfParams;
  primaryWrappedDek: WrappedKey;
  recoveryWrappedDek: WrappedKey;
  createdAt: number;
  updatedAt: number;
  preferredAuthMethod?: 'password' | 'recovery';
}

export interface EncryptedRecordRow {
  id: string;
  vaultId: string;
  type: EncryptedRowType;
  encryptedPayload: EncryptedPayload;
  createdAt: number;
  updatedAt: number;
  isDeleted: boolean;
  isFavorite: boolean;
  category: string;
  digestHex: string;
}

export interface AuditEventRow {
  id: string;
  vaultId: string;
  timestamp: number;
  category: 'AUTH' | 'VAULT' | 'RECORD' | 'CRYPTO' | 'BACKUP' | 'INTEGRITY';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  description: string;
  sanitizedTargetId?: string;
  prevHash: string;
  currHash: string;
}

export interface GeneratorDefaults {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}

export interface VaultPreferences {
  autoLockMinutes: number;
  clipboardClearSeconds: number;
  lowGraphicsMode: boolean;
  passwordAgeThresholdDays: number;
  accentColor?: string;
  generatorDefaults?: GeneratorDefaults;
}

interface VaultForgeDB extends DBSchema {
  vault_meta: {
    key: string;
    value: VaultMetadata;
  };
  encrypted_records: {
    key: string;
    value: EncryptedRecordRow;
    indexes: {
      'by-vault': string;
      'by-type': string;
      'by-deleted': number;
    };
  };
  audit_events: {
    key: string;
    value: AuditEventRow;
    indexes: {
      'by-vault': string;
      'by-timestamp': number;
    };
  };
  preferences: {
    key: string;
    value: VaultPreferences;
  };
}

const DB_NAME_PRODUCTION = 'vaultforge_secure_store_v1';

export const DEFAULT_PREFERENCES: VaultPreferences = {
  autoLockMinutes: 10,
  clipboardClearSeconds: 30,
  lowGraphicsMode: false,
  passwordAgeThresholdDays: 180,
  accentColor: '#22E3FF',
  generatorDefaults: {
    length: 24,
    uppercase: true,
    lowercase: true,
    numbers: true,
    symbols: true,
    excludeAmbiguous: true
  }
};

export function sanitizeVaultMetadata(raw: VaultMetadata & Record<string, any>): {
  cleaned: VaultMetadata;
  hadLegacyFields: boolean;
} {
  const legacyKeys = ['pinAuth', 'biometricAuth', 'irisConfig', 'irisAuth', 'govVerification'];
  const hadLegacyFields =
    legacyKeys.some((k) => k in raw && raw[k] !== undefined) ||
    (raw.preferredAuthMethod !== undefined && raw.preferredAuthMethod !== 'password' && raw.preferredAuthMethod !== 'recovery');

  const cleaned: VaultMetadata = {
    id: raw.id,
    name: raw.name,
    color: raw.color,
    saltHex: raw.saltHex,
    kdfParams: raw.kdfParams,
    primaryWrappedDek: raw.primaryWrappedDek,
    recoveryWrappedDek: raw.recoveryWrappedDek,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    preferredAuthMethod: 'password'
  };

  return { cleaned, hadLegacyFields };
}

class StorageManager {
  private dbPromise: Promise<IDBPDatabase<VaultForgeDB>> | null = null;
  private writeMutexQueues = new Map<string, Promise<void>>();
  private rotatingVaultIds = new Set<string>();

  public async resetConnectionForTests(): Promise<void> {
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        db.close();
      } catch {
        // Ignore close errors
      }
    }
    this.dbPromise = null;
    this.writeMutexQueues.clear();
    this.rotatingVaultIds.clear();
  }

  private getDB(): Promise<IDBPDatabase<VaultForgeDB>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<VaultForgeDB>(DB_NAME_PRODUCTION, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('vault_meta')) {
            db.createObjectStore('vault_meta', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('encrypted_records')) {
            const recordStore = db.createObjectStore('encrypted_records', { keyPath: 'id' });
            recordStore.createIndex('by-vault', 'vaultId');
            recordStore.createIndex('by-type', 'type');
            recordStore.createIndex('by-deleted', 'isDeleted');
          }
          if (!db.objectStoreNames.contains('audit_events')) {
            const auditStore = db.createObjectStore('audit_events', { keyPath: 'id' });
            auditStore.createIndex('by-vault', 'vaultId');
            auditStore.createIndex('by-timestamp', 'timestamp');
          }
          if (!db.objectStoreNames.contains('preferences')) {
            db.createObjectStore('preferences');
          }
        }
      });
    }
    return this.dbPromise;
  }

  public isVaultRotating(vaultId: string): boolean {
    return this.rotatingVaultIds.has(vaultId);
  }

  /**
   * Serializes all writes per vaultId across tabs (navigator.locks when available)
   * and within the same tab via an in-memory promise mutex.
   */
  public async withVaultWriteLock<T>(
    vaultId: string,
    fn: () => Promise<T>,
    options: { isRotation?: boolean } = {}
  ): Promise<T> {
    if (!options.isRotation && this.rotatingVaultIds.has(vaultId)) {
      throw new Error('ROTATION_IN_PROGRESS: Vault write blocked while master password rotation is in progress.');
    }

    const prev = this.writeMutexQueues.get(vaultId) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = prev.then(() => current, () => current);
    this.writeMutexQueues.set(vaultId, tail);

    await prev;

    if (options.isRotation) {
      this.rotatingVaultIds.add(vaultId);
    }

    try {
      const locksApi = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
      if (locksApi && typeof locksApi.request === 'function') {
        return await locksApi.request(`vaultforge_write_${vaultId}`, async () => {
          return await fn();
        });
      }
      return await fn();
    } finally {
      if (options.isRotation) {
        this.rotatingVaultIds.delete(vaultId);
      }
      releaseCurrent();
      if (this.writeMutexQueues.get(vaultId) === tail) {
        this.writeMutexQueues.delete(vaultId);
      }
    }
  }

  public async saveVaultMetadata(meta: VaultMetadata): Promise<void> {
    const db = await this.getDB();
    await db.put('vault_meta', meta);
  }

  public async getVaultMetadata(id: string): Promise<VaultMetadata | undefined> {
    const db = await this.getDB();
    return db.get('vault_meta', id);
  }

  public async getAllVaults(): Promise<VaultMetadata[]> {
    const db = await this.getDB();
    return db.getAll('vault_meta');
  }

  public async deleteVault(id: string): Promise<void> {
    await this.withVaultWriteLock(id, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta', 'encrypted_records', 'audit_events'], 'readwrite');
      await tx.objectStore('vault_meta').delete(id);

      const recordIndex = tx.objectStore('encrypted_records').index('by-vault');
      let cursor = await recordIndex.openCursor(id);
      while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
      }

      const auditIndex = tx.objectStore('audit_events').index('by-vault');
      let auditCursor = await auditIndex.openCursor(id);
      while (auditCursor) {
        await auditCursor.delete();
        auditCursor = await auditCursor.continue();
      }

      await tx.done;
    });
  }

  public async stripLegacyMetadataAtomic(vaultId: string, expectedSaltHex: string): Promise<VaultMetadata | null> {
    return this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta'], 'readwrite');
      const store = tx.objectStore('vault_meta');
      const meta = await store.get(vaultId);
      if (!meta || meta.saltHex !== expectedSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault salt mismatch.');
      }
      const { cleaned, hadLegacyFields } = sanitizeVaultMetadata(meta as VaultMetadata & Record<string, any>);
      if (hadLegacyFields) {
        await store.put(cleaned);
      }
      await tx.done;
      return cleaned;
    });
  }

  /**
   * Single atomic IndexedDB readwrite transaction with zero external awaits:
   * verifies stored saltHex matches active session before writing record(s).
   */
  public async saveRecordsAtomic(
    vaultId: string,
    expectedSaltHex: string,
    rows: EncryptedRecordRow[]
  ): Promise<void> {
    await this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta', 'encrypted_records'], 'readwrite');
      const meta = await tx.objectStore('vault_meta').get(vaultId);
      if (!meta || meta.saltHex !== expectedSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault credentials were rotated in another tab.');
      }
      const recordStore = tx.objectStore('encrypted_records');
      for (const row of rows) {
        await recordStore.put(row);
      }
      await tx.done;
    });
  }

  public async deleteEncryptedRecordAtomic(
    vaultId: string,
    expectedSaltHex: string,
    recordId: string
  ): Promise<void> {
    await this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta', 'encrypted_records'], 'readwrite');
      const meta = await tx.objectStore('vault_meta').get(vaultId);
      if (!meta || meta.saltHex !== expectedSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault credentials were rotated in another tab.');
      }
      await tx.objectStore('encrypted_records').delete(recordId);
      await tx.done;
    });
  }

  /**
   * Atomic master password rotation:
   * Verifies expectedOldSaltHex inside a single readwrite transaction with zero external awaits,
   * and commits new saltHex, kdfParams, primaryWrappedDek, and updatedAt together.
   */
  public async rotateMasterPasswordAtomic(
    vaultId: string,
    expectedOldSaltHex: string,
    rotation: {
      newSaltHex: string;
      newKdfParams: KdfParams;
      newPrimaryWrappedDek: WrappedKey;
      updatedAt: number;
    }
  ): Promise<VaultMetadata> {
    return this.withVaultWriteLock(
      vaultId,
      async () => {
        const db = await this.getDB();
        const tx = db.transaction(['vault_meta'], 'readwrite');
        const store = tx.objectStore('vault_meta');
        const current = await store.get(vaultId);
        if (!current || current.saltHex !== expectedOldSaltHex) {
          tx.done.catch(() => {});
          tx.abort();
          throw new Error('STALE_VAULT_SESSION: Stored vault salt does not match active session.');
        }

        const { cleaned } = sanitizeVaultMetadata(current as VaultMetadata & Record<string, any>);
        const updatedVault: VaultMetadata = {
          ...cleaned,
          saltHex: rotation.newSaltHex,
          kdfParams: rotation.newKdfParams,
          primaryWrappedDek: rotation.newPrimaryWrappedDek,
          updatedAt: rotation.updatedAt
        };

        await store.put(updatedVault);
        await tx.done;
        return updatedVault;
      },
      { isRotation: true }
    );
  }

  public async getEncryptedRecords(vaultId: string): Promise<EncryptedRecordRow[]> {
    const db = await this.getDB();
    return db.getAllFromIndex('encrypted_records', 'by-vault', vaultId);
  }

  public async logAuditEvent(event: AuditEventRow): Promise<void> {
    const db = await this.getDB();
    await db.put('audit_events', event);
  }

  public async getAuditEvents(vaultId: string): Promise<AuditEventRow[]> {
    const db = await this.getDB();
    const events = await db.getAllFromIndex('audit_events', 'by-vault', vaultId);
    return events.sort((a, b) => b.timestamp - a.timestamp);
  }

  public async getPreferences(): Promise<VaultPreferences> {
    const db = await this.getDB();
    const prefs = await db.get('preferences', 'user_settings');
    return {
      ...DEFAULT_PREFERENCES,
      ...(prefs || {}),
      generatorDefaults: {
        ...DEFAULT_PREFERENCES.generatorDefaults!,
        ...(prefs?.generatorDefaults || {})
      }
    };
  }

  public async savePreferences(prefs: VaultPreferences): Promise<void> {
    const db = await this.getDB();
    await db.put('preferences', prefs, 'user_settings');
  }
}

export const storageManager = new StorageManager();
