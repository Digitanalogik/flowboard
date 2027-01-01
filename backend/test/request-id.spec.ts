import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import {
  Body,
  Controller,
  Get,
  INestApplication,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_FILTER } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { IsString } from 'class-validator';
import { QueryFailedError } from 'typeorm';
import { configureApp } from '../src/configure-app';
import { DatabaseExceptionFilter } from '../src/common';
import {
  getRequestContext,
  setRequestActorId,
} from '../src/common/request-context';
import { requestIdMiddleware } from '../src/common/request-id.middleware';
import type {
  ObservableRequest,
  ObservableResponse,
} from '../src/common/request-id.middleware';
import {
  REQUEST_ID_HEADER,
  setStructuredLogSink,
} from '../src/common/structured-logger';
import type { RequestLogEntry } from '../src/common/structured-logger';

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class ProbeDto {
  @IsString()
  name!: string;
}

@Controller('probe')
class ProbeController {
  @Get('ok')
  ok(): { ok: boolean } {
    return { ok: true };
  }

  @Get('missing')
  missing(): { ok: boolean } {
    throw new NotFoundException('probe-missing-secret');
  }

  @Get('boom')
  boom(): { ok: boolean } {
    throw new Error('internal-secret-detail');
  }

  @Get('db-conflict')
  dbConflict(): { ok: boolean } {
    throw new QueryFailedError('INSERT INTO tasks', [], {
      code: '23505',
      constraint: 'uq_secret_constraint',
      detail: 'secret-detail-text',
    } as unknown as Error);
  }

  @Post('validate')
  validate(@Body() dto: ProbeDto): ProbeDto {
    return dto;
  }

  @Post('secret')
  secret(@Body() body: Record<string, unknown>): { accepted: boolean } {
    return { accepted: Object.keys(body).length > 0 };
  }

  @Get('actor')
  actor(): { ok: boolean } {
    setRequestActorId('actor-42');
    return { ok: true };
  }
}

class FakeRequest extends EventEmitter {
  method = 'GET';
  path?: string = '/api/probe/ok';
  originalUrl = '/api/probe/ok';
  headers: Record<string, string | string[] | undefined> = {};
  requestContext?: ObservableRequest['requestContext'];
}

class FakeResponse extends EventEmitter {
  statusCode = 200;
  writableEnded = false;
  headers: Record<string, string | number | readonly string[]> = {};

  setHeader(name: string, value: string | number | readonly string[]): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
}

interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function performRequest(
  baseUrl: string,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const url = new URL(`${baseUrl}${options.path}`);
    const payload =
      options.body === undefined ? undefined : JSON.stringify(options.body);
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: options.method,
        agent: false,
        headers: {
          ...(payload === undefined
            ? {}
            : {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload),
              }),
          ...(options.headers ?? {}),
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
      }
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function invokeMiddleware(
  req: FakeRequest,
  res: FakeResponse,
  next: () => void
): void {
  requestIdMiddleware(
    req as unknown as ObservableRequest,
    res as unknown as ObservableResponse,
    next
  );
}

