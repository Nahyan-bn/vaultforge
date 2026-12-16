/**
 * VAULTFORGE — Hard Argon2id Floor & Canonical AAD Builders
 * Protects against malicious server downgrade of KDF parameters or envelope tampering.
 */

import type { KdfParams } from '../crypto/types';

export const HARD_FLOOR_MEMLIMIT = 19 * 1024 * 1024; // 19 MiB (OWASP minimum)
export const HARD_FLOOR_OPSLIMIT = 2;
export const HARD_FLOOR_ALGORITHM = 2; // Argon2id13
export const HARD_FLOOR_SALT_HEX_LENGTH = 32; // 16 bytes
export const LEGACY_MIN_MEMLIMIT = 16 * 1024 * 1024; // 16 MiB (for pre-Phase-2 local fixture only)
export const MAX_CLOUD_CIPHERTEXT_BYTES = 5242880; // 5 MiB SQL cap

export function isValidSaltHex(saltHex: unknown): saltHex is string {
  return (
    typeof saltHex === 'string' &&
    saltHex.length >= HARD_FLOOR_SALT_HEX_LENGTH &&
    saltHex.length <= 256 &&
    saltHex.length % 2 === 0 &&
    /^[0-9a-f]+$/i.test(saltHex)
  );
}

export function validateArgon2Floor(
  kdfParams: unknown,
  saltHex: unknown,
  options: { allowLegacy16MiB?: boolean } = {}
): KdfParams {
  if (!isValidSaltHex(saltHex)) {
    throw new Error('KDF_FLOOR_VIOLATION: Invalid or too-short Argon2id salt (minimum 16 bytes required).');
  }
  if (!kdfParams || typeof kdfParams !== 'object') {
    throw new Error('KDF_FLOOR_VIOLATION: Missing Argon2id KDF parameters.');
  }

  const p = kdfParams as Partial<KdfParams>;
  const minMem = options.allowLegacy16MiB ? LEGACY_MIN_MEMLIMIT : HARD_FLOOR_MEMLIMIT;

  if (p.algorithm !== HARD_FLOOR_ALGORITHM) {
    throw new Error('KDF_FLOOR_VIOLATION: Unsupported KDF algorithm (Argon2id13 required).');
  }
  if (typeof p.opslimit !== 'number' || !Number.isInteger(p.opslimit) || p.opslimit < HARD_FLOOR_OPSLIMIT) {
    throw new Error(`KDF_FLOOR_VIOLATION: Argon2id iterations (${String(p.opslimit)}) below minimum floor (${HARD_FLOOR_OPSLIMIT}).`);
  }
  if (typeof p.memlimit !== 'number' || !Number.isInteger(p.memlimit) || p.memlimit < minMem) {
    throw new Error(
      `KDF_FLOOR_VIOLATION: Argon2id memory (${String(p.memlimit)} bytes) below minimum floor (${minMem} bytes).`
    );
  }
  if (p.parallelism !== undefined && (!Number.isInteger(p.parallelism) || p.parallelism < 1)) {
    throw new Error('KDF_FLOOR_VIOLATION: Invalid Argon2id parallelism.');
  }

  return {
    opslimit: p.opslimit,
    memlimit: p.memlimit,
    algorithm: p.algorithm,
    ...(p.parallelism !== undefined ? { parallelism: p.parallelism } : {})
  };
}

export function buildPrimaryDekAad(
  userId: string,
  vaultId: string,
  envelopeVersion: number,
  saltHex: string,
  kdfParams: KdfParams
): string {
  return `VAULTFORGE_PRIMARY_DEK_V3|uid=${userId || 'local'}|vault=${vaultId}|ev=${envelopeVersion}|salt=${saltHex}|alg=${kdfParams.algorithm}|m=${kdfParams.memlimit}|t=${kdfParams.opslimit}`;
}

export function buildRecoveryDekAad(
  userId: string,
  vaultId: string,
  recoveryVersion: number,
  recoverySaltHex: string,
  recoveryKdfParams: KdfParams
): string {
  // Strictly independent: never binds envelopeVersion or primary saltHex
  return `VAULTFORGE_RECOVERY_DEK_V3|uid=${userId || 'local'}|vault=${vaultId}|rv=${recoveryVersion}|rsalt=${recoverySaltHex}|alg=${recoveryKdfParams.algorithm}|m=${recoveryKdfParams.memlimit}|t=${recoveryKdfParams.opslimit}`;
}

export function buildCloudPayloadAad(
  userId: string,
  vaultId: string,
  revision: number,
  envelopeVersion: number,
  schemaVersion: number
): string {
  return `VAULTFORGE_CLOUD_PAYLOAD_V3|uid=${userId}|vault=${vaultId}|rev=${revision}|ev=${envelopeVersion}|sv=${schemaVersion}`;
}
