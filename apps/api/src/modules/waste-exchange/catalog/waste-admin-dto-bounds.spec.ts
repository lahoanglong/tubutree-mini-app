import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { WasteReorderDto as GiftReorderDto, WasteVoucherSpecDto } from './waste-admin-gifts.controller';
import { WasteReorderDto as ItemReorderDto } from './waste-admin-items.controller';
import { WastePointCreateDto, WastePointUpdateDto, WasteReorderDto as PointReorderDto } from './waste-admin-points.controller';

/**
 * P-T2-705: /api/admin/* nhận body 10MB; số vượt int4 ghi vào cột Int thành 500, chuỗi phần tử mảng không giới hạn độ dài.
 */
type VErr = { constraints?: Record<string, string>; children?: VErr[] };
const keysOf = (errs: VErr[]): string[] => errs.flatMap((e) => [...Object.keys(e.constraints ?? {}), ...keysOf(e.children ?? [])]);
async function errorKeys<T extends object>(cls: new () => T, plain: Record<string, unknown>): Promise<string[]> {
  return keysOf(await validate(plainToInstance(cls, plain), { whitelist: true }));
}
const LONG = 'x'.repeat(65);
const OK_ID = 'cmid1234567890abcdefghij';

describe('P-T2-705 WasteVoucherSpecDto', () => {
  const base = { type: 'AMOUNT', value: 1000, validDays: 30 };
  it('minOrder / maxDiscount trong int4 hợp lệ', async () => {
    expect(await errorKeys(WasteVoucherSpecDto, { ...base, minOrder: 2_000_000_000, maxDiscount: 2_000_000_000 })).toEqual([]);
  });
  it('minOrder vượt int4 (3 tỷ) → max, không để Prisma tràn thành 500', async () => {
    expect(await errorKeys(WasteVoucherSpecDto, { ...base, minOrder: 3_000_000_000 })).toContain('max');
  });
  it('maxDiscount vượt int4 → max', async () => {
    expect(await errorKeys(WasteVoucherSpecDto, { ...base, maxDiscount: 3_000_000_000 })).toContain('max');
  });
});

describe('P-T2-705 mảng mã của admin: từng phần tử có độ dài tối đa', () => {
  it.each([
    ['gift reorder', GiftReorderDto],
    ['item reorder', ItemReorderDto],
    ['point reorder', PointReorderDto],
  ] as const)('%s: mã dài 65 ký tự → maxLength, mã bình thường hợp lệ', async (_n, cls) => {
    expect(await errorKeys(cls as new () => object, { ids: [OK_ID] })).toEqual([]);
    expect(await errorKeys(cls as new () => object, { ids: [LONG] })).toContain('maxLength');
  });
  it('itemIds của điểm thu gom (tạo / sửa): phần tử 65 ký tự → maxLength', async () => {
    expect(await errorKeys(WastePointCreateDto, { itemIds: [LONG] })).toContain('maxLength');
    expect(await errorKeys(WastePointUpdateDto, { itemIds: [LONG] })).toContain('maxLength');
  });
});
