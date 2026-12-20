import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { MEAL_KIT_PEOPLE, type MealKitPeople } from '@tubutree/shared-types';
import { Public } from '../../../common/decorators/public.decorator';
import { PublicCache } from '../../../common/decorators/public-cache.decorator';
import { MealKitService } from './meal-kit.service';

export class MealKitQuery {
  /** Số người ăn: 2, 3 hoặc 4 (mặc định 2). */
  @IsOptional() @Type(() => Number) @IsIn([...MEAL_KIT_PEOPLE])
  people?: MealKitPeople;
}

@Controller('meal-kits')
export class MealKitController {
  constructor(private readonly kits: MealKitService) {}

  // Công khai và không đọc người gọi: kết quả chỉ phụ thuộc `people` nên cache chung như /products.
  @Public()
  @PublicCache('CATALOG')
  @Get()
  list(@Query() q: MealKitQuery) {
    return this.kits.kits(q.people ?? 2);
  }
}
