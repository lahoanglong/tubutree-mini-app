import { describe, expect, it } from 'vitest';
import { cartSaving, lineCompareAt, lineSaving, PDP_FEED_SOURCE_LIMIT, pdpEtaParts, pdpShelves, pickQuickReviews } from './pdp-view';

describe('pdpEtaParts (dòng ngày nhận một hàng dưới giá, giờ cắt đơn để ở mục Vận chuyển)', () => {
  const now = new Date('2026-12-28T03:00:00Z');
  const schedule = { cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], holidays: [], hcmDays: [1, 2] as [number, number], provinceDays: [2, 4] as [number, number] };

  it('có lịch kho: "Nhận <khoảng>" và giờ cắt tách riêng', () => {
    const parts = pdpEtaParts(null, 'TUBU', true, now, schedule)!;
    expect(parts.short).toMatch(/^Nhận T\S+ \d\d\/\d\d – /);
    expect(parts.short).not.toContain('Đặt');
    expect(parts.cutoff).toBe('Đặt trước 15:00 giao sớm hơn');
  });

  it('không lịch kho thì không có giờ cắt; hết hàng hay gian hàng tự giao thì không hứa ngày', () => {
    expect(pdpEtaParts({ minDays: 2, maxDays: 4 }, 'TUBU', true, now)).toEqual({ short: 'Nhận 30/12 – 01/01', cutoff: null });
    expect(pdpEtaParts({ minDays: 2, maxDays: 4 }, 'TUBU', false, now)).toBeNull();
    expect(pdpEtaParts({ minDays: 2, maxDays: 4 }, 'MERCHANT', true, now)).toBeNull();
  });
});

describe('lineSaving / lineCompareAt', () => {
  it('niêm yết cao hơn giá bán: tiết kiệm = chênh × số lượng, gạch giá niêm yết', () => {
    const line = { unitPrice: 33_000, listUnitPrice: 50_000, quantity: 2 };
    expect(lineSaving(line)).toBe(34_000);
    expect(lineCompareAt(line)).toBe(50_000);
  });

  it.each([
    ['API cũ chưa trả listUnitPrice', undefined],
    ['listUnitPrice null', null],
    ['bằng giá bán', 33_000],
    ['thấp hơn giá bán (giá niêm yết hạ sau khi thêm)', 20_000],
  ])('%s: không gạch, không tiết kiệm', (_name, list) => {
    const line = { unitPrice: 33_000, listUnitPrice: list, quantity: 3 };
    expect(lineSaving(line)).toBe(0);
    expect(lineCompareAt(line)).toBeNull();
  });

  it('cartSaving cộng các dòng đang giảm, bỏ qua dòng không giảm', () => {
    expect(
      cartSaving([
        { unitPrice: 33_000, listUnitPrice: 50_000, quantity: 1 },
        { unitPrice: 10_000, listUnitPrice: 10_000, quantity: 5 },
        { unitPrice: 90_000, listUnitPrice: 100_000, quantity: 2 },
      ]),
    ).toBe(37_000);
    expect(cartSaving([])).toBe(0);
  });

  // "Tiết kiệm" ở giỏ = giá gạch + giảm combo đang hiển thị (P2 #12). Mã giảm giá và ưu đãi hạng có dòng riêng nên không cộng ở đây.
  describe('cartSaving cộng cả giảm combo', () => {
    const gach = [{ unitPrice: 33_000, listUnitPrice: 50_000, quantity: 2 }];
    const khongGach = [{ unitPrice: 10_000, listUnitPrice: 10_000, quantity: 5 }];

    it('vừa gạch vừa combo: cộng hai khoản', () => expect(cartSaving(gach, 65_250)).toBe(34_000 + 65_250));
    it('chỉ combo (không dòng nào gạch): đúng số combo, không "0đ"', () => expect(cartSaving(khongGach, 65_250)).toBe(65_250));
    it('chỉ gạch, combo 0 hoặc bỏ trống: như cũ', () => {
      expect(cartSaving(gach, 0)).toBe(34_000);
      expect(cartSaving(gach)).toBe(34_000);
    });
    it.each([[-5_000], [Number.NaN], [Number.POSITIVE_INFINITY]])('combo không hợp lệ (%s) coi như 0, không bao giờ làm số tiết kiệm âm', (combo) => {
      expect(cartSaving(gach, combo)).toBe(34_000);
      expect(cartSaving([], combo)).toBe(0);
    });
    it('hàm thuần chỉ đọc: không đổi dòng giỏ (tiền khách trả không đi qua đây)', () => {
      const lines = [{ unitPrice: 33_000, listUnitPrice: 50_000, quantity: 2 }];
      const before = JSON.stringify(lines);
      cartSaving(lines, 65_250);
      expect(JSON.stringify(lines)).toBe(before);
    });
  });
});

const review = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  rating: 5,
  comment: `Chữ ${id}`,
  images: [] as string[],
  videoUrl: null as string | null,
  createdAt: '2026-10-01T00:00:00.000Z',
  ...over,
});

