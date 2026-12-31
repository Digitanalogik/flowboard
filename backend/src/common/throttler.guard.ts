import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModuleOptions } from '@nestjs/throttler';

const PROBES = new Set(['/api/health/live', '/api/health/ready']);
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function tier(context: ExecutionContext) {
  const { method } = context.switchToHttp().getRequest<{ method: string }>();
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

export function throttleOptions(): ThrottlerModuleOptions {
  const budgets = {
    read: {
      limit: positiveInt('THROTTLE_READ_LIMIT', 300),
      ttl: positiveInt('THROTTLE_READ_TTL_SEC', 60, 1000),
    },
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
