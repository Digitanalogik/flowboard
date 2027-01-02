import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerStorage } from '@nestjs/throttler';
import helmet from 'helmet';
import { parseAuthMode, parseSessionConfig } from './auth/auth-config';
import { parseCookies } from './auth/cookies';
import { BOARD_REVISION_HEADER } from './board/board.controller';
import {
  attachPrincipal,
  type RequestPrincipal,
} from './auth/request-principal';
import { hasRole } from './auth/roles';
import { InMemorySessionStore } from './auth/session-store';
import { requestIdMiddleware } from './common/request-id.middleware';
import { RequestErrorCodeInterceptor } from './common/request-error-code.interceptor';
import {
  createRequestOriginCheck,
  parseAllowedOrigins,
} from './common/request-origin';
import { setRequestActorId } from './common/request-context';
import { REQUEST_ID_HEADER } from './common/structured-logger';
import { readTierBudget } from './common/throttler.guard';

export function parseTrustProxy(raw?: string): false | number | string[] {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (/^[0-9]+$/.test(raw) && Number.isSafeInteger(Number(raw))) {
    return Number(raw);
  }

  const proxies = raw.split(',').map(value => value.trim());
  for (const proxy of proxies) {
    const [address, prefix, extra] = proxy.split('/');
    const family = isIP(address);
    // Express proxy-addr rejects /0. Never accept a trust-all network.
    if (
      !family ||
      address.includes('%') ||
      extra !== undefined ||
      (prefix !== undefined &&
        (!/^[0-9]+$/.test(prefix) ||
          Number(prefix) < 1 ||
          Number(prefix) > (family === 4 ? 32 : 128)))
    ) {
      throw new Error(
        `Invalid TRUST_PROXY ${JSON.stringify(raw)}: expected false, a hop count or IP/CIDR list`
      );
    }
  }
  return proxies;
}

/** UI root plus the raw OpenAPI document routes `SwaggerModule.setup` mounts. */
const SWAGGER_DOCUMENT_PATHS = new Set([
  '/api/docs',
  '/api/docs-json',
  '/api/docs-yaml',
]);

/**
 * Matches every route `SwaggerModule.setup('api/docs', ...)` registers: the UI
 * (`/api/docs`, `/api/docs/`), its assets (`/api/docs/*`) and the raw documents
 * (`/api/docs-json`, `/api/docs-yaml`). Express routing is case-insensitive, so
 * the comparison is too.
 */
export function isSwaggerDocsPath(rawPath: string | undefined): boolean {
  const path = (rawPath ?? '').toLowerCase();
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return (
    SWAGGER_DOCUMENT_PATHS.has(trimmed) || trimmed.startsWith('/api/docs/')
  );
}

interface DocsGateRequest {
  path?: string;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface DocsGateResponse {
  status(code: number): DocsGateResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string | number): void;
}

type DocsGateNext = (error?: unknown) => void;

const READ_TIER_NAME = 'default';

/**
 * BL-53: `SwaggerModule.setup` registers its routes directly on the HTTP
 * adapter, so neither the Nest `IpThrottlerGuard` nor the `AuthGuard` sees
 * them. This middleware runs ahead of those routes and:
 * - counts every documentation request against the same per-client-IP read
 *   budget (`read:<ip>`) the global throttler uses, answering `429` with
 *   `Retry-After` once it is spent;
 * - when enforced auth is active (`sessions` is set), requires the same
 *   session cookie the `AuthGuard` accepts before serving the Swagger UI, its
 *   assets or the raw OpenAPI documents, answering `401` anonymously and
 *   attaching the resolved principal for logging consistency.
 * `disabled_trusted_lan` passes `sessions: undefined` and keeps documentation
 * anonymous for local use.
 */
