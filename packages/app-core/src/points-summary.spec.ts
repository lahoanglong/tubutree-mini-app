import { describe, expect, it } from 'vitest';
import { pointsSummary } from './points-summary';

describe('pointsSummary', () => {
  it('cộng ba lô thành một tổng', () => {
    expect(pointsSummary({ pointsBalance: 1000, pointsConvertedBalance: 200, pointsMarketplaceBalance: 30 })).toEqual({ standard: 1000, converted: 200, marketplace: 30, total: 1230 });
  });
  it('API cũ chưa trả lô quy đổi và lô sàn: coi là 0', () => {
    expect(pointsSummary({ pointsBalance: 500 })).toEqual({ standard: 500, converted: 0, marketplace: 0, total: 500 });
  });
  it('số âm, NaN, Infinity về 0 để không bao giờ hiện "NaN điểm" hay điểm âm', () => {
    const s = pointsSummary({ pointsBalance: -5, pointsConvertedBalance: Number.NaN, pointsMarketplaceBalance: Number.POSITIVE_INFINITY });
    expect(s).toEqual({ standard: 0, converted: 0, marketplace: 0, total: 0 });
  });
});
