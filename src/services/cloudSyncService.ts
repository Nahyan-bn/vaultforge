/**
 * VAULTFORGE — Zero-Knowledge Cloud Sync & MFA Service
 *
 * Enforces:
 * - Strict Argon2id parameter floor BEFORE running KDF on server envelopes
 * - Monotonic anti-rollback high-water marks (revision, envelope_version, recovery_version)
 * - Atomic SQL Compare-and-Swap (push_vault_revision)
 * - 5 MB ciphertext payload cap matching SQL CHECK constraint
 * - Capped exponential backoff retry & online recovery
 * - Strict AAL2 TOTP enforcement (enroll + backup factor, verify, AAL2-gated unenroll)
 */

import { getSupabaseClient } from '../lib/supabase';
import { MAX_CLOUD_CIPHERTEXT_BYTES, validateArgon2Floor } from '../crypto/kdfFloor';
import type { CloudVaultRow, KdfParams, WrappedKey } from '../crypto/types';
import type { SyncStateRow } from '../storage/indexedDb';
import type { DecryptedRecord, VaultCategory } from '../types/vault';

export type SyncStatus =
  | 'offline'
  | 'synced'
  | 'pending'
  | 'pending, unlock to sync'
  | 'conflict'
  | 'deleted_remotely'
  | 'mfa_required'
  | 'error';

export interface AalState {
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
  needsAal2: boolean;
}

export interface MfaFactorSummary {
  id: string;
  friendlyName: string;
  factorType: string;
  status: string;
}

export interface PushVaultRevisionParams {
  expectedRevision: number;
  vaultId: string;
  primaryWrappedDek: WrappedKey;
  recoveryWrappedDek: WrappedKey | null;
  saltHex: string;
  kdfParams: KdfParams;
  envelopeVersion: number;
  recoveryVersion: number;
  schemaVersion: number;
  ciphertext: string;
  nonce: string;
}

export interface PushVaultRevisionResponse {
  status: 'ok' | 'conflict' | 'unauthorized' | 'mfa_required';
  revision?: number;
  envelope_version?: number;
  recovery_version?: number;
}

export interface DeleteCloudVaultResult {
  status: 'deleted' | 'mfa_required' | 'not_found';
}

export async function checkAal2Satisfied(): Promise<{
  needsAal2: boolean;
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { needsAal2: false, currentLevel: null, nextLevel: null };
  }
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) {
    throw new Error(error.message || 'Failed to inspect MFA assurance level.');
  }
  const currentLevel = (data?.currentLevel as 'aal1' | 'aal2' | null) ?? null;
  const nextLevel = (data?.nextLevel as 'aal1' | 'aal2' | null) ?? null;
  const needsAal2 = nextLevel === 'aal2' && currentLevel !== 'aal2';
  return { needsAal2, currentLevel, nextLevel };
}

function isInsufficientPrivilegeOrAalError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const status = Number(error.status || 0);
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42501' ||
    code === 'insufficient_aal' ||
    status === 403 ||
    msg.includes('aal2') ||
    msg.includes('insufficient_privilege') ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  );
}

export const SCHEMA_VERSION = 1;
const BASE_RETRY_MS = 2000;
const MAX_RETRY_MS = 60000;

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

/**
 * Validates server KDF parameters (hard OWASP Argon2id floor) and anti-rollback high-water marks
 * BEFORE trusting or unlocking a server row.
 */
export function assertServerRowSafety(
  cloudRow: CloudVaultRow,
  syncState?: SyncStateRow | null
): void {
  if (!cloudRow || typeof cloudRow !== 'object') {
    throw new Error('INVALID_SERVER_ROW: Missing cloud vault payload.');
  }

  validateArgon2Floor(cloudRow.kdf_params, cloudRow.salt_hex, { allowLegacy16MiB: false });

  if (
    cloudRow.recovery_wrapped_dek?.recoveryKdfParams &&
    cloudRow.recovery_wrapped_dek?.recoverySaltHex
  ) {
    validateArgon2Floor(
      cloudRow.recovery_wrapped_dek.recoveryKdfParams,
      cloudRow.recovery_wrapped_dek.recoverySaltHex,
      { allowLegacy16MiB: false }
    );
  }

  if (syncState) {
    if (cloudRow.revision < syncState.highestSeenRevision) {
      throw new Error(
        `ROLLBACK_DETECTED: Server revision (${cloudRow.revision}) is lower than local high-water mark (${syncState.highestSeenRevision}).`
      );
    }
    if (cloudRow.envelope_version < syncState.highestSeenEnvelopeVersion) {
      throw new Error(
        `ROLLBACK_DETECTED: Server envelope_version (${cloudRow.envelope_version}) is lower than local high-water mark (${syncState.highestSeenEnvelopeVersion}).`
      );
    }
    if (cloudRow.recovery_version < syncState.highestSeenRecoveryVersion) {
      throw new Error(
        `ROLLBACK_DETECTED: Server recovery_version (${cloudRow.recovery_version}) is lower than local high-water mark (${syncState.highestSeenRecoveryVersion}).`
      );
    }
  }
}

