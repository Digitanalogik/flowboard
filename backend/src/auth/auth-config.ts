export type AuthMode = 'disabled_trusted_lan' | 'enforced';

/** D1: permissive default; `enforced` requires a verified OIDC session. */
export const DEFAULT_AUTH_MODE: AuthMode = 'disabled_trusted_lan';

export function parseAuthMode(raw?: string): AuthMode {
  if (raw === undefined || raw === '') return DEFAULT_AUTH_MODE;
  if (raw === 'disabled_trusted_lan' || raw === 'enforced') return raw;
  throw new Error(
    `Invalid AUTH_MODE ${JSON.stringify(raw)}: expected disabled_trusted_lan or enforced`
  );
}

export function validateAuthConfig(env: NodeJS.ProcessEnv = process.env): void {
  const mode = parseAuthMode(env.AUTH_MODE);
  const publicInternet = env.PUBLIC_INTERNET_MODE === 'true';
  if (mode === 'disabled_trusted_lan' && publicInternet) {
    throw new Error(
      'PUBLIC_INTERNET_MODE=true requires AUTH_MODE=enforced; refusing to start with disabled auth on a public edge'
    );
  }
  // The guard parses session settings per request, so a bad TTL or cookie name
  // is validated here to refuse the boot instead of answering 500 on every
  // protected route once traffic arrives.
  const session = parseSessionConfig(env);
  // A malformed OIDC URL would otherwise surface as a 500 on the first sign-in
  // attempt, long after the pod reported ready: the provider configuration is
  // parsed (and its URLs validated) at boot for that reason.
  parseOidcConfig(env);
  // A session cookie minted on a public edge must never be readable over plain
  // HTTP, and no proxy hop is trusted to signal TLS reliably enough to rely on
  // the request scheme alone (the shipped Nginx sits behind an Ingress).
  if (publicInternet && !session.forceSecure) {
    throw new Error(
      'PUBLIC_INTERNET_MODE=true requires AUTH_COOKIE_SECURE=true so the session cookie is never sent over plain HTTP'
    );
  }
}

/**
 * Settings that are valid but leave nobody able to sign in, or may do so. They
 * are logged at boot, because otherwise the first sign of trouble is an
 * administrator who cannot get in.
 */
export function authConfigWarnings(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (parseAuthMode(env.AUTH_MODE) !== 'enforced') return [];
  const config = parseOidcConfig(env);
  if (!config) {
    return [
      'AUTH_MODE=enforced needs OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_REDIRECT_URI: until all three are set, nobody can sign in',
    ];
  }
  const listed = config.adminEmails.length + config.memberEmails.length;
  if (config.unmappedAccess === 'deny' && listed === 0) {
    return [
      `OIDC_ADMIN_EMAILS and OIDC_MEMBER_EMAILS are empty: unless the provider sends roles in the ${JSON.stringify(config.roleClaim)} claim, nobody can sign in`,
    ];
  }
  return [];
}

export type UnmappedAccess = 'deny' | 'viewer';

/**
 * Refusing is the default, because anybody can have an account at a public
 * provider such as Google.
 */
function parseUnmappedAccess(raw: string | undefined): UnmappedAccess {
  const value = raw?.trim();
  if (!value) return 'deny';
  if (value === 'deny' || value === 'viewer') return value;
  throw new Error(
    `Invalid OIDC_UNMAPPED_ACCESS ${JSON.stringify(raw)}: expected deny or viewer`
  );
}

export interface OidcConfig {
  /** Discovery issuer, trailing slashes stripped. */
  issuer: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  /** Reserved for RP-initiated logout; validated at boot, not consumed yet. */
  postLogoutRedirectUri?: string;
  scopes: string;
  roleClaim: string;
  adminRoles: string[];
  memberRoles: string[];
  adminEmails: string[];
  memberEmails: string[];
  /** What an accepted account gets when no role and no list names it. */
  unmappedAccess: UnmappedAccess;
}

