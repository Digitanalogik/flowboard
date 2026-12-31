import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  REDACTED_VALUE,
  buildRequestLogEntry,
  emitRequestLog,
  errorCodeFromStatus,
  formatRequestLogLine,
  redactHeaders,
  resolveRequestId,
  sanitizeErrorCode,
  sanitizeMethod,
  sanitizePath,
  sanitizeRequestId,
  setStructuredLogSink,
} from '../src/common/structured-logger';

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('structured request logger helpers (BL-24)', () => {
  describe('redactHeaders', () => {
    it('redacts authorization, cookie, and secret-bearing headers', () => {
      const redacted = redactHeaders({
        Authorization: 'Bearer super-secret-token',
        Cookie: 'session=topsecretcookie',
        'Set-Cookie': 'session=topsecretcookie',
        'X-Api-Key': 'api-key-value',
        'X-Api_Key': 'underscore-api-key',
        'X-Session-Id': 'session-id-value',
        'X-Custom-Secret': 'hidden',
        'X-Request-Id': 'trace-123',
        Accept: 'application/json',
      });

      expect(redacted.authorization).toBe(REDACTED_VALUE);
      expect(redacted.cookie).toBe(REDACTED_VALUE);
      expect(redacted['set-cookie']).toBe(REDACTED_VALUE);
      expect(redacted['x-api-key']).toBe(REDACTED_VALUE);
      expect(redacted['x-api_key']).toBe(REDACTED_VALUE);
      expect(redacted['x-session-id']).toBe(REDACTED_VALUE);
      expect(redacted['x-custom-secret']).toBe(REDACTED_VALUE);
      expect(redacted['x-request-id']).toBe('trace-123');
      expect(redacted.accept).toBe('application/json');
    });
  });

  describe('request id resolution', () => {
    it('reuses a valid inbound request id', () => {
      expect(resolveRequestId('client-trace_123.ab')).toBe(
        'client-trace_123.ab'
      );
    });

    it('takes the first value when the header arrives as an array', () => {
      expect(resolveRequestId(['first-id', 'second-id'])).toBe('first-id');
    });

    it.each([
      ['too long', 'a'.repeat(129)],
      ['disallowed characters', 'bad/id'],
      ['whitespace', 'has space'],
      ['empty', ''],
    ])('generates a UUID when the inbound id is %s', (_label, inbound) => {
      const generated = resolveRequestId(inbound);
      expect(generated).not.toBe(inbound);
      expect(generated).toMatch(UUID_V4);
    });

    it('generates a UUID when the header is missing', () => {
      expect(resolveRequestId(undefined)).toMatch(UUID_V4);
    });

    it('rejects a non-string candidate', () => {
      expect(sanitizeRequestId(123)).toBeNull();
    });
  });

  describe('sanitizers', () => {
    it('strips query strings and fragments from logged paths', () => {
      expect(sanitizePath('/api/tasks?token=query-secret#frag')).toBe(
        '/api/tasks'
      );
      expect(sanitizePath('api/tasks')).toBe('/api/tasks');
      expect(sanitizePath('')).toBe('/');
      expect(sanitizePath(undefined)).toBe('/');
    });

    it('removes control characters and clamps path length', () => {
      expect(sanitizePath('/api/a\r\nb')).toBe('/api/ab');
      expect(sanitizePath(`/${'a'.repeat(600)}`)).toHaveLength(512);
    });

    it('normalizes methods and rejects invalid ones', () => {
      expect(sanitizeMethod('patch')).toBe('PATCH');
      expect(sanitizeMethod('BOGUS METHOD')).toBe('UNKNOWN');
      expect(sanitizeMethod(undefined)).toBe('UNKNOWN');
    });

    it('maps status codes to error codes', () => {
      expect(errorCodeFromStatus(200)).toBeNull();
      expect(errorCodeFromStatus(404)).toBe('NOT_FOUND');
      expect(errorCodeFromStatus(500)).toBe('INTERNAL_ERROR');
      expect(errorCodeFromStatus(499)).toBe('CLIENT_CLOSED_REQUEST');
      expect(errorCodeFromStatus(418)).toBe('HTTP_418');
    });
  });

  describe('sanitizeErrorCode', () => {
    it('maps HttpExceptions by status without leaking messages', () => {
      expect(
        sanitizeErrorCode(new BadRequestException('raw secret detail'))
      ).toBe('BAD_REQUEST');
      expect(
        sanitizeErrorCode(new NotFoundException('raw secret detail'))
      ).toBe('NOT_FOUND');
    });

    it('maps PostgreSQL SQLSTATE driver codes without leaking detail', () => {
      const dbError = Object.assign(new Error('duplicate key value'), {
        driverError: {
          code: '23505',
          constraint: 'uq_tasks',
          detail: 'secret detail',
        },
      });
      const code = sanitizeErrorCode(dbError);
      expect(code).toBe('DB_23505');
      expect(code).not.toContain('secret');
      expect(code).not.toContain('duplicate');
    });

    it('falls back to INTERNAL_ERROR for unknown errors', () => {
      expect(sanitizeErrorCode(new Error('boom secret'))).toBe(
        'INTERNAL_ERROR'
      );
      expect(sanitizeErrorCode('not-an-error')).toBe('INTERNAL_ERROR');
    });
  });

  describe('structured log emission', () => {
    afterEach(() => setStructuredLogSink());

    it('emits a single-line JSON record with the expected fields', () => {
      const lines: string[] = [];
      emitRequestLog(
        buildRequestLogEntry({
          requestId: 'req-123',
          method: 'GET',
          path: '/api/tasks',
          status: 404,
          durationMs: 1.5,
          timestamp: '2026-12-31T00:00:00.000Z',
        }),
        line => lines.push(line)
      );

      expect(lines).toHaveLength(1);
      const line = lines[0];
      expect(line.endsWith('\n')).toBe(true);
      expect(line.split('\n')).toHaveLength(2);
      expect(JSON.parse(line)).toEqual({
        level: 'warn',
        message: 'http_request',
        timestamp: '2026-12-31T00:00:00.000Z',
        requestId: 'req-123',
        method: 'GET',
        path: '/api/tasks',
        status: 404,
        durationMs: 1.5,
        errorCode: 'NOT_FOUND',
        actorId: null,
      });
    });

    it('preserves an explicit error code and reserved actorId', () => {
      const entry = buildRequestLogEntry({
        requestId: 'req-1',
        method: 'POST',
        path: '/api/tasks',
        status: 500,
        durationMs: 2,
        errorCode: 'DB_23505',
        actorId: 'user-42',
      });
      expect(entry.level).toBe('error');
      expect(entry.errorCode).toBe('DB_23505');
      expect(entry.actorId).toBe('user-42');
      expect(formatRequestLogLine(entry)).toBe(`${JSON.stringify(entry)}\n`);
    });

    it('routes emission through the configured sink', () => {
      const lines: string[] = [];
      setStructuredLogSink(line => lines.push(line));
      emitRequestLog(
        buildRequestLogEntry({
          requestId: 'req-sink',
          method: 'GET',
          path: '/api/health',
          status: 200,
          durationMs: 0.25,
        })
      );
      expect(lines).toHaveLength(1);
      expect((JSON.parse(lines[0]) as { requestId: string }).requestId).toBe(
        'req-sink'
      );
    });
  });
});
