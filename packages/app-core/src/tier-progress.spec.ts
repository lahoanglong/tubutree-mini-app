import { describe, expect, it } from 'vitest';
import type { LoyaltyOverview } from './api/loyalty';
import { tierAccountLine, tierAfterOrderLine, tierPerksOf } from './tier-progress';

const ov = (nextTier: LoyaltyOverview['nextTier']): Pick<LoyaltyOverview, 'nextTier'> => ({ nextTier });
const NEXT = { id: 'loc', name: 'Lộc Biếc', minPoints: 30_000, minSpending: 1_500_000, pointsToGo: 30_000, spendingToGo: 900_000 };

describe('tierPerksOf', () => {
  it('chỉ lấy chuỗi không rỗng, cắt khoảng trắng; dữ liệu lạ → mảng rỗng', () => {
    expect(tierPerksOf(['Tích Điểm Xanh x1.2', '  Miễn phí giao  ', '', 5, null])).toEqual(['Tích Điểm Xanh x1.2', 'Miễn phí giao']);
    for (const bad of [undefined, null, 'x', 3, {}]) expect(tierPerksOf(bad)).toEqual([]);
  });
});

describe('tierAccountLine (tài khoản)', () => {
  it('theo tiền: "Còn … mua hàng lên hạng …"; theo điểm: số điểm; hạng cao nhất hoặc chưa có số liệu → null', () => {
    expect(tierAccountLine(ov(NEXT))).toBe('Còn 900.000đ mua hàng để lên hạng Lộc Biếc');
    expect(tierAccountLine(ov({ ...NEXT, spendingToGo: 2_500_000 }))).toBe('Còn 2,5 triệu mua hàng để lên hạng Lộc Biếc');
    expect(tierAccountLine(ov({ ...NEXT, minSpending: null, spendingToGo: null, pointsToGo: 120 }))).toBe('Còn 120 điểm tích từ mua hàng để lên hạng Lộc Biếc');
    expect(tierAccountLine(ov(null))).toBeNull();
    expect(tierAccountLine(undefined)).toBeNull();
  });
});

describe('tierAfterOrderLine (sau đặt đơn)', () => {
  it('trừ tổng đơn khỏi số còn thiếu và nói rõ là tính khi giao xong', () => {
    expect(tierAfterOrderLine(ov(NEXT), 400_000, 'COD')).toBe('Giao xong đơn này, bạn còn 500.000đ mua hàng để lên hạng Lộc Biếc');
  });
  it('đơn đủ lấp phần còn thiếu: nói sẽ lên hạng, không ghi số âm hay 0đ', () => {
    expect(tierAfterOrderLine(ov(NEXT), 900_000, 'COD')).toBe('Giao xong đơn này, bạn lên hạng Lộc Biếc');
    expect(tierAfterOrderLine(ov(NEXT), 2_000_000, 'BANK_TRANSFER')).toBe('Giao xong đơn này, bạn lên hạng Lộc Biếc');
  });
  it('không đoán khi không chắc: hạng theo điểm, hạng cao nhất, đơn 0đ, đơn trả bằng XU, thiếu dữ liệu', () => {
    expect(tierAfterOrderLine(ov({ ...NEXT, minSpending: null, spendingToGo: null }), 400_000, 'COD')).toBeNull();
    expect(tierAfterOrderLine(ov(null), 400_000, 'COD')).toBeNull();
    expect(tierAfterOrderLine(ov(NEXT), 0, 'COD')).toBeNull();
    expect(tierAfterOrderLine(ov(NEXT), 400_000, 'XU')).toBeNull();
    expect(tierAfterOrderLine(undefined, 400_000, 'COD')).toBeNull();
    expect(tierAfterOrderLine(ov(NEXT), Number.NaN, 'COD')).toBeNull();
  });
});
