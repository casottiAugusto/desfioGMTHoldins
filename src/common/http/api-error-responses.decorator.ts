import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ErrorResponseDto } from './error-response.dto';

const DEFAULTS: Record<number, { description: string; error: string; message: string }> = {
  400: {
    description: 'Dados de entrada inválidos',
    error: 'validation_error',
    message: 'Dados inválidos',
  },
  401: {
    description: 'Token ausente, inválido ou expirado',
    error: 'unauthorized',
    message: 'Token de acesso ausente ou inválido',
  },
  404: { description: 'Recurso não encontrado', error: 'payment_not_found', message: 'payment não encontrado' },
  409: {
    description: 'Conflito de estado (transição inválida ou atualização concorrente)',
    error: 'invalid_status_transition',
    message: 'Não é possível alterar o pagamento de "approved" para "cancelled"',
  },
  422: {
    description: 'Regra de negócio violada',
    error: 'product_unavailable',
    message: 'Produto inativo ou indisponível para venda',
  },
  429: {
    description: 'Limite de requisições excedido',
    error: 'too_many_requests',
    message: 'ThrottlerException: Too Many Requests',
  },
  502: {
    description: 'Falha de integração com o gateway de pagamento',
    error: 'gateway_unavailable',
    message: 'O gateway de pagamento está indisponível',
  },
  503: {
    description: 'Gateway temporariamente limitando requisições',
    error: 'gateway_rate_limited',
    message: 'Limite de requisições do gateway de pagamento atingido; tente novamente em instantes',
  },
  504: {
    description: 'Gateway não respondeu a tempo',
    error: 'gateway_timeout',
    message: 'O gateway de pagamento não respondeu a tempo',
  },
};

/** Documenta no Swagger as respostas de erro informadas, com exemplo no formato padrão. */
export function ApiErrorResponses(...statuses: number[]) {
  return applyDecorators(
    ...statuses.map((status) => {
      const d = DEFAULTS[status];
      return ApiResponse({
        status,
        description: d?.description ?? `Erro ${status}`,
        type: ErrorResponseDto,
        example: d
          ? {
              statusCode: status,
              error: d.error,
              message: d.message,
              path: '/api/v1/...',
              timestamp: '2026-12-03T12:00:00.000Z',
              requestId: '5b8d7f0e-2f3a-4d0e-9b8a-8a6c0f1e2d3c',
            }
          : undefined,
      });
    }),
  );
}
