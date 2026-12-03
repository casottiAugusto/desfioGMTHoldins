import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const MAX_QUANTITY = 10;

export class CreatePaymentDto {
  @ApiProperty({
    description: 'ID do produto a ser comprado (veja GET /products)',
    format: 'uuid',
    example: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01',
  })
  @IsUUID()
  productId: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_QUANTITY, default: 1, example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity: number = 1;

  @ApiPropertyOptional({
    description: 'Meio de pagamento. O gateway Juntos Se Faz suporta apenas Pix.',
    enum: ['pix'],
    default: 'pix',
  })
  @IsOptional()
  @IsIn(['pix'])
  method: 'pix' = 'pix';
}

export class SimulatePaymentDto {
  @ApiProperty({
    description: 'Resultado a simular no sandbox do gateway',
    enum: ['approve', 'decline', 'expire'],
    example: 'approve',
  })
  @IsIn(['approve', 'decline', 'expire'])
  outcome: 'approve' | 'decline' | 'expire';
}
