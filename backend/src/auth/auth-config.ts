export type AuthMode = 'disabled_trusted_lan' | 'enforced';

/** D1: permissive default until BL-49 lands OIDC; enforced is opt-in today. */
export const DEFAULT_AUTH_MODE: AuthMode = 'disabled_trusted_lan';

export function parseAuthMode(raw?: string): AuthMode {
  if (raw === undefined || raw === '') return DEFAULT_AUTH_MODE;
  if (raw === 'disabled_trusted_lan' || raw === 'enforced') return raw;
  throw new Error(
    `Invalid AUTH_MODE ${JSON.stringify(raw)}: expected disabled_trusted_lan or enforced`
  );
}

export function validateAuthConfig(env: NodeJS.ProcessEnv = process.env): void {
  const mode = parseAuthMode(env.AUTH_MODE);
  const publicInternet = env.PUBLIC_INTERNET_MODE === 'true';
  if (mode === 'disabled_trusted_lan' && publicInternet) {
    throw new Error(
      'PUBLIC_INTERNET_MODE=true requires AUTH_MODE=enforced; refusing to start with disabled auth on a public edge'
    );
  }
}
