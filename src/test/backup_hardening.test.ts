import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, beforeEach, vi, afterEach } from 'vitest';
import sodium from 'libsodium-wrappers-sumo';
import { useVaultStore } from '../store/vaultStore';
import { storageManager, type EncryptedRecordRow } from '../storage/indexedDb';
import { cryptoBridge } from '../crypto/bridge';
import {
  BACKUP_KDF_CEILING_MEMLIMIT,
  BACKUP_KDF_CEILING_OPSLIMIT,
  BACKUP_MAX_ITEMS,
  BACKUP_MAX_JSON_DEPTH,
  buildPlaintextCsv,
  escapeCsvCell
} from '../crypto/backupValidation';
import type { BackupPackage, EncryptedPayload, WorkerEncryptedRow } from '../crypto/types';
import type { LoginCredential, VaultCategory } from '../types/vault';

const TEST_KDF = { opslimit: 2, memlimit: 19 * 1024 * 1024, algorithm: 2 };

interface IndexedDbSnapshot {
  vaultMeta: any[];
  encryptedRecords: any[];
  pendingSyncQueue: any[];
  syncState: any[];
}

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

async function snapshotIndexedDb(): Promise<IndexedDbSnapshot> {
  const db = await (storageManager as any).getDB();
  const [vaultMeta, encryptedRecords, pendingSyncQueue, syncState] = await Promise.all([
    db.getAll('vault_meta'),
    db.getAll('encrypted_records'),
    db.getAll('pending_sync_queue'),
    db.getAll('sync_state')
  ]);
  const sortByKey = (arr: any[], k: string) =>
    [...arr].sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? '')));
  return {
    vaultMeta: sortByKey(vaultMeta, 'id'),
    encryptedRecords: sortByKey(encryptedRecords, 'id'),
    pendingSyncQueue: sortByKey(pendingSyncQueue, 'id'),
    syncState: sortByKey(syncState, 'userId')
  };
}

function sealWithBackupDekRaw(
  plaintextObj: unknown,
  dek: Uint8Array,
  vaultId: string,
  rowId: string
): EncryptedPayload {
  const plaintext = typeof plaintextObj === 'string' ? plaintextObj : JSON.stringify(plaintextObj);
  const nonce = sodium.randombytes_buf(24);
  const adStr = `VAULTFORGE_RECORD:${vaultId}:${rowId}`;
  const ad = sodium.from_string(adStr);
  const combined = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    sodium.from_string(plaintext),
    ad,
    null,
    nonce,
    dek
  );
  const ct = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  return {
    nonceHex: sodium.to_hex(nonce),
    tagHex: sodium.to_hex(tag),
    ciphertextHex: sodium.to_hex(ct),
    adHex: sodium.to_hex(ad)
  };
}

