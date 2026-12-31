import {
  Injectable,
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
  buildAuthorizationUrl,
  OidcClient,
  OidcProviderError,
} from './oidc-client';
import { createPkcePair } from './pkce';
import {
  TRUSTED_LAN_PRINCIPAL,
  type RequestPrincipal,
} from './request-principal';
import { validateReturnTo } from './return-to';
import { mapRoles } from './roles';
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

@Injectable()
export class AuthService {
  private readonly clients = new Map<string, OidcClient>();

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
    returnToRaw: string | undefined
  ): Promise<RedirectResult> {
    const returnTo = validateReturnTo(returnToRaw);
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
    if (params.error !== undefined || !params.code || !params.state) {
      throw new UnauthorizedException('Sign-in failed');
    }
    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(params.request.headers?.cookie);
    const pending = this.sessions.consumeAuthorization(
      params.state,
      cookies[sessionConfig.txCookieName]
    );
    if (!pending) {
      throw new UnauthorizedException('Sign-in failed');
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
      const sessionId = this.sessions.createSession({
        actorId: claims.sub,
        actorType: 'human',
        roles: mapRoles({ claims, config }),
        scopes: [],
        workspaceId: DEFAULT_WORKSPACE_ID,
        ...(typeof claims.email === 'string' && claims.email.length > 0
          ? { email: claims.email }
          : {}),
        ttlSeconds: sessionConfig.ttlSeconds,
      });
      const session = this.sessions.getSession(sessionId);
      if (!session) throw new UnauthorizedException('Sign-in failed');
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
      if (error instanceof OidcProviderError) {
        // A 4xx from the token endpoint (replayed, expired or PKCE-mismatched
        // code) is a failed sign-in; an unreachable or broken provider is an
        // outage, not the user's fault.
        throw error.kind === 'rejected'
          ? new UnauthorizedException('Sign-in failed')
          : new ServiceUnavailableException('Sign-in is not available');
      }
      throw new UnauthorizedException('Sign-in failed');
    }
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
