import {
  constants,
  createPublicKey,
  verify as verifySignature,
  type KeyObject,
} from 'node:crypto';
import { safeEqual } from './crypto-utils';

export interface JwkKey {
  kty: string;
  kid?: string;
  alg?: string;
  use?: string;
  crv?: string;
  n?: string;
  e?: string;
  x?: string;
  y?: string;
}

interface SignatureAlgorithm {
  /** `null` for EdDSA, which signs the message directly. */
  hash: string | null;
  dsaEncoding?: 'ieee-p1363';
  pss?: boolean;
  kty: 'RSA' | 'EC' | 'OKP';
}

/**
 * Allowlist of asymmetric ID-token algorithms. `none` and the symmetric `HS*`
 * family are rejected outright: an ID token is only trusted when the provider's
 * published key verifies it.
 */
const SIGNATURE_ALGORITHMS: Record<string, SignatureAlgorithm> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  PS256: { hash: 'sha256', pss: true, kty: 'RSA' },
  PS384: { hash: 'sha384', pss: true, kty: 'RSA' },
  PS512: { hash: 'sha512', pss: true, kty: 'RSA' },
  ES256: { hash: 'sha256', dsaEncoding: 'ieee-p1363', kty: 'EC' },
  ES384: { hash: 'sha384', dsaEncoding: 'ieee-p1363', kty: 'EC' },
  ES512: { hash: 'sha512', dsaEncoding: 'ieee-p1363', kty: 'EC' },
  EdDSA: { hash: null, kty: 'OKP' },
};

export class IdTokenError extends Error {}

export interface IdTokenHeader {
  alg: string;
  kid?: string;
}

export interface IdTokenClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  nonce?: string;
  azp?: string;
  email?: string;
  [claim: string]: unknown;
}

function decodeJsonPart(part: string, what: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(part, 'base64url').toString('utf8')
    );
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error('not an object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new IdTokenError(`Malformed ID token ${what}`);
  }
}

function keyFor(keys: JwkKey[], header: IdTokenHeader, kty: string): JwkKey {
  const candidates = keys.filter(key => key.kty === kty);
  const matched = header.kid
    ? candidates.filter(key => key.kid === header.kid)
    : candidates;
  if (matched.length === 0) {
    throw new IdTokenError('No matching signing key for ID token');
  }
  if (matched.length > 1 && !header.kid) {
    throw new IdTokenError('Ambiguous signing key for ID token');
  }
  return matched[0];
}

function verifyWithKey(
  algorithm: SignatureAlgorithm,
  key: KeyObject,
  data: Buffer,
  signature: Buffer
): boolean {
  if (algorithm.hash === null) {
    return verifySignature(null, data, key, signature);
  }
  if (algorithm.dsaEncoding) {
    return verifySignature(
      algorithm.hash,
      data,
      { key, dsaEncoding: algorithm.dsaEncoding },
      signature
    );
  }
  if (algorithm.pss) {
    return verifySignature(
      algorithm.hash,
      data,
      {
        key,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
      },
      signature
    );
  }
  return verifySignature(algorithm.hash, data, key, signature);
}

/**
 * Verifies the compact JWS signature against the provider's JWKS. Only the
 * asymmetric allowlist above is accepted, selected by the token header `alg`
 * and matched to a key of the corresponding key type.
 */
export function verifyIdTokenSignature(
  token: string,
  keys: JwkKey[]
): { header: IdTokenHeader; payload: Record<string, unknown> } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(part => part.length === 0)) {
    throw new IdTokenError('Malformed ID token');
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJsonPart(encodedHeader, 'header');
  const payload = decodeJsonPart(encodedPayload, 'payload');
  const alg = header.alg;
  if (typeof alg !== 'string' || !(alg in SIGNATURE_ALGORITHMS)) {
    throw new IdTokenError('Unsupported ID token algorithm');
  }
  const algorithm = SIGNATURE_ALGORITHMS[alg];
  const kid = typeof header.kid === 'string' ? header.kid : undefined;
  const jwk = keyFor(keys, { alg, kid }, algorithm.kty);
  let key: KeyObject;
  try {
    key = createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    throw new IdTokenError('Unusable signing key for ID token');
  }
  const data = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii');
  const signature = Buffer.from(encodedSignature, 'base64url');
  let valid = false;
  try {
    valid = verifyWithKey(algorithm, key, data, signature);
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new IdTokenError('Invalid ID token signature');
  }
  return { header: { alg, kid }, payload };
}

export interface IdTokenExpectations {
  issuer: string;
  clientId: string;
  nonce: string;
  nowSeconds?: number;
  clockSkewSeconds?: number;
}

/**
 * Validates the OIDC Core ID token claims: issuer, audience/authorized party,
 * expiry, issued-at, nonce binding (constant-time) and subject. Every failure
 * raises a generic `IdTokenError` so responses never leak which check failed.
 */
export function validateIdTokenClaims(
  payload: Record<string, unknown>,
  expectations: IdTokenExpectations
): IdTokenClaims {
  const skew = expectations.clockSkewSeconds ?? 60;
  const now = expectations.nowSeconds ?? Math.floor(Date.now() / 1000);
  const { issuer, clientId, nonce } = expectations;

  if (typeof payload.iss !== 'string') {
    throw new IdTokenError('Missing issuer');
  }
  if (payload.iss.replace(/\/+$/, '') !== issuer.replace(/\/+$/, '')) {
    throw new IdTokenError('Issuer mismatch');
  }

  const audience = payload.aud;
  const audiences =
    typeof audience === 'string'
      ? [audience]
      : Array.isArray(audience) &&
          audience.every(value => typeof value === 'string')
        ? (audience as string[])
        : null;
  if (!audiences || !audiences.includes(clientId)) {
    throw new IdTokenError('Audience mismatch');
  }
  if (typeof payload.azp === 'string' && payload.azp !== clientId) {
    throw new IdTokenError('Authorized party mismatch');
  }
  if (audiences.length > 1 && payload.azp !== clientId) {
    throw new IdTokenError('Missing authorized party');
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new IdTokenError('Missing expiry');
  }
  if (payload.exp <= now - skew) {
    throw new IdTokenError('Expired ID token');
  }
  if (
    payload.iat !== undefined &&
    (typeof payload.iat !== 'number' ||
      !Number.isFinite(payload.iat) ||
      payload.iat > now + skew)
  ) {
    throw new IdTokenError('Invalid issued-at');
  }

  if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, nonce)) {
    throw new IdTokenError('Nonce mismatch');
  }

  if (typeof payload.sub !== 'string' || payload.sub.trim() === '') {
    throw new IdTokenError('Missing subject');
  }

  return payload as IdTokenClaims;
}
