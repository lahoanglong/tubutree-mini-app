import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCouponDto } from './admin.controller';
import { CreateCouponBatchDto } from './admin-coupon-batch.controller';
import { AddItemDto } from '../flash-sale/flash-sale-admin.controller';

/**
 * C-T-MONEY-INPUT-2: cột Int của Postgres tối đa 2.147.483.647. Số lớn hơn lọt qua @IsInt/@Min thì ghi DB lỗi 500 thay vì 400 rõ nghĩa.
 */
const INT_MAX = 2_147_483_647;
const errs = async (cls: new () => object, plain: Record<string, unknown>) =>
  (await validate(plainToInstance(cls, plain))).flatMap((e) => Object.keys(e.constraints ?? {}).map((k) => `${e.property}.${k}`));

const coupon = { code: 'GIAM30', type: 'PERCENT', value: 30, startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-31T00:00:00.000Z', scope: 'PUBLIC' };
const batch = { prefix: 'SHOPEE11', quantity: 5, type: 'PERCENT', value: 30, startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-31T00:00:00.000Z' };

describe.each([['CreateCouponDto', CreateCouponDto, coupon], ['CreateCouponBatchDto', CreateCouponBatchDto, batch]] as const)('%s: minOrder, maxDiscount có trần Int', (_n, cls, base) => {
  it('hợp lệ: đúng trần qua', async () => {
    expect(await errs(cls, { ...base, minOrder: INT_MAX, maxDiscount: INT_MAX })).toEqual([]);
  });
  it('trần + 1 báo max cho từng trường', async () => {
    expect(await errs(cls, { ...base, minOrder: INT_MAX + 1 })).toEqual(['minOrder.max']);
    expect(await errs(cls, { ...base, maxDiscount: INT_MAX + 1 })).toEqual(['maxDiscount.max']);
    expect(await errs(cls, { ...base, minOrder: 1e12, maxDiscount: 1e12 })).toEqual(expect.arrayContaining(['minOrder.max', 'maxDiscount.max']));
  });
});

describe('AddItemDto (flash sale): flashPrice có trần Int', () => {
  const item = { variationId: 'v1', flashPrice: 59000, quota: 5 };
  it('đúng trần qua, trần + 1 báo max', async () => {
    expect(await errs(AddItemDto, { ...item, flashPrice: INT_MAX })).toEqual([]);
    expect(await errs(AddItemDto, { ...item, flashPrice: INT_MAX + 1 })).toEqual(['flashPrice.max']);
  });
});
