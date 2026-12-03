import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DomainError } from '../errors/domain.errors';
import { GatewayError } from '../../gateway/gateway.errors';
import { ErrorResponseDto } from './error-response.dto';

const DEFAULT_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  422: 'unprocessable_entity',
  429: 'too_many_requests',
};

/**
 * Converte qualquer exceção no formato padrão ErrorResponseDto.
 * Erros inesperados viram 500 sem vazar stack trace ao cliente.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();

    const { statusCode, error, message, details } = this.normalize(exception);

    if (exception instanceof GatewayError) {
      this.logger.error(
        {
          kind: exception.kind,
          gatewayHttpStatus: exception.context.gatewayHttpStatus,
          gatewayErrorCode: exception.context.gatewayErrorCode,
          paymentId: exception.context.paymentId,
        },
        'Falha na integração com o gateway',
      );
      if (exception.context.retryAfterSeconds) {
        res.setHeader('Retry-After', String(exception.context.retryAfterSeconds));
      }
    } else if (statusCode >= 500) {
      this.logger.error(
        { err: exception instanceof Error ? { message: exception.message, stack: exception.stack } : exception },
        'Erro não tratado',
      );
    }

    const body: ErrorResponseDto = {
      statusCode,
      error,
      message,
      ...(details !== undefined ? { details } : {}),
      path: req.originalUrl ?? req.url,
      timestamp: new Date().toISOString(),
      requestId: req.id !== undefined ? String(req.id) : undefined,
    };
    res.status(statusCode).json(body);
  }

  private normalize(exception: unknown): {
    statusCode: number;
    error: string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof DomainError) {
      return {
        statusCode: exception.httpStatus,
        error: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const response = exception.getResponse();
      const fallbackCode = DEFAULT_CODES[statusCode] ?? 'error';

      if (typeof response === 'string') {
        return { statusCode, error: fallbackCode, message: response };
      }
      const r = response as { code?: string; message?: string | string[]; details?: unknown };
      const message = Array.isArray(r.message) ? r.message.join('; ') : (r.message ?? exception.message);
      return { statusCode, error: r.code ?? fallbackCode, message, details: r.details };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'internal_error',
      message: 'Erro interno inesperado',
    };
  }
}
