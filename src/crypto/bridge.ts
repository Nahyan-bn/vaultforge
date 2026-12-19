/**
 * VAULTFORGE — Typed Web Worker Cryptographic Bridge
 * Strictly isolates raw DEK/KEK material inside the Web Worker (or in-process engine in Node test environments).
 */

import { handleCryptoRequest } from './engine';
import type {
  WorkerRequest,
  WorkerResponse,
  KdfParams,
  WrappedKey,
  EncryptedPayload,
  WorkerEncryptedRow,
  BackupPackage,
  PasswordGenOptions,
  CloudVaultRow,
  CloudSealedPayload,
  UnlockWorkerResult,
  MergeCloudWorkerResult,
  ImportBackupWorkerResult
} from './types';
import type { VaultCategory } from '../types/vault';

function makeReqId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `req_${crypto.randomUUID()}`;
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

class CryptoBridge {
  private worker: Worker | null = null;
  private pendingRequests = new Map<
    string,
    { resolve: (val: any) => void; reject: (err: any) => void }
  >();
  private isInitialized = false;

  constructor() {
    this.initWorker();
  }

  private initWorker() {
    if (typeof Worker === 'undefined') {
      return;
    }

    this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module'
    });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const res = event.data;
      const pending = this.pendingRequests.get(res.id);
      if (!pending) return;
      this.pendingRequests.delete(res.id);

      if (res.success) {
        pending.resolve(res.data);
      } else {
        pending.reject(new Error(res.error || 'Cryptographic engine error'));
      }
    };

    this.worker.onerror = (err) => {
      console.error('[VAULTFORGE WORKER ERROR]', err);
    };
  }

  private async send<T>(req: Record<string, any>): Promise<T> {
    const id = makeReqId();
    const fullReq = { ...req, id } as WorkerRequest;

    if (!this.worker) {
      const res = await handleCryptoRequest(fullReq);
      if (res.success) return res.data as T;
      throw new Error(res.error || 'Cryptographic engine error');
    }

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.worker!.postMessage(fullReq);
    });
  }

  public async init(): Promise<{ versionMajor: number; ready: boolean }> {
    if (this.isInitialized) return { versionMajor: 26, ready: true };
    const res = await this.send<{ versionMajor: number; ready: boolean }>({ type: 'INIT' });
    this.isInitialized = true;
    return res;
  }

  public async calibrateKdf(targetMs = 300): Promise<KdfParams & { benchmarkDurationMs: number }> {
    return this.send({ type: 'CALIBRATE_KDF', targetMs });
  }

  public async createVault(
    vaultId: string,
    password: string,
    customKdfParams?: Partial<KdfParams>,
    userId?: string
  ): Promise<{
    saltHex: string;
    kdfParams: KdfParams;
    primaryWrappedDek: WrappedKey;
    recoveryWrappedDek: WrappedKey;
    recoveryKeyHex: string;
    envelopeVersion: number;
    recoveryVersion: number;
  }> {
    return this.send({
      type: 'CREATE_VAULT',
      vaultId,
      userId,
      password,
      customKdfParams
    });
  }

  public async unlockWithPassword(
    vaultId: string,
    saltHex: string,
    kdfParams: KdfParams,
    primaryWrappedDek: WrappedKey,
    password: string,
    rows: WorkerEncryptedRow[],
    options?: {
      userId?: string;
      envelopeVersion?: number;
      isFromServer?: boolean;
      cloudPayload?: {
        ciphertext: string;
        nonce: string;
        revision: number;
        envelopeVersion: number;
        schemaVersion: number;
      };
    }
  ): Promise<UnlockWorkerResult> {
    return this.send({
      type: 'UNLOCK_WITH_PASSWORD',
      vaultId,
      userId: options?.userId,
      saltHex,
      kdfParams,
      primaryWrappedDek,
      envelopeVersion: options?.envelopeVersion,
      password,
      rows,
      isFromServer: options?.isFromServer,
      cloudPayload: options?.cloudPayload
    });
  }

  public async unlockWithRecovery(
    vaultId: string,
    saltHex: string,
    recoveryWrappedDek: WrappedKey,
    recoveryKeyHex: string,
    rows: WorkerEncryptedRow[],
    options?: {
      userId?: string;
      recoveryVersion?: number;
      isFromServer?: boolean;
      cloudPayload?: {
        ciphertext: string;
        nonce: string;
        revision: number;
        envelopeVersion: number;
        schemaVersion: number;
      };
    }
  ): Promise<UnlockWorkerResult> {
    return this.send({
      type: 'UNLOCK_WITH_RECOVERY',
      vaultId,
      userId: options?.userId,
      saltHex,
      recoveryWrappedDek,
      recoveryVersion: options?.recoveryVersion,
      recoveryKeyHex,
      rows,
      isFromServer: options?.isFromServer,
      cloudPayload: options?.cloudPayload
    });
  }

  public async sealRecord(
    vaultId: string,
    saltHex: string,
    recordId: string,
    plaintext: string
  ): Promise<{ payload: EncryptedPayload; digestHex: string }> {
    return this.send({
      type: 'SEAL_RECORD',
      vaultId,
      saltHex,
      recordId,
      plaintext
    });
  }

  public async openRecord(
    vaultId: string,
    saltHex: string,
    payload: EncryptedPayload,
    ad?: string
  ): Promise<{ plaintext: string }> {
    return this.send({
      type: 'OPEN_RECORD',
      vaultId,
      saltHex,
      payload,
      ad
    });
  }

  public async rewrapDek(
    vaultId: string,
    currentSaltHex: string,
    currentKdfParams: KdfParams,
    currentPrimaryWrappedDek: WrappedKey,
    currentPassword: string,
    newPassword: string,
    newKdfParams?: Partial<KdfParams>,
    options?: {
      userId?: string;
      currentEnvelopeVersion?: number;
      minEnvelopeVersion?: number;
    }
  ): Promise<{
    newSaltHex: string;
    newKdfParams: KdfParams;
    newPrimaryWrappedDek: WrappedKey;
    newEnvelopeVersion: number;
  }> {
    return this.send({
      type: 'REWRAP_DEK',
      vaultId,
      userId: options?.userId,
      currentSaltHex,
      currentKdfParams,
      currentPrimaryWrappedDek,
      currentEnvelopeVersion: options?.currentEnvelopeVersion,
      minEnvelopeVersion: options?.minEnvelopeVersion,
      currentPassword,
      newPassword,
      newKdfParams
    });
  }

  public async rotateRecoveryEnvelope(
    vaultId: string,
    saltHex: string,
    userId: string,
    targetRecoveryVersion: number,
    customKdfParams?: Partial<KdfParams>
  ): Promise<{
    recoveryWrappedDek: WrappedKey;
    recoveryKeyHex: string;
    recoveryVersion: number;
  }> {
    return this.send({
      type: 'ROTATE_RECOVERY_ENVELOPE',
      vaultId,
      saltHex,
      userId,
      targetRecoveryVersion,
      customKdfParams
    });
  }

  public async commitSessionSalt(
    vaultId: string,
    expectedSaltHex: string,
    newSaltHex: string
  ): Promise<{ ok: boolean }> {
    return this.send({
      type: 'COMMIT_SESSION_SALT',
      vaultId,
      expectedSaltHex,
      newSaltHex
    });
  }

  public async sealCloudPayload(
    vaultId: string,
    saltHex: string,
    userId: string,
    targetRevision: number,
    envelopeVersion: number,
    schemaVersion: number,
    plaintext: string
  ): Promise<CloudSealedPayload> {
    return this.send({
      type: 'SEAL_CLOUD_PAYLOAD',
      vaultId,
      saltHex,
      userId,
      targetRevision,
      envelopeVersion,
      schemaVersion,
      plaintext
    });
  }

  public async openCloudPayload(
    vaultId: string,
    saltHex: string,
    userId: string,
    revision: number,
    envelopeVersion: number,
    schemaVersion: number,
    ciphertext: string,
    nonce: string
  ): Promise<{ plaintext: string }> {
    return this.send({
      type: 'OPEN_CLOUD_PAYLOAD',
      vaultId,
      saltHex,
      userId,
      revision,
      envelopeVersion,
      schemaVersion,
      ciphertext,
      nonce
    });
  }

  public async mergeCloudWithLocal(params: {
    localVaultId: string;
    localSaltHex: string;
    userId: string;
    deviceId: string;
    localRows: WorkerEncryptedRow[];
    cloudRow: CloudVaultRow;
    cloudPassword?: string;
    cloudRecoveryKeyHex?: string;
  }): Promise<MergeCloudWorkerResult> {
    return this.send({
      type: 'MERGE_CLOUD_WITH_LOCAL',
      ...params
    });
  }

  public async importBackup(
    targetVaultId: string,
    targetSaltHex: string,
    backupPackage: BackupPackage,
    options: {
      deviceId: string;
      password?: string;
      recoveryKeyHex?: string;
      existingRows: WorkerEncryptedRow[];
      existingCategories: VaultCategory[];
    }
  ): Promise<ImportBackupWorkerResult> {
    return this.send({
      type: 'IMPORT_BACKUP',
      targetVaultId,
      targetSaltHex,
      deviceId: options.deviceId,
      backupPackage,
      password: options.password,
      recoveryKeyHex: options.recoveryKeyHex,
      existingRows: options.existingRows,
      existingCategories: options.existingCategories
    });
  }

  public async generatePassword(
    length = 20,
    options: PasswordGenOptions = {
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
      excludeAmbiguous: true
    }
  ): Promise<{ password: string }> {
    return this.send({
      type: 'GENERATE_PASSWORD',
      length,
      options
    });
  }

  public async generatePassphrase(
    wordCount = 5,
    separator = '-',
    capitalize = true
  ): Promise<{ passphrase: string }> {
    return this.send({
      type: 'GENERATE_PASSPHRASE',
      wordCount,
      separator,
      capitalize
    });
  }

  public async generatePin(length = 6): Promise<{ pin: string }> {
    return this.send({ type: 'GENERATE_PIN', length });
  }

  public async hashDigest(data: string): Promise<{ hashHex: string }> {
    return this.send({ type: 'HASH_DIGEST', data });
  }

  public async computeBreachPrefix(
    vaultId: string,
    saltHex: string,
    password: string
  ): Promise<{ token: string; prefix: string }> {
    return this.send({
      type: 'BREACH_COMPUTE_PREFIX',
      vaultId,
      saltHex,
      password
    });
  }

  public async matchBreachRange(
    vaultId: string,
    saltHex: string,
    token: string,
    rangeText: string
  ): Promise<{ breached: boolean; count: number }> {
    return this.send({
      type: 'BREACH_MATCH_RANGE',
      vaultId,
      saltHex,
      token,
      rangeText
    });
  }

  public async discardBreachTokens(tokens: string[]): Promise<{ ok: boolean }> {
    if (tokens.length === 0) return { ok: true };
    return this.send({ type: 'BREACH_DISCARD_TOKENS', tokens });
  }

  public async lockSession(): Promise<{ wipedBuffers: number }> {
    return this.send({ type: 'LOCK_SESSION' });
  }

  public async panicLock(): Promise<{ wipedBuffers: number }> {
    return this.send({ type: 'PANIC_LOCK' });
  }
}

export const cryptoBridge = new CryptoBridge();
