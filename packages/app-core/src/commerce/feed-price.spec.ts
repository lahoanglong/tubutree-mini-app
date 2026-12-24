import { describe, expect, it } from 'vitest';
import { feedPrice, nextFeedPriceChange } from './feed-price';

const at = (hhmm: string) => Date.parse(`2026-12-24T${hhmm}:00+07:00`);
const window = (flashPrice: number, from: string, to: string) => ({
  flashPrice,
  startAt: new Date(at(from)).toISOString(),
  endAt: new Date(at(to)).toISOString(),
});
const v = { id: 'v1', retailPrice: 155_000, salePrice: 135_000 as number | null };
const NOON = window(99_000, '12:00', '14:00');

describe('feedPrice (giá của một phân loại trong feed quảng cáo)', () => {
  it('không có Giờ vàng: giá niêm yết và giá đang bán như cũ, không có khoảng giờ', () => {
    expect(feedPrice(v, at('10:00'))).toEqual({ price: 155_000, salePrice: 135_000, saleWindow: null });
    expect(feedPrice({ ...v, salePrice: null }, at('10:00'))).toEqual({ price: 155_000, salePrice: null, saleWindow: null });
    expect(feedPrice({ ...v, salePrice: 160_000 }, at('10:00'))).toEqual({ price: 160_000, salePrice: null, saleWindow: null });
  });

  it('trước và trong Giờ vàng: giá thường là giá khách trả khi hết đợt, giá giảm là giá Giờ vàng kèm khoảng giờ', () => {
    for (const now of [at('10:00'), at('12:00'), at('13:59')]) {
      expect(feedPrice({ ...v, flash: [NOON] }, now)).toEqual({ price: 135_000, salePrice: 99_000, saleWindow: { startAt: NOON.startAt, endAt: NOON.endAt } });
    }
  });

  it('đúng giờ kết thúc: về giá thường', () => {
    expect(feedPrice({ ...v, flash: [NOON] }, at('14:00'))).toEqual({ price: 155_000, salePrice: 135_000, saleWindow: null });
  });

  it('nhiều khung: khung đang chạy trước, rồi khung sắp tới gần nhất', () => {
    const flash = [window(89_000, '20:00', '22:00'), NOON];
    expect(feedPrice({ ...v, flash }, at('10:00')).salePrice).toBe(99_000);
    expect(feedPrice({ ...v, flash }, at('14:00')).salePrice).toBe(89_000);
  });

  it('suất không rẻ hơn giá đang bán không phải ưu đãi', () => {
    expect(feedPrice({ ...v, flash: [window(135_000, '12:00', '14:00')] }, at('13:00'))).toEqual({ price: 155_000, salePrice: 135_000, saleWindow: null });
  });
});

describe('nextFeedPriceChange', () => {
  it('giờ kết thúc gần nhất còn ở phía trước; không có khung nào thì Infinity', () => {
    const rows = [{ flash: [window(1, '20:00', '22:00')] }, { flash: [NOON] }, {}];
    expect(nextFeedPriceChange(rows, at('13:00'))).toBe(at('14:00'));
    expect(nextFeedPriceChange(rows, at('14:00'))).toBe(at('22:00'));
    expect(nextFeedPriceChange(rows, at('22:00'))).toBe(Infinity);
  });
});
