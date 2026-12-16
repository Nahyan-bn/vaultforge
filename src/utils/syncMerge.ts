/**
 * VAULTFORGE — Lossless Record & Category Merge Engine
 * Version-based resolution with deterministic deviceId tie-breaking,
 * conflict-copy preservation on equal-version divergence, and 90-day tombstone purge.
 */

import type { DecryptedRecord, VaultCategory } from '../types/vault';

export const TOMBSTONE_PURGE_DAYS = 90;
const TOMBSTONE_PURGE_MS = TOMBSTONE_PURGE_DAYS * 24 * 60 * 60 * 1000;

function canonicalPayloadFingerprint(r: DecryptedRecord): string {
  const {
    id: _id,
    vaultId: _vid,
    version: _v,
    deviceId: _did,
    updatedAt: _uat,
    ...rest
  } = r as any;
  const sortedKeys = Object.keys(rest).sort();
  const obj: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    obj[k] = rest[k];
  }
  return JSON.stringify(obj);
}

export function mergeVaultRecords(
  localRecords: DecryptedRecord[],
  remoteRecords: DecryptedRecord[],
  options: {
    targetVaultId: string;
    currentDeviceId: string;
    generateId: () => string;
    now?: number;
    purgeOldTombstones?: boolean;
  }
): { merged: DecryptedRecord[]; conflictCopyCount: number } {
  const now = options.now ?? Date.now();
  const localMap = new Map<string, DecryptedRecord>();
  const remoteMap = new Map<string, DecryptedRecord>();

  for (const r of localRecords) localMap.set(r.id, r);
  for (const r of remoteRecords) remoteMap.set(r.id, r);

  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);
  const merged: DecryptedRecord[] = [];
  let conflictCopyCount = 0;

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && !remote) {
      merged.push({ ...local, vaultId: options.targetVaultId });
      continue;
    }
    if (remote && !local) {
      merged.push({ ...remote, vaultId: options.targetVaultId });
      continue;
    }

    if (!local || !remote) continue;

    const vLocal = local.version ?? 1;
    const vRemote = remote.version ?? 1;

    if (vLocal > vRemote) {
      merged.push({ ...local, vaultId: options.targetVaultId });
    } else if (vRemote > vLocal) {
      merged.push({ ...remote, vaultId: options.targetVaultId });
    } else {
      // Equal versions
      const sameContent = canonicalPayloadFingerprint(local) === canonicalPayloadFingerprint(remote);
      const bothTombstones = Boolean(local.isDeleted) && Boolean(remote.isDeleted);

      if (sameContent || bothTombstones) {
        const winner = (local.deviceId || '') >= (remote.deviceId || '') ? local : remote;
        merged.push({ ...winner, vaultId: options.targetVaultId });
      } else {
        // Equal version across different devices with different content -> keep winner + preserve conflict copy!
        const localWins = (local.deviceId || '') >= (remote.deviceId || '');
        const winner = localWins ? local : remote;
        const loser = localWins ? remote : local;

        merged.push({ ...winner, vaultId: options.targetVaultId });

        if (!loser.isDeleted) {
          const copyId = options.generateId();
          const copyTitle = loser.title.endsWith(' (Conflict Copy)')
            ? loser.title
            : `${loser.title} (Conflict Copy)`;
          const conflictCopy: DecryptedRecord = {
            ...loser,
            id: copyId,
            vaultId: options.targetVaultId,
            title: copyTitle,
            isConflictCopy: true,
            tags: Array.from(new Set([...(loser.tags || []), 'Conflict Copy'])),
            version: 1,
            deviceId: options.currentDeviceId,
            updatedAt: now
          };
          merged.push(conflictCopy);
          conflictCopyCount += 1;
        }
      }
    }
  }

  const finalList = options.purgeOldTombstones
    ? merged.filter((r) => {
        if (!r.isDeleted) return true;
        const deletedTs = r.deletedAt ?? r.updatedAt;
        return now - deletedTs < TOMBSTONE_PURGE_MS;
      })
    : merged;

  return { merged: finalList, conflictCopyCount };
}

export function mergeVaultCategories(
  localCats: VaultCategory[],
  remoteCats: VaultCategory[]
): VaultCategory[] {
  const map = new Map<string, VaultCategory>();
  for (const c of remoteCats) map.set(c.id, c);
  for (const c of localCats) map.set(c.id, c);
  return Array.from(map.values());
}
