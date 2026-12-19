/**
 * VAULTFORGE — Isolated Libsodium Cryptographic Engine
 * Holds the active Data Encryption Key (DEK) strictly in memory as Uint8Array,
 * bound to (vaultId, saltHex). Never returns raw DEK/KEK material over IPC.
 */

import sodium from 'libsodium-wrappers-sumo';
import {
  HARD_FLOOR_MEMLIMIT,
  HARD_FLOOR_OPSLIMIT,
  MAX_CLOUD_CIPHERTEXT_BYTES,
  validateArgon2Floor,
  buildPrimaryDekAad,
  buildRecoveryDekAad,
  buildCloudPayloadAad
} from './kdfFloor';
import {
  BackupAbortError,
  safeJsonParseStrict,
  sanitizeBackupPackageStrict,
  validateAndSanitizeDecryptedBackupPayload
} from './backupValidation';
import { mergeVaultRecords, mergeVaultCategories } from '../utils/syncMerge';
import type {
  WorkerRequest,
  WorkerResponse,
  KdfParams,
  WrappedKey,
  EncryptedPayload,
  WorkerEncryptedRow,
  UnlockWorkerResult,
  MergeCloudWorkerResult,
  ImportBackupWorkerResult
} from './types';
import type { DecryptedRecord, VaultCategory } from '../types/vault';

const LEGACY_DEK_ENVELOPE_AD = 'VAULTFORGE_DEK_ENVELOPE_V1';
const LEGACY_RECOVERY_ENVELOPE_AD = 'VAULTFORGE_RECOVERY_ENVELOPE_V1';

const PASSPHRASE_WORDS = [
  'acid', 'acorn', 'acre', 'acts', 'afar', 'affix', 'aged', 'agent', 'agile', 'aging',
  'agony', 'ahead', 'aide', 'aim', 'ajar', 'alarm', 'alias', 'alibi', 'alien', 'alloy',
  'alone', 'aloud', 'alpha', 'also', 'alto', 'amuse', 'angel', 'angle', 'ankle', 'antic',
  'anvil', 'apex', 'apply', 'arena', 'armor', 'aroma', 'arose', 'arrow', 'aside', 'aspen',
  'asset', 'atlas', 'atom', 'audio', 'audit', 'aunt', 'auto', 'avid', 'axis', 'badge',
  'badly', 'baker', 'balmy', 'banjo', 'barge', 'baron', 'basic', 'basin', 'batch', 'beacon',
  'beard', 'beast', 'beef', 'beet', 'bendy', 'beret', 'berry', 'blade', 'blimp', 'blink',
  'bliss', 'blitz', 'blossom', 'blunt', 'blur', 'board', 'boast', 'bold', 'bolt', 'bonus',
  'boost', 'booth', 'boot', 'borrow', 'boss', 'botany', 'bound', 'boxer', 'brain', 'brass',
  'brave', 'bravo', 'bread', 'breeze', 'brick', 'bridge', 'brief', 'bright', 'brisk', 'broad',
  'bronze', 'brook', 'broom', 'brush', 'bubble', 'bucket', 'buckle', 'budget', 'buffet', 'bulb',
  'bulge', 'bulk', 'bunch', 'bunker', 'cabin', 'cable', 'cactus', 'cadet', 'camel', 'canal',
  'candy', 'canoe', 'canon', 'caper', 'carat', 'cargo', 'carol', 'carry', 'carve', 'cedar',
  'cello', 'chafe', 'chain', 'chalk', 'champ', 'chant', 'charm', 'chart', 'chase', 'cheap',
  'check', 'cheek', 'cheer', 'chess', 'chest', 'chief', 'child', 'chili', 'chill', 'chimp',
  'civic', 'civil', 'claim', 'clamp', 'clang', 'clasp', 'clean', 'clear', 'clerk', 'click',
  'cliff', 'climb', 'cloak', 'clock', 'clone', 'close', 'cloth', 'cloud', 'clown', 'coach',
  'coast', 'cobra', 'cocoa', 'comet', 'comic', 'coral', 'couch', 'could', 'count', 'court',
  'cover', 'craft', 'crane', 'crash', 'crate', 'crave', 'crawl', 'crazy', 'creak', 'cream',
  'creek', 'crest', 'crisp', 'crook', 'cross', 'crowd', 'crown', 'crush', 'crust', 'crypt',
  'cubic', 'curry', 'curve', 'cycle', 'daily', 'dairy', 'daisy', 'dance', 'dandy', 'datum',
  'delta', 'demon', 'denim', 'dense', 'depot', 'depth', 'derby', 'desk', 'diary', 'digit',
  'diner', 'disco', 'ditch', 'diver', 'dizzy', 'dodge', 'donor', 'donut', 'doubt', 'dough',
  'draft', 'drain', 'drake', 'drama', 'drank', 'drape', 'drawl', 'dream', 'dress', 'drift',
  'drill', 'drink', 'drive', 'drone', 'droop', 'drown', 'drums', 'dryer', 'ducky', 'dunes',
  'dusty', 'dwarf', 'dwell', 'eager', 'eagle', 'early', 'earth', 'easel', 'ebony', 'eclat'
];

interface ActiveSession {
  vaultId: string;
  saltHex: string;
  dek: Uint8Array;
}

let activeSession: ActiveSession | null = null;
const pendingBreachChecks = new Map<
  string,
  { vaultId: string; saltHex: string; suffix: string }
>();

const initPromise = (async () => {
  await sodium.ready;
  return true;
})();

function wipeSession(): number {
  pendingBreachChecks.clear();
  if (!activeSession) return 0;
  sodium.memzero(activeSession.dek);
  activeSession = null;
  return 1;
}

function requireActiveSession(vaultId: string, saltHex: string): ActiveSession {
  if (!activeSession || activeSession.vaultId !== vaultId || activeSession.saltHex !== saltHex) {
    throw new Error('VAULT_LOCKED: Active cryptographic session is locked or stale.');
  }
  return activeSession;
}

function enforceOwaspKdfParams(params?: Partial<KdfParams>): KdfParams {
  const opslimit = Math.max(HARD_FLOOR_OPSLIMIT, Math.floor(params?.opslimit ?? 3));
  const memlimit = Math.max(HARD_FLOOR_MEMLIMIT, Math.floor(params?.memlimit ?? 64 * 1024 * 1024));
  return {
    opslimit,
    memlimit,
    algorithm: sodium.crypto_pwhash_ALG_ARGON2ID13
  };
}

function wrapDekBytes(
  dek: Uint8Array,
  kek: Uint8Array,
  adStr: string,
  extra?: Partial<WrappedKey>
): WrappedKey {
  const nonce = sodium.randombytes_buf(24);
  const ad = sodium.from_string(adStr);
  const encrypted = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(dek, ad, null, nonce, kek);
  const cipherDek = encrypted.subarray(0, 32);
  const tag = encrypted.subarray(32);
  return {
    nonceHex: sodium.to_hex(nonce),
    tagHex: sodium.to_hex(tag),
    cipherDekHex: sodium.to_hex(cipherDek),
    ...extra
  };
}

function unwrapDekBytes(wrapped: WrappedKey, kek: Uint8Array, adStr: string): Uint8Array {
  const nonce = sodium.from_hex(wrapped.nonceHex);
  const cipherDek = sodium.from_hex(wrapped.cipherDekHex);
  const tag = sodium.from_hex(wrapped.tagHex);
  const ad = sodium.from_string(adStr);
  const combined = new Uint8Array(cipherDek.length + tag.length);
  combined.set(cipherDek, 0);
  combined.set(tag, cipherDek.length);
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, combined, ad, nonce, kek);
}

