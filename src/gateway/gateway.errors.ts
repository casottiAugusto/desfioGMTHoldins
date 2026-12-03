import { DomainError } from '../common/errors/domain.errors';

export type GatewayErrorKind =
  | 'timeout'
  | 'unavailable'
  | 'rate_limited'
  | 'auth'
  | 'rejected'
  | 'invalid_response';

const HTTP_STATUS_BY_KIND: Record<GatewayErrorKind, number> = {
  timeout: 504,
  unavailable: 502,
  rate_limited: 503,
  auth: 502,
  rejected: 502,
  invalid_response: 502,
};

const MESSAGE_BY_KIND: Record<GatewayErrorKind, string> = {
  timeout: 'O gateway de pagamento não respondeu a tempo',
  unavailable: 'O gateway de pagamento está indisponível',
  rate_limited: 'Limite de requisições do gateway de pagamento atingido; tente novamente em instantes',
  auth: 'Falha de autenticação com o gateway de pagamento',
  rejected: 'O gateway de pagamento rejeitou a operação',
  invalid_response: 'O gateway de pagamento retornou uma resposta inesperada',
};

/**
 * Erro de integração com o gateway. Credenciais inválidas viram 502
 * (problema nosso de configuração, não do cliente da API) e o detalhe
 * técnico fica só nos logs.
 */
export class GatewayError extends DomainError {
  readonly code: string;
  readonly httpStatus: number;

  constructor(
    readonly kind: GatewayErrorKind,
    readonly context: {
      gatewayHttpStatus?: number;
      gatewayErrorCode?: string;
      retryAfterSeconds?: number;
      paymentId?: string;
      cause?: unknown;
    } = {},
  ) {
    super(MESSAGE_BY_KIND[kind], {
      ...(context.gatewayErrorCode ? { gatewayErrorCode: context.gatewayErrorCode } : {}),
      ...(context.paymentId ? { paymentId: context.paymentId } : {}),
      ...(context.retryAfterSeconds ? { retryAfterSeconds: context.retryAfterSeconds } : {}),
    });
    this.code = `gateway_${kind}`;
    this.httpStatus = HTTP_STATUS_BY_KIND[kind];
  }

  /** Erros transitórios podem ser repetidos com segurança em operações idempotentes. */
  get retryable(): boolean {
    return this.kind === 'timeout' || this.kind === 'unavailable' || this.kind === 'rate_limited';
  }

  withPaymentId(paymentId: string): GatewayError {
    return new GatewayError(this.kind, { ...this.context, paymentId });
  }
}