function createSyntheticSealedBackup(options: {
  vaultId: string;
  password: string;
  categories?: VaultCategory[];
  rawPayloads: Array<{ id: string; type: string; payload: unknown }>;
}): { pkg: BackupPackage; backupDek: Uint8Array } {
  const salt = sodium.randombytes_buf(16);
  const saltHex = sodium.to_hex(salt);
  const dek = sodium.randombytes_buf(32);
  const recoveryKeyHex = sodium.to_hex(sodium.randombytes_buf(32));
  const recSaltHex = sodium.to_hex(sodium.randombytes_buf(16));

  const kek = sodium.crypto_pwhash(
    32,
    options.password,
    salt,
    TEST_KDF.opslimit,
    TEST_KDF.memlimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13
  );
  const primaryAd = `VAULTFORGE_PRIMARY_DEK_V3|uid=local|vault=${options.vaultId}|ev=1|salt=${saltHex}|alg=${TEST_KDF.algorithm}|m=${TEST_KDF.memlimit}|t=${TEST_KDF.opslimit}`;
  const pNonce = sodium.randombytes_buf(24);
  const pWrapped = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    dek,
    sodium.from_string(primaryAd),
    null,
    pNonce,
    kek
  );
  sodium.memzero(kek);

  const recKek = sodium.crypto_pwhash(
    32,
    recoveryKeyHex,
    sodium.from_hex(recSaltHex),
    TEST_KDF.opslimit,
    TEST_KDF.memlimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13
  );
  const recAd = `VAULTFORGE_RECOVERY_DEK_V3|uid=local|vault=${options.vaultId}|rv=1|rsalt=${recSaltHex}|alg=${TEST_KDF.algorithm}|m=${TEST_KDF.memlimit}|t=${TEST_KDF.opslimit}`;
  const rNonce = sodium.randombytes_buf(24);
  const rWrapped = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    dek,
    sodium.from_string(recAd),
    null,
    rNonce,
    recKek
  );
  sodium.memzero(recKek);

  const encryptedRecords: WorkerEncryptedRow[] = [];

  if (options.categories && options.categories.length > 0) {
    const catId = `vf_categories_${options.vaultId}`;
    const catPayload = sealWithBackupDekRaw(
      { type: 'vault_categories', categories: options.categories, updatedAt: Date.now() },
      dek,
      options.vaultId,
      catId
    );
    encryptedRecords.push({
      id: catId,
      vaultId: options.vaultId,
      type: 'vault_categories',
      encryptedPayload: catPayload,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isDeleted: false,
      isFavorite: false,
      category: '',
      digestHex: sodium.to_hex(sodium.crypto_generichash(32, catPayload.ciphertextHex, null))
    });
  }

  for (const entry of options.rawPayloads) {
    const ep = sealWithBackupDekRaw(entry.payload, dek, options.vaultId, entry.id);
    encryptedRecords.push({
      id: entry.id,
      vaultId: options.vaultId,
      type: entry.type as WorkerEncryptedRow['type'],
      encryptedPayload: ep,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      isDeleted: false,
      isFavorite: false,
      category: '',
      digestHex: sodium.to_hex(sodium.crypto_generichash(32, ep.ciphertextHex, null))
    });
  }

  const pkg: BackupPackage = {
    format: 'VAULTFORGE_ENCRYPTED_BACKUP',
    version: '1.1',
    exportedAt: Date.now(),
    vaultMeta: {
      vaultId: options.vaultId,
      name: 'Backup Source Vault',
      color: '#22E3FF',
      saltHex,
      kdfParams: { ...TEST_KDF },
      primaryWrappedDek: {
        nonceHex: sodium.to_hex(pNonce),
        tagHex: sodium.to_hex(pWrapped.subarray(32)),
        cipherDekHex: sodium.to_hex(pWrapped.subarray(0, 32)),
        aadFormat: 'v3'
      },
      recoveryWrappedDek: {
        nonceHex: sodium.to_hex(rNonce),
        tagHex: sodium.to_hex(rWrapped.subarray(32)),
        cipherDekHex: sodium.to_hex(rWrapped.subarray(0, 32)),
        aadFormat: 'v3',
        recoverySaltHex: recSaltHex,
        recoveryKdfParams: { ...TEST_KDF }
      },
      envelopeVersion: 1,
      recoveryVersion: 1
    },
    encryptedRecords
  };

  return { pkg, backupDek: dek };
}

