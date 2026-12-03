import { Controller, Get, Param, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { ProductQuestionsService, QA_MAX_ITEMS } from './product-questions.service';

class ProductQuestionsQuery {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : value))
  @IsInt()
  @Min(1)
  @Max(QA_MAX_ITEMS)
  limit?: number;
}

@Controller('products')
export class ProductQuestionsController {
  constructor(private readonly questions: ProductQuestionsService) {}

  /** Hỏi đáp của một sản phẩm (câu hỏi cộng đồng gắn món đã có trả lời). Cờ `catalog.qa_enabled` tắt thì `{ enabled: false, total: 0, items: [] }`. */
  @Public()
  @PublicCache('CATALOG')
  @Get(':slug/questions')
  list(@Param('slug') slug: string, @Query() query: ProductQuestionsQuery) {
    return this.questions.forProduct(slug, query.limit);
  }
}
