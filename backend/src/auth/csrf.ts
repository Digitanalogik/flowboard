import { safeEqual } from './crypto-utils';

export const CSRF_HEADER = 'x-csrf-token';

export interface CsrfRequest {
  headers?: Record<string, string | string[] | undefined>;
}

export interface CsrfSession {
  csrfToken: string;
}

/**
 * Session-bound CSRF check: the `X-CSRF-Token` header must match the token
 * minted with the session. A cross-site attacker can neither read the
 * non-HttpOnly cookie value nor guess it, and binding it to the session means
 * a cookie injected from another browser context cannot satisfy the check on
 * its own. Comparison is constant-time.
 */
export function verifyCsrfToken(
  request: CsrfRequest,
  session: CsrfSession
): boolean {
  const header = request.headers?.[CSRF_HEADER];
  const candidate = Array.isArray(header) ? header[0] : header;
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  return safeEqual(candidate, session.csrfToken);
}
