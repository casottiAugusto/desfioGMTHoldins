import { PinoLogger } from 'nestjs-pino';
import { DataSource, Repository } from 'typeorm';
import {
  ConcurrentUpdateError,
  IdempotencyKeyReusedError,
  InvalidStatusTransitionError,
  ProductUnavailableError,
  ResourceNotFoundError,
} from '../common/errors/domain.errors';
import { GatewayError } from '../gateway/gateway.errors';
import { PaymentGateway } from '../gateway/payment-gateway.port';
import { Product } from '../products/product.entity';
import { ProductsService } from '../products/products.service';
import { UsersService } from '../users/users.service';
import { PaymentStatus } from './domain/payment-status';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { PaymentEvent } from './entities/payment-event.entity';
import { Payment } from './entities/payment.entity';
import { PaymentsService } from './payments.service';

type Row = Record<string, unknown>;

/** Banco em memória que imita o subconjunto do TypeORM usado pelo serviço. */
function createFakeDb() {
  const payments = new Map<string, Row>();
  const events: Row[] = [];
  let seq = 0;

  const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => row[k] === v);

  const updateQueryBuilder = () => {
    let values: Row = {};
    let params: Row = {};
    const qb = {
      update: () => qb,
      set: (v: Row) => ((values = v), qb),
      where: (_sql: string, p: Row) => ((params = p), qb),
      execute: async () => {
        const row = payments.get(params.id as string);
        if (!row || row.status !== params.from) return { affected: 0 };
        Object.assign(row, values, { updatedAt: new Date() });
        return { affected: 1 };
      },
    };
    return qb;
  };

  const lockQueryBuilder = () => {
    let params: Row = {};
    const qb = {
      setLock: () => qb,
      where: (_sql: string, p: Row) => ((params = p), qb),
      getOne: async () => {
        const row = [...payments.values()].find((r) => r.gatewayPaymentId === params.gatewayPaymentId);
        return row ? { ...row } : null;
      },
    };
    return qb;
  };

  const manager = {
    create: (_entity: unknown, data: Row) => ({ ...data }),
    save: async (data: Row) => {
      const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
      const row = { ...data, id, createdAt: new Date(), updatedAt: new Date() };
      payments.set(id, row);
      return { ...row };
    },
    insert: async (_entity: unknown, data: Row) => {
      events.push(data);
    },
    createQueryBuilder: updateQueryBuilder,
    getRepository: () => ({ createQueryBuilder: lockQueryBuilder }),
  };

  const dataSource = { transaction: async (cb: (m: typeof manager) => unknown) => cb(manager) };

  const paymentsRepo = {
    update: async ({ id }: { id: string }, data: Row) => Object.assign(payments.get(id)!, data),
    findOne: async ({ where }: { where: Row }) => {
      const row = [...payments.values()].find((r) => matches(r, where));
      return row ? { ...row } : null;
    },
  };
  const eventsRepo = {
    find: async ({ where }: { where: Row }) => events.filter((e) => matches(e, where)),
  };

  return { payments, events, manager, dataSource, paymentsRepo, eventsRepo };
}

const PRODUCT: Product = {
  id: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01',
  sku: 'EBOOK-NEST',
  name: 'E-book: APIs com NestJS',
  description: '...',
  priceCents: 3990,
  active: true,
  createdAt: new Date(),
};

const USER = { id: 'user-1', email: 'maria@example.com' };

function dto(overrides: Partial<CreatePaymentDto> = {}): CreatePaymentDto {
  return Object.assign(new CreatePaymentDto(), { productId: PRODUCT.id, quantity: 1, method: 'pix' }, overrides);
}

