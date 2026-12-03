import { GatewayError } from '../gateway.errors';
import { CreateGatewayPaymentInput } from '../payment-gateway.port';
import { JuntosSeFazClient } from './juntosefaz.client';

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const input: CreateGatewayPaymentInput = {
  amountCents: 3990,
  currency: 'BRL',
  method: 'pix',
  description: 'E-book: APIs com NestJS x1',
  reference: 'pay-123',
  customer: { id: 'user-1', name: 'Maria', email: 'maria@example.com' },
};

function makeClient(fetchFn: jest.Mock) {
  return new JuntosSeFazClient({
    baseUrl: 'https://gateway.test/api/v1/',
    apiToken: 'token-secreto',
    timeoutMs: 50,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    fetchFn: fetchFn as unknown as typeof fetch,
  });
}

describe('JuntosSeFazClient', () => {
  describe('createPayment', () => {
    it('envia o valor em reais, autenticação Bearer e mapeia a resposta', async () => {
      const fetchFn = jest.fn().mockResolvedValue(
        jsonResponse(201, {
          id: 'payments_abc',
          status: 'pending',
          pix_code: 'SIMULATED_PIX_NOT_PAYABLE_payments_abc',
          environment: 'staging',
        }),
      );

      const result = await makeClient(fetchFn).createPayment(input);

      expect(result).toMatchObject({
        id: 'payments_abc',
        status: 'pending',
        pixCode: 'SIMULATED_PIX_NOT_PAYABLE_payments_abc',
      });
      const [url, init] = fetchFn.mock.calls[0];
      expect(url).toBe('https://gateway.test/api/v1/payments');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer token-secreto');
      expect(JSON.parse(init.body)).toEqual({
        amount: 39.9,
        currency: 'BRL',
        method: 'pix',
        description: 'E-book: APIs com NestJS x1',
        reference: 'pay-123',
        customer_id: 'user-1',
        name: 'Maria',
        email: 'maria@example.com',
      });
    });

    it('não repete a criação em erro 5xx (evita cobrança duplicada)', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(500, { error: 'request_error' }));

      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({
        kind: 'unavailable',
        httpStatus: 502,
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it.each<[number, Record<string, unknown>, string]>([
      [401, { error: 'invalid_token' }, 'auth'],
      [422, { error: 'invalid_amount' }, 'rejected'],
      [400, { error: 'request_error' }, 'rejected'],
      [429, {}, 'rate_limited'],
      [503, { error: 'sandbox_unavailable' }, 'unavailable'],
    ])('HTTP %d vira GatewayError "%s"', async (status, body, kind) => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(status, body));
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({ kind });
    });

    it('expõe o código de erro do gateway', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(422, { error: 'invalid_amount' }));
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({
        code: 'gateway_rejected',
        details: { gatewayErrorCode: 'invalid_amount' },
      });
    });

    it('converte timeout em GatewayError "timeout" (HTTP 504)', async () => {
      const fetchFn = jest.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({
        kind: 'timeout',
        httpStatus: 504,
      });
    });

    it('converte erro de rede em "unavailable"', async () => {
      const fetchFn = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toBeInstanceOf(GatewayError);
    });

    it('rejeita resposta 2xx sem id/status', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(201, { foo: 'bar' }));
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({
        kind: 'invalid_response',
      });
    });

    it('rejeita resposta 2xx com corpo que não é JSON', async () => {
      const fetchFn = jest.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
      await expect(makeClient(fetchFn).createPayment(input)).rejects.toMatchObject({
        kind: 'invalid_response',
      });
    });
  });

  describe('performAction', () => {
    it('chama POST /payments/:id/:action', async () => {
      const fetchFn = jest
        .fn()
        .mockResolvedValue(jsonResponse(200, { id: 'payments_abc', status: 'approved' }));

      const result = await makeClient(fetchFn).performAction('payments_abc', 'approve');

      expect(result.status).toBe('approved');
      expect(fetchFn.mock.calls[0][0]).toBe('https://gateway.test/api/v1/payments/payments_abc/approve');
    });

    it('repete em falha transitória e conclui na tentativa seguinte', async () => {
      const fetchFn = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(502, { error: 'request_error' }))
        .mockResolvedValueOnce(jsonResponse(200, { id: 'payments_abc', status: 'refunded' }));

      const result = await makeClient(fetchFn).performAction('payments_abc', 'refund');

      expect(result.status).toBe('refunded');
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('desiste após esgotar as tentativas', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(500, { error: 'request_error' }));
      await expect(makeClient(fetchFn).performAction('x', 'cancel')).rejects.toMatchObject({
        kind: 'unavailable',
      });
      expect(fetchFn).toHaveBeenCalledTimes(3);
    });

    it('não repete erros não transitórios', async () => {
      const fetchFn = jest.fn().mockResolvedValue(jsonResponse(401, { error: 'invalid_token' }));
      await expect(makeClient(fetchFn).performAction('x', 'approve')).rejects.toMatchObject({
        kind: 'auth',
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });
  });
});
