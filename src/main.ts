import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { API_PREFIX, SWAGGER_PATH, configureApp, setupSwagger } from './app.setup';
import { EnvironmentVariables } from './config/env.validation';

async function bootstrap(): Promise<void> {
  // rawBody: necessário para validar a assinatura HMAC dos webhooks sobre os bytes originais.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.useBodyParser('json', { limit: '32kb' });
  app.set('trust proxy', 1);

  configureApp(app);
  setupSwagger(app);
  app.enableShutdownHooks();

  const port = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService).get('PORT', {
    infer: true,
  });
  await app.listen(port, '0.0.0.0');
  logger.log(`API em http://localhost:${port}/${API_PREFIX} | Swagger em http://localhost:${port}/${SWAGGER_PATH}`);
}

void bootstrap();
