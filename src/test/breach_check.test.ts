import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodium from 'libsodium-wrappers-sumo';
import { useVaultStore } from '../store/vaultStore';
import { storageManager } from '../storage/indexedDb';
import { cryptoBridge } from '../crypto/bridge';
import { setSupabaseClientForTests } from '../lib/supabase';
import {
  clearBreachPrefixCache,
  getBreachPrefixCacheSize
} from '../services/breachCheckService';
import type { LoginCredential } from '../types/vault';

const TEST_KDF = { opslimit: 2, memlimit: 19 * 1024 * 1024, algorithm: 2 };

async function sha1UpperHex(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

async function resetTestState() {
  clearBreachPrefixCache();
  setSupabaseClientForTests(undefined);
  await useVaultStore.getState().lockVault();
  useVaultStore.setState({
    cloudUser: null,
    cloudSession: null,
    breachResults: {},
    isCheckingBreaches: false,
    breachCheckNotice: null,
    breachSummary: null,
    availableVaults: []
  });

  await storageManager.resetConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('vaultforge_secure_store_v1');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('VAULTFORGE — Privacy-Preserving HIBP k-Anonymity Breach Check Suite', () => {
  const origFetch = globalThis.fetch;

  beforeAll(async () => {
    await sodium.ready;
    await cryptoBridge.init();
  });

  beforeEach(async () => {
    await resetTestState();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    setSupabaseClientForTests(undefined);
    if (typeof navigator !== 'undefined') {
      try {
        Object.defineProperty(globalThis.navigator, 'onLine', {
          value: true,
          configurable: true
        });
      } catch {
        // Ignore if navigator.onLine is not reconfigurable
      }
    }
    vi.restoreAllMocks();
  });

  it(
    '1. Worker isolation, Add-Padding: true, credentials: omit, referrerPolicy: no-referrer, count > 0 vs padding count === 0, zero suffix leak',
    { timeout: 20000 },
    async () => {
      const { vaultId } = await useVaultStore
        .getState()
        .createVault('Breach Test Vault', '#2F6BFF', 'StrongMaster!2026', TEST_KDF);

      const meta = (await storageManager.getVaultMetadata(vaultId))!;

      // Directly verify worker NEVER returns full hash or 35-char suffix
      const fullSha1Breached = await sha1UpperHex('BreachedPass!2026');
      const fullSha1PaddedZero = await sha1UpperHex('PaddingOnlyPass!2026');

      const pRes1 = await cryptoBridge.computeBreachPrefix(
        vaultId,
        meta.saltHex,
        'BreachedPass!2026'
      );
      expect(pRes1.prefix).toBe(fullSha1Breached.slice(0, 5));
      expect(JSON.stringify(pRes1)).not.toContain(fullSha1Breached);
      expect(JSON.stringify(pRes1)).not.toContain(fullSha1Breached.slice(5));

      const pRes2 = await cryptoBridge.computeBreachPrefix(
        vaultId,
        meta.saltHex,
        'PaddingOnlyPass!2026'
      );
      expect(pRes2.prefix).toBe(fullSha1PaddedZero.slice(0, 5));

      // Verify padding line with count === 0 is ignored while count > 0 reports breached
      const mBreached = await cryptoBridge.matchBreachRange(
        vaultId,
        meta.saltHex,
        pRes1.token,
        `${fullSha1Breached.slice(5)}:17\r\nDEADBEEFDEADBEEFDEADBEEFDEADBEEFDEB:0\r\n`
      );
      expect(mBreached).toEqual({ breached: true, count: 17 });

      const mCleanPadded = await cryptoBridge.matchBreachRange(
        vaultId,
        meta.saltHex,
        pRes2.token,
        `${fullSha1PaddedZero.slice(5)}:0\r\n`
      );
      expect(mCleanPadded).toEqual({ breached: false, count: 0 });

      // Add login items and check strict fetch hardening via mocked fetch
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'SecretUserSite',
        username: 'private_alice_username',
        password: 'BreachedPass!2026',
        website: 'https://private.example.com',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'CleanSite',
        username: 'private_bob_username',
        password: 'PaddingOnlyPass!2026',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        fetchCalls.push({ url, init });
        const prefix = url.split('/').pop();
        if (prefix === fullSha1Breached.slice(0, 5)) {
          return new Response(`${fullSha1Breached.slice(5)}:42\r\n00000000000000000000000000000000000:0\r\n`, {
            status: 200
          });
        }
        return new Response(`${fullSha1PaddedZero.slice(5)}:0\r\n`, { status: 200 });
      }) as typeof fetch;

      await useVaultStore.getState().setBreachCheckOptIn(true);
      const summary = await useVaultStore.getState().checkPasswordBreaches({
        jitterMinMs: 0,
        jitterMaxMs: 0
      });

      expect(summary.checkedCount).toBe(2);
      expect(summary.breachedCount).toBe(1);
      expect(fetchCalls.length).toBeGreaterThanOrEqual(1);

      for (const call of fetchCalls) {
        expect(call.url).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
        expect(call.url).not.toContain('private_alice_username');
        expect(call.url).not.toContain('private_bob_username');
        expect(call.url).not.toContain(vaultId);
        expect(call.init?.credentials).toBe('omit');
        expect(call.init?.referrerPolicy).toBe('no-referrer');
        expect(call.init?.headers).toEqual({ 'Add-Padding': 'true' });
      }

      // Verify full hashes/suffixes never landed in store or IndexedDB records
      const storeJson = JSON.stringify(useVaultStore.getState().breachResults);
      expect(storeJson).not.toContain(fullSha1Breached);
      expect(storeJson).not.toContain(fullSha1Breached.slice(5));
      const storedRows = await storageManager.getEncryptedRecords(vaultId);
      expect(JSON.stringify(storedRows)).not.toContain('breachCount');
    }
  );

  it(
    '2. Opt-in disabled by default, never auto-runs on unlock, and local-only preference',
    { timeout: 20000 },
    async () => {
      const mockFetch = vi.fn();
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const { vaultId } = await useVaultStore
        .getState()
        .createVault('No Auto Check Vault', '#2F6BFF', 'NoAutoMaster!2026', TEST_KDF);

      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Entry 1',
        username: 'u1',
        password: 'SomeUniquePassword!99',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      // Default is off: checkPasswordBreaches refuses and calls fetch 0 times
      expect(useVaultStore.getState().preferences.breachCheckOptIn).toBe(false);
      await useVaultStore.getState().checkPasswordBreaches({ jitterMinMs: 0, jitterMaxMs: 0 });
      expect(mockFetch).not.toHaveBeenCalled();

      // Even after opting in, locking & unlocking MUST NOT auto-run breach checks!
      await useVaultStore.getState().setBreachCheckOptIn(true);
      await useVaultStore.getState().lockVault();
      await useVaultStore.getState().unlockVault(vaultId, 'NoAutoMaster!2026');
      expect(mockFetch).not.toHaveBeenCalled();
    }
  );

  it(
    '3. Deduplication, bounded concurrency, batch cap, jitter, TTL cache & clear on lock/sign-out',
    { timeout: 20000 },
    async () => {
      await useVaultStore
        .getState()
        .createVault('Batch & Cache Vault', '#2F6BFF', 'BatchMaster!2026', TEST_KDF);

      // Reused identical password across 2 items + 4 distinct passwords => 5 items, <= 5 unique prefixes
      const sharedPass = 'SharedBreachPass!1';
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Dup A',
        username: 'a',
        password: sharedPass,
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Dup B',
        username: 'b',
        password: sharedPass,
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Extra C',
        username: 'c',
        password: 'DistinctPassC!2026',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Extra D',
        username: 'd',
        password: 'DistinctPassD!2026',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      let inFlight = 0;
      let maxInFlight = 0;
      let fetchCount = 0;
      const sharedSha1 = await sha1UpperHex(sharedPass);

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        fetchCount += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        const prefix = String(input).split('/').pop();
        if (prefix === sharedSha1.slice(0, 5)) {
          return new Response(`${sharedSha1.slice(5)}:5\r\n`, { status: 200 });
        }
        return new Response('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0\r\n', { status: 200 });
      }) as typeof fetch;

      await useVaultStore.getState().setBreachCheckOptIn(true);

      // Run with batch cap of 2 unique prefixes and concurrency 1 + jitter >= 15ms
      const t0 = Date.now();
      const firstRun = await useVaultStore.getState().checkPasswordBreaches({
        maxBatchPrefixes: 2,
        maxConcurrency: 1,
        jitterMinMs: 15,
        jitterMaxMs: 25,
        cacheTtlMs: 200
      });
      const elapsed = Date.now() - t0;

      expect(maxInFlight).toBe(1);
      expect(firstRun.uniquePrefixesQueried).toBe(2);
      expect(firstRun.cappedCount).toBeGreaterThanOrEqual(1);
      expect(fetchCount).toBe(2);
      expect(elapsed).toBeGreaterThanOrEqual(15);
      expect(getBreachPrefixCacheSize()).toBe(2);

      // Immediate second run hits TTL cache -> 0 new fetch calls for those prefixes
      const countBeforeCacheHit = fetchCount;
      await useVaultStore.getState().checkPasswordBreaches({
        maxBatchPrefixes: 2,
        cacheTtlMs: 200,
        jitterMinMs: 0,
        jitterMaxMs: 0
      });
      expect(fetchCount).toBe(countBeforeCacheHit);

      // Wait for TTL expiry -> re-fetches!
      await new Promise((r) => setTimeout(r, 230));
      await useVaultStore.getState().checkPasswordBreaches({
        maxBatchPrefixes: 2,
        cacheTtlMs: 200,
        jitterMinMs: 0,
        jitterMaxMs: 0
      });
      expect(fetchCount).toBe(countBeforeCacheHit + 2);

      // Lock clears in-memory prefix cache and breach results
      await useVaultStore.getState().lockVault();
      expect(getBreachPrefixCacheSize()).toBe(0);
      expect(useVaultStore.getState().breachResults).toEqual({});
    }
  );

  it(
    '4. AbortController cancellation & late-result discard on vault lock and sign-out',
    { timeout: 20000 },
    async () => {
      await useVaultStore
        .getState()
        .createVault('Abort Vault', '#2F6BFF', 'AbortMaster!2026', TEST_KDF);

      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Slow Item',
        username: 'slow',
        password: 'SlowCheckPassword!1',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      const slowSha1 = await sha1UpperHex('SlowCheckPassword!1');
      let resolveFetch!: (val: Response) => void;
      let capturedSignal: AbortSignal | undefined;

      globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
      }) as typeof fetch;

      await useVaultStore.getState().setBreachCheckOptIn(true);
      const checkPromise = useVaultStore.getState().checkPasswordBreaches({
        jitterMinMs: 0,
        jitterMaxMs: 0
      });

      // Wait until fetch is actually in-flight
      await vi.waitFor(() => {
        expect(capturedSignal).toBeDefined();
      });
      expect(capturedSignal!.aborted).toBe(false);

      // Lock vault mid-flight -> MUST abort AbortSignal & clear cache!
      await useVaultStore.getState().lockVault();
      expect(capturedSignal!.aborted).toBe(true);
      expect(getBreachPrefixCacheSize()).toBe(0);

      // Late server response resolves AFTER lock -> MUST be discarded!
      resolveFetch(new Response(`${slowSha1.slice(5)}:99\r\n`, { status: 200 }));
      const summary = await checkPromise;
      expect(summary.aborted).toBe(true);
      expect(useVaultStore.getState().breachResults).toEqual({});

      // Same cancellation behavior on signOut()
      const { vaultId } = await useVaultStore
        .getState()
        .createVault('SignOut Abort Vault', '#2F6BFF', 'SignOutMaster!2026', TEST_KDF);
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Slow SignOut Item',
        username: 's',
        password: 'SlowSignOutPass!1',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      let capturedSignal2: AbortSignal | undefined;
      let resolveFetch2!: (val: Response) => void;
      globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal2 = init?.signal ?? undefined;
        return new Promise<Response>((resolve) => {
          resolveFetch2 = resolve;
        });
      }) as typeof fetch;

      await useVaultStore.getState().setBreachCheckOptIn(true);
      const p2 = useVaultStore.getState().checkPasswordBreaches({
        jitterMinMs: 0,
        jitterMaxMs: 0
      });
      await vi.waitFor(() => {
        expect(capturedSignal2).toBeDefined();
      });

      await useVaultStore.getState().signOut({ wipeLocal: false });
      expect(capturedSignal2!.aborted).toBe(true);
      expect(vaultId).toBeTruthy();

      resolveFetch2(new Response('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:9\r\n', { status: 200 }));
      const s2 = await p2;
      expect(s2.aborted).toBe(true);
      expect(useVaultStore.getState().breachResults).toEqual({});
    }
  );

  it(
    '5. Stale reset on password change, offline no-op, HTTP 429 backoff -> unavailable (not clean), locked safety & local Password Health unaffected',
    { timeout: 20000 },
    async () => {
      await useVaultStore
        .getState()
        .createVault('State & Recovery Vault', '#2F6BFF', 'StateMaster!2026', TEST_KDF);

      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Weak Reused Login',
        username: 'user1',
        password: 'password', // deliberately weak & reused for local Password Health test
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });
      await useVaultStore.getState().addRecord({
        type: 'login',
        title: 'Strong Checked Login',
        username: 'user2',
        password: 'VeryUnique#StrongPass!2026',
        website: '',
        category: '',
        tags: [],
        notes: '',
        isFavorite: false,
        isDeleted: false
      });

      const weakItem = useVaultStore
        .getState()
        .records.find((r) => r.title === 'Weak Reused Login') as LoginCredential;
      const weakSha1 = await sha1UpperHex('password');

      await useVaultStore.getState().setBreachCheckOptIn(true);

      // 5a. Offline no-op (never calls fetch, never throws)
      Object.defineProperty(globalThis.navigator, 'onLine', {
        value: false,
        configurable: true
      });
      const mockFetch = vi.fn();
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const offlineRes = await useVaultStore.getState().checkPasswordBreaches({
        jitterMinMs: 0,
        jitterMaxMs: 0
      });
      expect(offlineRes.skippedOffline).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();

      // Back online: HTTP 429 on first attempt -> backoff -> 429 again marks 'unavailable' (NEVER 'clean')!
      Object.defineProperty(globalThis.navigator, 'onLine', {
        value: true,
        configurable: true
      });
      let attempts = 0;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const prefix = String(input).split('/').pop();
        if (prefix === weakSha1.slice(0, 5)) {
          attempts += 1;
          return new Response('', { status: 429 });
        }
        return new Response('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB:0\r\n', { status: 200 });
      }) as typeof fetch;

      const rateRes = await useVaultStore.getState().checkPasswordBreaches({
        jitterMinMs: 0,
        jitterMaxMs: 0,
        backoff429Ms: 10
      });
      expect(attempts).toBe(2); // 1 initial + 1 retry backoff
      expect(rateRes.unavailableCount).toBe(1);
      expect(useVaultStore.getState().breachResults[weakItem.id]?.status).toBe('unavailable');
      expect(useVaultStore.getState().breachResults[weakItem.id]?.status).not.toBe('clean');

      // Local Password Health weak check STILL flags weakItem regardless of breach state!
      expect(useVaultStore.getState().analytics.weakPasswords).toBeGreaterThanOrEqual(1);

      // Now simulate clean response then edit password -> status MUST reset immediately!
      clearBreachPrefixCache();
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const prefix = String(input).split('/').pop();
        if (prefix === weakSha1.slice(0, 5)) {
          return new Response(`${weakSha1.slice(5)}:50000\r\n`, { status: 200 });
        }
        return new Response('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB:0\r\n', { status: 200 });
      }) as typeof fetch;

      await useVaultStore.getState().checkPasswordBreaches({ jitterMinMs: 0, jitterMaxMs: 0 });
      expect(useVaultStore.getState().breachResults[weakItem.id]?.status).toBe('breached');

      // Non-password title edit preserves status; password change resets status cleanly!
      await useVaultStore.getState().updateRecord({
        ...weakItem,
        title: 'Renamed Weak Login'
      });
      expect(useVaultStore.getState().breachResults[weakItem.id]?.status).toBe('breached');

      const latestWeak = useVaultStore
        .getState()
        .records.find((r) => r.id === weakItem.id) as LoginCredential;
      await useVaultStore.getState().updateRecord({
        ...latestWeak,
        password: 'BrandNewStrongPassword!999'
      });
      expect(useVaultStore.getState().breachResults[weakItem.id]).toBeUndefined();

      // Locked vault safety: refuses cleanly without throwing or fetching
      await useVaultStore.getState().lockVault();
      const lockedMockFetch = vi.fn();
      globalThis.fetch = lockedMockFetch as unknown as typeof fetch;
      const lockedRes = await useVaultStore.getState().checkPasswordBreaches();
      expect(lockedRes.aborted).toBe(true);
      expect(lockedMockFetch).not.toHaveBeenCalled();
      await expect(
        cryptoBridge.computeBreachPrefix('fake_v', '00'.repeat(16), 'test')
      ).rejects.toThrow(/VAULT_LOCKED/);
    }
  );
});
