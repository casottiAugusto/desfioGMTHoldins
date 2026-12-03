/**
 * Porta (interface) que o domínio de pagamentos usa para falar com
 * qualquer gateway. A implementação concreta (Juntos Se Faz) é injetada
 * pelo token PAYMENT_GATEWAY, o que facilita testes e troca de provedor.
 */
export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export type GatewayAction = 'approve' | 'decline' | 'cancel' | 'refund' | 'expire';

export interface CreateGatewayPaymentInput {
  /** Valor em centavos; a conversão para o formato do gateway é responsabilidade do adaptador. */
  amountCents: number;
  currency: string;
  method: 'pix';
  description: string;
  /** Identificador nosso, enviado como referência para conciliação. */
  reference: string;
  customer: { id: string; name: string; email: string };
}

export interface GatewayPayment {
  id: string;
  /** Status textual devolvido pelo gateway (ex.: pending, approved). */
  status: string;
  pixCode: string | null;
  raw: Record<string, unknown>;
}

export interface PaymentGateway {
  readonly name: string;
  createPayment(input: CreateGatewayPaymentInput): Promise<GatewayPayment>;
  performAction(gatewayPaymentId: string, action: GatewayAction): Promise<GatewayPayment>;
}
