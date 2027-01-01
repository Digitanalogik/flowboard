import { isIP } from 'node:net';
import {
  ForbiddenException,
  HttpException,
  MisdirectedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type {
  NextFunction,
  ObservableRequest,
  ObservableResponse,
} from './request-id.middleware';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const JSON_TYPE = /^application\/json\s*(?:;|$)/i;
const ADD_TO_SETTING =
  'Whoever runs it must add the address to CORS_ORIGINS and restart it.';

/**
 * The addresses in `CORS_ORIGINS`, spelled the way browsers send them. A value
 * that can never match stops the start, rather than locking people out later.
 */
export function parseAllowedOrigins(raw = 'http://localhost:3000'): string[] {
  return raw
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
    .map(value => {
      const url = value.includes('*') ? null : URL.parse(value);
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        throw new Error(
          `Invalid CORS_ORIGINS ${JSON.stringify(value)}: expected addresses such as http://localhost:3000`
        );
      }
      return url.origin;
    });
}

/** An empty body may name any type. PowerShell does that on every POST. */
function hasForeignBody({ headers }: ObservableRequest): boolean {
  const type = headers['content-type'];
  const hasBody =
    headers['transfer-encoding'] !== undefined ||
    Number(headers['content-length'] ?? 0) > 0;
  return hasBody && type !== undefined && !JSON_TYPE.test(type);
}

/**
 * Accepts requests from the app itself and from scripts, and keeps other
 * websites out. While sign-in is off the network is the only protection, but a
 * browser on that network also sends what any website it visits asks for.
 *
 * - **Host:** a foreign name that points here makes its page part of this
 *   origin, so only `localhost`, IP addresses and the names in `CORS_ORIGINS`
 *   get an answer. An IP address cannot be such a name, and probes use it.
 * - **Origin:** browsers send it with every cross-site write, and scripts do
 *   not. `Sec-Fetch-Site` would not do: over plain HTTP browsers leave it out.
 * - **Body:** a website can post a form without asking first, but not JSON.
 *   Nest installs a form parser on its own, and nothing may reach it.
 */
export function createRequestOriginCheck(allowedOrigins: readonly string[]) {
  const names = new Set([
    'localhost',
    ...allowedOrigins.map(origin => new URL(origin).hostname),
  ]);

  return (
    request: ObservableRequest,
    _response: ObservableResponse,
    next: NextFunction
  ): void => {
    const refuse = (errorCode: string, error: HttpException): void => {
      if (request.requestContext) request.requestContext.errorCode = errorCode;
      next(error);
    };
    const { host = '', origin } = request.headers;
    // Never `X-Forwarded-Host`: the page itself can send that one.
    const name = URL.parse(`http://${host}`)?.hostname ?? '';
    if (!names.has(name) && isIP(name.replace(/^\[|\]$/g, '')) === 0) {
      refuse(
        'UNKNOWN_HOST',
        new MisdirectedException(
          `Flowboard is not set up for this address. ${ADD_TO_SETTING}`
        )
      );
      return;
    }

    const known = [
      ...allowedOrigins,
      URL.parse(`http://${host}`)?.origin,
      URL.parse(`https://${host}`)?.origin,
    ];
    if (
      origin !== undefined &&
      !READ_METHODS.has(request.method ?? '') &&
      !known.includes(origin)
    ) {
      refuse(
        'UNKNOWN_ORIGIN',
        new ForbiddenException(
          `Flowboard does not accept changes from this address. ${ADD_TO_SETTING}`
        )
      );
      return;
    }

    if (hasForeignBody(request)) {
      next(
        new UnsupportedMediaTypeException(
          'Send the body as JSON, with Content-Type: application/json.'
        )
      );
      return;
    }
    next();
  };
}
