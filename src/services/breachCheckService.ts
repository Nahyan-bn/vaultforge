/**
 * VAULTFORGE — Opt-In k-Anonymity Breach Check Service
 *
 * Security invariants:
 * - SHA-1 and 35-char suffix matching run strictly inside the isolated worker.
 * - Main thread handles only the 5-char uppercase SHA-1 prefix and ephemeral opaque tokens.
 * - Fetches https://api.pwnedpasswords.com/range/<PREFIX> with Add-Padding: true ONLY,
 *   credentials: 'omit', referrerPolicy: 'no-referrer', and zero identifying metadata.
 * - Strict deduplication, batch cap, bounded concurrency, CSPRNG jitter, and HTTP 429 backoff.
 * - Ephemeral in-memory TTL prefix cache only (cleared on vault lock and sign-out).
 */

import { cryptoBridge } from '../crypto/bridge';
import type { LoginCredential } from '../types/vault';

export const HIBP_RANGE_ENDPOINT = 'https://api.pwnedpasswords.com/range/';
export const BREACH_DISCLOSURE_TEXT =
  'Sends a 5-character hash prefix to a third party, and your IP address is visible to them.';

export const BREACH_MAX_BATCH_PREFIXES = 25;
export const BREACH_MAX_CONCURRENCY = 2;
export const BREACH_CACHE_TTL_MS = 5 * 60 * 1000;
export const BREACH_JITTER_MIN_MS = 80;
export const BREACH_JITTER_MAX_MS = 220;
export const BREACH_429_DEFAULT_BACKOFF_MS = 1500;

export type BreachStatus = 'not_checked' | 'checking' | 'clean' | 'breached' | 'unavailable';

export interface ItemBreachResult {
  recordId: string;
  passwordVersionTs: number;
  status: BreachStatus;
  breachCount?: number;
  checkedAt?: number;
}

interface CachedPrefixEntry {
  rangeText: string;
  expiresAt: number;
}

const prefixMemoryCache = new Map<string, CachedPrefixEntry>();

export function clearBreachPrefixCache(): void {
  prefixMemoryCache.clear();
}

export function getBreachPrefixCacheSize(): number {
  return prefixMemoryCache.size;
}

export function getCachedPrefixRange(prefix: string, now = Date.now()): string | null {
  const entry = prefixMemoryCache.get(prefix);
  if (!entry) return null;
  if (now >= entry.expiresAt) {
    prefixMemoryCache.delete(prefix);
    return null;
  }
  return entry.rangeText;
}

function csprngJitterMs(minMs: number, maxMs: number): number {
  if (maxMs <= 0 || maxMs <= minMs) return Math.max(0, minMs);
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const span = maxMs - minMs + 1;
  return minMs + (arr[0] % span);
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null, defaultMs: number): number {
  if (!headerVal) return defaultMs;
  const secs = Number.parseFloat(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(10000, Math.round(secs * 1000));
  }
  return defaultMs;
}

async function fetchRangeWith429Backoff(
  prefix: string,
  signal: AbortSignal,
  backoff429Ms: number
): Promise<{ ok: true; rangeText: string } | { ok: false; aborted: boolean }> {
  if (!/^[0-9A-F]{5}$/.test(prefix)) {
    throw new Error('INVALID_PREFIX: Expected 5 uppercase hex characters.');
  }

  const maxAttempts = 2; // 1 initial + 1 retry on HTTP 429
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) return { ok: false, aborted: true };

    let res: Response;
    try {
      res = await fetch(`${HIBP_RANGE_ENDPOINT}${prefix}`, {
        method: 'GET',
        headers: {
          'Add-Padding': 'true'
        },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal
      });
    } catch {
      return { ok: false, aborted: signal.aborted };
    }

    if (signal.aborted) return { ok: false, aborted: true };

    if (res.status === 429) {
      if (attempt + 1 < maxAttempts) {
        const waitMs = parseRetryAfterMs(res.headers?.get?.('Retry-After') ?? null, backoff429Ms);
        const resumed = await abortableSleep(waitMs, signal);
        if (!resumed) return { ok: false, aborted: true };
        continue;
      }
      return { ok: false, aborted: false };
    }

    if (!res.ok) {
      return { ok: false, aborted: false };
    }

    try {
      const rangeText = await res.text();
      return { ok: true, rangeText };
    } catch {
      return { ok: false, aborted: signal.aborted };
    }
  }

  return { ok: false, aborted: false };
}