export function serializeCloudVaultPlaintext(params: {
  vaultName: string;
  vaultColor: string;
  records: DecryptedRecord[];
  categories: VaultCategory[];
}): string {
  const plaintext = JSON.stringify({
    vaultName: params.vaultName,
    vaultColor: params.vaultColor,
    records: params.records,
    categories: params.categories
  });
  if (utf8ByteLength(plaintext) > MAX_CLOUD_CIPHERTEXT_BYTES) {
    throw new Error(
      'PAYLOAD_TOO_LARGE: Vault payload exceeds the 5 MB cloud sync limit. Remove large attachments or old items.'
    );
  }
  return plaintext;
}

export function assertSealedCiphertextLimit(ciphertext: string): void {
  if (utf8ByteLength(ciphertext) > MAX_CLOUD_CIPHERTEXT_BYTES) {
    throw new Error(
      'PAYLOAD_TOO_LARGE: Encrypted vault payload exceeds the 5 MB cloud storage cap.'
    );
  }
}

export async function fetchCloudVaultRow(userId: string): Promise<CloudVaultRow | null> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('SUPABASE_UNCONFIGURED: Cloud sync is unavailable offline.');
  }

  const aalPre = await checkAal2Satisfied();
  if (aalPre.needsAal2) {
    throw new Error('MFA_REQUIRED: TOTP 2FA verification is required before fetching cloud vault.');
  }

  const { data, error } = await supabase
    .from('user_vaults')
    .select(
      'user_id, vault_id, primary_wrapped_dek, recovery_wrapped_dek, salt_hex, kdf_params, envelope_version, recovery_version, revision, schema_version, ciphertext, nonce, updated_at'
    )
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    if (isInsufficientPrivilegeOrAalError(error)) {
      throw new Error('MFA_REQUIRED: Cloud read blocked until AAL2 TOTP verification completes.');
    }
    throw new Error(error.message || 'Failed to fetch encrypted cloud vault.');
  }

  if (!data) {
    // Guard against silent 0-row RLS filtering when session drops or is at aal1
    const aalPost = await checkAal2Satisfied();
    if (aalPost.needsAal2) {
      throw new Error('MFA_REQUIRED: Cloud read returned 0 rows under AAL1; complete TOTP 2FA.');
    }
    return null;
  }

  return data as CloudVaultRow;
}

export async function pushCloudVaultRevision(
  params: PushVaultRevisionParams
): Promise<PushVaultRevisionResponse> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('SUPABASE_UNCONFIGURED: Cloud sync is unavailable offline.');
  }

  assertSealedCiphertextLimit(params.ciphertext);

  const { data, error } = await supabase.rpc('push_vault_revision', {
    p_expected_revision: params.expectedRevision,
    p_vault_id: params.vaultId,
    p_primary_wrapped_dek: params.primaryWrappedDek,
    p_recovery_wrapped_dek: params.recoveryWrappedDek,
    p_salt_hex: params.saltHex,
    p_kdf_params: params.kdfParams,
    p_envelope_version: params.envelopeVersion,
    p_recovery_version: params.recoveryVersion,
    p_schema_version: params.schemaVersion,
    p_ciphertext: params.ciphertext,
    p_nonce: params.nonce
  });

  if (error) {
    if (isInsufficientPrivilegeOrAalError(error)) {
      return { status: 'mfa_required' };
    }
    throw new Error(error.message || 'Cloud sync RPC failed.');
  }

  if (!data || typeof data !== 'object' || !('status' in data)) {
    throw new Error('INVALID_RPC_RESPONSE: Unexpected response from push_vault_revision.');
  }

  return data as PushVaultRevisionResponse;
}