function createSwaggerDocsGate(
  sessions: InMemorySessionStore | undefined,
  storage: ThrottlerStorage
) {
  // Resolved once at boot, like `throttleOptions()`, so the docs budget can
  // never drift from the throttler guard's read-tier limit.
  const budget = readTierBudget();
  return async (
    request: DocsGateRequest,
    response: DocsGateResponse,
    next: DocsGateNext
  ): Promise<void> => {
    if (!isSwaggerDocsPath(request.path)) {
      next();
      return;
    }
    try {
      // Mirrors `IpThrottlerGuard`'s `generateKey` output for a GET request:
      // the docs routes share the `read:<ip>` counter with the REST API.
      const key = `read:${request.ip ?? ''}`;
      const record = await storage.increment(
        key,
        budget.ttl,
        budget.limit,
        budget.ttl,
        READ_TIER_NAME
      );
      if (record.isBlocked) {
        response.setHeader('Retry-After', record.timeToBlockExpire);
        response.status(429).json({
          statusCode: 429,
          message: 'Too Many Requests',
        });
        return;
      }
      response.setHeader('X-RateLimit-Limit', budget.limit);
      response.setHeader(
        'X-RateLimit-Remaining',
        Math.max(0, budget.limit - record.totalHits)
      );
      response.setHeader('X-RateLimit-Reset', record.timeToExpire);

      if (sessions) {
        const sessionConfig = parseSessionConfig();
        const cookies = parseCookies(
          request.headers?.cookie as string | undefined
        );
        const sessionId = cookies[sessionConfig.cookieName];
        const session = sessionId ? sessions.getSession(sessionId) : undefined;
        if (!session) {
          response.status(401).json({
            statusCode: 401,
            message: 'Authentication required',
            error: 'Unauthorized',
          });
          return;
        }
        const principal: RequestPrincipal = {
          actorId: session.actorId,
          actorType: session.actorType,
          roles: session.roles,
          scopes: session.scopes,
          workspaceId: session.workspaceId,
          ...(session.email === undefined ? {} : { email: session.email }),
        };
        attachPrincipal(request, principal);
        setRequestActorId(principal.actorId);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

const BOARD_IMPORT_PATH = '/api/board/import';

/**
 * Recognises the one request that may carry a whole board. The parser runs
 * before the guards, so with sign-in on it looks for an admin session itself.
 * Nobody else can make the server read a large body.
 */
function createBoardImportCheck(sessions: InMemorySessionStore | undefined) {
  return (request: IncomingMessage): boolean => {
    const path = (request.url ?? '').split('?')[0];
    if (request.method !== 'POST' || path !== BOARD_IMPORT_PATH) return false;
    if (!sessions) return true;
    const sessionId = parseCookies(request.headers.cookie)[
      parseSessionConfig().cookieName
    ];
    const session = sessionId ? sessions.getSession(sessionId) : undefined;
    return hasRole(session?.roles ?? [], 'admin');
  };
}

export function configureApp(app: INestApplication) {
  const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGINS);
  const sessions =
    parseAuthMode(process.env.AUTH_MODE) === 'enforced'
      ? app.get(InMemorySessionStore, { strict: false })
      : undefined;
  app
    .getHttpAdapter()
    .getInstance()
    .set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  // BL-24: correlate and log every request before the rest of the middleware
  // chain so even early failures share one X-Request-Id and access-log record.
  app.use(requestIdMiddleware);
  app.useGlobalInterceptors(new RequestErrorCodeInterceptor());
  app.setGlobalPrefix('api');
  app.use(helmet());
  // Ahead of the parsers, the router and the API docs, so nothing skips it.
  app.use(createRequestOriginCheck(allowedOrigins));
  // Mirror the Nginx edge bound (frontend/nginx.conf client_max_body_size
  // 256k) so proxied and direct requests share one JSON limit (BL-06). This
  // runs before init(), so Nest skips its default 100kb JSON parser.
  // A whole board is larger, so its import has a limit of its own. Nginx has
  // the same two limits.
  app.getHttpAdapter().useBodyParser?.('json', false, {
    limit: '10mb',
    type: createBoardImportCheck(sessions),
  });
  app.getHttpAdapter().useBodyParser?.('json', false, { limit: '256kb' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );

  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: false,
    // BL-24: let cross-origin consumers correlate responses with server logs.
    exposedHeaders: [REQUEST_ID_HEADER, BOARD_REVISION_HEADER],
  });

  // BL-13 / AUD-13: keep the OpenAPI surface off in production unless an
  // operator explicitly opts in, so /api/docs and /api/docs-json return 404
  // in the default production posture. Outside production the documentation
  // stays enabled unconditionally.
  const swaggerEnabled =
    process.env.NODE_ENV !== 'production' ||
    process.env.ENABLE_SWAGGER === 'true';
  if (swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Flowboard API')
        .setDescription('Kanban work management REST API')
        .setVersion('1.0')
        .setOpenAPIVersion('3.1.0')
        .build()
    );
    // BL-53: the Swagger routes bypass the Nest router, so install the shared
    // read-budget counter and (under enforced auth) the session gate ahead of
    // them. Both providers are resolved eagerly so a missing one fails the
    // boot closed instead of silently serving ungated documentation.
    const storage = app.get(ThrottlerStorage, { strict: false });
    app.use(createSwaggerDocsGate(sessions, storage));
    SwaggerModule.setup('api/docs', app, document);
  }
}
