/**
 * VAULTFORGE — Cryptographic Type Definitions & Worker IPC Protocols
 * Zero raw DEK/KEK material crosses the worker boundary.
 */

import type { DecryptedRecord, EncryptedRowType, VaultCategory } from '../types/vault';

export interface KdfParams {
  opslimit: number;      // Argon2id computational passes (floor >= 2)
  memlimit: number;      // Argon2id memory in bytes (floor >= 19 MiB)
  algorithm: number;     // 2 = Argon2id13
  parallelism?: number;  // 1 (libsodium WASM)
}

export interface WrappedKey {
  nonceHex: string;      // 24-byte hex (48 chars)
  tagHex: string;        // 16-byte hex (32 chars)
  cipherDekHex: string;  // 32-byte hex (64 chars)
  aadFormat?: 'v3';
  // Strictly independent recovery KDF fields (never bound to primary salt or envelope_version)
  recoverySaltHex?: string;
  recoveryKdfParams?: KdfParams;
}

export interface EncryptedPayload {
  nonceHex: string;      // 24-byte fresh nonce
  tagHex: string;        // 16-byte Poly1305 MAC tag
  ciphertextHex: string; // Encrypted data hex
  adHex?: string;        // Bound associated data
}

export interface WorkerEncryptedRow {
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

export interface BackupVaultMeta {
  vaultId?: string;
  id?: string;
  name: string;
  color: string;
  saltHex: string;
  kdfParams: KdfParams;
  primaryWrappedDek: WrappedKey;
  recoveryWrappedDek: WrappedKey;
  envelopeVersion?: number;
  recoveryVersion?: number;
}

export interface BackupPackage {
  format: 'VAULTFORGE_ENCRYPTED_BACKUP';
  version: string;
  exportedAt: number;
  vaultMeta: BackupVaultMeta;
  encryptedRecords: WorkerEncryptedRow[];
}

export interface PasswordGenOptions {
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}

export interface CloudVaultRow {
  user_id: string;
  vault_id: string;
  primary_wrapped_dek: WrappedKey;
  recovery_wrapped_dek: WrappedKey | null;
  salt_hex: string;
  kdf_params: KdfParams;
  envelope_version: number;
  recovery_version: number;
  revision: number;
  schema_version: number;
  ciphertext: string;
  nonce: string;
  updated_at?: string;
}

export interface CloudSealedPayload {
  ciphertext: string;
  nonce: string;
}

export type WorkerRequest =
  | { id: string; type: 'INIT' }
  | { id: string; type: 'CALIBRATE_KDF'; targetMs?: number }
  | {
      id: string;
      type: 'CREATE_VAULT';
      vaultId: string;
      userId?: string;
      password: string;
      customKdfParams?: Partial<KdfParams>;
    }
  | {
      id: string;
      type: 'UNLOCK_WITH_PASSWORD';
      vaultId: string;
      userId?: string;
      saltHex: string;
      kdfParams: KdfParams;
      primaryWrappedDek: WrappedKey;
      envelopeVersion?: number;
      password: string;
      rows: WorkerEncryptedRow[];
      isFromServer?: boolean;
      cloudPayload?: {
        ciphertext: string;
        nonce: string;
        revision: number;
        envelopeVersion: number;
        schemaVersion: number;
      };
    }
  | {
      id: string;
      type: 'UNLOCK_WITH_RECOVERY';
      vaultId: string;
      userId?: string;
      saltHex: string;
      recoveryWrappedDek: WrappedKey;
      recoveryVersion?: number;
      recoveryKeyHex: string;
      rows: WorkerEncryptedRow[];
      isFromServer?: boolean;
      cloudPayload?: {
        ciphertext: string;
        nonce: string;
        revision: number;
        envelopeVersion: number;
        schemaVersion: number;
      };
    }
  | {
      id: string;
      type: 'SEAL_RECORD';
      vaultId: string;
      saltHex: string;
      recordId: string;
      plaintext: string;
    }
  | {
      id: string;
      type: 'OPEN_RECORD';
      vaultId: string;
      saltHex: string;
      payload: EncryptedPayload;
      ad?: string;
    }
  | {
      id: string;
      type: 'REWRAP_DEK';
      vaultId: string;
      userId?: string;
      currentSaltHex: string;
      currentKdfParams: KdfParams;
      currentPrimaryWrappedDek: WrappedKey;
      currentEnvelopeVersion?: number;
      currentPassword: string;
      newPassword: string;
      newKdfParams?: Partial<KdfParams>;
      minEnvelopeVersion?: number;
    }
  | {
      id: string;
      type: 'ROTATE_RECOVERY_ENVELOPE';
      vaultId: string;
      saltHex: string;
      userId: string;
      targetRecoveryVersion: number;
      customKdfParams?: Partial<KdfParams>;
    }
  | {
      id: string;
      type: 'COMMIT_SESSION_SALT';
      vaultId: string;
      expectedSaltHex: string;
      newSaltHex: string;
    }
  | {
      id: string;
      type: 'SEAL_CLOUD_PAYLOAD';
      vaultId: string;
      saltHex: string;
      userId: string;
      targetRevision: number;
      envelopeVersion: number;
      schemaVersion: number;
      plaintext: string;
    }
  | {
      id: string;
      type: 'OPEN_CLOUD_PAYLOAD';
      vaultId: string;
      saltHex: string;
      userId: string;
      revision: number;
      envelopeVersion: number;
      schemaVersion: number;
      ciphertext: string;
      nonce: string;
    }
  | {
      id: string;
      type: 'MERGE_CLOUD_WITH_LOCAL';
      localVaultId: string;
      localSaltHex: string;
      userId: string;
      deviceId: string;
      localRows: WorkerEncryptedRow[];
      cloudRow: CloudVaultRow;
      cloudPassword?: string;
      cloudRecoveryKeyHex?: string;
    }
  | {
      id: string;
      type: 'IMPORT_BACKUP';
      targetVaultId: string;
      targetSaltHex: string;
      deviceId: string;
      backupPackage: BackupPackage;
      password?: string;
      recoveryKeyHex?: string;
      existingRows: WorkerEncryptedRow[];
      existingCategories: VaultCategory[];
    }
  | {
      id: string;
      type: 'GENERATE_PASSWORD';
      length: number;
      options: PasswordGenOptions;
    }
  | {
      id: string;
      type: 'GENERATE_PASSPHRASE';
      wordCount: number;
      separator: string;
      capitalize: boolean;
    }
  | { id: string; type: 'GENERATE_PIN'; length: number }
  | { id: string; type: 'HASH_DIGEST'; data: string }
  | {
      id: string;
      type: 'BREACH_COMPUTE_PREFIX';
      vaultId: string;
      saltHex: string;
      password: string;
    }
  | {
      id: string;
      type: 'BREACH_MATCH_RANGE';
      vaultId: string;
      saltHex: string;
      token: string;
      rangeText: string;
    }
  | {
      id: string;
      type: 'BREACH_DISCARD_TOKENS';
      tokens: string[];
    }
  | { id: string; type: 'LOCK_SESSION' }
  | { id: string; type: 'PANIC_LOCK' };

export interface UnlockWorkerResult {
  records: DecryptedRecord[];
  categories: VaultCategory[];
  failedRecordIds: string[];
  cloudVaultData?: {
    vaultName: string;
    vaultColor: string;
    records: DecryptedRecord[];
    categories: VaultCategory[];
  };
  migratedPrimary?: {
    saltHex: string;
    kdfParams: KdfParams;
    primaryWrappedDek: WrappedKey;
    envelopeVersion: number;
  };
  migratedRecovery?: {
    recoveryWrappedDek: WrappedKey;
    recoveryVersion: number;
  };
}

export interface MergeCloudWorkerResult {
  mergedRecords: DecryptedRecord[];
  mergedCategories: VaultCategory[];
  sealedLocalRows: WorkerEncryptedRow[];
  categoriesRow: WorkerEncryptedRow | null;
  cloudSealedPayload: CloudSealedPayload;
  targetRevision: number;
  conflictCopyCount: number;
}

export interface ImportBackupWorkerResult {
  sealedRows: WorkerEncryptedRow[];
  decryptedItems: DecryptedRecord[];
  categoriesRow: WorkerEncryptedRow | null;
  mergedCategories: VaultCategory[];
  imported: number;
  skipped: number;
  invalid: number;
}

export type WorkerResponse = {
  id: string;
  success: boolean;
  data?: any;
  error?: string;
};
