/**
 * VAULTFORGE — Isolated Libsodium Cryptographic Engine
 * Holds the active Data Encryption Key (DEK) strictly in memory as Uint8Array,
 * bound to (vaultId, saltHex). Never returns raw DEK/KEK material over IPC.
 */

import sodium from 'libsodium-wrappers-sumo';
import type {
  WorkerRequest,
  WorkerResponse,
  KdfParams,
  WrappedKey,
  EncryptedPayload,
  WorkerEncryptedRow,
  UnlockWorkerResult,
  ImportBackupWorkerResult
} from './types';
import type { DecryptedRecord, VaultCategory } from '../types/vault';

const MIN_OWASP_MEMLIMIT = 19 * 1024 * 1024; // 19 MiB
const MIN_OWASP_OPSLIMIT = 2;

const DEK_ENVELOPE_AD = 'VAULTFORGE_DEK_ENVELOPE_V1';
const RECOVERY_ENVELOPE_AD = 'VAULTFORGE_RECOVERY_ENVELOPE_V1';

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

const initPromise = (async () => {
  await sodium.ready;
  return true;
})();

function wipeSession(): number {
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
  const opslimit = Math.max(MIN_OWASP_OPSLIMIT, Math.floor(params?.opslimit ?? 3));
  const memlimit = Math.max(MIN_OWASP_MEMLIMIT, Math.floor(params?.memlimit ?? 64 * 1024 * 1024));
  return {
    opslimit,
    memlimit,
    algorithm: sodium.crypto_pwhash_ALG_ARGON2ID13
  };
}

function wrapDekBytes(dek: Uint8Array, kek: Uint8Array, context: string): WrappedKey {
  const nonce = sodium.randombytes_buf(24);
  const ad = sodium.from_string(context);
  const encrypted = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(dek, ad, null, nonce, kek);
  const cipherDek = encrypted.subarray(0, 32);
  const tag = encrypted.subarray(32);
  return {
    nonceHex: sodium.to_hex(nonce),
    tagHex: sodium.to_hex(tag),
    cipherDekHex: sodium.to_hex(cipherDek)
  };
}

