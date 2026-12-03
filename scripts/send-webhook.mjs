#!/usr/bin/env node
/**
 * Envia um webhook assinado para a API local, simulando uma notificação do gateway.
 *
 * Uso:
 *   node scripts/send-webhook.mjs <gatewayPaymentId> <status> [eventId]
 *
 * Exemplo:
 *   node scripts/send-webhook.mjs payments_0123456789abcdef approved
 *
 * Variáveis: WEBHOOK_SECRET (obrigatória, a mesma do .env) e API_URL
 * (padrão http://localhost:3000/api/v1).
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

function loadDotEnv() {
  if (!existsSync('.env')) return;
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

loadDotEnv();
const [gatewayPaymentId, status, eventId = `evt_${randomUUID()}`] = process.argv.slice(2);
const secret = process.env.WEBHOOK_SECRET;
const apiUrl = process.env.API_URL ?? 'http://localhost:3000/api/v1';

if (!gatewayPaymentId || !status || !secret) {
  console.error('Uso: node scripts/send-webhook.mjs <gatewayPaymentId> <status> [eventId]');
  console.error('WEBHOOK_SECRET precisa estar definida (no ambiente ou no .env).');
  process.exit(1);
}

const body = JSON.stringify({
  id: eventId,
  type: 'payment.updated',
  created_at: new Date().toISOString(),
  data: { id: gatewayPaymentId, status },
});
const timestamp = Math.floor(Date.now() / 1000).toString();
const signature =
  'sha256=' + createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');

const res = await fetch(`${apiUrl}/webhooks/juntosefaz`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Webhook-Timestamp': timestamp,
    'X-Webhook-Signature': signature,
  },
  body,
});
console.log(`HTTP ${res.status}`);
console.log(await res.text());
