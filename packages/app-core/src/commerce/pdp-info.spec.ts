import { describe, expect, it } from 'vitest';
import {
  PDP_BLOCK_ORDER,
  pdpAddOnSource,
  pdpRebuy,
  subscribePct,
  vnDayMonth,
} from './pdp-info';

describe('pdpAddOnSource: một khối mua kèm', () => {
  it('combo/mua kèm thật thắng FBT và "khách thường mua cùng"', () => {
    expect(pdpAddOnSource({ bundles: true, fbt: true, bought: true })).toBe('bundles');
  });
  it('không có combo thì FBT', () => {
    expect(pdpAddOnSource({ bundles: false, fbt: true, bought: true })).toBe('fbt');
  });
  it('không có FBT thì dải "khách thường mua cùng"', () => {
    expect(pdpAddOnSource({ bundles: false, fbt: false, bought: true })).toBe('bought');
  });
  it('không nguồn nào có dữ liệu thì không khối nào', () => {
    expect(pdpAddOnSource({ bundles: false, fbt: false, bought: false })).toBeNull();
  });
});

describe('subscribePct: % định kỳ theo cấu hình', () => {
  it('0,12 thành 12', () => {
    expect(subscribePct(0.12)).toBe(12);
    expect(subscribePct(0.05)).toBe(5);
  });
  it('không đặt sàn 10%', () => {
    expect(subscribePct(0.08)).toBe(8);
  });
  it('thiếu hay sai thì không nêu số', () => {
    expect(subscribePct(undefined)).toBeNull();
    expect(subscribePct(null)).toBeNull();
    expect(subscribePct(0)).toBeNull();
    expect(subscribePct(Number.NaN)).toBeNull();
    expect(subscribePct(1)).toBeNull();
    expect(subscribePct(12)).toBeNull();
    expect(subscribePct(0.001)).toBeNull();
  });
});

describe('vnDayMonth', () => {
  it('theo giờ Việt Nam', () => {
    expect(vnDayMonth('2026-11-03T18:30:00.000Z')).toBe('04/11');
    expect(vnDayMonth('2026-01-09T01:00:00.000Z')).toBe('09/01');
    expect(vnDayMonth('xx')).toBeNull();
  });
});

describe('pdpRebuy', () => {
  const vars = [
    { id: 'v1', stock: 3 },
    { id: 'v2', stock: 0 },
  ];
  const item = (variationId: string, lastPurchasedAt: string, productId = 'p1', inStock = true) => ({ productId, variationId, lastPurchasedAt, inStock });
  it('lần mua gần nhất của đúng sản phẩm, phân loại còn hàng', () => {
    expect(pdpRebuy([item('v1', '2026-11-01T03:00:00Z'), item('x', '2026-11-10T03:00:00Z', 'p2')], 'p1', vars)).toEqual({
      variationId: 'v1',
      lastPurchasedAt: '2026-11-01T03:00:00Z',
      dateLabel: '01/11',
    });
  });
  it('phân loại lần trước hết hàng: không có dòng (không thay bằng phân loại khác)', () => {
    expect(pdpRebuy([item('v1', '2026-10-01T03:00:00Z'), item('v2', '2026-11-01T03:00:00Z')], 'p1', vars)).toBeNull();
    expect(pdpRebuy([item('v1', '2026-11-01T03:00:00Z', 'p1', false)], 'p1', vars)).toBeNull();
  });
  it('phân loại không còn trên trang: không có dòng', () => {
    expect(pdpRebuy([item('gone', '2026-11-01T03:00:00Z')], 'p1', vars)).toBeNull();
  });
  it('chưa mua hay chưa tải: không có dòng', () => {
    expect(pdpRebuy([], 'p1', vars)).toBeNull();
    expect(pdpRebuy(undefined, 'p1', vars)).toBeNull();
  });
});

describe('PDP_BLOCK_ORDER', () => {
  it('Mua lại rồi một dải cách mua; Mô tả rồi Thành phần liền nhau ngay sau Điểm nổi bật (thẻ Chi tiết sản phẩm, không còn khối Nguồn gốc hay Thông số nhanh riêng); một khối mua kèm trước Đánh giá', () => {
    const at = (k: (typeof PDP_BLOCK_ORDER)[number]) => PDP_BLOCK_ORDER.indexOf(k);
    expect(at('modes')).toBe(at('rebuy') + 1);
    expect(at('description')).toBe(at('benefits') + 1);
    expect(at('ingredients')).toBe(at('description') + 1);
    expect(PDP_BLOCK_ORDER as readonly string[]).not.toContain('origin');
    expect(PDP_BLOCK_ORDER as readonly string[]).not.toContain('specs');
    expect(PDP_BLOCK_ORDER).not.toContain('refill');
    expect(PDP_BLOCK_ORDER).not.toContain('subscribe');
    expect(at('addons')).toBeLessThan(at('reviews'));
    expect(at('reviews')).toBeLessThan(at('compare'));
    expect(new Set(PDP_BLOCK_ORDER).size).toBe(PDP_BLOCK_ORDER.length);
  });
});
