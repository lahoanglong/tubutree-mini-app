import { describe, expect, it } from 'vitest';
import type { ProductCard } from '../api/catalog';
import { fakeHttp } from '../api/fake-http';
import type { FlashPriceItem } from '../flash-price';
import {
  ECO_QUIZ_COPY,
  ECO_QUIZ_COPY_MAX,
  ECO_QUIZ_QUESTIONS,
  ecoHomeQuizQuery,
  ecoQuizAnswer,
  ecoQuizCopy,
  ecoQuizDone,
  ecoQuizKey,
  ecoQuizShown,
  ecoQuizView,
  fetchEcoHomeQuiz,
} from './eco-home-quiz';

const card = (id: string, over: Partial<ProductCard> = {}): ProductCard =>
  ({ id, slug: id, name: `Món ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, repVariationId: `v-${id}`, inStock: true, fulfiller: { kind: 'TUBU' }, ...over }) as ProductCard;

const NOW = Date.parse('2026-12-21T10:00:00Z');

describe('eco-home-quiz', () => {
  it('ba câu theo đúng thứ tự máy chủ xếp chỗ', () => {
    expect(ECO_QUIZ_QUESTIONS).toEqual(['kids', 'skin', 'cook']);
  });

  it('xong khi cả ba câu đã chạm, khoá là chuỗi 3 bit', () => {
    expect(ecoQuizDone({})).toBe(false);
    expect(ecoQuizDone({ kids: true, skin: false })).toBe(false);
    expect(ecoQuizDone({ kids: true, skin: false, cook: false })).toBe(true);
    expect(ecoQuizKey({ kids: true, skin: false, cook: true })).toBe('101');
  });

  it('chạm lại câu đã chọn đổi được câu trả lời, câu khác giữ nguyên', () => {
    expect(ecoQuizAnswer({ kids: true, skin: false }, 'kids', false)).toEqual({ kids: false, skin: false });
  });

  it('gọi đúng đường dẫn và tham số 0/1; khoá truy vấn dưới tiền tố `bundles` để "Thêm cả bộ" bị từ chối vì tồn kho tải lại bộ này', async () => {
    const { http, calls } = fakeHttp(() => []);
    await fetchEcoHomeQuiz(http, { kids: true, skin: false, cook: true });
    expect(calls).toEqual([{ method: 'get', path: '/eco-home-quiz', opts: { query: { kids: '1', skin: '0', cook: '1' } } }]);
    const q = ecoHomeQuizQuery(http, { kids: false, skin: true, cook: false });
    expect(q.queryKey).toEqual(['bundles', 'eco-home-quiz', '010']);
    await q.queryFn();
    expect(calls[1]?.opts).toEqual({ query: { kids: '0', skin: '1', cook: '0' } });
  });

  it('bộ: tối đa 3 món, bỏ món hết hàng hay thiếu phân loại, giữ thứ tự máy chủ; mỗi món 1 đơn vị, tổng là tổng giá bán', () => {
    const v = ecoQuizView([card('a'), card('b', { inStock: false }), card('c', { repVariationId: undefined }), card('d', { salePrice: 80_000 }), card('e'), card('f')], [], NOW);
    expect(v?.items.map((i) => i.id)).toEqual(['a', 'd', 'e']);
    expect(v?.lines).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-d', quantity: 1 },
      { variationId: 'v-e', quantity: 1 },
    ]);
    expect(v?.items.map((i) => i.price)).toEqual([100_000, 80_000, 100_000]);
    expect(v?.total).toBe(280_000);
  });

  it('Giờ vàng đang chạy: giá món và phân loại vào giỏ theo suất Giờ vàng, tổng trên nút đúng số giỏ tính', () => {
    const flash: FlashPriceItem[] = [
      { productSlug: 'a', variationId: 'v-a-flash', flashPrice: 60_000, retailPrice: 100_000, salePrice: null, endAt: '2026-12-21T12:00:00Z' },
    ];
    const v = ecoQuizView([card('a'), card('b')], flash, NOW);
    expect(v?.lines[0]).toEqual({ variationId: 'v-a-flash', quantity: 1 });
    expect(v?.items[0]?.price).toBe(60_000);
    expect(v?.total).toBe(160_000);
  });

  it('Giờ vàng đã hết hạn thì về giá thường và phân loại đại diện', () => {
    const flash: FlashPriceItem[] = [
      { productSlug: 'a', variationId: 'v-a-flash', flashPrice: 60_000, retailPrice: 100_000, salePrice: null, endAt: '2026-12-21T09:00:00Z' },
    ];
    const v = ecoQuizView([card('a'), card('b')], flash, NOW);
    expect(v?.lines[0]).toEqual({ variationId: 'v-a', quantity: 1 });
    expect(v?.total).toBe(200_000);
  });

  it('khách hết suất Giờ vàng (đơn trước đã mua): thẻ về giá thường như giỏ sẽ tính', () => {
    const flash: FlashPriceItem[] = [
      { productSlug: 'a', variationId: 'v-a', flashPrice: 60_000, retailPrice: 100_000, salePrice: null, endAt: '2026-12-21T12:00:00Z', perUserLeft: 0 },
    ];
    const v = ecoQuizView([card('a'), card('b')], flash, NOW);
    expect(v?.items[0]?.price).toBe(100_000);
    expect(v?.total).toBe(200_000);
  });

  it('món Giờ vàng mà phân loại đó đã có trong giỏ thì bỏ khỏi bộ (thêm nữa có thể vượt suất, giỏ tính giá thường cả dòng)', () => {
    const flash: FlashPriceItem[] = [
      { productSlug: 'a', variationId: 'v-a-flash', flashPrice: 60_000, retailPrice: 100_000, salePrice: null, endAt: '2026-12-21T12:00:00Z', perUserLimit: 1 },
    ];
    const cart = [{ variationId: 'v-a-flash', quantity: 1 }];
    const v = ecoQuizView([card('a'), card('b'), card('c')], flash, NOW, cart);
    expect(v?.items.map((i) => i.id)).toEqual(['b', 'c']);
    expect(v?.total).toBe(200_000);
  });

  it('món giá thường đã có trong giỏ vẫn ở trong bộ (thêm một đơn vị đúng giá trên thẻ)', () => {
    const v = ecoQuizView([card('a'), card('b')], [], NOW, [{ variationId: 'v-a', quantity: 2 }]);
    expect(v?.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('ít hơn 2 món bán được hay dữ liệu hỏng thì không có bộ (màn hiện câu trống)', () => {
    expect(ecoQuizView([card('a'), card('b', { inStock: false })], [], NOW)).toBeNull();
    expect(ecoQuizView([], [], NOW)).toBeNull();
    expect(ecoQuizView(undefined, undefined, NOW)).toBeNull();
    expect(ecoQuizView(null, [], NOW)).toBeNull();
  });

  it('tên bộ theo số món thật', () => {
    expect(ecoQuizView([card('a'), card('b')], [], NOW)?.title).toBe('Bộ 2 món hợp với nhà bạn');
    expect(ecoQuizView([card('a'), card('b'), card('c')], [], NOW)?.title).toBe('Bộ 3 món hợp với nhà bạn');
  });

  it('cờ chỉ bật khi đúng boolean true', () => {
    expect(ecoQuizShown(true)).toBe(true);
    for (const v of [undefined, 'true', 1, null, false]) expect(ecoQuizShown(v)).toBe(false);
  });

  it('chữ khách thấy nằm trong trần độ dài, kể cả khi điền số lớn nhất', () => {
    for (const k of Object.keys(ECO_QUIZ_COPY) as (keyof typeof ECO_QUIZ_COPY)[]) {
      expect(ecoQuizCopy(k, { n: 3 }).length, k).toBeLessThanOrEqual(ECO_QUIZ_COPY_MAX[k]);
    }
  });
});
