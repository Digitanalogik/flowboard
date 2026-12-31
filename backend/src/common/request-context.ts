import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request observability context (BL-24). The same mutable object travels
 * with the request through `AsyncLocalStorage`, so the access-log emitter and
 * any future auth guard/logging seam can enrich it without threading values
 * through every service call.
 */
export interface RequestContext {
  requestId: string;
  /** Reserved for BL-27 `RequestPrincipal`; stays undefined until auth lands. */
  actorId?: string;
  /** Sanitized error code captured by the error-code interceptor. */
  errorCode?: string;
}

/** Request-like object carrying the context reference for non-ALS callers. */
export interface RequestContextCarrier {
  requestContext?: RequestContext;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(
  context: RequestContext,
  callback: () => T
): T {
  return storage.run(context, callback);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Records the authenticated principal once BL-27 lands. Mutating the stored
 * context makes the actor visible to the access log without extra plumbing;
 * calls outside a request scope are a safe no-op.
 */
export function setRequestActorId(actorId: string): void {
  const context = storage.getStore();
  if (context) {
    context.actorId = actorId;
  }
}
