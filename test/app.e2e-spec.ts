import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp, setupSwagger } from '../src/app.setup';
import { GatewayError } from '../src/gateway/gateway.errors';
import { PAYMENT_GATEWAY } from '../src/gateway/payment-gateway.port';
import { computeWebhookSignature } from '../src/webhooks/webhook-signature';
import { FakeGateway } from './fake-gateway';

const EBOOK_ID = '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01';
const CURSO_ID = '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e02';

describe('Loja Digital Pix API (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  const gateway = new FakeGateway();

  async function registerAndLogin(email: string): Promise<string> {
    await http
      .post('/api/v1/auth/register')
      .send({ name: 'Pessoa Teste', email, password: 'Senha1234' })
      .expect(201);
    const res = await http
      .post('/api/v1/auth/login')
      .send({ email, password: 'Senha1234' })
      .expect(200);
    return res.body.accessToken as string;
  }

  function signedWebhook(body: object, secret = process.env.WEBHOOK_SECRET!) {
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    return http
      .post('/api/v1/webhooks/juntosefaz')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Timestamp', ts)
      .set('X-Webhook-Signature', computeWebhookSignature(secret, ts, raw))
      .send(raw);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_GATEWAY)
      .useValue(gateway)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    setupSwagger(app);
    await app.init();

    await app
      .get(DataSource)
      .query('TRUNCATE webhook_events, payment_events, payments, users RESTART IDENTITY CASCADE');
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('documentação', () => {
    it('GET /docs/openapi.json expõe todos os endpoints', async () => {
      const res = await http.get('/docs/openapi.json').expect(200);
      expect(Object.keys(res.body.paths)).toEqual(
        expect.arrayContaining([
          '/api/v1/auth/register',
          '/api/v1/auth/login',
          '/api/v1/products',
          '/api/v1/payments',
          '/api/v1/payments/{id}',
          '/api/v1/payments/{id}/events',
          '/api/v1/payments/{id}/simulate',
          '/api/v1/webhooks/juntosefaz',
        ]),
      );
    });
  });

  describe('auth', () => {
    it('rejeita cadastro inválido com detalhes por campo', async () => {
      const res = await http
        .post('/api/v1/auth/register')
        .send({ name: 'A', email: 'nao-e-email', password: '123' })
        .expect(400);
      expect(res.body.error).toBe('validation_error');
      expect(res.body.details.map((d: { field: string }) => d.field)).toEqual(
        expect.arrayContaining(['name', 'email', 'password']),
      );
    });

    it('cadastra, impede e-mail duplicado e autentica', async () => {
      const token = await registerAndLogin('ana@example.com');
      await http
        .post('/api/v1/auth/register')
        .send({ name: 'Ana', email: 'ANA@example.com', password: 'Senha1234' })
        .expect(409);
      const me = await http.get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      expect(me.body).toMatchObject({ email: 'ana@example.com' });
      expect(me.body.passwordHash).toBeUndefined();
    });

    it('recusa senha errada com 401', async () => {
      await http
        .post('/api/v1/auth/login')
        .send({ email: 'ana@example.com', password: 'errada123' })
        .expect(401);
    });
  });

  describe('payments', () => {
    let token: string;
    let otherToken: string;

    beforeAll(async () => {
      token = await registerAndLogin('bruno@example.com');
      otherToken = await registerAndLogin('carla@example.com');
    });

    const auth = () => ({ Authorization: `Bearer ${token}` });

    it('exige autenticação', async () => {
      const res = await http.get('/api/v1/payments').expect(401);
      expect(res.body).toMatchObject({ statusCode: 401, error: 'unauthorized' });
    });

    it.each([
      [{ productId: 'nao-e-uuid' }, 'productId'],
      [{ productId: EBOOK_ID, quantity: 11 }, 'quantity'],
      [{ productId: EBOOK_ID, method: 'boleto' }, 'method'],
      [{ productId: EBOOK_ID, amountCents: 1 }, 'amountCents'],
    ])('valida o corpo %j (campo %s)', async (body, field) => {
      const res = await http.post('/api/v1/payments').set(auth()).send(body).expect(400);
      expect(res.body.error).toBe('validation_error');
      expect(JSON.stringify(res.body.details)).toContain(field);
    });

    it('retorna 404 para produto inexistente', async () => {
      await http
        .post('/api/v1/payments')
        .set(auth())
        .send({ productId: '00000000-0000-4000-8000-000000000000' })
        .expect(404);
    });

    it('cria pagamento com valor calculado no servidor e código Pix', async () => {
      const res = await http
        .post('/api/v1/payments')
        .set(auth())
        .send({ productId: CURSO_ID, quantity: 2 })
        .expect(201);

      expect(res.headers.location).toBe(`/api/v1/payments/${res.body.id}`);
      expect(res.body).toMatchObject({
        status: 'pending',
        amountCents: 29980,
        amount: '299.80',
        currency: 'BRL',
        method: 'pix',
        product: { id: CURSO_ID, name: 'Curso: Integração Pix na prática' },
        gateway: { name: 'juntosefaz' },
        failure: null,
      });
      expect(res.body.pixCode).toMatch(/^SIMULATED_PIX_NOT_PAYABLE_/);
      expect(gateway.created.at(-1)).toMatchObject({ amountCents: 29980, reference: res.body.id });
    });

    it('é idempotente com o header Idempotency-Key', async () => {
      const key = 'pedido-e2e-0001';
      const first = await http
        .post('/api/v1/payments')
        .set(auth())
        .set('Idempotency-Key', key)
        .send({ productId: EBOOK_ID })
        .expect(201);
      const replay = await http
        .post('/api/v1/payments')
        .set(auth())
        .set('Idempotency-Key', key)
        .send({ productId: EBOOK_ID })
        .expect(200);

      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.id).toBe(first.body.id);

      const conflict = await http
        .post('/api/v1/payments')
        .set(auth())
        .set('Idempotency-Key', key)
        .send({ productId: EBOOK_ID, quantity: 2 })
        .expect(422);
      expect(conflict.body.error).toBe('idempotency_key_reused');
    });

    it('percorre o ciclo pending → approved → refunded com histórico', async () => {
      const created = await http
        .post('/api/v1/payments')
        .set(auth())
        .send({ productId: EBOOK_ID })
        .expect(201);
      const id = created.body.id;

      await http.post(`/api/v1/payments/${id}/refund`).set(auth()).expect(409);
      const approved = await http
        .post(`/api/v1/payments/${id}/simulate`)
        .set(auth())
        .send({ outcome: 'approve' })
        .expect(200);
      expect(approved.body.status).toBe('approved');

      await http.post(`/api/v1/payments/${id}/cancel`).set(auth()).expect(409);
      const refunded = await http.post(`/api/v1/payments/${id}/refund`).set(auth()).expect(200);
      expect(refunded.body.status).toBe('refunded');

      const events = await http.get(`/api/v1/payments/${id}/events`).set(auth()).expect(200);
      expect(events.body.map((e: { toStatus: string }) => e.toStatus)).toEqual([
        'pending',
        'approved',
        'refunded',
      ]);
    });

    it('marca como failed e responde 502 quando o gateway falha', async () => {
      gateway.failNextWith(new GatewayError('unavailable', { gatewayHttpStatus: 500 }));

      const res = await http
        .post('/api/v1/payments')
        .set(auth())
        .send({ productId: EBOOK_ID })
        .expect(502);
      expect(res.body.error).toBe('gateway_unavailable');

      const payment = await http
        .get(`/api/v1/payments/${res.body.details.paymentId}`)
        .set(auth())
        .expect(200);
      expect(payment.body).toMatchObject({
        status: 'failed',
        failure: { code: 'gateway_unavailable' },
      });
    });

    it('lista com filtros e paginação, apenas do próprio usuário', async () => {
      const res = await http
        .get('/api/v1/payments')
        .query({ status: 'refunded', limit: 5 })
        .set(auth())
        .expect(200);
      expect(res.body.meta).toMatchObject({ page: 1, limit: 5, total: 1, totalPages: 1 });
      expect(res.body.data[0].status).toBe('refunded');

      const other = await http
        .get('/api/v1/payments')
        .set({ Authorization: `Bearer ${otherToken}` })
        .expect(200);
      expect(other.body.meta.total).toBe(0);
    });

    it('rejeita filtro inválido', async () => {
      await http.get('/api/v1/payments').query({ status: 'pago' }).set(auth()).expect(400);
      await http.get('/api/v1/payments').query({ limit: 1000 }).set(auth()).expect(400);
    });

    it('não revela pagamento de outro usuário', async () => {
      const created = await http
        .post('/api/v1/payments')
        .set(auth())
        .send({ productId: EBOOK_ID })
        .expect(201);
      await http
        .get(`/api/v1/payments/${created.body.id}`)
        .set({ Authorization: `Bearer ${otherToken}` })
        .expect(404);
    });

    describe('webhooks', () => {
      let paymentId: string;
      let gatewayPaymentId: string;

      beforeAll(async () => {
        const created = await http
          .post('/api/v1/payments')
          .set(auth())
          .send({ productId: EBOOK_ID })
          .expect(201);
        paymentId = created.body.id;
        gatewayPaymentId = created.body.gateway.paymentId;
      });

      const event = () => ({
        id: 'evt_e2e_1',
        type: 'payment.updated',
        data: { id: gatewayPaymentId, status: 'approved' },
      });

      it('rejeita assinatura inválida com 401', async () => {
        const res = await signedWebhook(event(), 'segredo-errado-com-mais-de-32-caracteres').expect(401);
        expect(res.body.error).toBe('invalid_webhook_signature');
      });

      it('rejeita requisição sem headers de assinatura', async () => {
        await http.post('/api/v1/webhooks/juntosefaz').send(event()).expect(401);
      });

      it('aplica o status e é idempotente em reenvios', async () => {
        const first = await signedWebhook(event()).expect(200);
        expect(first.body).toEqual({ received: true, duplicate: false, result: 'processed' });

        const again = await signedWebhook(event()).expect(200);
        expect(again.body).toMatchObject({ duplicate: true });

        const payment = await http.get(`/api/v1/payments/${paymentId}`).set(auth()).expect(200);
        expect(payment.body.status).toBe('approved');

        const events = await http.get(`/api/v1/payments/${paymentId}/events`).set(auth()).expect(200);
        expect(events.body.at(-1)).toMatchObject({ source: 'webhook', toStatus: 'approved' });
      });

      it('aceita, mas ignora, transição inválida', async () => {
        const res = await signedWebhook({ ...event(), id: 'evt_e2e_2', data: { id: gatewayPaymentId, status: 'declined' } }).expect(200);
        expect(res.body.result).toBe('ignored_invalid_transition');
      });

      it('valida o payload assinado', async () => {
        await signedWebhook({ id: 'evt_e2e_3', type: 'payment.updated' }).expect(400);
      });
    });
  });
});