function sealPlaintextWithKey(
  plaintext: string,
  key: Uint8Array,
  adStr: string
): { payload: EncryptedPayload; digestHex: string } {
  const plaintextBytes = sodium.from_string(plaintext);
  const nonce = sodium.randombytes_buf(24);
  const adBytes = sodium.from_string(adStr);

  const cipherAndTag = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintextBytes,
    adBytes,
    null,
    nonce,
    key
  );

  const cipherBytes = cipherAndTag.subarray(0, plaintextBytes.length);
  const tagBytes = cipherAndTag.subarray(plaintextBytes.length);

  const payload: EncryptedPayload = {
    nonceHex: sodium.to_hex(nonce),
    tagHex: sodium.to_hex(tagBytes),
    ciphertextHex: sodium.to_hex(cipherBytes),
    adHex: sodium.to_hex(adBytes)
  };
  const digestBytes = sodium.crypto_generichash(32, sodium.from_string(payload.ciphertextHex), null);
  return { payload, digestHex: sodium.to_hex(digestBytes) };
}

function openPayloadWithKey(payload: EncryptedPayload, key: Uint8Array, fallbackAd?: string): string {
  const nonce = sodium.from_hex(payload.nonceHex);
  const cipherBytes = sodium.from_hex(payload.ciphertextHex);
  const tagBytes = sodium.from_hex(payload.tagHex);
  const ad = payload.adHex
    ? sodium.from_hex(payload.adHex)
    : fallbackAd
    ? sodium.from_string(fallbackAd)
    : new Uint8Array(0);

  const combined = new Uint8Array(cipherBytes.length + tagBytes.length);
  combined.set(cipherBytes, 0);
  combined.set(tagBytes, cipherBytes.length);

  const decryptedBytes = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    combined,
    ad,
    nonce,
    key
  );
  return sodium.to_string(decryptedBytes);
}

function sealCloudPayloadWithKey(
  plaintext: string,
  key: Uint8Array,
  adStr: string
): { ciphertext: string; nonce: string } {
  const plaintextBytes = sodium.from_string(plaintext);
  const nonce = sodium.randombytes_buf(24);
  const adBytes = sodium.from_string(adStr);

  const cipherAndTag = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintextBytes,
    adBytes,
    null,
    nonce,
    key
  );
  const ciphertext = sodium.to_hex(cipherAndTag);
  if (new TextEncoder().encode(ciphertext).byteLength > MAX_CLOUD_CIPHERTEXT_BYTES) {
    throw new Error('CLOUD_PAYLOAD_TOO_LARGE: Vault payload exceeds the 5 MB cloud limit.');
  }
  return {
    ciphertext,
    nonce: sodium.to_hex(nonce)
  };
}

function openCloudPayloadWithKey(
  ciphertextHex: string,
  nonceHex: string,
  key: Uint8Array,
  adStr: string
): string {
  const combined = sodium.from_hex(ciphertextHex);
  const nonce = sodium.from_hex(nonceHex);
  const ad = sodium.from_string(adStr);
  const decryptedBytes = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    combined,
    ad,
    nonce,
    key
  );
  return sodium.to_string(decryptedBytes);
}

function derivePasswordKek(password: string, saltHex: string, params: KdfParams): Uint8Array {
  const salt = sodium.from_hex(saltHex);
  const pwBytes = sodium.from_string(password);
  try {
    return sodium.crypto_pwhash(
      32,
      pwBytes,
      salt,
      params.opslimit,
      params.memlimit,
      params.algorithm || sodium.crypto_pwhash_ALG_ARGON2ID13
    );
  } finally {
    sodium.memzero(pwBytes);
    sodium.memzero(salt);
  }
}

function deriveLegacyRecoveryKek(recoveryKeyHex: string): Uint8Array {
  const clean = recoveryKeyHex.replace(/[- ]/g, '').trim().toLowerCase();
  const inputBytes = sodium.from_string(`VF_RECOVERY_KEY_DERIVATION:${clean}`);
  try {
    return sodium.crypto_generichash(32, inputBytes, null);
  } finally {
    sodium.memzero(inputBytes);
  }
}

function deriveV3RecoveryKek(
  recoveryKeyHex: string,
  recoverySaltHex: string,
  recoveryKdfParams: KdfParams
): Uint8Array {
  const clean = recoveryKeyHex.replace(/[- ]/g, '').trim().toLowerCase();
  return derivePasswordKek(clean, recoverySaltHex, recoveryKdfParams);
}

function normalizeRecord(raw: any, fallbackVaultId: string): DecryptedRecord {
  const fav = Boolean(raw.isFavorite ?? raw.favorite ?? false);
  return {
    ...raw,
    vaultId: raw.vaultId || fallbackVaultId,
    isFavorite: fav,
    favorite: fav,
    isDeleted: Boolean(raw.isDeleted ?? false),
    version: typeof raw.version === 'number' ? raw.version : 1,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    category: typeof raw.category === 'string' ? raw.category : ''
  } as DecryptedRecord;
}

function decryptRowsWithDek(
  rows: WorkerEncryptedRow[],
  dek: Uint8Array,
  vaultId: string
): UnlockWorkerResult {
  const records: DecryptedRecord[] = [];
  let categories: VaultCategory[] = [];
  const failedRecordIds: string[] = [];

  for (const row of rows) {
    try {
      const fallbackAd = `VAULTFORGE_RECORD:${row.vaultId || vaultId}:${row.id}`;
      const plaintext = openPayloadWithKey(row.encryptedPayload, dek, fallbackAd);
      const parsed = JSON.parse(plaintext);

      if (row.type === 'vault_categories' || parsed?.type === 'vault_categories') {
        if (Array.isArray(parsed?.categories)) {
          categories = parsed.categories;
        }
      } else {
        records.push(normalizeRecord(parsed, vaultId));
      }
    } catch {
      failedRecordIds.push(row.id);
    }
  }

  return { records, categories, failedRecordIds };
}

function unwrapPrimaryWithMigrationCheck(params: {
  password: string;
  vaultId: string;
  userId?: string;
  saltHex: string;
  kdfParams: KdfParams;
  wrapped: WrappedKey;
  envelopeVersion: number;
  isFromServer?: boolean;
}): {
  dek: Uint8Array;
  kek: Uint8Array;
  usedLegacyAad: boolean;
  usedLocalUidFallback: boolean;
} {
  const allowLegacy =
    !params.isFromServer &&
    params.wrapped.aadFormat !== 'v3' &&
    params.envelopeVersion === 1;

  const validatedKdf = validateArgon2Floor(params.kdfParams, params.saltHex, {
    allowLegacy16MiB: allowLegacy
  });

  const kek = derivePasswordKek(params.password, params.saltHex, validatedKdf);

  const primaryAad = buildPrimaryDekAad(
    params.userId || 'local',
    params.vaultId,
    params.envelopeVersion,
    params.saltHex,
    validatedKdf
  );

  try {
    const dek = unwrapDekBytes(params.wrapped, kek, primaryAad);
    return { dek, kek, usedLegacyAad: false, usedLocalUidFallback: false };
  } catch {
    // Try 'local' uid fallback if vault was created offline before user signed in
    if (params.userId && params.wrapped.aadFormat === 'v3') {
      const localAad = buildPrimaryDekAad(
        'local',
        params.vaultId,
        params.envelopeVersion,
        params.saltHex,
        validatedKdf
      );
      try {
        const dek = unwrapDekBytes(params.wrapped, kek, localAad);
        return { dek, kek, usedLegacyAad: false, usedLocalUidFallback: true };
      } catch {
        // Continue to legacy check if permitted
      }
    }

    if (allowLegacy) {
      try {
        const dek = unwrapDekBytes(params.wrapped, kek, LEGACY_DEK_ENVELOPE_AD);
        return { dek, kek, usedLegacyAad: true, usedLocalUidFallback: false };
      } catch {
        // Fall through
      }
    }

    sodium.memzero(kek);
    throw new Error('Authentication failed: Invalid master password or tampered key envelope.');
  }
}