function setup() {
  const db = createFakeDb();
  const gateway = {
    name: 'juntosefaz',
    createPayment: jest.fn().mockResolvedValue({
      id: 'payments_abc',
      status: 'pending',
      pixCode: 'SIMULATED_PIX',
      raw: {},
    }),
    performAction: jest.fn(),
  };
  const products = { findPurchasable: jest.fn().mockResolvedValue(PRODUCT) };
  const users = {
    findById: jest.fn().mockResolvedValue({ id: USER.id, name: 'Maria', email: USER.email }),
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

  const service = new PaymentsService(
    db.paymentsRepo as unknown as Repository<Payment>,
    db.eventsRepo as unknown as Repository<PaymentEvent>,
    db.dataSource as unknown as DataSource,
    products as unknown as ProductsService,
    users as unknown as UsersService,
    gateway as unknown as PaymentGateway,
    logger as unknown as PinoLogger,
  );
  return { service, db, gateway, products };
}

describe('PaymentsService', () => {
  describe('create', () => {
    it('calcula o valor no servidor, grava pending e registra o ID do gateway', async () => {
      const { service, db, gateway } = setup();

      const { payment, replayed } = await service.create(USER, dto({ quantity: 3 }));

      expect(replayed).toBe(false);
      expect(payment).toMatchObject({
        status: PaymentStatus.PENDING,
        amountCents: 11970,
        gatewayPaymentId: 'payments_abc',
        pixCode: 'SIMULATED_PIX',
      });
      expect(gateway.createPayment).toHaveBeenCalledWith(
        expect.objectContaining({ amountCents: 11970, reference: payment.id, method: 'pix' }),
      );
      expect(db.payments.get(payment.id)).toMatchObject({ gatewayPaymentId: 'payments_abc' });
      expect(db.events).toEqual([
        expect.objectContaining({ fromStatus: null, toStatus: 'pending', source: 'api' }),
      ]);
    });

    it('aplica o status devolvido pelo gateway na criação (ex.: approved)', async () => {
      const { service, gateway, db } = setup();
      gateway.createPayment.mockResolvedValue({ id: 'payments_ok', status: 'approved', pixCode: null, raw: {} });

      const { payment } = await service.create(USER, dto());

      expect(payment.status).toBe(PaymentStatus.APPROVED);
      expect(db.events.map((e) => e.toStatus)).toEqual(['pending', 'approved']);
    });

    it('marca como failed e propaga o erro quando o gateway falha', async () => {
      const { service, gateway, db } = setup();
      gateway.createPayment.mockRejectedValue(new GatewayError('unavailable', { gatewayHttpStatus: 500 }));

      const error = await service.create(USER, dto()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(GatewayError);
      const paymentId = (error as GatewayError).details?.paymentId as string;
      expect(db.payments.get(paymentId)).toMatchObject({
        status: 'failed',
        failureCode: 'gateway_unavailable',
      });
      expect(db.events.map((e) => e.toStatus)).toEqual(['pending', 'failed']);
    });

    it('não chama o gateway se o produto estiver indisponível', async () => {
      const { service, gateway, products, db } = setup();
      products.findPurchasable.mockRejectedValue(new ProductUnavailableError(PRODUCT.id));

      await expect(service.create(USER, dto())).rejects.toBeInstanceOf(ProductUnavailableError);
      expect(gateway.createPayment).not.toHaveBeenCalled();
      expect(db.payments.size).toBe(0);
    });

    describe('idempotência', () => {
      it('mesma chave e mesmo corpo devolve o pagamento original sem nova cobrança', async () => {
        const { service, gateway } = setup();

        const first = await service.create(USER, dto(), 'chave-idempotente-1');
        const second = await service.create(USER, dto(), 'chave-idempotente-1');

        expect(second.replayed).toBe(true);
        expect(second.payment.id).toBe(first.payment.id);
        expect(gateway.createPayment).toHaveBeenCalledTimes(1);
      });

      it('mesma chave com corpo diferente é rejeitada', async () => {
        const { service } = setup();
        await service.create(USER, dto(), 'chave-idempotente-2');

        await expect(
          service.create(USER, dto({ quantity: 2 }), 'chave-idempotente-2'),
        ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
      });

      it('chave igual de outro usuário não colide', async () => {
        const { service, gateway } = setup();
        await service.create(USER, dto(), 'chave-compartilhada');
        const other = await service.create({ id: 'user-2', email: 'joao@example.com' }, dto(), 'chave-compartilhada');

        expect(other.replayed).toBe(false);
        expect(gateway.createPayment).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('ações', () => {
    it('cancela um pagamento pendente via gateway', async () => {
      const { service, gateway } = setup();
      const { payment } = await service.create(USER, dto());
      gateway.performAction.mockResolvedValue({ id: 'payments_abc', status: 'cancelled', pixCode: null, raw: {} });

      const result = await service.cancel(USER.id, payment.id);

      expect(gateway.performAction).toHaveBeenCalledWith('payments_abc', 'cancel');
      expect(result.status).toBe(PaymentStatus.CANCELLED);
    });

    it('bloqueia transição inválida sem chamar o gateway', async () => {
      const { service, gateway } = setup();
      const { payment } = await service.create(USER, dto());

      await expect(service.refund(USER.id, payment.id)).rejects.toBeInstanceOf(InvalidStatusTransitionError);
      expect(gateway.performAction).not.toHaveBeenCalled();
    });

    it('simula aprovação e depois permite o estorno', async () => {
      const { service, gateway, db } = setup();
      const { payment } = await service.create(USER, dto());

      gateway.performAction.mockResolvedValueOnce({ id: 'payments_abc', status: 'approved', pixCode: null, raw: {} });
      await service.simulate(USER.id, payment.id, 'approve');
      gateway.performAction.mockResolvedValueOnce({ id: 'payments_abc', status: 'refunded', pixCode: null, raw: {} });
      const refunded = await service.refund(USER.id, payment.id);

      expect(refunded.status).toBe(PaymentStatus.REFUNDED);
      expect(db.events.map((e) => `${e.source}:${e.toStatus}`)).toEqual([
        'api:pending',
        'simulation:approved',
        'api:refunded',
      ]);
    });

    it('recusa resposta do gateway com status diferente do esperado', async () => {
      const { service, gateway, db } = setup();
      const { payment } = await service.create(USER, dto());
      gateway.performAction.mockResolvedValue({ id: 'payments_abc', status: 'pending', pixCode: null, raw: {} });

      await expect(service.cancel(USER.id, payment.id)).rejects.toMatchObject({ kind: 'invalid_response' });
      expect(db.payments.get(payment.id)?.status).toBe('pending');
    });

    it('detecta atualização concorrente (lock otimista)', async () => {
      const { service, gateway, db } = setup();
      const { payment } = await service.create(USER, dto());
      gateway.performAction.mockImplementation(async () => {
        // Enquanto o gateway respondia, outro processo (ex.: webhook) aprovou o pagamento.
        db.payments.get(payment.id)!.status = 'approved';
        return { id: 'payments_abc', status: 'cancelled', pixCode: null, raw: {} };
      });

      await expect(service.cancel(USER.id, payment.id)).rejects.toBeInstanceOf(ConcurrentUpdateError);
    });

    it('não expõe pagamento de outro usuário', async () => {
      const { service } = setup();
      const { payment } = await service.create(USER, dto());

      await expect(service.findOwned('user-2', payment.id)).rejects.toBeInstanceOf(ResourceNotFoundError);
    });
  });

  describe('applyExternalStatus (webhook)', () => {
    it('aplica transição válida', async () => {
      const { service, db } = setup();
      const { payment } = await service.create(USER, dto());

      const res = await service.applyExternalStatus(db.manager as never, 'payments_abc', 'approved', {});

      expect(res).toEqual({ result: 'processed', paymentId: payment.id });
      expect(db.payments.get(payment.id)?.status).toBe('approved');
    });

    it.each([
      ['payments_inexistente', 'approved', 'ignored_unknown_payment'],
      ['payments_abc', 'pending', 'ignored_same_status'],
      ['payments_abc', 'updated', 'ignored_unknown_status'],
      ['payments_abc', 'refunded', 'ignored_invalid_transition'],
    ])('gatewayId=%s status=%s -> %s', async (gatewayId, status, expected) => {
      const { service, db } = setup();
      await service.create(USER, dto());

      const res = await service.applyExternalStatus(db.manager as never, gatewayId, status, {});

      expect(res.result).toBe(expected);
    });
  });
});
