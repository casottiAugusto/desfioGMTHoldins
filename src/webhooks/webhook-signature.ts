import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-webhook-signature';
export const TIMESTAMP_HEADER = 'x-webhook-timestamp';

export type SignatureFailure =
  | 'missing_headers'
  | 'invalid_timestamp'
  | 'timestamp_out_of_tolerance'
  | 'signature_mismatch';

/**
 * Assinatura: `sha256=` + HMAC-SHA256(secret, `${timestamp}.${rawBody}`) em hex.
 * Incluir o timestamp na assinatura impede ataques de replay com mensagens antigas.
 */
export function computeWebhookSignature(
  secret: string,
  timestamp: string | number,
  rawBody: Buffer | string,
): string {
  const hmac = createHmac('sha256', secret);
  hmac.update(`${timestamp}.`);
  hmac.update(rawBody);
  return `sha256=${hmac.digest('hex')}`;
}

export function verifyWebhookSignature(params: {
  secret: string;
  rawBody: Buffer | string;
  signature: string | undefined;
  timestamp: string | undefined;
  toleranceSeconds: number;
  nowMs?: number;
}): { valid: true } | { valid: false; reason: SignatureFailure } {
  const { secret, rawBody, signature, timestamp, toleranceSeconds } = params;
  if (!signature || !timestamp) return { valid: false, reason: 'missing_headers' };

  if (!/^\d{1,12}$/.test(timestamp)) return { valid: false, reason: 'invalid_timestamp' };
  const nowSeconds = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    return { valid: false, reason: 'timestamp_out_of_tolerance' };
  }

  const expected = Buffer.from(computeWebhookSignature(secret, timestamp, rawBody));
  const received = Buffer.from(signature);
  // timingSafeEqual exige tamanhos iguais; a comparação em tempo constante evita timing attacks.
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { valid: false, reason: 'signature_mismatch' };
  }
  return { valid: true };
}