export function getRecordPasswordVersionTs(record: LoginCredential): number {
  return record.passwordUpdatedAt ?? record.updatedAt ?? record.createdAt;
}

export interface RunBreachBatchOptions {
  vaultId: string;
  saltHex: string;
  logins: LoginCredential[];
  signal: AbortSignal;
  onStatusUpdate: (updates: ItemBreachResult[]) => void;
  maxBatchPrefixes?: number;
  maxConcurrency?: number;
  cacheTtlMs?: number;
  jitterMinMs?: number;
  jitterMaxMs?: number;
  backoff429Ms?: number;
}

export interface RunBreachBatchSummary {
  skippedOffline: boolean;
  aborted: boolean;
  checkedCount: number;
  breachedCount: number;
  unavailableCount: number;
  cappedCount: number;
  uniquePrefixesQueried: number;
}

export async function runBreachCheckBatch(
  options: RunBreachBatchOptions
): Promise<RunBreachBatchSummary> {
  const {
    vaultId,
    saltHex,
    logins,
    signal,
    onStatusUpdate,
    maxBatchPrefixes = BREACH_MAX_BATCH_PREFIXES,
    maxConcurrency = BREACH_MAX_CONCURRENCY,
    cacheTtlMs = BREACH_CACHE_TTL_MS,
    jitterMinMs = BREACH_JITTER_MIN_MS,
    jitterMaxMs = BREACH_JITTER_MAX_MS,
    backoff429Ms = BREACH_429_DEFAULT_BACKOFF_MS
  } = options;

  const activeLogins = logins.filter((r) => !r.isDeleted && Boolean(r.password));
  if (activeLogins.length === 0) {
    return {
      skippedOffline: false,
      aborted: false,
      checkedCount: 0,
      breachedCount: 0,
      unavailableCount: 0,
      cappedCount: 0,
      uniquePrefixesQueried: 0
    };
  }

  // Offline is treated as a clean no-op without throwing
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      skippedOffline: true,
      aborted: false,
      checkedCount: 0,
      breachedCount: 0,
      unavailableCount: 0,
      cappedCount: 0,
      uniquePrefixesQueried: 0
    };
  }

  const allocatedTokens: string[] = [];
  const prefixGroups = new Map<
    string,
    Array<{ recordId: string; passwordVersionTs: number; token: string }>
  >();

  try {
    // 1. Compute 5-char prefixes inside worker only; never expose full hash or 35-char suffix
    for (const login of activeLogins) {
      if (signal.aborted) {
        await cryptoBridge.discardBreachTokens(allocatedTokens);
        return {
          skippedOffline: false,
          aborted: true,
          checkedCount: 0,
          breachedCount: 0,
          unavailableCount: 0,
          cappedCount: 0,
          uniquePrefixesQueried: 0
        };
      }

      const { token, prefix } = await cryptoBridge.computeBreachPrefix(
        vaultId,
        saltHex,
        login.password
      );
      allocatedTokens.push(token);

      const group = prefixGroups.get(prefix) || [];
      group.push({
        recordId: login.id,
        passwordVersionTs: getRecordPasswordVersionTs(login),
        token
      });
      prefixGroups.set(prefix, group);
    }

    const allPrefixes = Array.from(prefixGroups.keys());
    const cappedPrefixes = allPrefixes.slice(0, Math.max(1, maxBatchPrefixes));
    const skippedPrefixes = allPrefixes.slice(cappedPrefixes.length);

    let cappedCount = 0;
    const unconsumedTokens: string[] = [];
    for (const sp of skippedPrefixes) {
      const grp = prefixGroups.get(sp) || [];
      cappedCount += grp.length;
      for (const item of grp) {
        unconsumedTokens.push(item.token);
      }
    }
    if (unconsumedTokens.length > 0) {
      await cryptoBridge.discardBreachTokens(unconsumedTokens);
    }

    // Mark only items inside the capped batch as 'checking'
    const checkingUpdates: ItemBreachResult[] = [];
    for (const prefix of cappedPrefixes) {
      for (const item of prefixGroups.get(prefix) || []) {
        checkingUpdates.push({
          recordId: item.recordId,
          passwordVersionTs: item.passwordVersionTs,
          status: 'checking'
        });
      }
    }
    if (!signal.aborted && checkingUpdates.length > 0) {
      onStatusUpdate(checkingUpdates);
    }

    let checkedCount = 0;
    let breachedCount = 0;
    let unavailableCount = 0;
    let uniquePrefixesQueried = 0;
    let cursor = 0;
    const consumedTokens = new Set<string>(unconsumedTokens);

    const processNextPrefix = async (): Promise<void> => {
      while (!signal.aborted) {
        const idx = cursor++;
        if (idx >= cappedPrefixes.length) return;
        const prefix = cappedPrefixes[idx];
        const items = prefixGroups.get(prefix) || [];

        let rangeText = getCachedPrefixRange(prefix);
        if (rangeText === null) {
          if (uniquePrefixesQueried > 0) {
            const delay = csprngJitterMs(jitterMinMs, jitterMaxMs);
            const okSleep = await abortableSleep(delay, signal);
            if (!okSleep || signal.aborted) return;
          }
          uniquePrefixesQueried += 1;

          const fetched = await fetchRangeWith429Backoff(prefix, signal, backoff429Ms);
          if ((!fetched.ok && fetched.aborted) || signal.aborted) return;

          if (fetched.ok) {
            rangeText = fetched.rangeText;
            prefixMemoryCache.set(prefix, {
              rangeText,
              expiresAt: Date.now() + cacheTtlMs
            });
          } else {
            // Unavailable is unknown (never treated as clean)
            const now = Date.now();
            const updates: ItemBreachResult[] = [];
            for (const item of items) {
              consumedTokens.add(item.token);
              unavailableCount += 1;
              updates.push({
                recordId: item.recordId,
                passwordVersionTs: item.passwordVersionTs,
                status: 'unavailable',
                checkedAt: now
              });
            }
            await cryptoBridge.discardBreachTokens(items.map((i) => i.token));
            if (!signal.aborted) {
              onStatusUpdate(updates);
            }
            continue;
          }
        }

        // Match each item's 35-char suffix strictly inside the worker
        const updates: ItemBreachResult[] = [];
        const now = Date.now();
        for (const item of items) {
          if (signal.aborted) return;
          try {
            const matchRes = await cryptoBridge.matchBreachRange(
              vaultId,
              saltHex,
              item.token,
              rangeText
            );
            consumedTokens.add(item.token);
            if (signal.aborted) return;

            checkedCount += 1;
            if (matchRes.breached) {
              breachedCount += 1;
              updates.push({
                recordId: item.recordId,
                passwordVersionTs: item.passwordVersionTs,
                status: 'breached',
                breachCount: matchRes.count,
                checkedAt: now
              });
            } else {
              updates.push({
                recordId: item.recordId,
                passwordVersionTs: item.passwordVersionTs,
                status: 'clean',
                breachCount: 0,
                checkedAt: now
              });
            }
          } catch {
            consumedTokens.add(item.token);
            unavailableCount += 1;
            updates.push({
              recordId: item.recordId,
              passwordVersionTs: item.passwordVersionTs,
              status: 'unavailable',
              checkedAt: now
            });
          }
        }

        if (!signal.aborted && updates.length > 0) {
          onStatusUpdate(updates);
        }
      }
    };

    const workerCount = Math.min(Math.max(1, maxConcurrency), cappedPrefixes.length);
    await Promise.all(Array.from({ length: workerCount }, () => processNextPrefix()));

    // Clean up any tokens left unconsumed if aborted mid-run
    const leftover = allocatedTokens.filter((t) => !consumedTokens.has(t));
    if (leftover.length > 0) {
      await cryptoBridge.discardBreachTokens(leftover).catch(() => {});
    }

    return {
      skippedOffline: false,
      aborted: signal.aborted,
      checkedCount,
      breachedCount,
      unavailableCount,
      cappedCount,
      uniquePrefixesQueried
    };
  } catch (err) {
    await cryptoBridge.discardBreachTokens(allocatedTokens).catch(() => {});
    throw err;
  }
}
