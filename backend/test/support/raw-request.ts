import { request as httpRequest } from 'node:http';

export interface RawRequest {
  method: string;
  path: string;
  /** Must name a `host`: Node would otherwise fill in the real one. */
  headers: Record<string, string>;
  body?: string;
}

export interface RawAnswer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  /** The parsed body, or `undefined` if the answer is not JSON. */
  body: unknown;
}

/**
 * Sends exactly the given headers. `fetch` silently replaces `Host`, so a test
 * that uses it would prove nothing about foreign host names.
 */
export function rawRequest(
  port: number,
  { method, path, headers, body }: RawRequest
): Promise<RawAnswer> {
  const length: Record<string, number> =
    body === undefined || 'transfer-encoding' in headers
      ? {}
      : { 'content-length': Buffer.byteLength(body) };
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        setHost: false,
        headers: { ...length, ...headers },
      },
      response => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const type = String(response.headers['content-type']);
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: type.includes('application/json')
              ? JSON.parse(text)
              : undefined,
          });
        });
      }
    );
    request.on('error', reject);
    request.end(body);
  });
}

export function messageOf({ body }: RawAnswer): string {
  return String((body as { message?: unknown } | undefined)?.message ?? '');
}
