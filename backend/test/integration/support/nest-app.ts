import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../src/app.module';

export interface IntegrationHttpResponse<T> {
  status: number;
  body: T;
}

/**
 * Boots the real `AppModule` with the same global prefix and validation
 * behavior as `src/main.ts`, bound to an ephemeral loopback port. Schema and
 * migrations remain the harness's responsibility; the app never synchronizes
 * or migrates (`synchronize: false`, `migrationsRun: false`).
 * `abortOnError: false` keeps initialization failures as thrown errors so
 * jest can run the spec's `afterAll` cleanup instead of Nest terminating the
 * worker process (which would leak the disposable database).
 */
export async function createIntegrationApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );
  await app.listen(0, '127.0.0.1');
  return app;
}

export function integrationAppUrl(app: INestApplication): string {
  const address = app.getHttpServer().address();
  if (typeof address !== 'object' || address === null) {
    throw new Error('Integration app is not listening on a TCP port');
  }
  return `http://127.0.0.1:${address.port}`;
}

/**
 * Issues an HTTP request against the booted integration app using the Node
 * global `fetch` (no new test dependencies are introduced).
 */
export async function requestJson<T>(
  app: INestApplication,
  method: string,
  path: string,
  body?: unknown
): Promise<IntegrationHttpResponse<T>> {
  const response = await fetch(`${integrationAppUrl(app)}${path}`, {
    method,
    headers:
      body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text.length > 0 ? JSON.parse(text) : undefined) as T,
  };
}
