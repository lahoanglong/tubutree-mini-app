import { describe, expect, it } from 'vitest';
import type { ProductCard } from '../api/catalog';
import { fakeHttp } from '../api/fake-http';
import { ECO_QUIZ_QUESTIONS, ecoHomeQuizQuery, ecoQuizAnswer, ecoQuizDone, ecoQuizKey, ecoQuizLines, ecoQuizShown, fetchEcoHomeQuiz } from './eco-home-quiz';

const card = (id: string, over: Partial<ProductCard> = {}): ProductCard =>
  ({ id, slug: id, name: `Món ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, repVariationId: `v-${id}`, inStock: true, fulfiller: { kind: 'TUBU' }, ...over }) as ProductCard;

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

  it('gọi đúng đường dẫn và tham số 0/1; query khoá theo câu trả lời', async () => {
    const { http, calls } = fakeHttp(() => []);
    await fetchEcoHomeQuiz(http, { kids: true, skin: false, cook: true });
    expect(calls).toEqual([{ method: 'get', path: '/eco-home-quiz', opts: { query: { kids: '1', skin: '0', cook: '1' } } }]);
    const q = ecoHomeQuizQuery(http, { kids: false, skin: true, cook: false });
    expect(q.queryKey).toEqual(['eco-home-quiz', '010']);
    await q.queryFn();
    expect(calls[1]?.opts).toEqual({ query: { kids: '0', skin: '1', cook: '0' } });
  });

  it('dòng của khối mua kèm: tối đa 3 món, bỏ món hết hàng, giữ thứ tự máy chủ, không món nào là "món đang xem"', () => {
    const lines = ecoQuizLines([card('a'), card('b', { inStock: false }), card('c'), card('d'), card('e')]);
    expect(lines.map((l) => l.productId)).toEqual(['a', 'c', 'd']);
    expect(lines.every((l) => !l.isCurrent && l.variationId === `v-${l.productId}`)).toBe(true);
  });

  it('dữ liệu hỏng không làm vỡ màn', () => {
    expect(ecoQuizLines(undefined)).toEqual([]);
    expect(ecoQuizLines(null)).toEqual([]);
  });

  it('cờ chỉ bật khi đúng boolean true', () => {
    expect(ecoQuizShown(true)).toBe(true);
    for (const v of [undefined, 'true', 1, null, false]) expect(ecoQuizShown(v)).toBe(false);
  });
});
