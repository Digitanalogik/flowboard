import 'reflect-metadata';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppDataSource, buildSslConfig } from '../src/database/data-source';

const CA_PEM = [
  '-----BEGIN CERTIFICATE-----',
  'flowboard-bl12-trust-anchor',
  '-----END CERTIFICATE-----',
  '',
].join('\n');

type SslConfig = Exclude<ReturnType<typeof buildSslConfig>, false>;

/**
 * Narrows the `false | ssl options` union so assertions read as the TLS object
 * the caller expected; a disabled configuration fails loudly with the env used.
 */
function enabled(env: NodeJS.ProcessEnv): SslConfig {
  const ssl = buildSslConfig(env);
  if (ssl === false) {
    throw new Error(
      `Expected a TLS configuration for ${JSON.stringify(env)}, got false`
    );
  }
  return ssl;
}

describe('database TLS configuration (BL-12, AUD-14)', () => {
  let workDir: string;
  let caPath: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'flowboard-bl12-ssl-'));
    caPath = join(workDir, 'server-ca.pem');
    writeFileSync(caPath, CA_PEM);
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it('keeps TLS disabled unless DB_SSL is exactly "true"', () => {
    expect(buildSslConfig({})).toBe(false);
    expect(buildSslConfig({ DB_SSL: 'false' })).toBe(false);
    expect(buildSslConfig({ DB_SSL: '' })).toBe(false);
    expect(buildSslConfig({ DB_SSL: 'TRUE' })).toBe(false);
  });

  it('verifies the server certificate by default when DB_SSL=true', () => {
    expect(enabled({ DB_SSL: 'true' })).toEqual({ rejectUnauthorized: true });
  });

  it('loads DB_SSL_CA as the trust anchor while keeping verification on', () => {
    const ssl = enabled({ DB_SSL: 'true', DB_SSL_CA: caPath });

    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.ca).toBeInstanceOf(Buffer);
    expect(ssl.ca?.equals(Buffer.from(CA_PEM))).toBe(true);
  });

  it('allows the explicit local-only DB_SSL_REJECT_UNAUTHORIZED=false opt-out', () => {
    expect(
      enabled({ DB_SSL: 'true', DB_SSL_REJECT_UNAUTHORIZED: 'false' })
    ).toEqual({ rejectUnauthorized: false });
  });

  it('combines a trust anchor with the explicit opt-out when both are set', () => {
    const ssl = enabled({
      DB_SSL: 'true',
      DB_SSL_CA: caPath,
      DB_SSL_REJECT_UNAUTHORIZED: 'false',
    });

    expect(ssl.rejectUnauthorized).toBe(false);
    expect(ssl.ca?.equals(Buffer.from(CA_PEM))).toBe(true);
  });

  it('ignores DB_SSL_REJECT_UNAUTHORIZED=false while DB_SSL is not "true"', () => {
    expect(buildSslConfig({ DB_SSL_REJECT_UNAUTHORIZED: 'false' })).toBe(false);
    expect(
      buildSslConfig({ DB_SSL: 'false', DB_SSL_REJECT_UNAUTHORIZED: 'false' })
    ).toBe(false);
  });

  it('fails with an ENOENT error naming a missing DB_SSL_CA path', () => {
    const missing = join(workDir, 'missing-ca.pem');
    let caught: NodeJS.ErrnoException | undefined;

    try {
      buildSslConfig({ DB_SSL: 'true', DB_SSL_CA: missing });
    } catch (error) {
      caught = error as NodeJS.ErrnoException;
    }

    // Jest runs each spec in its own realm, so `instanceof Error` cannot match
    // an error thrown by Node's `fs`; assert the ENOENT surface directly.
    expect(caught).toBeDefined();
    expect(caught?.name).toBe('Error');
    expect(caught?.code).toBe('ENOENT');
    expect(caught?.message).toContain(missing);
  });

  it('keeps the production data source non-synchronizing', () => {
    expect(AppDataSource.options).toMatchObject({
      synchronize: false,
      migrationsRun: false,
    });
  });
});