describe('requestIdMiddleware (BL-24)', () => {
  let logs: RequestLogEntry[];

  beforeEach(() => {
    logs = [];
    setStructuredLogSink(line => {
      logs.push(JSON.parse(line) as RequestLogEntry);
    });
  });

  afterEach(() => setStructuredLogSink());

  it('echoes a valid inbound X-Request-Id and logs once on finish', () => {
    const req = new FakeRequest();
    req.headers['x-request-id'] = 'client-trace-1';
    const res = new FakeResponse();
    let contextRequestId: string | undefined;

    invokeMiddleware(req, res, () => {
      contextRequestId = getRequestContext()?.requestId;
      res.statusCode = 201;
      res.writableEnded = true;
      res.emit('finish');
      res.emit('close');
    });

    expect(res.headers['x-request-id']).toBe('client-trace-1');
    expect(contextRequestId).toBe('client-trace-1');
    expect(logs).toHaveLength(1);
    const entry = logs[0];
    expect(entry).toMatchObject({
      level: 'info',
      message: 'http_request',
      requestId: 'client-trace-1',
      method: 'GET',
      path: '/api/probe/ok',
      status: 201,
      errorCode: null,
      actorId: null,
    });
    expect(typeof entry.durationMs).toBe('number');
    expect(entry.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('generates a UUID when no inbound id is present', () => {
    const req = new FakeRequest();
    const res = new FakeResponse();

    invokeMiddleware(req, res, () => {
      res.statusCode = 200;
      res.writableEnded = true;
      res.emit('finish');
    });

    const header = String(res.headers['x-request-id']);
    expect(header).toMatch(UUID_V4);
    expect(logs).toHaveLength(1);
    expect(logs[0].requestId).toBe(header);
  });

  it('replaces an invalid inbound id with a generated UUID', () => {
    const req = new FakeRequest();
    req.headers['x-request-id'] = 'bad/id';
    const res = new FakeResponse();

    invokeMiddleware(req, res, () => {
      res.statusCode = 200;
      res.writableEnded = true;
      res.emit('finish');
    });

    const header = String(res.headers['x-request-id']);
    expect(header).not.toBe('bad/id');
    expect(header).toMatch(UUID_V4);
    expect(logs[0].requestId).toBe(header);
  });

  it('logs an aborted connection as 499 CLIENT_CLOSED_REQUEST', () => {
    const req = new FakeRequest();
    const res = new FakeResponse();

    invokeMiddleware(req, res, () => {
      res.emit('close');
    });

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      status: 499,
      errorCode: 'CLIENT_CLOSED_REQUEST',
      level: 'warn',
    });
  });

  it('resolves an aborted connection to CLIENT_CLOSED_REQUEST even after an error was annotated', () => {
    const req = new FakeRequest();
    const res = new FakeResponse();

    invokeMiddleware(req, res, () => {
      const context = getRequestContext();
      if (context) {
        context.errorCode = 'DB_23505';
      }
      res.emit('close');
    });

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      status: 499,
      errorCode: 'CLIENT_CLOSED_REQUEST',
    });
  });

  it('records actorId and never logs headers, query strings, or secrets', () => {
    const req = new FakeRequest();
    req.headers.authorization = 'Bearer super-secret-token';
    req.headers.cookie = 'session=topsecretcookie';
    req.path = '/api/probe/ok';
    req.originalUrl = '/api/probe/ok?token=query-secret';
    const res = new FakeResponse();

    invokeMiddleware(req, res, () => {
      setRequestActorId('actor-42');
      res.statusCode = 200;
      res.writableEnded = true;
      res.emit('finish');
    });

    expect(logs).toHaveLength(1);
    expect(logs[0].actorId).toBe('actor-42');
    expect(logs[0].path).toBe('/api/probe/ok');
    const raw = JSON.stringify(logs[0]);
    for (const secret of [
      'super-secret-token',
      'topsecretcookie',
      'query-secret',
    ]) {
      expect(raw).not.toContain(secret);
    }
  });
});

