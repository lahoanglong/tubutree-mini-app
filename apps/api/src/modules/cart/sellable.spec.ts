import { assertVariationsSellable, isSellableVariation, NOT_TUBU_FULFILLED, PRODUCT_DISCONTINUED, SELLABLE_PANCAKE_VARIATION_WHERE } from './sellable';

function tx(pancakeOk: string[], sellableOk: string[]) {
  return {
    variation: {
      findMany: jest.fn().mockImplementation(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(('pancakeId' in where ? pancakeOk : sellableOk).map((id) => ({ id }))),
      ),
    },
  };
}

const codeOf = (e: unknown) => ((e as { getResponse(): { code: string } }).getResponse()).code;

describe('assertVariationsSellable — kênh chỉ đẩy Pancake (D4)', () => {
  const lines = [
    { variationId: 'v-tubu', productName: 'Nước rửa chén' },
    { variationId: 'v-shop', productName: 'Mật ong' },
  ];

  it('điều kiện Pancake: có mã thật, không phải MCH_, sản phẩm kho Tubu giao', () => {
    expect(SELLABLE_PANCAKE_VARIATION_WHERE).toEqual({
      isActive: true,
      pancakeId: { not: null },
      NOT: { pancakeId: { startsWith: 'MCH_' } },
      product: { isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU' },
    });
  });

  it('dòng đối tác tự giao (bán được nhưng không qua Pancake) → NOT_TUBU_FULFILLED nêu tên', async () => {
    const err = await assertVariationsSellable(tx(['v-tubu'], ['v-tubu', 'v-shop']) as never, lines, { pancakeOnly: true }).catch(
      (e: unknown) => e,
    );
    expect(codeOf(err)).toBe(NOT_TUBU_FULFILLED);
    expect((err as Error).message).toContain('Mật ong');
  });

  it('dòng ngừng bán → vẫn PRODUCT_DISCONTINUED như cũ', async () => {
    const err = await assertVariationsSellable(tx(['v-tubu'], ['v-tubu']) as never, lines, { pancakeOnly: true }).catch(
      (e: unknown) => e,
    );
    expect(codeOf(err)).toBe(PRODUCT_DISCONTINUED);
  });

  it('giỏ/checkout (không pancakeOnly) không đổi: hàng đối tác bán được là qua', async () => {
    await expect(assertVariationsSellable(tx([], ['v-tubu', 'v-shop']) as never, lines)).resolves.toBeUndefined();
  });
});

describe('isSellableVariation: giá lỗi (W88)', () => {
  const v = (over: Record<string, unknown> = {}) => ({ isActive: true, product: { isActive: true, approvalStatus: 'APPROVED' }, ...over });

  it('phân loại giá 0đ, 880đ hoặc giá đang bán 880đ là không bán được, nên giỏ xếp vào "ngừng bán" thay vì hỏng cả giỏ', () => {
    expect(isSellableVariation(v({ retailPrice: 0, salePrice: null }))).toBe(false);
    expect(isSellableVariation(v({ retailPrice: 880, salePrice: null }))).toBe(false);
    expect(isSellableVariation(v({ retailPrice: 120_000, salePrice: 880 }))).toBe(false);
  });

  it('giá thường 15.000đ bán được; nơi gọi không đọc giá thì chỉ xét trạng thái như trước', () => {
    expect(isSellableVariation(v({ retailPrice: 15_000, salePrice: null }))).toBe(true);
    expect(isSellableVariation(v())).toBe(true);
    expect(isSellableVariation(v({ isActive: false, retailPrice: 15_000 }))).toBe(false);
  });
});
