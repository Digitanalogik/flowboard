export interface CookieSerializeOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Lax';
  maxAgeSeconds?: number;
  path?: string;
}

/** Parses a `Cookie` header into a decoded name -> value map. */
export function parseCookies(
  header: string | undefined
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name || name in cookies) continue;
    const raw = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw;
    }
  }
  return cookies;
}

export function serializeCookie(
  name: string,
  value: string,
  options: CookieSerializeOptions = {}
): string {
  const attributes = [`${name}=${encodeURIComponent(value)}`];
  attributes.push(`Path=${options.path ?? '/'}`);
  if (options.maxAgeSeconds !== undefined) {
    attributes.push(
      `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`
    );
  }
  if (options.httpOnly) attributes.push('HttpOnly');
  if (options.secure) attributes.push('Secure');
  attributes.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  return attributes.join('; ');
}

export function clearCookie(
  name: string,
  options: Omit<CookieSerializeOptions, 'maxAgeSeconds'> = {}
): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}

/**
 * Cookie `Secure` posture follows the effective request scheme, which Express
 * derives from `X-Forwarded-Proto` honouring the configured `TRUST_PROXY` hop
 * count (1 hop for Compose Nginx, 2 for staging Ingress -> Nginx). Plain HTTP
 * development stays usable, and `AUTH_COOKIE_SECURE=true` forces `Secure` for
 * operators who terminate TLS before a non-trusting proxy hop.
 */
export function isSecureRequest(
  request: { secure?: boolean },
  forceSecure = false
): boolean {
  return forceSecure || request.secure === true;
}
