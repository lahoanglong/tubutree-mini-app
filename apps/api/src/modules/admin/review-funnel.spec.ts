import { foldReviewFunnel, REVIEW_FUNNEL_MIN_LINES } from './review-funnel';

const week = (w: string, o: Partial<Record<'delivered' | 'eligible' | 'invited' | 'reviewed' | 'withMedia', number>> = {}) => ({
  week: w,
  delivered: 0,
  eligible: 0,
  invited: 0,
  reviewed: 0,
  withMedia: 0,
  ...o,
});

describe('foldReviewFunnel', () => {
  it('tính tỉ lệ từng bước theo tuần và tổng; mẫu số 0 → null, không NaN', () => {
    const r = foldReviewFunnel({
      weeks: [week('2026-11-23', { delivered: 100, eligible: 80, invited: 60, reviewed: 10, withMedia: 4 }), week('2026-11-30')],
      products: [],
    });
    expect(r.weeks[0]).toMatchObject({ week: '2026-11-23', invitedPct: 75, reviewedPct: 10, mediaPct: 40 });
    expect(r.weeks[1]).toMatchObject({ invitedPct: null, reviewedPct: null, mediaPct: null });
    expect(r.total).toMatchObject({ delivered: 100, eligible: 80, invited: 60, reviewed: 10, withMedia: 4, invitedPct: 75, reviewedPct: 10, mediaPct: 40 });
  });

  it('tổng cộng đúng nhiều tuần', () => {
    const r = foldReviewFunnel({ weeks: [week('a', { delivered: 10, eligible: 10, invited: 5, reviewed: 1 }), week('b', { delivered: 30, eligible: 20, invited: 15, reviewed: 3 })], products: [] });
    expect(r.total).toMatchObject({ delivered: 40, eligible: 30, invited: 20, reviewed: 4, reviewedPct: 10 });
  });

  it('món cần nhắc: bỏ món ít đơn, xếp theo số dòng chưa có đánh giá giảm dần, hoà theo tên', () => {
    const r = foldReviewFunnel({
      weeks: [],
      products: [
        { productId: 'p1', name: 'B', lines: 40, reviewed: 2 },
        { productId: 'p2', name: 'A', lines: 40, reviewed: 2 },
        { productId: 'p3', name: 'C', lines: REVIEW_FUNNEL_MIN_LINES - 1, reviewed: 0 },
        { productId: 'p4', name: 'D', lines: 100, reviewed: 90 },
      ],
    });
    expect(r.products.map((p) => p.productId)).toEqual(['p2', 'p1', 'p4']);
    expect(r.products[0]).toMatchObject({ missing: 38, reviewedPct: 5 });
  });

  it('chỉ trả tối đa 20 món', () => {
    const products = Array.from({ length: 30 }, (_, i) => ({ productId: `p${i}`, name: `N${String(i).padStart(2, '0')}`, lines: 50, reviewed: 0 }));
    expect(foldReviewFunnel({ weeks: [], products }).products).toHaveLength(20);
  });
});
