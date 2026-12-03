import { InvalidStatusTransitionError } from '../../common/errors/domain.errors';

export enum PaymentStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  DECLINED = 'declined',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
  REFUNDED = 'refunded',
}

/**
 * Máquina de estados do pagamento.
 *
 *   pending ──► approved ──► refunded
 *      │
 *      ├──► declined
 *      ├──► failed      (erro de integração com o gateway)
 *      ├──► cancelled
 *      └──► expired
 *
 * O sandbox do Juntos Se Faz não valida transições, por isso a regra
 * fica aqui: a API local é a fonte de verdade do estado.
 */
const ALLOWED_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  [PaymentStatus.PENDING]: [
    PaymentStatus.APPROVED,
    PaymentStatus.DECLINED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.APPROVED]: [PaymentStatus.REFUNDED],
  [PaymentStatus.DECLINED]: [],
  [PaymentStatus.FAILED]: [],
  [PaymentStatus.CANCELLED]: [],
  [PaymentStatus.EXPIRED]: [],
  [PaymentStatus.REFUNDED]: [],
};

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: PaymentStatus, to: PaymentStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidStatusTransitionError(from, to);
  }
}

export function isFinal(status: PaymentStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}

const GATEWAY_STATUS_MAP: Readonly<Record<string, PaymentStatus>> = {
  pending: PaymentStatus.PENDING,
  approved: PaymentStatus.APPROVED,
  confirmed: PaymentStatus.APPROVED,
  captured: PaymentStatus.APPROVED,
  declined: PaymentStatus.DECLINED,
  failed: PaymentStatus.FAILED,
  cancelled: PaymentStatus.CANCELLED,
  canceled: PaymentStatus.CANCELLED,
  expired: PaymentStatus.EXPIRED,
  refunded: PaymentStatus.REFUNDED,
};

/** Converte o status textual do gateway para o status interno; `null` se desconhecido. */
export function mapGatewayStatus(gatewayStatus: string): PaymentStatus | null {
  return GATEWAY_STATUS_MAP[gatewayStatus.toLowerCase()] ?? null;
}