describe('pickQuickReviews', () => {
  it('bỏ đánh giá không chữ, đánh giá có ảnh lên trước, cắt 2', () => {
    const picked = pickQuickReviews([
      review('a', { createdAt: '2026-10-05T00:00:00.000Z' }),
      review('b', { comment: null, images: ['x.jpg'] }),
      review('c', { images: ['y.jpg'], createdAt: '2026-09-01T00:00:00.000Z' }),
      review('d', { comment: '   ' }),
      review('e', { videoUrl: 'v.mp4', createdAt: '2026-08-01T00:00:00.000Z' }),
    ]);
    expect(picked.map((r) => r.id)).toEqual(['c', 'e']);
  });

  it('không có ảnh thì lấy mới nhất; ít hơn 2 thì trả đúng số có; rỗng thì rỗng', () => {
    expect(pickQuickReviews([review('a'), review('b', { createdAt: '2026-10-09T00:00:00.000Z' }), review('c')]).map((r) => r.id)).toEqual(['b', 'a']);
    expect(pickQuickReviews([review('a')]).map((r) => r.id)).toEqual(['a']);
    expect(pickQuickReviews([])).toEqual([]);
  });
});

const p = (id: string) => ({ id });
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => p(`${prefix}${i}`));

describe('pdpShelves', () => {
  it('loại món đang xem khỏi mọi dải', () => {
    const out = pdpShelves({ currentId: 'cur', boughtTogether: [p('cur'), ...many('b', 3)], brand: [p('cur'), p('x')], feed: [p('cur'), ...many('f', 5)] });
    for (const list of [out.boughtTogether, out.brand, out.feed]) expect(list.map((x) => x.id)).not.toContain('cur');
  });

  it('món bù (fill) của khối combo không lọt vào dải "Khách thường mua cùng"', () => {
    const bought = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }, { id: 'f1', fill: true }, { id: 'f2', fill: true }];
    const out = pdpShelves({ currentId: 'self', boughtTogether: bought, brand: [], feed: [] });
    expect(out.boughtTogether.map((x) => x.id)).not.toContain('f1');
    expect(out.boughtTogether.map((x) => x.id)).not.toContain('f2');
    expect(pdpShelves({ currentId: 'self', boughtTogether: bought.slice(3), brand: [], feed: [] }).boughtTogether).toEqual([]);
  });

  it('món đã nằm trong khối "Thường được mua cùng" (claimed) không lặp ở bất kỳ dải nào', () => {
    const out = pdpShelves({
      currentId: 'cur',
      claimed: new Set(['b0', 'x', 'f0']),
      boughtTogether: many('b', 5),
      brand: [p('x'), p('y')],
      feed: many('f', 6),
    });
    expect(out.boughtTogether.map((x) => x.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(out.brand.map((x) => x.id)).toEqual(['y']);
    expect(out.feed.map((x) => x.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
  });

  it('khách thường mua cùng dưới 3 món thì ẩn; feed dưới 4 món thì ẩn', () => {
    const out = pdpShelves({ currentId: 'cur', boughtTogether: many('b', 2), brand: [], feed: many('f', 3) });
    expect(out.boughtTogether).toEqual([]);
    expect(out.feed).toEqual([]);
  });

  it('feed bỏ món đã ở dải trên và ở "Cùng nhà", cắt 20; "Cùng nhà" cắt 8', () => {
    const together = many('b', 4);
    const brand = [...many('n', 10), together[0]!];
    const feed = [together[1]!, brand[0]!, ...many('f', 30)];
    const out = pdpShelves({ currentId: 'cur', boughtTogether: together, brand, feed });
    expect(out.brand).toHaveLength(8);
    expect(out.brand.map((x) => x.id)).not.toContain('b0');
    expect(out.feed).toHaveLength(20);
    const ids = out.feed.map((x) => x.id);
    expect(ids).not.toContain('b1');
    expect(ids).not.toContain('n0');
  });

  it('API trả sai dạng (không phải mảng): dải đó rỗng, không ném lỗi, dải còn lại vẫn đủ', () => {
    const bad = { error: 'x' } as unknown as { id: string }[];
    const out = pdpShelves({ currentId: 'cur', boughtTogether: bad, brand: null as unknown as { id: string }[], feed: many('f', 5) });
    expect(out.boughtTogether).toEqual([]);
    expect(out.brand).toEqual([]);
    expect(out.feed).toHaveLength(5);
  });
});

describe('PDP_FEED_SOURCE_LIMIT', () => {
  // `/products/for-you` của API trả tối đa 10 món (Mini chỉ có thể nhận ngần ấy); khách web lấy cùng trần từ nguồn bán chạy để hai app dài bằng nhau.
  it('bằng trần 10 món của /products/for-you', () => {
    expect(PDP_FEED_SOURCE_LIMIT).toBe(10);
  });
});
