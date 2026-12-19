/**
 * VAULTFORGE — Backup Envelope Bounds, Strict Allowlisting, Safe Parsing & CSV Escaping
 * Enforces pre-parse and pre-KDF security bounds without leaking sensitive payloads.
 */

import {
  HARD_FLOOR_ALGORITHM,
  HARD_FLOOR_OPSLIMIT,
  validateArgon2Floor
} from './kdfFloor';
import type {
  BackupPackage,
  BackupVaultMeta,
  EncryptedPayload,
  KdfParams,
  WorkerEncryptedRow,
  WrappedKey
} from './types';
import type {
  CustomField,
  DecryptedRecord,
  PasswordHistoryEntry,
  RecordType,
  VaultCategory
} from '../types/vault';

export const BACKUP_FORMAT = 'VAULTFORGE_ENCRYPTED_BACKUP' as const;
export const SUPPORTED_BACKUP_VERSIONS = ['1.0', '1.1'] as const;

export const BACKUP_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB hard cap
export const BACKUP_MAX_ITEMS = 5000;
export const BACKUP_MAX_JSON_DEPTH = 16;
export const BACKUP_MAX_META_NAME_LEN = 200;
export const BACKUP_MAX_ID_LEN = 128;
export const BACKUP_MAX_COLOR_LEN = 64;
export const BACKUP_MAX_FIELD_LEN = 10000;
export const BACKUP_MAX_SHORT_FIELD_LEN = 512;
export const BACKUP_MAX_URL_LEN = 2048;
export const BACKUP_MAX_CUSTOM_FIELDS = 50;
export const BACKUP_MAX_TAGS = 50;
export const BACKUP_MAX_PASSWORD_HISTORY = 25;
export const BACKUP_MAX_CATEGORIES = 200;
export const BACKUP_MAX_ROW_CIPHERTEXT_HEX_LEN = 512 * 1024; // 256 KiB binary ciphertext

export const BACKUP_KDF_CEILING_OPSLIMIT = 20;
export const BACKUP_KDF_CEILING_MEMLIMIT = 256 * 1024 * 1024; // 256 MiB
export const BACKUP_KDF_CEILING_PARALLELISM = 8;

const DISALLOWED_PROTO_KEYS = new Set(['__proto__', 'constructor']);
const ALLOWED_RECORD_TYPES = new Set<RecordType>(['login', 'note', 'card', 'api_key']);
const ALLOWED_ROW_TYPES = new Set<string>(['login', 'note', 'card', 'api_key', 'vault_categories']);

export class BackupAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupAbortError';
  }
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function isHexString(val: unknown, exactLen?: number, maxLen = 1024): val is string {
  if (typeof val !== 'string') return false;
  if (exactLen !== undefined && val.length !== exactLen) return false;
  if (val.length === 0 || val.length > maxLen || val.length % 2 !== 0) return false;
  return /^[0-9a-f]+$/i.test(val);
}

/**
 * Iterative O(N) pre-parse scanner enforcing byte size and nesting depth
 * BEFORE invoking JSON.parse so crafted deeply nested JSON cannot blow the stack.
 */
export function assertSafeJsonText(rawText: string): void {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    throw new BackupAbortError('Backup file is empty or unreadable.');
  }

  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > BACKUP_MAX_FILE_BYTES) {
    throw new BackupAbortError('Backup file exceeds the maximum allowed size limit.');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < rawText.length; i++) {
    const ch = rawText.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 92 /* '\\' */) {
        escaped = true;
      } else if (ch === 34 /* '"' */) {
        inString = false;
      }
      continue;
    }

    if (ch === 34 /* '"' */) {
      inString = true;
    } else if (ch === 123 /* '{' */ || ch === 91 /* '[' */) {
      depth += 1;
      if (depth > BACKUP_MAX_JSON_DEPTH) {
        throw new BackupAbortError('Backup JSON nesting depth exceeds safe bounds.');
      }
    } else if (ch === 125 /* '}' */ || ch === 93 /* ']' */) {
      depth -= 1;
      if (depth < 0) {
        throw new BackupAbortError('Backup file is malformed.');
      }
    }
  }

  if (inString || depth !== 0) {
    throw new BackupAbortError('Backup file is truncated or malformed.');
  }
}

/**
 * Recursively inspects own property names (including non-enumerable / __proto__ own properties)
 * to reject prototype-pollution vectors cleanly.
 */
