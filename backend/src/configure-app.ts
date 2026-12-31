import { isIP } from 'node:net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { parseAuthMode, parseSessionConfig } from './auth/auth-config';
import { parseCookies } from './auth/cookies';
import {
  attachPrincipal,
  type RequestPrincipal,
} from './auth/request-principal';
import { InMemorySessionStore } from './auth/session-store';
import { requestIdMiddleware } from './common/request-id.middleware';
import { RequestErrorCodeInterceptor } from './common/request-error-code.interceptor';
import { setRequestActorId } from './common/request-context';
import { REQUEST_ID_HEADER } from './common/structured-logger';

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
  headers?: Record<string, string | string[] | undefined>;
}

interface DocsGateResponse {
  status(code: number): DocsGateResponse;
  json(body: unknown): void;
}

type DocsGateNext = (error?: unknown) => void;

/**
 * BL-53: `SwaggerModule.setup` registers its routes directly on the HTTP
 * adapter, so the Nest `AuthGuard` never sees them. Under `AUTH_MODE=enforced`
 * this middleware requires the same session cookie the guard accepts before
 * serving the Swagger UI, its assets or the raw OpenAPI documents, and attaches
 * the resolved principal to the request for logging consistency. The
 * `disabled_trusted_lan` mode keeps documentation anonymous for local use.
 */
function createSwaggerDocsGate(sessions: InMemorySessionStore) {
  return (
    request: DocsGateRequest,
    response: DocsGateResponse,
    next: DocsGateNext
  ): void => {
    if (!isSwaggerDocsPath(request.path)) {
      next();
      return;
    }
    const sessionConfig = parseSessionConfig();
    const cookies = parseCookies(request.headers?.cookie as string | undefined);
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
    next();
  };
}

export function configureApp(app: INestApplication) {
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
  // Mirror the Nginx edge bound (frontend/nginx.conf client_max_body_size
  // 256k) so proxied and direct requests share one JSON limit (BL-06). This
  // runs before init(), so Nest skips its default 100kb JSON parser.
  app.getHttpAdapter().useBodyParser?.('json', false, { limit: '256kb' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );

  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: false,
    // BL-24: let cross-origin consumers correlate responses with server logs.
    exposedHeaders: [REQUEST_ID_HEADER],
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
    // BL-53: the Swagger routes bypass the Nest router, so gate them in front
    // of the routes whenever enforced auth is active. The InMemorySessionStore
    // is resolved eagerly so a missing provider fails the boot closed.
    if (parseAuthMode(process.env.AUTH_MODE) === 'enforced') {
      app.use(
        createSwaggerDocsGate(app.get(InMemorySessionStore, { strict: false }))
      );
    }
    SwaggerModule.setup('api/docs', app, document);
  }
}
