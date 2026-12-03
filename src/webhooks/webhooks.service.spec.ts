import { PinoLogger } from 'nestjs-pino';
import { DataSource } from 'typeorm';
import { PaymentsService } from '../payments/payments.service';
import { GatewayWebhookDto } from './dto/gateway-webhook.dto';
import { WebhooksService } from './webhooks.service';

function setup() {
  const seen = new Set<string>();
  const stored: Record<string, unknown>[] = [];
  const update = jest.fn();

  const manager = {
    createQueryBuilder: () => {
      let values: Record<string, unknown> = {};
      const qb = {
        insert: () => qb,
        into: () => qb,
        values: (v: Record<string, unknown>) => ((values = v), qb),
        orIgnore: () => qb,
        returning: () => qb,
        // Imita INSERT ... ON CONFLICT (provider, event_id) DO NOTHING RETURNING id
        execute: async () => {
          const key = `${values.provider}:${values.eventId}`;
          if (seen.has(key)) return { raw: [] };
          seen.add(key);
          stored.push(values);
          return { raw: [{ id: `row-${stored.length}` }] };
        },
      };
      return qb;
    },
    update,
  };
  const dataSource = { transaction: async (cb: (m: typeof manager) => unknown) => cb(manager) };
  const payments = {
    applyExternalStatus: jest.fn().mockResolvedValue({ result: 'processed', paymentId: 'pay-1' }),
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

  const service = new WebhooksService(
    dataSource as unknown as DataSource,
    payments as unknown as PaymentsService,
    logger as unknown as PinoLogger,
  );
  return { service, payments, update, stored };
}

const event: GatewayWebhookDto = {
  id: 'evt_1',
  type: 'payment.updated',
  data: { id: 'payments_abc', status: 'approved' },
};

describe('WebhooksService', () => {
  it('processa o evento, aplica o status e registra o resultado', async () => {
    const { service, payments, update, stored } = setup();

    const ack = await service.handle(event, { ...event, extra: 'campo do gateway' });

    expect(ack).toEqual({ received: true, duplicate: false, result: 'processed' });
    expect(payments.applyExternalStatus).toHaveBeenCalledWith(
      expect.anything(),
      'payments_abc',
      'approved',
      { webhookEventId: 'evt_1', webhookType: 'payment.updated' },
    );
    expect(update).toHaveBeenCalledWith(expect.anything(), { id: 'row-1' }, { result: 'processed', paymentId: 'pay-1' });
    expect(stored[0]).toMatchObject({ provider: 'juntosefaz', eventId: 'evt_1', payload: { extra: 'campo do gateway' } });
  });

  it('é idempotente: o mesmo evento entregue duas vezes é aplicado uma vez', async () => {
    const { service, payments } = setup();

    await service.handle(event, { ...event });
    const second = await service.handle(event, { ...event });

    expect(second).toEqual({ received: true, duplicate: true, result: null });
    expect(payments.applyExternalStatus).toHaveBeenCalledTimes(1);
  });
});