export function assertNoPrototypeKeys(value: unknown, depth = 0): void {
  if (depth > BACKUP_MAX_JSON_DEPTH) {
    throw new BackupAbortError('Backup structure nesting depth exceeds safe bounds.');
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoPrototypeKeys(value[i], depth + 1);
    }
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new BackupAbortError('Backup contains disallowed prototype structure.');
  }
  const ownNames = Object.getOwnPropertyNames(value);
  for (const key of ownNames) {
    if (DISALLOWED_PROTO_KEYS.has(key)) {
      throw new BackupAbortError('Backup contains disallowed object keys.');
    }
    assertNoPrototypeKeys((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function safeJsonParseStrict(rawText: string): unknown {
  assertSafeJsonText(rawText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText, (key, val) => {
      if (DISALLOWED_PROTO_KEYS.has(key)) {
        throw new BackupAbortError('Backup contains disallowed object keys.');
      }
      return val;
    });
  } catch (err) {
    if (err instanceof BackupAbortError) {
      throw err;
    }
    throw new BackupAbortError('Backup file is not valid JSON.');
  }

  assertNoPrototypeKeys(parsed);
  return parsed;
}

export function validateBackupKdfBounds(
  kdfParams: unknown,
  saltHex: unknown,
  options: { allowLegacy16MiB?: boolean } = {}
): KdfParams {
  let validated: KdfParams;
  try {
    validated = validateArgon2Floor(kdfParams, saltHex, options);
  } catch (err: any) {
    const msg = typeof err?.message === 'string' && err.message.startsWith('KDF_FLOOR_VIOLATION')
      ? err.message
      : 'KDF_FLOOR_VIOLATION: Backup KDF parameters are below minimum security requirements.';
    throw new BackupAbortError(msg);
  }

  if (validated.algorithm !== HARD_FLOOR_ALGORITHM) {
    throw new BackupAbortError('Backup KDF algorithm is unsupported.');
  }
  if (
    validated.opslimit < HARD_FLOOR_OPSLIMIT ||
    validated.opslimit > BACKUP_KDF_CEILING_OPSLIMIT ||
    validated.memlimit > BACKUP_KDF_CEILING_MEMLIMIT ||
    (validated.parallelism ?? 1) > BACKUP_KDF_CEILING_PARALLELISM
  ) {
    throw new BackupAbortError('Backup KDF parameters exceed safe limits.');
  }

  return validated;
}

function sanitizeWrappedKey(raw: unknown): WrappedKey {
  if (!isPlainRecord(raw)) {
    throw new BackupAbortError('Backup key envelope metadata is invalid.');
  }
  if (!isHexString(raw.nonceHex, 48, 48)) {
    throw new BackupAbortError('Backup key envelope nonce is invalid.');
  }
  if (!isHexString(raw.tagHex, 32, 32)) {
    throw new BackupAbortError('Backup key envelope tag is invalid.');
  }
  if (!isHexString(raw.cipherDekHex, 64, 64)) {
    throw new BackupAbortError('Backup wrapped key payload is invalid.');
  }

  const out: WrappedKey = {
    nonceHex: raw.nonceHex,
    tagHex: raw.tagHex,
    cipherDekHex: raw.cipherDekHex
  };

  if (raw.aadFormat !== undefined) {
    if (raw.aadFormat !== 'v3') {
      throw new BackupAbortError('Backup key envelope format version is unsupported.');
    }
    out.aadFormat = 'v3';
  }

  if (raw.recoverySaltHex !== undefined || raw.recoveryKdfParams !== undefined) {
    const recKdf = validateBackupKdfBounds(raw.recoveryKdfParams, raw.recoverySaltHex, {
      allowLegacy16MiB: false
    });
    out.recoverySaltHex = raw.recoverySaltHex as string;
    out.recoveryKdfParams = recKdf;
  }

  return out;
}

function sanitizeEncryptedPayload(raw: unknown): EncryptedPayload {
  if (!isPlainRecord(raw)) {
    throw new BackupAbortError('Backup contains malformed encrypted payload.');
  }
  if (!isHexString(raw.nonceHex, 48, 48) || !isHexString(raw.tagHex, 32, 32)) {
    throw new BackupAbortError('Backup contains malformed cryptographic nonce or tag.');
  }
  if (!isHexString(raw.ciphertextHex, undefined, BACKUP_MAX_ROW_CIPHERTEXT_HEX_LEN)) {
    throw new BackupAbortError('Backup row ciphertext is invalid or exceeds size limits.');
  }
  const out: EncryptedPayload = {
    nonceHex: raw.nonceHex,
    tagHex: raw.tagHex,
    ciphertextHex: raw.ciphertextHex
  };
  if (raw.adHex !== undefined) {
    if (!isHexString(raw.adHex, undefined, 1024)) {
      throw new BackupAbortError('Backup row associated data is invalid.');
    }
    out.adHex = raw.adHex;
  }
  return out;
}

function sanitizeVaultMeta(raw: unknown): BackupVaultMeta {
  if (!isPlainRecord(raw)) {
    throw new BackupAbortError('Backup metadata is invalid.');
  }

  const name =
    typeof raw.name === 'string' && raw.name.length <= BACKUP_MAX_META_NAME_LEN
      ? raw.name
      : raw.name === undefined
      ? 'Imported Backup'
      : (() => {
          throw new BackupAbortError('Backup vault name exceeds allowed length.');
        })();

  const color =
    typeof raw.color === 'string' && raw.color.length <= BACKUP_MAX_COLOR_LEN
      ? raw.color
      : raw.color === undefined
      ? '#22E3FF'
      : (() => {
          throw new BackupAbortError('Backup color metadata is invalid.');
        })();

  if (raw.vaultId !== undefined && (typeof raw.vaultId !== 'string' || raw.vaultId.length > BACKUP_MAX_ID_LEN)) {
    throw new BackupAbortError('Backup vault identifier is invalid.');
  }
  if (raw.id !== undefined && (typeof raw.id !== 'string' || raw.id.length > BACKUP_MAX_ID_LEN)) {
    throw new BackupAbortError('Backup vault identifier is invalid.');
  }

  const envelopeVersion =
    raw.envelopeVersion === undefined
      ? 1
      : typeof raw.envelopeVersion === 'number' && Number.isInteger(raw.envelopeVersion) && raw.envelopeVersion >= 1
      ? raw.envelopeVersion
      : (() => {
          throw new BackupAbortError('Backup envelope version is invalid.');
        })();

  const recoveryVersion =
    raw.recoveryVersion === undefined
      ? 1
      : typeof raw.recoveryVersion === 'number' && Number.isInteger(raw.recoveryVersion) && raw.recoveryVersion >= 1
      ? raw.recoveryVersion
      : (() => {
          throw new BackupAbortError('Backup recovery version is invalid.');
        })();

  const primaryWrappedDek = sanitizeWrappedKey(raw.primaryWrappedDek);
  const recoveryWrappedDek = sanitizeWrappedKey(raw.recoveryWrappedDek);

  const allowLegacy16MiB = primaryWrappedDek.aadFormat !== 'v3' && envelopeVersion === 1;
  const kdfParams = validateBackupKdfBounds(raw.kdfParams, raw.saltHex, { allowLegacy16MiB });

  // Strict field allowlist: legacy PIN/Iris/Gov-ID/WebAuthn or unknown fields are omitted.
  return {
    ...(typeof raw.vaultId === 'string' ? { vaultId: raw.vaultId } : {}),
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    name,
    color,
    saltHex: raw.saltHex as string,
    kdfParams,
    primaryWrappedDek,
    recoveryWrappedDek,
    envelopeVersion,
    recoveryVersion
  };
}

function sanitizeEncryptedRow(raw: unknown): WorkerEncryptedRow {
  if (!isPlainRecord(raw)) {
    throw new BackupAbortError('Backup contains an invalid encrypted row structure.');
  }
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > BACKUP_MAX_ID_LEN) {
    throw new BackupAbortError('Backup row identifier is invalid.');
  }
  if (raw.vaultId !== undefined && (typeof raw.vaultId !== 'string' || raw.vaultId.length > BACKUP_MAX_ID_LEN)) {
    throw new BackupAbortError('Backup row vault identifier is invalid.');
  }
  if (typeof raw.type !== 'string' || !ALLOWED_ROW_TYPES.has(raw.type)) {
    throw new BackupAbortError('Backup contains an unsupported encrypted row type.');
  }

  const encryptedPayload = sanitizeEncryptedPayload(raw.encryptedPayload);

  // Strict field allowlist on WorkerEncryptedRow
  return {
    id: raw.id,
    vaultId: typeof raw.vaultId === 'string' ? raw.vaultId : '',
    type: raw.type as WorkerEncryptedRow['type'],
    encryptedPayload,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    isDeleted: Boolean(raw.isDeleted),
    isFavorite: Boolean(raw.isFavorite),
    category:
      typeof raw.category === 'string' && raw.category.length <= BACKUP_MAX_SHORT_FIELD_LEN
        ? raw.category
        : '',
    digestHex: isHexString(raw.digestHex, undefined, 256) ? raw.digestHex : ''
  };
}

/**
 * Validates backup header, supported version, pre-KDF bounds, prototype keys,
 * item count cap, and enforces strict allowlists for metadata and encrypted rows.
 */
export function sanitizeBackupPackageStrict(rawPkg: unknown): BackupPackage {
  assertNoPrototypeKeys(rawPkg);

  if (!isPlainRecord(rawPkg)) {
    throw new BackupAbortError('Invalid backup format.');
  }
  if (rawPkg.format !== BACKUP_FORMAT) {
    throw new BackupAbortError('Invalid backup format: unsupported header.');
  }
  if (
    typeof rawPkg.version !== 'string' ||
    !(SUPPORTED_BACKUP_VERSIONS as readonly string[]).includes(rawPkg.version)
  ) {
    throw new BackupAbortError('Unsupported backup version.');
  }
  if (!Array.isArray(rawPkg.encryptedRecords)) {
    throw new BackupAbortError('Backup record list is invalid.');
  }
  if (rawPkg.encryptedRecords.length > BACKUP_MAX_ITEMS) {
    throw new BackupAbortError('Backup item count exceeds maximum allowed limit.');
  }

  const vaultMeta = sanitizeVaultMeta(rawPkg.vaultMeta);
  const encryptedRecords: WorkerEncryptedRow[] = rawPkg.encryptedRecords.map(sanitizeEncryptedRow);

  const exportedAt =
    typeof rawPkg.exportedAt === 'number' && Number.isFinite(rawPkg.exportedAt) && rawPkg.exportedAt >= 0
      ? rawPkg.exportedAt
      : 0;

  return {
    format: BACKUP_FORMAT,
    version: rawPkg.version,
    exportedAt,
    vaultMeta,
    encryptedRecords
  };
}

export function parseAndValidateBackupInput(input: BackupPackage | string): BackupPackage {
  const rawObj = typeof input === 'string' ? safeJsonParseStrict(input) : input;
  return sanitizeBackupPackageStrict(rawObj);
}

export type DecryptedBackupRowValidation =
  | { kind: 'tombstone' }
  | { kind: 'categories'; categories: VaultCategory[] }
  | { kind: 'invalid' }
  | {
      kind: 'item';
      item: DecryptedRecord;
      rawCategoryId?: string;
      rawCategoryName?: string;
    };

function isBoundedString(val: unknown, maxLen: number): val is string {
  return typeof val === 'string' && val.length <= maxLen;
}

function sanitizeCustomFields(raw: unknown): CustomField[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > BACKUP_MAX_CUSTOM_FIELDS) return null;
  const out: CustomField[] = [];
  for (let i = 0; i < raw.length; i++) {
    const cf = raw[i];
    if (!isPlainRecord(cf)) return null;
    if (!isBoundedString(cf.label, BACKUP_MAX_SHORT_FIELD_LEN) || cf.label.trim().length === 0) {
      return null;
    }
    if (!isBoundedString(cf.value, BACKUP_MAX_FIELD_LEN)) return null;
    out.push({
      id: isBoundedString(cf.id, BACKUP_MAX_ID_LEN) && cf.id.length > 0 ? cf.id : `cf_${i + 1}`,
      label: cf.label,
      value: cf.value,
      isSensitive: Boolean(cf.isSensitive)
    });
  }
  return out;
}

