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
  UnlockWorkerResult,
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
      // Node / Vitest fallback where Web Workers are unavailable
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
    customKdfParams?: Partial<KdfParams>
  ): Promise<{
    saltHex: string;
    kdfParams: KdfParams;
    primaryWrappedDek: WrappedKey;
    recoveryWrappedDek: WrappedKey;
    recoveryKeyHex: string;
  }> {
    return this.send({
      type: 'CREATE_VAULT',
      vaultId,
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
    rows: WorkerEncryptedRow[]
  ): Promise<UnlockWorkerResult> {
    return this.send({
      type: 'UNLOCK_WITH_PASSWORD',
      vaultId,
      saltHex,
      kdfParams,
      primaryWrappedDek,
      password,
      rows
    });
  }

  public async unlockWithRecovery(
    vaultId: string,
    saltHex: string,
    recoveryWrappedDek: WrappedKey,
    recoveryKeyHex: string,
    rows: WorkerEncryptedRow[]
  ): Promise<UnlockWorkerResult> {
    return this.send({
      type: 'UNLOCK_WITH_RECOVERY',
      vaultId,
      saltHex,
      recoveryWrappedDek,
      recoveryKeyHex,
      rows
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
    newKdfParams?: Partial<KdfParams>
  ): Promise<{
    newSaltHex: string;
    newKdfParams: KdfParams;
    newPrimaryWrappedDek: WrappedKey;
  }> {
    return this.send({
      type: 'REWRAP_DEK',
      vaultId,
      currentSaltHex,
      currentKdfParams,
      currentPrimaryWrappedDek,
      currentPassword,
      newPassword,
      newKdfParams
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

  public async importBackup(
    targetVaultId: string,
    targetSaltHex: string,
    backupPackage: BackupPackage,
    options: { password?: string; recoveryKeyHex?: string; existingCategories: VaultCategory[] }
  ): Promise<ImportBackupWorkerResult> {
    return this.send({
      type: 'IMPORT_BACKUP',
      targetVaultId,
      targetSaltHex,
      backupPackage,
      password: options.password,
      recoveryKeyHex: options.recoveryKeyHex,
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

  public async lockSession(): Promise<{ wipedBuffers: number }> {
    return this.send({ type: 'LOCK_SESSION' });
  }

  public async panicLock(): Promise<{ wipedBuffers: number }> {
    return this.send({ type: 'PANIC_LOCK' });
  }
}

export const cryptoBridge = new CryptoBridge();