function unwrapDekBytes(wrapped: WrappedKey, kek: Uint8Array, context: string): Uint8Array {
  const nonce = sodium.from_hex(wrapped.nonceHex);
  const cipherDek = sodium.from_hex(wrapped.cipherDekHex);
  const tag = sodium.from_hex(wrapped.tagHex);
  const ad = sodium.from_string(context);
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

function derivePasswordKek(password: string, saltHex: string, params: KdfParams): Uint8Array {
  const salt = sodium.from_hex(saltHex);
  return sodium.crypto_pwhash(
    32,
    password,
    salt,
    params.opslimit,
    params.memlimit,
    params.algorithm || sodium.crypto_pwhash_ALG_ARGON2ID13
  );
}

function deriveRecoveryKek(recoveryKeyHex: string): Uint8Array {
  const clean = recoveryKeyHex.replace(/[- ]/g, '').trim().toLowerCase();
  const inputBytes = sodium.from_string(`VF_RECOVERY_KEY_DERIVATION:${clean}`);
  try {
    return sodium.crypto_generichash(32, inputBytes, null);
  } finally {
    sodium.memzero(inputBytes);
  }
}

function normalizeRecord(raw: any, fallbackVaultId: string): DecryptedRecord {
  const fav = Boolean(raw.isFavorite ?? raw.favorite ?? false);
  const base: any = {
    ...raw,
    vaultId: raw.vaultId || fallbackVaultId,
    isFavorite: fav,
    favorite: fav,
    isDeleted: Boolean(raw.isDeleted ?? false),
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    category: typeof raw.category === 'string' ? raw.category : ''
  };
  if (base.type === 'login' && base.passwordUpdatedAt === undefined) {
    // Keep passwordUpdatedAt undefined on read or backfill gracefully during analysis/edits
  }
  return base as DecryptedRecord;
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

function randomRecordId(): string {
  return `rec_${sodium.to_hex(sodium.randombytes_buf(12))}`;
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
          19 * 1024 * 1024,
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
        const saltBytes = sodium.randombytes_buf(16);
        const saltHex = sodium.to_hex(saltBytes);

        const dek = sodium.randombytes_buf(32);
        let kek: Uint8Array | null = null;
        let recoveryBytes: Uint8Array | null = null;
        let recoveryKek: Uint8Array | null = null;

        try {
          kek = derivePasswordKek(req.password, saltHex, kdfParams);
          const primaryWrappedDek = wrapDekBytes(dek, kek, DEK_ENVELOPE_AD);

          recoveryBytes = sodium.randombytes_buf(32);
          const recoveryKeyHex = sodium.to_hex(recoveryBytes);
          recoveryKek = deriveRecoveryKek(recoveryKeyHex);
          const recoveryWrappedDek = wrapDekBytes(dek, recoveryKek, RECOVERY_ENVELOPE_AD);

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
              recoveryKeyHex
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
        let dek: Uint8Array | null = null;
        try {
          kek = derivePasswordKek(req.password, req.saltHex, req.kdfParams);
          dek = unwrapDekBytes(req.primaryWrappedDek, kek, DEK_ENVELOPE_AD);

          wipeSession();
          activeSession = { vaultId: req.vaultId, saltHex: req.saltHex, dek };

          const result = decryptRowsWithDek(req.rows, dek, req.vaultId);
          return { id: req.id, success: true, data: result };
        } catch (err: any) {
          if (dek && (!activeSession || activeSession.dek !== dek)) {
            sodium.memzero(dek);
          }
          return {
            id: req.id,
            success: false,
            error: 'Authentication failed: Invalid master password or corrupted envelope.'
          };
        } finally {
          if (kek) sodium.memzero(kek);
        }
      }

      case 'UNLOCK_WITH_RECOVERY': {
        let recoveryKek: Uint8Array | null = null;
        let dek: Uint8Array | null = null;
        try {
          recoveryKek = deriveRecoveryKek(req.recoveryKeyHex);
          dek = unwrapDekBytes(req.recoveryWrappedDek, recoveryKek, RECOVERY_ENVELOPE_AD);

          wipeSession();
          activeSession = { vaultId: req.vaultId, saltHex: req.saltHex, dek };

          const result = decryptRowsWithDek(req.rows, dek, req.vaultId);
          return { id: req.id, success: true, data: result };
        } catch {
          if (dek && (!activeSession || activeSession.dek !== dek)) {
            sodium.memzero(dek);
          }
          return {
            id: req.id,
            success: false,
            error: 'Invalid emergency recovery key.'
          };
        } finally {
          if (recoveryKek) sodium.memzero(recoveryKek);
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

        try {
          currentKek = derivePasswordKek(
            req.currentPassword,
            req.currentSaltHex,
            req.currentKdfParams
          );
          try {
            verifiedDek = unwrapDekBytes(req.currentPrimaryWrappedDek, currentKek, DEK_ENVELOPE_AD);
          } catch {
            return {
              id: req.id,
              success: false,
              error: 'Current master password is incorrect.'
            };
          }

          const newSaltHex = sodium.to_hex(sodium.randombytes_buf(16));
          const newKdfParams = enforceOwaspKdfParams(
            req.newKdfParams || req.currentKdfParams
          );
          newKek = derivePasswordKek(req.newPassword, newSaltHex, newKdfParams);
          const newPrimaryWrappedDek = wrapDekBytes(session.dek, newKek, DEK_ENVELOPE_AD);

          return {
            id: req.id,
            success: true,
            data: {
              newSaltHex,
              newKdfParams,
              newPrimaryWrappedDek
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

      case 'IMPORT_BACKUP': {
        const session = requireActiveSession(req.targetVaultId, req.targetSaltHex);
        const pkg = req.backupPackage;
        if (!pkg || pkg.format !== 'VAULTFORGE_ENCRYPTED_BACKUP' || !pkg.vaultMeta) {
          throw new Error('Invalid backup format: missing VAULTFORGE_ENCRYPTED_BACKUP header.');
        }

        const meta = pkg.vaultMeta;
        if (!meta.saltHex || !meta.kdfParams || !meta.primaryWrappedDek || !meta.recoveryWrappedDek) {
          throw new Error('Backup metadata is incomplete.');
        }

        let backupKek: Uint8Array | null = null;
        let backupDek: Uint8Array | null = null;

        try {
          if (req.password && req.password.length > 0) {
            backupKek = derivePasswordKek(req.password, meta.saltHex, meta.kdfParams);
            backupDek = unwrapDekBytes(meta.primaryWrappedDek, backupKek, DEK_ENVELOPE_AD);
          } else if (req.recoveryKeyHex && req.recoveryKeyHex.trim().length > 0) {
            backupKek = deriveRecoveryKek(req.recoveryKeyHex);
            backupDek = unwrapDekBytes(meta.recoveryWrappedDek, backupKek, RECOVERY_ENVELOPE_AD);
          } else {
            throw new Error('Provide the backup Master Password or Emergency Recovery Key.');
          }

          const sourceVaultId =
            meta.vaultId || meta.id || pkg.encryptedRecords?.[0]?.vaultId || '';

          const decryptedItems: DecryptedRecord[] = [];
          const sealedRows: WorkerEncryptedRow[] = [];
          const importedCategories: VaultCategory[] = [];
          const rows = Array.isArray(pkg.encryptedRecords) ? pkg.encryptedRecords : [];

          for (const row of rows) {
            const fallbackAd = `VAULTFORGE_RECORD:${row.vaultId || sourceVaultId}:${row.id}`;
            const plaintext = openPayloadWithKey(row.encryptedPayload, backupDek, fallbackAd);
            const parsed = JSON.parse(plaintext);

            if (row.type === 'vault_categories' || parsed?.type === 'vault_categories') {
              if (Array.isArray(parsed?.categories)) {
                for (const c of parsed.categories) {
                  if (c && typeof c.id === 'string' && typeof c.name === 'string') {
                    importedCategories.push({
                      id: c.id,
                      name: c.name,
                      color: typeof c.color === 'string' ? c.color : '#22E3FF'
                    });
                  }
                }
              }
              continue;
            }

            if (!parsed || typeof parsed !== 'object' || !parsed.type || !parsed.title) {
              throw new Error(`Invalid record schema in backup row ${row.id}.`);
            }

            const now = Date.now();
            const newId = randomRecordId();
            const createdAt = typeof parsed.createdAt === 'number' ? parsed.createdAt : now;
            const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : createdAt;

            const cleanItem: DecryptedRecord = normalizeRecord(
              {
                ...parsed,
                id: newId,
                vaultId: req.targetVaultId,
                createdAt,
                updatedAt,
                ...(parsed.type === 'login'
                  ? { passwordUpdatedAt: parsed.passwordUpdatedAt ?? updatedAt }
                  : {})
              },
              req.targetVaultId
            );

            // Strip any stray legacy auth fields if ever embedded
            delete (cleanItem as any).pinAuth;
            delete (cleanItem as any).irisAuth;
            delete (cleanItem as any).govVerification;
            delete (cleanItem as any).biometricAuth;

            const adStr = `VAULTFORGE_RECORD:${req.targetVaultId}:${newId}`;
            const { payload, digestHex } = sealPlaintextWithKey(
              JSON.stringify(cleanItem),
              session.dek,
              adStr
            );

            sealedRows.push({
              id: newId,
              vaultId: req.targetVaultId,
              type: cleanItem.type,
              encryptedPayload: payload,
              createdAt: cleanItem.createdAt,
              updatedAt: cleanItem.updatedAt,
              isDeleted: cleanItem.isDeleted,
              isFavorite: cleanItem.isFavorite,
              category: cleanItem.category || '',
              digestHex
            });
            decryptedItems.push(cleanItem);
          }

          // Merge categories if imported
          const categoryMap = new Map<string, VaultCategory>();
          for (const c of req.existingCategories || []) {
            categoryMap.set(c.id, c);
          }
          for (const c of importedCategories) {
            if (!categoryMap.has(c.id)) {
              categoryMap.set(c.id, c);
            }
          }
          const mergedCategories = Array.from(categoryMap.values());
          let categoriesRow: WorkerEncryptedRow | null = null;

          if (importedCategories.length > 0) {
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
            mergedCategories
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

        // Guarantee inclusion of every selected character class
        for (let i = 0; i < sets.length && chars.length < targetLength; i++) {
          const s = sets[i];
          chars.push(s[sodium.randombytes_uniform(s.length)]);
        }

        // Fill remaining characters uniformly
        while (chars.length < targetLength) {
          chars.push(allChars[sodium.randombytes_uniform(allChars.length)]);
        }

        // CSPRNG Fisher-Yates shuffle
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
