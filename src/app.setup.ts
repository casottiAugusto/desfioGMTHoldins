import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { buildValidationPipe } from './common/http/validation.pipe';
import { EnvironmentVariables } from './config/env.validation';

export const API_PREFIX = 'api/v1';
export const SWAGGER_PATH = 'docs';

/**
 * Configuração HTTP compartilhada entre main.ts e os testes e2e,
 * garantindo que os testes exercitem a mesma pilha da aplicação real.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);

  app.use(helmet());
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(buildValidationPipe());

  const origins = (config.get('CORS_ORIGINS', { infer: true }) ?? '')
    .split(',')
    .map((o: string) => o.trim())
    .filter(Boolean);
  if (origins.length > 0) {
    app.enableCors({ origin: origins, methods: ['GET', 'POST'], maxAge: 600 });
  }
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Loja Digital Pix API')
    .setDescription(
      [
        'API de uma loja de produtos digitais que cria e consulta pagamentos Pix',
        'integrados ao gateway **Juntos Se Faz** (ambiente de staging).',
        '',
        '**Como testar pelo Swagger:**',
        '1. `POST /auth/register` para criar um usuário;',
        '2. `POST /auth/login` e copie o `accessToken`;',
        '3. clique em **Authorize** e cole o token;',
        '4. `GET /products` para ver o catálogo e `POST /payments` para pagar.',
        '',
        'Valores monetários são inteiros em **centavos** (`amountCents`).',
        'Erros seguem sempre o formato `ErrorResponseDto`.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'jwt')
    .addTag('auth', 'Cadastro e autenticação')
    .addTag('products', 'Catálogo de produtos digitais')
    .addTag('payments', 'Criação, consulta e ciclo de vida dos pagamentos')
    .addTag('webhooks', 'Notificações do gateway (assinadas com HMAC)')
    .addTag('health', 'Saúde da aplicação')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export function setupSwagger(app: INestApplication): void {
  const document = buildOpenApiDocument(app);
  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    jsonDocumentUrl: `${SWAGGER_PATH}/openapi.json`,
    customSiteTitle: 'Loja Digital Pix API — Swagger',
    swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
  });
}
