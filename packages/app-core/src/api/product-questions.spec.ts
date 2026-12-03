import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import { fetchProductQuestions, productQaVisible, productQuestionsQuery, PRODUCT_QA_LIMIT, type ProductQuestions } from './product-questions';

const item = { id: 'q1', title: 'Dùng cho bình sữa được không?', body: 'Nội dung', createdAt: '2026-12-04T03:00:00.000Z', answerCount: 1, answer: { body: 'Được ạ.', badge: 'EXPERT' as const, createdAt: '2026-12-04T04:00:00.000Z' } };
const on: ProductQuestions = { enabled: true, total: 1, items: [item] };

describe('product-questions — hợp đồng gọi API', () => {
  it('công khai nên không gửi phiên; slug được mã hoá; mặc định xin 3 câu', async () => {
    const { http, calls } = fakeHttp();
    await fetchProductQuestions(http, 'nước rửa/chén');
    await fetchProductQuestions(http, 'x', 5);
    expect(calls[0]!.path).toBe(`/products/${encodeURIComponent('nước rửa/chén')}/questions?limit=${PRODUCT_QA_LIMIT}`);
    expect(calls[0]!.opts).toMatchObject({ anonymous: true });
    expect(calls[1]!.path).toBe('/products/x/questions?limit=5');
  });

  it('khoá truy vấn theo sản phẩm và số câu', () => {
    const { http } = fakeHttp();
    expect(productQuestionsQuery(http, 'a').queryKey).toEqual(['product-questions', 'a', PRODUCT_QA_LIMIT]);
    expect(productQuestionsQuery(http, 'a', 5).queryKey).toEqual(['product-questions', 'a', 5]);
  });
});

describe('productQaVisible', () => {
  it('chỉ hiện khi cờ bật và có ít nhất một câu', () => {
    expect(productQaVisible(on)).toBe(true);
    expect(productQaVisible({ ...on, enabled: false })).toBe(false);
    expect(productQaVisible({ ...on, items: [] })).toBe(false);
  });
  it('API bản cũ hay thân lạ: không hiện, không ném lỗi', () => {
    expect(productQaVisible(undefined)).toBe(false);
    expect(productQaVisible(null)).toBe(false);
    expect(productQaVisible({} as ProductQuestions)).toBe(false);
    expect(productQaVisible({ enabled: true, total: 1, items: 'x' } as unknown as ProductQuestions)).toBe(false);
  });
});
