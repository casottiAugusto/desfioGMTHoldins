import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/http/api-error-responses.decorator';
import { ProductResponseDto } from './product-response.dto';
import { ProductsService } from './products.service';

@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiOperation({ summary: 'Lista os produtos ativos do catálogo (público)' })
  @ApiOkResponse({ type: ProductResponseDto, isArray: true })
  async list(): Promise<ProductResponseDto[]> {
    return (await this.products.listActive()).map(ProductResponseDto.from);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta um produto pelo ID (público)' })
  @ApiParam({ name: 'id', format: 'uuid', example: '6f1c1b8e-6d2a-4c8f-9a51-0b6f6a2d1e01' })
  @ApiOkResponse({ type: ProductResponseDto })
  @ApiErrorResponses(400, 404)
  async findOne(@Param('id', new ParseUUIDPipe()) id: string): Promise<ProductResponseDto> {
    return ProductResponseDto.from(await this.products.findById(id));
  }
}