function unwrapRecoveryWithMigrationCheck(params: {
  recoveryKeyHex: string;
  vaultId: string;
  userId?: string;
  wrapped: WrappedKey;
  recoveryVersion: number;
  isFromServer?: boolean;
}): {
  dek: Uint8Array;
  usedLegacyAad: boolean;
  usedLocalUidFallback: boolean;
} {
  const hasV3RecoveryParams =
    params.wrapped.aadFormat === 'v3' ||
    Boolean(params.wrapped.recoverySaltHex && params.wrapped.recoveryKdfParams);

  if (hasV3RecoveryParams) {
    const recKdf = validateArgon2Floor(
      params.wrapped.recoveryKdfParams,
      params.wrapped.recoverySaltHex,
      { allowLegacy16MiB: false }
    );
    const recSalt = params.wrapped.recoverySaltHex!;
    const recKek = deriveV3RecoveryKek(params.recoveryKeyHex, recSalt, recKdf);

    try {
      const v3Aad = buildRecoveryDekAad(
        params.userId || 'local',
        params.vaultId,
        params.recoveryVersion,
        recSalt,
        recKdf
      );
      try {
        const dek = unwrapDekBytes(params.wrapped, recKek, v3Aad);
        return { dek, usedLegacyAad: false, usedLocalUidFallback: false };
      } catch {
        if (params.userId) {
          const localAad = buildRecoveryDekAad(
            'local',
            params.vaultId,
            params.recoveryVersion,
            recSalt,
            recKdf
          );
          const dek = unwrapDekBytes(params.wrapped, recKek, localAad);
          return { dek, usedLegacyAad: false, usedLocalUidFallback: true };
        }
        throw new Error('Invalid recovery key');
      }
    } finally {
      sodium.memzero(recKek);
    }
  }

  // Legacy Phase 2 recovery envelope (BLAKE2b + VAULTFORGE_RECOVERY_ENVELOPE_V1)
  if (params.isFromServer) {
    throw new Error('KDF_FLOOR_VIOLATION: Cloud recovery envelope lacks Argon2id recovery parameters.');
  }

  const legacyKek = deriveLegacyRecoveryKek(params.recoveryKeyHex);
  try {
    const dek = unwrapDekBytes(params.wrapped, legacyKek, LEGACY_RECOVERY_ENVELOPE_AD);
    return { dek, usedLegacyAad: true, usedLocalUidFallback: false };
  } finally {
    sodium.memzero(legacyKek);
  }
}

function randomRecordId(): string {
  return `rec_${sodium.to_hex(sodium.randombytes_buf(12))}`;
}

function randomCategoryId(): string {
  return `cat_${sodium.to_hex(sodium.randombytes_buf(12))}`;
}

interface NormalizedContentIdentity {
  type: DecryptedRecord['type'];
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  category: string;
  customFields: Array<{ label: string; value: string; isSensitive: boolean }>;
  content?: string;
  cardholderName?: string;
  cardNumber?: string;
  expiryMonth?: string;
  expiryYear?: string;
  cvv?: string;
  pin?: string;
  service?: string;
  apiKey?: string;
  apiSecret?: string;
  endpointUrl?: string;
}

function toNormalizedContentIdentity(
  record: DecryptedRecord,
  categoryNameById: Map<string, string>
): NormalizedContentIdentity {
  const resolvedCategory =
    (record.categoryId && categoryNameById.get(record.categoryId)) ||
    (record.category || '').trim();
  const customFields = (record.customFields || []).map((cf) => ({
    label: cf.label,
    value: cf.value,
    isSensitive: Boolean(cf.isSensitive)
  }));

  const base: NormalizedContentIdentity = {
    type: record.type,
    title: record.title || '',
    username: record.type === 'login' ? record.username || '' : '',
    password: record.type === 'login' ? record.password || '' : '',
    url:
      record.type === 'login'
        ? record.website ?? (record as any).url ?? ''
        : record.type === 'api_key'
        ? record.endpointUrl || ''
        : '',
    notes: record.notes || '',
    category: resolvedCategory,
    customFields
  };

  if (record.type === 'note') {
    base.content = record.content || '';
  } else if (record.type === 'card') {
    base.cardholderName = record.cardholderName || '';
    base.cardNumber = record.cardNumber || '';
    base.expiryMonth = record.expiryMonth || '';
    base.expiryYear = record.expiryYear || '';
    base.cvv = record.cvv || '';
    base.pin = record.pin || '';
  } else if (record.type === 'api_key') {
    base.service = record.service || '';
    base.apiKey = record.apiKey || '';
    base.apiSecret = record.apiSecret || '';
    base.endpointUrl = record.endpointUrl || '';
  }

  return base;
}

function digestNormalizedIdentity(identity: NormalizedContentIdentity): string {
  const canonicalBytes = sodium.from_string(JSON.stringify(identity));
  try {
    const hash = sodium.crypto_generichash(32, canonicalBytes, null);
    return sodium.to_hex(hash);
  } finally {
    sodium.memzero(canonicalBytes);
  }
}

function areNormalizedIdentitiesEqual(
  a: NormalizedContentIdentity,
  b: NormalizedContentIdentity
): boolean {
  if (
    a.type !== b.type ||
    a.title !== b.title ||
    a.username !== b.username ||
    a.password !== b.password ||
    a.url !== b.url ||
    a.notes !== b.notes ||
    a.category !== b.category ||
    a.content !== b.content ||
    a.cardholderName !== b.cardholderName ||
    a.cardNumber !== b.cardNumber ||
    a.expiryMonth !== b.expiryMonth ||
    a.expiryYear !== b.expiryYear ||
    a.cvv !== b.cvv ||
    a.pin !== b.pin ||
    a.service !== b.service ||
    a.apiKey !== b.apiKey ||
    a.apiSecret !== b.apiSecret ||
    a.endpointUrl !== b.endpointUrl ||
    a.customFields.length !== b.customFields.length
  ) {
    return false;
  }
  for (let i = 0; i < a.customFields.length; i++) {
    const cfA = a.customFields[i];
    const cfB = b.customFields[i];
    if (
      cfA.label !== cfB.label ||
      cfA.value !== cfB.value ||
      cfA.isSensitive !== cfB.isSensitive
    ) {
      return false;
    }
  }
  return true;
}

