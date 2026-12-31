import { BadRequestException } from '@nestjs/common';

export const DEFAULT_RETURN_TO = '/board';
const MAX_RETURN_TO_LENGTH = 512;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Strict post-login redirect validation: only same-origin absolute paths are
 * accepted. Protocol-relative (`//host`), backslash-smuggled (`/\host`), and
 * absolute URL forms are rejected, so the login handshake cannot be turned
 * into an open redirect. Post-logout targets come from configuration
 * (`OIDC_POST_LOGOUT_REDIRECT_URI`) and never from request input.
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
  return raw;
}
