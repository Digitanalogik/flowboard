import type { OidcConfig } from './auth-config';
import type { Role } from './request-principal';

const ADMIN_ROLES: Role[] = ['viewer', 'member', 'admin'];
const MEMBER_ROLES: Role[] = ['viewer', 'member'];
const VIEWER_ROLES: Role[] = ['viewer'];

function claimValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
}

export interface RoleMappingInput {
  claims: Record<string, unknown>;
  config: Pick<
    OidcConfig,
    'roleClaim' | 'adminRoles' | 'memberRoles' | 'adminEmails' | 'memberEmails'
  >;
}

/**
 * Maps verified OIDC claims to Flowboard roles (`viewer` < `member` < `admin`).
 * The configured claim (`roles` by default, `groups` for Keycloak) may carry a
 * string or an array; `email`-based lists cover providers such as Google that
 * do not emit group claims in an ID token. Unknown identities default to the
 * read-only `viewer` role — never to a mutating role.
 *
 * Email lists are only honoured when the ID token asserts `email_verified`.
 * An unverified address is attacker-controlled at self-service providers, so
 * honouring it would let anyone who types an admin's address grant themselves
 * `admin` (review finding on `BL-49`).
 */
export function mapRoles({ claims, config }: RoleMappingInput): Role[] {
  const granted = claimValues(claims[config.roleClaim]).map(value =>
    value.toLowerCase()
  );
  if (granted.some(value => config.adminRoles.includes(value))) {
    return [...ADMIN_ROLES];
  }
  if (granted.some(value => config.memberRoles.includes(value))) {
    return [...MEMBER_ROLES];
  }
  const email =
    claims.email_verified === true && typeof claims.email === 'string'
      ? claims.email.toLowerCase()
      : undefined;
  if (email) {
    if (config.adminEmails.includes(email)) return [...ADMIN_ROLES];
    if (config.memberEmails.includes(email)) return [...MEMBER_ROLES];
  }
  return [...VIEWER_ROLES];
}

export function hasRole(roles: readonly Role[], required: Role): boolean {
  return roles.includes(required);
}
