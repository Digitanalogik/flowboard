import type { OidcConfig } from './auth-config';
import type { JwkKey } from './jwt';

/**
 * `rejected` means the provider answered the token exchange with a 4xx (for
 * example `invalid_grant` for a replayed, expired or PKCE-mismatched code):
 * a failed sign-in. `provider` covers outages, transport failures and metadata
 * problems, which surface as `503` because the user did nothing wrong.
 */
export type OidcProviderErrorKind = 'provider' | 'rejected';

export class OidcProviderError extends Error {
  constructor(
    message: string,
    readonly kind: OidcProviderErrorKind = 'provider',
    /** HTTP status from the provider, for sanitized operator logs only. */
    readonly status?: number
  ) {
    super(message);
  }
}

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
  prompt_values_supported?: string[];
}

export interface OidcClock {
  now(): number;
}

const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

type FetchLike = typeof fetch;

/**
 * Minimal OIDC relying party built on Node 26 built-ins (`fetch`, `node:crypto`).
 * Discovery and JWKS documents are cached in-process with a bounded TTL; an
 * unknown signing key `kid` forces exactly one JWKS refresh before failing.
 * Tokens, authorization codes, and secrets are never logged or persisted.
 */
export class OidcClient {
  private discoveryCache?: { value: OidcDiscovery; expiresAt: number };
  private jwksCache?: { value: JwkKey[]; expiresAt: number };

  constructor(
    private readonly config: OidcConfig,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly clock: OidcClock = { now: () => Date.now() }
  ) {}

  async discovery(): Promise<OidcDiscovery> {
    const cached = this.discoveryCache;
    if (cached && cached.expiresAt > this.clock.now()) return cached.value;
    const document = await this.fetchJson(
      `${this.config.issuer}/.well-known/openid-configuration`
    );
    const discovery = parseDiscovery(document);
    // OIDC Discovery 1.0 §4.3: the document must describe the issuer it was
    // fetched from. A mismatch means the metadata came from somewhere else, so
    // the endpoints are not trusted for this provider.
    if (
      discovery.issuer.replace(/\/+$/, '') !==
      this.config.issuer.replace(/\/+$/, '')
    ) {
      throw new OidcProviderError(
        'OIDC discovery issuer does not match the configured issuer'
      );
    }
    this.discoveryCache = {
      value: discovery,
      expiresAt: this.clock.now() + DISCOVERY_TTL_MS,
    };
    return discovery;
  }

  async signingKeys(forceRefresh = false): Promise<JwkKey[]> {
    const cached = this.jwksCache;
    if (!forceRefresh && cached && cached.expiresAt > this.clock.now()) {
      return cached.value;
    }
    const discovery = await this.discovery();
    const document = await this.fetchJson(discovery.jwks_uri);
    const keys = parseJwks(document);
    this.jwksCache = {
      value: keys,
      expiresAt: this.clock.now() + DISCOVERY_TTL_MS,
    };
    return keys;
  }

  async exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ idToken: string }> {
    const discovery = await this.discovery();
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: this.config.clientId,
      code_verifier: params.codeVerifier,
    });
    if (this.config.clientSecret) {
      form.set('client_secret', this.config.clientSecret);
    }
    let response: Response;
    try {
      response = await this.fetchImpl(discovery.token_endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new OidcProviderError('Token endpoint request failed');
    }
    if (!response.ok) {
      throw new OidcProviderError(
        'Token endpoint rejected the exchange',
        response.status >= 400 && response.status < 500
          ? 'rejected'
          : 'provider',
        response.status
      );
    }
    const body: unknown = await response.json().catch(() => null);
    const idToken =
      typeof body === 'object' && body !== null
        ? (body as { id_token?: unknown }).id_token
        : undefined;
    if (typeof idToken !== 'string' || idToken.length === 0) {
      throw new OidcProviderError('Token response carried no ID token');
    }
    return { idToken };
  }

  private async fetchJson(url: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new OidcProviderError('OIDC provider is unreachable');
    }
    if (!response.ok) {
      throw new OidcProviderError('OIDC provider document request failed');
    }
    const body: unknown = await response.json().catch(() => null);
    if (body === null) {
      throw new OidcProviderError('OIDC provider returned a non-JSON document');
    }
    return body;
  }
}

function parseDiscovery(document: unknown): OidcDiscovery {
  if (typeof document !== 'object' || document === null) {
    throw new OidcProviderError('Malformed OIDC discovery document');
  }
  const source = document as Record<string, unknown>;
  const issuer = source.issuer;
  const authorization = source.authorization_endpoint;
  const token = source.token_endpoint;
  const jwks = source.jwks_uri;
  if (
    typeof issuer !== 'string' ||
    typeof authorization !== 'string' ||
    typeof token !== 'string' ||
    typeof jwks !== 'string'
  ) {
    throw new OidcProviderError('Incomplete OIDC discovery document');
  }
  return {
    issuer,
    authorization_endpoint: authorization,
    token_endpoint: token,
    jwks_uri: jwks,
    ...(typeof source.end_session_endpoint === 'string'
      ? { end_session_endpoint: source.end_session_endpoint }
      : {}),
    ...(Array.isArray(source.prompt_values_supported)
      ? { prompt_values_supported: source.prompt_values_supported }
      : {}),
  };
}

/**
 * The `prompt` that lets a person use another account. Without one, a provider
 * that remembers the browser signs the same account in again without asking, so
 * somebody who was refused could never get past that. Google documents
 * `select_account` and publishes no list. Keycloak ignores it and lists `login`.
 */
export function accountChooserPrompt(
  discovery: OidcDiscovery
): string | undefined {
  const supported = discovery.prompt_values_supported;
  if (!supported) return 'select_account';
  return ['select_account', 'login'].find(value => supported.includes(value));
}

function parseJwks(document: unknown): JwkKey[] {
  if (typeof document !== 'object' || document === null) {
    throw new OidcProviderError('Malformed OIDC JWKS document');
  }
  const keys = (document as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) {
    throw new OidcProviderError('Malformed OIDC JWKS document');
  }
  const usable = keys.filter(
    (key): key is JwkKey =>
      typeof key === 'object' &&
      key !== null &&
      typeof (key as { kty?: unknown }).kty === 'string' &&
      (key as { use?: unknown }).use !== 'enc'
  );
  if (usable.length === 0) {
    throw new OidcProviderError('OIDC JWKS document has no usable keys');
  }
  return usable;
}

/** Builds the Authorization Code + PKCE (S256) redirect URL. */
export function buildAuthorizationUrl(
  discovery: OidcDiscovery,
  params: {
    clientId: string;
    redirectUri: string;
    scopes: string;
    state: string;
    nonce: string;
    codeChallenge: string;
    prompt?: string;
  }
): string {
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.scopes);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.prompt) url.searchParams.set('prompt', params.prompt);
  return url.toString();
}
