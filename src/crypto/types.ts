/**
 * VAULTFORGE — Cryptographic Type Definitions & Worker IPC Protocols
 * Zero raw DEK/KEK material crosses the worker boundary.
 */

import type { DecryptedRecord, EncryptedRowType, VaultCategory } from '../types/vault';

export interface KdfParams {
  opslimit: number;      // Argon2id computational passes (OWASP min >= 2)
  memlimit: number;      // Argon2id memory in bytes (OWASP min >= 19 MiB)
  algorithm: number;     // 2 = Argon2id13
}

export interface WrappedKey {
  nonceHex: string;      // 24-byte hex (48 chars)
  tagHex: string;        // 16-byte hex (32 chars)
  cipherDekHex: string;  // 32-byte hex (64 chars)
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

export type WorkerRequest =
  | { id: string; type: 'INIT' }
  | { id: string; type: 'CALIBRATE_KDF'; targetMs?: number }
  | {
      id: string;
      type: 'CREATE_VAULT';
      vaultId: string;
      password: string;
      customKdfParams?: Partial<KdfParams>;
    }
  | {
      id: string;
      type: 'UNLOCK_WITH_PASSWORD';
      vaultId: string;
      saltHex: string;
      kdfParams: KdfParams;
      primaryWrappedDek: WrappedKey;
      password: string;
      rows: WorkerEncryptedRow[];
    }
  | {
      id: string;
      type: 'UNLOCK_WITH_RECOVERY';
      vaultId: string;
      saltHex: string;
      recoveryWrappedDek: WrappedKey;
      recoveryKeyHex: string;
      rows: WorkerEncryptedRow[];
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
      currentSaltHex: string;
      currentKdfParams: KdfParams;
      currentPrimaryWrappedDek: WrappedKey;
      currentPassword: string;
      newPassword: string;
      newKdfParams?: Partial<KdfParams>;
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
      type: 'IMPORT_BACKUP';
      targetVaultId: string;
      targetSaltHex: string;
      backupPackage: BackupPackage;
      password?: string;
      recoveryKeyHex?: string;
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
  | { id: string; type: 'LOCK_SESSION' }
  | { id: string; type: 'PANIC_LOCK' };

export interface UnlockWorkerResult {
  records: DecryptedRecord[];
  categories: VaultCategory[];
  failedRecordIds: string[];
}

export interface ImportBackupWorkerResult {
  sealedRows: WorkerEncryptedRow[];
  decryptedItems: DecryptedRecord[];
  categoriesRow: WorkerEncryptedRow | null;
  mergedCategories: VaultCategory[];
}

export type WorkerResponse = {
  id: string;
  success: boolean;
  data?: any;
  error?: string;
};