describe('VAULTFORGE — Hardened Backup & Import Security Suite', () => {
  beforeAll(async () => {
    await sodium.ready;
    await cryptoBridge.init();
  });

  beforeEach(async () => {
    await resetIndexedDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Rejects locked vault, truncated JSON, flipped byte, wrong version, oversized/undersized KDF pre-KDF, depth/item caps, and __proto__ keys with zero partial DB state', { timeout: 25000 }, async () => {
    await useVaultStore
      .getState()
      .createVault('Target TargetVault', '#2F6BFF', 'TargetMaster!2026', TEST_KDF);
    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Existing Keep',
      username: 'keep@example.com',
      password: 'KeepPassword!123',
      category: '',
      tags: [],
      isFavorite: false,
      isDeleted: false
    });

    const sourcePassword = 'BackupSecretPassword!2026';
    const validBackup = await (async () => {
      const { pkg, backupDek } = createSyntheticSealedBackup({
        vaultId: 'vf_src_1',
        password: sourcePassword,
        rawPayloads: [
          {
            id: 'src_rec_1',
            type: 'login',
            payload: {
              id: 'src_rec_1',
              vaultId: 'vf_src_1',
              type: 'login',
              title: 'Backup Entry',
              username: 'u@example.com',
              password: 'SecretValue!999',
              createdAt: 1700000000000,
              updatedAt: 1700000000000
            }
          }
        ]
      });
      sodium.memzero(backupDek);
      return pkg;
    })();

    const baselineSnapshot = await snapshotIndexedDb();

    // (a) Truncated JSON string
    const jsonText = JSON.stringify(validBackup);
    const truncated = jsonText.slice(0, Math.floor(jsonText.length / 2));
    await expect(
      useVaultStore.getState().importBackup(truncated, { password: sourcePassword })
    ).rejects.toThrow();
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (b) Single flipped byte in encryptedPayload.ciphertextHex
    const flipped: BackupPackage = structuredClone(validBackup);
    const origHex = flipped.encryptedRecords[0].encryptedPayload.ciphertextHex;
    flipped.encryptedRecords[0].encryptedPayload.ciphertextHex =
      (origHex.slice(0, 2) === 'aa' ? 'ab' : 'aa') + origHex.slice(2);
    await expect(
      useVaultStore.getState().importBackup(flipped, { password: sourcePassword })
    ).rejects.toThrow();
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (c) Wrong version + oversized kdfParams + undersized kdfParams -> must reject BEFORE crypto_pwhash
    const kdfSpy = vi.spyOn(sodium, 'crypto_pwhash');

    const wrongVersion = { ...structuredClone(validBackup), version: '99.0' };
    await expect(
      useVaultStore.getState().importBackup(wrongVersion, { password: sourcePassword })
    ).rejects.toThrow();

    const oversizedKdf = structuredClone(validBackup);
    oversizedKdf.vaultMeta.kdfParams.opslimit = BACKUP_KDF_CEILING_OPSLIMIT + 1;
    await expect(
      useVaultStore.getState().importBackup(oversizedKdf, { password: sourcePassword })
    ).rejects.toThrow();

    const oversizedMem = structuredClone(validBackup);
    oversizedMem.vaultMeta.kdfParams.memlimit = BACKUP_KDF_CEILING_MEMLIMIT + 1024;
    await expect(
      useVaultStore.getState().importBackup(oversizedMem, { password: sourcePassword })
    ).rejects.toThrow();

    const undersizedKdf = structuredClone(validBackup);
    undersizedKdf.vaultMeta.kdfParams.memlimit = 1024 * 1024;
    await expect(
      useVaultStore.getState().importBackup(undersizedKdf, { password: sourcePassword })
    ).rejects.toThrow();

    expect(kdfSpy).not.toHaveBeenCalled();
    kdfSpy.mockRestore();
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (d) JSON nesting depth exceeds BACKUP_MAX_JSON_DEPTH
    let deepJson = '{"a":1}';
    for (let i = 0; i < BACKUP_MAX_JSON_DEPTH + 2; i++) {
      deepJson = `{"n":${deepJson}}`;
    }
    await expect(
      useVaultStore.getState().importBackup(deepJson, { password: sourcePassword })
    ).rejects.toThrow(/depth/i);
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (e) Item count exceeds BACKUP_MAX_ITEMS
    const tooManyItems: BackupPackage = {
      ...structuredClone(validBackup),
      encryptedRecords: Array.from(
        { length: BACKUP_MAX_ITEMS + 1 },
        () => structuredClone(validBackup.encryptedRecords[0])
      )
    };
    await expect(
      useVaultStore.getState().importBackup(tooManyItems, { password: sourcePassword })
    ).rejects.toThrow(/limit/i);
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (f) __proto__ / constructor key injection in raw JSON string & in decrypted payload
    const protoJson = `{"__proto__":{"polluted":"yes"},${jsonText.slice(1)}`;
    await expect(
      useVaultStore.getState().importBackup(protoJson, { password: sourcePassword })
    ).rejects.toThrow(/disallowed/i);
    expect(({} as any).polluted).toBeUndefined();
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);

    // (g) Ensure error messages never leak sourcePassword or secret values
    try {
      await useVaultStore.getState().importBackup(validBackup, { password: 'Wrong!Password!LeakTest' });
    } catch (err: any) {
      expect(err.message).not.toContain('Wrong!Password!LeakTest');
      expect(err.message).not.toContain('SecretValue!999');
    }

    // (h) Locked vault rejection
    await useVaultStore.getState().lockVault();
    await expect(
      useVaultStore.getState().importBackup(validBackup, { password: sourcePassword })
    ).rejects.toThrow(/locked/i);
    expect(await snapshotIndexedDb()).toEqual(baselineSnapshot);
  });

  it('2. Atomicity split & allowlist: valid items import with new ID, version=1, deviceId & preserved passwordUpdatedAt while bad-shape items count as invalid, tombstones are skipped, and legacy fields are stripped', { timeout: 25000 }, async () => {
    const { vaultId } = await useVaultStore
      .getState()
      .createVault('Clean Target', '#22E3FF', 'CleanMaster!2026', TEST_KDF);
    const currentDeviceId = useVaultStore.getState().deviceId!;

    const preservedPwdTs = 1691234567890;
    const { pkg, backupDek } = createSyntheticSealedBackup({
      vaultId: 'vf_bak_mixed',
      password: 'MixedBackupPassword!2026',
      rawPayloads: [
        // 1. Valid login with legacy/disallowed fields that must be stripped
        {
          id: 'bak_valid_1',
          type: 'login',
          payload: {
            id: 'bak_valid_1',
            vaultId: 'vf_bak_mixed',
            type: 'login',
            title: 'Production Portal',
            username: 'admin@corp.example',
            password: 'AdminPassword!987',
            url: 'https://portal.corp.example',
            notes: 'Main portal login',
            category: 'Ops',
            customFields: [{ id: 'cf_bak', label: 'Org', value: 'Core', isSensitive: false }],
            createdAt: 1690000000000,
            updatedAt: 1692000000000,
            passwordUpdatedAt: preservedPwdTs,
            version: 7,
            deviceId: 'old-device-99',
            pinAuth: { enabled: true },
            irisAuth: { registered: true },
            govVerification: { status: 'DEMO_VERIFIED' },
            evilInjectedField: 'should-be-stripped'
          }
        },
        // 2. Bad shape decrypted item (missing required login password/username) -> counted as invalid
        {
          id: 'bak_bad_shape',
          type: 'login',
          payload: {
            id: 'bak_bad_shape',
            type: 'login',
            title: 'Corrupted Shape Login'
          }
        },
        // 3. Tombstone with deleted: true (minimal tombstone payload) -> skipped, NOT invalid
        {
          id: 'bak_tomb_1',
          type: 'login',
          payload: {
            id: 'bak_tomb_1',
            deleted: true,
            deletedAt: 1700000001000
          }
        },
        // 4. Tombstone with isDeleted: true -> skipped, NOT invalid
        {
          id: 'bak_tomb_2',
          type: 'login',
          payload: {
            id: 'bak_tomb_2',
            type: 'login',
            title: 'Soft Deleted Item',
            username: 'old@example.com',
            password: 'OldPassword!1',
            isDeleted: true
          }
        }
      ]
    });
    sodium.memzero(backupDek);

    // Also attach legacy PIN/Iris metadata onto backup vaultMeta (must be stripped safely pre-KDF)
    (pkg.vaultMeta as any).pinAuth = { enabled: true, saltHex: 'aa'.repeat(16) };
    (pkg.vaultMeta as any).irisAuth = { registered: true };

    const res = await useVaultStore.getState().importBackup(pkg, {
      password: 'MixedBackupPassword!2026'
    });

    expect(res).toEqual({
      imported: 1,
      skipped: 2,
      invalid: 1
    });

    const items = useVaultStore.getState().records;
    expect(items).toHaveLength(1);
    const imported = items[0] as LoginCredential & Record<string, any>;
    expect(imported.id).not.toBe('bak_valid_1');
    expect(imported.vaultId).toBe(vaultId);
    expect(imported.version).toBe(1);
    expect(imported.deviceId).toBe(currentDeviceId);
    expect(imported.passwordUpdatedAt).toBe(preservedPwdTs);
    expect(imported.website).toBe('https://portal.corp.example');
    expect(imported.pinAuth).toBeUndefined();
    expect(imported.irisAuth).toBeUndefined();
    expect(imported.govVerification).toBeUndefined();
    expect(imported.evilInjectedField).toBeUndefined();
  });

  it('3. Worker-side deduplication (existing vault + within same backup) ignores id/timestamps/version/deviceId and never overwrites or logs secrets', { timeout: 25000 }, async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await useVaultStore
      .getState()
      .createVault('Dedup Vault', '#8B5CF6', 'DedupMaster!2026', TEST_KDF);
    const financeCat = await useVaultStore.getState().addCategory('Finance', '#10B981');

    // Add existing vault item
    await useVaultStore.getState().addRecord({
      type: 'login',
      title: 'Bank Login',
      username: 'alice@bank.example',
      password: 'SuperSecretBankPassword#42',
      website: 'https://bank.example',
      notes: 'Primary checking',
      categoryId: financeCat.id,
      category: 'Finance',
      tags: [],
      isFavorite: false,
      isDeleted: false,
      customFields: [{ id: 'cf_existing', label: 'PIN', value: '9911', isSensitive: true }]
    });

    const existingBefore = useVaultStore.getState().records[0];

    const { pkg, backupDek } = createSyntheticSealedBackup({
      vaultId: 'vf_bak_dedup',
      password: 'DedupBackupPass!2026',
      categories: [
        { id: 'old_fin_cat', name: 'Finance', color: '#FFFFFF' }, // matches existing category by name
        { id: 'old_cloud_cat', name: 'Cloud Infra', color: '#F59E0B' } // new unmatched category
      ],
      rawPayloads: [
        // Duplicate of existing vault item (different id, timestamps, version, deviceId, categoryId) -> skipped!
        {
          id: 'dup_of_existing',
          type: 'login',
          payload: {
            id: 'dup_of_existing',
            type: 'login',
            title: 'Bank Login',
            username: 'alice@bank.example',
            password: 'SuperSecretBankPassword#42',
            url: 'https://bank.example',
            notes: 'Primary checking',
            categoryId: 'old_fin_cat',
            customFields: [{ id: 'cf_other_id', label: 'PIN', value: '9911', isSensitive: true }],
            createdAt: 1600000000000,
            updatedAt: 1610000000000,
            passwordUpdatedAt: 1605000000000,
            version: 99,
            deviceId: 'remote-dev-x'
          }
        },
        // First copy of a new item -> imported + remapped to new Cloud Infra categoryId!
        {
          id: 'new_unique_1',
          type: 'login',
          payload: {
            id: 'new_unique_1',
            type: 'login',
            title: 'AWS Console',
            username: 'devops@corp.example',
            password: 'AwsSecretPassword#77',
            website: 'https://console.aws.example',
            notes: 'Root account',
            categoryId: 'old_cloud_cat',
            customFields: [{ id: 'cf_1', label: 'AccountID', value: '123456', isSensitive: false }],
            createdAt: 1650000000000,
            updatedAt: 1660000000000,
            passwordUpdatedAt: 1655000000000,
            version: 4,
            deviceId: 'device-a'
          }
        },
        // Identical duplicate within the SAME backup file (different id, timestamps, version, deviceId) -> skipped!
        {
          id: 'dup_inside_backup',
          type: 'login',
          payload: {
            id: 'dup_inside_backup',
            type: 'login',
            title: 'AWS Console',
            username: 'devops@corp.example',
            password: 'AwsSecretPassword#77',
            url: 'https://console.aws.example',
            notes: 'Root account',
            categoryId: 'old_cloud_cat',
            customFields: [{ id: 'cf_2', label: 'AccountID', value: '123456', isSensitive: false }],
            createdAt: 1700000000000,
            updatedAt: 1710000000000,
            passwordUpdatedAt: 1705000000000,
            version: 12,
            deviceId: 'device-b'
          }
        }
      ]
    });
    sodium.memzero(backupDek);

    const res = await useVaultStore.getState().importBackup(pkg, {
      password: 'DedupBackupPass!2026'
    });

    expect(res).toEqual({
      imported: 1,
      skipped: 2,
      invalid: 0
    });

    const state = useVaultStore.getState();
    expect(state.records).toHaveLength(2);
    // Existing item was NOT overwritten
    expect(state.records[0].id).toBe(existingBefore.id);
    expect(state.records[0].createdAt).toBe(existingBefore.createdAt);

    // Categories: matched existing Finance + created Cloud Infra with brand new ID
    expect(state.categories).toHaveLength(2);
    const financeAfter = state.categories.find((c) => c.name === 'Finance')!;
    const cloudAfter = state.categories.find((c) => c.name === 'Cloud Infra')!;
    expect(financeAfter.id).toBe(financeCat.id);
    expect(cloudAfter.id).not.toBe('old_cloud_cat');

    const awsImported = state.records[1] as LoginCredential;
    expect(awsImported.categoryId).toBe(cloudAfter.id);
    expect(awsImported.category).toBe('Cloud Infra');
    expect(awsImported.passwordUpdatedAt).toBe(1655000000000);
    expect(awsImported.version).toBe(1);
    expect(awsImported.deviceId).toBe(state.deviceId);

    // Verify no secret strings were logged during comparison
    const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls].flat().join(' ');
    expect(allLogs).not.toContain('SuperSecretBankPassword#42');
    expect(allLogs).not.toContain('AwsSecretPassword#77');
  });

  it('4. Stale-salt check aborts atomic import write transaction cleanly and CSV formula injection escaping neutralizes =, +, -, @', { timeout: 20000 }, async () => {
    const { vaultId } = await useVaultStore
      .getState()
      .createVault('Atomic Lock Vault', '#2F6BFF', 'AtomicPass!2026', TEST_KDF);
    const originalSaltHex = useVaultStore.getState().activeVault!.saltHex;

    const { pkg, backupDek } = createSyntheticSealedBackup({
      vaultId: 'vf_bak_stale',
      password: 'StaleTestBackup!2026',
      rawPayloads: [
        {
          id: 'r_1',
          type: 'login',
          payload: {
            id: 'r_1',
            type: 'login',
            title: 'Stale Check Item',
            username: 'u',
            password: 'p',
            createdAt: 1700000000000,
            updatedAt: 1700000000000
          }
        }
      ]
    });
    sodium.memzero(backupDek);

    // Simulate another tab rotating saltHex in IndexedDB while this tab still holds old session saltHex
    const meta = (await storageManager.getVaultMetadata(vaultId))!;
    await storageManager.saveVaultMetadata({
      ...meta,
      saltHex: 'ff'.repeat(16)
    });

    const beforeStale = await snapshotIndexedDb();
    await expect(
      useVaultStore.getState().importBackup(pkg, { password: 'StaleTestBackup!2026' })
    ).rejects.toThrow(/STALE_VAULT_SESSION/);
    expect(await snapshotIndexedDb()).toEqual(beforeStale);
    expect(useVaultStore.getState().records).toHaveLength(0);

    // Restore original saltHex and verify CSV formula injection escaping
    await storageManager.saveVaultMetadata({ ...meta, saltHex: originalSaltHex });

    expect(escapeCsvCell('=cmd|"/C calc"!A0')).toBe('"\'=cmd|""/C calc""!A0"');
    expect(escapeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(escapeCsvCell('-100')).toBe('"\'-100"');
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe('"\'@SUM(A1:A2)"');
    expect(escapeCsvCell('Normal Title')).toBe('"Normal Title"');

    const csv = buildPlaintextCsv(
      [
        {
          id: 'c1',
          vaultId,
          type: 'login',
          title: '=HYPERLINK("http://evil.example","Click")',
          username: '+admin',
          password: '-secret',
          website: 'https://example.com',
          notes: '@formula',
          tags: [],
          isFavorite: false,
          isDeleted: false,
          createdAt: 1,
          updatedAt: 1
        }
      ],
      []
    );
    expect(csv).toContain('"\'=HYPERLINK');
    expect(csv).toContain('"\'+admin"');
    expect(csv).toContain('"\'-secret"');
    expect(csv).toContain('"\'@formula"');
  });
});
