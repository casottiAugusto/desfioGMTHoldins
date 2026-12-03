import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { formatBRL } from '../domain/money';
import { PaymentStatus } from '../domain/payment-status';
import { PaymentEvent, PaymentEventSource } from '../entities/payment-event.entity';
import { Payment } from '../entities/payment.entity';

class PaymentProductDto {
  @ApiProperty({ format: 'uuid', example: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01' })
  id: string;

  @ApiProperty({ example: 'E-book: APIs com NestJS' })
  name: string;
}

class PaymentFailureDto {
  @ApiProperty({ example: 'gateway_unavailable' })
  code: string;

  @ApiProperty({ example: 'O gateway de pagamento está indisponível' })
  message: string;
}

class PaymentGatewayDto {
  @ApiProperty({ example: 'juntosefaz' })
  name: string;

  @ApiPropertyOptional({ example: 'payments_0123456789abcdef', nullable: true })
  paymentId: string | null;
}

export class PaymentResponseDto {
  @ApiProperty({ format: 'uuid', example: '2b0b3c1e-6a43-4a1f-9c3f-0c6d8e9a1b2c' })
  id: string;

  @ApiProperty({ enum: PaymentStatus, example: PaymentStatus.PENDING })
  status: PaymentStatus;

  @ApiProperty({ example: 3990, description: 'Valor total em centavos' })
  amountCents: number;

  @ApiProperty({ example: '39.90', description: 'Valor total formatado em reais' })
  amount: string;

  @ApiProperty({ example: 'BRL' })
  currency: string;

  @ApiProperty({ example: 'pix', enum: ['pix'] })
  method: 'pix';

  @ApiProperty({ example: 1 })
  quantity: number;

  @ApiProperty({ type: PaymentProductDto })
  product: PaymentProductDto;

  @ApiPropertyOptional({
    example: 'SIMULATED_PIX_NOT_PAYABLE_payments_0123456789abcdef',
    nullable: true,
    description: 'Código Pix copia-e-cola (no sandbox é simulado e não pagável)',
  })
  pixCode: string | null;

  @ApiProperty({ type: PaymentGatewayDto })
  gateway: PaymentGatewayDto;

  @ApiPropertyOptional({ type: PaymentFailureDto, nullable: true })
  failure: PaymentFailureDto | null;

  @ApiProperty({ example: '2026-12-03T12:00:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-12-03T12:00:01.000Z' })
  updatedAt: Date;

  static from(p: Payment): PaymentResponseDto {
    return {
      id: p.id,
      status: p.status,
      amountCents: p.amountCents,
      amount: formatBRL(p.amountCents),
      currency: p.currency,
      method: p.method,
      quantity: p.quantity,
      product: { id: p.productId, name: p.product?.name ?? '' },
      pixCode: p.pixCode,
      gateway: { name: p.gateway, paymentId: p.gatewayPaymentId },
      failure:
        p.failureCode !== null && p.failureCode !== undefined
          ? { code: p.failureCode, message: p.failureMessage ?? '' }
          : null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }
}

class PaginationMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 3 })
  totalPages: number;
}

export class PaymentListResponseDto {
  @ApiProperty({ type: PaymentResponseDto, isArray: true })
  data: PaymentResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta: PaginationMetaDto;
}

export class PaymentEventResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ enum: PaymentStatus, nullable: true, example: PaymentStatus.PENDING })
  fromStatus: PaymentStatus | null;

  @ApiProperty({ enum: PaymentStatus, example: PaymentStatus.APPROVED })
  toStatus: PaymentStatus;

  @ApiProperty({ enum: ['api', 'gateway', 'webhook', 'simulation'], example: 'webhook' })
  source: PaymentEventSource;

  @ApiPropertyOptional({ nullable: true, example: { webhookEventId: 'evt_123' } })
  detail: Record<string, unknown> | null;

  @ApiProperty({ example: '2026-12-03T12:00:01.000Z' })
  createdAt: Date;

  static from(e: PaymentEvent): PaymentEventResponseDto {
    return {
      id: e.id,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      source: e.source,
      detail: e.detail,
      createdAt: e.createdAt,
    };
  }
}