export async function handleCryptoRequest(req: WorkerRequest): Promise<WorkerResponse> {
  try {
    await initPromise;

    switch (req.type) {
      case 'INIT': {
        return {
          id: req.id,
          success: true,
          data: { versionMajor: sodium.SODIUM_LIBRARY_VERSION_MAJOR, ready: true }
        };
      }

      case 'CALIBRATE_KDF': {
        const testPwd = 'vaultforge_benchmark_passphrase';
        const testSalt = sodium.randombytes_buf(16);
        const t0 = performance.now();
        const bench = sodium.crypto_pwhash(
          32,
          testPwd,
          testSalt,
          2,
          HARD_FLOOR_MEMLIMIT,
          sodium.crypto_pwhash_ALG_ARGON2ID13
        );
        sodium.memzero(bench);
        const singlePassMs = performance.now() - t0;

        let opslimit = 3;
        let memlimit = 64 * 1024 * 1024;
        if (singlePassMs > 220) {
          opslimit = 2;
          memlimit = 32 * 1024 * 1024;
        } else if (singlePassMs < 60) {
          opslimit = 4;
          memlimit = 64 * 1024 * 1024;
        }

        return {
          id: req.id,
          success: true,
          data: {
            opslimit,
            memlimit,
            algorithm: sodium.crypto_pwhash_ALG_ARGON2ID13,
            benchmarkDurationMs: singlePassMs
          }
        };
      }

      case 'CREATE_VAULT': {
        const kdfParams = enforceOwaspKdfParams(req.customKdfParams);
        const recoveryKdfParams = enforceOwaspKdfParams(req.customKdfParams);
        const saltHex = sodium.to_hex(sodium.randombytes_buf(16));
        const recoverySaltHex = sodium.to_hex(sodium.randombytes_buf(16));

        const dek = sodium.randombytes_buf(32);
        let kek: Uint8Array | null = null;
        let recoveryBytes: Uint8Array | null = null;
        let recoveryKek: Uint8Array | null = null;

        try {
          const uid = req.userId || 'local';
          kek = derivePasswordKek(req.password, saltHex, kdfParams);
          const primaryAad = buildPrimaryDekAad(uid, req.vaultId, 1, saltHex, kdfParams);
          const primaryWrappedDek = wrapDekBytes(dek, kek, primaryAad, { aadFormat: 'v3' });

          recoveryBytes = sodium.randombytes_buf(32);
          const recoveryKeyHex = sodium.to_hex(recoveryBytes);
          recoveryKek = deriveV3RecoveryKek(recoveryKeyHex, recoverySaltHex, recoveryKdfParams);
          const recoveryAad = buildRecoveryDekAad(
            uid,
            req.vaultId,
            1,
            recoverySaltHex,
            recoveryKdfParams
          );
          const recoveryWrappedDek = wrapDekBytes(dek, recoveryKek, recoveryAad, {
            aadFormat: 'v3',
            recoverySaltHex,
            recoveryKdfParams
          });

          wipeSession();
          activeSession = { vaultId: req.vaultId, saltHex, dek };

          return {
            id: req.id,
            success: true,
            data: {
              saltHex,
              kdfParams,
              primaryWrappedDek,
              recoveryWrappedDek,
              recoveryKeyHex,
              envelopeVersion: 1,
              recoveryVersion: 1
            }
          };
        } catch (err) {
          sodium.memzero(dek);
          throw err;
        } finally {
          if (kek) sodium.memzero(kek);
          if (recoveryBytes) sodium.memzero(recoveryBytes);
          if (recoveryKek) sodium.memzero(recoveryKek);
        }
      }

      case 'UNLOCK_WITH_PASSWORD': {
        let kek: Uint8Array | null = null;
        let newKek: Uint8Array | null = null;
        let dek: Uint8Array | null = null;
        const currentEnvVer = req.envelopeVersion ?? 1;

        try {
          const unwrapped = unwrapPrimaryWithMigrationCheck({
            password: req.password,
            vaultId: req.vaultId,
            userId: req.userId,
            saltHex: req.saltHex,
            kdfParams: req.kdfParams,
            wrapped: req.primaryWrappedDek,
            envelopeVersion: currentEnvVer,
            isFromServer: req.isFromServer
          });
          dek = unwrapped.dek;
          kek = unwrapped.kek;

          let effectiveSaltHex = req.saltHex;
          let migratedPrimary: UnlockWorkerResult['migratedPrimary'] = undefined;

          // Migrate ONLY primaryWrappedDek (never touch recoveryWrappedDek or recoveryVersion)
          if (unwrapped.usedLegacyAad || (unwrapped.usedLocalUidFallback && req.userId)) {
            const nextEnvVer = currentEnvVer + 1;
            const nextSaltHex = sodium.to_hex(sodium.randombytes_buf(16));
            const nextKdfParams = enforceOwaspKdfParams(req.kdfParams);
            newKek = derivePasswordKek(req.password, nextSaltHex, nextKdfParams);
            const nextAad = buildPrimaryDekAad(
              req.userId || 'local',
              req.vaultId,
              nextEnvVer,
              nextSaltHex,
              nextKdfParams
            );
            const nextPrimaryWrappedDek = wrapDekBytes(dek, newKek, nextAad, {
              aadFormat: 'v3'
            });
            effectiveSaltHex = nextSaltHex;
            migratedPrimary = {
              saltHex: nextSaltHex,
              kdfParams: nextKdfParams,
              primaryWrappedDek: nextPrimaryWrappedDek,
              envelopeVersion: nextEnvVer
            };
          }

          wipeSession();
          activeSession = { vaultId: req.vaultId, saltHex: effectiveSaltHex, dek };

          const result = decryptRowsWithDek(req.rows, dek, req.vaultId);

          if (req.cloudPayload && req.userId) {
            const payloadAd = buildCloudPayloadAad(
              req.userId,
              req.vaultId,
              req.cloudPayload.revision,
              req.cloudPayload.envelopeVersion,
              req.cloudPayload.schemaVersion
            );
            const plainStr = openCloudPayloadWithKey(
              req.cloudPayload.ciphertext,
              req.cloudPayload.nonce,
              dek,
              payloadAd
            );
            const parsedCloud = JSON.parse(plainStr);
            result.cloudVaultData = {
              vaultName: parsedCloud.vaultName || 'Cloud Vault',
              vaultColor: parsedCloud.vaultColor || '#2F6BFF',
              records: Array.isArray(parsedCloud.records)
                ? parsedCloud.records.map((r: any) => normalizeRecord(r, req.vaultId))
                : [],
              categories: Array.isArray(parsedCloud.categories) ? parsedCloud.categories : []
            };
          }

          if (migratedPrimary) {
            result.migratedPrimary = migratedPrimary;
          }

          return { id: req.id, success: true, data: result };
        } catch (err: any) {
          if (dek && (!activeSession || activeSession.dek !== dek)) {
            sodium.memzero(dek);
          }
          return {
            id: req.id,
            success: false,
            error: err?.message?.startsWith('KDF_FLOOR_VIOLATION')
              ? err.message
              : 'Authentication failed: Invalid master password or corrupted envelope.'
          };
        } finally {
          if (kek) sodium.memzero(kek);
          if (newKek) sodium.memzero(newKek);
        }
      }

      case 'UNLOCK_WITH_RECOVERY': {
        let dek: Uint8Array | null = null;
        let newRecKek: Uint8Array | null = null;
        const currentRecVer = req.recoveryVersion ?? 1;

        try {
          const unwrapped = unwrapRecoveryWithMigrationCheck({
            recoveryKeyHex: req.recoveryKeyHex,
            vaultId: req.vaultId,
            userId: req.userId,
            wrapped: req.recoveryWrappedDek,
            recoveryVersion: currentRecVer,
            isFromServer: req.isFromServer
          });
          dek = unwrapped.dek;

          let migratedRecovery: UnlockWorkerResult['migratedRecovery'] = undefined;
          // Migrate ONLY recoveryWrappedDek (never touch primaryWrappedDek or envelopeVersion)
          if (unwrapped.usedLegacyAad || (unwrapped.usedLocalUidFallback && req.userId)) {
            const nextRecVer = currentRecVer + 1;
            const recSaltHex = sodium.to_hex(sodium.randombytes_buf(16));
            const recKdfParams = enforceOwaspKdfParams({
              opslimit: HARD_FLOOR_OPSLIMIT,
              memlimit: HARD_FLOOR_MEMLIMIT
            });
            newRecKek = deriveV3RecoveryKek(req.recoveryKeyHex, recSaltHex, recKdfParams);
            const recAad = buildRecoveryDekAad(
              req.userId || 'local',
              req.vaultId,
              nextRecVer,
              recSaltHex,
              recKdfParams
            );
            const nextRecWrapped = wrapDekBytes(dek, newRecKek, recAad, {
              aadFormat: 'v3',
              recoverySaltHex: recSaltHex,
              recoveryKdfParams: recKdfParams
            });
            migratedRecovery = {
              recoveryWrappedDek: nextRecWrapped,
              recoveryVersion: nextRecVer
            };
          }

          wipeSession();
          activeSession = { vaultId: req.vaultId, saltHex: req.saltHex, dek };

          const result = decryptRowsWithDek(req.rows, dek, req.vaultId);

          if (req.cloudPayload && req.userId) {
            const payloadAd = buildCloudPayloadAad(
              req.userId,
              req.vaultId,
              req.cloudPayload.revision,
              req.cloudPayload.envelopeVersion,
              req.cloudPayload.schemaVersion
            );
            const plainStr = openCloudPayloadWithKey(
              req.cloudPayload.ciphertext,
              req.cloudPayload.nonce,
              dek,
              payloadAd
            );
            const parsedCloud = JSON.parse(plainStr);
            result.cloudVaultData = {
              vaultName: parsedCloud.vaultName || 'Cloud Vault',
              vaultColor: parsedCloud.vaultColor || '#2F6BFF',
              records: Array.isArray(parsedCloud.records)
                ? parsedCloud.records.map((r: any) => normalizeRecord(r, req.vaultId))
                : [],
              categories: Array.isArray(parsedCloud.categories) ? parsedCloud.categories : []
            };
          }

          if (migratedRecovery) {
            result.migratedRecovery = migratedRecovery;
          }

          return { id: req.id, success: true, data: result };
        } catch (err: any) {
          if (dek && (!activeSession || activeSession.dek !== dek)) {
            sodium.memzero(dek);
          }
          return {
            id: req.id,
            success: false,
            error: err?.message?.startsWith('KDF_FLOOR_VIOLATION')
              ? err.message
              : 'Invalid emergency recovery key.'
          };
        } finally {
          if (newRecKek) sodium.memzero(newRecKek);
        }
      }

      case 'SEAL_RECORD': {
        const session = requireActiveSession(req.vaultId, req.saltHex);
        const adStr = `VAULTFORGE_RECORD:${req.vaultId}:${req.recordId}`;
        const sealed = sealPlaintextWithKey(req.plaintext, session.dek, adStr);
        return { id: req.id, success: true, data: sealed };
      }

      case 'OPEN_RECORD': {
        const session = requireActiveSession(req.vaultId, req.saltHex);
        const plaintext = openPayloadWithKey(req.payload, session.dek, req.ad);
        return { id: req.id, success: true, data: { plaintext } };
      }

      case 'REWRAP_DEK': {
        const session = requireActiveSession(req.vaultId, req.currentSaltHex);
        let currentKek: Uint8Array | null = null;
        let verifiedDek: Uint8Array | null = null;
        let newKek: Uint8Array | null = null;
        const currentEnvVer = req.currentEnvelopeVersion ?? 1;

        try {
          try {
            const verified = unwrapPrimaryWithMigrationCheck({
              password: req.currentPassword,
              vaultId: req.vaultId,
              userId: req.userId,
              saltHex: req.currentSaltHex,
              kdfParams: req.currentKdfParams,
              wrapped: req.currentPrimaryWrappedDek,
              envelopeVersion: currentEnvVer,
              isFromServer: false
            });
            currentKek = verified.kek;
            verifiedDek = verified.dek;
          } catch {
            return {
              id: req.id,
              success: false,
              error: 'Current master password is incorrect.'
            };
          }

          const newSaltHex = sodium.to_hex(sodium.randombytes_buf(16));
          const newKdfParams = enforceOwaspKdfParams(req.newKdfParams || req.currentKdfParams);
          const newEnvelopeVersion = Math.max(
            currentEnvVer + 1,
            req.minEnvelopeVersion ?? 1
          );
          newKek = derivePasswordKek(req.newPassword, newSaltHex, newKdfParams);
          const newAad = buildPrimaryDekAad(
            req.userId || 'local',
            req.vaultId,
            newEnvelopeVersion,
            newSaltHex,
            newKdfParams
          );
          // Re-wrap primaryWrappedDek ONLY (never touch recoveryWrappedDek or recoveryVersion)
          const newPrimaryWrappedDek = wrapDekBytes(session.dek, newKek, newAad, {
            aadFormat: 'v3'
          });

          return {
            id: req.id,
            success: true,
            data: {
              newSaltHex,
              newKdfParams,
              newPrimaryWrappedDek,
              newEnvelopeVersion
            }
          };
        } finally {
          if (currentKek) sodium.memzero(currentKek);
          if (verifiedDek) sodium.memzero(verifiedDek);
          if (newKek) sodium.memzero(newKek);
        }
      }

      case 'COMMIT_SESSION_SALT': {
        const session = requireActiveSession(req.vaultId, req.expectedSaltHex);
        session.saltHex = req.newSaltHex;
        return { id: req.id, success: true, data: { ok: true } };
      }

      case 'ROTATE_RECOVERY_ENVELOPE': {
        const session = requireActiveSession(req.vaultId, req.saltHex);
        const recSaltHex = sodium.to_hex(sodium.randombytes_buf(16));
        const recKdfParams = enforceOwaspKdfParams(req.customKdfParams);
        const recBytes = sodium.randombytes_buf(32);
        const recoveryKeyHex = sodium.to_hex(recBytes);
        let recKek: Uint8Array | null = null;
        try {
          recKek = deriveV3RecoveryKek(recoveryKeyHex, recSaltHex, recKdfParams);
          const recAad = buildRecoveryDekAad(
            req.userId,
            req.vaultId,
            req.targetRecoveryVersion,
            recSaltHex,
            recKdfParams
          );
          const recoveryWrappedDek = wrapDekBytes(session.dek, recKek, recAad, {
            aadFormat: 'v3',
            recoverySaltHex: recSaltHex,
            recoveryKdfParams: recKdfParams
          });
          return {
            id: req.id,
            success: true,
            data: {
              recoveryWrappedDek,
              recoveryKeyHex,
              recoveryVersion: req.targetRecoveryVersion
            }
          };
        } finally {
          sodium.memzero(recBytes);
          if (recKek) sodium.memzero(recKek);
        }
      }

      case 'SEAL_CLOUD_PAYLOAD': {
        const session = requireActiveSession(req.vaultId, req.saltHex);
        const adStr = buildCloudPayloadAad(
          req.userId,
          req.vaultId,
          req.targetRevision,
          req.envelopeVersion,
          req.schemaVersion
        );
        const sealed = sealCloudPayloadWithKey(req.plaintext, session.dek, adStr);
        return { id: req.id, success: true, data: sealed };
      }

      case 'OPEN_CLOUD_PAYLOAD': {
        const session = requireActiveSession(req.vaultId, req.saltHex);
        const adStr = buildCloudPayloadAad(
          req.userId,
          req.vaultId,
          req.revision,
          req.envelopeVersion,
          req.schemaVersion
        );
        const plaintext = openCloudPayloadWithKey(req.ciphertext, req.nonce, session.dek, adStr);
        return { id: req.id, success: true, data: { plaintext } };
      }

      case 'MERGE_CLOUD_WITH_LOCAL': {
        const localSession = requireActiveSession(req.localVaultId, req.localSaltHex);
        const cloud = req.cloudRow;

        // Hard Argon2id floor check BEFORE running KDF on cloud row
        validateArgon2Floor(cloud.kdf_params, cloud.salt_hex, { allowLegacy16MiB: false });

        let cloudKek: Uint8Array | null = null;
        let cloudDek: Uint8Array | null = null;

        try {
          if (req.cloudPassword && req.cloudPassword.length > 0) {
            const unwrapped = unwrapPrimaryWithMigrationCheck({
              password: req.cloudPassword,
              vaultId: cloud.vault_id,
              userId: req.userId,
              saltHex: cloud.salt_hex,
              kdfParams: cloud.kdf_params,
              wrapped: cloud.primary_wrapped_dek,
              envelopeVersion: cloud.envelope_version,
              isFromServer: true
            });
            cloudKek = unwrapped.kek;
            cloudDek = unwrapped.dek;
          } else if (req.cloudRecoveryKeyHex && req.cloudRecoveryKeyHex.trim().length > 0) {
            if (!cloud.recovery_wrapped_dek) {
              throw new Error('Cloud vault has no recovery envelope.');
            }
            const unwrapped = unwrapRecoveryWithMigrationCheck({
              recoveryKeyHex: req.cloudRecoveryKeyHex,
              vaultId: cloud.vault_id,
              userId: req.userId,
              wrapped: cloud.recovery_wrapped_dek,
              recoveryVersion: cloud.recovery_version,
              isFromServer: true
            });
            cloudDek = unwrapped.dek;
          } else {
            throw new Error('Provide the Cloud Vault Master Password or Recovery Key to merge.');
          }

          // Decrypt local rows under local DEK & cloud payload under cloud DEK
          const localDecrypted = decryptRowsWithDek(
            req.localRows,
            localSession.dek,
            req.localVaultId
          );
          const cloudAd = buildCloudPayloadAad(
            req.userId,
            cloud.vault_id,
            cloud.revision,
            cloud.envelope_version,
            cloud.schema_version
          );
          const cloudPlain = openCloudPayloadWithKey(
            cloud.ciphertext,
            cloud.nonce,
            cloudDek,
            cloudAd
          );
          const parsedCloud = JSON.parse(cloudPlain);
          const cloudRecords: DecryptedRecord[] = Array.isArray(parsedCloud.records)
            ? parsedCloud.records.map((r: any) => normalizeRecord(r, cloud.vault_id))
            : [];
          const cloudCategories: VaultCategory[] = Array.isArray(parsedCloud.categories)
            ? parsedCloud.categories
            : [];

          const { merged: mergedRecords, conflictCopyCount } = mergeVaultRecords(
            localDecrypted.records,
            cloudRecords,
            {
              targetVaultId: cloud.vault_id,
              currentDeviceId: req.deviceId,
              generateId: randomRecordId,
              purgeOldTombstones: true
            }
          );
          const mergedCategories = mergeVaultCategories(
            localDecrypted.categories,
            cloudCategories
          );

          // Re-seal all merged records & categories under cloudDek!
          const sealedLocalRows: WorkerEncryptedRow[] = [];
          for (const rec of mergedRecords) {
            const adStr = `VAULTFORGE_RECORD:${cloud.vault_id}:${rec.id}`;
            const { payload, digestHex } = sealPlaintextWithKey(
              JSON.stringify(rec),
              cloudDek,
              adStr
            );
            sealedLocalRows.push({
              id: rec.id,
              vaultId: cloud.vault_id,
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

          let categoriesRow: WorkerEncryptedRow | null = null;
          if (mergedCategories.length > 0) {
            const catId = `vf_categories_${cloud.vault_id}`;
            const now = Date.now();
            const { payload, digestHex } = sealPlaintextWithKey(
              JSON.stringify({
                type: 'vault_categories',
                categories: mergedCategories,
                updatedAt: now
              }),
              cloudDek,
              `VAULTFORGE_RECORD:${cloud.vault_id}:${catId}`
            );
            categoriesRow = {
              id: catId,
              vaultId: cloud.vault_id,
              type: 'vault_categories',
              encryptedPayload: payload,
              createdAt: now,
              updatedAt: now,
              isDeleted: false,
              isFavorite: false,
              category: '',
              digestHex
            };
          }

          const targetRevision = cloud.revision + 1;
          const cloudPayloadAd = buildCloudPayloadAad(
            req.userId,
            cloud.vault_id,
            targetRevision,
            cloud.envelope_version,
            cloud.schema_version
          );
          const cloudSealedPayload = sealCloudPayloadWithKey(
            JSON.stringify({
              schemaVersion: cloud.schema_version,
              vaultId: cloud.vault_id,
              vaultName: parsedCloud.vaultName || 'Cloud Vault',
              vaultColor: parsedCloud.vaultColor || '#2F6BFF',
              records: mergedRecords,
              categories: mergedCategories
            }),
            cloudDek,
            cloudPayloadAd
          );

          // Promote worker activeSession to cloudDek and wipe old localDek
          sodium.memzero(localSession.dek);
          activeSession = {
            vaultId: cloud.vault_id,
            saltHex: cloud.salt_hex,
            dek: cloudDek
          };

          const out: MergeCloudWorkerResult = {
            mergedRecords,
            mergedCategories,
            sealedLocalRows,
            categoriesRow,
            cloudSealedPayload,
            targetRevision,
            conflictCopyCount
          };

          return { id: req.id, success: true, data: out };
        } catch (err) {
          if (cloudDek && (!activeSession || activeSession.dek !== cloudDek)) {
            sodium.memzero(cloudDek);
          }
          throw err;
        } finally {
          if (cloudKek) sodium.memzero(cloudKek);
        }
      }

      case 'IMPORT_BACKUP': {
        const session = requireActiveSession(req.targetVaultId, req.targetSaltHex);
        const pkg = sanitizeBackupPackageStrict(req.backupPackage);
        const meta = pkg.vaultMeta;
        const sourceVaultId = meta.vaultId || meta.id || pkg.encryptedRecords[0]?.vaultId || '';

        let backupKek: Uint8Array | null = null;
        let backupDek: Uint8Array | null = null;

        try {
          const hasPassword = typeof req.password === 'string' && req.password.length > 0;
          const hasRecovery =
            typeof req.recoveryKeyHex === 'string' && req.recoveryKeyHex.trim().length > 0;

          if (!hasPassword && !hasRecovery) {
            throw new BackupAbortError('Provide the backup Master Password or Emergency Recovery Key.');
          }

          try {
            if (hasPassword) {
              const unwrapped = unwrapPrimaryWithMigrationCheck({
                password: req.password!,
                vaultId: sourceVaultId,
                saltHex: meta.saltHex,
                kdfParams: meta.kdfParams,
                wrapped: meta.primaryWrappedDek,
                envelopeVersion: meta.envelopeVersion ?? 1,
                isFromServer: false
              });
              backupKek = unwrapped.kek;
              backupDek = unwrapped.dek;
            } else {
              const unwrapped = unwrapRecoveryWithMigrationCheck({
                recoveryKeyHex: req.recoveryKeyHex!,
                vaultId: sourceVaultId,
                wrapped: meta.recoveryWrappedDek,
                recoveryVersion: meta.recoveryVersion ?? 1,
                isFromServer: false
              });
              backupDek = unwrapped.dek;
            }
          } catch (err: any) {
            if (err instanceof BackupAbortError || err?.message?.startsWith('KDF_FLOOR_VIOLATION')) {
              throw err;
            }
            throw new BackupAbortError('Backup decryption failed. Check your Master Password or Recovery Key.');
          }

          // Decrypt existing vault rows inside the worker so comparison secrets never cross IPC
          const existingDecrypted = decryptRowsWithDek(
            Array.isArray(req.existingRows) ? req.existingRows : [],
            session.dek,
            req.targetVaultId
          );

          const mergedCategories: VaultCategory[] = [];
          const existingById = new Map<string, VaultCategory>();
          const existingByLowerName = new Map<string, VaultCategory>();
          const categoryNameById = new Map<string, string>();

          for (const c of [...existingDecrypted.categories, ...(req.existingCategories || [])]) {
            if (!c || typeof c.id !== 'string' || typeof c.name !== 'string') continue;
            const cleanName = c.name.trim();
            if (!cleanName) continue;
            if (!existingById.has(c.id)) {
              const cleanCat: VaultCategory = {
                id: c.id,
                name: cleanName,
                color: c.color || '#22E3FF'
              };
              mergedCategories.push(cleanCat);
              existingById.set(cleanCat.id, cleanCat);
              const lower = cleanName.toLowerCase();
              if (!existingByLowerName.has(lower)) {
                existingByLowerName.set(lower, cleanCat);
              }
              categoryNameById.set(cleanCat.id, cleanCat.name);
            }
          }

          const seenIdentities = new Map<string, NormalizedContentIdentity[]>();
          const registerIdentity = (identity: NormalizedContentIdentity): boolean => {
            const digest = digestNormalizedIdentity(identity);
            const bucket = seenIdentities.get(digest) || [];
            for (const existing of bucket) {
              if (areNormalizedIdentitiesEqual(existing, identity)) {
                return false;
              }
            }
            bucket.push(identity);
            seenIdentities.set(digest, bucket);
            return true;
          };

          for (const existingItem of existingDecrypted.records) {
            if (existingItem.isDeleted || (existingItem as any).deleted) continue;
            registerIdentity(toNormalizedContentIdentity(existingItem, categoryNameById));
          }

          // Pass 1: Decrypt and strictly parse all rows before accepting any item.
          // Any AEAD decryption error, JSON error, or prototype-key error aborts the entire import.
          const parsedPayloads: Array<{ rowType: string; parsed: unknown }> = [];
          for (const row of pkg.encryptedRecords) {
            const fallbackAd = `VAULTFORGE_RECORD:${row.vaultId || sourceVaultId}:${row.id}`;
            let plaintext: string;
            try {
              plaintext = openPayloadWithKey(row.encryptedPayload, backupDek, fallbackAd);
            } catch {
              throw new BackupAbortError('Backup decryption failed: integrity check failed.');
            }
            const parsed = safeJsonParseStrict(plaintext);
            parsedPayloads.push({ rowType: row.type, parsed });
          }

          // Pass 2: Extract & reconcile backup categories by name
          const backupCategoryPayloads: VaultCategory[] = [];
          const recordPayloads: unknown[] = [];

          for (const entry of parsedPayloads) {
            const asObj = entry.parsed as Record<string, unknown> | null;
            if (entry.rowType === 'vault_categories' || (asObj && typeof asObj === 'object' && asObj.type === 'vault_categories')) {
              const catRes = validateAndSanitizeDecryptedBackupPayload(
                entry.parsed,
                req.targetVaultId,
                'cat_unused',
                req.deviceId
              );
              if (catRes.kind === 'categories') {
                backupCategoryPayloads.push(...catRes.categories);
              }
              continue;
            }
            recordPayloads.push(entry.parsed);
          }

          const backupCatIdToTarget = new Map<string, VaultCategory>();
          let newCategoriesCreated = 0;

          for (const bCat of backupCategoryPayloads) {
            const lower = bCat.name.trim().toLowerCase();
            if (!lower) continue;
            const existingMatch = existingByLowerName.get(lower);
            if (existingMatch) {
              backupCatIdToTarget.set(bCat.id, existingMatch);
            } else {
              const createdCat: VaultCategory = {
                id: randomCategoryId(),
                name: bCat.name.trim(),
                color: bCat.color || '#22E3FF'
              };
              mergedCategories.push(createdCat);
              existingById.set(createdCat.id, createdCat);
              existingByLowerName.set(lower, createdCat);
              categoryNameById.set(createdCat.id, createdCat.name);
              backupCatIdToTarget.set(bCat.id, createdCat);
              newCategoriesCreated += 1;
            }
          }

          // Pass 3: Validate, remap categories, deduplicate inside worker, and re-seal valid items
          const decryptedItems: DecryptedRecord[] = [];
          const sealedRows: WorkerEncryptedRow[] = [];
          let imported = 0;
          let skipped = 0;
          let invalid = 0;

          for (const rawPayload of recordPayloads) {
            const freshId = randomRecordId();
            const validation = validateAndSanitizeDecryptedBackupPayload(
              rawPayload,
              req.targetVaultId,
              freshId,
              req.deviceId
            );

            if (validation.kind === 'tombstone') {
              skipped += 1;
              continue;
            }
            if (validation.kind === 'invalid' || validation.kind === 'categories') {
              invalid += 1;
              continue;
            }

            const cleanItem = validation.item;
            let resolvedCategory: VaultCategory | undefined;
            if (validation.rawCategoryId && backupCatIdToTarget.has(validation.rawCategoryId)) {
              resolvedCategory = backupCatIdToTarget.get(validation.rawCategoryId);
            } else if (validation.rawCategoryId && existingById.has(validation.rawCategoryId)) {
              resolvedCategory = existingById.get(validation.rawCategoryId);
            } else if (validation.rawCategoryName) {
              resolvedCategory = existingByLowerName.get(validation.rawCategoryName.toLowerCase());
            }

            if (resolvedCategory) {
              cleanItem.categoryId = resolvedCategory.id;
              cleanItem.category = resolvedCategory.name;
            } else {
              delete cleanItem.categoryId;
              cleanItem.category = validation.rawCategoryName || '';
            }

            const identity = toNormalizedContentIdentity(cleanItem, categoryNameById);
            if (!registerIdentity(identity)) {
              skipped += 1;
              continue;
            }

            const adStr = `VAULTFORGE_RECORD:${req.targetVaultId}:${cleanItem.id}`;
            const { payload, digestHex } = sealPlaintextWithKey(
              JSON.stringify(cleanItem),
              session.dek,
              adStr
            );

            sealedRows.push({
              id: cleanItem.id,
              vaultId: req.targetVaultId,
              type: cleanItem.type,
              encryptedPayload: payload,
              createdAt: cleanItem.createdAt,
              updatedAt: cleanItem.updatedAt,
              isDeleted: false,
              isFavorite: cleanItem.isFavorite,
              category: cleanItem.category || '',
              digestHex
            });
            decryptedItems.push(cleanItem);
            imported += 1;
          }

          let categoriesRow: WorkerEncryptedRow | null = null;
          if (newCategoriesCreated > 0) {
            const catRecordId = `vf_categories_${req.targetVaultId}`;
            const now = Date.now();
            const catPlain = JSON.stringify({
              type: 'vault_categories',
              categories: mergedCategories,
              updatedAt: now
            });
            const { payload, digestHex } = sealPlaintextWithKey(
              catPlain,
              session.dek,
              `VAULTFORGE_RECORD:${req.targetVaultId}:${catRecordId}`
            );
            categoriesRow = {
              id: catRecordId,
              vaultId: req.targetVaultId,
              type: 'vault_categories',
              encryptedPayload: payload,
              createdAt: now,
              updatedAt: now,
              isDeleted: false,
              isFavorite: false,
              category: '',
              digestHex
            };
          }

          const out: ImportBackupWorkerResult = {
            sealedRows,
            decryptedItems,
            categoriesRow,
            mergedCategories,
            imported,
            skipped,
            invalid
          };

          return { id: req.id, success: true, data: out };
        } finally {
          if (backupKek) sodium.memzero(backupKek);
          if (backupDek) sodium.memzero(backupDek);
        }
      }

      case 'GENERATE_PASSWORD': {
        const { uppercase, lowercase, numbers, symbols, excludeAmbiguous } = req.options;
        const sets: string[] = [];
        if (lowercase) sets.push(excludeAmbiguous ? 'abcdefghjkmnpqrstuvwxyz' : 'abcdefghijklmnopqrstuvwxyz');
        if (uppercase) sets.push(excludeAmbiguous ? 'ABCDEFGHJKMNPQRSTUVWXYZ' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
        if (numbers) sets.push(excludeAmbiguous ? '23456789' : '0123456789');
        if (symbols) sets.push('!@#$%^&*()-_=+[]{}|;:,.<>?');

        if (sets.length === 0) {
          sets.push('abcdefghijklmnopqrstuvwxyz', '0123456789');
        }

        const allChars = sets.join('');
        const targetLength = Math.max(4, req.length);
        const chars: string[] = [];

        for (let i = 0; i < sets.length && chars.length < targetLength; i++) {
          const s = sets[i];
          chars.push(s[sodium.randombytes_uniform(s.length)]);
        }

        while (chars.length < targetLength) {
          chars.push(allChars[sodium.randombytes_uniform(allChars.length)]);
        }

        for (let i = chars.length - 1; i > 0; i--) {
          const j = sodium.randombytes_uniform(i + 1);
          const tmp = chars[i];
          chars[i] = chars[j];
          chars[j] = tmp;
        }

        return { id: req.id, success: true, data: { password: chars.join('') } };
      }

      case 'GENERATE_PASSPHRASE': {
        const count = Math.max(3, Math.min(12, req.wordCount));
        const words: string[] = [];
        for (let i = 0; i < count; i++) {
          const idx = sodium.randombytes_uniform(PASSPHRASE_WORDS.length);
          let w = PASSPHRASE_WORDS[idx];
          if (req.capitalize) {
            w = w.charAt(0).toUpperCase() + w.slice(1);
          }
          words.push(w);
        }
        return {
          id: req.id,
          success: true,
          data: { passphrase: words.join(req.separator ?? '-') }
        };
      }

      case 'GENERATE_PIN': {
        let pin = '';
        for (let i = 0; i < req.length; i++) {
          pin += sodium.randombytes_uniform(10).toString();
        }
        return { id: req.id, success: true, data: { pin } };
      }

      case 'HASH_DIGEST': {
        const dataBytes = sodium.from_string(req.data);
        const digestBytes = sodium.crypto_generichash(32, dataBytes, null);
        return { id: req.id, success: true, data: { hashHex: sodium.to_hex(digestBytes) } };
      }

      case 'BREACH_COMPUTE_PREFIX': {
        requireActiveSession(req.vaultId, req.saltHex);
        const pwdBytes = new TextEncoder().encode(req.password);
        let digestBytes: Uint8Array | null = null;
        try {
          if (typeof crypto === 'undefined' || !crypto.subtle) {
            throw new Error('WebCrypto SubtleCrypto SHA-1 is unavailable in this environment.');
          }
          const digestBuf = await crypto.subtle.digest('SHA-1', pwdBytes);
          digestBytes = new Uint8Array(digestBuf);
          const fullHex = Array.from(digestBytes, (b) => b.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase();
          const prefix = fullHex.slice(0, 5);
          const suffix = fullHex.slice(5);
          const token = sodium.to_hex(sodium.randombytes_buf(16));
          pendingBreachChecks.set(token, {
            vaultId: req.vaultId,
            saltHex: req.saltHex,
            suffix
          });
          return { id: req.id, success: true, data: { token, prefix } };
        } finally {
          pwdBytes.fill(0);
          if (digestBytes) digestBytes.fill(0);
        }
      }

      case 'BREACH_MATCH_RANGE': {
        requireActiveSession(req.vaultId, req.saltHex);
        const entry = pendingBreachChecks.get(req.token);
        if (!entry || entry.vaultId !== req.vaultId || entry.saltHex !== req.saltHex) {
          throw new Error('BREACH_CHECK_EXPIRED: Pending breach check token is missing or stale.');
        }
        pendingBreachChecks.delete(req.token);

        const lines = req.rangeText.split(/\r?\n/);
        for (const line of lines) {
          if (!line) continue;
          const sepIdx = line.indexOf(':');
          if (sepIdx <= 0) continue;
          const lineSuffix = line.slice(0, sepIdx).trim().toUpperCase();
          const count = Number.parseInt(line.slice(sepIdx + 1).trim(), 10);
          // Ignore Add-Padding lines (count === 0); only count > 0 indicates a real breach
          if (lineSuffix === entry.suffix && Number.isFinite(count) && count > 0) {
            return { id: req.id, success: true, data: { breached: true, count } };
          }
        }
        return { id: req.id, success: true, data: { breached: false, count: 0 } };
      }

      case 'BREACH_DISCARD_TOKENS': {
        for (const tok of req.tokens) {
          pendingBreachChecks.delete(tok);
        }
        return { id: req.id, success: true, data: { ok: true } };
      }

      case 'LOCK_SESSION':
      case 'PANIC_LOCK': {
        const wipedBuffers = wipeSession();
        return { id: req.id, success: true, data: { wipedBuffers } };
      }

      default:
        throw new Error(`Unknown request type: ${(req as any).type}`);
    }
  } catch (err: any) {
    return {
      id: req.id,
      success: false,
      error: err?.message || 'Cryptographic engine error'
    };
  }
}
