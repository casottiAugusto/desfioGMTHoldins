import { Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DataSource } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { PaymentsService } from '../payments/payments.service';
import { GatewayWebhookDto, WebhookAckDto } from './dto/gateway-webhook.dto';
import { WebhookEvent } from './webhook-event.entity';

export const WEBHOOK_PROVIDER = 'juntosefaz';

@Injectable()
export class WebhooksService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly payments: PaymentsService,
    @InjectPinoLogger(WebhooksService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Processa o evento de forma idempotente e atômica:
   * - INSERT ... ON CONFLICT DO NOTHING em (provider, event_id) deduplica entregas repetidas;
   * - registro do evento e mudança de status do pagamento ficam na mesma transação.
   * Eventos que não se aplicam (pagamento desconhecido, transição inválida) são
   * aceitos com 200 e registrados, para o gateway não reenviar indefinidamente.
   */
  async handle(event: GatewayWebhookDto, rawPayload: Record<string, unknown>): Promise<WebhookAckDto> {
    const ack = await this.dataSource.transaction(async (manager) => {
      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(WebhookEvent)
        // Cast: o tipo profundo do TypeORM não aceita Record<string, unknown> em colunas jsonb.
        .values({
          provider: WEBHOOK_PROVIDER,
          eventId: event.id,
          type: event.type,
          payload: rawPayload,
        } as QueryDeepPartialEntity<WebhookEvent>)
        .orIgnore()
        .returning(['id'])
        .execute();

      const row = (inserted.raw as Array<{ id: string }>)[0];
      if (!row) {
        return { received: true as const, duplicate: true, result: null };
      }

      const { result, paymentId } = await this.payments.applyExternalStatus(
        manager,
        event.data.id,
        event.data.status,
        { webhookEventId: event.id, webhookType: event.type },
      );
      await manager.update(WebhookEvent, { id: row.id }, { result, paymentId });
      return { received: true as const, duplicate: false, result };
    });

    this.logger.info(
      { eventId: event.id, type: event.type, gatewayPaymentId: event.data.id, ...ack },
      'Webhook processado',
    );
    return ack;
  }
}
