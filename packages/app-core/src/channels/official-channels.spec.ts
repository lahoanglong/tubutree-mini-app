import { describe, expect, it } from 'vitest';
import {
  CHANNELS_COPY,
  CHANNELS_COPY_MAX,
  OFFICIAL_CHANNEL_URLS,
  TUBU_SAME_AS_URLS,
  channelUrlKey,
  channelCompareRows,
  channelsClaimLine,
  channelsReturnLine,
  channelsWelcomeLine,
  type ChannelsConfig,
} from './official-channels';

/** Số của PROD ngày 29/11/2026: web 2%, quét đơn sàn 5%. */
const PROD: ChannelsConfig = {
  loyalty: {
    earnPct: 2,
    marketplaceEarnPct: 5,
    marketplaceClaimEnabled: true,
    marketplaceClaimMaxAgeDays: 60,
    vndPerPoint: 50,
    vndPerPointRedeem: 1,
    tierMultipliers: { MAM_XANH: 1, LOC_BIEC: 1.2, DAI_THU: 1.5, CO_THU: 2 },
  },
  chat: { enabled: false, hours: { start: '08:00', end: '21:00' } },
  waste: { enabled: true, dropoff: true, mailin: false, pickup: true },
  newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 }, firstOrderFreeShip: { enabled: true, minSubtotal: 199000 } },
  subscribeDiscountPct: 0.12,
  groupBuy: { discountPct: 15, targetSize: 3 },
  returnWindowDays: 7,
};

const row = (rows: ReturnType<typeof channelCompareRows>, key: string) => rows.find((r) => r.key === key);

describe('channelCompareRows', () => {
  it('đủ 7 dòng với cấu hình PROD (hai quyền lợi hai bên đều Có gộp một dòng), mọi dòng web đều có', () => {
    const rows = channelCompareRows(PROD);
    expect(rows[0]!.label).toBe('Chính hãng, giá tốt');
    expect(rows.map((r) => r.key)).toEqual(['authentic', 'recycle', 'support', 'points', 'welcome', 'subscribe', 'groupBuy']);
    expect(rows.every((r) => r.web.mark === 'yes')).toBe(true);
  });

  it('web cộng điểm thấp hơn sàn thì không ghi số phần trăm nào', () => {
    const points = row(channelCompareRows(PROD), 'points')!;
    expect(points.web.text).toBe('Tự cộng mỗi đơn, hạng cao tới x2');
    expect(points.marketplace.text).toBe('Tự quét đơn');
    expect(`${points.web.text}${points.marketplace.text}`).not.toMatch(/%/);
  });

  it('web cộng điểm cao hơn sàn thì ghi cả hai số', () => {
    const points = row(channelCompareRows({ ...PROD, loyalty: { ...PROD.loyalty!, earnPct: 6 } }), 'points')!;
    expect(points.web.text).toBe('Tự cộng 6% mỗi đơn, hạng cao tới x2');
    expect(points.marketplace).toEqual({ mark: 'partial', text: 'Tự quét đơn, nhận 5%' });
  });

  it('bằng nhau cũng không ghi số', () => {
    const points = row(channelCompareRows({ ...PROD, loyalty: { ...PROD.loyalty!, earnPct: 5 } }), 'points')!;
    expect(points.web.text).not.toMatch(/%/);
  });

  it('tắt quét đơn sàn thì ô sàn là Không có', () => {
    const points = row(channelCompareRows({ ...PROD, loyalty: { ...PROD.loyalty!, marketplaceClaimEnabled: false } }), 'points')!;
    expect(points.marketplace.mark).toBe('no');
  });

  it('chat bật thì hứa chat kèm giờ, tắt thì gọi và nhắn Zalo', () => {
    expect(row(channelCompareRows(PROD), 'support')!.web.text).toBe('Gọi, nhắn Zalo Tubu');
    const on = channelCompareRows({ ...PROD, chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } });
    expect(row(on, 'support')!.web.text).toBe('Chat với Tubu 08:00–21:00');
  });

  it('đổi rác không hứa người giao đơn thu mọi món (vỏ chai chỉ nhận ở kho, pin chỉ TP.HCM)', () => {
    expect(row(channelCompareRows(PROD), 'recycle')!.web.text).toBe('Vỏ chai, bao bì, pin cũ đổi Điểm Xanh');
    expect(row(channelCompareRows(PROD), 'recycle')!.web.text).not.toMatch(/người giao/);
  });

  it('mua chung dưới 1% không bị nhân 100', () => {
    expect(row(channelCompareRows({ ...PROD, groupBuy: { discountPct: 0.5, targetSize: 3 } }), 'groupBuy')!.web.text).toBe('Rủ 3 người, giảm 0.5% món Tubu');
  });

  it('chương trình tắt thì bỏ dòng; không có cấu hình thì còn dòng không cần số', () => {
    const off = channelCompareRows({ ...PROD, waste: { enabled: false, dropoff: false, mailin: false, pickup: false }, groupBuy: undefined, subscribeDiscountPct: 0 });
    expect(off.map((r) => r.key)).not.toContain('recycle');
    expect(off.map((r) => r.key)).not.toContain('groupBuy');
    expect(off.map((r) => r.key)).not.toContain('subscribe');
    expect(channelCompareRows().map((r) => r.key)).toEqual(['authentic', 'support']);
  });

  it('số đọc từ cấu hình', () => {
    const rows = channelCompareRows(PROD);
    expect(row(rows, 'welcome')!.web.text).toBe('Giảm 30.000đ đơn đầu');
    expect(row(rows, 'subscribe')!.web.text).toBe('Giảm 12% mỗi kỳ, món Tubu');
    expect(row(rows, 'groupBuy')!.web.text).toBe('Rủ 3 người, giảm 15% món Tubu');
  });
});

