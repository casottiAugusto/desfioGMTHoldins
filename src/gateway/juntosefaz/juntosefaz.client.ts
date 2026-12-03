import { centsToDecimal } from '../../payments/domain/money';
import { GatewayError } from '../gateway.errors';
import {
  CreateGatewayPaymentInput,
  GatewayAction,
  GatewayPayment,
  PaymentGateway,
} from '../payment-gateway.port';

export interface JuntosSeFazClientOptions {
  baseUrl: string;
  apiToken: string;
  timeoutMs: number;
  /** Tentativas extras para operações idempotentes (ações). A criação nunca é repetida. */
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchFn?: typeof fetch;
  logger?: GatewayLogger;
}

export interface GatewayLogger {
  debug(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

const noopLogger: GatewayLogger = { debug: () => {}, warn: () => {}, error: () => {} };

interface RequestOptions {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
  retryable: boolean;
}

/**
 * Adaptador HTTP para a API do Juntos Se Faz (staging).
 * Docs: https://www.juntosefaz.com.br/gateway/docs
 *
 * - Autenticação: Authorization: Bearer <token>
 * - Erros: corpo { "error": "<codigo>" } com status 400/401/404/413/422/429/5xx
 * - Valores em reais (ex.: 39.9), por isso convertemos de centavos.
 */
export class JuntosSeFazClient implements PaymentGateway {
  readonly name = 'juntosefaz';

  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly logger: GatewayLogger;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(private readonly options: JuntosSeFazClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.logger = options.logger ?? noopLogger;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 300;
  }

  async createPayment(input: CreateGatewayPaymentInput): Promise<GatewayPayment> {
    const body = {
      amount: centsToDecimal(input.amountCents),
      currency: input.currency,
      method: input.method,
      description: input.description,
      reference: input.reference,
      customer_id: input.customer.id,
      name: input.customer.name,
      email: input.customer.email,
    };
    // Criar NÃO é idempotente no gateway: não repetimos para evitar cobranças duplicadas.
    const data = await this.request({ method: 'POST', path: '/payments', body, retryable: false });
    return this.toGatewayPayment(data);
  }

  async performAction(gatewayPaymentId: string, action: GatewayAction): Promise<GatewayPayment> {
    const path = `/payments/${encodeURIComponent(gatewayPaymentId)}/${action}`;
    // Ações levam o pagamento a um estado-alvo fixo, então repetir é seguro.
    const data = await this.request({ method: 'POST', path, body: {}, retryable: true });
    return this.toGatewayPayment(data);
  }

  private async request(opts: RequestOptions): Promise<Record<string, unknown>> {
    const attempts = opts.retryable ? this.maxRetries + 1 : 1;
    let lastError: GatewayError | undefined;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await this.send(opts);
      } catch (err) {
        if (!(err instanceof GatewayError)) throw err;
        lastError = err;
        if (!err.retryable || attempt === attempts) break;
        const delay =
          (err.context.retryAfterSeconds ?? 0) * 1000 || this.retryBaseDelayMs * 2 ** (attempt - 1);
        this.logger.warn(
          { path: opts.path, attempt, kind: err.kind, delayMs: delay },
          'Falha transitória no gateway; nova tentativa',
        );
        await sleep(delay);
      }
    }
    throw lastError ?? new GatewayError('unavailable');
  }

  private async send({ method, path, body }: RequestOptions): Promise<Record<string, unknown>> {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.options.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (cause) {
      const isTimeout = (cause as { name?: string })?.name === 'AbortError';
      this.logger.error(
        { method, path, durationMs: Date.now() - startedAt, err: String(cause) },
        isTimeout ? 'Timeout na chamada ao gateway' : 'Erro de rede na chamada ao gateway',
      );
      throw new GatewayError(isTimeout ? 'timeout' : 'unavailable', { cause });
    } finally {
      clearTimeout(timer);
    }

    const payload = await this.parseJson(response);
    this.logger.debug(
      { method, path, status: response.status, durationMs: Date.now() - startedAt },
      'Resposta do gateway',
    );

    if (response.ok) {
      if (!payload) throw new GatewayError('invalid_response', { gatewayHttpStatus: response.status });
      return payload;
    }

    const gatewayErrorCode = typeof payload?.error === 'string' ? payload.error : undefined;
    const ctx = { gatewayHttpStatus: response.status, gatewayErrorCode };
    this.logger.warn({ method, path, ...ctx }, 'Gateway retornou erro');

    if (response.status === 401 || response.status === 403) throw new GatewayError('auth', ctx);
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new GatewayError('rate_limited', {
        ...ctx,
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      });
    }
    if (response.status === 503 && gatewayErrorCode === 'sandbox_unavailable') {
      throw new GatewayError('unavailable', ctx);
    }
    if (response.status >= 500) throw new GatewayError('unavailable', ctx);
    throw new GatewayError('rejected', ctx);
  }

  private async parseJson(response: Response): Promise<Record<string, unknown> | null> {
    const text = await response.text().catch(() => '');
    if (!text) return null;
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  private toGatewayPayment(data: Record<string, unknown>): GatewayPayment {
    const { id, status, pix_code: pixCode } = data;
    if (typeof id !== 'string' || id.length === 0 || typeof status !== 'string') {
      throw new GatewayError('invalid_response');
    }
    return { id, status, pixCode: typeof pixCode === 'string' ? pixCode : null, raw: data };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
