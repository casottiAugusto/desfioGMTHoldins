import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductUnavailableError, ResourceNotFoundError } from '../common/errors/domain.errors';
import { Product } from './product.entity';

@Injectable()
export class ProductsService {
  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  listActive(): Promise<Product[]> {
    return this.products.find({ where: { active: true }, order: { priceCents: 'ASC' } });
  }

  async findById(id: string): Promise<Product> {
    const product = await this.products.findOne({ where: { id } });
    if (!product) throw new ResourceNotFoundError('product', id);
    return product;
  }

  /** Usado na compra: o produto precisa existir e estar ativo. */
  async findPurchasable(id: string): Promise<Product> {
    const product = await this.findById(id);
    if (!product.active) throw new ProductUnavailableError(id);
    return product;
  }
}
