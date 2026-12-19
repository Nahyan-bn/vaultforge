/**
 * VAULTFORGE — IndexedDB Encrypted Storage Engine (v2)
 * Atomic transactions, cross-tab write locking (navigator.locks + mutex fallback),
 * stale-salt verification, encrypted pending sync queue, anti-rollback high-water marks,
 * and per-user account isolation.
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
  ownerUserId?: string;
  envelopeVersion?: number;
  recoveryVersion?: number;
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

export interface PendingSyncItem {
  id: string;
  vaultId: string;
  ownerUserId: string;
  op: 'upsert' | 'delete';
  row: EncryptedRecordRow | null;
  queuedAt: number;
}

export interface SyncStateRow {
  userId: string;
  vaultId: string;
  lastSyncedRevision: number;
  highestSeenRevision: number;
  highestSeenEnvelopeVersion: number;
  highestSeenRecoveryVersion: number;
  lastSyncedAt: number | null;
  deviceId?: string;
}

export interface AuditEventRow {
  id: string;
  vaultId: string;
  timestamp: number;
  category: 'AUTH' | 'VAULT' | 'RECORD' | 'CRYPTO' | 'BACKUP' | 'INTEGRITY' | 'SYNC';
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
  breachCheckOptIn?: boolean;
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
  pending_sync_queue: {
    key: string;
    value: PendingSyncItem;
    indexes: {
      'by-vault': string;
    };
  };
  sync_state: {
    key: string;
    value: SyncStateRow;
  };
}

const DB_NAME_PRODUCTION = 'vaultforge_secure_store_v1';
const DB_VERSION = 2;

export const DEFAULT_PREFERENCES: VaultPreferences = {
  autoLockMinutes: 10,
  clipboardClearSeconds: 30,
  lowGraphicsMode: false,
  passwordAgeThresholdDays: 180,
  accentColor: '#22E3FF',
  breachCheckOptIn: false,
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
    (raw.preferredAuthMethod !== undefined &&
      raw.preferredAuthMethod !== 'password' &&
      raw.preferredAuthMethod !== 'recovery');

  const cleaned: VaultMetadata = {
    id: raw.id,
    name: raw.name,
    color: raw.color,
    saltHex: raw.saltHex,
    kdfParams: raw.kdfParams,
    primaryWrappedDek: raw.primaryWrappedDek,
    recoveryWrappedDek: raw.recoveryWrappedDek,
    ...(raw.ownerUserId ? { ownerUserId: raw.ownerUserId } : {}),
    envelopeVersion: raw.envelopeVersion ?? 1,
    recoveryVersion: raw.recoveryVersion ?? 1,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    preferredAuthMethod: 'password'
  };

  return { cleaned, hadLegacyFields };
}

function generateDeviceUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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
      this.dbPromise = openDB<VaultForgeDB>(DB_NAME_PRODUCTION, DB_VERSION, {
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
          if (!db.objectStoreNames.contains('pending_sync_queue')) {
            const queueStore = db.createObjectStore('pending_sync_queue', { keyPath: 'id' });
            queueStore.createIndex('by-vault', 'vaultId');
          }
          if (!db.objectStoreNames.contains('sync_state')) {
            db.createObjectStore('sync_state', { keyPath: 'userId' });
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
   * Serializes all local writes and cloud sync operations per vaultId across tabs
   * via navigator.locks, with an in-process mutex fallback for unit test environments.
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

  public async getOrCreateDeviceId(): Promise<string> {
    const db = await this.getDB();
    const existing = await db.get('sync_state', '__device__');
    if (existing?.deviceId) {
      return existing.deviceId;
    }
    const deviceId = generateDeviceUuid();
    await db.put('sync_state', {
      userId: '__device__',
      vaultId: '__device__',
      lastSyncedRevision: 0,
      highestSeenRevision: 0,
      highestSeenEnvelopeVersion: 0,
      highestSeenRecoveryVersion: 0,
      lastSyncedAt: null,
      deviceId
    });
    return deviceId;
  }

  public async getSyncState(userId: string): Promise<SyncStateRow | undefined> {
    const db = await this.getDB();
    return db.get('sync_state', userId);
  }

  public async saveSyncState(state: SyncStateRow): Promise<void> {
    const db = await this.getDB();
    await db.put('sync_state', state);
  }

  public async deleteSyncState(userId: string): Promise<void> {
    const db = await this.getDB();
    await db.delete('sync_state', userId);
  }

  public async getPendingQueue(vaultId: string): Promise<PendingSyncItem[]> {
    const db = await this.getDB();
    return db.getAllFromIndex('pending_sync_queue', 'by-vault', vaultId);
  }

  public async clearPendingQueue(vaultId: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(['pending_sync_queue'], 'readwrite');
    const idx = tx.objectStore('pending_sync_queue').index('by-vault');
    let cursor = await idx.openCursor(vaultId);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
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
      const tx = db.transaction(
        ['vault_meta', 'encrypted_records', 'audit_events', 'pending_sync_queue'],
        'readwrite'
      );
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

      const queueIndex = tx.objectStore('pending_sync_queue').index('by-vault');
      let queueCursor = await queueIndex.openCursor(id);
      while (queueCursor) {
        await queueCursor.delete();
        queueCursor = await queueCursor.continue();
      }

      await tx.done;
    });
  }

  public async wipeAllLocalData(): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(
      ['vault_meta', 'encrypted_records', 'audit_events', 'pending_sync_queue', 'sync_state'],
      'readwrite'
    );
    await tx.objectStore('vault_meta').clear();
    await tx.objectStore('encrypted_records').clear();
    await tx.objectStore('audit_events').clear();
    await tx.objectStore('pending_sync_queue').clear();
    await tx.objectStore('sync_state').clear();
    await tx.done;
  }

  public async stripLegacyMetadataAtomic(
    vaultId: string,
    expectedSaltHex: string,
    ownerUserId?: string
  ): Promise<VaultMetadata | null> {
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
      const { cleaned, hadLegacyFields } = sanitizeVaultMetadata(
        meta as VaultMetadata & Record<string, any>
      );
      if (ownerUserId && !cleaned.ownerUserId) {
        cleaned.ownerUserId = ownerUserId;
        await store.put(cleaned);
      } else if (hadLegacyFields) {
        await store.put(cleaned);
      }
      await tx.done;
      return cleaned;
    });
  }

  public async saveMigratedPrimaryAtomic(
    vaultId: string,
    expectedOldSaltHex: string,
    migrated: {
      saltHex: string;
      kdfParams: KdfParams;
      primaryWrappedDek: WrappedKey;
      envelopeVersion: number;
      ownerUserId?: string;
    }
  ): Promise<VaultMetadata> {
    return this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta'], 'readwrite');
      const store = tx.objectStore('vault_meta');
      const current = await store.get(vaultId);
      if (!current || current.saltHex !== expectedOldSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault salt mismatch during migration.');
      }
      const { cleaned } = sanitizeVaultMetadata(current as VaultMetadata & Record<string, any>);
      const updated: VaultMetadata = {
        ...cleaned,
        saltHex: migrated.saltHex,
        kdfParams: migrated.kdfParams,
        primaryWrappedDek: migrated.primaryWrappedDek,
        envelopeVersion: migrated.envelopeVersion,
        ...(migrated.ownerUserId ? { ownerUserId: migrated.ownerUserId } : {}),
        updatedAt: Date.now()
      };
      await store.put(updated);
      await tx.done;
      return updated;
    });
  }

  public async saveMigratedRecoveryAtomic(
    vaultId: string,
    expectedSaltHex: string,
    migrated: {
      recoveryWrappedDek: WrappedKey;
      recoveryVersion: number;
      ownerUserId?: string;
    }
  ): Promise<VaultMetadata> {
    return this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(['vault_meta'], 'readwrite');
      const store = tx.objectStore('vault_meta');
      const current = await store.get(vaultId);
      if (!current || current.saltHex !== expectedSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault salt mismatch during recovery migration.');
      }
      const { cleaned } = sanitizeVaultMetadata(current as VaultMetadata & Record<string, any>);
      const updated: VaultMetadata = {
        ...cleaned,
        recoveryWrappedDek: migrated.recoveryWrappedDek,
        recoveryVersion: migrated.recoveryVersion,
        ...(migrated.ownerUserId ? { ownerUserId: migrated.ownerUserId } : {}),
        updatedAt: Date.now()
      };
      await store.put(updated);
      await tx.done;
      return updated;
    });
  }

  private async executeSaveRecordsTx(
    vaultId: string,
    expectedSaltHex: string,
    rows: EncryptedRecordRow[],
    options?: { enqueueForSync?: boolean; ownerUserId?: string }
  ): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(
      ['vault_meta', 'encrypted_records', 'pending_sync_queue'],
      'readwrite'
    );
    const meta = await tx.objectStore('vault_meta').get(vaultId);
    if (!meta || meta.saltHex !== expectedSaltHex) {
      tx.done.catch(() => {});
      tx.abort();
      throw new Error('STALE_VAULT_SESSION: Vault credentials were rotated in another tab.');
    }
    const recordStore = tx.objectStore('encrypted_records');
    const queueStore = tx.objectStore('pending_sync_queue');
    const now = Date.now();
    for (const row of rows) {
      await recordStore.put(row);
      if (options?.enqueueForSync) {
        await queueStore.put({
          id: row.id,
          vaultId,
          ownerUserId: options.ownerUserId || meta.ownerUserId || 'local',
          op: 'upsert',
          row,
          queuedAt: now
        });
      }
    }
    await tx.done;
  }

  /**
   * Serializes multi-step import work under the per-vault write lock (navigator.locks / mutex)
   * without nested lock acquisition, committing via a single atomic IndexedDB readwrite transaction
   * with zero external awaits.
   */
  public async executeUnderVaultWriteLock<T>(
    vaultId: string,
    expectedSaltHex: string,
    task: (helpers: {
      getExistingRows: () => Promise<EncryptedRecordRow[]>;
      commitRowsAtomic: (
        rows: EncryptedRecordRow[],
        options?: { enqueueForSync?: boolean; ownerUserId?: string }
      ) => Promise<void>;
    }) => Promise<T>
  ): Promise<T> {
    return this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const meta = await db.get('vault_meta', vaultId);
      if (!meta || meta.saltHex !== expectedSaltHex) {
        throw new Error('STALE_VAULT_SESSION: Vault credentials were rotated in another tab.');
      }
      return await task({
        getExistingRows: () => db.getAllFromIndex('encrypted_records', 'by-vault', vaultId),
        commitRowsAtomic: (rows, options) =>
          this.executeSaveRecordsTx(vaultId, expectedSaltHex, rows, options)
      });
    });
  }

  /**
   * Single atomic IndexedDB readwrite transaction with zero external awaits:
   * verifies stored saltHex matches active session before writing encrypted record(s)
   * and (optionally) enqueueing DEK-encrypted entries in pending_sync_queue.
   */
  public async saveRecordsAtomic(
    vaultId: string,
    expectedSaltHex: string,
    rows: EncryptedRecordRow[],
    options?: { enqueueForSync?: boolean; ownerUserId?: string }
  ): Promise<void> {
    await this.withVaultWriteLock(vaultId, async () => {
      await this.executeSaveRecordsTx(vaultId, expectedSaltHex, rows, options);
    });
  }

  public async deleteEncryptedRecordAtomic(
    vaultId: string,
    expectedSaltHex: string,
    recordId: string,
    options?: { enqueueForSync?: boolean; ownerUserId?: string }
  ): Promise<void> {
    await this.withVaultWriteLock(vaultId, async () => {
      const db = await this.getDB();
      const tx = db.transaction(
        ['vault_meta', 'encrypted_records', 'pending_sync_queue'],
        'readwrite'
      );
      const meta = await tx.objectStore('vault_meta').get(vaultId);
      if (!meta || meta.saltHex !== expectedSaltHex) {
        tx.done.catch(() => {});
        tx.abort();
        throw new Error('STALE_VAULT_SESSION: Vault credentials were rotated in another tab.');
      }
      await tx.objectStore('encrypted_records').delete(recordId);
      if (options?.enqueueForSync) {
        await tx.objectStore('pending_sync_queue').put({
          id: recordId,
          vaultId,
          ownerUserId: options.ownerUserId || meta.ownerUserId || 'local',
          op: 'delete',
          row: null,
          queuedAt: Date.now()
        });
      }
      await tx.done;
    });
  }

  /**
   * Atomically replaces local vault metadata + encrypted records (e.g. cloud sync pull/merge/keep-cloud).
   */
  public async replaceVaultRecordsAtomic(
    oldVaultIdToRemove: string | null,
    newMeta: VaultMetadata,
    rows: EncryptedRecordRow[],
    syncState?: SyncStateRow
  ): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(
      ['vault_meta', 'encrypted_records', 'pending_sync_queue', 'sync_state'],
      'readwrite'
    );

    if (oldVaultIdToRemove && oldVaultIdToRemove !== newMeta.id) {
      await tx.objectStore('vault_meta').delete(oldVaultIdToRemove);
      const oldRecIdx = tx.objectStore('encrypted_records').index('by-vault');
      let c = await oldRecIdx.openCursor(oldVaultIdToRemove);
      while (c) {
        await c.delete();
        c = await c.continue();
      }
      const oldQIdx = tx.objectStore('pending_sync_queue').index('by-vault');
      let q = await oldQIdx.openCursor(oldVaultIdToRemove);
      while (q) {
        await q.delete();
        q = await q.continue();
      }
    }

    await tx.objectStore('vault_meta').put(newMeta);

    const recIdx = tx.objectStore('encrypted_records').index('by-vault');
    let rc = await recIdx.openCursor(newMeta.id);
    while (rc) {
      await rc.delete();
      rc = await rc.continue();
    }
    const recStore = tx.objectStore('encrypted_records');
    for (const row of rows) {
      await recStore.put(row);
    }

    const qIdx = tx.objectStore('pending_sync_queue').index('by-vault');
    let qc = await qIdx.openCursor(newMeta.id);
    while (qc) {
      await qc.delete();
      qc = await qc.continue();
    }

    if (syncState) {
      await tx.objectStore('sync_state').put(syncState);
    }

    await tx.done;
  }

  /**
   * Atomic master password rotation:
   * Verifies expectedOldSaltHex inside a single readwrite transaction with zero external awaits,
   * and commits new saltHex, kdfParams, primaryWrappedDek, envelopeVersion, and updatedAt together.
   * Never modifies recoveryWrappedDek or recoveryVersion.
   */
  public async rotateMasterPasswordAtomic(
    vaultId: string,
    expectedOldSaltHex: string,
    rotation: {
      newSaltHex: string;
      newKdfParams: KdfParams;
      newPrimaryWrappedDek: WrappedKey;
      newEnvelopeVersion: number;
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
          envelopeVersion: rotation.newEnvelopeVersion,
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
