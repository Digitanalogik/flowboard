import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';

export const REQUEST_ID_HEADER = 'X-Request-Id';
export const REDACTED_VALUE = '[REDACTED]';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
const METHOD_PATTERN = /^[A-Z]{1,16}$/;
const MAX_PATH_LENGTH = 512;

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-access-token',
  'x-secret',
]);

const SENSITIVE_HEADER_FRAGMENTS = [
  'secret',
  'token',
  'password',
  'passwd',
  'authorization',
  'cookie',
  'credential',
  'api-key',
  'apikey',
  'api_key',
  'session',
];

const STATUS_ERROR_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  408: 'REQUEST_TIMEOUT',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  499: 'CLIENT_CLOSED_REQUEST',
  500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};

export type RequestLogLevel = 'info' | 'warn' | 'error';

/**
 * Single-line structured access-log record (BL-24). Fields are additive and
 * deliberately carry no headers, query strings, or request/response bodies.
 */
export interface RequestLogEntry {
  level: RequestLogLevel;
  message: 'http_request';
  timestamp: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  errorCode: string | null;
  actorId: string | null;
}

export interface RequestLogInput {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  errorCode?: string | null;
  actorId?: string | null;
  timestamp?: string;
}

export type StructuredLogSink = (line: string) => void;

const defaultSink: StructuredLogSink = line => {
  process.stdout.write(line);
};

let activeSink: StructuredLogSink = defaultSink;

/**
 * Swaps the access-log destination (tests or a future transport). Passing
 * nothing restores the default `stdout` writer so single-line JSON stays the
 * production behavior.
 */
export function setStructuredLogSink(next?: StructuredLogSink): void {
  activeSink = next ?? defaultSink;
}

export function sanitizeRequestId(candidate: unknown): string | null {
  if (typeof candidate === 'string' && REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }
  return null;
}

export function resolveRequestId(
  inbound: string | string[] | undefined
): string {
  const candidate = Array.isArray(inbound) ? inbound[0] : inbound;
  return sanitizeRequestId(candidate) ?? randomUUID();
}

export function sanitizeMethod(method: unknown): string {
  if (typeof method === 'string') {
    const upper = method.toUpperCase();
    if (METHOD_PATTERN.test(upper)) {
      return upper;
    }
  }
  return 'UNKNOWN';
}

export function sanitizePath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return '/';
  }
  const [pathOnly = ''] = rawPath.split(/[?#]/, 1);
  const withoutControlChars = pathOnly.replace(/[\u0000-\u001f\u007f]/g, '');
  const normalized = withoutControlChars.startsWith('/')
    ? withoutControlChars
    : `/${withoutControlChars}`;
  const clamped = normalized.slice(0, MAX_PATH_LENGTH);
  return clamped.length > 0 ? clamped : '/';
}

function isSensitiveHeaderName(name: string): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_HEADER_NAMES.has(lower)) {
    return true;
  }
  return SENSITIVE_HEADER_FRAGMENTS.some(fragment => lower.includes(fragment));
}

/**
 * Defensive header redactor for any future log path that widens beyond the
 * metadata-only access log. Never used to log request headers today, but
 * guarantees `Authorization`, cookies, and secret-bearing headers are redacted.
 */
export function redactHeaders(
  headers: Record<string, unknown>
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(headers)) {
    safe[name.toLowerCase()] = isSensitiveHeaderName(name)
      ? REDACTED_VALUE
      : value;
  }
  return safe;
}

export function levelForStatus(status: number): RequestLogLevel {
  if (status >= 500) {
    return 'error';
  }
  if (status >= 400) {
    return 'warn';
  }
  return 'info';
}

export function errorCodeFromStatus(status: number): string | null {
  if (!Number.isInteger(status) || status < 400) {
    return null;
  }
  return STATUS_ERROR_CODES[status] ?? `HTTP_${status}`;
}

function driverErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const driverError = (error as { driverError?: unknown }).driverError;
  if (typeof driverError !== 'object' || driverError === null) {
    return null;
  }
  const code = (driverError as { code?: unknown }).code;
  if (typeof code === 'string' && SQLSTATE_PATTERN.test(code)) {
    return `DB_${code}`;
  }
  return null;
}

/**
 * Reduces any thrown value to a leak-free code. Only HTTP status names or
 * PostgreSQL SQLSTATEs survive; driver messages, constraints, and stack traces
 * are intentionally discarded from the structured access log.
 */
export function sanitizeErrorCode(error: unknown): string {
  if (error instanceof HttpException) {
    return errorCodeFromStatus(error.getStatus()) ?? 'HTTP_EXCEPTION';
  }
  return driverErrorCode(error) ?? 'INTERNAL_ERROR';
}

export function buildRequestLogEntry(input: RequestLogInput): RequestLogEntry {
  return {
    level: levelForStatus(input.status),
    message: 'http_request',
    timestamp: input.timestamp ?? new Date().toISOString(),
    requestId: input.requestId,
    method: input.method,
    path: input.path,
    status: input.status,
    durationMs: input.durationMs,
    errorCode: input.errorCode ?? errorCodeFromStatus(input.status) ?? null,
    actorId: input.actorId ?? null,
  };
}

export function formatRequestLogLine(entry: RequestLogEntry): string {
  // JSON.stringify escapes embedded newlines, so every record stays single-line.
  return `${JSON.stringify(entry)}\n`;
}

export function emitRequestLog(
  entry: RequestLogEntry,
  write: StructuredLogSink = activeSink
): void {
  write(formatRequestLogLine(entry));
}