function assertAbsoluteUrl(name: string, value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid ${name}: expected an absolute http(s) URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${name}: expected an absolute http(s) URL`);
  }
}

function csv(raw: string | undefined, fallback: string[]): string[] {
  if (raw === undefined || raw.trim() === '') return fallback;
  return raw
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
}

function csvLower(raw: string | undefined, fallback: string[] = []): string[] {
  return csv(raw, fallback).map(value => value.toLowerCase());
}

/**
 * Reads the OIDC provider configuration (Google Identity, Keycloak, PocketID,
 * Authelia, Auth0, …). Returns `null` while the three mandatory values are
 * absent so a trusted-LAN deployment keeps booting without an IdP; the auth
 * endpoints then refuse sign-in with a sanitized `503`.
 */
export function parseOidcConfig(
  env: NodeJS.ProcessEnv = process.env
): OidcConfig | null {
  const postLogoutRedirectUri = env.OIDC_POST_LOGOUT_REDIRECT_URI?.trim();
  if (postLogoutRedirectUri) {
    // Validated even while sign-in is unconfigured: the key is documented as
    // "validated at boot", so a typo must fail the boot either way.
    assertAbsoluteUrl('OIDC_POST_LOGOUT_REDIRECT_URI', postLogoutRedirectUri);
  }
  // Checked before the early return for the same reason.
  const unmappedAccess = parseUnmappedAccess(env.OIDC_UNMAPPED_ACCESS);
  const issuer = env.OIDC_ISSUER?.trim();
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const redirectUri = env.OIDC_REDIRECT_URI?.trim();
  if (!issuer || !clientId || !redirectUri) return null;
  assertAbsoluteUrl('OIDC_ISSUER', issuer);
  assertAbsoluteUrl('OIDC_REDIRECT_URI', redirectUri);
  return {
    issuer: issuer.replace(/\/+$/, ''),
    clientId,
    clientSecret: env.OIDC_CLIENT_SECRET?.trim() || undefined,
    redirectUri,
    postLogoutRedirectUri,
    scopes: env.OIDC_SCOPES?.trim() || 'openid profile email',
    roleClaim: env.OIDC_ROLE_CLAIM?.trim() || 'roles',
    // Role names are compared against lower-cased claim values, so the
    // configured names are lower-cased too: `OIDC_ADMIN_ROLES=Flowboard-Admins`
    // otherwise silently matches nothing and shuts real admins out.
    adminRoles: csvLower(env.OIDC_ADMIN_ROLES, ['admin', 'flowboard-admin']),
    memberRoles: csvLower(env.OIDC_MEMBER_ROLES, [
      'member',
      'flowboard-member',
    ]),
    adminEmails: csvLower(env.OIDC_ADMIN_EMAILS),
    memberEmails: csvLower(env.OIDC_MEMBER_EMAILS),
    unmappedAccess,
  };
}

export interface SessionConfig {
  ttlSeconds: number;
  cookieName: string;
  csrfCookieName: string;
  txCookieName: string;
  /** `AUTH_COOKIE_SECURE=true` forces `Secure` even without a TLS signal. */
  forceSecure: boolean;
}

export const DEFAULT_SESSION_TTL_SECONDS = 8 * 60 * 60;
const MAX_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const COOKIE_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function cookieName(name: string, raw: string | undefined, fallback: string) {
  const value = raw?.trim() || fallback;
  if (!COOKIE_NAME_PATTERN.test(value)) {
    throw new Error(
      `Invalid ${name} ${JSON.stringify(raw)}: expected 1-32 characters of [A-Za-z0-9_-]`
    );
  }
  return value;
}

export function parseSessionConfig(
  env: NodeJS.ProcessEnv = process.env
): SessionConfig {
  const rawTtl = env.SESSION_TTL_SEC?.trim();
  let ttlSeconds = DEFAULT_SESSION_TTL_SECONDS;
  if (rawTtl !== undefined && rawTtl !== '') {
    if (!/^[0-9]+$/.test(rawTtl)) {
      throw new Error(
        `Invalid SESSION_TTL_SEC ${JSON.stringify(rawTtl)}: expected a positive integer of seconds`
      );
    }
    ttlSeconds = Number(rawTtl);
    if (ttlSeconds < 60 || ttlSeconds > MAX_SESSION_TTL_SECONDS) {
      throw new Error(
        `Invalid SESSION_TTL_SEC ${JSON.stringify(rawTtl)}: expected 60-${MAX_SESSION_TTL_SECONDS} seconds`
      );
    }
  }
  return {
    ttlSeconds,
    cookieName: cookieName(
      'SESSION_COOKIE_NAME',
      env.SESSION_COOKIE_NAME,
      'fb_session'
    ),
    csrfCookieName: cookieName(
      'CSRF_COOKIE_NAME',
      env.CSRF_COOKIE_NAME,
      'fb_csrf'
    ),
    txCookieName: cookieName(
      'AUTH_TX_COOKIE_NAME',
      env.AUTH_TX_COOKIE_NAME,
      'fb_auth_tx'
    ),
    forceSecure: env.AUTH_COOKIE_SECURE === 'true',
  };
}
