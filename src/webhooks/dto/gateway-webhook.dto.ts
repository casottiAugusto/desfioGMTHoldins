import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class GatewayWebhookDataDto {
  @ApiProperty({ description: 'ID do pagamento no gateway', example: 'payments_0123456789abcdef' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  id: string;

  @ApiProperty({ description: 'Novo status no gateway', example: 'approved' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  status: string;

  @ApiPropertyOptional({
    description: 'Referência enviada na criação (ID do pagamento nesta API)',
    example: '2b0b3c1e-6a43-4a1f-9c3f-0c6d8e9a1b2c',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;
}

export class GatewayWebhookDto {
  @ApiProperty({ description: 'ID único do evento (chave de idempotência)', example: 'evt_01JABCDEF' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  id: string;

  @ApiProperty({ example: 'payment.updated' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  type: string;

  @ApiPropertyOptional({ example: '2026-12-03T12:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  created_at?: string;

  @ApiProperty({ type: GatewayWebhookDataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GatewayWebhookDataDto)
  data: GatewayWebhookDataDto;
}

export class WebhookAckDto {
  @ApiProperty({ example: true })
  received: true;

  @ApiProperty({ example: false, description: 'true quando o evento já havia sido recebido' })
  duplicate: boolean;

  @ApiPropertyOptional({
    example: 'processed',
    enum: [
      'processed',
      'ignored_unknown_payment',
      'ignored_unknown_status',
      'ignored_same_status',
      'ignored_invalid_transition',
    ],
    nullable: true,
  })
  result: string | null;
}
