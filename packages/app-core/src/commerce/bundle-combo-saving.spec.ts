import { describe, expect, it } from 'vitest';
import type { BundleDTO } from '../api/bundle';
import type { ProductCard } from '../api/catalog';
import { comboView } from './bundle-combo';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const product = (id: string, price: number): ProductCard =>
  ({ id, slug: `sp-${id}`, name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, inStock: true }) as ProductCard;
const trio = (over: Partial<BundleDTO> = {}): BundleDTO => ({
  id: 'c1',
  kind: 'BUNDLE_PCT',
  title: 'Combo ba món',
  pct: 10,
  endAt: '2026-12-31T00:00:00Z',
  anchorProductId: null,
  items: ['a', 'b', 'c'].map((k) => ({ productId: k, variationId: `v-${k}`, maxQty: 1, addonPrice: null, inStock: true, product: product(k, 500_000) })),
  ...over,
});
const view = (b: BundleDTO) => {
  const v = comboView(b, NOW);
  return v ? [v] : [];
};

describe('comboView kẹp theo BundleDTO.saving: thẻ combo ghi đúng số giỏ trừ (mọi nơi vẽ, kể cả Trang chủ Mini)', () => {
  it('bộ nhân viên bị kẹp trần (thô 150.000đ, giỏ trừ 100.000đ): thẻ ghi 100.000đ, khách trả 1.400.000đ, không chia giá từng món', () => {
    const [v] = view(trio({ saving: 100_000 }));
    expect(v!.total - v!.comboTotal).toBe(100_000);
    expect(v!.comboTotal).toBe(1_400_000);
    expect(v!.pct).toBe(6);
    expect(v!.clamped).toBe(true);
  });

  it('số máy chủ khớp phép % (bộ không bị kẹp): giữ nguyên nhãn %, không đánh dấu kẹp', () => {
    const [v] = view(trio({ saving: 150_000 }));
    expect(v!.comboTotal).toBe(1_350_000);
    expect(v!.pct).toBe(10);
    expect(v!.clamped).toBeUndefined();
  });

  it('API cũ (thiếu số hay số hỏng): giữ phép tính ở máy khách', () => {
    expect(view(trio())[0]!.comboTotal).toBe(1_350_000);
    expect(view(trio({ saving: 99_999.5 }))[0]!.comboTotal).toBe(1_350_000);
  });

  it('máy chủ báo 0đ thì bỏ bộ; bộ đã hỏng ở bước dựng thẻ vẫn là rỗng', () => {
    expect(view(trio({ saving: 0 }))).toEqual([]);
    expect(comboView(trio({ saving: 100_000, kind: 'BUNDLE_PCT', endAt: '2000-01-01T00:00:00Z' }), NOW)).toBeNull();
  });
});
