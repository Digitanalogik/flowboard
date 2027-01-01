import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModuleOptions } from '@nestjs/throttler';

const PROBES = new Set(['/api/health/live', '/api/health/ready']);
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const AUTH_PREFIX = '/api/auth/';
/** The session probe runs on every page load and is not a sign-in attempt. */
const AUTH_SESSION_PATH = '/api/auth/session';

function tier(context: ExecutionContext) {
  const { method, path } = context
    .switchToHttp()
    .getRequest<{ method: string; path?: string }>();
  // Express routing is case-insensitive, so the tier comparison must be too —
  // `/api/AUTH/login` reaches the same handler and must hit the same budget.
  const normalized = (path ?? '').toLowerCase();
  // BL-49: the sign-in handshake, the callback and logout carry their own
  // tighter budget so a credential-stuffing burst cannot exhaust the read or
  // write allowance of the board for everyone behind the same NAT address.
  // `GET /api/auth/session` is excluded: the SPA calls it on every page load,
  // so counting it would make 30 refreshes lock a whole office out of sign-in.
  if (normalized.startsWith(AUTH_PREFIX) && normalized !== AUTH_SESSION_PATH) {
    return 'auth';
  }
  return READ_METHODS.has(method) ? 'read' : 'write';
}

function positiveInt(key: string, fallback: number, scale = 1) {
  const value = process.env[key] ?? String(fallback);
  const scaled = Number(value) * scale;
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(scaled) || scaled < 1) {
    throw new Error(`${key} must be a positive integer in range`);
  }
  return scaled;
}

/**
 * The read-tier budget resolved from the environment. `configureApp` reuses it
 * for the Swagger/OpenAPI routes, which bypass the Nest `IpThrottlerGuard`, so
 * documentation requests share the same per-client read allowance.
 */
export function readTierBudget(): { limit: number; ttl: number } {
  return {
    limit: positiveInt('THROTTLE_READ_LIMIT', 300),
    ttl: positiveInt('THROTTLE_READ_TTL_SEC', 60, 1000),
  };
}

export function throttleOptions(): ThrottlerModuleOptions {
  const budgets = {
    auth: {
      limit: positiveInt('THROTTLE_AUTH_LIMIT', 30),
      ttl: positiveInt('THROTTLE_AUTH_TTL_SEC', 60, 1000),
    },
    read: readTierBudget(),
    write: {
      limit: positiveInt('THROTTLE_WRITE_LIMIT', 120),
      ttl: positiveInt('THROTTLE_WRITE_TTL_SEC', 60, 1000),
    },
  };
  return {
    errorMessage: 'Too Many Requests',
    throttlers: [
      {
        limit: context => budgets[tier(context)].limit,
        ttl: context => budgets[tier(context)].ttl,
      },
    ],
  };
}

@Injectable()
export class IpThrottlerGuard extends ThrottlerGuard {
  protected override async shouldSkip(context: ExecutionContext) {
    const { path } = context.switchToHttp().getRequest<{ path: string }>();
    return PROBES.has(path);
  }

  protected override async getTracker(req: { ip: string }) {
    return req.ip;
  }

  // The library default splits counters by controller and handler.
  protected override generateKey(context: ExecutionContext, ip: string) {
    return `${tier(context)}:${ip}`;
  }
}
