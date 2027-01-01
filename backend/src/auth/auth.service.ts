import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  parseAuthMode,
  parseOidcConfig,
  parseSessionConfig,
  type OidcConfig,
  type SessionConfig,
} from './auth-config';
import type { SessionPrincipalDto, SessionResponseDto } from './auth.dto';
import {
  clearCookie,
  isSecureRequest,
  parseCookies,
  serializeCookie,
} from './cookies';
import { randomToken } from './crypto-utils';
import {
  IdTokenError,
  validateIdTokenClaims,
  verifyIdTokenSignature,
} from './jwt';
import {
  accountChooserPrompt,
  buildAuthorizationUrl,
  OidcClient,
  OidcProviderError,
} from './oidc-client';
import { createPkcePair } from './pkce';
import {
  TRUSTED_LAN_PRINCIPAL,
  type RequestPrincipal,
} from './request-principal';
import { DEFAULT_RETURN_TO, validateReturnTo } from './return-to';
import { mapRoles, unmappedReason } from './roles';
import { InMemorySessionStore } from './session-store';

export const DEFAULT_WORKSPACE_ID = 'default';

export interface AuthRequestLike {
  secure?: boolean;
  headers?: { cookie?: string };
}

export interface RedirectResult {
  location: string;
  setCookies: string[];
}

const TX_COOKIE_MAX_AGE_SECONDS = 10 * 60;

/** The only `prompt` a caller may ask for. */
export const ACCOUNT_CHOOSER_PROMPT = 'select_account';

@Injectable()
export class AuthService {
  private readonly clients = new Map<string, OidcClient>();
  private readonly logger = new Logger(AuthService.name);

  constructor(private readonly sessions: InMemorySessionStore) {}

  sessionInfo(request: AuthRequestLike): SessionResponseDto {
    const mode = parseAuthMode(process.env.AUTH_MODE);
    if (mode !== 'enforced') {
      return {
        authenticated: true,
        mode,
        principal: toPrincipalDto(TRUSTED_LAN_PRINCIPAL),
      };
    }
    const session = this.currentSession(request);
    if (!session) return { authenticated: false, mode, principal: null };
    return {
      authenticated: true,
      mode,
      principal: {
        actorId: session.actorId,
        actorType: session.actorType,
        roles: session.roles,
        scopes: session.scopes,
        workspaceId: session.workspaceId,
        ...(session.email === undefined ? {} : { email: session.email }),
      },
    };
  }

