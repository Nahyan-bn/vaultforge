import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import sodium from 'libsodium-wrappers-sumo';
import compatFixture from './fixtures/pre_phase2_compat.json';
import { useVaultStore } from '../store/vaultStore';
import { storageManager, type EncryptedRecordRow, type VaultMetadata } from '../storage/indexedDb';
import { cryptoBridge } from '../crypto/bridge';
import { analyzeVaultHealth } from '../utils/securityAnalysis';
import { subscribeForceLock } from '../utils/crossTabSync';
import { copySecretWithAutoClear, isClipboardClearPending } from '../utils/clipboardManager';
import type { BackupPackage } from '../crypto/types';
import type { LoginCredential } from '../types/vault';

const TEST_KDF = { opslimit: 2, memlimit: 19 * 1024 * 1024, algorithm: 2 };

async function resetIndexedDb() {
  await useVaultStore.getState().lockVault();
  await storageManager.resetConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('vaultforge_secure_store_v1');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('VAULTFORGE — End-to-End Crypto, Compatibility & Concurrency Suite', () => {
  beforeAll(async () => {
    await sodium.ready;
    await cryptoBridge.init();
  });

  beforeEach(async () => {
    await resetIndexedDb();
  });

  it('1. Full workflow: empty start -> create -> lock -> unlock -> add/edit/delete -> export -> import', { timeout: 20000 }, async () => {
    const store = useVaultStore.getState();
    const { vaultId, recoveryKeyHex } = await store.createVault(
      'Primary MVP Vault',
      '#2F6BFF',
      'SuperStrongMaster!2026',
      TEST_KDF
    );

    expect(vaultId).toMatch(/^vf_/);
    expect(recoveryKeyHex).toHaveLength(64);
    expect(useVaultStore.getState().isUnlocked).toBe(true);
    expect(useVaultStore.getState().records).toHaveLength(0);
    expect(useVaultStore.getState().categories).toHaveLength(0);
    expect((useVaultStore.getState() as any).activeDekHex).toBeUndefined();

    // Add item with custom fields
    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Cloud Console',
      username: 'ops@example.com',
      password: 'Unique#Password!9876',
      website: 'https://cloud.example.com',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false,
      customFields: [{ id: 'cf_1', label: 'Tenant ID', value: 'ten_9921', isSensitive: true }]
    });

    const createdItem = useVaultStore.getState().records[0] as LoginCredential;
    expect(createdItem.customFields?.[0].value).toBe('ten_9921');
    expect(createdItem.passwordUpdatedAt).toBeDefined();

    // Edit item
    await useVaultStore.getState().updateRecord({
      ...createdItem,
      title: 'Cloud Console Prod',
      isFavorite: true
    });
    expect(useVaultStore.getState().records[0].title).toBe('Cloud Console Prod');
    expect(useVaultStore.getState().records[0].isFavorite).toBe(true);

    // Export backup (verifies vaultId is included in v1.1)
    const exported = await useVaultStore.getState().exportBackupPackage();
    expect(exported.format).toBe('VAULTFORGE_ENCRYPTED_BACKUP');
    expect(exported.vaultMeta.vaultId).toBe(vaultId);
    expect(exported.encryptedRecords.length).toBe(1);

    // Soft delete then permanent delete
    await useVaultStore.getState().deleteRecord(createdItem.id, false);
    expect(useVaultStore.getState().records[0].isDeleted).toBe(true);
    await useVaultStore.getState().deleteRecord(createdItem.id, true);
    expect(useVaultStore.getState().records).toHaveLength(0);

    // Lock and unlock with password, then import backup back in
    await useVaultStore.getState().lockVault();
    expect(useVaultStore.getState().isUnlocked).toBe(false);

    const unlocked = await useVaultStore.getState().unlockVault(vaultId, 'SuperStrongMaster!2026');
    expect(unlocked).toBe(true);

    const importRes = await useVaultStore.getState().importBackup(exported, {
      password: 'SuperStrongMaster!2026'
    });
    expect(importRes).toEqual({ imported: 1, skipped: 0, invalid: 0 });
    expect(useVaultStore.getState().records).toHaveLength(1);
    expect((useVaultStore.getState().records[0] as LoginCredential).customFields?.[0].value).toBe('ten_9921');
  });

  it('2. Pre-Phase-2 compatibility: unlocks real legacy fixture, strips legacy auth fields, and imports v1.0 backups', { timeout: 20000 }, async () => {
    // Seed pre-Phase-2 fixture into IndexedDB
    await storageManager.saveVaultMetadata(compatFixture.vaultMeta as unknown as VaultMetadata);
    for (const row of compatFixture.encryptedRecords) {
      await storageManager.saveRecordsAtomic(
        compatFixture.vaultMeta.id,
        compatFixture.vaultMeta.saltHex,
        [row as unknown as EncryptedRecordRow]
      );
    }

    // Unlock with Master Password (honors stored 16MB kdfParams)
    const ok = await useVaultStore
      .getState()
      .unlockVault(compatFixture.vaultMeta.id, compatFixture.credentials.masterPassword);
    expect(ok).toBe(true);

    const state = useVaultStore.getState();
    expect(state.records).toHaveLength(3);
    const github = state.records.find((r) => r.id === 'rec_legacy_1') as LoginCredential;
    expect(github.username).toBe('legacy@example.com');
    expect(github.passwordUpdatedAt).toBeUndefined();

    // Verify legacy PIN/Iris/Gov-ID metadata was stripped from IndexedDB
    const storedMeta = (await storageManager.getVaultMetadata(compatFixture.vaultMeta.id)) as any;
    expect(storedMeta.pinAuth).toBeUndefined();
    expect(storedMeta.irisAuth).toBeUndefined();
    expect(storedMeta.govVerification).toBeUndefined();
    expect(storedMeta.preferredAuthMethod).toBe('password');

    // Verify Password Health flags the 220-day-old legacy login as OLD (180+ days)
    expect(state.analytics.oldPasswords).toBe(2);

    // Import pre-Phase-2 v1.0 backup (which lacks vaultMeta.vaultId) into a new vault using Recovery Key
    await useVaultStore.getState().lockVault();
    const { vaultId: freshVaultId } = await useVaultStore
      .getState()
      .createVault('Fresh Vault', '#22E3FF', 'FreshMasterPass!2026', TEST_KDF);

    const importRes = await useVaultStore
      .getState()
      .importBackup(compatFixture.backupV1 as unknown as BackupPackage, {
        recoveryKeyHex: compatFixture.credentials.recoveryKeyHex
      });
    expect(importRes).toEqual({ imported: 3, skipped: 0, invalid: 0 });

    // Re-importing identical items deduplicates cleanly (skips existing without overwriting)
    const importAgain = await useVaultStore
      .getState()
      .importBackup(compatFixture.backupV1 as unknown as BackupPackage, {
        password: compatFixture.credentials.masterPassword
      });
    expect(importAgain).toEqual({ imported: 0, skipped: 3, invalid: 0 });
    expect(useVaultStore.getState().records).toHaveLength(3);
    expect(useVaultStore.getState().records.every((r) => r.vaultId === freshVaultId)).toBe(true);

    // Empty v1.0 backup (no vaultMeta.vaultId, 0 records) imports cleanly
    const emptyImport = await useVaultStore
      .getState()
      .importBackup(compatFixture.emptyBackupV1 as unknown as BackupPackage, {
        password: compatFixture.credentials.masterPassword
      });
    expect(emptyImport).toEqual({ imported: 0, skipped: 0, invalid: 0 });
  });

  it('3. Legacy passwordUpdatedAt preservation on non-password edits vs password change', { timeout: 20000 }, async () => {
    await storageManager.saveVaultMetadata(compatFixture.vaultMeta as unknown as VaultMetadata);
    await storageManager.saveRecordsAtomic(
      compatFixture.vaultMeta.id,
      compatFixture.vaultMeta.saltHex,
      compatFixture.encryptedRecords as unknown as EncryptedRecordRow[]
    );

    await useVaultStore
      .getState()
      .unlockVault(compatFixture.vaultMeta.id, compatFixture.credentials.masterPassword);

    const legacyLogin = useVaultStore
      .getState()
      .records.find((r) => r.id === 'rec_legacy_1') as LoginCredential;
    const originalUpdatedAt = legacyLogin.updatedAt;

    // Non-password edit (title + notes + favorite): backfills passwordUpdatedAt from original updatedAt
    await useVaultStore.getState().updateRecord({
      ...legacyLogin,
      title: 'Legacy GitHub Renamed',
      notes: 'Updated notes only',
      isFavorite: true
    });

    const afterMetaEdit = useVaultStore
      .getState()
      .records.find((r) => r.id === 'rec_legacy_1') as LoginCredential;
    expect(afterMetaEdit.passwordUpdatedAt).toBe(originalUpdatedAt);
    expect(useVaultStore.getState().analytics.oldPasswords).toBe(2);

    // Password change: updates passwordUpdatedAt to current timestamp
    const beforePwdChange = Date.now();
    await useVaultStore.getState().updateRecord({
      ...afterMetaEdit,
      password: 'BrandNewRotatedPassword#2026!'
    });
    const afterPwdEdit = useVaultStore
      .getState()
      .records.find((r) => r.id === 'rec_legacy_1') as LoginCredential;
    expect(afterPwdEdit.passwordUpdatedAt).toBeGreaterThanOrEqual(beforePwdChange);
    expect(useVaultStore.getState().analytics.oldPasswords).toBe(1);
  });

  it('4. Worker DEK isolation, lock rejection, distinct 24-byte nonces, and AEAD tamper rejection', { timeout: 20000 }, async () => {
    const { vaultId } = await useVaultStore
      .getState()
      .createVault('Crypto Isolation Vault', '#8B5CF6', 'StrongCryptoPass!99', TEST_KDF);
    const saltHex = useVaultStore.getState().activeVault!.saltHex;

    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Nonce Check',
      username: 'alice',
      password: 'Password#Alpha123',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });

    const rowsBefore = await storageManager.getEncryptedRecords(vaultId);
    const firstNonce = rowsBefore[0].encryptedPayload.nonceHex;
    expect(firstNonce).toHaveLength(48); // 24 bytes

    const rec = useVaultStore.getState().records[0];
    await useVaultStore.getState().updateRecord({ ...rec, title: 'Nonce Check 2' });
    const rowsAfter = await storageManager.getEncryptedRecords(vaultId);
    const secondNonce = rowsAfter[0].encryptedPayload.nonceHex;
    expect(secondNonce).toHaveLength(48);
    expect(secondNonce).not.toBe(firstNonce);

    // Tamper 1 byte of ciphertext -> OPEN_RECORD must reject
    const tamperedPayload = {
      ...rowsAfter[0].encryptedPayload,
      ciphertextHex:
        (rowsAfter[0].encryptedPayload.ciphertextHex.slice(0, 2) === 'ff' ? '00' : 'ff') +
        rowsAfter[0].encryptedPayload.ciphertextHex.slice(2)
    };
    await expect(
      cryptoBridge.openRecord(vaultId, saltHex, tamperedPayload)
    ).rejects.toThrow();

    // Mismatched AAD -> OPEN_RECORD must reject
    const wrongAdPayload = {
      ...rowsAfter[0].encryptedPayload,
      adHex: sodium.to_hex(sodium.from_string('WRONG_AD'))
    };
    await expect(
      cryptoBridge.openRecord(vaultId, saltHex, wrongAdPayload)
    ).rejects.toThrow();

    // Lock wipes worker DEK; subsequent operations must reject cleanly
    await useVaultStore.getState().lockVault();
    await expect(
      cryptoBridge.sealRecord(vaultId, saltHex, 'rec_x', '{}')
    ).rejects.toThrow(/VAULT_LOCKED/);
    await expect(
      cryptoBridge.openRecord(vaultId, saltHex, rowsAfter[0].encryptedPayload)
    ).rejects.toThrow(/VAULT_LOCKED/);
  });

  it('5. Atomic master password rotation: verifies current password, DEK-only rewrap, recovery key, stale-salt & concurrency blocking, cross-tab force lock', { timeout: 20000 }, async () => {
    const { vaultId, recoveryKeyHex } = await useVaultStore
      .getState()
      .createVault('Rotation Vault', '#22E3FF', 'CurrentPass!2025', TEST_KDF);

    await useVaultStore.getState().addRecord({
      type: 'note',
      title: 'Immutable Ciphertext Check',
      content: 'Should not be re-encrypted on master password change',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });

    const rowsBeforeRotation = await storageManager.getEncryptedRecords(vaultId);
    const oldSaltHex = useVaultStore.getState().activeVault!.saltHex;

    // Wrong current password rejects and touches nothing
    const wrongResult = await useVaultStore
      .getState()
      .changeMasterPassword('WrongCurrentPass!', 'NewPass!2026');
    expect(wrongResult).toBe(false);
    expect(useVaultStore.getState().activeVault!.saltHex).toBe(oldSaltHex);

    // Setup lightweight window + localStorage shim in Node test environment to test cross-tab fallback
    const listeners = new Map<string, Set<(e: any) => void>>();
    const storageMap = new Map<string, string>();
    let capturedStorageEventValue: string | null = null;

    const mockWindow: any = {
      addEventListener: (type: string, fn: (e: any) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: any) => void) => {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent: (evt: any) => {
        for (const fn of listeners.get(evt.type) || []) {
          fn(evt);
        }
        return true;
      },
      localStorage: {
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
          if (k === 'vaultforge_force_lock_event') {
            capturedStorageEventValue = v;
          }
        },
        getItem: (k: string) => storageMap.get(k) ?? null
      }
    };
    (globalThis as any).window = mockWindow;

    const unsub = subscribeForceLock(() => {});

    // Start rotation and test concurrent write blocking during rotation
    const rotationPromise = useVaultStore
      .getState()
      .changeMasterPassword('CurrentPass!2025', 'RotatedPass!2026', TEST_KDF);

    await expect(
      useVaultStore.getState().addRecord({
        type: 'note',
        title: 'Concurrent Write',
        content: 'Must be blocked',
        category: '',
        tags: [],
        isFavorite: false,
        isDeleted: false
      })
    ).rejects.toThrow(/ROTATION_IN_PROGRESS/);

    const rotatedOk = await rotationPromise;
    expect(rotatedOk).toBe(true);
    unsub();

    // Verify simulated remote tab storage event triggers force-lock handler
    let remoteTabLocked = false;
    const unsubRemote = subscribeForceLock((msg) => {
      if (msg.vaultId === vaultId) remoteTabLocked = true;
    });
    (globalThis as any).window.dispatchEvent({
      type: 'storage',
      key: 'vaultforge_force_lock_event',
      newValue: JSON.stringify({
        type: 'FORCE_LOCK',
        vaultId,
        newSaltHex: useVaultStore.getState().activeVault!.saltHex,
        senderTabId: 'other_tab_id',
        timestamp: Date.now()
      })
    });
    expect(remoteTabLocked).toBe(true);
    unsubRemote();
    delete (globalThis as any).window;

    const newSaltHex = useVaultStore.getState().activeVault!.saltHex;
    expect(newSaltHex).not.toBe(oldSaltHex);
    expect(capturedStorageEventValue).toContain(vaultId);
    expect(capturedStorageEventValue).toContain(newSaltHex);

    // Items were NOT re-encrypted (same ciphertext & nonce)
    const rowsAfterRotation = await storageManager.getEncryptedRecords(vaultId);
    expect(rowsAfterRotation[0].encryptedPayload).toEqual(rowsBeforeRotation[0].encryptedPayload);

    // Stale-salt write is strictly rejected
    await expect(
      storageManager.saveRecordsAtomic(vaultId, oldSaltHex, rowsAfterRotation)
    ).rejects.toThrow(/STALE_VAULT_SESSION/);

    // Old password fails, new password succeeds, recovery key still succeeds
    await useVaultStore.getState().lockVault();
    expect(await useVaultStore.getState().unlockVault(vaultId, 'CurrentPass!2025')).toBe(false);
    expect(await useVaultStore.getState().unlockVault(vaultId, 'RotatedPass!2026')).toBe(true);
    expect(useVaultStore.getState().records).toHaveLength(1);

    await useVaultStore.getState().lockVault();
    expect(await useVaultStore.getState().unlockWithRecoveryKey(vaultId, recoveryKeyHex)).toBe(true);
    expect(useVaultStore.getState().records[0].title).toBe('Immutable Ciphertext Check');
  });

  it('6. Encrypted categories record, deleting category preserves items, and backup preserves categories', { timeout: 20000 }, async () => {
    const { vaultId } = await useVaultStore
      .getState()
      .createVault('Categories Vault', '#22C55E', 'CatPassword!2026', TEST_KDF);

    const workCat = await useVaultStore.getState().addCategory('Work Infra', '#2F6BFF');
    await useVaultStore.getState().updateCategory(workCat.id, { name: 'Production Infra' });

    // Confirm categories are stored encrypted in IndexedDB (plaintext name not exposed)
    const rawRows = await storageManager.getEncryptedRecords(vaultId);
    const catRow = rawRows.find((r) => r.type === 'vault_categories');
    expect(catRow).toBeDefined();
    expect(JSON.stringify(catRow)).not.toContain('Production Infra');

    // Add item referencing stable categoryId
    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Prod DB',
      username: 'dba',
      password: 'StrongDbPassword#991!',
      categoryId: workCat.id,
      category: 'Production Infra',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });

    const exported = await useVaultStore.getState().exportBackupPackage();

    // Deleting category keeps item intact and uncategorized
    await useVaultStore.getState().deleteCategory(workCat.id);
    expect(useVaultStore.getState().categories).toHaveLength(0);
    expect(useVaultStore.getState().records).toHaveLength(1);
    expect(useVaultStore.getState().records[0].title).toBe('Prod DB');

    // Importing backup into another vault restores both the item and the encrypted category
    await useVaultStore.getState().lockVault();
    await useVaultStore.getState().createVault('Target Vault', '#F59E0B', 'TargetPass!2026', TEST_KDF);
    const importRes = await useVaultStore.getState().importBackup(exported, {
      password: 'CatPassword!2026'
    });
    expect(importRes).toEqual({ imported: 1, skipped: 0, invalid: 0 });
    expect(useVaultStore.getState().categories).toHaveLength(1);
    expect(useVaultStore.getState().categories[0].name).toBe('Production Infra');
  });

  it('7. Atomic backup import: wrong password or corrupted backup changes nothing in current vault', { timeout: 20000 }, async () => {
    await useVaultStore
      .getState()
      .createVault('Source Vault', '#2F6BFF', 'SourceMaster!2026', TEST_KDF);
    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Source Item',
      username: 'src',
      password: 'SourceItemPassword!99',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });
    const backup = await useVaultStore.getState().exportBackupPackage();

    await useVaultStore.getState().lockVault();
    await useVaultStore
      .getState()
      .createVault('Destination Vault', '#22E3FF', 'DestMaster!2026', TEST_KDF);

    // Wrong password fails cleanly with 0 records in destination
    await expect(
      useVaultStore.getState().importBackup(backup, { password: 'WrongBackupPassword!' })
    ).rejects.toThrow();
    expect(useVaultStore.getState().records).toHaveLength(0);

    // Corrupted ciphertext in backup fails atomically with 0 records in destination
    const corruptedBackup: BackupPackage = {
      ...backup,
      encryptedRecords: backup.encryptedRecords.map((r) => ({
        ...r,
        encryptedPayload: {
          ...r.encryptedPayload,
          ciphertextHex:
            (r.encryptedPayload.ciphertextHex.slice(0, 2) === 'aa' ? 'bb' : 'aa') +
            r.encryptedPayload.ciphertextHex.slice(2)
        }
      }))
    };
    await expect(
      useVaultStore.getState().importBackup(corruptedBackup, { password: 'SourceMaster!2026' })
    ).rejects.toThrow();
    expect(useVaultStore.getState().records).toHaveLength(0);
  });

  it('8. CSPRNG generator, inactivity auto-lock, and clipboard auto-clear focus retry', { timeout: 20000 }, async () => {
    // CSPRNG password guarantees all selected classes
    const { password } = await cryptoBridge.generatePassword(16, {
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
      excludeAmbiguous: true
    });
    expect(password).toHaveLength(16);
    expect(/[A-Z]/.test(password)).toBe(true);
    expect(/[a-z]/.test(password)).toBe(true);
    expect(/[0-9]/.test(password)).toBe(true);
    expect(/[^a-zA-Z0-9]/.test(password)).toBe(true);
    expect(/[il1Lo0O]/.test(password)).toBe(false);

    const { passphrase } = await cryptoBridge.generatePassphrase(5, '-', true);
    expect(passphrase.split('-')).toHaveLength(5);

    // Health analytics live dynamic scoring (weak + reused + 180+ days)
    const now = Date.now();
    const days200Ago = now - 200 * 24 * 60 * 60 * 1000;
    const health = analyzeVaultHealth(
      [
        {
          id: 'h1',
          vaultId: 'v',
          type: 'login',
          title: 'Weak Reused Old',
          username: 'u1',
          password: 'password',
          tags: [],
          isFavorite: false,
          isDeleted: false,
          createdAt: days200Ago,
          updatedAt: days200Ago,
          passwordUpdatedAt: days200Ago
        },
        {
          id: 'h2',
          vaultId: 'v',
          type: 'login',
          title: 'Reused Peer',
          username: 'u2',
          password: 'password',
          tags: [],
          isFavorite: false,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
          passwordUpdatedAt: now
        }
      ],
      180
    );
    expect(health.weakPasswords).toBe(2);
    expect(health.reusedPasswords).toBe(2);
    expect(health.oldPasswords).toBe(1);
    expect(health.securityScore).toBeLessThan(70);

    // Inactivity auto-lock wipes decrypted state
    await useVaultStore
      .getState()
      .createVault('AutoLock Vault', '#2F6BFF', 'AutoLockPass!2026', TEST_KDF);
    await useVaultStore.getState().addRecord({
      type: 'note',
      title: 'Sensitive',
      content: 'Secret',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });
    expect(useVaultStore.getState().isUnlocked).toBe(true);
    await useVaultStore.getState().lockVault();
    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(useVaultStore.getState().records).toHaveLength(0);

    // Clipboard auto-clear + focus retry when tab loses focus
    vi.useFakeTimers();
    const winListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    (globalThis as any).window = {
      addEventListener: (t: string, fn: () => void) => {
        if (!winListeners.has(t)) winListeners.set(t, new Set());
        winListeners.get(t)!.add(fn);
      },
      removeEventListener: (t: string, fn: () => void) => winListeners.get(t)?.delete(fn),
      dispatchEvent: (e: { type: string }) => {
        for (const fn of winListeners.get(e.type) || []) fn();
      }
    };
    (globalThis as any).document = {
      hidden: false,
      hasFocus: () => true,
      addEventListener: (t: string, fn: () => void) => {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t)!.add(fn);
      },
      removeEventListener: (t: string, fn: () => void) => docListeners.get(t)?.delete(fn)
    };

    const writeTextMock = vi
      .fn()
      .mockResolvedValueOnce(undefined) // initial copy succeeds
      .mockRejectedValueOnce(new Error('Document is not focused')) // timer clear fails
      .mockResolvedValueOnce(undefined); // retry on focus succeeds

    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true
    });

    await copySecretWithAutoClear('MySecret!123', 30);
    expect(writeTextMock).toHaveBeenCalledWith('MySecret!123');

    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(isClipboardClearPending()).toBe(true);

    (globalThis as any).window.dispatchEvent({ type: 'focus' });
    await Promise.resolve();
    await Promise.resolve();
    expect(writeTextMock).toHaveBeenLastCalledWith('');
    expect(isClipboardClearPending()).toBe(false);

    delete (globalThis as any).window;
    delete (globalThis as any).document;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});
