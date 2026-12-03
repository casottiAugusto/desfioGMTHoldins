import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApiErrorResponses } from '../common/http/api-error-responses.decorator';
import { GatewayWebhookDto, WebhookAckDto } from './dto/gateway-webhook.dto';
import { WebhookSignatureGuard } from './webhook-signature.guard';
import { WebhooksService } from './webhooks.service';

@ApiTags('webhooks')
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post('juntosefaz')
  @HttpCode(HttpStatus.OK)
  @UseGuards(WebhookSignatureGuard)
  @ApiOperation({
    summary: 'Recebe notificações de mudança de status do gateway',
    description: [
      'Autenticado por assinatura, não por JWT:',
      '`X-Webhook-Signature: sha256=HMAC_SHA256(WEBHOOK_SECRET, "<timestamp>.<corpo bruto>")`',
      'e `X-Webhook-Timestamp` (Unix, segundos; tolerância configurável).',
      '',
      'Idempotente por `id` do evento: reenvios retornam `duplicate: true` sem reprocessar.',
      'Campos extras enviados pelo gateway são aceitos e guardados no payload do evento.',
      'Veja no README um script para gerar a assinatura e testar pelo terminal.',
    ].join('\n'),
  })
  @ApiHeader({ name: 'X-Webhook-Signature', required: true, example: 'sha256=3f1c…' })
  @ApiHeader({ name: 'X-Webhook-Timestamp', required: true, example: '1764763200' })
  @ApiBody({ type: GatewayWebhookDto })
  @ApiOkResponse({ type: WebhookAckDto })
  @ApiErrorResponses(400, 401)
  async handle(@Body() body: Record<string, unknown>): Promise<WebhookAckDto> {
    // O tipo genérico faz o ValidationPipe global ignorar este corpo; validamos aqui
    // de forma tolerante a campos extras, que provedores costumam adicionar sem aviso.
    const event = plainToInstance(GatewayWebhookDto, body ?? {});
    const errors = await validate(event, { whitelist: false, forbidUnknownValues: false });
    if (errors.length > 0) {
      throw new BadRequestException({
        code: 'validation_error',
        message: 'Payload de webhook inválido',
        details: errors.map((e) => ({
          field: e.property,
          messages: [
            ...Object.values(e.constraints ?? {}),
            ...(e.children ?? []).flatMap((c) =>
              Object.values(c.constraints ?? {}).map((m) => `${c.property}: ${m}`),
            ),
          ],
        })),
      });
    }
    return this.webhooks.handle(event, body);
  }
}
