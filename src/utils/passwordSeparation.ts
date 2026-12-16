/**
 * VAULTFORGE — Ephemeral Account Password vs. Vault Master Password Separation
 * Holds only a transient SHA-256 digest in memory during the current auth/creation flow.
 * Never persisted to IndexedDB, localStorage, or logs, and wiped immediately after comparison.
 */

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(input);
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return new Uint8Array(digest);
    }
    // Fallback for environments without crypto.subtle
    const out = new Uint8Array(32);
    for (let i = 0; i < encoded.length; i++) {
      out[i % 32] = (out[i % 32] ^ encoded[i]) & 0xff;
    }
    return out;
  } finally {
    encoded.fill(0);
  }
}

export class EphemeralPasswordGuard {
  private accountDigest: Uint8Array | null = null;

  public async setAccountPassword(accountPassword: string): Promise<void> {
    this.wipe();
    if (!accountPassword) return;
    this.accountDigest = await sha256Bytes(accountPassword);
  }

  public hasDigest(): boolean {
    return this.accountDigest !== null;
  }

  /**
   * Checks whether candidateMasterPassword matches the ephemeral account password digest.
   * Immediately wipes BOTH the candidate digest and the stored ephemeral digest after comparison
   * when consumeAfterCompare is true (default).
   */
  public async matchesAndWipe(
    candidateMasterPassword: string,
    consumeAfterCompare = true
  ): Promise<boolean> {
    if (!this.accountDigest || !candidateMasterPassword) {
      if (consumeAfterCompare) this.wipe();
      return false;
    }

    const candidateDigest = await sha256Bytes(candidateMasterPassword);
    try {
      if (candidateDigest.length !== this.accountDigest.length) {
        return false;
      }
      let diff = 0;
      for (let i = 0; i < candidateDigest.length; i++) {
        diff |= candidateDigest[i] ^ this.accountDigest[i];
      }
      return diff === 0;
    } finally {
      candidateDigest.fill(0);
      if (consumeAfterCompare) {
        this.wipe();
      }
    }
  }

  public wipe(): void {
    if (this.accountDigest) {
      this.accountDigest.fill(0);
      this.accountDigest = null;
    }
  }
}

export const ephemeralPasswordGuard = new EphemeralPasswordGuard();
