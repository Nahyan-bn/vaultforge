/**
 * VAULTFORGE — Dedicated Web Worker Entrypoint
 * Executes all libsodium Argon2id + XChaCha20-Poly1305 operations off the main thread.
 */

import { handleCryptoRequest } from './engine';
import type { WorkerRequest } from './types';

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const response = await handleCryptoRequest(event.data);
  self.postMessage(response);
};
