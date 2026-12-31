import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { parseAuthMode, validateAuthConfig } from './auth-config';
import {
  attachPrincipal,
  PUBLIC_KEY,
  TRUSTED_LAN_PRINCIPAL,
} from './request-principal';

const PUBLIC_PATHS = new Set(['/api/health/live', '/api/health/ready']);
const PUBLIC_PREFIXES = ['/api/auth/']; // reserved for BL-49 session routes

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly mode = parseAuthMode(process.env.AUTH_MODE);

  constructor(private readonly reflector: Reflector) {
    // Runs at DI instantiation, i.e. during Nest init on every boot path
    // (main.ts, integration harness, openapi:check), aborting misconfiguration.
    validateAuthConfig();
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ path: string }>();
    const isPublic =
      this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true ||
      PUBLIC_PATHS.has(request.path) ||
      PUBLIC_PREFIXES.some(prefix => request.path.startsWith(prefix));
    if (isPublic) return true;
    if (this.mode === 'enforced') {
      // BL-49 replaces this branch with real session/token resolution.
      // Until then, enforced mode is default-deny for anonymous callers.
      throw new UnauthorizedException();
    }
    attachPrincipal(request, TRUSTED_LAN_PRINCIPAL);
    return true;
  }
}
