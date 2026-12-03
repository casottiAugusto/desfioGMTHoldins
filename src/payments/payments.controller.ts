import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../auth/auth-user';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ApiErrorResponses } from '../common/http/api-error-responses.decorator';
import { CreatePaymentDto, SimulatePaymentDto } from './dto/create-payment.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import {
  PaymentEventResponseDto,
  PaymentListResponseDto,
  PaymentResponseDto,
} from './dto/payment-response.dto';
import { PaymentsService } from './payments.service';

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,255}$/;

const idParam = ApiParam({
  name: 'id',
  format: 'uuid',
  description: 'ID do pagamento',
  example: '2b0b3c1e-6a43-4a1f-9c3f-0c6d8e9a1b2c',
});

@ApiTags('payments')
@ApiBearerAuth('jwt')
@UseGuards(JwtAuthGuard)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Cria um pagamento Pix para um produto',
    description: [
      'O valor é calculado pelo servidor (preço do produto × quantidade).',
      'O pagamento é registrado como `pending` e enviado ao gateway Juntos Se Faz,',
      'que devolve o código Pix (`pixCode`).',
      '',
      'Envie o header `Idempotency-Key` para tornar a criação segura contra',
      'reenvios: repetir a mesma chave com o mesmo corpo devolve o pagamento original',
      '(HTTP 200 + header `Idempotent-Replayed: true`); com corpo diferente devolve 422.',
      '',
      'Se o gateway falhar, o pagamento fica `failed` e a resposta é 502/503/504',
      'com `details.paymentId` para consulta posterior.',
    ].join('\n'),
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Chave única por tentativa de compra (8–255 caracteres: letras, números, _ - : .)',
    example: 'pedido-2026-12-03-0001',
  })
  @ApiBody({
    type: CreatePaymentDto,
    examples: {
      ebook: {
        summary: 'Um e-book',
        value: { productId: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01', quantity: 1 },
      },
      curso: {
        summary: 'Dois cursos',
        value: { productId: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e02', quantity: 2, method: 'pix' },
      },
    },
  })
  @ApiCreatedResponse({ type: PaymentResponseDto, description: 'Pagamento criado' })
  @ApiOkResponse({
    type: PaymentResponseDto,
    description: 'Repetição idempotente: devolve o pagamento criado anteriormente com a mesma chave',
  })
  @ApiErrorResponses(400, 401, 404, 422, 429, 502, 503, 504)
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PaymentResponseDto> {
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      throw new BadRequestException({
        code: 'validation_error',
        message: 'Header Idempotency-Key inválido',
        details: [{ field: 'Idempotency-Key', messages: ['8–255 caracteres: letras, números, _ - : .'] }],
      });
    }

    const { payment, replayed } = await this.payments.create(user, dto, idempotencyKey);
    res.status(replayed ? HttpStatus.OK : HttpStatus.CREATED);
    res.setHeader('Location', `/api/v1/payments/${payment.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return PaymentResponseDto.from(payment);
  }

  @Get()
  @ApiOperation({
    summary: 'Lista o histórico de pagamentos do usuário, com filtros e paginação',
  })
  @ApiOkResponse({ type: PaymentListResponseDto })
  @ApiErrorResponses(400, 401)
  async list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPaymentsQueryDto,
  ): Promise<PaymentListResponseDto> {
    const { data, total, page, limit } = await this.payments.list(user.id, query);
    return {
      data: data.map(PaymentResponseDto.from),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  @Get(':id')
  @idParam
  @ApiOperation({ summary: 'Consulta um pagamento' })
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiErrorResponses(400, 401, 404)
  async findOne(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PaymentResponseDto> {
    return PaymentResponseDto.from(await this.payments.findOwned(user.id, id));
  }

  @Get(':id/events')
  @idParam
  @ApiOperation({ summary: 'Histórico de mudanças de status do pagamento (auditoria)' })
  @ApiOkResponse({ type: PaymentEventResponseDto, isArray: true })
  @ApiErrorResponses(400, 401, 404)
  async events(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PaymentEventResponseDto[]> {
    return (await this.payments.listEvents(user.id, id)).map(PaymentEventResponseDto.from);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Cancela um pagamento pendente (pending → cancelled)' })
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiErrorResponses(400, 401, 404, 409, 502, 503, 504)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PaymentResponseDto> {
    return PaymentResponseDto.from(await this.payments.cancel(user.id, id));
  }

  @Post(':id/refund')
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Estorna um pagamento aprovado (approved → refunded)' })
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiErrorResponses(400, 401, 404, 409, 502, 503, 504)
  async refund(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PaymentResponseDto> {
    return PaymentResponseDto.from(await this.payments.refund(user.id, id));
  }

  @Post(':id/simulate')
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({
    summary: 'Sandbox: simula o resultado de um pagamento pendente',
    description:
      'O Pix do ambiente de staging não é pagável. Este endpoint chama as ações ' +
      '`approve`, `decline` ou `expire` do gateway para avançar o pagamento, ' +
      'como aconteceria quando o comprador paga (ou não) o Pix.',
  })
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiErrorResponses(400, 401, 404, 409, 502, 503, 504)
  async simulate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SimulatePaymentDto,
  ): Promise<PaymentResponseDto> {
    return PaymentResponseDto.from(await this.payments.simulate(user.id, id, dto.outcome));
  }
}