function sanitizeTags(raw: unknown): string[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > BACKUP_MAX_TAGS) return null;
  const out: string[] = [];
  for (const tag of raw) {
    if (!isBoundedString(tag, BACKUP_MAX_SHORT_FIELD_LEN)) return null;
    out.push(tag);
  }
  return out;
}

function sanitizePasswordHistory(raw: unknown): PasswordHistoryEntry[] | null {
  if (raw === undefined) return undefined as any;
  if (!Array.isArray(raw) || raw.length > BACKUP_MAX_PASSWORD_HISTORY) return null;
  const out: PasswordHistoryEntry[] = [];
  for (const entry of raw) {
    if (!isPlainRecord(entry)) return null;
    if (!isBoundedString(entry.password, BACKUP_MAX_FIELD_LEN)) return null;
    if (typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt)) return null;
    out.push({ password: entry.password, createdAt: entry.createdAt });
  }
  return out;
}

/**
 * Validates and allowlists a decrypted backup record inside the worker.
 * - Tombstones (isDeleted: true or deleted: true) return { kind: 'tombstone' } and are never invalid.
 * - Bad item shape or oversized fields return { kind: 'invalid' } so valid items continue importing.
 */
export function validateAndSanitizeDecryptedBackupPayload(
  raw: unknown,
  targetVaultId: string,
  freshId: string,
  deviceId: string
): DecryptedBackupRowValidation {
  if (!isPlainRecord(raw)) {
    return { kind: 'invalid' };
  }

  // Tombstone check first: skip tombstones completely and do not count as invalid
  if (raw.isDeleted === true || raw.deleted === true) {
    return { kind: 'tombstone' };
  }

  if (raw.type === 'vault_categories') {
    if (!Array.isArray(raw.categories) || raw.categories.length > BACKUP_MAX_CATEGORIES) {
      return { kind: 'invalid' };
    }
    const categories: VaultCategory[] = [];
    for (const c of raw.categories) {
      if (!isPlainRecord(c)) continue;
      if (
        !isBoundedString(c.id, BACKUP_MAX_ID_LEN) ||
        c.id.length === 0 ||
        !isBoundedString(c.name, BACKUP_MAX_SHORT_FIELD_LEN) ||
        c.name.trim().length === 0
      ) {
        continue;
      }
      categories.push({
        id: c.id,
        name: c.name.trim(),
        color:
          isBoundedString(c.color, BACKUP_MAX_COLOR_LEN) && c.color.length > 0
            ? c.color
            : '#22E3FF'
      });
    }
    return { kind: 'categories', categories };
  }

  if (typeof raw.type !== 'string' || !ALLOWED_RECORD_TYPES.has(raw.type as RecordType)) {
    return { kind: 'invalid' };
  }
  if (!isBoundedString(raw.title, BACKUP_MAX_SHORT_FIELD_LEN) || raw.title.trim().length === 0) {
    return { kind: 'invalid' };
  }

  if (raw.notes !== undefined && !isBoundedString(raw.notes, BACKUP_MAX_FIELD_LEN)) {
    return { kind: 'invalid' };
  }
  if (raw.categoryId !== undefined && !isBoundedString(raw.categoryId, BACKUP_MAX_ID_LEN)) {
    return { kind: 'invalid' };
  }
  if (raw.category !== undefined && !isBoundedString(raw.category, BACKUP_MAX_SHORT_FIELD_LEN)) {
    return { kind: 'invalid' };
  }

  const customFields = sanitizeCustomFields(raw.customFields);
  if (customFields === null) return { kind: 'invalid' };

  const tags = sanitizeTags(raw.tags);
  if (tags === null) return { kind: 'invalid' };

  const now = Date.now();
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;
  const fav = Boolean(raw.isFavorite ?? raw.favorite ?? false);

  const rawCategoryId = typeof raw.categoryId === 'string' && raw.categoryId.length > 0 ? raw.categoryId : undefined;
  const rawCategoryName = typeof raw.category === 'string' ? raw.category.trim() : '';

  const base = {
    id: freshId,
    vaultId: targetVaultId,
    title: raw.title.trim(),
    ...(rawCategoryId ? { categoryId: rawCategoryId } : {}),
    category: rawCategoryName,
    tags,
    ...(typeof raw.notes === 'string' ? { notes: raw.notes } : {}),
    isFavorite: fav,
    favorite: fav,
    isDeleted: false,
    version: 1,
    deviceId,
    createdAt,
    updatedAt,
    ...(customFields.length > 0 ? { customFields } : {})
  };

  let item: DecryptedRecord;

  switch (raw.type as RecordType) {
    case 'login': {
      if (!isBoundedString(raw.username, BACKUP_MAX_SHORT_FIELD_LEN)) return { kind: 'invalid' };
      if (!isBoundedString(raw.password, BACKUP_MAX_FIELD_LEN)) return { kind: 'invalid' };
      const urlVal = raw.website !== undefined ? raw.website : raw.url;
      if (urlVal !== undefined && !isBoundedString(urlVal, BACKUP_MAX_URL_LEN)) {
        return { kind: 'invalid' };
      }
      const passwordHistory = sanitizePasswordHistory(raw.passwordHistory);
      if (passwordHistory === null) return { kind: 'invalid' };

      const preservedPwdUpdatedAt =
        typeof raw.passwordUpdatedAt === 'number' && Number.isFinite(raw.passwordUpdatedAt)
          ? raw.passwordUpdatedAt
          : undefined;

      item = {
        ...base,
        type: 'login',
        username: raw.username,
        password: raw.password,
        ...(typeof urlVal === 'string' && urlVal.length > 0 ? { website: urlVal } : {}),
        ...(preservedPwdUpdatedAt !== undefined ? { passwordUpdatedAt: preservedPwdUpdatedAt } : {}),
        ...(passwordHistory !== undefined ? { passwordHistory } : {})
      };
      break;
    }

    case 'note': {
      if (!isBoundedString(raw.content, BACKUP_MAX_FIELD_LEN)) return { kind: 'invalid' };
      item = {
        ...base,
        type: 'note',
        content: raw.content
      };
      break;
    }

    case 'card': {
      if (
        !isBoundedString(raw.cardholderName, BACKUP_MAX_SHORT_FIELD_LEN) ||
        !isBoundedString(raw.cardNumber, BACKUP_MAX_SHORT_FIELD_LEN) ||
        !isBoundedString(raw.expiryMonth, 16) ||
        !isBoundedString(raw.expiryYear, 16) ||
        !isBoundedString(raw.cvv, 16)
      ) {
        return { kind: 'invalid' };
      }
      if (raw.pin !== undefined && !isBoundedString(raw.pin, 32)) return { kind: 'invalid' };
      item = {
        ...base,
        type: 'card',
        cardholderName: raw.cardholderName,
        cardNumber: raw.cardNumber,
        expiryMonth: raw.expiryMonth,
        expiryYear: raw.expiryYear,
        cvv: raw.cvv,
        ...(typeof raw.pin === 'string' && raw.pin.length > 0 ? { pin: raw.pin } : {})
      };
      break;
    }

    case 'api_key': {
      if (
        !isBoundedString(raw.service, BACKUP_MAX_SHORT_FIELD_LEN) ||
        !isBoundedString(raw.apiKey, BACKUP_MAX_FIELD_LEN)
      ) {
        return { kind: 'invalid' };
      }
      if (raw.apiSecret !== undefined && !isBoundedString(raw.apiSecret, BACKUP_MAX_FIELD_LEN)) {
        return { kind: 'invalid' };
      }
      if (raw.endpointUrl !== undefined && !isBoundedString(raw.endpointUrl, BACKUP_MAX_URL_LEN)) {
        return { kind: 'invalid' };
      }
      item = {
        ...base,
        type: 'api_key',
        service: raw.service,
        apiKey: raw.apiKey,
        ...(typeof raw.apiSecret === 'string' && raw.apiSecret.length > 0 ? { apiSecret: raw.apiSecret } : {}),
        ...(typeof raw.endpointUrl === 'string' && raw.endpointUrl.length > 0
          ? { endpointUrl: raw.endpointUrl }
          : {})
      };
      break;
    }
  }

  return {
    kind: 'item',
    item,
    rawCategoryId,
    rawCategoryName
  };
}

