import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { AuthUser } from '../auth/auth-user';
import {
  ConcurrentUpdateError,
  IdempotencyKeyReusedError,
  ResourceNotFoundError,
} from '../common/errors/domain.errors';
import { isUniqueViolation } from '../common/http/pg-errors';
import { GatewayError } from '../gateway/gateway.errors';
import { GatewayAction, PAYMENT_GATEWAY, PaymentGateway } from '../gateway/payment-gateway.port';
import { ProductsService } from '../products/products.service';
import { UsersService } from '../users/users.service';
import { calculateTotalCents } from './domain/money';
import {
  PaymentStatus,
  assertTransition,
  canTransition,
  mapGatewayStatus,
} from './domain/payment-status';
import { CreatePaymentDto, SimulatePaymentDto } from './dto/create-payment.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import { PaymentEvent, PaymentEventSource } from './entities/payment-event.entity';
import { Payment } from './entities/payment.entity';

export interface CreatePaymentResult {
  payment: Payment;
  /** true quando a resposta veio de uma requisição anterior com a mesma Idempotency-Key. */
  replayed: boolean;
}

export type ExternalStatusResult =
  | 'processed'
  | 'ignored_unknown_payment'
  | 'ignored_unknown_status'
  | 'ignored_same_status'
  | 'ignored_invalid_transition';

type MutableFields = Partial<Pick<Payment, 'failureCode' | 'failureMessage'>>;

