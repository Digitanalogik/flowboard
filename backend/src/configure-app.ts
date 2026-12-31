import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { requestIdMiddleware } from './common/request-id.middleware';
import { RequestErrorCodeInterceptor } from './common/request-error-code.interceptor';
import { REQUEST_ID_HEADER } from './common/structured-logger';

export function configureApp(app: INestApplication) {
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  // BL-24: correlate and log every request before the rest of the middleware
  // chain so even early failures share one X-Request-Id and access-log record.
  app.use(requestIdMiddleware);
  app.useGlobalInterceptors(new RequestErrorCodeInterceptor());
  app.setGlobalPrefix('api');
  app.use(helmet());
  // Mirror the Nginx edge bound (frontend/nginx.conf client_max_body_size
  // 256k) so proxied and direct requests share one JSON limit (BL-06). This
  // runs before init(), so Nest skips its default 100kb JSON parser.
  app.getHttpAdapter().useBodyParser?.('json', false, { limit: '256kb' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );

  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: false,
    // BL-24: let cross-origin consumers correlate responses with server logs.
    exposedHeaders: [REQUEST_ID_HEADER],
  });

  // BL-13 / AUD-13: keep the OpenAPI surface off in production unless an
  // operator explicitly opts in, so /api/docs and /api/docs-json return 404
  // in the default production posture. Outside production the documentation
  // stays enabled unconditionally.
  const swaggerEnabled =
    process.env.NODE_ENV !== 'production' ||
    process.env.ENABLE_SWAGGER === 'true';
  if (swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Flowboard API')
        .setDescription('Kanban work management REST API')
        .setVersion('1.0')
        .setOpenAPIVersion('3.1.0')
        .build()
    );
    SwaggerModule.setup('api/docs', app, document);
  }
}
