/**
 * VAULTFORGE — Cross-Tab Force-Lock Synchronization
 * Uses BroadcastChannel with localStorage 'storage' event fallback.
 */

export interface ForceLockMessage {
  type: 'FORCE_LOCK';
  vaultId: string;
  newSaltHex: string;
  senderTabId: string;
  timestamp: number;
}

const CHANNEL_NAME = 'vaultforge_sync';
const STORAGE_EVENT_KEY = 'vaultforge_force_lock_event';

function makeTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export const CURRENT_TAB_ID = makeTabId();

export function broadcastForceLock(vaultId: string, newSaltHex: string): void {
  const payload: ForceLockMessage = {
    type: 'FORCE_LOCK',
    vaultId,
    newSaltHex,
    senderTabId: CURRENT_TAB_ID,
    timestamp: Date.now()
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }

  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_EVENT_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
}

export function subscribeForceLock(
  onForceLock: (msg: ForceLockMessage) => void
): () => void {
  let channel: BroadcastChannel | null = null;

  const handlePayload = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Partial<ForceLockMessage>;
    if (msg.type === 'FORCE_LOCK' && msg.vaultId && msg.senderTabId !== CURRENT_TAB_ID) {
      onForceLock(msg as ForceLockMessage);
    }
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event) => handlePayload(event.data);
    } catch {
      channel = null;
    }
  }

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.key !== STORAGE_EVENT_KEY || !event.newValue) return;
    try {
      handlePayload(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed JSON
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent);
  }

  return () => {
    if (channel) {
      channel.close();
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent);
    }
  };
}
