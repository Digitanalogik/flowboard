import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { setRequestActorId } from '../common/request-context';
import {
  parseAuthMode,
  parseSessionConfig,
  validateAuthConfig,
} from './auth-config';
import { parseCookies } from './cookies';
import { verifyCsrfToken } from './csrf';
import {
  attachPrincipal,
  PUBLIC_KEY,
  TRUSTED_LAN_PRINCIPAL,
  type RequestPrincipal,
} from './request-principal';
import { hasRole } from './roles';
import { InMemorySessionStore } from './session-store';

/** Probes plus the explicit OIDC handshake endpoints stay anonymous. */
const PUBLIC_PATHS = new Set([
  '/api/health/live',
  '/api/health/ready',
  '/api/auth/login',
  '/api/auth/callback',
  '/api/auth/session',
]);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const AUTH_ROUTE_PREFIX = '/api/auth/';

interface GuardRequest {
  path?: string;
  method?: string;
  secure?: boolean;
  headers?: Record<string, string | string[] | undefined>;
}

function normalizePath(path: string | undefined): string {
  const value = path ?? '';
  return value.length > 1 ? value.replace(/\/+$/, '') : value;
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly mode = parseAuthMode(process.env.AUTH_MODE);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: InMemorySessionStore
  ) {
    // Runs at DI instantiation, i.e. during Nest init on every boot path
    // (main.ts, integration harness, openapi:check), aborting misconfiguration.
    validateAuthConfig();
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<GuardRequest>();
    const path = normalizePath(request.path);
    const isPublic =
      this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true || PUBLIC_PATHS.has(path);
    if (isPublic) return true;

    if (this.mode !== 'enforced') {
      attachPrincipal(request, TRUSTED_LAN_PRINCIPAL);
      setRequestActorId(TRUSTED_LAN_PRINCIPAL.actorId);
      return true;
    }

    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(request.headers?.cookie as string | undefined);
    const sessionId = cookies[sessionConfig.cookieName];
    const session = sessionId ? this.sessions.getSession(sessionId) : undefined;
    if (!session) throw new UnauthorizedException('Authentication required');

    const principal: RequestPrincipal = {
      actorId: session.actorId,
      actorType: session.actorType,
      roles: session.roles,
      scopes: session.scopes,
      workspaceId: session.workspaceId,
      ...(session.email === undefined ? {} : { email: session.email }),
    };
    attachPrincipal(request, principal);
    // BL-24: authenticated traffic carries the actor in the http_request log.
    setRequestActorId(principal.actorId);

    const method = (request.method ?? 'GET').toUpperCase();
    if (MUTATING_METHODS.has(method)) {
      // Cookie-authenticated state changes require the session-bound CSRF
      // token; a cross-site form post cannot supply it.
      if (!verifyCsrfToken(request, session)) {
        throw new ForbiddenException('Forbidden');
      }
      // RBAC: `viewer` is read-only. Signing out stays available to viewers.
      if (
        !path.startsWith(AUTH_ROUTE_PREFIX) &&
        !hasRole(principal.roles, 'member')
      ) {
        throw new ForbiddenException('Forbidden');
      }
    }
    return true;
  }
}