  /** Starts the Authorization Code + PKCE handshake (302 to the provider). */
  async beginLogin(
    request: AuthRequestLike,
    returnToRaw: string | undefined,
    prompt?: string
  ): Promise<RedirectResult> {
    const returnTo = validateReturnTo(returnToRaw);
    if (prompt !== undefined && prompt !== ACCOUNT_CHOOSER_PROMPT) {
      throw new BadRequestException('Invalid prompt');
    }
    if (parseAuthMode(process.env.AUTH_MODE) !== 'enforced') {
      return { location: returnTo, setCookies: [] };
    }
    const sessionConfig = parseSessionConfig();
    const config = this.oidcConfig();
    const client = this.client(config);
    let discovery;
    try {
      discovery = await client.discovery();
    } catch (error) {
      if (error instanceof OidcProviderError) {
        throw new ServiceUnavailableException('Sign-in is not available');
      }
      throw error;
    }
    const { verifier, challenge } = createPkcePair();
    const state = randomToken(32);
    const nonce = randomToken(32);
    const browserToken = this.sessions.startAuthorization({
      state,
      nonce,
      codeVerifier: verifier,
      redirectUri: config.redirectUri,
      returnTo,
    });
    const location = buildAuthorizationUrl(discovery, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scopes: config.scopes,
      state,
      nonce,
      codeChallenge: challenge,
      prompt: prompt && accountChooserPrompt(discovery),
    });
    return {
      location,
      setCookies: [
        serializeCookie(sessionConfig.txCookieName, browserToken, {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/api/auth',
          maxAgeSeconds: TX_COOKIE_MAX_AGE_SECONDS,
          secure: isSecureRequest(request, sessionConfig.forceSecure),
        }),
      ],
    };
  }

  /** Completes the handshake, validates the ID token, and mints a session. */
  async completeLogin(params: {
    request: AuthRequestLike;
    code?: string;
    state?: string;
    error?: string;
  }): Promise<RedirectResult> {
    if (params.error !== undefined) {
      return this.abortLogin(params);
    }
    if (!params.code || !params.state) {
      throw this.loginFailure('callback_parameters_missing');
    }
    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(params.request.headers?.cookie);
    const pending = this.sessions.consumeAuthorization(
      params.state,
      cookies[sessionConfig.txCookieName]
    );
    if (!pending) {
      throw this.loginFailure('state_invalid_or_replayed');
    }
    const config = this.oidcConfig();
    const client = this.client(config);
    try {
      const { idToken } = await client.exchangeCode({
        code: params.code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
      });
      const signed = await this.verifyToken(client, idToken);
      const claims = validateIdTokenClaims(signed, {
        issuer: config.issuer,
        clientId: config.clientId,
        nonce: pending.nonce,
      });
      const roles = mapRoles({ claims, config });
      if (!roles) {
        this.logger.warn(
          `auth.login_denied reason=${unmappedReason({ claims, config })}`
        );
        // The provider has just said that this identity has no access, so its
        // sessions from before end as well. Another account that is signed in
        // in this browser keeps its session.
        this.sessions.deleteSessionsOf(claims.sub);
        return this.returnToApp(
          params.request,
          pending.returnTo,
          SIGN_IN_DENIED
        );
      }
      const sessionId = this.sessions.createSession({
        actorId: claims.sub,
        actorType: 'human',
        roles,
        scopes: [],
        workspaceId: DEFAULT_WORKSPACE_ID,
        ...(typeof claims.email === 'string' && claims.email.length > 0
          ? { email: claims.email }
          : {}),
        ttlSeconds: sessionConfig.ttlSeconds,
      });
      const session = this.sessions.getSession(sessionId);
      if (!session) throw this.loginFailure('session_not_persisted');
      // Signing in again revokes the session the browser arrived with, so an
      // abandoned tab (or a second account on a shared machine) cannot keep an
      // older session alive behind the new one. This runs only after the new
      // session exists: a failed re-login must not cost the user the session
      // they already had.
      const previousSessionId = cookies[sessionConfig.cookieName];
      if (previousSessionId && previousSessionId !== sessionId) {
        this.sessions.deleteSession(previousSessionId);
      }
      const secure = isSecureRequest(params.request, sessionConfig.forceSecure);
      const base = {
        sameSite: 'Lax' as const,
        path: '/',
        maxAgeSeconds: sessionConfig.ttlSeconds,
        secure,
      };
      return {
        location: pending.returnTo,
        setCookies: [
          serializeCookie(sessionConfig.cookieName, sessionId, {
            ...base,
            httpOnly: true,
          }),
          serializeCookie(sessionConfig.csrfCookieName, session.csrfToken, {
            ...base,
            httpOnly: false,
          }),
          clearCookie(sessionConfig.txCookieName, {
            httpOnly: true,
            path: '/api/auth',
            sameSite: 'Lax',
            secure,
          }),
        ],
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      if (error instanceof IdTokenError) {
        throw this.loginFailure(`id_token_rejected: ${error.message}`);
      }
      if (error instanceof OidcProviderError) {
        // A 4xx from the token endpoint (replayed, expired or PKCE-mismatched
        // code, or a wrong client secret) is a failed sign-in; an unreachable
        // or broken provider is an outage, not the user's fault.
        const status =
          error.status === undefined ? '' : ` status=${error.status}`;
        return error.kind === 'rejected'
          ? this.rejectLoginFailure(`provider_rejected${status}`)
          : this.rejectLoginServiceUnavailable(`provider_outage${status}`);
      }
      throw this.loginFailure('unexpected_error');
    }
  }

  /**
   * The provider sent the browser back with `error` (the user pressed Cancel,
   * consent was refused, …). Returning a JSON 401 page to a person is a dead
   * end, so the browser goes back to the SPA with a marker the UI turns into a
   * message, and the exhausted login transaction is cleared.
   */
  private abortLogin(params: {
    request: AuthRequestLike;
    state?: string;
    error?: string;
  }): RedirectResult {
    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(params.request.headers?.cookie);
    const pending = params.state
      ? this.sessions.consumeAuthorization(
          params.state,
          cookies[sessionConfig.txCookieName]
        )
      : undefined;
    this.logger.warn(
      `auth.login_aborted reason=provider_error error=${sanitizeReason(params.error)}`
    );
    // `access_denied` is the user pressing "No" at the provider; anything else
    // (`invalid_request`, `server_error`, a misconfigured client, …) is a
    // failure the user cannot fix by trying again later, and is not "cancelled".
    const outcome =
      params.error === 'access_denied' ? SIGN_IN_CANCELLED : SIGN_IN_FAILED;
    return this.returnToApp(
      params.request,
      pending?.returnTo ?? DEFAULT_RETURN_TO,
      outcome
    );
  }

  /** Ends the login transaction and lets the SPA explain the outcome. */
  private returnToApp(
    request: AuthRequestLike,
    returnTo: string,
    outcome: SignInOutcome
  ): RedirectResult {
    const sessionConfig = parseSessionConfig();
    return {
      location: signInMarkerLocation(returnTo, outcome),
      setCookies: [
        clearCookie(sessionConfig.txCookieName, {
          httpOnly: true,
          path: '/api/auth',
          sameSite: 'Lax',
          secure: isSecureRequest(request, sessionConfig.forceSecure),
        }),
      ],
    };
  }

  /**
   * Logs a sanitized reason before answering `401`. Ops need to tell a wrong
   * client secret or an unreachable JWKS apart from a user error, while the
   * response body stays a generic message that never reveals which check
   * failed. Tokens, codes and secrets are never logged.
   */
  private loginFailure(reason: string): UnauthorizedException {
    this.logger.warn(`auth.login_failed reason=${reason}`);
    return new UnauthorizedException('Sign-in failed');
  }

  private rejectLoginFailure(reason: string): never {
    this.logger.warn(`auth.login_failed reason=${reason}`);
    throw new UnauthorizedException('Sign-in failed');
  }

  private rejectLoginServiceUnavailable(reason: string): never {
    this.logger.warn(`auth.login_unavailable reason=${reason}`);
    throw new ServiceUnavailableException('Sign-in is not available');
  }

  /** Invalidates the session and clears the session and CSRF cookies. */
  logout(request: AuthRequestLike): { setCookies: string[] } {
    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(request.headers?.cookie);
    const sessionId = cookies[sessionConfig.cookieName];
    if (sessionId) this.sessions.deleteSession(sessionId);
    const secure = isSecureRequest(request, sessionConfig.forceSecure);
    return {
      setCookies: [
        clearCookie(sessionConfig.cookieName, {
          httpOnly: true,
          path: '/',
          sameSite: 'Lax',
          secure,
        }),
        clearCookie(sessionConfig.csrfCookieName, {
          httpOnly: false,
          path: '/',
          sameSite: 'Lax',
          secure,
        }),
      ],
    };
  }

  sessionConfig(): SessionConfig {
    return parseSessionConfig();
  }

  private currentSession(request: AuthRequestLike) {
    const sessionConfig = parseSessionConfig();
    const sessionId = parseCookies(request.headers?.cookie)[
      sessionConfig.cookieName
    ];
    return sessionId ? this.sessions.getSession(sessionId) : undefined;
  }

  private async verifyToken(
    client: OidcClient,
    idToken: string
  ): Promise<Record<string, unknown>> {
    const keys = await client.signingKeys();
    try {
      return verifyIdTokenSignature(idToken, keys).payload;
    } catch (error) {
      if (!(error instanceof IdTokenError)) throw error;
      // A rotated key shows up as an unknown `kid`; refresh the JWKS once.
      const refreshed = await client.signingKeys(true);
      return verifyIdTokenSignature(idToken, refreshed).payload;
    }
  }

  private oidcConfig(): OidcConfig {
    const config = parseOidcConfig();
    if (!config) {
      throw new ServiceUnavailableException('Sign-in is not configured');
    }
    return config;
  }

  private client(config: OidcConfig): OidcClient {
    const key = `${config.issuer}|${config.clientId}|${config.redirectUri}`;
    let client = this.clients.get(key);
    if (!client) {
      client = new OidcClient(config);
      this.clients.set(key, client);
    }
    return client;
  }
}

