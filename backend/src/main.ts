import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // AUD-39 / BL-38: drain in-flight HTTP requests and destroy the TypeORM pool
  // on SIGTERM/SIGINT so restarts never sever database queries mid-transaction.
  app.enableShutdownHooks();
  configureApp(app);
  await app.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
void bootstrap();