export async function deleteCloudVaultRow(userId: string): Promise<DeleteCloudVaultResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('SUPABASE_UNCONFIGURED: Cloud sync is unavailable offline.');
  }

  const aalPre = await checkAal2Satisfied();
  if (aalPre.needsAal2) {
    return { status: 'mfa_required' };
  }

  const { data, error } = await supabase
    .from('user_vaults')
    .delete()
    .eq('user_id', userId)
    .select('user_id');

  if (error) {
    if (isInsufficientPrivilegeOrAalError(error)) {
      return { status: 'mfa_required' };
    }
    throw new Error(error.message || 'Failed to delete cloud vault data.');
  }

  if (!data || data.length === 0) {
    // Never treat 0 deleted rows as success: verify whether AAL1 RLS silently filtered the row
    const aalPost = await checkAal2Satisfied();
    if (aalPost.needsAal2) {
      return { status: 'mfa_required' };
    }
    return { status: 'not_found' };
  }

  return { status: 'deleted' };
}

export async function getMfaStatus(): Promise<{
  aal: AalState;
  factors: MfaFactorSummary[];
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      aal: { currentLevel: null, nextLevel: null, needsAal2: false },
      factors: []
    };
  }

  const [{ data: aalData, error: aalErr }, { data: factorsData, error: facErr }] =
    await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors()
    ]);

  if (aalErr) {
    throw new Error(aalErr.message || 'Failed to inspect MFA assurance level.');
  }
  if (facErr) {
    throw new Error(facErr.message || 'Failed to list enrolled MFA factors.');
  }

  const allFactors = [
    ...(factorsData?.totp || []),
    ...((factorsData?.all || []).filter(
      (f: any) => !(factorsData?.totp || []).some((t: any) => t.id === f.id)
    ))
  ];

  const factors: MfaFactorSummary[] = allFactors.map((f: any) => ({
    id: f.id,
    friendlyName: f.friendly_name || 'Authenticator App',
    factorType: f.factor_type || 'totp',
    status: f.status
  }));

  const currentLevel = (aalData?.currentLevel as 'aal1' | 'aal2' | null) ?? null;
  const nextLevel = (aalData?.nextLevel as 'aal1' | 'aal2' | null) ?? null;
  const hasVerifiedFactor = factors.some((f) => f.status === 'verified');
  const needsAal2 = (nextLevel === 'aal2' || hasVerifiedFactor) && currentLevel !== 'aal2';

  return {
    aal: {
      currentLevel,
      nextLevel,
      needsAal2
    },
    factors
  };
}

export async function enrollTotpFactor(friendlyName: string): Promise<{
  id: string;
  qrCode: string;
  secret: string;
  uri: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: friendlyName.trim() || 'Authenticator'
  });

  if (error || !data) {
    throw new Error(error?.message || 'Failed to start TOTP enrollment.');
  }

  return {
    id: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
    uri: data.totp.uri
  };
}

export async function verifyTotpFactor(factorId: string, code: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const sanitizedCode = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(sanitizedCode)) {
    throw new Error('Enter a valid 6-digit authenticator code.');
  }

  const { data: challengeData, error: challengeErr } = await supabase.auth.mfa.challenge({
    factorId
  });
  if (challengeErr || !challengeData) {
    throw new Error(challengeErr?.message || 'Failed to issue MFA challenge.');
  }

  const { error: verifyErr } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code: sanitizedCode
  });

  if (verifyErr) {
    throw new Error(verifyErr.message || 'Invalid 6-digit authenticator code.');
  }

  // Ensure JWT claims immediately reflect updated aal ('aal2')
  await supabase.auth.refreshSession();
}

export async function unenrollTotpFactor(factorId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { aal } = await getMfaStatus();
  if (aal.currentLevel !== 'aal2') {
    throw new Error(
      'AAL2_REQUIRED: Verify your current 6-digit TOTP code before removing an enrolled authenticator.'
    );
  }

  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) {
    if (error.message?.toLowerCase().includes('aal2') || (error as any).code === 'insufficient_aal') {
      throw new Error('AAL2_REQUIRED: AAL2 session required to remove MFA factor.');
    }
    throw new Error(error.message || 'Failed to remove TOTP factor.');
  }

  // Refresh session so JWT reflects updated AAL / factors immediately
  await supabase.auth.refreshSession();
}

export class SyncRetryScheduler {
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  public reset(): void {
    this.attempt = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public getNextDelayMs(): number {
    const exp = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * Math.pow(2, this.attempt));
    this.attempt = Math.min(this.attempt + 1, 6);
    return exp;
  }

  public schedule(fn: () => Promise<void>): number {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    const delay = this.getNextDelayMs();
    this.timer = setTimeout(() => {
      this.timer = null;
      void fn();
    }, delay);
    return delay;
  }
}

export const syncRetryScheduler = new SyncRetryScheduler();
