/**
 * VAULTFORGE — Supabase Client (Browser-Safe Public Client Only)
 * Cleanly returns null when Vite env vars are absent in offline/unit-test environments.
 * Supports dependency injection in automated tests.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let customClientOverride: SupabaseClient | null | undefined = undefined;
let cachedDefaultClient: SupabaseClient | null | undefined = undefined;

export function isSupabaseConfigured(): boolean {
  if (customClientOverride !== undefined) {
    return customClientOverride !== null;
  }
  const url = import.meta.env?.VITE_SUPABASE_URL;
  const key = import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY;
  return Boolean(url && key && typeof url === 'string' && typeof key === 'string');
}

export function getSupabaseClient(): SupabaseClient | null {
  if (customClientOverride !== undefined) {
    return customClientOverride;
  }
  if (cachedDefaultClient !== undefined) {
    return cachedDefaultClient;
  }

  const url = import.meta.env?.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    cachedDefaultClient = null;
    return null;
  }

  cachedDefaultClient = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });
  return cachedDefaultClient;
}

/**
 * For automated testing with a mocked Supabase client.
 */
export function setSupabaseClientForTests(client: SupabaseClient | null | undefined): void {
  customClientOverride = client;
}
