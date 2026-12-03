/**
 * Erros de domínio independentes de framework. O filtro global
 * (AllExceptionsFilter) traduz cada um para o status HTTP adequado.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  protected constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
    this.details = details;
  }
}

export class ResourceNotFoundError extends DomainError {
  readonly code: string;
  readonly httpStatus = 404;

  constructor(resource: 'payment' | 'product' | 'user', id: string) {
    super(`${resource} ${id} não encontrado`, { id });
    this.code = `${resource}_not_found`;
  }
}

export class InvalidStatusTransitionError extends DomainError {
  readonly code = 'invalid_status_transition';
  readonly httpStatus = 409;

  constructor(from: string, to: string) {
    super(`Não é possível alterar o pagamento de "${from}" para "${to}"`, { from, to });
  }
}

export class ConcurrentUpdateError extends DomainError {
  readonly code = 'concurrent_update';
  readonly httpStatus = 409;

  constructor(paymentId: string) {
    super('O pagamento foi alterado por outra operação. Consulte o estado atual e tente novamente.', {
      paymentId,
    });
  }
}

export class IdempotencyKeyReusedError extends DomainError {
  readonly code = 'idempotency_key_reused';
  readonly httpStatus = 422;

  constructor(idempotencyKey: string) {
    super('Esta Idempotency-Key já foi usada com um corpo de requisição diferente', {
      idempotencyKey,
    });
  }
}

export class ProductUnavailableError extends DomainError {
  readonly code = 'product_unavailable';
  readonly httpStatus = 422;

  constructor(productId: string) {
    super('Produto inativo ou indisponível para venda', { productId });
  }
}

export class EmailAlreadyRegisteredError extends DomainError {
  readonly code = 'email_already_registered';
  readonly httpStatus = 409;

  constructor() {
    super('Já existe um usuário com este e-mail');
  }
}

export class InvalidCredentialsError extends DomainError {
  readonly code = 'invalid_credentials';
  readonly httpStatus = 401;

  constructor() {
    super('E-mail ou senha inválidos');
  }
}
