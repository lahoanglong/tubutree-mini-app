import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AddItemDto as StorefrontAddItemDto, ApplyTemplateDto, ReorderDto } from '../modules/storefront/storefront.controller';
import { AddResellProductDto } from '../modules/merchant/merchant.controller';
import { TemplateItemDto } from '../modules/dealer/dealer.controller';
import { DealerOrderLine } from '../modules/dealer/dto/dealer.dto';
import { CreateSubDto } from '../modules/subscriptions/subscriptions.controller';
import { AddItemDto as FlashAddItemDto } from '../modules/flash-sale/flash-sale-admin.controller';

/** P-T4-511: id trong body có trần 64 ký tự và mảng id có trần 200 (như merch-shelf.dto, place-order-for-customer.dto): không nhận chuỗi/mảng khổng lồ. */
const errorsOf = async (cls: new () => object, body: Record<string, unknown>) => (await validate(plainToInstance(cls, body))).map((e) => e.property);
const ID64 = 'a'.repeat(64);
const ID65 = 'a'.repeat(65);

describe('DTO id/mảng id có trần độ dài (P-T4-511)', () => {
  const cases: Array<[string, new () => object, string, Record<string, unknown>]> = [
    ['storefront AddItemDto.productId', StorefrontAddItemDto, 'productId', { productId: 'p' }],
    ['storefront AddItemDto.variationId', StorefrontAddItemDto, 'variationId', { productId: 'p', variationId: 'v' }],
    ['storefront ApplyTemplateDto.categoryId', ApplyTemplateDto, 'categoryId', { categoryId: 'c' }],
    ['merchant AddResellProductDto.productId', AddResellProductDto, 'productId', { productId: 'p' }],
    ['merchant AddResellProductDto.collectionId', AddResellProductDto, 'collectionId', { productId: 'p', collectionId: 'c' }],
    ['dealer TemplateItemDto.variationId', TemplateItemDto, 'variationId', { variationId: 'v', quantity: 1 }],
    ['dealer DealerOrderLine.variationId', DealerOrderLine, 'variationId', { variationId: 'v', quantity: 1 }],
    ['subscriptions CreateSubDto.variationId', CreateSubDto, 'variationId', { variationId: 'v', quantity: 1, intervalWeeks: 4, addressId: 'a' }],
    ['flash-sale AddItemDto.variationId', FlashAddItemDto, 'variationId', { variationId: 'v', flashPrice: 1000, quota: 1 }],
  ];

  it.each(cases)('%s: 64 ký tự hợp lệ, 65 ký tự bị từ chối', async (_n, cls, field, base) => {
    expect(await errorsOf(cls, { ...base, [field]: ID64 })).not.toContain(field);
    expect(await errorsOf(cls, { ...base, [field]: ID65 })).toContain(field);
  });

  it('ReorderDto.orderedIds: 200 phần tử hợp lệ, 201 bị từ chối; phần tử id 65 ký tự bị từ chối', async () => {
    expect(await errorsOf(ReorderDto, { orderedIds: Array.from({ length: 200 }, (_, i) => `id${i}`) })).toEqual([]);
    expect(await errorsOf(ReorderDto, { orderedIds: Array.from({ length: 201 }, (_, i) => `id${i}`) })).toContain('orderedIds');
    expect(await errorsOf(ReorderDto, { orderedIds: [ID65] })).toContain('orderedIds');
  });
});
