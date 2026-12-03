import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Formato único de erro retornado por todos os endpoints. */
export class ErrorResponseDto {
  @ApiProperty({ example: 409 })
  statusCode: number;

  @ApiProperty({
    description: 'Código estável e legível por máquina',
    example: 'invalid_status_transition',
  })
  error: string;

  @ApiProperty({ example: 'Não é possível alterar o pagamento de "declined" para "approved"' })
  message: string;

  @ApiPropertyOptional({
    description: 'Informações adicionais (ex.: campos inválidos)',
    example: { from: 'declined', to: 'approved' },
  })
  details?: unknown;

  @ApiProperty({ example: '/api/v1/payments/2b0b3c1e-6a43-4a1f-9c3f-0c6d8e9a1b2c/refund' })
  path: string;

  @ApiProperty({ example: '2026-12-03T12:00:00.000Z' })
  timestamp: string;

  @ApiPropertyOptional({ example: '5b8d7f0e-2f3a-4d0e-9b8a-8a6c0f1e2d3c' })
  requestId?: string;
}