const SIMULATION_TARGETS: Record<SimulatePaymentDto['outcome'], [GatewayAction, PaymentStatus]> = {
  approve: ['approve', PaymentStatus.APPROVED],
  decline: ['decline', PaymentStatus.DECLINED],
  expire: ['expire', PaymentStatus.EXPIRED],
};

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(PaymentEvent) private readonly events: Repository<PaymentEvent>,
    private readonly dataSource: DataSource,
    private readonly products: ProductsService,
    private readonly users: UsersService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @InjectPinoLogger(PaymentsService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Fluxo de criação:
   * 1. idempotência: mesma chave + mesmo corpo devolve o pagamento já criado;
   * 2. valor calculado no servidor a partir do preço do produto (nunca vem do cliente);
   * 3. grava o pagamento como `pending` ANTES de chamar o gateway (nada se perde se o processo cair);
   * 4. chama o gateway; em falha de integração o pagamento vira `failed` com o motivo.
   */
  async create(
    user: AuthUser,
    dto: CreatePaymentDto,
    idempotencyKey?: string,
  ): Promise<CreatePaymentResult> {
    const requestHash = hashRequest(dto);

    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(user.id, idempotencyKey);
      if (existing) return this.replay(existing, requestHash, idempotencyKey);
    }

    const product = await this.products.findPurchasable(dto.productId);
    const customer = await this.users.findById(user.id);
    const amountCents = calculateTotalCents(product.priceCents, dto.quantity);

    let payment: Payment;
    try {
      payment = await this.dataSource.transaction(async (manager) => {
        const created = await manager.save(
          manager.create(Payment, {
            userId: user.id,
            productId: product.id,
            quantity: dto.quantity,
            amountCents,
            currency: 'BRL',
            method: dto.method,
            status: PaymentStatus.PENDING,
            gateway: this.gateway.name,
            gatewayPaymentId: null,
            pixCode: null,
            idempotencyKey: idempotencyKey ?? null,
            requestHash: idempotencyKey ? requestHash : null,
            failureCode: null,
            failureMessage: null,
          }),
        );
        await manager.insert(PaymentEvent, {
          paymentId: created.id,
          fromStatus: null,
          toStatus: PaymentStatus.PENDING,
          source: 'api',
          detail: null,
        });
        return created;
      });
    } catch (err) {
      // Duas requisições simultâneas com a mesma chave: a segunda perde na constraint UNIQUE.
      if (idempotencyKey && isUniqueViolation(err, 'uq_payments_user_idempotency_key')) {
        const existing = await this.findByIdempotencyKey(user.id, idempotencyKey);
        if (existing) return this.replay(existing, requestHash, idempotencyKey);
      }
      throw err;
    }
    payment.product = product;

    try {
      const gatewayPayment = await this.gateway.createPayment({
        amountCents,
        currency: 'BRL',
        method: dto.method,
        description: `${product.name} x${dto.quantity}`,
        reference: payment.id,
        customer: { id: customer.id, name: customer.name, email: customer.email },
      });

      await this.payments.update(
        { id: payment.id },
        { gatewayPaymentId: gatewayPayment.id, pixCode: gatewayPayment.pixCode },
      );
      payment.gatewayPaymentId = gatewayPayment.id;
      payment.pixCode = gatewayPayment.pixCode;

      const reported = mapGatewayStatus(gatewayPayment.status);
      if (reported && reported !== PaymentStatus.PENDING && canTransition(payment.status, reported)) {
        await this.transition(payment, reported, 'gateway', {}, { gatewayStatus: gatewayPayment.status });
      }

      this.logger.info(
        { paymentId: payment.id, gatewayPaymentId: gatewayPayment.id, status: payment.status },
        'Pagamento criado no gateway',
      );
      return { payment, replayed: false };
    } catch (err) {
      const gatewayError = err instanceof GatewayError ? err : null;
      try {
        await this.transition(
          payment,
          PaymentStatus.FAILED,
          'gateway',
          {
            failureCode: gatewayError?.code ?? 'internal_error',
            failureMessage: (gatewayError?.message ?? 'Erro inesperado ao criar o pagamento').slice(0, 500),
          },
          gatewayError ? { kind: gatewayError.kind, ...gatewayError.details } : null,
        );
      } catch (markErr) {
        // Não mascara o erro original; o pagamento fica `pending` e aparece nos logs para conciliação.
        this.logger.error(
          { paymentId: payment.id, err: String(markErr) },
          'Não foi possível marcar o pagamento como failed',
        );
      }
      throw gatewayError ? gatewayError.withPaymentId(payment.id) : err;
    }
  }

  async list(
    userId: string,
    query: ListPaymentsQueryDto,
  ): Promise<{ data: Payment[]; total: number; page: number; limit: number }> {
    const qb = this.payments
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.product', 'product')
      .where('p.userId = :userId', { userId });

    if (query.status) qb.andWhere('p.status = :status', { status: query.status });
    if (query.productId) qb.andWhere('p.productId = :productId', { productId: query.productId });
    if (query.createdFrom) qb.andWhere('p.createdAt >= :from', { from: new Date(query.createdFrom) });
    if (query.createdTo) qb.andWhere('p.createdAt < :to', { to: new Date(query.createdTo) });

    const [data, total] = await qb
      .orderBy('p.createdAt', 'DESC')
      .addOrderBy('p.id', 'DESC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();

    return { data, total, page: query.page, limit: query.limit };
  }

  /** Busca um pagamento do usuário. Pagamentos de outros usuários respondem 404 (não vaza existência). */
  async findOwned(userId: string, id: string): Promise<Payment> {
    const payment = await this.payments.findOne({
      where: { id, userId },
      relations: { product: true },
    });
    if (!payment) throw new ResourceNotFoundError('payment', id);
    return payment;
  }

  async listEvents(userId: string, id: string): Promise<PaymentEvent[]> {
    await this.findOwned(userId, id);
    return this.events.find({ where: { paymentId: id }, order: { createdAt: 'ASC' } });
  }

  cancel(userId: string, id: string): Promise<Payment> {
    return this.runGatewayAction(userId, id, 'cancel', PaymentStatus.CANCELLED, 'api');
  }

  refund(userId: string, id: string): Promise<Payment> {
    return this.runGatewayAction(userId, id, 'refund', PaymentStatus.REFUNDED, 'api');
  }

  simulate(userId: string, id: string, outcome: SimulatePaymentDto['outcome']): Promise<Payment> {
    const [action, target] = SIMULATION_TARGETS[outcome];
    return this.runGatewayAction(userId, id, action, target, 'simulation');
  }

  /**
   * Aplica um status informado pelo gateway (webhook) dentro da transação recebida.
   * Usa lock pessimista para serializar notificações concorrentes do mesmo pagamento.
   */
  async applyExternalStatus(
    manager: EntityManager,
    gatewayPaymentId: string,
    gatewayStatus: string,
    detail: Record<string, unknown>,
  ): Promise<{ result: ExternalStatusResult; paymentId: string | null }> {
    const payment = await manager
      .getRepository(Payment)
      .createQueryBuilder('p')
      .setLock('pessimistic_write')
      .where('p.gatewayPaymentId = :gatewayPaymentId', { gatewayPaymentId })
      .getOne();

    if (!payment) return { result: 'ignored_unknown_payment', paymentId: null };

    const target = mapGatewayStatus(gatewayStatus);
    if (!target) return { result: 'ignored_unknown_status', paymentId: payment.id };
    if (target === payment.status) return { result: 'ignored_same_status', paymentId: payment.id };
    if (!canTransition(payment.status, target)) {
      this.logger.warn(
        { paymentId: payment.id, from: payment.status, to: target },
        'Webhook com transição inválida ignorado',
      );
      return { result: 'ignored_invalid_transition', paymentId: payment.id };
    }

    await this.transition(payment, target, 'webhook', {}, detail, manager);
    return { result: 'processed', paymentId: payment.id };
  }

  private async runGatewayAction(
    userId: string,
    id: string,
    action: GatewayAction,
    target: PaymentStatus,
    source: PaymentEventSource,
  ): Promise<Payment> {
    const payment = await this.findOwned(userId, id);
    // Valida a transição localmente antes de qualquer chamada externa.
    assertTransition(payment.status, target);
    if (!payment.gatewayPaymentId) throw new ConcurrentUpdateError(payment.id);

    const result = await this.gateway
      .performAction(payment.gatewayPaymentId, action)
      .catch((err: unknown) => {
        throw err instanceof GatewayError ? err.withPaymentId(payment.id) : err;
      });

    if (mapGatewayStatus(result.status) !== target) {
      this.logger.error(
        { paymentId: payment.id, action, gatewayStatus: result.status },
        'Gateway respondeu com status diferente do esperado',
      );
      throw new GatewayError('invalid_response', { paymentId: payment.id });
    }

    return this.transition(payment, target, source, {}, { gatewayAction: action, gatewayStatus: result.status });
  }

  /**
   * Única forma de mudar o status. O UPDATE condicional (WHERE status = atual)
   * funciona como lock otimista: se outra operação mudou o pagamento antes,
   * nada é alterado e retornamos 409. O evento de histórico é gravado na mesma transação.
   */
  private async transition(
    payment: Payment,
    to: PaymentStatus,
    source: PaymentEventSource,
    fields: MutableFields = {},
    detail: Record<string, unknown> | null = null,
    manager?: EntityManager,
  ): Promise<Payment> {
    const from = payment.status;
    assertTransition(from, to);

    const run = async (m: EntityManager) => {
      const result = await m
        .createQueryBuilder()
        .update(Payment)
        .set({ status: to, ...fields })
        .where('id = :id AND status = :from', { id: payment.id, from })
        .execute();
      if (!result.affected) throw new ConcurrentUpdateError(payment.id);
      // Cast: o tipo profundo do TypeORM não aceita Record<string, unknown> em colunas jsonb.
      const event = { paymentId: payment.id, fromStatus: from, toStatus: to, source, detail };
      await m.insert(PaymentEvent, event as QueryDeepPartialEntity<PaymentEvent>);
    };
    if (manager) await run(manager);
    else await this.dataSource.transaction(run);

    Object.assign(payment, { status: to, ...fields, updatedAt: new Date() });
    this.logger.info({ paymentId: payment.id, from, to, source }, 'Status do pagamento alterado');
    return payment;
  }

  private findByIdempotencyKey(userId: string, idempotencyKey: string): Promise<Payment | null> {
    return this.payments.findOne({
      where: { userId, idempotencyKey },
      relations: { product: true },
    });
  }

  private replay(existing: Payment, requestHash: string, idempotencyKey: string): CreatePaymentResult {
    if (existing.requestHash !== requestHash) throw new IdempotencyKeyReusedError(idempotencyKey);
    this.logger.info({ paymentId: existing.id }, 'Requisição idempotente repetida; devolvendo resultado anterior');
    return { payment: existing, replayed: true };
  }
}

/** Hash canônico do corpo (campos já normalizados pelo ValidationPipe). */
export function hashRequest(dto: CreatePaymentDto): string {
  const canonical = JSON.stringify({
    productId: dto.productId.toLowerCase(),
    quantity: dto.quantity,
    method: dto.method,
  });
  return createHash('sha256').update(canonical).digest('hex');
}