describe('dòng phụ', () => {
  it('khách mới gộp miễn phí giao khi cùng ngưỡng', () => {
    expect(channelsWelcomeLine(PROD)).toBe('Khách mới: giảm 30.000đ và miễn phí giao đơn đầu từ 199.000đ');
    expect(channelsWelcomeLine({ newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 }, firstOrderFreeShip: { enabled: false, minSubtotal: 0 } } })).toBe(
      'Khách mới: giảm 30.000đ cho đơn từ 199.000đ',
    );
    expect(channelsWelcomeLine()).toBeNull();
  });

  it('đổi trả và quét đơn sàn', () => {
    expect(channelsReturnLine(PROD)).toContain('trong 7 ngày sau khi nhận');
    expect(channelsReturnLine(PROD)).not.toMatch(/duyệt/);
    expect(channelsReturnLine()).not.toMatch(/\d/);
    expect(channelsClaimLine(PROD)).toBe('Quét mã trên đơn Shopee, Lazada trong 60 ngày kể từ ngày đặt để nhận Điểm Xanh.');
    expect(channelsClaimLine({ loyalty: { ...PROD.loyalty!, marketplaceClaimEnabled: false } })).toBeNull();
  });
});

describe('chữ và link', () => {
  it('dòng có trần không vượt trần', () => {
    for (const [k, max] of Object.entries(CHANNELS_COPY_MAX)) {
      if (max !== null) expect(CHANNELS_COPY[k as keyof typeof CHANNELS_COPY].length, k).toBeLessThanOrEqual(max);
    }
  });

  it('link chính thức là https gốc, không kèm tham số tiếp thị', () => {
    for (const u of OFFICIAL_CHANNEL_URLS) {
      expect(u.startsWith('https://')).toBe(true);
      expect(u).not.toMatch(/[?&](utm_|af_|aff|smtt)/);
      expect(u).not.toMatch(/^https:\/\/s\.(shopee|lazada)\.vn/);
    }
    expect(new Set(OFFICIAL_CHANNEL_URLS).size).toBe(OFFICIAL_CHANNEL_URLS.length);
  });

  it('sameAs chỉ gồm kênh mang tên Tubu Tree; khoá so trùng bỏ giao thức, www, / cuối', () => {
    expect(TUBU_SAME_AS_URLS.some((u) => /fuwa3e/i.test(u))).toBe(false);
    expect(TUBU_SAME_AS_URLS.length).toBeGreaterThan(0);
    expect(channelUrlKey('https://facebook.com/tubutree/')).toBe(channelUrlKey('https://www.facebook.com/tubutree'));
  });
});