/**
 * Escapes CSV cells against spreadsheet formula injection (=, +, -, @, leading tabs/CR)
 * and doubles internal double quotes cleanly.
 */
export function escapeCsvCell(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  const needsFormulaNeutralization = /^[ \t]*[=+\-@]|^[\t\r]/.test(str);
  const safe = needsFormulaNeutralization ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildPlaintextCsv(records: DecryptedRecord[], categories: VaultCategory[]): string {
  const active = records.filter((r) => !r.isDeleted);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const lines = ['type,title,category,username,password,url,notes'];

  for (const r of active) {
    const catName = (r.categoryId && catMap.get(r.categoryId)) || r.category || '';
    const username = r.type === 'login' ? r.username || '' : '';
    const password = r.type === 'login' ? r.password || '' : '';
    const url =
      r.type === 'login'
        ? r.website || (r as any).url || ''
        : r.type === 'api_key'
        ? r.endpointUrl || ''
        : '';

    lines.push(
      [
        escapeCsvCell(r.type),
        escapeCsvCell(r.title || ''),
        escapeCsvCell(catName),
        escapeCsvCell(username),
        escapeCsvCell(password),
        escapeCsvCell(url),
        escapeCsvCell(r.notes || '')
      ].join(',')
    );
  }

  return `${lines.join('\n')}\n`;
}
