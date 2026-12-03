import { computeWebhookSignature, verifyWebhookSignature } from './webhook-signature';

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres!!';
const BODY = JSON.stringify({ id: 'evt_1', type: 'payment.updated', data: { id: 'payments_abc', status: 'approved' } });
const NOW_MS = 1_764_763_200_000; // 2025-12-03T12:00:00Z
const TS = String(NOW_MS / 1000);

const verify = (overrides: Partial<Parameters<typeof verifyWebhookSignature>[0]> = {}) =>
  verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY,
    signature: computeWebhookSignature(SECRET, TS, BODY),
    timestamp: TS,
    toleranceSeconds: 300,
    nowMs: NOW_MS,
    ...overrides,
  });

describe('webhook signature', () => {
  it('gera assinatura no formato sha256=<hex>', () => {
    expect(computeWebhookSignature(SECRET, TS, BODY)).toMatch(/^sha256=[a-f0-9]{64}$/);
  });

  it('aceita assinatura válida (string ou Buffer)', () => {
    expect(verify()).toEqual({ valid: true });
    expect(verify({ rawBody: Buffer.from(BODY) })).toEqual({ valid: true });
  });

  it('rejeita corpo adulterado', () => {
    expect(verify({ rawBody: BODY.replace('approved', 'refunded') })).toEqual({
      valid: false,
      reason: 'signature_mismatch',
    });
  });

  it('rejeita segredo diferente', () => {
    expect(verify({ signature: computeWebhookSignature('outro-segredo', TS, BODY) })).toMatchObject({
      reason: 'signature_mismatch',
    });
  });

  it('rejeita assinatura com tamanho diferente sem lançar exceção', () => {
    expect(verify({ signature: 'sha256=abc' })).toMatchObject({ reason: 'signature_mismatch' });
  });

  it('rejeita headers ausentes', () => {
    expect(verify({ signature: undefined })).toMatchObject({ reason: 'missing_headers' });
    expect(verify({ timestamp: undefined })).toMatchObject({ reason: 'missing_headers' });
  });

  it('rejeita timestamp malformado', () => {
    expect(verify({ timestamp: '12abc' })).toMatchObject({ reason: 'invalid_timestamp' });
  });

  it('rejeita mensagens antigas (replay) fora da tolerância', () => {
    const old = String(NOW_MS / 1000 - 301);
    expect(
      verify({ timestamp: old, signature: computeWebhookSignature(SECRET, old, BODY) }),
    ).toMatchObject({ reason: 'timestamp_out_of_tolerance' });
  });
});
