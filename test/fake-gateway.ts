import { GatewayError } from '../src/gateway/gateway.errors';
import {
  CreateGatewayPaymentInput,
  GatewayAction,
  GatewayPayment,
  PaymentGateway,
} from '../src/gateway/payment-gateway.port';

const ACTION_STATUS: Record<GatewayAction, string> = {
  approve: 'approved',
  decline: 'declined',
  cancel: 'cancelled',
  refund: 'refunded',
  expire: 'expired',
};

/** Substitui o Juntos Se Faz nos testes e2e: determinístico e sem rede. */
export class FakeGateway implements PaymentGateway {
  readonly name = 'juntosefaz';
  readonly created: CreateGatewayPaymentInput[] = [];
  private seq = 0;
  private nextError: GatewayError | null = null;

  failNextWith(error: GatewayError): void {
    this.nextError = error;
  }

  async createPayment(input: CreateGatewayPaymentInput): Promise<GatewayPayment> {
    if (this.nextError) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }
    this.created.push(input);
    const id = `payments_fake_${++this.seq}`;
    return { id, status: 'pending', pixCode: `SIMULATED_PIX_NOT_PAYABLE_${id}`, raw: {} };
  }

  async performAction(gatewayPaymentId: string, action: GatewayAction): Promise<GatewayPayment> {
    return { id: gatewayPaymentId, status: ACTION_STATUS[action], pixCode: null, raw: {} };
  }
}
