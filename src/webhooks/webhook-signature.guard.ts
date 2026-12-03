import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type { Request } from 'express';
import { EnvironmentVariables } from '../config/env.validation';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyWebhookSignature } from './webhook-signature';

/**
 * Valida a assinatura HMAC ANTES da validação do corpo (guards rodam antes dos pipes),
 * então requisições não assinadas recebem 401 sem que o payload seja processado.
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    @InjectPinoLogger(WebhookSignatureGuard.name) private readonly logger: PinoLogger,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    const header = (name: string) => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };

    const result = verifyWebhookSignature({
      secret: this.config.get('WEBHOOK_SECRET', { infer: true }),
      rawBody: req.rawBody ?? Buffer.alloc(0),
      signature: header(SIGNATURE_HEADER),
      timestamp: header(TIMESTAMP_HEADER),
      toleranceSeconds: this.config.get('WEBHOOK_TOLERANCE_SECONDS', { infer: true }),
    });

    if (!result.valid) {
      this.logger.warn({ reason: result.reason, ip: req.ip }, 'Webhook rejeitado: assinatura inválida');
      throw new UnauthorizedException({
        code: 'invalid_webhook_signature',
        message: 'Assinatura do webhook inválida',
        details: { reason: result.reason },
      });
    }
    return true;
  }
}