function toPrincipalDto(principal: RequestPrincipal): SessionPrincipalDto {
  return {
    actorId: principal.actorId,
    actorType: principal.actorType,
    roles: principal.roles,
    scopes: principal.scopes,
    workspaceId: principal.workspaceId,
    ...(principal.email === undefined ? {} : { email: principal.email }),
  };
}

/** Query parameter the SPA reads to explain a sign-in without a session. */
export const SIGN_IN_MARKER = 'signin';
export const SIGN_IN_CANCELLED = 'cancelled';
export const SIGN_IN_DENIED = 'denied';
export const SIGN_IN_FAILED = 'failed';
type SignInOutcome =
  typeof SIGN_IN_CANCELLED | typeof SIGN_IN_DENIED | typeof SIGN_IN_FAILED;

/**
 * Adds the marker to a validated same-origin path. The path is
 * re-normalised here (never trusted as-is) so this helper cannot turn
 * `/.//evil.example` into the protocol-relative `//evil.example`, and the
 * marker value is a closed set of literals.
 */
function signInMarkerLocation(
  returnTo: string,
  outcome: SignInOutcome
): string {
  const url = new URL(validateReturnTo(returnTo), 'http://flowboard.invalid');
  url.searchParams.set(SIGN_IN_MARKER, outcome);
  const location = `${url.pathname}${url.search}`;
  if (!location.startsWith('/') || location.startsWith('//')) {
    throw new BadRequestException('Invalid returnTo');
  }
  return location;
}

/** `error` values come from the query string: keep them log-safe and short. */
function sanitizeReason(value: string | undefined): string {
  if (value === undefined) return 'unknown';
  const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
  return cleaned === '' ? 'unknown' : cleaned;
}
