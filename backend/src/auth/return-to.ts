import { BadRequestException } from '@nestjs/common';

export const DEFAULT_RETURN_TO = '/board';
const MAX_RETURN_TO_LENGTH = 512;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Base used only to let WHATWG URL normalise a path; never emitted. */
const NORMALISATION_BASE = 'http://flowboard.invalid';

/**
 * Strict post-login redirect validation: only same-origin absolute paths are
 * accepted. Protocol-relative (`//host`), backslash-smuggled (`/\host`), and
 * absolute URL forms are rejected, so the login handshake cannot be turned
 * into an open redirect. Logout is local (204 + cleared cookies), and
 * `OIDC_POST_LOGOUT_REDIRECT_URI` is validated at boot for a future
 * RP-initiated logout but is not consumed yet — so no redirect target is ever
 * derived from request input.
 *
 * The path is **normalised** before it is accepted, because a browser resolves
 * dot-segments in the `Location` header: `/.//evil.example` looks like a
 * single-slash path here but becomes `//evil.example` — a protocol-relative
 * URL to another host — once a proxy or browser canonicalises it. Normalising
 * also percent-encodes non-Latin input so the value can never become an
 * invalid header (which used to surface as a `500`).
 */
export function validateReturnTo(raw: string | undefined): string {
  if (raw === undefined || raw === '') return DEFAULT_RETURN_TO;
  if (
    raw.length > MAX_RETURN_TO_LENGTH ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    raw.includes('\\') ||
    CONTROL_CHARS.test(raw)
  ) {
    throw new BadRequestException('Invalid returnTo');
  }
  let normalised: string;
  try {
    const url = new URL(raw, NORMALISATION_BASE);
    if (url.origin !== NORMALISATION_BASE) {
      throw new BadRequestException('Invalid returnTo');
    }
    normalised = `${url.pathname}${url.search}`;
  } catch {
    throw new BadRequestException('Invalid returnTo');
  }
  if (
    normalised.length > MAX_RETURN_TO_LENGTH ||
    !normalised.startsWith('/') ||
    normalised.startsWith('//')
  ) {
    throw new BadRequestException('Invalid returnTo');
  }
  return normalised;
}