describe('HTTP request correlation and structured logging (BL-24)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let logLines: string[] = [];

  function httpLogEntries(): RequestLogEntry[] {
    return logLines
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => JSON.parse(line) as RequestLogEntry)
      .filter(entry => entry.message === 'http_request');
  }

  async function waitForLogEntry(
    predicate: (entry: RequestLogEntry) => boolean
  ): Promise<RequestLogEntry> {
    const deadline = Date.now() + 1000;
    for (;;) {
      const match = httpLogEntries().find(predicate);
      if (match) {
        return match;
      }
      if (Date.now() > deadline) {
        throw new Error('Timed out waiting for structured request log');
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      // BL-53: configureApp installs the Swagger/OpenAPI read-budget counter
      // from ThrottlerModule when documentation is enabled outside production.
      imports: [ThrottlerModule.forRoot([])],
      controllers: [ProbeController],
      providers: [
        {
          provide: APP_FILTER,
          useClass: DatabaseExceptionFilter,
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    logLines = [];
    setStructuredLogSink(line => logLines.push(line));
  });

  afterEach(() => setStructuredLogSink());

  it('generates and returns X-Request-Id when the client sends none', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/ok',
    });
    expect(res.status).toBe(200);
    const header = String(res.headers[REQUEST_ID_HEADER.toLowerCase()]);
    expect(header).toMatch(UUID_V4);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry).toMatchObject({
      method: 'GET',
      path: '/api/probe/ok',
      status: 200,
      errorCode: null,
    });
  });

  it('echoes a valid inbound X-Request-Id on the response and log', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/ok',
      headers: { 'x-request-id': 'client-trace_123' },
    });
    expect(res.headers['x-request-id']).toBe('client-trace_123');

    const entry = await waitForLogEntry(
      item => item.requestId === 'client-trace_123'
    );
    expect(entry.status).toBe(200);
  });

  it('replaces an invalid inbound X-Request-Id and logs the generated one', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/ok',
      headers: { 'x-request-id': 'bad/id' },
    });
    const header = String(res.headers['x-request-id']);
    expect(header).not.toBe('bad/id');
    expect(header).toMatch(UUID_V4);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry.requestId).toBe(header);
  });

  it('traces an unmatched 404 route by X-Request-Id', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/does-not-exist',
    });
    expect(res.status).toBe(404);
    const header = String(res.headers['x-request-id']);
    expect(header).toMatch(UUID_V4);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry).toMatchObject({
      status: 404,
      errorCode: 'NOT_FOUND',
      level: 'warn',
      path: '/api/probe/does-not-exist',
    });
  });

  it('traces a 400 validation failure with a sanitized code and no body leakage', async () => {
    const res = await performRequest(baseUrl, {
      method: 'POST',
      path: '/api/probe/validate',
      body: { name: 123, secretField: 'body-secret-value' },
    });
    expect(res.status).toBe(400);
    const header = String(res.headers['x-request-id']);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry.status).toBe(400);
    expect(entry.errorCode).toBe('BAD_REQUEST');
    expect(JSON.stringify(entry)).not.toContain('body-secret-value');
  });

  it('traces a 500 failure end-to-end by X-Request-Id without leaking the error message', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/boom',
      headers: { 'x-request-id': 'client-failure-trace' },
    });
    expect(res.status).toBe(500);
    expect(res.headers['x-request-id']).toBe('client-failure-trace');

    const entry = await waitForLogEntry(
      item => item.requestId === 'client-failure-trace'
    );
    expect(entry).toMatchObject({
      requestId: 'client-failure-trace',
      status: 500,
      errorCode: 'INTERNAL_ERROR',
      level: 'error',
    });
    expect(res.body).not.toContain('internal-secret-detail');
    expect(JSON.stringify(entry)).not.toContain('internal-secret-detail');
  });

  it('never logs Authorization, Cookie, API-key, body, or query payloads', async () => {
    const res = await performRequest(baseUrl, {
      method: 'POST',
      path: '/api/probe/secret?token=query-secret-value',
      headers: {
        authorization: 'Bearer super-secret-token',
        cookie: 'session=topsecretcookie',
        'x-api-key': 'api-secret-key',
      },
      body: {
        title: 'TOP-SECRET-TASK-TITLE',
        description: 'confidential-description',
      },
    });
    expect(res.status).toBe(201);
    const header = String(res.headers['x-request-id']);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry.path).toBe('/api/probe/secret');
    const raw = JSON.stringify(entry);
    for (const secret of [
      'super-secret-token',
      'topsecretcookie',
      'api-secret-key',
      'query-secret-value',
      'TOP-SECRET-TASK-TITLE',
      'confidential-description',
    ]) {
      expect(raw).not.toContain(secret);
    }
  });

  it('traces a matched route throwing NotFoundException without leaking its message', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/missing',
      headers: { 'x-request-id': 'client-missing-trace' },
    });
    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toBe('client-missing-trace');

    const entry = await waitForLogEntry(
      item => item.requestId === 'client-missing-trace'
    );
    expect(entry).toMatchObject({
      status: 404,
      errorCode: 'NOT_FOUND',
      level: 'warn',
    });
    expect(JSON.stringify(entry)).not.toContain('probe-missing-secret');
  });

  it('maps a QueryFailedError to 409 and logs DB_23505 without leaking driver detail', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/db-conflict',
      headers: { 'x-request-id': 'client-db-trace' },
    });
    expect(res.status).toBe(409);
    expect(res.headers['x-request-id']).toBe('client-db-trace');

    const entry = await waitForLogEntry(
      item => item.requestId === 'client-db-trace'
    );
    expect(entry.errorCode).toBe('DB_23505');
    const logRaw = JSON.stringify(entry);
    expect(logRaw).not.toContain('uq_secret_constraint');
    expect(logRaw).not.toContain('secret-detail-text');
    expect(res.body).not.toContain('uq_secret_constraint');
    expect(res.body).not.toContain('secret-detail-text');
  });

  it('exposes X-Request-Id to cross-origin responses', async () => {
    const allowedOrigin = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')[0]
      .trim();
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/ok',
      headers: { origin: allowedOrigin },
    });
    expect(res.status).toBe(200);
    const expose = String(res.headers['access-control-expose-headers'] ?? '');
    expect(expose.toLowerCase()).toContain('x-request-id');
  });

  it('propagates the reserved actorId into the structured log', async () => {
    const res = await performRequest(baseUrl, {
      method: 'GET',
      path: '/api/probe/actor',
    });
    expect(res.status).toBe(200);
    const header = String(res.headers['x-request-id']);

    const entry = await waitForLogEntry(item => item.requestId === header);
    expect(entry.actorId).toBe('actor-42');
  });
});
