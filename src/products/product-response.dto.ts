import { ApiProperty } from '@nestjs/swagger';
import { formatBRL } from '../payments/domain/money';
import { Product } from './product.entity';

export class ProductResponseDto {
  @ApiProperty({ example: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01', format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'EBOOK-NEST' })
  sku: string;

  @ApiProperty({ example: 'E-book: APIs com NestJS' })
  name: string;

  @ApiProperty({ example: 'Guia prático para construir APIs REST com NestJS, TypeORM e PostgreSQL.' })
  description: string;

  @ApiProperty({ example: 3990, description: 'Preço em centavos' })
  priceCents: number;

  @ApiProperty({ example: '39.90', description: 'Preço formatado em reais' })
  price: string;

  @ApiProperty({ example: 'BRL' })
  currency: string;

  static from(p: Product): ProductResponseDto {
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      priceCents: p.priceCents,
      price: formatBRL(p.priceCents),
      currency: 'BRL',
    };
  }
}
