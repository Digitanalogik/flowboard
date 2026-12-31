import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  runWithRequestContext,
  type RequestContext,
  type RequestContextCarrier,
} from './request-context';
import {
  REQUEST_ID_HEADER,
  buildRequestLogEntry,
  emitRequestLog,
  resolveRequestId,
  sanitizeMethod,
  sanitizePath,
} from './structured-logger';

export type ObservableRequest = IncomingMessage &
  RequestContextCarrier & {
    path?: string;
    originalUrl?: string;
  };

export type ObservableResponse = ServerResponse;

export type NextFunction = (error?: unknown) => void;

const CLIENT_CLOSED_REQUEST_STATUS = 499;

/**
 * BL-24 request correlation and access logging:
 * - Reuses a valid inbound `X-Request-Id` or generates a UUID, and echoes it
 *   on the response so failed requests are traceable end-to-end.
 * - Emits exactly one single-line JSON access log per request on response
 *   `finish` (or `close` for aborted connections). Only metadata is logged;
 *   headers, query strings, and request bodies are never read into the record.
 * - Runs the downstream chain inside an `AsyncLocalStorage` context so the
 *   reserved `actorId` and sanitized `errorCode` can be enriched in-flight.
 */
export function requestIdMiddleware(
  req: ObservableRequest,
  res: ObservableResponse,
  next: NextFunction
): void {
  const requestId = resolveRequestId(req.headers['x-request-id']);
  res.setHeader(REQUEST_ID_HEADER, requestId);

  const context: RequestContext = { requestId };
  req.requestContext = context;

  const startedAt = process.hrtime.bigint();
  let logged = false;

  const logRequest = (): void => {
    if (logged) {
      return;
    }
    logged = true;
    // Detach both listeners so an aborted connection does not keep the
    // surviving listener attached until the response is garbage collected.
    res.off('finish', logRequest);
    res.off('close', logRequest);
    const completed = res.writableEnded;
    const status = completed ? res.statusCode : CLIENT_CLOSED_REQUEST_STATUS;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    emitRequestLog(
      buildRequestLogEntry({
        requestId,
        method: sanitizeMethod(req.method),
        // `originalUrl` keeps the `/api` prefix that Express strips from
        // `req.path` while a nested router handles the request.
        path: sanitizePath(req.originalUrl ?? req.path ?? req.url),
        status,
        durationMs: Math.round(durationMs * 1000) / 1000,
        // An aborted connection always resolves to CLIENT_CLOSED_REQUEST, even
        // if an interceptor annotated an error before the socket closed.
        errorCode: completed ? (context.errorCode ?? null) : null,
        actorId: context.actorId ?? null,
      })
    );
  };

  res.once('finish', logRequest);
  res.once('close', logRequest);

  runWithRequestContext(context, () => {
    next();
  });
}
