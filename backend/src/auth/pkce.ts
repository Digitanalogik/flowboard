import { createHash } from 'node:crypto';
import { randomToken } from './crypto-utils';

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

/** RFC 7636 verifier -> S256 challenge (base64url of the SHA-256 digest). */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/**
 * Creates a PKCE pair. The verifier is 43 characters of base64url (256 bits of
 * entropy), inside the RFC 7636 43-128 character window, and the challenge is
 * always derived with S256 — `plain` is never offered.
 */
export function createPkcePair(): PkcePair {
  const verifier = randomToken(32);
  return { verifier, challenge: pkceChallenge(verifier), method: 'S256' };
}
